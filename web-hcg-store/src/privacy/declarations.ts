/**
 * Product privacy declarations the site ships with (catalogue/privacy-declarations.json, validated at build time by
 * `npm run validate:catalogue`). Approved entries come only from HCG Store approvals (`npm run privacy:sync`).
 *
 * A production build shows approved declarations only. Prepared (unreviewed) declarations are shown in development
 * and preview builds, under a banner, so people can review them; in production the page says one is waiting for review.
 */
import doc from "@catalogue/privacy-declarations.json";
import { runtimeConfig } from "../config/runtime";
import { DeclarationsDocument, type CatalogueDeclaration } from "../domain/privacy-declaration";

const all = DeclarationsDocument.parse(doc).declarations;

export const showPreparedDeclarations = (): boolean => runtimeConfig.deployment.deployEnv !== "production";

const newestFirst = (a: CatalogueDeclaration, b: CatalogueDeclaration) =>
  (b.review.approval?.approvedAt ?? "").localeCompare(a.review.approval?.approvedAt ?? "") ||
  b.content.declarationVersion.localeCompare(a.content.declarationVersion, undefined, { numeric: true });

export interface ProductDeclarations {
  /** Approved declarations, newest first (one per platform/version range that is current). */
  approved: CatalogueDeclaration[];
  /** Declarations prepared or in review that are not approved. */
  pending: CatalogueDeclaration[];
}

export function declarationsFor(productId: string): ProductDeclarations {
  const mine = all.filter((d) => d.content.productId === productId).sort(newestFirst);
  return {
    approved: mine.filter((d) => d.review.status === "approved"),
    pending: mine.filter((d) => ["unreviewed", "in-review", "changes-requested"].includes(d.review.status)),
  };
}

/** Approvals for the changelog, newest first. */
export const approvedDeclarations = (): CatalogueDeclaration[] =>
  all.filter((d) => d.review.approval && (d.review.status === "approved" || d.review.status === "superseded")).sort(newestFirst);
