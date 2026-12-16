/**
 * Transactional mail for HCG Store (docs/EMAIL.md).
 *
 * No mail provider is approved yet, and none is chosen here. What exists:
 * - "none": nothing is sent. Recovery is then unavailable in practice (the API still answers identically, so it never
 *   reveals whether an address has purchases);
 * - "test-capture" (test mode only): messages are kept, sealed, in mail_outbox for tests and the test pages to read;
 * - "outbox": the provider-neutral delivery path for when a provider is approved. Messages are queued, sealed, in
 *   mail_outbox with an idempotency key (one message per business event, however often the event is processed), and
 *   `dispatch()` hands them to a `MailTransport` with bounded retries. Every attempt is recorded in mail_attempts as a
 *   diagnostic **without content**: no recipient, no body and no licence token, only the outcome, a short code and a
 *   redacted detail. No production transport is wired: `createMailer` only takes a transport from the caller (tests).
 *
 * Messages never contain a licence token, a download link or any other lasting credential: a licence is fetched on
 * the order page or through "Recover purchases". `send` refuses a body or subject that contains a licence token.
 */
import type { StoreConfig } from "./config";
import { seal, unseal } from "./crypto";
import type { Db } from "./db";
import { subjectOf, type MailLanguage } from "./mail-templates";

export type MailTemplate =
  | "recovery-code" | "receipt" | "payment-confirmation" | "delivery-pending" | "licence-delivered" | "delivery-failed"
  | "licence-revoked" | "withdrawal-received" | "refund-confirmed" | "founding-late-refund" | "preorder-cancelled" | "interest-confirm";

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  template: MailTemplate;
  language: MailLanguage;
  /** Stable per business event; providers that support it get it as their idempotency key too. */
  idempotencyKey: string;
}

/** A provider adapter (Amazon SES, Postmark, Resend, an HCG relay …). `permanent` failures are not retried. */
export type TransportResult = { ok: true; providerMessageId: string | null } | { ok: false; permanent: boolean; code: string; detail?: string };
export interface MailTransport {
  readonly kind: string;
  deliver(m: OutgoingMail): Promise<TransportResult>;
}

export interface SendOptions {
  /** One message per key: a repeated send with the same key is a no-op that reports success. */
  key?: string;
  lang?: MailLanguage;
  /** Order reference for the subject line. */
  reference?: string;
}

export interface Mailer {
  readonly transport: "none" | "test-capture" | "outbox";
  send(to: string, template: MailTemplate, body: string, opts?: SendOptions): boolean;
  /** Hands due messages to the transport ("outbox" only). */
  dispatch(): Promise<{ sent: number; retrying: number; failed: number }>;
}

/** Attempts per message, and the wait after each failed attempt (1 min, 5 min, 30 min, 2 h, 6 h). */
export const MAIL_MAX_ATTEMPTS = 6;
export const MAIL_BACKOFF_MS = [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000];
const LICENCE_TOKEN = /HCGL1\.[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)?/g;
const HAS_LICENCE_TOKEN = /HCGL1\.[A-Za-z0-9_-]{8,}/;

