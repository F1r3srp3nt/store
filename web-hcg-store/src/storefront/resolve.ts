/**
 * Storefront configuration (catalogue/storefront.json): which listed products the hero spotlights and features, and
 * the order of homepage sections. Reviewed and deployed like the catalogue: administrators change it by pull request.
 * It can only point at products the catalogue lists; it never sets a price, release or availability.
 */
import { z } from "zod";
import type { Catalogue } from "../domain/catalogue";
import { listedProducts } from "../domain/model";
import type { Product } from "../domain/schema";

/**
 * Every section the homepage can render. storefront.json lists the ones shown, in order; a section left out is not
 * deleted, only not shown (STORE-UX-003 leaves several out to keep the homepage a discovery page, docs/UX-003.md).
 */
export const SECTION_IDS = [
  "flagship", "available", "marketplace", "new-releases", "recently-updated", "featured", "categories", "upcoming", "ecosystem", "latest",
  "developer-tools", "security", "infrastructure", "productivity", "unleashed", "news", "campaigns",
] as const;
export type SectionId = (typeof SECTION_IDS)[number];

const kebab = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
/** Only an https page on Hakmi Capital Group's own domains. */
const corporateUrl = z.string().url().regex(/^https:\/\/(?:[a-z0-9-]+\.)*hakmicapitalgroup\.com\/[^\s]*$/, "must be an https URL on hakmicapitalgroup.com");
/**
 * The homepage flagship: one showcase product, with marketing copy reviewed like the catalogue. Highlights name the
 * product's own showcase features, so their status ("In the release build", "Planned") always comes from the catalogue.
 * It sets no price and no commercial state: those come from HCG Store's offers and its server's decision.
 */
const FlagshipSchema = z.strictObject({
  product: kebab,
  eyebrow: z.string().min(1).max(60),
  headline: z.string().min(1).max(80),
  lede: z.string().min(1).max(320),
  supporting: z.string().min(1).max(200).optional(),
  highlights: z.array(kebab).max(8).default([]),
  corporate: z.strictObject({ href: corporateUrl, label: z.string().min(1).max(80) }).optional(),
});
export const StorefrontSchema = z.strictObject({
  $comment: z.string().optional(),
  schemaVersion: z.literal(1),
  hero: z.strictObject({ spotlight: z.array(kebab).max(8).default([]), rotateSeconds: z.number().int().min(4).max(30).default(7) }),
  flagship: FlagshipSchema.optional(),
  featured: z.array(kebab).max(8).default([]),
  /** "Coming to HCG Store": a selection of upcoming products (released and flagship products are skipped). */
  upcoming: z.array(kebab).max(6).default([]),
  sections: z.array(z.enum(SECTION_IDS)).default([...SECTION_IDS]),
});
export type StorefrontDoc = z.infer<typeof StorefrontSchema>;

type ShowcaseFeature = NonNullable<Product["showcase"]>["features"][number];
export interface Flagship {
  product: Product;
  eyebrow: string;
  headline: string;
  lede: string;
  supporting: string | null;
  highlights: ShowcaseFeature[];
  corporate: { href: string; label: string } | null;
}

export interface Storefront {
  spotlight: Product[];
  rotateSeconds: number;
  flagship: Flagship | null;
  featured: Product[];
  upcoming: Product[];
  sections: SectionId[];
  warnings: string[];
}

/** Resolves product IDs against the catalogue: unknown, draft or merged products are dropped with a warning. */
export function resolveStorefront(c: Catalogue, doc: unknown): Storefront {
  const parsed = StorefrontSchema.safeParse(doc);
  const warnings: string[] = [];
  const d: StorefrontDoc = parsed.success ? parsed.data : { schemaVersion: 1, hero: { spotlight: [], rotateSeconds: 7 }, featured: [], upcoming: [], sections: [...SECTION_IDS] };
  if (!parsed.success) warnings.push(...parsed.error.issues.map((i) => `storefront.json ${i.path.join(".")}: ${i.message}`));
  const listed = new Map(listedProducts(c).filter((p) => !p.supersededBy).map((p) => [p.id, p]));
  const pick = (ids: string[], where: string) =>
    [...new Set(ids)].flatMap((id) => {
      const p = listed.get(id);
      if (!p) warnings.push(`storefront.json ${where}: "${id}" is not a listed product; ignored.`);
      return p ? [p] : [];
    });
  let flagship: Flagship | null = null;
  if (d.flagship) {
    const [p] = pick([d.flagship.product], "flagship.product");
    if (p && !p.showcase) warnings.push(`storefront.json flagship.product: "${p.id}" has no showcase; ignored.`);
    else if (p?.showcase) {
      const features = p.showcase.features;
      const highlights = d.flagship.highlights.flatMap((id) => {
        const f = features.find((x) => x.id === id);
        if (!f) warnings.push(`storefront.json flagship.highlights: "${id}" is not a feature of ${p.id}; ignored.`);
        return f ? [f] : [];
      });
      const { eyebrow, headline, lede, supporting, corporate } = d.flagship;
      flagship = { product: p, eyebrow, headline, lede, supporting: supporting ?? null, highlights, corporate: corporate ?? null };
    }
  }
  return {
    spotlight: pick(d.hero.spotlight, "hero.spotlight"),
    rotateSeconds: d.hero.rotateSeconds,
    flagship,
    featured: pick(d.featured, "featured"),
    upcoming: pick(d.upcoming, "upcoming"),
    sections: [...new Set(d.sections)],
    warnings,
  };
}
