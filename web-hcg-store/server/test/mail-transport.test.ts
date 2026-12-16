// @vitest-environment node
/**
 * Transactional mail delivery (docs/EMAIL.md): one message per business event, bounded retries, and diagnostics
 * without content. No provider: the transport here is a test double.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StoreConfig } from "../src/config";
import { openDatabase } from "../src/db";
import { deliveryFailedText, deliveryPendingText, MAIL_TEMPLATES, paymentConfirmationText, subjectOf } from "../src/mail-templates";
import { createMailer, MAIL_BACKOFF_MS, MAIL_MAX_ATTEMPTS, mailDiagnostics, redactDiagnostic, type MailTransport, type OutgoingMail, type TransportResult } from "../src/mailer";

const cfg = (mail: "none" | "test-capture" = "none") => ({ mode: "test", secretKey: randomBytes(32), guestCommerce: { mail } }) as unknown as StoreConfig;
const db = () => openDatabase(mkdtempSync(join(tmpdir(), "hcg-store-mail-")));

function transport(script: (m: OutgoingMail, n: number) => TransportResult | Promise<TransportResult>) {
  const seen: OutgoingMail[] = [];
  const t: MailTransport = { kind: "test-double", deliver: async (m) => { seen.push(m); return script(m, seen.length); } };
  return { t, seen };
}

describe("mail delivery queue", () => {
  it("sends once per idempotency key, with the subject, language and key handed to the provider", async () => {
    const d = db();
    const clock = { t: 1_000_000 };
    const { t, seen } = transport(() => ({ ok: true, providerMessageId: "msg-1" }));
    const m = createMailer(cfg(), d, () => clock.t, t);
    expect(m.transport).toBe("outbox");
    expect(m.send("a@example.test", "licence-delivered", "Delivered.", { key: "order:o1:licence-delivered", lang: "nb", reference: "HCG-1" })).toBe(true);
    expect(m.send("a@example.test", "licence-delivered", "Delivered.", { key: "order:o1:licence-delivered", lang: "nb", reference: "HCG-1" })).toBe(true);
    expect(await m.dispatch()).toEqual({ sent: 1, retrying: 0, failed: 0 });
    expect(await m.dispatch()).toEqual({ sent: 0, retrying: 0, failed: 0 });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ to: "a@example.test", subject: "HCG Store – Lisensen din er levert (HCG-1)", language: "nb", idempotencyKey: "order:o1:licence-delivered" });
  });

  it("retries a temporary failure with growing waits, at most 6 attempts, then marks it failed", async () => {
    const d = db();
    const clock = { t: 1_000_000 };
    const { t, seen } = transport(() => ({ ok: false, permanent: false, code: "throttled" }));
    const m = createMailer(cfg(), d, () => clock.t, t);
    m.send("a@example.test", "receipt", "Order confirmation", { key: "k" });
    for (let i = 0; i < MAIL_MAX_ATTEMPTS - 1; i++) {
      expect(await m.dispatch()).toEqual({ sent: 0, retrying: 1, failed: 0 });
      clock.t += MAIL_BACKOFF_MS[i]! - 1;
      expect(await m.dispatch()).toEqual({ sent: 0, retrying: 0, failed: 0 }); // not due yet
      clock.t += 1;
    }
    expect(await m.dispatch()).toEqual({ sent: 0, retrying: 0, failed: 1 });
    expect(seen).toHaveLength(MAIL_MAX_ATTEMPTS);
    clock.t += 10 * 86_400_000;
    expect(await m.dispatch()).toEqual({ sent: 0, retrying: 0, failed: 0 });
  });

  it("does not retry a permanent failure (a hard bounce); a thrown error is temporary", async () => {
    const d = db();
    const { t } = transport((_m, n) => {
      if (n === 1) throw new Error("socket hang up");
      return { ok: false, permanent: true, code: "hard_bounce" };
    });
    const clock = { t: 0 };
    const m = createMailer(cfg(), d, () => clock.t, t);
    m.send("a@example.test", "receipt", "x", { key: "k" });
    expect(await m.dispatch()).toEqual({ sent: 0, retrying: 1, failed: 0 });
    clock.t += MAIL_BACKOFF_MS[0]!;
    expect(await m.dispatch()).toEqual({ sent: 0, retrying: 0, failed: 1 });
    const [diag] = mailDiagnostics(d) as { status: string; last_error: string; attempts_log: string }[];
    expect(diag).toMatchObject({ status: "failed", last_error: "hard_bounce" });
    expect(JSON.parse(diag!.attempts_log).map((a: { outcome: string; code: string }) => [a.outcome, a.code])).toEqual([["retry", "transport_exception"], ["failed", "hard_bounce"]]);
  });

  it("two dispatchers never send the same message twice", async () => {
    const d = db();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { t, seen } = transport(async () => { await gate; return { ok: true, providerMessageId: null }; });
    const m = createMailer(cfg(), d, () => 0, t);
    m.send("a@example.test", "receipt", "x", { key: "k" });
    const a = m.dispatch();
    const b = m.dispatch();
    release();
    const r = await Promise.all([a, b]);
    expect(r[0].sent + r[1].sent).toBe(1);
    expect(seen).toHaveLength(1);
  });

  it("diagnostics carry no recipient, content or licence token", async () => {
    const d = db();
    const token = "HCGL1.eyJ2IjoxLCJsaWMiOiJ4eHh4In0.c2lnbmF0dXJlc2lnbmF0dXJlc2lnbmF0dXJlc2ln";
    const { t } = transport(() => ({ ok: false, permanent: false, code: "rejected", detail: `550 rejected for player@example.test: ${token} QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo0MTIzNDU2` }));
    const m = createMailer(cfg(), d, () => 0, t);
    m.send("player@example.test", "receipt", "Body text that stays sealed", { key: "k" });
    await m.dispatch();
    const dump = JSON.stringify([d.prepare("SELECT * FROM mail_attempts").all(), mailDiagnostics(d), d.prepare("SELECT last_error, provider_message_id FROM mail_outbox").all()]);
    expect(dump).not.toMatch(/player@example\.test|HCGL1\.ey|Body text|QUJDREVG/);
    expect(dump).toContain("[licence-token]");
    expect(redactDiagnostic("ab ".repeat(200))).toHaveLength(200);
    expect(redactDiagnostic("x".repeat(500))).toBe("[opaque]");
    expect(() => d.prepare("UPDATE mail_attempts SET code = 'x'").run()).toThrow(/append-only/);
  });

  it("refuses a message that contains a licence token", () => {
    const m = createMailer(cfg("test-capture"), db(), () => 0);
    expect(() => m.send("a@example.test", "licence-delivered", "Your key: HCGL1.eyJ2IjoxfQ.sig")).toThrow(/licence token/);
  });

  it("without a transport or test capture, nothing is queued or sent", async () => {
    const d = db();
    const m = createMailer(cfg("none"), d, () => 0);
    expect(m.send("a@example.test", "receipt", "x")).toBe(false);
    expect(await m.dispatch()).toEqual({ sent: 0, retrying: 0, failed: 0 });
    expect((d.prepare("SELECT COUNT(*) AS n FROM mail_outbox").get() as { n: number }).n).toBe(0);
  });
});

describe("templates (nb/en)", () => {
  it("every template has a subject in both languages; order confirmation and licence delivery are separate messages", () => {
    for (const t of MAIL_TEMPLATES) for (const l of ["nb", "en"] as const) expect(subjectOf(t, l)).toMatch(/^HCG Store – \S/);
    expect(subjectOf("receipt", "en")).not.toBe(subjectOf("licence-delivered", "en"));
    expect(() => subjectOf("unknown", "en")).toThrow();
  });

  it("the new notices: no licence, no link, no internal codes; both languages", () => {
    for (const lang of ["nb", "en"] as const) {
      for (const text of [paymentConfirmationText(lang, "HCG-1", "699 kr", "1. februar 2027"), deliveryPendingText(lang, "HCG-1"), deliveryFailedText(lang, "HCG-1")]) {
        expect(text).toContain("HCG-1");
        expect(text).not.toMatch(/HCGL1\.|https?:\/\/|payments_|withdrawal_record|blocked_by/);
      }
    }
    expect(deliveryFailedText("nb", "HCG-1")).toMatch(/Betalingen din er trygg/);
    expect(deliveryFailedText("en", "HCG-1")).toMatch(/Your payment is safe/);
  });
});
