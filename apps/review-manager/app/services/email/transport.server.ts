// Outgoing email (decision 0006). Only two transactional messages exist in the MVP:
// the verification code (spec 3.5) and the submission confirmation (spec 3.8).
// No invitations or reminders (spec 1.3).
//
// Transports:
// - resend: https://api.resend.com (RESEND_API_KEY). The production transport.
// - dev_outbox: development only, refused unless ALLOW_DEV_OUTBOX=true. Messages are stored
//   encrypted in app_settings and shown on the embedded admin page so the flow can be tested
//   before the Resend account exists. Never selected implicitly.
// - none: nothing configured; sending fails with a controlled error (spec 9.3 "OTP delivery failure").
// Addresses, subjects with personal data and codes are never logged.

import db from "../../db.server";
import { decrypt, encrypt } from "../../lib/crypto.server";
import { log } from "../logger.server";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailTransport {
  readonly name: string;
  send(msg: EmailMessage): Promise<void>;
}

export class EmailDeliveryError extends Error {
  constructor(
    message: string,
    public permanent: boolean,
  ) {
    super(message);
    this.name = "EmailDeliveryError";
  }
}

export const DEFAULT_FROM = "Typetees <reviews@typetees.com>";

export class ResendTransport implements EmailTransport {
  readonly name = "resend";
  constructor(
    private apiKey: string,
    private from: string,
    private fetchImpl: typeof fetch = fetch,
  ) {}
  async send(msg: EmailMessage) {
    let res: Response;
    try {
      res = await this.fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: this.from, to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new EmailDeliveryError("email provider unreachable", false);
    }
    if (res.ok) return;
    // 4xx other than rate limiting won't succeed on retry (bad key, unverified domain, invalid address).
    const permanent = res.status >= 400 && res.status < 500 && res.status !== 429;
    let detail = "";
    try {
      const body = (await res.json()) as { name?: string; message?: string };
      detail = `${body.name ?? ""} ${body.message ?? ""}`.trim().slice(0, 200);
    } catch {
      /* no body */
    }
    throw new EmailDeliveryError(`email provider refused (${res.status}) ${detail}`.trim(), permanent);
  }
}

const OUTBOX_KEY = "dev_outbox";
const OUTBOX_MAX = 20;

export interface OutboxEntry {
  at: string;
  to: string;
  subject: string;
  text: string;
}

export class DevOutboxTransport implements EmailTransport {
  readonly name = "dev_outbox";
  async send(msg: EmailMessage) {
    const row = await db.appSetting.findUnique({ where: { key: OUTBOX_KEY } });
    const list = Array.isArray(row?.value) ? (row.value as string[]) : [];
    const entry = encrypt(JSON.stringify({ at: new Date().toISOString(), to: msg.to, subject: msg.subject, text: msg.text } satisfies OutboxEntry));
    const value = [entry, ...list].slice(0, OUTBOX_MAX);
    await db.appSetting.upsert({ where: { key: OUTBOX_KEY }, create: { key: OUTBOX_KEY, value }, update: { value } });
    log.info("email.dev_outbox", { subjectKind: msg.subject.startsWith("Your") ? "code" : "other" });
  }
}

export async function readDevOutbox(): Promise<OutboxEntry[]> {
  if (selectedTransportName() !== "dev_outbox") return [];
  const row = await db.appSetting.findUnique({ where: { key: OUTBOX_KEY } });
  const list = Array.isArray(row?.value) ? (row.value as string[]) : [];
  return list.flatMap((t) => {
    try {
      return [JSON.parse(decrypt(t)) as OutboxEntry];
    } catch {
      return [];
    }
  });
}

class NoTransport implements EmailTransport {
  readonly name = "none";
  async send(): Promise<void> {
    throw new EmailDeliveryError("no email transport configured", false);
  }
}

export function selectedTransportName(env: NodeJS.ProcessEnv = process.env): "resend" | "dev_outbox" | "none" {
  if (env.RESEND_API_KEY) return "resend";
  if (env.EMAIL_TRANSPORT === "dev_outbox" && env.ALLOW_DEV_OUTBOX === "true") return "dev_outbox";
  return "none";
}

let override: EmailTransport | null = null;
/** Tests only. */
export function setEmailTransportForTests(t: EmailTransport | null) {
  override = t;
}

export function emailTransport(env: NodeJS.ProcessEnv = process.env): EmailTransport {
  if (override) return override;
  switch (selectedTransportName(env)) {
    case "resend":
      return new ResendTransport(env.RESEND_API_KEY as string, env.EMAIL_FROM || DEFAULT_FROM);
    case "dev_outbox":
      return new DevOutboxTransport();
    default:
      return new NoTransport();
  }
}
