import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as RPointerEvent } from "react";
import { Link } from "react-router-dom";
import { StoreApiError } from "../account/api";
import { Lightbox } from "../components/Lightbox";
import { ArtFrame } from "../components/ProductArt";
import {
  baseCrop, CustomRatio, describePresentation, FIT_LABELS, FITS, framing, LEGACY_PRESENTATION, RATIO_LABELS, RATIO_PRESETS, ratioLabel, ratioValue, sameAspect,
  type Presentation, type Ratio, type RatioPreset,
} from "../domain/media-presentation";
import {
  diffDocuments, EMPTY_DOCUMENT, FORMATS_LABEL, IMAGE_TYPES, MAX_SCREENSHOTS, minSizeLabel, newShotId, PAGE_PLATFORM_LABELS, PAGE_PLATFORMS, ROLE_SPECS,
  type Crop, type MediaRole, type PageDocument, type PagePlatform, type Shot, type Slot, type SlotId,
} from "../domain/product-page";
import type { ArtworkImage, Media } from "../domain/schema";
import { assetUrl, formatBytes } from "../lib/format";
import { adminApi, type ProductDetail } from "./admin-api";
import { PUBLISHING_TIMEOUT_MS, withTimeout } from "./bounded";
import { PLATFORM_NAMES } from "./formats";
import { canMakeVariants, createVariants, variantWidths } from "./media-variants";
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
  return <p className="ppe__req">{FORMATS_LABEL} · up to {formatBytes(s.maxBytes)} · {minSizeLabel(s)} · recommended {s.recommended} · {s.aspectLabel}</p>;
}

// ------------------------------------------------------------------ icon, cover, hero

const ratioKey = (r: Ratio) => (typeof r === "string" ? r : "custom");
/** What a legacy (null) presentation means, shown as the equivalent choice. */
const effective = (p: Presentation | null): Presentation => p ?? LEGACY_PRESENTATION;

/**
 * The choice for a newly uploaded (or replacing) image. The icon is cropped square as before. For a cover or hero:
 * the current display choice is kept (Cover gets a fresh centred crop of its frame); with no choice yet, an image of
 * the slot's 3:1 shape keeps the default, and any other shape is shown whole (Adaptive), so nothing is cut off.
 */
export function choiceForUpload(slotId: SlotId, a: { id: string; width: number; height: number }, prev: Slot): Extract<Slot, { mode: "custom" }>["image"] {
  const alt = prev.mode === "custom" ? prev.image.alt : "";
  const spec = ROLE_SPECS[slotId];
  if (slotId === "icon") return { assetId: a.id, alt, crop: sameAspect(a.width / a.height, 1) ? null : baseCrop(a.width, a.height, 1), presentation: null };
  const p = prev.mode === "custom" ? prev.image.presentation : null;
  if (!p) {
    if (sameAspect(a.width / a.height, spec.aspect!)) return { assetId: a.id, alt, crop: null, presentation: null };
    return { assetId: a.id, alt, crop: null, presentation: { ratio: "original", fit: "adaptive" } };
  }
  if (p.fit !== "cover") return { assetId: a.id, alt, crop: null, presentation: p };
  const frame = ratioValue(p.ratio, a.width, a.height);
  return { assetId: a.id, alt, crop: sameAspect(a.width / a.height, frame) ? null : baseCrop(a.width, a.height, frame), presentation: p };
}

/** The draft's image as the storefront's artwork, for previews that use the storefront's own frame component. */
function previewArt(asset: PageAsset, image: Extract<Slot, { mode: "custom" }>["image"]): ArtworkImage {
  return {
    src: asset.src, width: asset.width, height: asset.height, alt: image.alt, provenance: "Control Center preview (draft)", kind: "official",
    variants: (asset.variants ?? []).map((v) => ({ src: v.src, width: v.width })), avif: false, crop: image.crop, presentation: image.presentation,
  };
}

