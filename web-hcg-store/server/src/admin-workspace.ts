/**
 * HCG Store administration workspace (the Control Center): read-only overview, activity, media and system status for
 * Store administrators. Every endpoint requires HCG's central administration grant (HCG_STORE_ADMIN_CENTRAL_ID),
 * checked live on each request; the actions themselves stay on their own endpoints and permissions.
 *
 *   GET /api/v1/admin/overview   pending approvals and publications, drafts, recent releases, product page drafts,
 *                                actionable failures
 *   GET /api/v1/admin/audit      publishing and administration audit history (newest first; ?before=<seq>&limit=)
 *   GET /api/v1/admin/media      product images, with the product, where each is used, and its size
 *   GET /api/v1/admin/status     the real state of identity, permissions, publishing, storage, backups and integrations
 *
 * Nothing here is invented: a value that is not measured is reported as such.
 */
import { existsSync, readdirSync, readFileSync, statfsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import type { StoreConfig } from "./config";
import type { Db } from "./db";
import { MIGRATION_COUNT } from "./db";
import { errorJson, HttpError, json } from "./http";
import { auditChainIntact } from "./release-records";
import { findProduct, type Registry } from "./registry";
import type { Actor } from "./publishing";
import { PageDocument, referencedAssets, mediaPath } from "../../src/domain/product-page";

export interface WorkspaceKit {
  actorOf: (req: IncomingMessage) => Promise<Actor>;
  requireAdmin: (actor: Actor) => Promise<void>;
  rateLimit: (key: string, perMinute: number) => void;
}

const DAY = 24 * 3600 * 1000;

export function createAdminWorkspace(deps: { cfg: StoreConfig; db: Db; registry: Registry; now: () => number; kit: WorkspaceKit; staticRoot: string | null }) {
  const { cfg, db, registry, now, kit } = deps;
  const title = (id: string) => findProduct(registry, id)?.name ?? (db.prepare("SELECT title FROM pub_products WHERE id = ?").get(id) as { title: string } | undefined)?.title ?? id;
  const who = (actor: Actor, sub: string | null) => (!sub ? null : sub === actor.sub ? "you" : sub.startsWith("import:") ? sub : `account …${sub.slice(-6)}`);

  function overview(actor: Actor) {
    type R = { id: string; product_id: string; version: string; build: string; channel: string; status: string; approved_eligibility: string | null; submitted_at: number | null; approved_at: number | null; published_at: number | null; updated_at: number; created_by: string; availability: string };
    const rel = (r: R) => ({ id: r.id, productId: r.product_id, productTitle: title(r.product_id), version: r.version, build: r.build, channel: r.channel, status: r.status, availability: r.availability, submittedAt: r.submitted_at, approvedAt: r.approved_at, publishedAt: r.published_at, updatedAt: r.updated_at, createdBy: who(actor, r.created_by) });
    const q = (sql: string, ...a: unknown[]) => db.prepare(sql).all(...(a as never[])) as R[];
    const awaitingApproval = q("SELECT * FROM pub_releases WHERE status = 'submitted' ORDER BY submitted_at");
    const awaitingPublication = q("SELECT * FROM pub_releases WHERE status = 'approved' AND approved_eligibility = 'public' ORDER BY approved_at");
    const drafts = q("SELECT * FROM pub_releases WHERE status = 'draft' ORDER BY updated_at DESC");
    const recent = q("SELECT * FROM pub_releases WHERE published_at IS NOT NULL ORDER BY published_at DESC LIMIT 6");
    const pageDrafts = (db.prepare("SELECT product_id, revision, updated_at, updated_by FROM product_page_drafts ORDER BY updated_at DESC").all() as { product_id: string; revision: number; updated_at: number; updated_by: string }[])
      .map((d) => ({ productId: d.product_id, productTitle: title(d.product_id), draftRevision: d.revision, updatedAt: d.updated_at, updatedBy: who(actor, d.updated_by) }));
    // Actionable failures: rejected files in open releases, a broken audit chain, backups that are missing, old or incomplete.
    const failures: { kind: string; message: string; link: string | null }[] = [];
    const rejected = db.prepare(`SELECT a.file_name, a.validation, r.id AS release_id, r.product_id, r.version FROM pub_artifacts a JOIN pub_releases r ON r.id = a.release_id
                                 WHERE a.status = 'rejected' AND r.status IN ('draft', 'submitted', 'approved') ORDER BY a.completed_at DESC LIMIT 20`).all() as { file_name: string; validation: string | null; release_id: string; product_id: string; version: string }[];
    for (const x of rejected) {
      const problems = x.validation ? ((JSON.parse(x.validation) as { problems?: string[] }).problems ?? []) : [];
      failures.push({ kind: "file-rejected", message: `${title(x.product_id)} ${x.version}: ${x.file_name} was refused${problems[0] ? `: ${problems[0]}` : "."} Replace or remove it.`, link: `/control-center/releases?product=${encodeURIComponent(x.product_id)}` });
    }
    if (!auditChainIntact(db)) failures.push({ kind: "audit-chain", message: "The publishing audit chain does not verify. Do not approve or publish until it is investigated.", link: "/control-center/activity" });
    const b = backupState();
    if (b.configured && (!b.latest || now() - b.latest.at > 1.5 * DAY)) failures.push({ kind: "backup-stale", message: b.latest ? `The newest backup is from ${new Date(b.latest.at).toISOString()}: older than 36 hours.` : "No backup set has been written yet.", link: "/control-center/system" });
    if (b.latest && b.latest.complete === false) failures.push({ kind: "backup-incomplete", message: `The newest backup is incomplete: ${b.latest.missing} file(s) the database refers to are missing from storage.`, link: "/control-center/system" });
    return {
      counts: { awaitingApproval: awaitingApproval.length, awaitingPublication: awaitingPublication.length, drafts: drafts.length, pageDrafts: pageDrafts.length, failures: failures.length },
      awaitingApproval: awaitingApproval.map(rel), awaitingPublication: awaitingPublication.map(rel), drafts: drafts.slice(0, 8).map(rel), recent: recent.map(rel),
      pageDrafts, failures,
    };
  }

  function audit(actor: Actor, url: URL) {
    const before = Number(url.searchParams.get("before") ?? "0") || Number.MAX_SAFE_INTEGER;
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? "50") || 50));
    const rows = db.prepare("SELECT seq, at, actor, action, release_id, artifact_id, detail FROM pub_audit WHERE seq < ? ORDER BY seq DESC LIMIT ?").all(before, limit) as { seq: number; at: number; actor: string; action: string; release_id: string | null; artifact_id: string | null; detail: string }[];
    return {
      auditIntact: auditChainIntact(db),
      entries: rows.map((r) => {
        const d = JSON.parse(r.detail) as Record<string, unknown>;
        const rel = r.release_id ? (db.prepare("SELECT product_id, version, build FROM pub_releases WHERE id = ?").get(r.release_id) as { product_id: string; version: string; build: string } | undefined) : undefined;
        const productId = rel?.product_id ?? (typeof d.productId === "string" ? d.productId : null);
        return {
          seq: r.seq, at: r.at, actor: who(actor, r.actor), action: r.action, releaseId: r.release_id, artifactId: r.artifact_id,
          productId, productTitle: productId ? title(productId) : null, version: rel ? `${rel.version} build ${rel.build}` : null,
          reason: typeof d.reason === "string" ? d.reason : null,
          via: typeof d.via === "string" ? d.via : null,
        };
      }),
      next: rows.length === limit ? rows[rows.length - 1]!.seq : null,
    };
  }

  function media(url: URL) {
    const only = url.searchParams.get("productId");
    const docs = new Map<string, { published: Set<string>; draft: Set<string> }>();
    const usage = (pid: string) => { let u = docs.get(pid); if (!u) { u = { published: new Set(), draft: new Set() }; docs.set(pid, u); } return u; };
    for (const r of db.prepare("SELECT r.product_id, r.document FROM product_page_revisions r JOIN (SELECT product_id, MAX(revision) AS rev FROM product_page_revisions GROUP BY product_id) m ON m.product_id = r.product_id AND m.rev = r.revision").all() as { product_id: string; document: string }[]) {
      for (const id of referencedAssets(PageDocument.parse(JSON.parse(r.document)))) usage(r.product_id).published.add(id);
    }
    for (const r of db.prepare("SELECT product_id, document FROM product_page_drafts").all() as { product_id: string; document: string }[]) {
      for (const id of referencedAssets(PageDocument.parse(JSON.parse(r.document)))) usage(r.product_id).draft.add(id);
    }
    const submitted = new Set((db.prepare("SELECT asset_id FROM release_media").all() as { asset_id: string }[]).map((x) => x.asset_id));
    const rows = (db.prepare(`SELECT * FROM media_assets ${only ? "WHERE product_id = ?" : ""} ORDER BY product_id, created_at DESC`).all(...(only ? [only] : [])) as
      { id: string; product_id: string; sha256: string; content_type: string; width: number; height: number; size_bytes: number; file_name: string; role: string; source: string; created_at: number; public: number }[]);
    return {
      assets: rows.map((a) => {
        const u = docs.get(a.product_id);
        // A responsive size (role "variant:<original>", STORE-MEDIA-002) is used exactly where its original is.
        const variantOf = a.role.startsWith("variant:") ? a.role.slice("variant:".length) : null;
        const ref = variantOf ?? a.id;
        return {
          id: a.id, productId: a.product_id, productTitle: title(a.product_id), role: variantOf ? "variant" : a.role, variantOf, src: mediaPath(a.id, a.sha256, a.content_type), width: a.width, height: a.height,
          sizeBytes: a.size_bytes, fileName: a.file_name, source: a.source, createdAt: a.created_at,
          usage: { published: !!u?.published.has(ref), draft: !!u?.draft.has(ref), submittedWithRelease: submitted.has(ref), everPublished: a.public === 1 },
        };
      }),
      totals: { count: rows.length, bytes: rows.reduce((n, a) => n + a.size_bytes, 0) },
    };
  }

  function backupState() {
    const dir = cfg.backup?.dir ?? null;
    if (!dir) return { configured: false as const, dir: null, sets: 0, latest: null };
    if (!existsSync(dir)) return { configured: true as const, dir, sets: 0, latest: null };
    const sets = readdirSync(dir).filter((f) => /^hcg-store-\d{8}T\d{6}Z$/.test(f)).sort();
    const legacy = readdirSync(dir).filter((f) => /^hcg-store-.*\.sqlite$/.test(f)).sort();
    const last = sets.at(-1);
    let latest: { name: string; at: number; complete: boolean | null; files: number | null; missing: number | null; kind: "set" | "database-only" } | null = null;
    if (last) {
      try {
        const m = JSON.parse(readFileSync(join(dir, last, "manifest.json"), "utf8")) as { createdAt: string; complete: boolean; files: unknown[]; missing: unknown[] };
        latest = { name: last, at: Date.parse(m.createdAt), complete: m.complete, files: m.files.length, missing: m.missing.length, kind: "set" };
      } catch { latest = { name: last, at: statSync(join(dir, last)).mtimeMs, complete: null, files: null, missing: null, kind: "set" }; }
    } else if (legacy.length) {
      const f = legacy.at(-1)!;
      latest = { name: f, at: statSync(join(dir, f)).mtimeMs, complete: null, files: null, missing: null, kind: "database-only" };
    }
    return { configured: true as const, dir, sets: sets.length + legacy.length, latest };
  }

  function status() {
    type Check = { id: string; area: string; label: string; state: "ok" | "warning" | "error" | "off" | "not-measured"; detail: string };
    const checks: Check[] = [];
    const add = (c: Check) => checks.push(c);
    let build: { commit?: string; builtAt?: string } | null = null;
    try { if (deps.staticRoot) build = JSON.parse(readFileSync(join(deps.staticRoot, "hcg-build.json"), "utf8")); } catch { build = null; }
    add({ id: "build", area: "Deployment", label: "Deployed build", state: build?.commit ? "ok" : "not-measured", detail: build?.commit ? `commit ${build.commit.slice(0, 12)}, built ${build.builtAt ?? "?"}` : "No build manifest found next to the server." });
    add({ id: "mode", area: "Deployment", label: "Server mode", state: "ok", detail: cfg.mode });
    add({ id: "identity", area: "Identity and permissions", label: "HCG Connect (sign-in)", state: cfg.hcgConnect ? "ok" : "off", detail: cfg.hcgConnect ? `configured (client ${cfg.hcgConnect.clientId.slice(0, 8)}…)` : "not configured" });
    add({ id: "authority", area: "Identity and permissions", label: "Entitlement and permission authority", state: cfg.entitlementAuthority === "none" ? "off" : "ok", detail: `${cfg.entitlementAuthority}. Reachability is checked on every request; it is not measured here.` });
    add({ id: "admin", area: "Identity and permissions", label: "Administration permission", state: cfg.publishing.adminCentralId ? "ok" : "error", detail: cfg.publishing.adminCentralId ? `${cfg.publishing.adminCentralId} on hcg.store (you hold it)` : "HCG_STORE_ADMIN_CENTRAL_ID is not set" });
    const P = cfg.publishing;
    add({ id: "publishing", area: "Publishing", label: "Publishing mode", state: P.enabled ? "ok" : "off", detail: `${P.mode}${P.publicationProducts.length ? ` (publication limited to ${P.publicationProducts.join(", ")})` : ""}` });
    add({ id: "permissions", area: "Publishing", label: "Action permissions configured", state: P.publisherCentralId ? "ok" : "warning", detail: [`submit ${P.publisherCentralId ?? "—"}`, `approve ${P.approverCentralId ?? "—"}`, `publish ${P.publicationCentralId ?? "—"}`, `offers ${P.offersCentralId ?? "—"}`].join(" · ") });
    add({ id: "clients", area: "Publishing", label: "Desktop publishing clients", state: P.clientIds.length ? "ok" : "off", detail: P.clientIds.length ? `${P.clientIds.length} allow-listed (${Object.values(P.clientApps ?? {}).join(", ") || "unnamed"})` : "none: desktop submission is off" });
    add({ id: "audit", area: "Publishing", label: "Audit chain", state: auditChainIntact(db) ? "ok" : "error", detail: auditChainIntact(db) ? "verifies" : "does NOT verify" });
    const schema = (db.prepare("SELECT version FROM schema_version").get() as { version: number }).version;
    add({ id: "schema", area: "Storage", label: "Database schema", state: schema === MIGRATION_COUNT ? "ok" : "error", detail: `version ${schema} of ${MIGRATION_COUNT}` });
    const qc = (db.prepare("PRAGMA quick_check").get() as { quick_check: string }).quick_check;
    add({ id: "integrity", area: "Storage", label: "Database integrity (quick check)", state: qc === "ok" ? "ok" : "error", detail: qc });
    const root = cfg.artifactStorageDir ? resolve(cfg.artifactStorageDir) : null;
    if (!root) add({ id: "files", area: "Storage", label: "Private file storage", state: "off", detail: "HCG_STORE_ARTIFACT_STORAGE_DIR is not set" });
    else {
      const used = (db.prepare("SELECT COALESCE(SUM(size_bytes), 0) AS n FROM pub_artifacts WHERE status NOT IN ('removed', 'rejected')").get() as { n: number }).n;
      const mediaUsed = (db.prepare("SELECT COALESCE(SUM(size_bytes), 0) AS n FROM media_assets").get() as { n: number }).n;
      let disk: string = "not measured";
      let state: Check["state"] = existsSync(root) ? "ok" : "error";
      try {
        const s = statfsSync(root);
        const total = s.blocks * s.bsize, free = s.bavail * s.bsize;
        disk = `${(free / 1e9).toFixed(2)} GB free of ${(total / 1e9).toFixed(2)} GB`;
        if (free / total < 0.2) state = "warning";
      } catch { /* not measurable on this platform */ }
      add({ id: "files", area: "Storage", label: "Private file storage", state, detail: `${existsSync(root) ? "present" : "MISSING"} · release files ${(used / 1e6).toFixed(1)} MB · product images ${(mediaUsed / 1e6).toFixed(1)} MB · volume ${disk}${P.storageQuotaBytes ? ` · quota ${(P.storageQuotaBytes / 1e9).toFixed(2)} GB` : ""}` });
    }
    const b = backupState();
    add({
      id: "backup", area: "Backups", label: "Backups (database + files)",
      state: !b.configured ? "off" : !b.latest ? "warning" : b.latest.kind === "database-only" ? "warning" : b.latest.complete === false || now() - b.latest.at > 1.5 * DAY ? "warning" : "ok",
      detail: !b.configured ? "HCG_STORE_BACKUP_DIR is not set" : !b.latest ? "no backup written yet" : `${b.sets} kept · newest ${b.latest.name} (${new Date(b.latest.at).toISOString()})${b.latest.kind === "set" ? ` · ${b.latest.files} file(s)${b.latest.complete === false ? ` · INCOMPLETE: ${b.latest.missing} missing` : " · complete"}` : " · database only (written by an older version)"}. Off-host copies are not measured here.`,
    });
    add({ id: "downloads", area: "Delivery", label: "Customer downloads", state: cfg.protectedDownloads ? "ok" : cfg.freeDownloads ? "ok" : "off", detail: cfg.protectedDownloads ? "enabled (free and owned)" : cfg.freeDownloads ? "free testing only" : "disabled" });
    add({ id: "payments", area: "Delivery", label: "Payments", state: cfg.paymentProvider === "none" ? "off" : "ok", detail: cfg.paymentProvider === "none" ? "disabled" : `${cfg.paymentProvider} (test mode only)` });
    const pending = (db.prepare("SELECT COUNT(*) AS n FROM central_grants WHERE delivered_revision < revision").get() as { n: number }).n;
    add({ id: "grants", area: "Integrations", label: "Central grant outbox", state: !cfg.grants ? "off" : pending ? "warning" : "ok", detail: !cfg.grants ? "not configured" : `${pending} grant(s) waiting for delivery to HCG` });
    add({ id: "repo", area: "Integrations", label: "HCG Repo server-to-server", state: cfg.repoS2s ? "ok" : "off", detail: cfg.repoS2s ? "configured" : "not configured" });
    add({ id: "sileo", area: "Integrations", label: "Sileo payment provider (public advertisement)", state: cfg.sileo.publicApproved ? "ok" : "off", detail: cfg.sileo.publicApproved ? "founder-approved for public" : "not public (disabled or internal; see Payment provider)" });
    return { checkedAt: now(), checks };
  }

  async function route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const p = url.pathname;
    if (!p.startsWith("/api/v1/admin/")) return false;
    const m = req.method ?? "GET";
    try {
      if (m !== "GET") throw new HttpError(405, "method_not_allowed", "Read-only.");
      const actor = await kit.actorOf(req);
      kit.rateLimit(`person:${actor.sub}`, cfg.publishing.adminRatePerMinute);
      await kit.requireAdmin(actor);
      if (p === "/api/v1/admin/overview") { json(res, 200, overview(actor)); return true; }
      if (p === "/api/v1/admin/audit") { json(res, 200, audit(actor, url)); return true; }
      if (p === "/api/v1/admin/media") { json(res, 200, media(url)); return true; }
      if (p === "/api/v1/admin/status") { json(res, 200, status()); return true; }
      throw new HttpError(404, "not_found", "Not found.");
    } catch (e) {
      if (e instanceof HttpError) { errorJson(res, e.status, e.code, e.message); return true; }
      throw e;
    }
  }

  return { route };
}
