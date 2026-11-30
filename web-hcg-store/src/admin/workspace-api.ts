/**
 * HCG Store administration workspace API (read-only summaries: overview, activity, media library, system status).
 * The server answers only accounts with HCG's central administration grant; nothing here grants anything.
 */
import { call } from "./admin-api";

const enc = encodeURIComponent;

export interface OverviewRelease {
  id: string; productId: string; productTitle: string; version: string; build: string; channel: string; status: string; availability: string;
  submittedAt: number | null; approvedAt: number | null; publishedAt: number | null; updatedAt: number; createdBy: string | null;
}
export interface Overview {
  counts: { awaitingApproval: number; awaitingPublication: number; drafts: number; pageDrafts: number; failures: number };
  awaitingApproval: OverviewRelease[];
  awaitingPublication: OverviewRelease[];
  drafts: OverviewRelease[];
  recent: OverviewRelease[];
  pageDrafts: { productId: string; productTitle: string; draftRevision: number; updatedAt: number; updatedBy: string | null }[];
  failures: { kind: string; message: string; link: string | null }[];
}
export interface AuditEntry {
  seq: number; at: number; actor: string | null; action: string; releaseId: string | null; artifactId: string | null;
  productId: string | null; productTitle: string | null; version: string | null; reason: string | null; via: string | null;
}
export interface MediaAsset {
  id: string; productId: string; productTitle: string; role: string; src: string; width: number; height: number; sizeBytes: number; fileName: string; source: string; createdAt: number;
  usage: { published: boolean; draft: boolean; submittedWithRelease: boolean; everPublished: boolean };
}
export type CheckState = "ok" | "warning" | "error" | "off" | "not-measured";
export interface StatusCheck { id: string; area: string; label: string; state: CheckState; detail: string }

export const workspaceApi = {
  overview: () => call<Overview>("GET", "/api/v1/admin/overview"),
  audit: (before?: number) => call<{ auditIntact: boolean; entries: AuditEntry[]; next: number | null }>("GET", `/api/v1/admin/audit?limit=50${before ? `&before=${before}` : ""}`),
  media: (productId?: string) => call<{ assets: MediaAsset[]; totals: { count: number; bytes: number } }>("GET", `/api/v1/admin/media${productId ? `?productId=${enc(productId)}` : ""}`),
  status: () => call<{ checkedAt: number; checks: StatusCheck[] }>("GET", "/api/v1/admin/status"),
};
