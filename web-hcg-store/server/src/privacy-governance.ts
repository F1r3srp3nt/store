/**
 * Privacy Centre governance on the HCG Store server (contract: docs/privacy/CONTRACTS.md).
 *
 *   Product privacy declarations: drafts, human review (submit, approve, request changes, reject), version history,
 *   append-only events, previews, publication state against the deployed catalogue.
 *   Release privacy gate: a public release is approved and published only when an APPROVED declaration covers it
 *   (product, platforms, version range, channel) and Executable Maker's privacy manifest adds nothing the declaration
 *   does not list. Existing public releases without one are flagged for remediation, never removed.
 *   Privacy requests (rights centre): signed-in people, identity = their HCG Connect session; statutory deadline one
 *   month from receipt, extendable once by two months (GDPR art. 12(3)); details sealed with the Store key.
 *   Notification feed for authorised personnel (pending reviews, deadlines, remediation): no requester personal data.
 *
 * Approval is always a person's explicit act (browser or HCG Store Manager with that person's HCG Connect token),
 * bound to the exact content (SHA-256), with an attestation, and with every topic that rests only on automated or
 * AI-assisted evidence confirmed one by one. Executable Maker and every other client never approve.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import {
  canonicalJson, contentProblems, covers, DECLARATION_TOPICS, DeclarationContent, inventoryChanges, Inventory, machineOnlyTopics, ORIGINS, TOPIC_KEYS,
  unverifiedTopics, type CatalogueDeclaration, type TopicKey,
} from "../../src/domain/privacy-declaration";
import type { StoreConfig } from "./config";
import { seal, sha256Hex, unseal } from "./crypto";
import { compareSemver } from "../../src/domain/version";
import type { Db } from "./db";
import { transaction } from "./db";
import { errorJson, HttpError, json, readJson, send } from "./http";
import type { Actor } from "./publishing";
import { findProduct, type Registry } from "./registry";
/** HCG Store's central product ID (publishing.ts STORE_CENTRAL_PRODUCT_ID; repeated to avoid an import cycle). */
const STORE_CENTRAL_PRODUCT_ID = "hcg.store";

type Permission = "publish" | "approve" | "publication" | "offers" | "admin" | "privacy-review" | "privacy-requests";
export interface PrivacyKit {
  actorOf: (req: IncomingMessage) => Promise<Actor>;
  assertCsrf: (req: IncomingMessage, actor: Actor) => void;
  permitted: (actor: Actor, permission: Permission, productId: string) => Promise<boolean>;
  centralFounder: (actor: Actor) => Promise<{ confirmed: boolean; displayName: string | null; unavailable?: string }>;
  rateLimit: (key: string, perMinute: number) => void;
  uploadSourceOf: (actor: Actor) => { via: string; client: string | null; app?: string | null };
  isAdministrator: (actor: Actor) => Promise<boolean>;
}

const DAY = 24 * 3600 * 1000;

export const REQUEST_TYPES = ["access", "rectification", "erasure", "restriction", "objection", "portability", "withdraw-consent", "automated-decision", "other"] as const;
const OPEN_REQUEST = new Set(["received", "identity-check", "in-progress"]);

/** The same calendar day `months` later (UTC); the month's last day when that day does not exist (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(at: number, months: number): number {
  const d = new Date(at);
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + months, day = d.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(day, last), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
}

export const PrivacyManifest = z.strictObject({
  format: z.literal("hcg.privacy-manifest"),
  formatVersion: z.literal(1),
  generatedBy: z.strictObject({ tool: z.string().min(1).max(100), version: z.string().min(1).max(64), origin: z.enum(["automated", "ai-assisted"]) }),
  declarationVersion: z.string().regex(/^\d+\.\d+$/).optional(),
  detected: z.strictObject({
    // The same limits as a declaration's inventory (src/domain/privacy-declaration.ts), so anything detected can be declared.
    permissions: z.array(z.string().min(1).max(200)).max(100).optional(),
    networkHosts: z.array(z.string().min(1).max(253)).max(200).optional(),
    dependencies: z.array(z.string().min(1).max(200)).max(400).optional(),
  }),
  notes: z.array(z.string().min(1).max(500)).max(40).optional(),
});
export type PrivacyManifest = z.infer<typeof PrivacyManifest>;

type DeclRow = {
  id: string; product_id: string; declaration_version: string; content: string; content_sha256: string; status: string; revision: number;
  prepared_origin: string; prepared_note: string; based_on: string | null; created_by: string; created_via: string; created_at: number; updated_at: number;
  submitted_by: string | null; submitted_at: number | null; decided_by: string | null; decided_at: number | null; decided_role: string | null; decided_via: string | null;
  attestation: string | null; confirmed_machine_topics: string | null; decision_reason: string | null; superseded_by: string | null;
};
type RequestRow = { id: string; type: string; product_id: string | null; requester_sub: string; identity_method: string; details_sealed: string; status: string; received_at: number; due_at: number; extended_due_at: number | null; closed_at: number | null; revision: number };
export interface ReleaseLike { id: string; product_id: string; version: string; channel: string; status: string; requested_eligibility: string; approved_eligibility: string | null }

export const contentSha = (c: DeclarationContent) => sha256Hex(canonicalJson(c));

/** Approved (not superseded) declarations of a product, newest approval first. */
function approvedOf(db: Db, productId: string): DeclRow[] {
  return db.prepare("SELECT * FROM privacy_declarations WHERE product_id = ? AND status = 'approved' ORDER BY decided_at DESC").all(productId) as DeclRow[];
}