function SlotEditor({ slotId, productId, value, onChange, catalogue, cover, assets, addAsset, disabled }: {
  slotId: SlotId; productId: string; value: Slot; onChange: (s: Slot) => void; catalogue: CatalogueImage | null; cover: Slot | null;
  assets: Record<string, PageAsset>; addAsset: (a: PageAsset) => void; disabled: boolean;
}) {
  const spec = ROLE_SPECS[slotId];
  const { uploads, start, dismiss } = useUploads(productId, addAsset);
  const input = useRef<HTMLInputElement>(null);
  const [cropping, setCropping] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const asset = value.mode === "custom" ? assets[value.image.assetId] : undefined;
  const framed = slotId !== "icon";
  const sizes = useVariants(productId, addAsset);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    const a = await start(slotId, file);
    if (!a) return;
    const image = choiceForUpload(slotId, a, value);
    onChange({ mode: "custom", image });
    const chosenForYou = framed && image.presentation?.fit === "adaptive" && !(value.mode === "custom" && value.image.presentation);
    setNote(chosenForYou ? "This image is not 3:1, so it is shown whole (Adaptive). Choose Cover and 3:1 to crop it to the default banner shape instead." : null);
    if (image.crop) setCropping(true);
    if (framed) void sizes.make(a, file);
  };
  // The frame the crop tool keeps: the slot's square or 3:1, or the chosen Cover frame.
  const coverAspect = value.mode === "custom" && asset ? (slotId === "icon" ? 1 : ratioValue(effective(value.image.presentation).ratio, asset.width, asset.height)) : spec.aspect ?? 1;
  const canCrop = value.mode === "custom" && !!asset && (slotId === "icon" || effective(value.image.presentation).fit === "cover");
  const label = value.mode === "custom" ? "Uploaded image" : value.mode === "none" ? (slotId === "hero" ? "No banner" : slotId === "icon" ? "No icon: the generated mark is shown" : "No cover: a screenshot or the mark is shown") : slotId === "hero" ? "Default: the cover is the banner" : catalogue ? "Default: the catalogue's image" : "Default: none in the catalogue";
  const coverAsset = cover?.mode === "custom" ? assets[cover.image.assetId] : undefined;
  return (
    <div className={`ppe-slot ppe-slot--${slotId}`} data-testid={`slot-${slotId}`}>
      <div className="ppe-slot__head">
        <h4>{spec.label}</h4>
        <span className="fine">{spec.use}</span>
      </div>
      <Requirements role={slotId} />
      {framed && value.mode === "custom" && asset ? (
        <div className="ppe-slot__preview ppe-slot__preview--framed" data-testid={`slot-${slotId}-frame`}>
          <ArtFrame art={previewArt(asset, value.image)} surface={slotId === "cover" ? "card" : "banner"} sizes="420px" force="desktop" decorative />
        </div>
      ) : (
        <div className="ppe-slot__preview" style={{ aspectRatio: String(slotId === "icon" ? 1 : framed && value.mode === "default" && slotId === "hero" && cover?.mode === "custom" && coverAsset ? framing({ ...coverAsset, crop: cover.image.crop, presentation: cover.image.presentation }).frame : spec.aspect) }}>
          {value.mode === "custom" && asset ? (
            <CropView src={assetUrl(asset.src)} width={asset.width} height={asset.height} crop={value.image.crop} alt={value.image.alt || spec.label} />
          ) : value.mode === "default" && slotId !== "hero" && catalogue ? (
            <img src={assetUrl(catalogue.src)} alt={catalogue.alt || spec.label} />
          ) : value.mode === "default" && slotId === "hero" && cover?.mode === "custom" && coverAsset ? (
            <ArtFrame art={previewArt(coverAsset, cover.image)} surface="banner" sizes="420px" force="desktop" />
          ) : (
            <span className="ppe-slot__empty">{label}</span>
          )}
        </div>
      )}
      <p className="fine" data-testid={`slot-${slotId}-state`}>{label}{asset ? ` · ${asset.width} × ${asset.height} px · ${formatBytes(asset.sizeBytes)}` : ""}{framed && value.mode === "custom" ? ` · ${describePresentation(value.image.presentation)}` : ""}</p>
      {!disabled && (
        <div className="cc-actions">
          <input ref={input} type="file" accept={Object.keys(IMAGE_TYPES).join(",")} hidden aria-label={`Upload ${spec.label}`} data-testid={`upload-${slotId}`} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
          <button type="button" className="button button--ghost button--small" onClick={() => input.current?.click()}>{value.mode === "custom" ? "Replace" : "Upload"}</button>
          {canCrop && <button type="button" className="button button--ghost button--small" aria-expanded={cropping} onClick={() => setCropping((c) => !c)}>{cropping ? "Done cropping" : "Crop / reposition"}</button>}
          {value.mode !== "none" && <button type="button" className="button button--ghost button--small" onClick={() => onChange({ mode: "none" })}>Remove</button>}
          {value.mode !== "default" && <button type="button" className="button button--ghost button--small" onClick={() => onChange({ mode: "default" })}>Restore default</button>}
        </div>
      )}
      {note && <p className="fine" role="status" data-testid={`slot-${slotId}-note`}>{note}</p>}
      <UploadList uploads={uploads} dismiss={dismiss} />
      {framed && value.mode === "custom" && asset && (
        <PresentationControls slotId={slotId} asset={asset} image={value.image} disabled={disabled}
          onChange={(image) => { onChange({ mode: "custom", image }); if (!image.crop && (!image.presentation || image.presentation.fit !== "cover")) setCropping(false); }} />
      )}
      {canCrop && asset && value.mode === "custom" && cropping && !disabled && (
        <CropTool src={assetUrl(asset.src)} width={asset.width} height={asset.height} aspect={coverAspect}
          aspectLabel={slotId === "icon" ? "1:1" : ratioLabel(effective(value.image.presentation).ratio)}
          crop={value.image.crop ?? baseCrop(asset.width, asset.height, coverAspect)}
          onChange={(crop) => onChange({ mode: "custom", image: { ...value.image, crop } })} />
      )}
      {framed && value.mode === "custom" && asset && <FramePreviews slotId={slotId} art={previewArt(asset, value.image)} />}
      {framed && value.mode === "custom" && asset && <ResponsiveSizes asset={asset} disabled={disabled} state={sizes} />}
      {value.mode === "custom" && (
        <label className="cc-field">
          <span>Alt text{slotId === "icon" ? " (optional: the product name is always next to it)" : ""}</span>
          <input aria-label={`${spec.label} alt text`} disabled={disabled} maxLength={300} value={value.image.alt} onChange={(e) => onChange({ mode: "custom", image: { ...value.image, alt: e.target.value } })} />
        </label>
      )}
    </div>
  );
}

