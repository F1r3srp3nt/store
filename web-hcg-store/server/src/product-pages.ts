/**
 * Product pages: product images and presentation text managed in HCG Store's Control Center, independently of app
 * binaries and releases. One contract for the website, HCG Executable Maker and HCG Store Manager
 * (docs/PRODUCT-PAGES.md).
 *
 *   GET    /api/v1/publishing/products/:id/page                editor state: draft, published revision, changes,
 *                                                               assets, catalogue defaults, app submissions, history
 *   PUT    /api/v1/publishing/products/:id/page/draft          save the draft (If-Match: "<draft revision>")
 *   DELETE /api/v1/publishing/products/:id/page/draft          discard the draft
 *   POST   /api/v1/publishing/products/:id/media?role=          upload one image (raw body; idempotent by SHA-256)
 *   POST   /api/v1/publishing/products/:id/media?role=variant&parent=<asset>
 *                                                               a smaller responsive size of a cover or hero image
 *   GET    /api/v1/publishing/products/:id/page/preview        the draft as the storefront would render it
 *   POST   /api/v1/publishing/products/:id/page/publish        publish the draft as a new revision (browser only)
 *   POST   /api/v1/publishing/products/:id/page/restore        republish an earlier revision (browser only)
 *   POST   /api/v1/publishing/releases/:id/media               an app attaches an image to a release for review
 *   POST   /api/v1/publishing/media/gc                         remove uploads nothing refers to any more
 *   GET    /api/public/v1/product-pages                        published pages (public storefront feed)
 *   GET    /media/v1/:asset/:hash.:ext                         an image (immutable; drafts only to reviewers)
 *
 * Authority: HCG Connect identifies the caller; HCG's central permissions decide (store.publish to edit,
 * store.release.publish to publish or restore), checked on every request through the publishing module's kit.
 * Product identity stays with HCG ERP and the catalogue; a page can never create or rename a product.
 */
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, createReadStream, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, resolve, sep } from "node:path";
import { z } from "zod";
import type { StoreConfig } from "./config";
import { transaction, type Db } from "./db";
import { errorJson, HttpError, json, readJson } from "./http";
import { probeImage } from "./image-probe";
import { findProduct, type Registry } from "./registry";
import type { Actor } from "./publishing";
import {
  diffDocuments, EMPTY_DOCUMENT, MAX_VARIANTS, mediaPath, PageDocument, PAGE_PLATFORMS, PRODUCT_PAGES_FEED_FORMAT, referencedAssets, ROLE_SPECS,
  sizeProblem, VARIANT_ROLE_PREFIX, type MediaRole, type ProductPagesFeed, type ResolvedPage, type ResolvedShot, type ResolvedSlot, type Slot,
} from "../../src/domain/product-page";
import { cropAspect, ratioLabel, ratioValue, sameAspect } from "../../src/domain/media-presentation";

type Permission = "publish" | "approve" | "publication" | "offers";
export interface PageKit {
  actorOf: (req: IncomingMessage) => Promise<Actor>;
  assertCsrf: (req: IncomingMessage, actor: Actor) => void;
  permitted: (actor: Actor, permission: Permission, productId: string) => Promise<boolean>;
  rateLimit: (key: string, perMinute: number) => void;
  productInfo: (productId: string) => { source: "catalogue" | "draft"; title: string } | null;
  audit: (actor: string, action: string, releaseId: string | null, artifactId: string | null, detail: object) => void;
  release: (id: string) => { id: string; product_id: string; version: string; build: string; status: string } | undefined;
  uploadSourceOf: (actor: Actor) => unknown;
  isAdministrator: (actor: Actor) => Promise<boolean>;
  requireAdmin: (actor: Actor) => Promise<void>;
}

type AssetRow = { id: string; product_id: string; sha256: string; content_type: string; width: number; height: number; size_bytes: number; storage_key: string; file_name: string; role: string; source: string; created_by: string; created_at: number; public: number };
type DraftRow = { product_id: string; document: string; revision: number; base_revision: number | null; updated_at: number; updated_by: string };
type RevisionRow = { product_id: string; revision: number; document: string; published_at: number; published_by: string; restored_from: number | null };

/** Uploads nothing refers to are removed only after this grace period (an upload may be on its way into a draft). */
export const UNUSED_MEDIA_GRACE_MS = 24 * 3600 * 1000;
const STORE = "hcg.store";
const MAX_UPLOAD = Math.max(...Object.values(ROLE_SPECS).map((r) => r.maxBytes));

