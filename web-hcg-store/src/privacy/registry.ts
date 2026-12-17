/**
 * The privacy-notice registry the site ships with (catalogue/privacy.json, validated at build time by
 * `npm run validate:catalogue`). Only published notices carry text; drafts are never part of the bundle.
 */
import privacyDoc from "@catalogue/privacy.json";
import { PrivacyRegistry, privacyPath, type PrivacyEntry } from "../domain/privacy";

const registry = PrivacyRegistry.parse(privacyDoc);

export const privacyRegistry = registry;

export function storeNotice(): PrivacyEntry {
  return registry.notices.find((n) => n.scope === "store")!;
}

export function productNotice(slug: string): PrivacyEntry | null {
  return registry.notices.find((n) => n.scope === "product" && n.id === slug) ?? null;
}

/**
 * The Privacy Centre page of a product (/privacy/products/<slug>). The notice's stable published address,
 * privacyPath() = /privacy/<slug>, redirects here, so links and metadata already handed out keep working.
 */
export const productPrivacyPath = (slug: string) => `/privacy/products/${slug}`;

/** The stable published address of a product's notice (what the public API returns). */
export const stableProductPrivacyPath = (slug: string) => privacyPath({ scope: "product", id: slug });

export const STATUS_LABEL: Record<PrivacyEntry["status"], string> = {
  published: "Published",
  "in-preparation": "Not published yet",
  "publisher-policy": "Publisher's policy",
};