/**
 * Display mode and frame ratio of a cover or hero image (STORE-MEDIA-002). Switching never needs a new upload: the
 * original is kept, and only Cover uses a crop (a fresh centred one for each new frame; the previous one comes back if
 * you switch back to the same frame).
 */
function PresentationControls({ slotId, asset, image, onChange, disabled }: {
  slotId: SlotId; asset: PageAsset; image: Extract<Slot, { mode: "custom" }>["image"]; onChange: (i: Extract<Slot, { mode: "custom" }>["image"]) => void; disabled: boolean;
}) {
  const p = effective(image.presentation);
  const remembered = useRef<Record<string, Crop | null>>({});
  const [custom, setCustom] = useState<{ w: string; h: string }>(() => (typeof p.ratio === "object" ? { w: String(p.ratio.w), h: String(p.ratio.h) } : { w: "21", h: "9" }));
  const id = `ppe-${slotId}-pres`;
  const apply = (next: Presentation) => {
    if (p.fit === "cover") remembered.current[JSON.stringify(p.ratio)] = image.crop;
    if (next.fit !== "cover") return onChange({ ...image, crop: null, presentation: next });
    const frame = ratioValue(next.ratio, asset.width, asset.height);
    const back = remembered.current[JSON.stringify(next.ratio)];
    const crop = back !== undefined ? back : sameAspect(asset.width / asset.height, frame) ? null : baseCrop(asset.width, asset.height, frame);
    onChange({ ...image, crop, presentation: next });
  };
  const customCheck = (w: string, h: string): CustomRatio | string => {
    const r = CustomRatio.safeParse({ w: Number(w), h: Number(h) });
    return r.success ? r.data : (r.error.issues[0]?.message ?? "Enter whole numbers.");
  };
  const customState = customCheck(custom.w, custom.h);
  return (
    <fieldset className="ppe-pres" disabled={disabled} data-testid={`presentation-${slotId}`}>
      <legend>Display</legend>
      <div className="ppe-pres__fits" role="radiogroup" aria-label={`${ROLE_SPECS[slotId].label} display mode`}>
        {FITS.map((f) => (
          <label key={f} className={`ppe-pres__fit${p.fit === f ? " is-on" : ""}`}>
            <input type="radio" name={`${id}-fit`} value={f} checked={p.fit === f}
              onChange={() => apply(f === "adaptive" ? { ratio: "original", fit: "adaptive" } : { ratio: p.fit === "adaptive" ? (f === "cover" ? "3:1" : "original") : p.ratio, fit: f })} />
            <span><b>{FIT_LABELS[f].label}</b><small>{FIT_LABELS[f].help}</small></span>
          </label>
        ))}
      </div>
      <label className="cc-field">
        <span>Frame aspect ratio</span>
        <select aria-label={`${ROLE_SPECS[slotId].label} frame aspect ratio`} value={ratioKey(p.ratio)} disabled={disabled || p.fit === "adaptive"}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "custom") { const c = customCheck(custom.w, custom.h); if (typeof c !== "string") apply({ ratio: c, fit: p.fit }); else apply({ ratio: { w: 21, h: 9 }, fit: p.fit }); return; }
            apply({ ratio: v as RatioPreset, fit: p.fit });
          }}>
          {RATIO_PRESETS.map((r) => <option key={r} value={r}>{RATIO_LABELS[r]}{r === "original" ? ` (${(asset.width / asset.height).toFixed(2)}:1)` : ""}{r === "3:1" ? " · default" : ""}</option>)}
          <option value="custom">Custom…</option>
        </select>
      </label>
      {p.fit === "adaptive" && <p className="fine">Adaptive always follows the image's own shape ({asset.width} × {asset.height}); store cards and the page banner fit it within their limits without cropping.</p>}
      {typeof p.ratio === "object" && p.fit !== "adaptive" && (
        <div className="ppe-pres__custom">
          <label className="cc-field"><span>Width</span><input inputMode="numeric" aria-label="Custom ratio width" value={custom.w} onChange={(e) => setCustom((c) => ({ ...c, w: e.target.value }))} /></label>
          <span aria-hidden="true">:</span>
          <label className="cc-field"><span>Height</span><input inputMode="numeric" aria-label="Custom ratio height" value={custom.h} onChange={(e) => setCustom((c) => ({ ...c, h: e.target.value }))} /></label>
          <button type="button" className="button button--ghost button--small" disabled={typeof customState === "string"} onClick={() => typeof customState !== "string" && apply({ ratio: customState, fit: p.fit })}>Apply</button>
          {typeof customState === "string" && <p className="fine" role="alert">{customState}</p>}
        </div>
      )}
      {p.fit === "cover" && <p className="fine">Cover crops to the frame: use “Crop / reposition” to choose what is shown. The original upload is kept unchanged.</p>}
      {!image.presentation && <p className="fine">This image uses the default 3:1 frame, as before. Choose another display to change it.</p>}
    </fieldset>
  );
}

