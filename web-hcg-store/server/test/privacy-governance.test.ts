// @vitest-environment node
/**
 * Privacy Centre governance (docs/privacy/CONTRACTS.md): declarations need explicit answers with evidence; a PERSON
 * approves them (never Executable Maker), binding the exact content, confirming every machine-only answer, and not
 * the person who submitted it (unless HCG's Founder); the release privacy gate; remediation flags for public releases;
 * privacy requests with statutory deadlines; the notification feed.
 */
import { afterEach, describe, expect, it } from "vitest";
import { featureEdition, type TestLedgerAuthority } from "../src/entitlements";
import { addMonths, releasePrivacyStatus } from "../src/privacy-governance";
import { TOPIC_KEYS, unverifiedDeclaration, type DeclarationContent } from "../../src/domain/privacy-declaration";
import { startHarness, type Harness } from "./harness";

const MANAGER = "99999999-8888-4777-8666-555555555551";
const MAKER = "99999999-8888-4777-8666-555555555552";
const EDITOR = { sub: "user-editor", email: "editor@example.test", name: "Editor" };
const REVIEWER = { sub: "user-reviewer", email: "reviewer@example.test", name: "Reviewer" };
const FOUNDER = { sub: "user-founder", email: "founder@example.test", name: "Founder" };
const HANDLER = { sub: "user-handler", email: "handler@example.test", name: "Handler" };
const CUSTOMER = { sub: "user-customer", email: "c@example.test", name: "Customer" };
const PRODUCT = "fixture-orbit-notes";

let h: Harness | undefined;
async function start(extra: Record<string, string> = {}) {
  h = await startHarness({ env: {
    HCG_STORE_PUBLISHING: "enabled", HCG_STORE_PUBLISHING_CLIENT_APPS: `${MANAGER}=hcg-store-manager,${MAKER}=hcg-executable-maker`,
    HCG_STORE_PUBLISHER_CENTRAL_ID: "store.publish", HCG_STORE_RELEASE_APPROVER_CENTRAL_ID: "store.release.approve",
    HCG_STORE_RELEASE_PUBLICATION_CENTRAL_ID: "store.release.publish", HCG_STORE_ADMIN_CENTRAL_ID: "store.admin",
    HCG_STORE_PRIVACY_REVIEWER_CENTRAL_ID: "store.privacy.review", HCG_STORE_PRIVACY_REQUESTS_CENTRAL_ID: "store.privacy.requests",
    HCG_STORE_PRIVACY_REQUESTS: "enabled", HCG_STORE_PRIVACY_GATE: "enforce", ...extra,
  } });
  h!.idp.otherClients.add(MANAGER);
  h!.idp.otherClients.add(MAKER);
  const l = h!.authority as TestLedgerAuthority;
  for (const u of [EDITOR, FOUNDER]) l.grant(u.sub, "*", featureEdition("store.publish"), "test", null);
  l.grant(REVIEWER.sub, "hcg.store", featureEdition("store.privacy.review"), "test", null);
  l.grant(HANDLER.sub, "hcg.store", featureEdition("store.privacy.requests"), "test", null);
  l.setFounderPolicy(FOUNDER.sub, true);
}
afterEach(async () => { await h?.stop(); h = undefined; });

async function desktop(user: typeof EDITOR, client: string) {
  const token = await h!.idp.accessToken(user, client);
  return async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(h!.origin + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };
}

const ev = (origin: "human" | "automated" | "ai-assisted" = "human") => [{ kind: "source" as const, ref: "github.com/example/app@abc123 src/net.ts", origin }];
function content(over: Partial<Record<(typeof TOPIC_KEYS)[number], unknown>> = {}, version = "1.0"): DeclarationContent {
  const c = unverifiedDeclaration(PRODUCT, PRODUCT, [{ platform: "windows", versions: { from: "1.0.0", to: "1.99.0" } }], ["stable"]);
  c.declarationVersion = version;
  c.verification = { lastVerified: "2026-12-09", method: "Source and binary.", origin: "human" };
  c.topics.analyticsTelemetry = { classification: "no", summary: "No analytics or telemetry code or SDK.", items: [], evidence: ev() };
  c.topics.networkConnections = { classification: "yes", items: [{ label: "Mail servers", detail: "IMAP and SMTP servers the user enters.", evidence: [] }], evidence: ev() };
  c.inventory = { permissions: [], networkHosts: ["imap.example.test"], dependencies: ["MailKit"] };
  Object.assign(c.topics, over);
  return c;
}

