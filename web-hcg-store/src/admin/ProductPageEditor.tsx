import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as RPointerEvent } from "react";
import { Link } from "react-router-dom";
import { StoreApiError } from "../account/api";
import { Lightbox } from "../components/Lightbox";
import {
  diffDocuments, EMPTY_DOCUMENT, FORMATS_LABEL, IMAGE_TYPES, MAX_SCREENSHOTS, newShotId, PAGE_PLATFORM_LABELS, PAGE_PLATFORMS, ROLE_SPECS,
  type Crop, type MediaRole, type PageDocument, type PagePlatform, type Shot, type Slot, type SlotId,
} from "../domain/product-page";
import type { Media } from "../domain/schema";
import { assetUrl, formatBytes } from "../lib/format";
import { adminApi, type ProductDetail } from "./admin-api";
import { PUBLISHING_TIMEOUT_MS, withTimeout } from "./bounded";
import { PLATFORM_NAMES } from "./formats";
import { pageApi, uploadImage, type CatalogueImage, type PageAsset, type PageState } from "./product-page-api";
import { RetryNotice } from "./RetryNotice";
import { useUnsavedGuard } from "./unsaved";

const SECTIONS = [
  { id: "details", label: "Product details" },
  { id: "images", label: "Images and screenshots" },
  { id: "releases", label: "Releases and downloads" },
  { id: "publication", label: "Preview and publication" },
] as const;
const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const date = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The largest crop of the slot's aspect ratio that fits the image, centred (zoom 1). */
function baseCrop(width: number, height: number, aspect: number): Crop {
  const imgAspect = width / height;
  const w = imgAspect >= aspect ? aspect / imgAspect : 1;
  const h = imgAspect >= aspect ? 1 : imgAspect / aspect;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/**
 * Control Center → Products → Edit product page. Edits a persistent draft of the product's page (presentation text,
 * icon, cover, hero banner and screenshot gallery), previews it in the real storefront layout, and publishes it as a
 * revision, all independently of app binaries and releases. Every request is authorised by HCG Store's server.
 */
export function ProductPageEditor({ productId, onBack, onReleases }: { productId: string; onBack: () => void; onReleases: (p: string) => void }) {
  const [state, setState] = useState<PageState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [doc, setDoc] = useState<PageDocument | null>(null);
  const [extraAssets, setExtraAssets] = useState<Record<string, PageAsset>>({});
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [section, setSection] = useState<(typeof SECTIONS)[number]["id"]>("details");
  const [previewKey, setPreviewKey] = useState(0);

  const adopt = useCallback((s: PageState) => {
    setState(s);
    setDoc(structuredClone(s.draft?.document ?? s.published?.document ?? EMPTY_DOCUMENT));
  }, []);
  useEffect(() => {
    let live = true;
    setLoadError(null);
    withTimeout(pageApi.state(productId), PUBLISHING_TIMEOUT_MS, "HCG Store did not answer in time while loading this product page.")
      .then((s) => live && adopt(s))
      .catch((e) => live && setLoadError(errorText(e)));
    return () => { live = false; };
  }, [productId, attempt, adopt]);

  const saved = state ? state.draft?.document ?? state.published?.document ?? EMPTY_DOCUMENT : null;
  const dirty = !!doc && !!saved && !same(doc, saved);
  useUnsavedGuard(dirty);
  const assets = useMemo(() => ({ ...(state?.assets ?? {}), ...extraAssets }), [state, extraAssets]);
  const addAsset = (a: PageAsset) => setExtraAssets((x) => ({ ...x, [a.id]: a }));

  if (loadError) return <div className="cc-stack"><BackLink onBack={onBack} /><RetryNotice message={loadError} onRetry={() => setAttempt((n) => n + 1)} /></div>;
  if (!state || !doc) return <div className="cc-stack"><BackLink onBack={onBack} /><p className="muted" role="status">Loading the product page…</p></div>;
  const canEdit = state.permissions.edit;
  const set = (patch: Partial<PageDocument>) => setDoc((d) => ({ ...d!, ...patch }));

  const run = async (label: string, fn: () => Promise<PageState>, ok: string) => {
    setBusy(label);
    setMessage(null);
    try {
      adopt(await fn());
      setExtraAssets({});
      setMessage({ tone: "ok", text: ok });
      setPreviewKey((k) => k + 1);
    } catch (e) {
      setMessage({ tone: "error", text: e instanceof StoreApiError && e.code === "revision_conflict" ? "Someone else saved this page meanwhile. Your edits are still here; reload to see theirs (copy anything you need first)." : errorText(e) });
    } finally {
      setBusy(null);
    }
  };
  const save = () => run("save", () => pageApi.saveDraft(productId, doc, state.draft?.revision ?? 0), "Draft saved. The public page is unchanged until it is published.");

  return (
    <div className="ppe" data-testid="product-page-editor">
      <header className="ppe__head">
        <BackLink onBack={onBack} />
        <div>
          <p className="eyebrow">Edit product page</p>
          <h2>{state.title}</h2>
          <p className="fine">
            <code>{state.productId}</code> · {state.published ? `Published revision ${state.published.revision} (${date(state.published.publishedAt)})` : "Not published from HCG Store yet: visitors see the catalogue's images."}
            {state.draft ? ` · Draft saved ${date(state.draft.updatedAt)} by ${state.draft.updatedBy}` : ""}
          </p>
        </div>
        <div className="ppe__status" aria-live="polite">
          {dirty ? <span className="badge badge--warn" data-testid="unsaved">Unsaved changes</span> : state.draft ? <span className="badge badge--planned">Draft saved</span> : <span className="badge badge--muted">No draft</span>}
          {canEdit && <button type="button" className="button button--primary button--small" disabled={!dirty || !!busy} onClick={() => void save()}>{busy === "save" ? "Saving…" : "Save draft"}</button>}
        </div>
      </header>
      {!canEdit && <p className="notice" role="note">You can review this page, but not edit it: it belongs to another publisher, or HCG has not granted your account store.publish.</p>}
      {message && <p className={`notice${message.tone === "ok" ? " notice--ok" : ""}`} role={message.tone === "ok" ? "status" : "alert"}>{message.text}</p>}

      <div className="ppe__layout">
        <nav className="ppe__nav" aria-label="Product page sections">
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#ppe-${s.id}`} className={`ppe__navlink${section === s.id ? " is-active" : ""}`} onClick={(e) => { e.preventDefault(); setSection(s.id); document.getElementById(`ppe-${s.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" }); }}>{s.label}</a>
          ))}
        </nav>
        <div className="ppe__main">
          <DetailsSection state={state} doc={doc} set={set} disabled={!canEdit} />
          <section id="ppe-images" className="panel ppe__section" aria-labelledby="ppe-images-title">
            <h3 id="ppe-images-title">Images and screenshots</h3>
            <p className="fine">Accepted: {FORMATS_LABEL}. HCG Store checks every file itself. Uploading never changes the public page: images go into the draft, and visitors see them only after publication.</p>
            <div className="ppe__slots">
              {(["icon", "cover", "hero"] as const).map((k) => (
                <SlotEditor key={k} slotId={k} productId={productId} value={doc[k]} onChange={(v) => set({ [k]: v } as Partial<PageDocument>)} catalogue={k === "hero" ? null : state.catalogue[k]} cover={k === "hero" ? doc.cover : null} assets={assets} addAsset={addAsset} disabled={!canEdit} />
              ))}
            </div>
            <ScreenshotsEditor productId={productId} state={state} value={doc.screenshots} onChange={(v) => set({ screenshots: v })} assets={assets} addAsset={addAsset} disabled={!canEdit} />
          </section>
          <ReleasesSection productId={productId} state={state} doc={doc} set={set} assets={assets} disabled={!canEdit} onReleases={onReleases} />
          <PublicationSection
            state={state} doc={doc} saved={saved!} dirty={dirty} busy={busy} previewKey={previewKey}
            onSave={save}
            onDiscard={() => state.draft && run("discard", () => pageApi.discardDraft(productId, state.draft!.revision), "Draft discarded.")}
            onPublish={() => state.draft && run("publish", () => pageApi.publish(productId, state.draft!.revision), "Published. Every visitor now sees the new page, all at once.")}
            onRestore={(rev) => run("restore", () => pageApi.restore(productId, rev), `Revision ${rev} restored as the published page.`)}
            onRevert={() => setDoc(structuredClone(saved!))}
          />
        </div>
      </div>
    </div>
  );
}

