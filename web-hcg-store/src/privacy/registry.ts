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

/** The stable Store path of a product's privacy notice (/privacy/<slug>). */
export const productPrivacyPath = (slug: string) => privacyPath({ scope: "product", id: slug });

export const STATUS_LABEL: Record<PrivacyEntry["status"], string> = {
  published: "Published",
  "in-preparation": "Not published yet",
  "publisher-policy": "Publisher's policy",
};