/** The privacy status of one release (shared by the publishing gate, the API and the Control Center). */
export function releasePrivacyStatus(db: Db, cfg: StoreConfig, r: ReleaseLike, platforms: string[]) {
  const required = r.requested_eligibility === "public" || r.approved_eligibility === "public";
  const reasons: string[] = [];
  let chosen: DeclRow | null = null;
  const coverageReasons: string[] = [];
  const candidates = approvedOf(db, r.product_id);
  for (const d of candidates) {
    const c = JSON.parse(d.content) as DeclarationContent;
    const results = (platforms.length ? platforms : ["(no files yet)"]).map((platform) => covers(c, { platform, version: r.version, channel: r.channel }));
    if (results.every((x) => x.covered)) { chosen = d; break; }
    if (!coverageReasons.length) coverageReasons.push(...results.flatMap((x) => x.reasons).map((x) => `Declaration ${d.declaration_version}: ${x}`));
  }
  if (!candidates.length) reasons.push("No approved privacy declaration exists for this product. A person must approve one in HCG Store (Privacy & Compliance).");
  else if (!chosen) reasons.push("No approved privacy declaration covers this release.", ...coverageReasons);
  const m = db.prepare("SELECT * FROM privacy_release_manifests WHERE release_id = ? ORDER BY id DESC LIMIT 1").get(r.id) as { received_at: number; manifest: string } | undefined;
  const manifest = m ? (JSON.parse(m.manifest) as PrivacyManifest) : null;
  let changes: ReturnType<typeof inventoryChanges> = { added: [], removed: [] };
  if (manifest && chosen) {
    changes = inventoryChanges((JSON.parse(chosen.content) as DeclarationContent).inventory, manifest.detected);
    for (const a of changes.added) reasons.push(`This build adds ${a.kind === "permissions" ? "the permission" : a.kind === "networkHosts" ? "the network host" : "the dependency"} "${a.value}", which approved declaration ${chosen.declaration_version} does not list: renewed review required.`);
  }
  const reviewRequired = reasons.length > 0;
  return {
    releaseId: r.id, productId: r.product_id, version: r.version, platforms, channel: r.channel,
    gate: cfg.privacy.gate, required,
    declaration: chosen ? { id: chosen.id, declarationVersion: chosen.declaration_version, status: chosen.status, contentSha256: chosen.content_sha256 } : null,
    covered: !!chosen, coverageReasons: chosen ? [] : coverageReasons,
    manifest: manifest ? { received: true, at: m!.received_at, generatedBy: manifest.generatedBy } : { received: false, at: null, generatedBy: null },
    changes, reviewRequired, reasons,
    /** False while the gate refuses approval and publication of this (public) release. */
    approvable: !(required && reviewRequired && cfg.privacy.gate === "enforce"),
  };
}

