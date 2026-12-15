/**
 * Transactional mail for guest commerce (receipts and recovery codes).
 *
 * HCG has no approved mail-delivery service for HCG Store yet, and the mission forbids inventing one. So there are only:
 * - "none": nothing is sent. Recovery is then unavailable in practice (the API still answers identically, so it never
 *   reveals whether an address has purchases);
 * - "test-capture" (test mode only): messages are kept, sealed, in mail_outbox for tests and the test pages to read.
 * A real transport (HCG's approved email delivery) plugs in here once it is approved (docs/GUEST-COMMERCE.md, blockers).
 * Receipts never contain a download link or any other lasting credential.
 */
import type { StoreConfig } from "./config";
import { seal, unseal } from "./crypto";
import type { Db } from "./db";

export type MailTemplate = "recovery-code" | "receipt" | "licence-revoked" | "licence-delivered" | "withdrawal-received" | "refund-confirmed" | "founding-late-refund" | "preorder-cancelled" | "interest-confirm";

export interface Mailer {
  readonly transport: "none" | "test-capture";
  send(to: string, template: MailTemplate, body: string): boolean;
}

export function createMailer(cfg: StoreConfig, db: Db, now: () => number): Mailer {
  if (cfg.guestCommerce.mail !== "test-capture" || cfg.mode !== "test") return { transport: "none", send: () => false };
  return {
    transport: "test-capture",
    send(to, template, body) {
      db.prepare("INSERT INTO mail_outbox (transport, recipient_sealed, template, body_sealed, created_at) VALUES ('test-capture', ?, ?, ?, ?)").run(
        seal(cfg.secretKey, to, "mail:to"),
        template,
        seal(cfg.secretKey, body, "mail:body"),
        now(),
      );
      return true;
    },
  };
}

/** TEST ONLY: the captured messages for an address, newest first. */
export function capturedMail(cfg: StoreConfig, db: Db, to: string): { template: MailTemplate; body: string; at: number }[] {
  if (cfg.mode !== "test") return [];
  const rows = db.prepare("SELECT recipient_sealed, template, body_sealed, created_at FROM mail_outbox ORDER BY id DESC").all() as { recipient_sealed: string; template: MailTemplate; body_sealed: string; created_at: number }[];
  return rows
    .filter((r) => unseal(cfg.secretKey, r.recipient_sealed, "mail:to") === to)
    .map((r) => ({ template: r.template, body: unseal(cfg.secretKey, r.body_sealed, "mail:body") ?? "", at: r.created_at }));
}
