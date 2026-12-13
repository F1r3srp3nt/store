/**
 * Product page API (images and presentation), as the Control Center uses it. The same contract serves HCG Executable
 * Maker and HCG Store Manager (docs/PRODUCT-PAGES.md). The server authorises every request with HCG's central
 * permissions; nothing here grants anything.
 */
import { StoreApiError, StoreServerUnavailable } from "../account/api";
import { csrfHeader } from "./admin-api";
import type { MediaRole, PageChange, PageDocument, PagePlatform, ROLE_SPECS } from "../domain/product-page";

const base = () => (import.meta.env.BASE_URL ?? "/").replace(/\/$/, "");
const enc = encodeURIComponent;

export interface PageVariant { id: string; src: string; width: number; height: number; sizeBytes: number; contentType: string }
export interface PageAsset { id: string; src: string; width: number; height: number; contentType: string; sizeBytes: number; sha256: string; fileName: string; role: string; source: string; createdAt: number; public: boolean; variants?: PageVariant[] }
export interface CatalogueImage { src: string; width: number; height: number; alt: string; variants?: { src: string; width: number }[]; crop?: unknown }
export interface PageState {
  productId: string; title: string; source: "catalogue" | "draft"; slug: string | null; listed: boolean;
  permissions: { edit: boolean; publish: boolean };
  catalogue: { summary: string | null; description: string[] | null; icon: CatalogueImage | null; cover: CatalogueImage | null; media: { src: string; width: number; height: number; alt: string; caption: string; platform: string | null; kind: "screenshot" | "concept" }[] };
  published: { revision: number; publishedAt: number; publishedBy: string; restoredFrom: number | null; document: PageDocument } | null;
  draft: { revision: number; baseRevision: number | null; updatedAt: number; updatedBy: string; document: PageDocument } | null;
  changes: PageChange[];
  assets: Record<string, PageAsset>;
  submissions: { id: string; releaseId: string; version: string | null; build: string | null; releaseStatus: string | null; assetId: string; role: MediaRole; platform: PagePlatform | null; caption: string; alt: string; createdAt: number }[];
  history: { revision: number; publishedAt: number; publishedBy: string; restoredFrom: number | null }[];
  limits: typeof ROLE_SPECS;
  platforms: PagePlatform[];
}

async function call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const h: Record<string, string> = { accept: "application/json", ...headers };
  if (method !== "GET") Object.assign(h, await csrfHeader(), { "content-type": "application/json" });
  let res: Response;
  try {
    res = await fetch(base() + path, { method, credentials: "same-origin", headers: h, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
  } catch {
    throw new StoreServerUnavailable("HCG Store could not be reached. Nothing was changed.");
  }
  if (!(res.headers.get("content-type") ?? "").includes("application/json")) throw new StoreServerUnavailable("This site has no HCG Store server.");
  const json = (await res.json()) as T & { error?: { code: string; message: string } };
  if (!res.ok) throw new StoreApiError(res.status, json.error?.code ?? "error", json.error?.message ?? "Request failed.");
  return json;
}

export const pageApi = {
  state: (productId: string) => call<PageState>("GET", `/api/v1/publishing/products/${enc(productId)}/page`),
  saveDraft: (productId: string, document: PageDocument, draftRevision: number) =>
    call<PageState>("PUT", `/api/v1/publishing/products/${enc(productId)}/page/draft`, { document }, { "if-match": `"${draftRevision}"` }),
  discardDraft: (productId: string, draftRevision: number) => call<PageState>("DELETE", `/api/v1/publishing/products/${enc(productId)}/page/draft`, {}, { "if-match": `"${draftRevision}"` }),
  publish: (productId: string, draftRevision: number) => call<PageState>("POST", `/api/v1/publishing/products/${enc(productId)}/page/publish`, { draftRevision }),
  restore: (productId: string, revision: number) => call<PageState>("POST", `/api/v1/publishing/products/${enc(productId)}/page/restore`, { revision }),
};

/**
 * Uploads one image with progress (XMLHttpRequest: fetch has no upload progress). The draft is not touched: the
 * editor adds the image to its local draft only when the upload succeeded, so a failed upload loses nothing.
 */
export function uploadImage(productId: string, role: MediaRole, file: File, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<{ asset: PageAsset; reused: boolean }> {
  return uploadTo(productId, `role=${role}`, file, file.name, onProgress, signal);
}

/** Uploads a responsive size made from an original cover or hero image (STORE-MEDIA-002); the server checks it. */
export function uploadVariant(productId: string, parentId: string, blob: Blob, name: string, signal?: AbortSignal): Promise<{ asset: PageAsset; reused: boolean }> {
  return uploadTo(productId, `role=variant&parent=${enc(parentId)}`, blob, name, () => {}, signal);
}

function uploadTo(productId: string, query: string, file: Blob, name: string, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<{ asset: PageAsset; reused: boolean }> {
  return csrfHeader().then((csrf) => new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${base()}/api/v1/publishing/products/${enc(productId)}/media?${query}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader("accept", "application/json");
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    xhr.setRequestHeader("x-hcg-file-name", encodeURIComponent(name));
    for (const [k, v] of Object.entries(csrf)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onerror = () => reject(new StoreServerUnavailable(`${name}: the upload was interrupted. Check the connection and try again; nothing else changed.`));
    xhr.onabort = () => reject(new StoreApiError(0, "aborted", `${name}: upload cancelled.`));
    xhr.onload = () => {
      let body: { asset?: PageAsset; reused?: boolean; error?: { code: string; message: string } } = {};
      try { body = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300 && body.asset) resolve({ asset: body.asset, reused: !!body.reused });
      else reject(new StoreApiError(xhr.status, body.error?.code ?? "upload_failed", body.error?.message ?? `${name}: the upload failed (HTTP ${xhr.status}).`));
    };
    signal?.addEventListener("abort", () => xhr.abort());
    xhr.send(file);
  }));
}