export function createPrivacyGovernance(deps: { cfg: StoreConfig; db: Db; registry: Registry; now: () => number; kit: PrivacyKit }) {
  const { cfg, db, registry, now, kit } = deps;
  const P = cfg.publishing;
  const who = (actor: Actor, sub: string | null) => (!sub ? null : sub === actor.sub ? "you" : `account …${sub.slice(-6)}`);
  const productName = (id: string) => findProduct(registry, id)?.name ?? id;
  const isListed = (id: string) => !!findProduct(registry, id);

  function event(e: { declarationId?: string | null; requestId?: string | null; releaseId?: string | null; action: string; actor: string; via: string; detail?: object }) {
    db.prepare("INSERT INTO privacy_events (at, declaration_id, request_id, release_id, action, actor, via, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(now(), e.declarationId ?? null, e.requestId ?? null, e.releaseId ?? null, e.action, e.actor, e.via, JSON.stringify(e.detail ?? {}));
  }
  const viaOf = (actor: Actor) => { const s = kit.uploadSourceOf(actor); return s.via === "web" ? "hcg-store-website" : (s.app ?? s.client ?? "desktop"); };

  // ------------------------------------------------------------------ permissions

  async function mayEdit(actor: Actor) {
    return (await kit.permitted(actor, "publish", STORE_CENTRAL_PRODUCT_ID)) || (await kit.isAdministrator(actor));
  }
  /** Review: HCG's privacy-review grant, or HCG's confirmed Founder policy for HCG Store. Returns the role it rests on. */
  async function reviewerRole(actor: Actor): Promise<"privacy-reviewer" | "founder" | null> {
    if (await kit.permitted(actor, "privacy-review", STORE_CENTRAL_PRODUCT_ID)) return "privacy-reviewer";
    const f = await kit.centralFounder(actor);
    if (f.unavailable) throw new HttpError(503, "hcg_unavailable", "HCG could not confirm your permissions right now. Nothing was changed.");
    return f.confirmed ? "founder" : null;
  }
  async function mayHandleRequests(actor: Actor) {
    return kit.permitted(actor, "privacy-requests", STORE_CENTRAL_PRODUCT_ID);
  }
  async function requireReader(actor: Actor) {
    if ((await mayEdit(actor)) || (await reviewerRole(actor))) return;
    throw new HttpError(403, "not_privacy_staff", "HCG has not granted your account access to privacy governance (publishing, administration or privacy review).");
  }
  /** A person, not a tool: the browser, or HCG Store Manager carrying the person's own HCG Connect token. */
  function requirePersonClient(actor: Actor, what: string) {
    if (actor.via === "web") return;
    const app = (actor.clientId && P.clientApps?.[actor.clientId]) || null;
    if (app === "hcg-store-manager") return;
    throw new HttpError(403, "person_required", `${what} is a person's decision, made in the browser or in HCG Store Manager. ${app ? `This client (${app}) never ${what.toLowerCase()}s.` : "This client cannot."}`);
  }

  // ------------------------------------------------------------------ declarations

  const decl = (id: string) => db.prepare("SELECT * FROM privacy_declarations WHERE id = ?").get(id) as DeclRow | undefined;
  function mustDecl(id: string) {
    const d = decl(id);
    if (!d) throw new HttpError(404, "unknown_declaration", "Unknown privacy declaration.");
    return d;
  }
  function expectRevision(req: IncomingMessage, current: { revision: number }) {
    const raw = String(req.headers["if-match"] ?? "").replace(/^W\//, "").replace(/"/g, "").trim();
    if (!raw) throw new HttpError(428, "revision_required", `Send If-Match: "${current.revision}" (the revision you edited).`);
    if (Number(raw) !== current.revision) throw new HttpError(409, "revision_conflict", `Someone changed this first (revision ${current.revision}, you sent ${raw}). Reload and try again.`);
  }

  /** Where the deployed catalogue stands for an approved declaration: published (same content), outdated, or not yet synced. */
  function publicationOf(d: DeclRow): "published" | "pending-sync" | "outdated" | null {
    if (d.status !== "approved" && d.status !== "superseded") return null;
    const entries = (registry.privacyDeclarations?.declarations ?? []).filter((x) => x.content.productId === d.product_id && x.content.declarationVersion === d.declaration_version);
    if (!entries.length) return "pending-sync";
    return entries.some((x) => x.review.approval?.contentSha256 === d.content_sha256 && x.review.status === d.status) ? "published" : "outdated";
  }

  function view(actor: Actor, d: DeclRow) {
    const content = JSON.parse(d.content) as DeclarationContent;
    const releases = (db.prepare("SELECT DISTINCT release_id FROM privacy_events WHERE declaration_id = ? AND release_id IS NOT NULL").all(d.id) as { release_id: string }[]).map((x) => x.release_id);
    return {
      id: d.id, productId: d.product_id, productName: productName(d.product_id), declarationVersion: d.declaration_version, status: d.status, revision: d.revision,
      content, contentSha256: d.content_sha256,
      problems: contentProblems(content), machineOnlyTopics: machineOnlyTopics(content), unverifiedTopics: unverifiedTopics(content),
      preparedBy: { origin: d.prepared_origin, note: d.prepared_note }, basedOn: d.based_on,
      createdBy: who(actor, d.created_by), createdVia: d.created_via, createdAt: d.created_at, updatedAt: d.updated_at,
      submittedBy: who(actor, d.submitted_by), submittedAt: d.submitted_at,
      approval: d.status === "approved" || d.status === "superseded" ? { approvedBy: who(actor, d.decided_by), role: d.decided_role, via: d.decided_via, at: d.decided_at, attestation: d.attestation, confirmedMachineOnlyTopics: JSON.parse(d.confirmed_machine_topics ?? "[]") as string[] } : null,
      decision: d.status === "rejected" || d.status === "changes-requested" ? { by: who(actor, d.decided_by), at: d.decided_at, reason: d.decision_reason } : null,
      supersededBy: d.superseded_by,
      publication: publicationOf(d),
      releases,
    };
  }
  const summary = (actor: Actor, d: DeclRow) => ({ id: d.id, declarationVersion: d.declaration_version, status: d.status, revision: d.revision, contentSha256: d.content_sha256, preparedOrigin: d.prepared_origin, createdBy: who(actor, d.created_by), createdAt: d.created_at, decidedAt: d.decided_at, publication: publicationOf(d) });

  function eventsOf(d: DeclRow, actor: Actor) {
    return (db.prepare("SELECT seq, at, action, actor, via, release_id, detail FROM privacy_events WHERE declaration_id = ? ORDER BY seq").all(d.id) as { seq: number; at: number; action: string; actor: string; via: string; release_id: string | null; detail: string }[])
      .map((e) => ({ seq: e.seq, at: e.at, action: e.action, by: who(actor, e.actor), via: e.via, releaseId: e.release_id, detail: JSON.parse(e.detail) as object }));
  }

  const CreateBody = z.strictObject({ content: DeclarationContent, basedOn: z.string().regex(/^pd-[a-f0-9]{16}$/).optional(), preparedBy: z.strictObject({ origin: z.enum(ORIGINS), note: z.string().trim().min(1).max(500) }) });
  const ApproveBody = z.strictObject({ contentSha256: z.string().regex(/^[a-f0-9]{64}$/), attestation: z.string().trim().min(20).max(2000), confirmedMachineOnlyTopics: z.array(z.enum(TOPIC_KEYS as [TopicKey, ...TopicKey[]])).default([]) });
  const ReasonBody = z.strictObject({ reason: z.string().trim().min(5).max(2000) });

  function createDeclaration(actor: Actor, productId: string, body: z.infer<typeof CreateBody>) {
    if (body.content.productId !== productId) throw new HttpError(400, "product_mismatch", `The content is for "${body.content.productId}", not "${productId}".`);
    if (!isListed(productId) && !db.prepare("SELECT 1 FROM pub_products WHERE id = ?").get(productId)) throw new HttpError(404, "unknown_product", "Unknown product.");
    if (db.prepare("SELECT 1 FROM privacy_declarations WHERE product_id = ? AND declaration_version = ?").get(productId, body.content.declarationVersion)) {
      throw new HttpError(409, "version_exists", `Declaration version ${body.content.declarationVersion} already exists for this product. Use a new version.`);
    }
    if (body.basedOn && !decl(body.basedOn)) throw new HttpError(400, "unknown_base", "basedOn names no declaration.");
    const id = `pd-${randomBytes(8).toString("hex")}`;
    transaction(db, () => {
      db.prepare(`INSERT INTO privacy_declarations (id, product_id, declaration_version, content, content_sha256, status, prepared_origin, prepared_note, based_on, created_by, created_via, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, productId, body.content.declarationVersion, JSON.stringify(body.content), contentSha(body.content), body.preparedBy.origin, body.preparedBy.note, body.basedOn ?? null, actor.sub, viaOf(actor), now(), now());
      event({ declarationId: id, action: "created", actor: actor.sub, via: viaOf(actor), detail: { declarationVersion: body.content.declarationVersion, preparedOrigin: body.preparedBy.origin, basedOn: body.basedOn ?? null } });
    });
    return mustDecl(id);
  }

  async function approve(actor: Actor, d: DeclRow, body: z.infer<typeof ApproveBody>) {
    requirePersonClient(actor, "Approve");
    const role = await reviewerRole(actor);
    if (!role) throw new HttpError(403, "not_privacy_reviewer", P.privacyReviewerCentralId
      ? `Approving privacy declarations needs HCG's privacy-review permission (${P.privacyReviewerCentralId}) or HCG's confirmed Founder policy for HCG Store.`
      : "Approving privacy declarations needs HCG's confirmed Founder policy for HCG Store (no privacy-review permission is configured on this Store).");
    if (d.status !== "in-review") throw new HttpError(409, "not_in_review", `The declaration is ${d.status}; only a submitted declaration (in review) is approved.`);
    if (body.contentSha256 !== d.content_sha256) throw new HttpError(409, "content_changed", "The declaration's content is not the content you reviewed (contentSha256 differs). Reload and review again.");
    const content = JSON.parse(d.content) as DeclarationContent;
    const problems = contentProblems(content);
    if (problems.length) throw new HttpError(409, "declaration_incomplete", problems.join(" "));
    const machine = machineOnlyTopics(content);
    const missing = machine.filter((t) => !body.confirmedMachineOnlyTopics.includes(t));
    if (missing.length) throw new HttpError(409, "machine_only_unconfirmed", `These answers rest only on automated or AI-assisted evidence; confirm each one yourself before approving: ${missing.join(", ")}.`);
    if (d.submitted_by === actor.sub && role !== "founder") throw new HttpError(403, "separation_of_duties", "You submitted this declaration; another privacy reviewer approves it (or HCG's confirmed Founder).");
    transaction(db, () => {
      const overlapping = approvedOf(db, d.product_id).filter((o) => o.id !== d.id && overlaps(JSON.parse(o.content) as DeclarationContent, content));
      for (const o of overlapping) {
        db.prepare("UPDATE privacy_declarations SET status = 'superseded', superseded_by = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(d.id, now(), o.id);
        event({ declarationId: o.id, action: "superseded", actor: actor.sub, via: viaOf(actor), detail: { by: d.id, byVersion: d.declaration_version } });
      }
      db.prepare(`UPDATE privacy_declarations SET status = 'approved', decided_by = ?, decided_at = ?, decided_role = ?, decided_via = ?, attestation = ?, confirmed_machine_topics = ?, revision = revision + 1, updated_at = ? WHERE id = ?`)
        .run(actor.sub, now(), role, viaOf(actor), body.attestation, JSON.stringify(body.confirmedMachineOnlyTopics), now(), d.id);
      event({ declarationId: d.id, action: "approved", actor: actor.sub, via: viaOf(actor), detail: { role, contentSha256: d.content_sha256, confirmedMachineOnlyTopics: body.confirmedMachineOnlyTopics, superseded: overlapping.map((o) => o.id) } });
    });
  }
  /** Same channel and overlapping version range on a shared platform: the newer approval supersedes the older. */
  function overlaps(a: DeclarationContent, b: DeclarationContent) {
    if (!a.appliesTo.channels.some((c) => b.appliesTo.channels.includes(c))) return false;
    const le = (x: string, y: string | null) => y === null || compareSemver(x, y) <= 0;
    return a.appliesTo.platforms.some((pa) => b.appliesTo.platforms.some((pb) => pa.platform === pb.platform && le(pa.versions.from, pb.versions.to) && le(pb.versions.from, pa.versions.to)));
  }

  // ------------------------------------------------------------------ overview, compliance, notifications

  type PublicRelease = { releaseId: string; productId: string; version: string; channel: string; platforms: string[]; source: "hcg-store" | "catalogue"; status: string; requested_eligibility: string; approved_eligibility: string | null };
  function publicReleases(): PublicRelease[] {
    const out: PublicRelease[] = [];
    const rows = db.prepare("SELECT * FROM pub_releases WHERE status = 'published' AND approved_eligibility = 'public' AND availability = 'available'").all() as unknown as (ReleaseLike & { id: string })[];
    for (const r of rows) {
      const platforms = (db.prepare("SELECT DISTINCT platform FROM pub_artifacts WHERE release_id = ? AND status = 'verified'").all(r.id) as { platform: string }[]).map((x) => x.platform);
      out.push({ releaseId: r.id, productId: r.product_id, version: r.version, channel: r.channel, platforms, source: "hcg-store", status: r.status, requested_eligibility: r.requested_eligibility, approved_eligibility: r.approved_eligibility });
    }
    for (const r of registry.catalogue.releases) {
      if (out.some((o) => o.releaseId === r.id)) continue;
      const product = findProduct(registry, r.productId);
      if (!product || product.visibility === "draft" || r.status !== "approved") continue;
      out.push({ releaseId: r.id, productId: r.productId, version: r.version, channel: r.channel, platforms: [...new Set(r.artifacts.map((a) => a.platform))], source: "catalogue", status: r.status, requested_eligibility: "public", approved_eligibility: "public" });
    }
    return out;
  }
  function compliance() {
    return publicReleases().map((r) => {
      const s = releasePrivacyStatus(db, cfg, { id: r.releaseId, product_id: r.productId, version: r.version, channel: r.channel, status: r.status, requested_eligibility: r.requested_eligibility, approved_eligibility: r.approved_eligibility }, r.platforms);
      return { releaseId: r.releaseId, productId: r.productId, productName: productName(r.productId), version: r.version, channel: r.channel, platforms: r.platforms, source: r.source, covered: s.covered, declaration: s.declaration, state: s.reviewRequired ? "remediation-required" : "covered", reasons: s.reasons };
    });
  }
  function overview(actor: Actor) {
    const comp = compliance();
    const productIds = new Set<string>([...registry.catalogue.products.filter((p) => p.visibility !== "draft").map((p) => p.id), ...(db.prepare("SELECT DISTINCT product_id FROM privacy_declarations").all() as { product_id: string }[]).map((x) => x.product_id)]);
    const products = [...productIds].sort().map((id) => {
      const rows = db.prepare("SELECT * FROM privacy_declarations WHERE product_id = ? ORDER BY created_at DESC").all(id) as DeclRow[];
      const open = rows.find((r) => ["draft", "in-review", "changes-requested"].includes(r.status)) ?? null;
      const approved = rows.find((r) => r.status === "approved") ?? null;
      const catalogue = (registry.privacyDeclarations?.declarations ?? []).filter((x) => x.content.productId === id);
      const basis = approved ? (JSON.parse(approved.content) as DeclarationContent) : open ? (JSON.parse(open.content) as DeclarationContent) : catalogue[0]?.content ?? null;
      const releases = comp.filter((c) => c.productId === id);
      return {
        productId: id, productName: productName(id),
        current: open ? summary(actor, open) : null, approved: approved ? summary(actor, approved) : null,
        catalogue: catalogue.map((x) => ({ declarationVersion: x.content.declarationVersion, reviewStatus: x.review.status, source: x.source.kind })),
        unverifiedTopics: basis ? unverifiedTopics(basis) : TOPIC_KEYS,
        publicReleases: releases, remediationRequired: releases.some((r) => r.state === "remediation-required"),
      };
    });
    const outstanding: string[] = [];
    for (const p of products) {
      if (p.remediationRequired) outstanding.push(`${p.productName}: ${p.publicReleases.filter((r) => r.state === "remediation-required").length} public release(s) without an approved privacy declaration. They stay available; prepare and approve a declaration.`);
      if (!p.approved && p.publicReleases.length && !p.current) outstanding.push(`${p.productName}: no declaration in review.`);
      if (p.current?.status === "in-review") outstanding.push(`${p.productName}: declaration ${p.current.declarationVersion} awaits a person's review.`);
    }
    if (!P.privacyReviewerCentralId) outstanding.push("No privacy-review permission is configured (HCG_STORE_PRIVACY_REVIEWER_CENTRAL_ID); only HCG's confirmed Founder can approve declarations.");
    return { gate: cfg.privacy.gate, products, outstanding };
  }

  function requestView(r: RequestRow, opts: { withDetails: boolean }) {
    const t = now();
    const due = r.extended_due_at ?? r.due_at;
    const details = opts.withDetails ? JSON.parse(unseal(cfg.secretKey, r.details_sealed, `privacy-request:${r.id}`) ?? "null") as { details: string } | null : null;
    return {
      id: r.id, type: r.type, productId: r.product_id, status: r.status, identityMethod: r.identity_method,
      receivedAt: r.received_at, dueAt: r.due_at, extendedDueAt: r.extended_due_at, closedAt: r.closed_at, revision: r.revision,
      daysLeft: OPEN_REQUEST.has(r.status) ? Math.ceil((due - t) / DAY) : null, overdue: OPEN_REQUEST.has(r.status) && t > due,
      ...(opts.withDetails ? { details: details?.details ?? null } : {}),
    };
  }

  async function notifications(actor: Actor) {
    const review = !!(await reviewerRole(actor));
    const requests = await mayHandleRequests(actor);
    if (!review && !requests) throw new HttpError(403, "not_privacy_staff", "Privacy notifications are for privacy reviewers and the people who handle privacy requests.");
    const items: { id: string; kind: string; severity: "info" | "warning" | "critical"; title: string; detail: string; dueAt?: number; link: string }[] = [];
    if (review) {
      for (const d of db.prepare("SELECT * FROM privacy_declarations WHERE status = 'in-review' ORDER BY submitted_at").all() as DeclRow[]) {
        items.push({ id: `review:${d.id}`, kind: "privacy.review-pending", severity: "warning", title: `${productName(d.product_id)}: privacy declaration ${d.declaration_version} awaits review`, detail: "Submitted for a person's review.", link: `/control-center/privacy?declaration=${d.id}` });
      }
      for (const c of compliance().filter((x) => x.state === "remediation-required")) {
        items.push({ id: `remediation:${c.releaseId}`, kind: "privacy.remediation-required", severity: "warning", title: `${c.productName} ${c.version}: public without an approved privacy declaration`, detail: c.reasons[0] ?? "", link: `/control-center/privacy?product=${c.productId}` });
      }
    }
    if (requests) {
      for (const r of db.prepare("SELECT * FROM privacy_requests WHERE status IN ('received', 'identity-check', 'in-progress') ORDER BY due_at").all() as RequestRow[]) {
        const v = requestView(r, { withDetails: false });
        if (v.daysLeft !== null && v.daysLeft <= 7) items.push({ id: `request:${r.id}`, kind: "privacy.request-deadline", severity: v.overdue ? "critical" : "warning", title: v.overdue ? `Privacy request ${r.id} is overdue` : `Privacy request ${r.id}: ${v.daysLeft} day(s) left`, detail: `Type: ${r.type}.`, dueAt: r.extended_due_at ?? r.due_at, link: `/control-center/privacy?request=${r.id}` });
      }
    }
    return { format: "hcg.notification-feed/1", generatedAt: now(), items };
  }

  // ------------------------------------------------------------------ preview (what the public page shows)

  function preview(d: DeclRow, lang: "en" | "nb") {
    const c = JSON.parse(d.content) as DeclarationContent;
    const label = { yes: lang === "nb" ? "Ja" : "Yes", no: lang === "nb" ? "Nei" : "No", "not-applicable": lang === "nb" ? "Ikke relevant" : "Not applicable", unverified: lang === "nb" ? "Ikke verifisert" : "Not verified" };
    const approved = d.status === "approved";
    return {
      title: lang === "nb" ? `${productName(d.product_id)}: personvernerklæring ${c.declarationVersion}` : `${productName(d.product_id)}: privacy declaration ${c.declarationVersion}`,
      status: d.status,
      banner: approved ? null : lang === "nb" ? "Utkast til gjennomgang. Ikke godkjent av HCG. Svar merket «Ikke verifisert» er ikke bekreftet." : "Draft for review. Not approved by HCG. Answers marked “Not verified” are not confirmed.",
      sections: DECLARATION_TOPICS.map(([key, en, nb]) => ({ id: key, heading: lang === "nb" ? nb : en, question: lang === "nb" ? nb : en, classification: c.topics[key].classification, label: label[c.topics[key].classification], summary: c.topics[key].summary ?? null, items: c.topics[key].items.map((i) => ({ label: i.label, detail: i.detail, classification: i.classification ?? null })) })),
    };
  }

  // ------------------------------------------------------------------ router

  async function route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const p = url.pathname;
    const m = req.method ?? "GET";
    const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, OPTIONS", vary: "Origin" };
    let match: RegExpExecArray | null;
    try {
      // ---- public
      if ((match = /^\/api\/public\/v1\/privacy\/declarations(?:\/([a-z0-9-]{1,64}))?$/.exec(p)) && (m === "GET" || m === "OPTIONS")) {
        if (m === "OPTIONS") { send(res, 204, "", cors); return true; }
        const all = (registry.privacyDeclarations?.declarations ?? []).filter((x) => isListed(x.content.productId));
        const list: CatalogueDeclaration[] = match[1] ? all.filter((x) => x.content.productId === match![1]) : all;
        if (match[1] && !isListed(match[1])) { errorJson(res, 404, "not_found", "Unknown product.", cors); return true; }
        json(res, 200, { format: "hcg.store.privacy-declarations/1", note: "Only declarations with review.status \"approved\" are HCG's approved statements. Others are prepared for review; \"unverified\" answers are not confirmed.", declarations: list }, { ...cors, "cache-control": "public, max-age=300" });
        return true;
      }
      if (p === "/api/public/v1/privacy/requests/config" && (m === "GET" || m === "OPTIONS")) {
        if (m === "OPTIONS") { send(res, 204, "", cors); return true; }
        json(res, 200, {
          accepting: cfg.privacy.requestsEnabled && !!P.privacyRequestsCentralId, identityMethods: ["hcg-connect-session"], types: REQUEST_TYPES,
          responseDeadline: "One month from receipt; extendable by two further months where necessary, and the requester is told within the first month (GDPR art. 12(3)).",
          accountFree: "Requests about products used without an HCG account cannot be verified online yet (HCG Store has no verified way to reach the requester).",
        }, { ...cors, "cache-control": "public, max-age=60" });
        return true;
      }
      const release = /^\/api\/v1\/publishing\/releases\/(rel-[a-f0-9]{16})\/(privacy|privacy-manifest)$/.exec(p);
      if (!p.startsWith("/api/v1/privacy/") && !release) return false;

      const actor = await kit.actorOf(req);
      if (actor.via === "web" && m !== "GET") kit.assertCsrf(req, actor);
      kit.rateLimit(`person:${actor.sub}`, P.adminRatePerMinute);

      // ---- release privacy gate (Executable Maker, Store Manager, Control Center)
      if (release) {
        const r = db.prepare("SELECT * FROM pub_releases WHERE id = ?").get(release[1]!) as (ReleaseLike & { product_id: string }) | undefined;
        if (!r) throw new HttpError(404, "unknown_release", "Unknown release.");
        const may = (await kit.permitted(actor, "publish", r.product_id)) || (await kit.permitted(actor, "approve", r.product_id)) || (await kit.permitted(actor, "publication", r.product_id));
        if (!may) throw new HttpError(403, "not_publisher", "HCG has not granted your account a publishing permission.");
        if (release[2] === "privacy-manifest") {
          if (m !== "POST") return false;
          if (!(await kit.permitted(actor, "publish", r.product_id))) throw new HttpError(403, "not_publisher", "HCG has not granted your account permission to submit releases of this product.");
          const manifest = PrivacyManifest.parse(await readJson(req));
          transaction(db, () => {
            db.prepare("INSERT INTO privacy_release_manifests (release_id, received_at, received_by, received_via, manifest) VALUES (?, ?, ?, ?, ?)").run(r.id, now(), actor.sub, viaOf(actor), JSON.stringify(manifest));
            event({ releaseId: r.id, action: "release-manifest-received", actor: actor.sub, via: viaOf(actor), detail: { tool: manifest.generatedBy.tool, version: manifest.generatedBy.version, origin: manifest.generatedBy.origin, counts: Object.fromEntries(Object.entries(manifest.detected).map(([k, v]) => [k, v?.length ?? null])) } });
          });
        } else if (m !== "GET") return false;
        const platforms = (db.prepare("SELECT DISTINCT platform FROM pub_artifacts WHERE release_id = ? AND status != 'removed'").all(r.id) as { platform: string }[]).map((x) => x.platform);
        json(res, 200, releasePrivacyStatus(db, cfg, r, platforms));
        return true;
      }

      // ---- privacy requests (requesters)
      if (p === "/api/v1/privacy/requests" && m === "POST") {
        if (!cfg.privacy.requestsEnabled || !P.privacyRequestsCentralId) throw new HttpError(503, "requests_not_accepted", "HCG Store does not accept privacy requests online yet.");
        if (actor.via !== "web") throw new HttpError(403, "browser_only", "Privacy requests are made on HCG Store's website, signed in.");
        const body = z.strictObject({ type: z.enum(REQUEST_TYPES), productId: z.string().regex(/^[a-z0-9-]{1,64}$/).optional(), details: z.string().trim().min(10).max(4000) }).parse(await readJson(req));
        if (body.productId && !isListed(body.productId)) throw new HttpError(400, "unknown_product", "Unknown product.");
        kit.rateLimit(`privacy-request:${actor.sub}`, 3);
        const open = (db.prepare("SELECT COUNT(*) AS n FROM privacy_requests WHERE requester_sub = ? AND status IN ('received', 'identity-check', 'in-progress')").get(actor.sub) as { n: number }).n;
        if (open >= 10) throw new HttpError(429, "too_many_open_requests", "You have 10 open requests. Wait for them to be answered or withdraw some.");
        const id = `prq-${randomBytes(6).toString("hex")}`;
        const at = now();
        transaction(db, () => {
          db.prepare(`INSERT INTO privacy_requests (id, type, product_id, requester_sub, identity_method, details_sealed, status, received_at, due_at) VALUES (?, ?, ?, ?, 'hcg-connect-session', ?, 'received', ?, ?)`)
            .run(id, body.type, body.productId ?? null, actor.sub, seal(cfg.secretKey, JSON.stringify({ details: body.details }), `privacy-request:${id}`), at, addMonths(at, 1));
          event({ requestId: id, action: "request-received", actor: actor.sub, via: "hcg-store-website", detail: { type: body.type, productId: body.productId ?? null } });
        });
        json(res, 201, requestView(db.prepare("SELECT * FROM privacy_requests WHERE id = ?").get(id) as RequestRow, { withDetails: true }));
        return true;
      }
      if (p === "/api/v1/privacy/requests/mine" && m === "GET") {
        const rows = db.prepare("SELECT * FROM privacy_requests WHERE requester_sub = ? ORDER BY received_at DESC").all(actor.sub) as RequestRow[];
        json(res, 200, { accepting: cfg.privacy.requestsEnabled && !!P.privacyRequestsCentralId, requests: rows.map((r) => requestView(r, { withDetails: true })) });
        return true;
      }
      if ((match = /^\/api\/v1\/privacy\/requests\/(prq-[a-f0-9]{12})\/withdraw$/.exec(p)) && m === "POST") {
        const r = db.prepare("SELECT * FROM privacy_requests WHERE id = ? AND requester_sub = ?").get(match[1]!, actor.sub) as RequestRow | undefined;
        if (!r) throw new HttpError(404, "unknown_request", "Unknown request.");
        if (!OPEN_REQUEST.has(r.status)) throw new HttpError(409, "request_closed", `The request is ${r.status}.`);
        transaction(db, () => {
          db.prepare("UPDATE privacy_requests SET status = 'withdrawn', closed_at = ?, revision = revision + 1 WHERE id = ?").run(now(), r.id);
          event({ requestId: r.id, action: "request-withdrawn", actor: actor.sub, via: "hcg-store-website" });
        });
        json(res, 200, requestView(db.prepare("SELECT * FROM privacy_requests WHERE id = ?").get(r.id) as RequestRow, { withDetails: true }));
        return true;
      }

      // ---- privacy requests (handlers)
      if (p === "/api/v1/privacy/requests" && m === "GET") {
        if (!(await mayHandleRequests(actor))) throw new HttpError(403, "not_privacy_requests", "HCG has not granted your account permission to handle privacy requests.");
        const rows = db.prepare("SELECT * FROM privacy_requests ORDER BY CASE WHEN status IN ('received', 'identity-check', 'in-progress') THEN 0 ELSE 1 END, COALESCE(extended_due_at, due_at)").all() as RequestRow[];
        json(res, 200, { requests: rows.map((r) => requestView(r, { withDetails: false })) });
        return true;
      }
      if ((match = /^\/api\/v1\/privacy\/requests\/(prq-[a-f0-9]{12})(?:\/(status|extend))?$/.exec(p))) {
        if (!(await mayHandleRequests(actor))) throw new HttpError(403, "not_privacy_requests", "HCG has not granted your account permission to handle privacy requests.");
        const r = db.prepare("SELECT * FROM privacy_requests WHERE id = ?").get(match[1]!) as RequestRow | undefined;
        if (!r) throw new HttpError(404, "unknown_request", "Unknown request.");
        if (!match[2] && m === "GET") {
          const events = (db.prepare("SELECT at, action, via, detail FROM privacy_events WHERE request_id = ? ORDER BY seq").all(r.id) as { at: number; action: string; via: string; detail: string }[])
            .map((e) => { const d = JSON.parse(e.detail) as { note?: string }; return { at: e.at, action: e.action, via: e.via, detail: { ...d, note: d.note ? unseal(cfg.secretKey, d.note, `privacy-request-note:${r.id}`) : undefined } }; });
          json(res, 200, { ...requestView(r, { withDetails: true }), events });
          return true;
        }
        if (m !== "POST" || !match[2]) return false;
        expectRevision(req, r);
        if (!OPEN_REQUEST.has(r.status)) throw new HttpError(409, "request_closed", `The request is ${r.status}.`);
        if (match[2] === "extend") {
          const { reason } = ReasonBody.parse(await readJson(req));
          if (r.extended_due_at) throw new HttpError(409, "already_extended", "The deadline was already extended once.");
          if (now() > r.due_at) throw new HttpError(409, "deadline_passed", "The extension must be decided, and the requester told, within the first month.");
          transaction(db, () => {
            db.prepare("UPDATE privacy_requests SET extended_due_at = ?, revision = revision + 1 WHERE id = ?").run(addMonths(r.received_at, 3), r.id);
            event({ requestId: r.id, action: "request-extended", actor: actor.sub, via: viaOf(actor), detail: { note: seal(cfg.secretKey, reason, `privacy-request-note:${r.id}`) } });
          });
        } else {
          const body = z.strictObject({ status: z.enum(["identity-check", "in-progress", "completed", "refused"]), note: z.string().trim().min(1).max(2000).optional() }).parse(await readJson(req));
          if (body.status === "refused" && !body.note) throw new HttpError(400, "reason_required", "A refusal needs the reason (the requester is told it and that they may complain to Datatilsynet).");
          const closing = body.status === "completed" || body.status === "refused";
          transaction(db, () => {
            db.prepare("UPDATE privacy_requests SET status = ?, closed_at = ?, revision = revision + 1 WHERE id = ?").run(body.status, closing ? now() : null, r.id);
            event({ requestId: r.id, action: `request-${body.status}`, actor: actor.sub, via: viaOf(actor), detail: body.note ? { note: seal(cfg.secretKey, body.note, `privacy-request-note:${r.id}`) } : {} });
          });
        }
        json(res, 200, requestView(db.prepare("SELECT * FROM privacy_requests WHERE id = ?").get(r.id) as RequestRow, { withDetails: true }));
        return true;
      }

      // ---- governance
      if (p === "/api/v1/privacy/me" && m === "GET") {
        const edit = await mayEdit(actor);
        const role = await reviewerRole(actor);
        json(res, 200, {
          permissions: { edit, review: !!role, requests: await mayHandleRequests(actor) }, reviewerRole: role,
          reviewerPermission: P.privacyReviewerCentralId, requestsPermission: P.privacyRequestsCentralId, gate: cfg.privacy.gate,
          requestsAccepting: cfg.privacy.requestsEnabled && !!P.privacyRequestsCentralId,
          ...(actor.via === "web" ? { csrfToken: actor.csrf } : {}),
        });
        return true;
      }
      if (p === "/api/v1/privacy/notifications" && m === "GET") { json(res, 200, await notifications(actor)); return true; }

      await requireReader(actor);
      if (p === "/api/v1/privacy/overview" && m === "GET") { json(res, 200, overview(actor)); return true; }
      if (p === "/api/v1/privacy/compliance" && m === "GET") { const c = compliance(); json(res, 200, { gate: cfg.privacy.gate, releases: c, remediationRequired: c.filter((x) => x.state === "remediation-required") }); return true; }
      if (p === "/api/v1/privacy/publications" && m === "GET") {
        const rows = db.prepare("SELECT * FROM privacy_declarations WHERE status IN ('approved', 'superseded') ORDER BY decided_at DESC").all() as DeclRow[];
        json(res, 200, { publications: rows.map((d) => ({ id: d.id, productId: d.product_id, productName: productName(d.product_id), declarationVersion: d.declaration_version, status: d.status, approvedAt: d.decided_at, approvedRole: d.decided_role, approvedBy: who(actor, d.decided_by), contentSha256: d.content_sha256, publication: publicationOf(d) })), howToPublish: "npm run privacy:sync writes approved declarations into catalogue/privacy-declarations.json; deploying the site publishes them." });
        return true;
      }
      if ((match = /^\/api\/v1\/privacy\/products\/([a-z0-9-]{1,64})\/declarations$/.exec(p))) {
        if (m === "GET") {
          const rows = db.prepare("SELECT * FROM privacy_declarations WHERE product_id = ? ORDER BY created_at DESC").all(match[1]!) as DeclRow[];
          json(res, 200, { productId: match[1], productName: productName(match[1]!), declarations: rows.map((d) => summary(actor, d)) });
          return true;
        }
        if (m === "POST") {
          if (!(await mayEdit(actor))) throw new HttpError(403, "not_privacy_editor", "Preparing declarations needs HCG Store's publishing or administration permission.");
          const d = createDeclaration(actor, match[1]!, CreateBody.parse(await readJson(req)));
          json(res, 201, view(actor, d));
          return true;
        }
        return false;
      }
      if ((match = /^\/api\/v1\/privacy\/declarations\/(pd-[a-f0-9]{16})(?:\/(submit|approve|request-changes|reject|preview|events))?$/.exec(p))) {
        const d = mustDecl(match[1]!);
        const action = match[2];
        if (!action && m === "GET") { json(res, 200, view(actor, d)); return true; }
        if (action === "events" && m === "GET") { json(res, 200, { id: d.id, events: eventsOf(d, actor) }); return true; }
        if (action === "preview" && m === "GET") { json(res, 200, preview(d, url.searchParams.get("lang") === "nb" ? "nb" : "en")); return true; }
        if (!action && m === "PATCH") {
          if (!(await mayEdit(actor))) throw new HttpError(403, "not_privacy_editor", "Editing declarations needs HCG Store's publishing or administration permission.");
          expectRevision(req, d);
          if (d.status !== "draft" && d.status !== "changes-requested") throw new HttpError(409, "not_editable", `The declaration is ${d.status}; only a draft or one returned for changes is edited. Create a new version instead.`);
          const { content } = z.strictObject({ content: DeclarationContent }).parse(await readJson(req));
          if (content.productId !== d.product_id || content.declarationVersion !== d.declaration_version) throw new HttpError(400, "identity_changed", "productId and declarationVersion cannot change; create a new version.");
          const changed = TOPIC_KEYS.filter((k) => canonicalJson(content.topics[k]) !== canonicalJson((JSON.parse(d.content) as DeclarationContent).topics[k]));
          transaction(db, () => {
            db.prepare("UPDATE privacy_declarations SET content = ?, content_sha256 = ?, status = 'draft', revision = revision + 1, updated_at = ? WHERE id = ?").run(JSON.stringify(content), contentSha(content), now(), d.id);
            event({ declarationId: d.id, action: "edited", actor: actor.sub, via: viaOf(actor), detail: { changedTopics: changed, contentSha256: contentSha(content) } });
          });
          json(res, 200, view(actor, mustDecl(d.id)));
          return true;
        }
        if (m !== "POST" || !action) return false;
        expectRevision(req, d);
        if (action === "submit") {
          if (!(await mayEdit(actor))) throw new HttpError(403, "not_privacy_editor", "Submitting declarations needs HCG Store's publishing or administration permission.");
          if (d.status !== "draft" && d.status !== "changes-requested") throw new HttpError(409, "not_submittable", `The declaration is ${d.status}.`);
          const problems = contentProblems(JSON.parse(d.content) as DeclarationContent);
          if (problems.length) throw new HttpError(409, "declaration_incomplete", problems.join(" "));
          transaction(db, () => {
            db.prepare("UPDATE privacy_declarations SET status = 'in-review', submitted_by = ?, submitted_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(actor.sub, now(), now(), d.id);
            event({ declarationId: d.id, action: "submitted", actor: actor.sub, via: viaOf(actor), detail: { contentSha256: d.content_sha256 } });
          });
        } else if (action === "approve") {
          await approve(actor, d, ApproveBody.parse(await readJson(req)));
        } else {
          requirePersonClient(actor, action === "reject" ? "Reject" : "Request changes");
          if (!(await reviewerRole(actor))) throw new HttpError(403, "not_privacy_reviewer", "Reviewing privacy declarations needs HCG's privacy-review permission or HCG's confirmed Founder policy.");
          if (d.status !== "in-review") throw new HttpError(409, "not_in_review", `The declaration is ${d.status}.`);
          const { reason } = ReasonBody.parse(await readJson(req));
          const status = action === "reject" ? "rejected" : "changes-requested";
          transaction(db, () => {
            db.prepare("UPDATE privacy_declarations SET status = ?, decided_by = ?, decided_at = ?, decided_via = ?, decision_reason = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(status, actor.sub, now(), viaOf(actor), reason, now(), d.id);
            event({ declarationId: d.id, action: status, actor: actor.sub, via: viaOf(actor), detail: { reason } });
          });
        }
        json(res, 200, view(actor, mustDecl(d.id)));
        return true;
      }
      return false;
    } catch (e) {
      if (e instanceof z.ZodError) {
        errorJson(res, 400, "invalid_request", e.issues.map((i) => `${i.path.join(".") || "request"}: ${i.message}`).join("; "));
        return true;
      }
      throw e;
    }
  }

  /** Export of approved and superseded declarations for `npm run privacy:sync` (operator CLI, never HTTP). */
  function exportApproved(): CatalogueDeclaration[] {
    return (db.prepare("SELECT * FROM privacy_declarations WHERE status IN ('approved', 'superseded') ORDER BY product_id, declaration_version").all() as DeclRow[]).map((d) => exportRow(d));
  }

  return { route, releaseStatus: (r: ReleaseLike, platforms: string[]) => releasePrivacyStatus(db, cfg, r, platforms), compliance, exportApproved };
}

/** A synced catalogue entry for an approved (or superseded) declaration. */
export function exportRow(d: { id: string; content: string; content_sha256: string; status: string; prepared_origin: string; prepared_note: string; decided_at: number | null; decided_role: string | null; attestation: string | null }): CatalogueDeclaration {
  return {
    content: JSON.parse(d.content) as DeclarationContent,
    review: {
      status: d.status as "approved" | "superseded",
      preparedBy: { origin: d.prepared_origin as "human" | "automated" | "ai-assisted", note: d.prepared_note },
      approval: { recordId: d.id, approvedAt: new Date(d.decided_at ?? 0).toISOString(), reviewerRole: (d.decided_role ?? "privacy-reviewer") as "founder" | "privacy-reviewer", contentSha256: d.content_sha256, attestation: d.attestation ?? "" },
    },
    source: { kind: "hcg-store-privacy-approval", declarationId: d.id },
  };
}

/** Read approved declarations straight from a Store database (privacy:sync). */
export function exportApprovedFromDb(db: Db): CatalogueDeclaration[] {
  return (db.prepare("SELECT * FROM privacy_declarations WHERE status IN ('approved', 'superseded') ORDER BY product_id, declaration_version").all() as Parameters<typeof exportRow>[0][]).map(exportRow);
}

export { Inventory };