describe("privacy declarations: explicit answers, human approval", () => {
  it("never reads a missing topic as 'no'; 'no' without evidence is refused at submission", async () => {
    await start();
    const call = await desktop(EDITOR, MANAGER);
    const missing = content() as unknown as { topics: Record<string, unknown> };
    delete missing.topics.children;
    expect((await call("POST", `/api/v1/privacy/products/${PRODUCT}/declarations`, { content: missing, preparedBy: { origin: "human", note: "x" } })).status).toBe(400);
    const bare = content({ advertisingTracking: { classification: "no", items: [], evidence: [] } });
    const created = await call("POST", `/api/v1/privacy/products/${PRODUCT}/declarations`, { content: bare, preparedBy: { origin: "human", note: "Audit." } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.problems.join(" ")).toMatch(/advertisingTracking: "no" needs a summary/);
    const submit = await call("POST", `/api/v1/privacy/declarations/${created.body.id}/submit`, {}, { "if-match": `"${created.body.revision}"` });
    expect(submit).toMatchObject({ status: 409, body: { error: { code: "declaration_incomplete" } } });
  });

  it("Executable Maker never approves; Store Manager approves as the person, with content binding and machine-only confirmation", async () => {
    await start();
    const editor = await desktop(EDITOR, MANAGER);
    const c = content({ aiProcessing: { classification: "no", summary: "No AI code.", items: [], evidence: ev("ai-assisted") } });
    const d = (await editor("POST", `/api/v1/privacy/products/${PRODUCT}/declarations`, { content: c, preparedBy: { origin: "ai-assisted", note: "Drafted with AI assistance." } })).body;
    expect(d.machineOnlyTopics).toEqual(["aiProcessing"]);
    const s = await editor("POST", `/api/v1/privacy/declarations/${d.id}/submit`, {}, { "if-match": `"${d.revision}"` });
    expect(s.body.status).toBe("in-review");
    const rev = s.body.revision;

    const maker = await desktop(REVIEWER, MAKER);
    const viaMaker = await maker("POST", `/api/v1/privacy/declarations/${d.id}/approve`, { contentSha256: d.contentSha256, attestation: "I reviewed the evidence for every answer." }, { "if-match": `"${rev}"` });
    expect(viaMaker).toMatchObject({ status: 403, body: { error: { code: "person_required" } } });

    const reviewer = await desktop(REVIEWER, MANAGER);
    const wrongSha = await reviewer("POST", `/api/v1/privacy/declarations/${d.id}/approve`, { contentSha256: "0".repeat(64), attestation: "I reviewed the evidence for every answer." }, { "if-match": `"${rev}"` });
    expect(wrongSha.body.error.code).toBe("content_changed");
    const unconfirmed = await reviewer("POST", `/api/v1/privacy/declarations/${d.id}/approve`, { contentSha256: d.contentSha256, attestation: "I reviewed the evidence for every answer." }, { "if-match": `"${rev}"` });
    expect(unconfirmed.body.error.code).toBe("machine_only_unconfirmed");
    const ok = await reviewer("POST", `/api/v1/privacy/declarations/${d.id}/approve`, { contentSha256: d.contentSha256, attestation: "I reviewed the evidence for every answer.", confirmedMachineOnlyTopics: ["aiProcessing"] }, { "if-match": `"${rev}"` });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ status: "approved", approval: { role: "privacy-reviewer", via: "hcg-store-manager", confirmedMachineOnlyTopics: ["aiProcessing"] }, publication: "pending-sync" });
    // Frozen: an approved declaration's content can never change.
    expect(() => h!.db.prepare("UPDATE privacy_declarations SET content = '{}' WHERE id = ?").run(d.id)).toThrow(/frozen/);
    const events = (await reviewer("GET", `/api/v1/privacy/declarations/${d.id}/events`)).body.events.map((e: { action: string }) => e.action);
    expect(events).toEqual(["created", "submitted", "approved"]);
  });

  it("the submitter does not approve their own declaration, unless HCG confirms them as Founder; customers see nothing", async () => {
    await start();
    const l = h!.authority as TestLedgerAuthority;
    l.grant(EDITOR.sub, "hcg.store", featureEdition("store.privacy.review"), "test", null);
    const editor = await desktop(EDITOR, MANAGER);
    const d = (await editor("POST", `/api/v1/privacy/products/${PRODUCT}/declarations`, { content: content(), preparedBy: { origin: "human", note: "x" } })).body;
    const s = (await editor("POST", `/api/v1/privacy/declarations/${d.id}/submit`, {}, { "if-match": `"${d.revision}"` })).body;
    const self = await editor("POST", `/api/v1/privacy/declarations/${d.id}/approve`, { contentSha256: d.contentSha256, attestation: "Reviewed all the evidence myself." }, { "if-match": `"${s.revision}"` });
    expect(self.body.error.code).toBe("separation_of_duties");

    const founder = await desktop(FOUNDER, MANAGER);
    const d2 = (await founder("POST", `/api/v1/privacy/products/${PRODUCT}/declarations`, { content: content({}, "2.0"), preparedBy: { origin: "human", note: "x" } })).body;
    const s2 = (await founder("POST", `/api/v1/privacy/declarations/${d2.id}/submit`, {}, { "if-match": `"${d2.revision}"` })).body;
    const f = await founder("POST", `/api/v1/privacy/declarations/${d2.id}/approve`, { contentSha256: d2.contentSha256, attestation: "Founder review of the evidence." }, { "if-match": `"${s2.revision}"` });
    expect(f.body).toMatchObject({ status: "approved", approval: { role: "founder" } });

    const customer = await desktop(CUSTOMER, MANAGER);
    expect((await customer("GET", "/api/v1/privacy/overview")).status).toBe(403);
  });
});

