/**
 * St-4 operator command for the never-paid verification offer (verification-offer.ts, docs/COMMERCIAL-READINESS-003.md).
 * Runs on the server (over SSH), never over HTTP, and only while HCG_STORE_VERIFICATION_OFFER=authorized.
 *
 *   node server-dist/verification.mjs link        a one-time link for the founder (printed once, valid 30 minutes)
 *   node server-dist/verification.mjs resolve     replays a payment request whose outcome is unknown (same request, same
 *                                                 idempotency key) to learn HCG Payments' answer; run before reconcile
 *   node server-dist/verification.mjs reconcile   V8: every verification order final, unpaid, nothing delivered;
 *                                                 compared with HCG Payments' read-back; recorded in the audit
 *   node server-dist/verification.mjs audit       the audit trail (ids only)
 *
 * Prints no e-mail address, checkout URL or payment details, except the link itself on `link`.
 */
import { parseStoreConfig } from "./config";
import { openDatabase } from "./db";
import { HcgPaymentsStoreOrders } from "./payments-contract";
import { issueVerificationLink, reconcileVerification, resolveVerification, verificationAudit } from "./verification-offer";

const cfg = parseStoreConfig(process.env);
delete process.env.HCG_STORE_LICENSE_SIGNING_KEY;
const vo = cfg.guestCommerce.verificationOffer;
const out = (v: unknown) => process.stdout.write(JSON.stringify(v, null, 2) + "\n");
if (!vo) {
  out({ error: "verification_offer_off", note: "Set HCG_STORE_VERIFICATION_OFFER=authorized with the founder's authorization reference first." });
  process.exit(1);
}
const db = openDatabase(cfg.dataDir);
const now = Date.now();
const cmd = process.argv[2];
try {
  if (cmd === "link") {
    const r = issueVerificationLink(db, vo.authorizationRef, now);
    if ("error" in r) {
      out({ error: `verification_${r.error}`, note: r.error === "unresolved" ? "HCG Payments' answer to a payment request is unknown. Run `resolve` first." : "This authorization's verification has been started or completed. A new one needs a new authorization reference." });
      process.exitCode = 1;
    } else out({ url: `${cfg.publicOrigin}/api/v1/verification/${r.token}`, expiresAt: new Date(r.expiresAt).toISOString(), note: "One use. Open it in the founder's browser; never paste it into evidence." });
  } else if (cmd === "resolve") {
    if (!cfg.hcgPayments) throw new Error("HCG Payments is not configured.");
    const r = await resolveVerification(db, new HcgPaymentsStoreOrders(cfg.hcgPayments, Date.now), vo.authorizationRef, vo.email, cfg.mode, Date.now);
    out({ authorizationRef: vo.authorizationRef, resolved: r, note: r.length ? "Then run `reconcile`." : "Nothing unresolved." });
    if (r.some((x) => x.outcome === "unknown")) process.exitCode = 1;
  } else if (cmd === "reconcile") {
    const prs = db.prepare("SELECT payment_request_id FROM orders WHERE verification_ref = ? AND payment_request_id IS NOT NULL").all(vo.authorizationRef) as { payment_request_id: string }[];
    const gateway = cfg.hcgPayments ? new HcgPaymentsStoreOrders(cfg.hcgPayments, Date.now) : null;
    const remote: Record<string, string | null> = {};
    for (const { payment_request_id: id } of prs) remote[id] = gateway ? await gateway.get(id).then((v) => v.status, () => null) : null;
    const r = reconcileVerification(db, vo.authorizationRef, now, remote);
    out(r);
    if (r.result !== "ok") process.exitCode = 1;
  } else if (cmd === "audit") {
    out({ authorizationRef: vo.authorizationRef, audit: verificationAudit(db, vo.authorizationRef) });
  } else {
    out({ error: "Use: link | resolve | reconcile | audit" });
    process.exitCode = 1;
  }
} finally {
  db.close();
}