/** The image in the storefront's own frames, as a desktop and a phone show them (a store card and the page banner). */
function FramePreviews({ slotId, art }: { slotId: SlotId; art: ArtworkImage }) {
  const items: { label: string; surface: "card" | "banner"; force: "desktop" | "mobile"; width: number }[] = slotId === "cover"
    ? [
        { label: "Store card · desktop", surface: "card", force: "desktop", width: 300 },
        { label: "Store card · phone", surface: "card", force: "mobile", width: 240 },
        { label: "Page banner (if no hero) · desktop", surface: "banner", force: "desktop", width: 420 },
        { label: "Page banner (if no hero) · phone", surface: "banner", force: "mobile", width: 240 },
      ]
    : [
        { label: "Page banner · desktop", surface: "banner", force: "desktop", width: 420 },
        { label: "Page banner · phone", surface: "banner", force: "mobile", width: 240 },
      ];
  return (
    <div className="ppe-frames" data-testid={`frames-${slotId}`}>
      {items.map((x) => (
        <figure key={x.label} className="ppe-frames__item" style={{ width: x.width }} data-surface={x.surface} data-device={x.force}>
          <div className="ppe-frames__box"><ArtFrame art={art} surface={x.surface} sizes={`${x.width}px`} force={x.force} decorative /></div>
          <figcaption className="fine">{x.label}</figcaption>
        </figure>
      ))}
    </div>
  );
}