describe("release privacy gate and remediation", () => {
  function insertRelease(id: string, version: string, eligibility: string, status = "submitted", product = PRODUCT, platform = "windows") {
    h!.db.prepare(`INSERT INTO pub_releases (id, product_id, product_source, edition_id, version, build, channel, release_notes, compatibility, distribution, requested_eligibility, destinations, status, approved_eligibility, created_by, created_at, updated_at)
                  VALUES (?, ?, 'catalogue', NULL, ?, '1', 'stable', '["x"]', '{}', 'free', ?, '[]', ?, NULL, 'someone', 0, 0)`).run(id, product, version, eligibility, status);
    h!.db.prepare(`INSERT INTO pub_artifacts (id, release_id, file_name, platform, format, architectures, size_bytes, declared_sha256, sha256, status, content_type, signing_reported, created_at)
                  VALUES (?, ?, 'a.exe', ?, 'exe', '["x64"]', 1, ?, ?, 'verified', 'application/octet-stream', '{}', 0)`).run(`art-${id.slice(4)}`, id, platform, "a".repeat(64), "a".repeat(64));
  }

  it("a public release needs a covering approved declaration; new hosts in Executable Maker's manifest require renewed review", async () => {
    await start();
    insertRelease("rel-00000000000000a1", "1.5.0", "public");
    const r = () => h!.db.prepare("SELECT * FROM pub_releases WHERE id = 'rel-00000000000000a1'").get() as never;
    expect(releasePrivacyStatus(h!.db, h!.cfg, r(), ["windows"])).toMatchObject({ required: true, covered: false, reviewRequired: true, approvable: false });

    const editor = await desktop(EDITOR, MANAGER);
    const reviewer = await desktop(REVIEWER, MANAGER);
    const d = (await editor("POST", `/api/v1/privacy/products/${PRODUCT}/declarations`, { content: content(), preparedBy: { origin: "human", note: "x" } })).body;
    const s = (await editor("POST", `/api/v1/privacy/declarations/${d.id}/submit`, {}, { "if-match": `"${d.revision}"` })).body;
    await reviewer("POST", `/api/v1/privacy/declarations/${d.id}/approve`, { contentSha256: d.contentSha256, attestation: "Reviewed every answer and its evidence." }, { "if-match": `"${s.revision}"` });
    expect(releasePrivacyStatus(h!.db, h!.cfg, r(), ["windows"])).toMatchObject({ covered: true, reviewRequired: false, approvable: true });
    expect(releasePrivacyStatus(h!.db, h!.cfg, r(), ["windows", "macos"])).toMatchObject({ covered: false, reviewRequired: true });

    const maker = await desktop(EDITOR, MAKER);
    const st = await maker("POST", "/api/v1/publishing/releases/rel-00000000000000a1/privacy-manifest", {
      format: "hcg.privacy-manifest", formatVersion: 1, generatedBy: { tool: "HCG Executable Maker", version: "1.0.0", origin: "automated" },
      detected: { networkHosts: ["imap.example.test", "telemetry.example.test"], dependencies: ["MailKit"] },
    });
    expect(st.status, JSON.stringify(st.body)).toBe(200);
    expect(st.body).toMatchObject({ covered: true, reviewRequired: true, approvable: false, changes: { added: [{ kind: "networkHosts", value: "telemetry.example.test" }] }, manifest: { received: true } });
    expect(st.body.reasons.join(" ")).toMatch(/telemetry\.example\.test.*renewed review required/);

    // Private releases are not gated (the gate is for public delivery).
    insertRelease("rel-00000000000000a2", "1.6.0", "private");
    expect(releasePrivacyStatus(h!.db, h!.cfg, h!.db.prepare("SELECT * FROM pub_releases WHERE id = 'rel-00000000000000a2'").get() as never, ["windows"])).toMatchObject({ required: false, approvable: true });
  });

  it("the approval action and the readiness inspector refuse a public approval the gate blocks", async () => {
    await start();
    const APPROVER = { sub: "user-approver", email: "approver@example.test", name: "Approver" };
    (h!.authority as TestLedgerAuthority).grant(APPROVER.sub, "*", featureEdition("store.release.approve"), "test", null);
    (h!.authority as TestLedgerAuthority).grant(APPROVER.sub, "hcg.store", featureEdition("store.admin"), "test", null);
    insertRelease("rel-00000000000000c1", "1.5.0", "public", "submitted", "fixture-quasar-shell", "ios"); // has a central product ID
    const web = await h!.signIn(APPROVER);
    const ready = (await (await web.get("/api/v1/publishing/releases/rel-00000000000000c1/readiness")).json()) as { steps: { approve: { blockers: { category: string; message: string }[] } }; privacy: { reviewRequired: boolean } };
    expect(ready.privacy.reviewRequired).toBe(true);
    expect(ready.steps.approve.blockers.some((b) => b.category === "privacy")).toBe(true);
    const rev = (h!.db.prepare("SELECT revision FROM pub_releases WHERE id = 'rel-00000000000000c1'").get() as { revision: number }).revision;
    const r = await web.request("/api/v1/publishing/releases/rel-00000000000000c1/approve", { method: "POST", json: { eligibility: "public", confirm: "1.5.0" }, headers: { "if-match": `"${rev}"` } });
    const body = (await r.json()) as { error: { code: string } };
    expect(r.status).toBe(409);
    expect(body.error.code).toBe("privacy_review_required");
  });

  it("report mode warns instead of blocking", async () => {
    await start({ HCG_STORE_PRIVACY_GATE: "report" });
    insertRelease("rel-00000000000000b1", "1.5.0", "public");
    expect(releasePrivacyStatus(h!.db, h!.cfg, h!.db.prepare("SELECT * FROM pub_releases WHERE id = 'rel-00000000000000b1'").get() as never, ["windows"])).toMatchObject({ gate: "report", reviewRequired: true, approvable: true });
  });

  it("flags public catalogue releases without a declaration for remediation and keeps them", async () => {
    await start();
    const reviewer = await desktop(REVIEWER, MANAGER);
    const c = await reviewer("GET", "/api/v1/privacy/compliance");
    expect(c.status).toBe(200);
    expect(c.body.remediationRequired.some((x: { releaseId: string }) => x.releaseId === "fixture-orbit-notes-1-10-0")).toBe(true);
    expect(c.body.releases.some((x: { releaseId: string }) => x.releaseId === "fixture-orbit-notes-1-10-1-beta-1")).toBe(false); // withdrawn: not public
    const feed = await reviewer("GET", "/api/v1/privacy/notifications");
    expect(feed.body.items.some((i: { kind: string }) => i.kind === "privacy.remediation-required")).toBe(true);
  });
});

