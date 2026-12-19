import { describe, expect, it, vi } from "vitest";
import { EmailDeliveryError, ResendTransport, selectedTransportName } from "../email/transport.server";
import { codeEmail, confirmationEmail } from "../email/templates";

const msg = codeEmail("a@b.co", "123456", 5);

describe("email transport (decision 0006)", () => {
  it("sends through the Resend API with the configured sender", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: "e1" }), { status: 200 }));
    await new ResendTransport("re_test", "Typetees <reviews@typetees.com>", fetchImpl as never).send(msg);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer re_test");
    expect(JSON.parse(init.body as string)).toMatchObject({ from: "Typetees <reviews@typetees.com>", to: ["a@b.co"], subject: msg.subject });
  });

  it("marks client errors permanent and outages/rate limits retryable", async () => {
    const t = (status: number) => new ResendTransport("k", "f", (async () => new Response(JSON.stringify({ name: "validation_error", message: "domain not verified" }), { status })) as never);
    await expect(t(403).send(msg)).rejects.toMatchObject({ permanent: true });
    await expect(t(429).send(msg)).rejects.toMatchObject({ permanent: false });
    await expect(t(500).send(msg)).rejects.toMatchObject({ permanent: false });
    const down = new ResendTransport("k", "f", (async () => {
      throw new Error("ECONNRESET");
    }) as never);
    await expect(down.send(msg)).rejects.toBeInstanceOf(EmailDeliveryError);
  });

  it("uses the dev outbox only when explicitly allowed", () => {
    expect(selectedTransportName({ RESEND_API_KEY: "k" } as never)).toBe("resend");
    expect(selectedTransportName({ EMAIL_TRANSPORT: "dev_outbox" } as never)).toBe("none");
    expect(selectedTransportName({ EMAIL_TRANSPORT: "dev_outbox", ALLOW_DEV_OUTBOX: "true" } as never)).toBe("dev_outbox");
    expect(selectedTransportName({} as never)).toBe("none");
  });

  it("templates are transactional, escape product titles and never say published", () => {
    expect(msg.text).toContain("123456");
    expect(msg.text).toMatch(/expires in 5 minutes/);
    const c = confirmationEmail("a@b.co", `Mug <script>alert(1)</script>`);
    expect(c.html).not.toContain("<script>");
    expect(c.text).toContain("waiting for approval");
    expect(c.text + c.html).not.toMatch(/published/i);
  });
});