export function createProductPages(deps: { cfg: StoreConfig; db: Db; registry: Registry; now: () => number; kit: PageKit }) {
  const { cfg, db, registry, now, kit } = deps;
  const root = resolve(cfg.artifactStorageDir || cfg.dataDir || ".");

  // ------------------------------------------------------------------ records

  const asset = (id: string) => db.prepare("SELECT * FROM media_assets WHERE id = ?").get(id) as AssetRow | undefined;
  /**
   * Responsive sizes of an image (STORE-MEDIA-002). Stored as images of their own whose role is "variant:<original>",
   * so no schema change is needed; smallest first. They are never chosen in a document, only served with the original.
   */
  const variantsOf = (id: string) => db.prepare("SELECT * FROM media_assets WHERE role = ? ORDER BY width ASC").all(VARIANT_ROLE_PREFIX + id) as AssetRow[];
  const isVariant = (a: AssetRow) => a.role.startsWith(VARIANT_ROLE_PREFIX);
  const draftOf = (productId: string) => db.prepare("SELECT * FROM product_page_drafts WHERE product_id = ?").get(productId) as DraftRow | undefined;
  const currentRevision = (productId: string) => db.prepare("SELECT * FROM product_page_revisions WHERE product_id = ? ORDER BY revision DESC LIMIT 1").get(productId) as RevisionRow | undefined;
  const revisionsOf = (productId: string) => db.prepare("SELECT * FROM product_page_revisions WHERE product_id = ? ORDER BY revision DESC").all(productId) as RevisionRow[];
  const doc = (s: string) => PageDocument.parse(JSON.parse(s));

  function filePath(key: string) {
    const f = resolve(root, key);
    if (!f.startsWith(root + sep)) throw new HttpError(400, "bad_path", "Refused storage path.");
    return f;
  }

  function assetView(a: AssetRow) {
    return {
      id: a.id, src: mediaPath(a.id, a.sha256, a.content_type), width: a.width, height: a.height, contentType: a.content_type, sizeBytes: a.size_bytes, sha256: a.sha256, fileName: a.file_name, role: a.role, source: a.source, createdAt: a.created_at, public: a.public === 1,
      variants: variantsOf(a.id).map((v) => ({ id: v.id, src: mediaPath(v.id, v.sha256, v.content_type), width: v.width, height: v.height, sizeBytes: v.size_bytes, contentType: v.content_type })),
    };
  }

  // ------------------------------------------------------------------ resolution (what the storefront renders)

  function catalogueMedia(productId: string) {
    return findProduct(registry, productId)?.media ?? [];
  }

  function resolveSlot(s: Slot): ResolvedSlot {
    if (s.mode !== "custom") return s;
    const a = asset(s.image.assetId);
    if (!a) return { mode: "default" };
    return {
      mode: "custom",
      image: {
        src: mediaPath(a.id, a.sha256, a.content_type), width: a.width, height: a.height, alt: s.image.alt, crop: s.image.crop, presentation: s.image.presentation,
        variants: variantsOf(a.id).map((v) => ({ src: mediaPath(v.id, v.sha256, v.content_type), width: v.width })),
      },
    };
  }

  function resolve_(productId: string, d: PageDocument, revision: number | null, publishedAt: number | null): ResolvedPage {
    const media = catalogueMedia(productId);
    const shots: ResolvedShot[] | null = d.screenshots === null ? null : d.screenshots.flatMap((s): ResolvedShot[] => {
      if (s.source.kind === "asset") {
        const a = asset(s.source.assetId);
        return a ? [{ id: s.id, src: mediaPath(a.id, a.sha256, a.content_type), width: a.width, height: a.height, alt: s.alt, caption: s.caption, platform: s.platform, kind: s.kind, origin: "upload", variants: [] }] : [];
      }
      const src = s.source.src;
      const m = media.find((x) => x.src === src);
      return m ? [{ id: s.id, src: m.src, width: m.width, height: m.height, alt: s.alt, caption: s.caption, platform: s.platform, kind: s.kind, origin: "catalogue", variants: m.variants }] : [];
    });
    return { productId, revision, publishedAt, details: d.details, icon: resolveSlot(d.icon), cover: resolveSlot(d.cover), hero: resolveSlot(d.hero), screenshots: shots };
  }

  /** The public feed: the current published revision of every product the catalogue lists. */
  function feed(): ProductPagesFeed {
    const rows = db.prepare("SELECT r.* FROM product_page_revisions r JOIN (SELECT product_id, MAX(revision) AS rev FROM product_page_revisions GROUP BY product_id) m ON m.product_id = r.product_id AND m.rev = r.revision").all() as RevisionRow[];
    const products: Record<string, ResolvedPage> = {};
    for (const r of rows) {
      const p = findProduct(registry, r.product_id);
      if (!p || p.visibility === "draft") continue; // pages never list a product the catalogue does not
      products[r.product_id] = resolve_(r.product_id, doc(r.document), r.revision, r.published_at);
    }
    return { format: PRODUCT_PAGES_FEED_FORMAT, products };
  }

  // ------------------------------------------------------------------ permissions

  /**
   * Who may edit a product's page: HCG's store.publish, and for a product that belongs to someone else, more:
   *  - a Store DRAFT product: its creator, or HCG Store staff (store.release.approve or store.release.publish);
   *  - a catalogue product owned by a third-party developer: HCG Store staff only (HCG has no central link from an
   *    account to a developer yet, so no other account can be shown to be that developer's publisher).
   * Checked on every change; the page hides nothing it relies on.
   */
  async function requireEditor(actor: Actor, productId: string) {
    if (!kit.productInfo(productId)) throw new HttpError(404, "unknown_product", "Unknown product.");
    if (!(await kit.permitted(actor, "publish", STORE))) throw new HttpError(403, "not_publisher", "HCG has not granted your account permission to edit HCG Store products.");
    const staff = async () => (await kit.permitted(actor, "approve", STORE)) || (await kit.permitted(actor, "publication", STORE));
    const draft = db.prepare("SELECT created_by FROM pub_products WHERE id = ?").get(productId) as { created_by: string } | undefined;
    if (draft && draft.created_by !== actor.sub && !(await staff())) {
      throw new HttpError(403, "another_publisher", "This draft product belongs to another publisher. Only its creator or HCG Store staff may edit its page.");
    }
    const owner = db.prepare("SELECT developer_id FROM product_developers WHERE product_id = ?").get(productId) as { developer_id: string } | undefined;
    if (!draft && owner && !(await staff())) {
      throw new HttpError(403, "another_publisher", "This product belongs to a third-party developer. Only HCG Store staff may edit its page.");
    }
  }

  async function mayReview(actor: Actor) {
    return (await kit.permitted(actor, "publish", STORE)) || (await kit.permitted(actor, "approve", STORE)) || (await kit.permitted(actor, "publication", STORE));
  }

  async function requirePublisher(actor: Actor, productId: string) {
    if (!kit.productInfo(productId)) throw new HttpError(404, "unknown_product", "Unknown product.");
    if (actor.via !== "web") throw new HttpError(403, "browser_required", "Product pages are published in HCG Store in the browser, not from an app.");
    if (!(await kit.permitted(actor, "publication", STORE))) throw new HttpError(403, "not_publication", "HCG has not granted your account permission to publish (store.release.publish).");
  }

  // ------------------------------------------------------------------ validation

  /** Every image a document uses must be this product's; every catalogue image must be one of this product's own. */
  function checkDocument(productId: string, d: PageDocument) {
    const problems: string[] = [];
    for (const id of referencedAssets(d)) {
      const a = asset(id);
      if (!a) problems.push(`Unknown image ${id}.`);
      else if (a.product_id !== productId) problems.push(`Image ${id} belongs to another product.`);
      else if (isVariant(a)) problems.push(`Image ${id} is a responsive size of another image; choose the original.`);
    }
    const media = catalogueMedia(productId);
    for (const s of d.screenshots ?? []) {
      if (s.source.kind === "catalogue" && !media.some((m) => m.src === (s.source as { src: string }).src)) problems.push(`${s.source.src} is not one of this product's catalogue images.`);
    }
    for (const k of ["icon", "cover", "hero"] as const) {
      const s = d[k];
      if (s.mode !== "custom") continue;
      if (!s.image.alt && k !== "icon") problems.push(`${ROLE_SPECS[k].label}: add alt text.`);
      const a = asset(s.image.assetId);
      const pres = s.image.presentation;
      if (pres) {
        // STORE-MEDIA-002: the chosen frame. Only Cover crops, and its crop has exactly the frame's shape.
        if (k === "icon" || !a) continue;
        if (pres.fit !== "cover") continue; // Contain and Adaptive show the whole image (a crop is refused by the schema).
        const frame = ratioValue(pres.ratio, a.width, a.height);
        if (s.image.crop) {
          const got = cropAspect(s.image.crop, a.width, a.height);
          if (!sameAspect(got, frame)) problems.push(`${ROLE_SPECS[k].label}: the crop must have the frame's shape, ${ratioLabel(pres.ratio)} (it is ${got.toFixed(2)}:1).`);
        } else if (!sameAspect(a.width / a.height, frame)) problems.push(`${ROLE_SPECS[k].label}: the image is not ${ratioLabel(pres.ratio)}; set a crop, or choose Contain or Adaptive to show it whole.`);
        continue;
      }
      const want = ROLE_SPECS[k].aspect;
      if (a && want && s.image.crop) {
        const got = (s.image.crop.w * a.width) / (s.image.crop.h * a.height);
        if (Math.abs(got - want) / want > 0.02) problems.push(`${ROLE_SPECS[k].label}: the crop must be ${ROLE_SPECS[k].aspectLabel} (it is ${got.toFixed(2)}:1).`);
      }
      if (a && want && !s.image.crop && Math.abs(a.width / a.height - want) / want > 0.02) problems.push(`${ROLE_SPECS[k].label}: the image is not ${ROLE_SPECS[k].aspectLabel}; set a crop.`);
    }
    if (problems.length) throw new HttpError(400, "invalid_page", problems.join(" "));
  }

  // ------------------------------------------------------------------ uploads

  async function readRaw(req: IncomingMessage, limit: number): Promise<Buffer> {
    const declared = Number(req.headers["content-length"] ?? "0");
    if (declared > limit) throw new HttpError(413, "too_large", `The file is larger than ${Math.round(limit / 1024 / 1024)} MB.`);
    const chunks: Buffer[] = [];
    let n = 0;
    for await (const c of req) {
      n += (c as Buffer).length;
      if (n > limit) throw new HttpError(413, "too_large", `The file is larger than ${Math.round(limit / 1024 / 1024)} MB.`);
      chunks.push(c as Buffer);
    }
    return Buffer.concat(chunks);
  }

  async function upload(req: IncomingMessage, actor: Actor, productId: string, role: MediaRole, source: "upload" | "app-submission", parentId: string | null = null) {
    // A responsive size is checked against its original: same product, a cover or hero image, smaller, same shape.
    const parent = parentId ? asset(parentId) : null;
    if (parentId && (!parent || parent.product_id !== productId)) throw new HttpError(400, "bad_parent", "Upload the original image for this product first.");
    if (parent && (isVariant(parent) || !(["cover", "hero"] as string[]).includes(parent.role))) throw new HttpError(400, "bad_parent", "Responsive sizes are made only for cover and hero images.");
    const spec = ROLE_SPECS[parent ? (parent.role as MediaRole) : role];
    const body = await readRaw(req, MAX_UPLOAD);
    const fileName = decodeURIComponent(String(req.headers["x-hcg-file-name"] ?? "image")).replace(/[^\w .()+-]/g, "_").slice(0, 120) || "image";
    if (!body.length) throw new HttpError(400, "empty_file", "The file is empty.");
    if (body.length > spec.maxBytes) throw new HttpError(413, "too_large", `${spec.label}: the file is ${(body.length / 1024 / 1024).toFixed(1)} MB; the limit is ${spec.maxBytes / 1024 / 1024} MB.`);
    const probed = probeImage(body);
    if (!probed) throw new HttpError(415, "unsupported_image", `${fileName} is not a PNG, JPEG or WebP image (HCG Store reads the file itself; SVG, GIF and HEIC are not accepted).`);
    const declaredType = String(req.headers["content-type"] ?? "").split(";")[0]!.trim();
    if (declaredType && declaredType !== "application/octet-stream" && declaredType !== probed.contentType) {
      throw new HttpError(415, "type_mismatch", `${fileName} was sent as ${declaredType}, but it is a ${probed.contentType} file.`);
    }
    if (parent) {
      if (probed.width >= parent.width || probed.width < 320) throw new HttpError(422, "bad_variant", `A responsive size must be narrower than the original (${parent.width} px) and at least 320 px wide.`);
      // Same shape: the height the original's proportions give this width, to the pixel.
      if (Math.abs(probed.height - (probed.width * parent.height) / parent.width) > 1) throw new HttpError(422, "bad_variant", `A responsive size must keep the original's proportions (${parent.width} × ${parent.height}); ${probed.width} × ${probed.height} does not.`);
      if (body.length >= parent.size_bytes) throw new HttpError(422, "bad_variant", "A responsive size must be a smaller file than the original; the original is served instead.");
      // A retry of the same bytes is the same size (answered below); anything else must be a new width, within the limit.
      const digest = createHash("sha256").update(body).digest("hex");
      const retry = variantsOf(parent.id).some((v) => v.sha256 === digest);
      if (!retry && variantsOf(parent.id).length >= MAX_VARIANTS) throw new HttpError(409, "too_many_variants", `An image has at most ${MAX_VARIANTS} responsive sizes.`);
      if (!retry && variantsOf(parent.id).some((v) => v.width === probed.width)) throw new HttpError(409, "variant_exists", `A ${probed.width} px size of this image already exists.`);
    } else {
      const small = sizeProblem(role, probed.width, probed.height);
      if (small) throw new HttpError(422, "too_small", small);
    }
    const sha256 = createHash("sha256").update(body).digest("hex");
    const sent = String(req.headers["x-hcg-sha256"] ?? "");
    if (sent && sent !== sha256) throw new HttpError(422, "sha256_mismatch", "The file changed in transit (SHA-256 mismatch). Upload it again.");
    // Idempotent: the same bytes for the same product are one image, whatever the retry.
    const existing = db.prepare("SELECT * FROM media_assets WHERE product_id = ? AND sha256 = ?").get(productId, sha256) as AssetRow | undefined;
    if (existing && parent && existing.role !== VARIANT_ROLE_PREFIX + parent.id) throw new HttpError(409, "already_uploaded", "These exact bytes are already another image of this product.");
    if (existing) return { status: 200, body: { asset: assetView(existing), reused: true } };
    const storedRole = parent ? VARIANT_ROLE_PREFIX + parent.id : role;
    const id = `med-${randomBytes(8).toString("hex")}`;
    const key = `media/${productId}/${id}.${mediaPath(id, sha256, probed.contentType).split(".").pop()}`;
    const file = filePath(key);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
    chmodSync(file, 0o444);
    transaction(db, () => {
      db.prepare(`INSERT INTO media_assets (id, product_id, sha256, content_type, width, height, size_bytes, storage_key, file_name, role, source, created_by, created_at)
                  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, productId, sha256, probed.contentType, probed.width, probed.height, body.length, key, fileName, storedRole, source, actor.sub, now());
      // A responsive size is public exactly when its original is (it is served only alongside it).
      if (parent?.public === 1) db.prepare("UPDATE media_assets SET public = 1 WHERE id = ?").run(id);
      kit.audit(actor.sub, parent ? "product-page.media-variant-uploaded" : "product-page.media-uploaded", null, null, { productId, assetId: id, role: storedRole, ...(parent ? { originalAssetId: parent.id } : {}), sha256, width: probed.width, height: probed.height, sizeBytes: body.length, source: kit.uploadSourceOf(actor) });
    });
    return { status: 201, body: { asset: assetView(asset(id)!), reused: false } };
  }

  // ------------------------------------------------------------------ garbage collection

  /**
   * Removes uploads that nothing refers to: no draft, no published revision (all revisions are retained), no release
   * submission, and older than the grace period. Returns what was removed.
   */
  function collectUnused(at = now()): string[] {
    const used = new Set<string>();
    for (const r of db.prepare("SELECT document FROM product_page_drafts UNION ALL SELECT document FROM product_page_revisions").all() as { document: string }[]) {
      for (const id of referencedAssets(doc(r.document))) used.add(id);
    }
    for (const r of db.prepare("SELECT asset_id FROM release_media").all() as { asset_id: string }[]) used.add(r.asset_id);
    const removed: string[] = [];
    // A responsive size lives exactly as long as its original.
    const keep = (a: AssetRow) => used.has(a.id) || (isVariant(a) && used.has(a.role.slice(VARIANT_ROLE_PREFIX.length)));
    for (const a of db.prepare("SELECT * FROM media_assets WHERE created_at < ? ORDER BY role LIKE 'variant:%' ASC").all(at - UNUSED_MEDIA_GRACE_MS) as AssetRow[]) {
      if (keep(a)) continue;
      rmSync(filePath(a.storage_key), { force: true });
      db.prepare("DELETE FROM media_assets WHERE id = ?").run(a.id);
      removed.push(a.id);
    }
    return removed;
  }

  // ------------------------------------------------------------------ editor state

  function submissionsOf(productId: string) {
    return (db.prepare("SELECT m.*, r.version, r.build, r.status FROM release_media m LEFT JOIN pub_releases r ON r.id = m.release_id WHERE m.product_id = ? ORDER BY m.created_at DESC").all(productId) as
      { id: string; release_id: string; asset_id: string; role: string; platform: string | null; caption: string; alt: string; created_at: number; version: string | null; build: string | null; status: string | null }[])
      .map((s) => ({ id: s.id, releaseId: s.release_id, version: s.version, build: s.build, releaseStatus: s.status, assetId: s.asset_id, role: s.role, platform: s.platform, caption: s.caption, alt: s.alt, createdAt: s.created_at }));
  }

  async function state(actor: Actor, productId: string) {
    const info = kit.productInfo(productId)!;
    const product = findProduct(registry, productId);
    const draft = draftOf(productId);
    const cur = currentRevision(productId);
    const publishedDoc = cur ? doc(cur.document) : EMPTY_DOCUMENT;
    const draftDoc = draft ? doc(draft.document) : null;
    const working = draftDoc ?? publishedDoc;
    const ids = new Set<string>([...referencedAssets(working), ...referencedAssets(publishedDoc), ...submissionsOf(productId).map((s) => s.assetId)]);
    const assets: Record<string, ReturnType<typeof assetView>> = {};
    for (const id of ids) { const a = asset(id); if (a) assets[id] = assetView(a); }
    let mayEdit = true;
    try { await requireEditor(actor, productId); } catch { mayEdit = false; }
    return {
      productId, title: info.title, source: info.source, slug: product?.slug ?? null, listed: !!product && product.visibility !== "draft",
      permissions: { edit: mayEdit, publish: actor.via === "web" && (await kit.permitted(actor, "publication", STORE)) },
      catalogue: {
        summary: product?.summary ?? null, description: product?.description ?? null,
        icon: product?.artwork.icon ?? null, cover: product?.artwork.cover ?? null,
        media: (product?.media ?? []).map((m) => ({ src: m.src, width: m.width, height: m.height, alt: m.alt, caption: m.caption, platform: m.platform, kind: m.kind })),
      },
      published: cur ? { revision: cur.revision, publishedAt: cur.published_at, publishedBy: cur.published_by === actor.sub ? "you" : "another account", restoredFrom: cur.restored_from, document: publishedDoc } : null,
      draft: draft ? { revision: draft.revision, baseRevision: draft.base_revision, updatedAt: draft.updated_at, updatedBy: draft.updated_by === actor.sub ? "you" : "another account", document: draftDoc } : null,
      changes: draftDoc ? diffDocuments(publishedDoc, draftDoc) : [],
      assets,
      submissions: submissionsOf(productId),
      history: revisionsOf(productId).map((r) => ({ revision: r.revision, publishedAt: r.published_at, publishedBy: r.published_by === actor.sub ? "you" : "another account", restoredFrom: r.restored_from })),
      limits: ROLE_SPECS,
      platforms: PAGE_PLATFORMS,
    };
  }

  // ------------------------------------------------------------------ router

  async function route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const p = url.pathname;
    const m = req.method ?? "GET";
    if (p === "/api/public/v1/product-pages" && m === "GET") {
      json(res, 200, feed(), { "cache-control": "public, max-age=60" });
      return true;
    }
    let match: RegExpExecArray | null;
    if ((match = /^\/media\/v1\/(med-[a-f0-9]{16})\/([a-f0-9]{16})\.(png|jpg|webp)$/.exec(p)) && (m === "GET" || m === "HEAD")) {
      await serveMedia(req, res, match[1]!, match[2]!);
      return true;
    }
    const isPage = /^\/api\/v1\/publishing\/products\/[a-z0-9-]{1,60}\/(page(\/(draft|preview|publish|restore))?|media)$/.test(p);
    const isReleaseMedia = /^\/api\/v1\/publishing\/releases\/rel-[a-f0-9]{16}\/media$/.test(p);
    if (!isPage && !isReleaseMedia && p !== "/api/v1/publishing/media/gc") return false;
    if (!cfg.publishing.enabled) { errorJson(res, 404, "publishing_disabled", "Publishing is not enabled on this Store."); return true; }
    try {
      const actor = await kit.actorOf(req);
      if (actor.via === "web" && m !== "GET") kit.assertCsrf(req, actor);
      kit.rateLimit(`person:${actor.sub}`, cfg.publishing.adminRatePerMinute);
      // The browser editor is part of the Control Center: Store administrators only. Apps keep their own permissions.
      if (actor.via === "web") await kit.requireAdmin(actor);
      await handle(req, res, url, actor);
    } catch (e) {
      if (e instanceof z.ZodError) errorJson(res, 400, "invalid_request", e.issues.map((i) => `${i.path.join(".") || "request"}: ${i.message}`).join("; "));
      else if (e instanceof HttpError) errorJson(res, e.status, e.code, e.message);
      else throw e;
    }
    return true;
  }

  function expectDraftRevision(req: IncomingMessage, current: number | null) {
    const h = req.headers["if-match"];
    if (h === undefined) return;
    const want = String(h).replace(/^W\//, "").replaceAll('"', "").trim();
    if (want !== String(current ?? 0)) {
      throw new HttpError(409, "revision_conflict", `The draft changed since you loaded it (you have revision ${want}, HCG Store has ${current ?? 0}). Reload it; your unsaved edits are still on your screen.`);
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse, url: URL, actor: Actor) {
    const p = url.pathname;
    const m = req.method ?? "GET";
    if (p === "/api/v1/publishing/media/gc" && m === "POST") {
      if (!(await kit.permitted(actor, "publication", STORE)) && !(await kit.permitted(actor, "approve", STORE))) throw new HttpError(403, "not_staff", "Only HCG Store staff may clean up media.");
      const removed = transaction(db, () => collectUnused());
      if (removed.length) kit.audit(actor.sub, "product-page.media-collected", null, null, { removed });
      return void json(res, 200, { removed });
    }
    let match: RegExpExecArray | null;
    if ((match = /^\/api\/v1\/publishing\/releases\/(rel-[a-f0-9]{16})\/media$/.exec(p)) && m === "POST") {
      // An app (Ship to Store) attaches an image it uploaded to a release, for the people who curate the page. Nothing
      // on the product page changes; the editor offers it. The same image and role twice is one attachment.
      const r = kit.release(match[1]!);
      if (!r) throw new HttpError(404, "not_found", "Not found.");
      if (!(await kit.permitted(actor, "publish", STORE))) throw new HttpError(403, "not_publisher", "HCG has not granted your account permission to submit to HCG Store.");
      if (r.status === "withdrawn") throw new HttpError(409, "release_ended", "The release was withdrawn.");
      const b = z.strictObject({ assetId: z.string().regex(/^med-[a-f0-9]{16}$/), role: z.enum(["icon", "cover", "hero", "screenshot"]), platform: z.enum(PAGE_PLATFORMS).nullable().default(null), caption: z.string().trim().max(300).default(""), alt: z.string().trim().max(300).default("") }).parse(await readJson(req));
      const a = asset(b.assetId);
      if (!a || a.product_id !== r.product_id) throw new HttpError(400, "bad_asset", "Upload the image for this release's product first (POST /api/v1/publishing/products/:id/media).");
      const existing = db.prepare("SELECT id FROM release_media WHERE release_id = ? AND asset_id = ? AND role = ?").get(r.id, b.assetId, b.role) as { id: string } | undefined;
      if (existing) return void json(res, 200, { attachment: { id: existing.id }, reused: true, submissions: submissionsOf(r.product_id) });
      const id = `rmd-${randomBytes(8).toString("hex")}`;
      transaction(db, () => {
        db.prepare("INSERT INTO release_media (id, release_id, product_id, asset_id, role, platform, caption, alt, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
          .run(id, r.id, r.product_id, b.assetId, b.role, b.platform, b.caption, b.alt, actor.sub, now());
        kit.audit(actor.sub, "release.media-submitted", r.id, null, { productId: r.product_id, assetId: b.assetId, role: b.role, platform: b.platform, source: kit.uploadSourceOf(actor), note: "Offered to the product page editor; the page is unchanged." });
      });
      return void json(res, 201, { attachment: { id }, reused: false, submissions: submissionsOf(r.product_id) });
    }
    match = /^\/api\/v1\/publishing\/products\/([a-z0-9-]{1,60})\/(page(?:\/(draft|preview|publish|restore))?|media)$/.exec(p)!;
    const productId = match[1]!;
    const action = match[3] ?? (match[2] === "media" ? "media" : "");
    if (!kit.productInfo(productId)) throw new HttpError(404, "unknown_product", "Unknown product.");

    if (action === "" && m === "GET") {
      if (!(await mayReview(actor))) throw new HttpError(403, "not_publisher", "HCG has not granted your account a publishing permission.");
      return void json(res, 200, await state(actor, productId));
    }
    if (action === "preview" && m === "GET") {
      if (!(await mayReview(actor))) throw new HttpError(403, "not_publisher", "HCG has not granted your account a publishing permission.");
      const d = draftOf(productId);
      const cur = currentRevision(productId);
      const page = resolve_(productId, d ? doc(d.document) : cur ? doc(cur.document) : EMPTY_DOCUMENT, null, null);
      return void json(res, 200, { format: PRODUCT_PAGES_FEED_FORMAT, products: { [productId]: page }, preview: { draftRevision: d?.revision ?? null, basedOn: cur?.revision ?? null } }, { "cache-control": "private, no-store" });
    }
    if (action === "media" && m === "POST") {
      await requireEditor(actor, productId);
      const roleParam = url.searchParams.get("role") ?? "screenshot";
      if (roleParam === "variant") {
        const parentId = z.string().regex(/^med-[a-f0-9]{16}$/, "Unknown original image.").parse(url.searchParams.get("parent"));
        const out = await upload(req, actor, productId, "cover", actor.via === "web" ? "upload" : "app-submission", parentId);
        return void json(res, out.status, out.body);
      }
      const role = z.enum(["icon", "cover", "hero", "screenshot"]).parse(roleParam);
      const out = await upload(req, actor, productId, role, actor.via === "web" ? "upload" : "app-submission");
      return void json(res, out.status, out.body);
    }
    if (action === "draft" && m === "PUT") {
      await requireEditor(actor, productId);
      const current = draftOf(productId);
      expectDraftRevision(req, current?.revision ?? null);
      const body = z.strictObject({ document: PageDocument }).parse(await readJson(req));
      checkDocument(productId, body.document);
      const cur = currentRevision(productId);
      const next = (current?.revision ?? 0) + 1;
      transaction(db, () => {
        db.prepare(`INSERT INTO product_page_drafts (product_id, document, revision, base_revision, updated_at, updated_by) VALUES (?,?,?,?,?,?)
                    ON CONFLICT(product_id) DO UPDATE SET document = excluded.document, revision = excluded.revision, base_revision = excluded.base_revision, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
          .run(productId, JSON.stringify(body.document), next, cur?.revision ?? null, now(), actor.sub);
        kit.audit(actor.sub, "product-page.draft-saved", null, null, { productId, draftRevision: next, changes: diffDocuments(cur ? doc(cur.document) : EMPTY_DOCUMENT, body.document), via: actor.via });
      });
      return void json(res, 200, await state(actor, productId));
    }
    if (action === "draft" && m === "DELETE") {
      await requireEditor(actor, productId);
      const current = draftOf(productId);
      expectDraftRevision(req, current?.revision ?? null);
      if (current) transaction(db, () => {
        db.prepare("DELETE FROM product_page_drafts WHERE product_id = ?").run(productId);
        kit.audit(actor.sub, "product-page.draft-discarded", null, null, { productId, draftRevision: current.revision });
      });
      return void json(res, 200, await state(actor, productId));
    }
    if (action === "publish" && m === "POST") {
      await requirePublisher(actor, productId);
      const b = z.strictObject({ draftRevision: z.number().int().positive() }).parse(await readJson(req));
      const d = draftOf(productId);
      if (!d) throw new HttpError(409, "no_draft", "There is no saved draft to publish.");
      // Exactly what the publisher reviewed (and previewed): a newer save must be reviewed first.
      if (d.revision !== b.draftRevision) throw new HttpError(409, "draft_changed", `The draft changed since you reviewed it (revision ${b.draftRevision}, now ${d.revision}). Review the changes again.`);
      const document = doc(d.document);
      checkDocument(productId, document);
      const cur = currentRevision(productId);
      const revision = (cur?.revision ?? 0) + 1;
      // One transaction: the whole page (every image, the gallery and its order) switches at once, or nothing does.
      transaction(db, () => {
        db.prepare("INSERT INTO product_page_revisions (product_id, revision, document, published_at, published_by) VALUES (?,?,?,?,?)").run(productId, revision, JSON.stringify(document), now(), actor.sub);
        for (const id of referencedAssets(document)) db.prepare("UPDATE media_assets SET public = 1 WHERE id = ? OR role = ?").run(id, VARIANT_ROLE_PREFIX + id);
        db.prepare("DELETE FROM product_page_drafts WHERE product_id = ?").run(productId);
        kit.audit(actor.sub, "product-page.published", null, null, { productId, revision, fromDraftRevision: d.revision, previousRevision: cur?.revision ?? null, changes: diffDocuments(cur ? doc(cur.document) : EMPTY_DOCUMENT, document) });
      });
      transaction(db, () => collectUnused());
      return void json(res, 200, await state(actor, productId));
    }
    if (action === "restore" && m === "POST") {
      await requirePublisher(actor, productId);
      const b = z.strictObject({ revision: z.number().int().positive() }).parse(await readJson(req));
      const old = db.prepare("SELECT * FROM product_page_revisions WHERE product_id = ? AND revision = ?").get(productId, b.revision) as RevisionRow | undefined;
      if (!old) throw new HttpError(404, "not_found", "No such revision.");
      const cur = currentRevision(productId)!;
      if (cur.revision === old.revision) throw new HttpError(409, "already_current", "That revision is the published one.");
      const document = doc(old.document);
      const revision = cur.revision + 1;
      transaction(db, () => {
        db.prepare("INSERT INTO product_page_revisions (product_id, revision, document, published_at, published_by, restored_from) VALUES (?,?,?,?,?,?)").run(productId, revision, JSON.stringify(document), now(), actor.sub, old.revision);
        for (const id of referencedAssets(document)) db.prepare("UPDATE media_assets SET public = 1 WHERE id = ? OR role = ?").run(id, VARIANT_ROLE_PREFIX + id);
        kit.audit(actor.sub, "product-page.restored", null, null, { productId, revision, restoredFrom: old.revision, previousRevision: cur.revision });
      });
      return void json(res, 200, await state(actor, productId));
    }
    throw new HttpError(404, "not_found", "Not found.");
  }

  /**
   * An image by its versioned path. Published images (in any retained revision) are public and immutable for a year;
   * an image only in a draft is shown to the people who may review pages (private, never cached), and to no one else.
   */
  async function serveMedia(req: IncomingMessage, res: ServerResponse, id: string, hash: string) {
    const a = asset(id);
    if (!a || !a.sha256.startsWith(hash)) return void errorJson(res, 404, "not_found", "Not found.");
    let cache = "public, max-age=31536000, immutable";
    if (a.public !== 1) {
      let allowed = false;
      try {
        const actor = await kit.actorOf(req);
        // Draft-only images: HCG Store administrators in the browser (Media library, previews); reviewers in the desktop apps.
        allowed = actor.via === "web" ? await kit.isAdministrator(actor) : await mayReview(actor);
      } catch { allowed = false; }
      if (!allowed) return void errorJson(res, 404, "not_found", "Not found.");
      cache = "private, no-store";
    }
    const file = filePath(a.storage_key);
    if (!existsSync(file)) return void errorJson(res, 404, "not_found", "Not found.");
    res.writeHead(200, { "content-type": a.content_type, "content-length": String(statSync(file).size), "cache-control": cache, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", etag: `"${a.sha256}"` });
    if (req.method === "HEAD") return void res.end();
    createReadStream(file).pipe(res);
  }

  return { route, feed, collectUnused };
}