function BackLink({ onBack }: { onBack: () => void }) {
  return <button type="button" className="button button--ghost button--small ppe__back" onClick={onBack}>← Products</button>;
}

// ------------------------------------------------------------------ product details

function DetailsSection({ state, doc, set, disabled }: { state: PageState; doc: PageDocument; set: (p: Partial<PageDocument>) => void; disabled: boolean }) {
  const [detail, setDetail] = useState<ProductDetail | null>(null);
  useEffect(() => { adminApi.product(state.productId).then(setDetail).catch(() => undefined); }, [state.productId]);
  const summary = doc.details.summary ?? state.catalogue.summary ?? "";
  const description = (doc.details.description ?? state.catalogue.description ?? []).join("\n\n");
  return (
    <section id="ppe-details" className="panel ppe__section" aria-labelledby="ppe-details-title">
      <h3 id="ppe-details-title">Product details</h3>
      <dl className="kv kv--compact">
        <div><dt>Product ID</dt><dd><code>{state.productId}</code></dd></div>
        <div><dt>Name</dt><dd>{state.title}</dd></div>
        <div><dt>Central product</dt><dd>{detail?.centralId ? <code>{detail.centralId}</code> : detail ? "Not registered with HCG" : "…"}</dd></div>
        <div><dt>Platforms</dt><dd>{detail ? detail.metadata.platforms.map((x) => PLATFORM_NAMES[x] ?? x).join(", ") || "—" : "…"}</dd></div>
        <div><dt>Editions</dt><dd>{detail ? detail.metadata.editions.map((e) => e.name).join(", ") || "—" : "…"}</dd></div>
      </dl>
      <p className="fine">Identity, editions, platforms and prices come from HCG (HCG ERP and the catalogue) and are not edited here. The product page presents the product: its text below and its images.</p>
      <label className="cc-field cc-field--wide">
        <span>Summary (10–220 characters){doc.details.summary === null ? " · catalogue text" : ""}</span>
        <textarea aria-label="Summary" rows={2} maxLength={220} disabled={disabled} value={summary} onChange={(e) => set({ details: { ...doc.details, summary: e.target.value === (state.catalogue.summary ?? "") ? null : e.target.value } })} />
      </label>
      <label className="cc-field cc-field--wide">
        <span>Description (blank line between paragraphs){doc.details.description === null ? " · catalogue text" : ""}</span>
        <textarea aria-label="Description" rows={5} disabled={disabled} value={description} onChange={(e) => {
          const paras = e.target.value.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
          set({ details: { ...doc.details, description: same(paras, state.catalogue.description) ? null : paras.length ? paras : null } });
        }} />
      </label>
      {(doc.details.summary !== null || doc.details.description !== null) && !disabled && (
        <button type="button" className="button button--ghost button--small" onClick={() => set({ details: { summary: null, description: null } })}>Restore the catalogue text</button>
      )}
      {doc.details.summary !== null && (doc.details.summary.length < 10) && <p className="notice" role="alert">The summary needs at least 10 characters.</p>}
    </section>
  );
}