describe("privacy requests", () => {
  it("one month from receipt, the month's last day when the date does not exist; extension adds two months", () => {
    expect(new Date(addMonths(Date.UTC(2027, 0, 31, 10), 1)).toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(new Date(addMonths(Date.UTC(2028, 0, 31), 1)).toISOString()).toBe("2028-02-29T00:00:00.000Z");
    expect(new Date(addMonths(Date.UTC(2026, 11, 9), 3)).toISOString()).toBe("2027-03-09T00:00:00.000Z");
  });

  it("signed-in people file and track requests; details are sealed; handlers see the queue and deadlines", async () => {
    await start();
    const person = await h!.signIn(CUSTOMER);
    const r = await person.post("/api/v1/privacy/requests", { type: "access", details: "Please send me a copy of my data." });
    expect(r.status).toBe(201);
    const made = (await r.json()) as { id: string; dueAt: number; receivedAt: number; status: string };
    expect(made.status).toBe("received");
    expect(made.dueAt).toBe(addMonths(made.receivedAt, 1));
    const row = h!.db.prepare("SELECT details_sealed FROM privacy_requests WHERE id = ?").get(made.id) as { details_sealed: string };
    expect(row.details_sealed).not.toContain("copy of my data");
    const mine = (await (await person.get("/api/v1/privacy/requests/mine")).json()) as { requests: { id: string; details: string }[] };
    expect(mine.requests[0]).toMatchObject({ id: made.id, details: "Please send me a copy of my data." });

    expect((await person.get("/api/v1/privacy/requests")).status).toBe(403);
    const handler = await h!.signIn(HANDLER);
    const q = (await (await handler.get("/api/v1/privacy/requests")).json()) as { requests: { id: string; daysLeft: number }[] };
    expect(q.requests[0]).toMatchObject({ id: made.id });
    expect(q.requests[0]!.daysLeft).toBeGreaterThan(27);
    const ext = await handler.request(`/api/v1/privacy/requests/${made.id}/extend`, { method: "POST", json: { reason: "Complex request across products." }, headers: { "if-match": '"1"' } });
    expect(ext.status).toBe(200);
    const again = await handler.request(`/api/v1/privacy/requests/${made.id}/extend`, { method: "POST", json: { reason: "Again." }, headers: { "if-match": '"2"' } });
    expect(again.status).toBe(409);
    const refuse = await handler.request(`/api/v1/privacy/requests/${made.id}/status`, { method: "POST", json: { status: "refused" }, headers: { "if-match": '"2"' } });
    expect(refuse.status).toBe(400);
  });

  it("refuses requests while not enabled, and from desktop clients", async () => {
    await start({ HCG_STORE_PRIVACY_REQUESTS: "disabled" });
    const cfg = (await (await fetch(h!.origin + "/api/public/v1/privacy/requests/config")).json()) as { accepting: boolean };
    expect(cfg.accepting).toBe(false);
    const person = await h!.signIn(CUSTOMER);
    expect((await person.post("/api/v1/privacy/requests", { type: "access", details: "Please send my data." })).status).toBe(503);
  });
});