/** A diagnostic as it may be stored: no licence token, email address or long opaque value; at most 200 characters. */
export function redactDiagnostic(s: string): string {
  return s
    .replace(LICENCE_TOKEN, "[licence-token]")
    .replace(/[^\s@<>"']+@[^\s@<>"']+/g, "[address]")
    .replace(/[A-Za-z0-9_+/=-]{32,}/g, "[opaque]")
    .slice(0, 200);
}

export function createMailer(cfg: StoreConfig, db: Db, now: () => number, transport?: MailTransport): Mailer {
  const refuse = () => ({ sent: 0, retrying: 0, failed: 0 });
  const mode: Mailer["transport"] = transport ? "outbox" : cfg.guestCommerce.mail === "test-capture" && cfg.mode === "test" ? "test-capture" : "none";
  if (mode === "none") return { transport: "none", send: () => false, dispatch: async () => refuse() };

  function send(to: string, template: MailTemplate, body: string, opts: SendOptions = {}): boolean {
    const lang = opts.lang ?? "en";
    const subject = subjectOf(template, lang, opts.reference);
    if (HAS_LICENCE_TOKEN.test(body) || HAS_LICENCE_TOKEN.test(subject)) throw new Error("A message must never contain a licence token.");
    const t = now();
    const r = db.prepare(
      `INSERT OR IGNORE INTO mail_outbox (transport, recipient_sealed, template, body_sealed, created_at, idempotency_key, status, language, subject_sealed, next_attempt_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      mode, seal(cfg.secretKey, to, "mail:to"), template, seal(cfg.secretKey, body, "mail:body"), t, opts.key ?? null,
      mode === "test-capture" ? "captured" : "queued", lang, seal(cfg.secretKey, subject, "mail:subject"), mode === "outbox" ? t : null,
    );
    return r.changes > 0 || opts.key !== undefined;
  }

  async function dispatch() {
    const out = { sent: 0, retrying: 0, failed: 0 };
    if (!transport) return out;
    const due = db.prepare("SELECT id FROM mail_outbox WHERE status = 'queued' AND next_attempt_at <= ? ORDER BY next_attempt_at, id LIMIT 20").all(now()) as { id: number }[];
    for (const { id } of due) {
      // Claim it, so a concurrent dispatch never sends the same message twice.
      const claimed = db.prepare("UPDATE mail_outbox SET status = 'sending', attempts = attempts + 1 WHERE id = ? AND status = 'queued'").run(id);
      if (claimed.changes === 0) continue;
      const row = db.prepare("SELECT * FROM mail_outbox WHERE id = ?").get(id) as {
        recipient_sealed: string; body_sealed: string; subject_sealed: string; template: MailTemplate; language: MailLanguage; idempotency_key: string | null; attempts: number;
      };
      const m: OutgoingMail = {
        to: unseal(cfg.secretKey, row.recipient_sealed, "mail:to") ?? "",
        subject: unseal(cfg.secretKey, row.subject_sealed, "mail:subject") ?? "",
        text: unseal(cfg.secretKey, row.body_sealed, "mail:body") ?? "",
        template: row.template, language: row.language, idempotencyKey: row.idempotency_key ?? `mail-${id}`,
      };
      let res: TransportResult;
      try {
        res = await transport.deliver(m);
      } catch (e) {
        res = { ok: false, permanent: false, code: "transport_exception", detail: e instanceof Error ? e.message : String(e) };
      }
      const t = now();
      const record = (outcome: string, code: string | null, detail: string | null) =>
        db.prepare("INSERT INTO mail_attempts (outbox_id, at, attempt, transport, outcome, code, detail) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
          id, t, row.attempts, transport.kind, outcome, code ? redactDiagnostic(code) : null, detail ? redactDiagnostic(detail) : null);
      if (res.ok) {
        db.prepare("UPDATE mail_outbox SET status = 'sent', sent_at = ?, provider_message_id = ?, last_error = NULL WHERE id = ?").run(t, res.providerMessageId ? redactDiagnostic(res.providerMessageId) : null, id);
        record("sent", null, null);
        out.sent++;
      } else if (res.permanent || row.attempts >= MAIL_MAX_ATTEMPTS) {
        db.prepare("UPDATE mail_outbox SET status = 'failed', last_error = ? WHERE id = ?").run(redactDiagnostic(res.code), id);
        record("failed", res.code, res.detail ?? null);
        out.failed++;
      } else {
        db.prepare("UPDATE mail_outbox SET status = 'queued', next_attempt_at = ?, last_error = ? WHERE id = ?").run(t + (MAIL_BACKOFF_MS[row.attempts - 1] ?? MAIL_BACKOFF_MS[MAIL_BACKOFF_MS.length - 1]!), redactDiagnostic(res.code), id);
        record("retry", res.code, res.detail ?? null);
        out.retrying++;
      }
    }
    return out;
  }

  return { transport: mode, send, dispatch };
}

/** Delivery diagnostics for support: status and codes only, never the recipient or the content. */
export function mailDiagnostics(db: Db, limit = 50) {
  return db.prepare(
    `SELECT o.id, o.template, o.language, o.status, o.attempts, o.created_at, o.sent_at, o.last_error,
            (SELECT json_group_array(json_object('at', a.at, 'attempt', a.attempt, 'outcome', a.outcome, 'code', a.code)) FROM mail_attempts a WHERE a.outbox_id = o.id) AS attempts_log
     FROM mail_outbox o WHERE o.transport = 'outbox' ORDER BY o.id DESC LIMIT ?`,
  ).all(limit);
}

/** TEST ONLY: the captured messages for an address, newest first. */
export function capturedMail(cfg: StoreConfig, db: Db, to: string): { template: MailTemplate; body: string; subject: string; at: number }[] {
  if (cfg.mode !== "test") return [];
  const rows = db.prepare("SELECT recipient_sealed, template, body_sealed, subject_sealed, created_at FROM mail_outbox ORDER BY id DESC").all() as { recipient_sealed: string; template: MailTemplate; body_sealed: string; subject_sealed: string | null; created_at: number }[];
  return rows
    .filter((r) => unseal(cfg.secretKey, r.recipient_sealed, "mail:to") === to)
    .map((r) => ({
      template: r.template, body: unseal(cfg.secretKey, r.body_sealed, "mail:body") ?? "",
      subject: r.subject_sealed ? unseal(cfg.secretKey, r.subject_sealed, "mail:subject") ?? "" : "", at: r.created_at,
    }));
}