// ------------------------------------------------------------------ uploads

type Upload = { key: string; name: string; progress: number; error: string | null; controller: AbortController };

function preCheck(role: MediaRole, file: File): string | null {
  const spec = ROLE_SPECS[role];
  if (file.type && !(file.type in IMAGE_TYPES)) return `${file.name}: ${file.type} is not accepted. Use ${FORMATS_LABEL}.`;
  if (file.size > spec.maxBytes) return `${file.name}: ${formatBytes(file.size)} is over the ${formatBytes(spec.maxBytes)} limit for ${spec.label.toLowerCase()}s.`;
  return null;
}

function useUploads(productId: string, addAsset: (a: PageAsset) => void) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const start = useCallback(async (role: MediaRole, file: File): Promise<PageAsset | null> => {
    const key = `${file.name}-${file.size}-${Math.random()}`;
    const controller = new AbortController();
    const early = preCheck(role, file);
    setUploads((u) => [...u, { key, name: file.name, progress: 0, error: early, controller }]);
    if (early) return null;
    try {
      const { asset } = await uploadImage(productId, role, file, (p) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, progress: p } : x))), controller.signal);
      addAsset(asset);
      setUploads((u) => u.filter((x) => x.key !== key));
      return asset;
    } catch (e) {
      setUploads((u) => u.map((x) => (x.key === key ? { ...x, error: errorText(e) } : x)));
      return null;
    }
  }, [productId, addAsset]);
  const dismiss = (key: string) => setUploads((u) => u.filter((x) => x.key !== key));
  return { uploads, start, dismiss };
}

function UploadList({ uploads, dismiss }: { uploads: Upload[]; dismiss: (k: string) => void }) {
  if (!uploads.length) return null;
  return (
    <ul className="ppe__uploads" aria-live="polite">
      {uploads.map((u) => (
        <li key={u.key} className={u.error ? "is-error" : ""}>
          <span>{u.name}</span>
          {u.error ? (
            <><span role="alert">{u.error} Nothing else changed.</span><button type="button" className="button button--ghost button--small" onClick={() => dismiss(u.key)}>Dismiss</button></>
          ) : (
            <><progress max={1} value={u.progress} aria-label={`Uploading ${u.name}`} /> <span>{Math.round(u.progress * 100)}%</span><button type="button" className="button button--ghost button--small" onClick={() => u.controller.abort()}>Cancel</button></>
          )}
        </li>
      ))}
    </ul>
  );
}

function Requirements({ role }: { role: MediaRole }) {
  const s = ROLE_SPECS[role];
  return <p className="ppe__req">{FORMATS_LABEL} · up to {formatBytes(s.maxBytes)} · at least {s.minWidth} × {s.minHeight} px · recommended {s.recommended} · {s.aspectLabel}</p>;
}

// ------------------------------------------------------------------ icon, cover, hero