type SizesState = ReturnType<typeof useVariants>;
function useVariants(productId: string, addAsset: (a: PageAsset) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const make = useCallback(async (asset: PageAsset, original?: Blob) => {
    if (!canMakeVariants() || !variantWidths(asset.width).length) return;
    setBusy(asset.id);
    setMessage(null);
    try {
      const blob = original ?? (await (await fetch(assetUrl(asset.src), { credentials: "same-origin" })).blob());
      const r = await createVariants(productId, asset, blob);
      const variants = [...(asset.variants ?? []), ...r.made].sort((a, b) => a.width - b.width);
      addAsset({ ...asset, variants });
      setMessage(r.skipped.length ? `Skipped: ${r.skipped.map((x) => `${x.width} px (${x.reason})`).join("; ")}.` : null);
    } catch (e) {
      setMessage(`Responsive sizes could not be made: ${errorText(e)} The original is served at every width.`);
    } finally {
      setBusy(null);
    }
  }, [productId, addAsset]);
  return { busy, message, make };
}

function ResponsiveSizes({ asset, disabled, state }: { asset: PageAsset; disabled: boolean; state: SizesState }) {
  const have = asset.variants ?? [];
  const missing = variantWidths(asset.width).filter((w) => !have.some((v) => v.width === w));
  return (
    <div className="ppe-sizes" data-testid="responsive-sizes">
      <p className="fine">
        Original kept unchanged: {asset.width} × {asset.height} px, {formatBytes(asset.sizeBytes)} (served at the largest widths).
        {have.length ? ` Responsive sizes: ${have.map((v) => `${v.width} px (${formatBytes(v.sizeBytes)})`).join(", ")}.` : " No responsive sizes yet: every screen loads the original."}
      </p>
      {state.busy === asset.id && <p className="fine" role="status">Making responsive sizes…</p>}
      {state.message && <p className="fine" role="status">{state.message}</p>}
      {!disabled && missing.length > 0 && canMakeVariants() && state.busy !== asset.id && (
        <button type="button" className="button button--ghost button--small" onClick={() => void state.make(asset)}>Create responsive sizes ({missing.join(", ")} px)</button>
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

/** Zoom and reposition within the frame's aspect ratio: drag the image, or use the slider and buttons. */
function CropTool({ src, width, height, aspect, aspectLabel, crop, onChange }: { src: string; width: number; height: number; aspect: number; aspectLabel: string; crop: Crop; onChange: (c: Crop) => void }) {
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
        <p className="fine">Drag the image to reposition. The frame keeps the {aspectLabel} shape; the image is never stretched.</p>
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
      const slot = sub.role as SlotId;
      const image = a ? choiceForUpload(slot, a, doc[slot]) : { assetId: sub.assetId, alt: sub.alt, crop: null, presentation: null };
      set({ [slot]: { mode: "custom", image: { ...image, alt: sub.alt || image.alt } } } as Partial<PageDocument>);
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
  const [view, setView] = useState<"page" | "home" | "browse">("page");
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
  // The draft applies to this product wherever the preview window shows it: its page, or its card among the others.
  const viewPath = view === "home" ? "/" : view === "browse" ? "/apps" : `/apps/${state.slug}`;
  const previewUrl = state.slug ? `${base}${viewPath}?pagePreview=${encodeURIComponent(state.productId)}${platform && view === "page" ? `&platform=${platform}` : ""}` : null;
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
        <label className="cc-field"><span>Show</span>
          <select aria-label="Preview view" value={view} onChange={(e) => setView(e.target.value as typeof view)}>
            <option value="page">Product page</option>
            <option value="home">Store home (cards)</option>
            <option value="browse">All products (card grid)</option>
          </select>
        </label>
        {platforms.length > 0 && view === "page" && (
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
          <iframe key={`${previewKey}-${device}-${platform}-${view}`} title={`Preview of the ${view === "page" ? "product page" : view === "home" ? "store home" : "product grid"} (${device})`} src={previewUrl} width={frame.w} height={frame.h} style={{ transform: `scale(${scale})` }} data-testid="page-preview" />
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
