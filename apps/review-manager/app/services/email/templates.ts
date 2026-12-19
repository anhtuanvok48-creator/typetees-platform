// Plain transactional emails (spec 3.5: a security message, not marketing). No tracking,
// no images, no links other than none needed. Product titles are escaped in HTML.

import type { EmailMessage } from "./transport.server";

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

function wrap(body: string) {
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#FFFFFF;color:#111318;font-family:'Be Vietnam Pro',Arial,sans-serif;font-size:15px;line-height:1.5">${body}<p style="margin-top:32px;color:#111318;font-size:12px">Typetees</p></body></html>`;
}

export function codeEmail(to: string, code: string, minutes: number): EmailMessage {
  return {
    to,
    subject: "Your Typetees review verification code",
    text: `Your verification code is ${code}\n\nIt expires in ${minutes} minutes and can be used once. Enter it on the review page to continue.\n\nIf you didn't ask to write a review, you can ignore this email.\n\nTypetees`,
    html: wrap(
      `<p>Your verification code is</p><p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:8px 0 16px">${esc(code)}</p><p>It expires in ${minutes} minutes and can be used once. Enter it on the review page to continue.</p><p>If you didn't ask to write a review, you can ignore this email.</p>`,
    ),
  };
}

export function confirmationEmail(to: string, productTitle: string): EmailMessage {
  return {
    to,
    subject: "We received your Typetees review",
    text: `Thank you for sharing your experience with ${productTitle}! Your review has been submitted and is waiting for approval.\n\nTypetees`,
    html: wrap(`<p>Thank you for sharing your experience with <strong>${esc(productTitle)}</strong>! Your review has been submitted and is waiting for approval.</p>`),
  };
}