function SlotEditor({ slotId, productId, value, onChange, catalogue, cover, assets, addAsset, disabled }: {
  slotId: SlotId; productId: string; value: Slot; onChange: (s: Slot) => void; catalogue: CatalogueImage | null; cover: Slot | null;
  assets: Record<string, PageAsset>; addAsset: (a: PageAsset) => void; disabled: boolean;
}) {
  const spec = ROLE_SPECS[slotId];
  const { uploads, start, dismiss } = useUploads(productId, addAsset);
  const input = useRef<HTMLInputElement>(null);
  const [cropping, setCropping] = useState(false);
  const asset = value.mode === "custom" ? assets[value.image.assetId] : undefined;
  const pick = async (file: File | undefined) => {
    if (!file) return;
    const a = await start(slotId, file);
    if (!a) return;
    const exact = Math.abs(a.width / a.height - spec.aspect!) / spec.aspect! <= 0.02;
    const alt = value.mode === "custom" ? value.image.alt : "";
    onChange({ mode: "custom", image: { assetId: a.id, alt, crop: exact ? null : baseCrop(a.width, a.height, spec.aspect!) } });
    if (!exact) setCropping(true);
  };
  const label = value.mode === "custom" ? "Uploaded image" : value.mode === "none" ? (slotId === "hero" ? "No banner" : slotId === "icon" ? "No icon: the generated mark is shown" : "No cover: a screenshot or the mark is shown") : slotId === "hero" ? "Default: the cover is the banner" : catalogue ? "Default: the catalogue's image" : "Default: none in the catalogue";
  return (
    <div className={`ppe-slot ppe-slot--${slotId}`} data-testid={`slot-${slotId}`}>
      <div className="ppe-slot__head">
        <h4>{spec.label}</h4>
        <span className="fine">{spec.use}</span>
      </div>
      <Requirements role={slotId} />
      <div className="ppe-slot__preview" style={{ aspectRatio: String(spec.aspect) }}>
        {value.mode === "custom" && asset ? (
          <CropView src={assetUrl(asset.src)} width={asset.width} height={asset.height} crop={value.image.crop} alt={value.image.alt || spec.label} />
        ) : value.mode === "default" && slotId !== "hero" && catalogue ? (
          <img src={assetUrl(catalogue.src)} alt={catalogue.alt || spec.label} />
        ) : value.mode === "default" && slotId === "hero" && cover?.mode === "custom" && assets[cover.image.assetId] ? (
          <CropView src={assetUrl(assets[cover.image.assetId]!.src)} width={assets[cover.image.assetId]!.width} height={assets[cover.image.assetId]!.height} crop={cover.image.crop} alt="Cover used as the banner" />
        ) : (
          <span className="ppe-slot__empty">{label}</span>
        )}
      </div>
      <p className="fine" data-testid={`slot-${slotId}-state`}>{label}{asset ? ` · ${asset.width} × ${asset.height} px · ${formatBytes(asset.sizeBytes)}` : ""}</p>
      {!disabled && (
        <div className="cc-actions">
          <input ref={input} type="file" accept={Object.keys(IMAGE_TYPES).join(",")} hidden aria-label={`Upload ${spec.label}`} data-testid={`upload-${slotId}`} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
          <button type="button" className="button button--ghost button--small" onClick={() => input.current?.click()}>{value.mode === "custom" ? "Replace" : "Upload"}</button>
          {value.mode === "custom" && asset && <button type="button" className="button button--ghost button--small" aria-expanded={cropping} onClick={() => setCropping((c) => !c)}>{cropping ? "Done cropping" : "Crop / reposition"}</button>}
          {value.mode !== "none" && <button type="button" className="button button--ghost button--small" onClick={() => onChange({ mode: "none" })}>Remove</button>}
          {value.mode !== "default" && <button type="button" className="button button--ghost button--small" onClick={() => onChange({ mode: "default" })}>Restore default</button>}
        </div>
      )}
      <UploadList uploads={uploads} dismiss={dismiss} />
      {value.mode === "custom" && asset && cropping && !disabled && (
        <CropTool src={assetUrl(asset.src)} width={asset.width} height={asset.height} aspect={spec.aspect!} crop={value.image.crop ?? baseCrop(asset.width, asset.height, spec.aspect!)} onChange={(crop) => onChange({ mode: "custom", image: { ...value.image, crop } })} />
      )}
      {value.mode === "custom" && (
        <label className="cc-field">
          <span>Alt text{slotId === "icon" ? " (optional: the product name is always next to it)" : ""}</span>
          <input aria-label={`${spec.label} alt text`} disabled={disabled} maxLength={300} value={value.image.alt} onChange={(e) => onChange({ mode: "custom", image: { ...value.image, alt: e.target.value } })} />
        </label>
      )}
    </div>
  );
}

/** The image as the storefront shows it: through its crop, never stretched. */
function CropView({ src, width, height, crop, alt }: { src: string; width: number; height: number; crop: Crop | null; alt: string }) {
  if (!crop) return <img src={src} width={width} height={height} alt={alt} className="ppe-crop__whole" />;
  return (
    <span className="art-crop ppe-crop" role="img" aria-label={alt}>
      <img className="art-crop__img" src={src} alt="" width={width} height={height}
        style={{ width: `${100 / crop.w}%`, height: `${100 / crop.h}%`, left: `${(-crop.x / crop.w) * 100}%`, top: `${(-crop.y / crop.h) * 100}%` }} />
    </span>
  );
}

/** Zoom and reposition within the slot's fixed aspect ratio: drag the image, or use the slider and buttons. */
function CropTool({ src, width, height, aspect, crop, onChange }: { src: string; width: number; height: number; aspect: number; crop: Crop; onChange: (c: Crop) => void }) {
  const base = baseCrop(width, height, aspect);
  const zoom = base.w / crop.w;
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; crop: Crop } | null>(null);
  const clamp = (c: Crop): Crop => ({ ...c, x: Math.min(Math.max(0, c.x), 1 - c.w), y: Math.min(Math.max(0, c.y), 1 - c.h) });
  const setZoom = (z: number) => {
    const w = base.w / z, h = base.h / z;
    const cx = crop.x + crop.w / 2, cy = crop.y + crop.h / 2;
    onChange(clamp({ x: cx - w / 2, y: cy - h / 2, w, h }));
  };
  const nudge = (dx: number, dy: number) => onChange(clamp({ ...crop, x: crop.x + dx * crop.w, y: crop.y + dy * crop.h }));
  const down = (e: RPointerEvent) => { drag.current = { x: e.clientX, y: e.clientY, crop }; (e.target as Element).setPointerCapture?.(e.pointerId); };
  const move = (e: RPointerEvent) => {
    const d = drag.current;
    const el = box.current;
    if (!d || !el) return;
    const r = el.getBoundingClientRect();
    onChange(clamp({ ...d.crop, x: d.crop.x - ((e.clientX - d.x) / r.width) * d.crop.w, y: d.crop.y - ((e.clientY - d.y) / r.height) * d.crop.h }));
  };
  return (
    <div className="ppe-croptool" data-testid="crop-tool">
      <div ref={box} className="ppe-croptool__box" style={{ aspectRatio: String(aspect) }} onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
        <CropView src={src} width={width} height={height} crop={crop} alt="Crop preview" />
      </div>
      <div className="ppe-croptool__controls">
        <label className="cc-field"><span>Zoom</span><input type="range" min={1} max={4} step={0.05} value={zoom} aria-label="Zoom" onChange={(e) => setZoom(Number(e.target.value))} /></label>
        <div className="ppe-croptool__nudge" role="group" aria-label="Reposition">
          <button type="button" className="button button--ghost button--small" onClick={() => nudge(-0.1, 0)} aria-label="Move left">←</button>
          <button type="button" className="button button--ghost button--small" onClick={() => nudge(0, -0.1)} aria-label="Move up">↑</button>
          <button type="button" className="button button--ghost button--small" onClick={() => nudge(0, 0.1)} aria-label="Move down">↓</button>
          <button type="button" className="button button--ghost button--small" onClick={() => nudge(0.1, 0)} aria-label="Move right">→</button>
          <button type="button" className="button button--ghost button--small" onClick={() => onChange(base)}>Reset</button>
        </div>
        <p className="fine">Drag the image to reposition. The frame keeps the {aspect === 1 ? "1:1" : `${aspect}:1`} shape; the image is never stretched.</p>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ screenshots

function seedFromCatalogue(state: PageState): Shot[] {
  return state.catalogue.media.map((m) => ({ id: newShotId(), source: { kind: "catalogue" as const, src: m.src }, alt: m.alt, caption: m.caption, platform: (m.platform && (PAGE_PLATFORMS as readonly string[]).includes(m.platform) ? m.platform : "shared") as PagePlatform, kind: m.kind }));
}

function shotImage(s: Shot, state: PageState, assets: Record<string, PageAsset>): { src: string; width: number; height: number } | null {
  if (s.source.kind === "asset") { const a = assets[s.source.assetId]; return a ? { src: a.src, width: a.width, height: a.height } : null; }
  const src = s.source.src;
  const m = state.catalogue.media.find((x) => x.src === src);
  return m ? { src: m.src, width: m.width, height: m.height } : null;
}

function ScreenshotsEditor({ productId, state, value, onChange, assets, addAsset, disabled }: {
  productId: string; state: PageState; value: Shot[] | null; onChange: (v: Shot[] | null) => void; assets: Record<string, PageAsset>; addAsset: (a: PageAsset) => void; disabled: boolean;
}) {
  const { uploads, start, dismiss } = useUploads(productId, addAsset);
  const input = useRef<HTMLInputElement>(null);
  const [platform, setPlatform] = useState<PagePlatform>("shared");
  const [dragId, setDragId] = useState<string | null>(null);
  const [viewer, setViewer] = useState<number | null>(null);
  const [over, setOver] = useState(false);
  const shots = value ?? seedFromCatalogue(state);
  const following = value === null;
  // Uploads finish one by one; each adds to the latest list (never to a stale copy).
  const latest = useRef(shots);
  latest.current = shots;
  const addFiles = async (files: FileList | File[]) => {
    const list = [...files];
    if (latest.current.length + list.length > MAX_SCREENSHOTS) { window.alert(`A gallery holds up to ${MAX_SCREENSHOTS} screenshots.`); return; }
    await Promise.all(list.map(async (f) => {
      const a = await start("screenshot", f);
      if (!a) return;
      const name = f.name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim();
      const shot: Shot = { id: newShotId(), source: { kind: "asset", assetId: a.id }, alt: `${state.title} screenshot${name ? `: ${name}` : ""}`.slice(0, 300), caption: "", platform, kind: "screenshot" };
      latest.current = [...latest.current, shot];
      onChange(latest.current);
    }));
  };
  const update = (id: string, patch: Partial<Shot>) => onChange(shots.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const move = (from: number, to: number) => {
    if (to < 0 || to >= shots.length || from === to) return;
    const next = [...shots];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x!);
    onChange(next);
  };
  const onDrop = (e: DragEvent, toIndex: number) => {
    e.preventDefault();
    if (dragId) { move(shots.findIndex((s) => s.id === dragId), toIndex); setDragId(null); }
  };
  const viewerItems: Media[] = shots.flatMap((s) => {
    const img = shotImage(s, state, assets);
    return img ? [{ kind: s.kind, src: img.src, width: img.width, height: img.height, alt: s.alt, caption: s.caption || s.alt, variants: [], provenance: "", platform: null, appVersion: null }] : [];
  });
  return (
    <div className="ppe-shots" data-testid="screenshots-editor">
      <div className="ppe-slot__head">
        <h4>Screenshot gallery</h4>
        <span className="fine">{ROLE_SPECS.screenshot.use}. Shared screenshots appear on every platform's view. Up to {MAX_SCREENSHOTS}.</span>
      </div>
      <Requirements role="screenshot" />
      {following && <p className="fine" data-testid="gallery-following">The gallery currently shows the catalogue's {state.catalogue.media.length} image(s). Changing anything here makes the gallery managed in HCG Store (the catalogue images are kept as they are).</p>}
      {!disabled && (
        <div className={`ppe-drop${over ? " is-over" : ""}`} onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setOver(false); void addFiles(e.dataTransfer.files); } }}>
          <label className="cc-field"><span>Platform for new screenshots</span>
            <select aria-label="Platform for new screenshots" value={platform} onChange={(e) => setPlatform(e.target.value as PagePlatform)}>{PAGE_PLATFORMS.map((p) => <option key={p} value={p}>{PAGE_PLATFORM_LABELS[p]}</option>)}</select>
          </label>
          <input ref={input} type="file" multiple accept={Object.keys(IMAGE_TYPES).join(",")} hidden aria-label="Upload screenshots" data-testid="upload-screenshots" onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ""; }} />
          <button type="button" className="button button--primary button--small" onClick={() => input.current?.click()}>Upload screenshots</button>
          <span className="fine">or drop image files here</span>
          {!following && state.catalogue.media.length > 0 && <button type="button" className="button button--ghost button--small" onClick={() => onChange(null)}>Restore the catalogue gallery</button>}
        </div>
      )}
      <UploadList uploads={uploads} dismiss={dismiss} />
      {shots.length === 0 ? <p className="muted">No screenshots yet.</p> : (
        <ol className="ppe-shots__list" aria-label="Screenshots in display order">
          {shots.map((s, i) => {
            const img = shotImage(s, state, assets);
            return (
              <li key={s.id} className={`ppe-shot${dragId === s.id ? " is-dragging" : ""}`} data-testid="shot" draggable={!disabled}
                onDragStart={(e) => { setDragId(s.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", s.id); }}
                onDragEnd={() => setDragId(null)} onDragOver={(e) => { if (dragId) e.preventDefault(); }} onDrop={(e) => onDrop(e, i)}>
                <button type="button" className="ppe-shot__thumb" onClick={() => setViewer(viewerItems.findIndex((v) => img && v.src === img.src))} aria-label={`View full size: ${s.alt}`} disabled={!img}>
                  {img ? <img src={assetUrl(img.src)} width={img.width} height={img.height} alt="" style={{ aspectRatio: `${img.width} / ${img.height}` }} /> : <span className="ppe-slot__empty">Image missing</span>}
                </button>
                <div className="ppe-shot__fields">
                  <p className="fine"><b>{i + 1}.</b> {img ? `${img.width} × ${img.height} px` : ""}{s.source.kind === "catalogue" ? " · from the catalogue" : ""}{s.kind === "concept" ? " · illustration" : ""}</p>
                  <div className="cc-grid">
                    <label className="cc-field"><span>Platform</span>
                      <select aria-label={`Platform of screenshot ${i + 1}`} disabled={disabled} value={s.platform} onChange={(e) => update(s.id, { platform: e.target.value as PagePlatform })}>{PAGE_PLATFORMS.map((p) => <option key={p} value={p}>{PAGE_PLATFORM_LABELS[p]}</option>)}</select>
                    </label>
                    <label className="cc-field"><span>Alt text (required)</span><input aria-label={`Alt text of screenshot ${i + 1}`} disabled={disabled} required maxLength={300} value={s.alt} onChange={(e) => update(s.id, { alt: e.target.value })} /></label>
                    <label className="cc-field cc-field--wide"><span>Caption (optional)</span><input aria-label={`Caption of screenshot ${i + 1}`} disabled={disabled} maxLength={300} value={s.caption} onChange={(e) => update(s.id, { caption: e.target.value })} /></label>
                  </div>
                  {!disabled && (
                    <div className="cc-actions">
                      <button type="button" className="button button--ghost button--small" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label={`Move screenshot ${i + 1} up`}>Move up</button>
                      <button type="button" className="button button--ghost button--small" disabled={i === shots.length - 1} onClick={() => move(i, i + 1)} aria-label={`Move screenshot ${i + 1} down`}>Move down</button>
                      <button type="button" className="button button--ghost button--small" onClick={() => onChange(shots.filter((x) => x.id !== s.id))} aria-label={`Remove screenshot ${i + 1}`}>Remove</button>
                      <span className="fine ppe-shot__grip" aria-hidden="true">⠿ drag to reorder</span>
                    </div>
                  )}
                  {!s.alt.trim() && <p className="notice" role="alert">Add alt text: the draft cannot be saved without it.</p>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {viewer !== null && viewer >= 0 && <Lightbox items={viewerItems} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
    </div>
  );
}

// ------------------------------------------------------------------ releases and downloads

function ReleasesSection({ productId, state, doc, set, assets, disabled, onReleases }: {
  productId: string; state: PageState; doc: PageDocument; set: (p: Partial<PageDocument>) => void; assets: Record<string, PageAsset>; disabled: boolean; onReleases: (p: string) => void;
}) {
  const [detail, setDetail] = useState<ProductDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    withTimeout(adminApi.product(productId), PUBLISHING_TIMEOUT_MS, "HCG Store did not answer in time while loading releases.").then((d) => live && setDetail(d)).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [productId, attempt]);
  const used = new Set(doc.screenshots?.flatMap((s) => (s.source.kind === "asset" ? [s.source.assetId] : [])) ?? []);
  const useSubmission = (sub: PageState["submissions"][number]) => {
    if (sub.role === "screenshot") {
      const base = doc.screenshots ?? seedFromCatalogue(state);
      set({ screenshots: [...base, { id: newShotId(), source: { kind: "asset", assetId: sub.assetId }, alt: sub.alt || `${state.title} screenshot`, caption: sub.caption, platform: sub.platform ?? "shared", kind: "screenshot" }] });
    } else {
      const a = assets[sub.assetId];
      const spec = ROLE_SPECS[sub.role];
      const exact = a && Math.abs(a.width / a.height - spec.aspect!) / spec.aspect! <= 0.02;
      set({ [sub.role]: { mode: "custom", image: { assetId: sub.assetId, alt: sub.alt, crop: a && !exact ? baseCrop(a.width, a.height, spec.aspect!) : null } } } as Partial<PageDocument>);
    }
  };
  return (
    <section id="ppe-releases" className="panel ppe__section" aria-labelledby="ppe-releases-title">
      <h3 id="ppe-releases-title">Releases and downloads</h3>
      <p className="fine">Releases are managed separately: changing this page never needs a new release, and publishing a release never changes this page.</p>
      {error ? <RetryNotice message={error} onRetry={() => { setError(null); setAttempt((n) => n + 1); }} /> : !detail ? <p className="muted" role="status">Loading releases…</p> : detail.current.length === 0 ? (
        <p className="muted">No release is current yet.</p>
      ) : (
        <div className="cc-table-wrap"><table className="cc-table">
          <thead><tr><th>Edition</th><th>Platform</th><th>Architecture</th><th>Channel</th><th>Current release</th><th>Availability</th></tr></thead>
          <tbody>{detail.current.map((c) => <tr key={`${c.editionId}-${c.platform}-${c.arch}-${c.channel}`}><td>{c.editionId ?? "—"}</td><td>{PLATFORM_NAMES[c.platform] ?? c.platform}</td><td>{c.arch}</td><td>{c.channel}</td><td>{c.version} build {c.build}</td><td>{c.availability}</td></tr>)}</tbody>
        </table></div>
      )}
      <div className="cc-actions"><button type="button" className="button button--ghost button--small" onClick={() => onReleases(productId)}>Manage versions</button></div>
      <h4>Images submitted with releases</h4>
      <p className="fine">Images an app (HCG Executable Maker's Ship to Store, HCG Store Manager) sent with a release. They are never applied automatically; add the ones you want to this draft.</p>
      {state.submissions.length === 0 ? <p className="muted">None.</p> : (
        <ul className="ppe-subs">
          {state.submissions.map((s) => {
            const a = assets[s.assetId];
            const inUse = s.role === "screenshot" ? used.has(s.assetId) : (doc[s.role as SlotId] as Slot).mode === "custom" && (doc[s.role as SlotId] as Extract<Slot, { mode: "custom" }>).image.assetId === s.assetId;
            return (
              <li key={s.id} className="ppe-sub" data-testid="submission">
                {a && <img src={assetUrl(a.src)} alt="" width={a.width} height={a.height} />}
                <span>{ROLE_SPECS[s.role].label}{s.platform ? ` · ${PAGE_PLATFORM_LABELS[s.platform]}` : ""} · release {s.version ?? s.releaseId} build {s.build ?? "—"}{s.caption ? ` · “${s.caption}”` : ""}</span>
                {!disabled && <button type="button" className="button button--ghost button--small" disabled={inUse} onClick={() => useSubmission(s)}>{inUse ? "In the draft" : s.role === "screenshot" ? "Add to gallery" : `Use as ${ROLE_SPECS[s.role].label.toLowerCase()}`}</button>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ preview and publication

function PublicationSection({ state, doc, saved, dirty, busy, previewKey, onSave, onDiscard, onPublish, onRestore, onRevert }: {
  state: PageState; doc: PageDocument; saved: PageDocument; dirty: boolean; busy: string | null; previewKey: number;
  onSave: () => void; onDiscard: () => void; onPublish: () => void; onRestore: (rev: number) => void; onRevert: () => void;
}) {
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [platform, setPlatform] = useState<string>("");
  const [reviewed, setReviewed] = useState(false);
  const frameWrap = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  useEffect(() => {
    const el = frameWrap.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setScale(Math.min(1, el.clientWidth / (device === "desktop" ? 1280 : 390))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [device]);
  useEffect(() => setReviewed(false), [state.draft?.revision]);
  const unsaved = dirty ? diffDocuments(saved, doc) : [];
  const base = (import.meta.env.BASE_URL ?? "/").replace(/\/$/, "");
  const previewUrl = state.slug ? `${base}/apps/${state.slug}?pagePreview=${encodeURIComponent(state.productId)}${platform ? `&platform=${platform}` : ""}` : null;
  const frame = device === "desktop" ? { w: 1280, h: 860 } : { w: 390, h: 780 };
  const platforms = [...new Set((doc.screenshots ?? []).map((s) => s.platform).filter((p) => p !== "shared"))];
  return (
    <section id="ppe-publication" className="panel ppe__section" aria-labelledby="ppe-publication-title">
      <h3 id="ppe-publication-title">Preview and publication</h3>
      <div className="ppe-preview__bar">
        <div role="group" aria-label="Preview device" className="ppe-toggle">
          <button type="button" aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")}>Desktop</button>
          <button type="button" aria-pressed={device === "mobile"} onClick={() => setDevice("mobile")}>Mobile</button>
        </div>
        {platforms.length > 0 && (
          <label className="cc-field"><span>Platform view</span>
            <select aria-label="Platform view" value={platform} onChange={(e) => setPlatform(e.target.value)}><option value="">First platform</option>{platforms.map((p) => <option key={p} value={p}>{PAGE_PLATFORM_LABELS[p]}</option>)}</select>
          </label>
        )}
        {previewUrl && <a className="button button--ghost button--small" href={previewUrl} target="_blank" rel="noopener">Open preview in a new tab</a>}
      </div>
      {dirty && <p className="notice" role="note">The preview shows the <b>saved</b> draft. Save to see your latest changes.</p>}
      {!state.draft && !state.published && <p className="fine">Nothing saved yet: the preview shows the page as it is today.</p>}
      {previewUrl ? (
        <div ref={frameWrap} className={`ppe-preview ppe-preview--${device}`} style={{ height: frame.h * scale }}>
          <iframe key={`${previewKey}-${device}-${platform}`} title={`Preview of the product page (${device})`} src={previewUrl} width={frame.w} height={frame.h} style={{ transform: `scale(${scale})` }} data-testid="page-preview" />
        </div>
      ) : (
        <p className="notice" role="note">This product has no public page yet (it is a Store draft product, not in HCG's catalogue). Its page can be prepared now; it appears once HCG lists the product.</p>
      )}

      <h4>What publication changes</h4>
      {state.changes.length === 0 && unsaved.length === 0 ? <p className="muted" data-testid="no-changes">No changes from the published page.</p> : (
        <ul className="ppe-changes" data-testid="changes">
          {state.changes.map((c, i) => <li key={`s${i}`}>{c.change}</li>)}
          {unsaved.map((c, i) => <li key={`u${i}`} className="is-unsaved">{c.change} <span className="badge badge--warn">unsaved</span></li>)}
        </ul>
      )}
      <div className="cc-actions">
        {state.permissions.edit && <button type="button" className="button button--primary" disabled={!dirty || !!busy} onClick={onSave}>{busy === "save" ? "Saving…" : "Save draft"}</button>}
        {state.permissions.edit && dirty && <button type="button" className="button button--ghost" onClick={onRevert}>Undo unsaved changes</button>}
        {state.permissions.edit && state.draft && <button type="button" className="button button--ghost" disabled={!!busy} onClick={() => window.confirm("Discard the saved draft? The published page stays as it is.") && onDiscard()}>Discard draft</button>}
      </div>
      {state.permissions.publish ? (
        state.draft && (
          <div className="ppe-publish">
            <label className="cc-check"><input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} disabled={dirty} /> <span>I reviewed the preview and the changes above (draft revision {state.draft.revision}).</span></label>
            <button type="button" className="button button--primary" disabled={!reviewed || dirty || !!busy} onClick={onPublish} data-testid="publish-page">{busy === "publish" ? "Publishing…" : "Publish product page"}</button>
            <p className="fine">Publishes exactly draft revision {state.draft.revision}: every image, the gallery and its order switch together. The previous revision stays in the history and can be restored.</p>
          </div>
        )
      ) : (
        <p className="fine">Publishing needs HCG's publication permission (store.release.publish), in the browser. Save the draft; a person with that permission reviews and publishes it.</p>
      )}

      <h4>Revision history</h4>
      {state.history.length === 0 ? <p className="muted">Not published from HCG Store yet.</p> : (
        <ol className="ppe-history" data-testid="history">
          {state.history.map((h, i) => (
            <li key={h.revision}>
              <b>Revision {h.revision}</b> · {date(h.publishedAt)} · by {h.publishedBy}{h.restoredFrom ? ` · restored from revision ${h.restoredFrom}` : ""}{i === 0 ? " · published now" : ""}
              {i > 0 && state.permissions.publish && <button type="button" className="button button--ghost button--small" disabled={!!busy} onClick={() => window.confirm(`Publish revision ${h.revision} again? It replaces the current page for every visitor.`) && onRestore(h.revision)}>Restore</button>}
            </li>
          ))}
        </ol>
      )}
      {state.listed && state.slug && <p className="fine">Public page: <Link to={`/apps/${state.slug}`}>/apps/{state.slug}</Link></p>}
    </section>
  );
}
