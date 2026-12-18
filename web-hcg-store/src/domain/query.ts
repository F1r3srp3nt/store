import type { Catalogue } from "./catalogue";
import { availability, type Availability } from "./model";
import type { Product } from "./schema";
import {
  CATEGORIES,
  CATEGORY_IDS,
  DEVELOPMENT_STATUS,
  DEVELOPMENT_STATUS_IDS,
  PLATFORMS,
  PLATFORM_IDS,
  type CategoryId,
  type DevelopmentStatus,
  type PlatformId,
} from "./taxonomy";

export type AvailabilityFilter = "any" | "released" | "coming-soon";

export interface CatalogueQuery {
  q: string;
  platforms: PlatformId[];
  category: CategoryId | null;
  availability: AvailabilityFilter;
  status: DevelopmentStatus | null;
}

export const EMPTY_QUERY: CatalogueQuery = { q: "", platforms: [], category: null, availability: "any", status: null };

export const normalise = (s: string): string =>
  s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Everyday words for platforms, so "mac" finds macOS apps and "iphone" finds iOS apps. */
const PLATFORM_ALIASES: Partial<Record<PlatformId, string[]>> = {
  macos: ["mac", "osx", "os x", "macbook"],
  windows: ["win", "pc"],
  ios: ["iphone"],
  ipados: ["ipad"],
  web: ["browser"],
};

/** Every product is published by HCG today; a third-party marketplace would give products their own publisher. */
const PUBLISHER_TERMS = "hakmi capital group hcg";

/** Searchable fields of a product, most specific first, with the weight of a hit in each. */
interface SearchIndex {
  fields: { text: string; weight: number }[];
}

// Built once per product object (catalogues are immutable once loaded), so typing in the search box re-reads no text.
const INDEX = new WeakMap<Product, SearchIndex>();

function indexOf(p: Product): SearchIndex {
  let ix = INDEX.get(p);
  if (ix) return ix;
  const sc = p.showcase;
  const f = (weight: number, ...parts: (string | null | undefined)[]) => ({ text: normalise(parts.filter(Boolean).join(" ")), weight });
  ix = {
    fields: [
      // Former names are searchable, so "RePrompter" finds HCG Clarity.
      f(10, p.name, p.monogram, ...p.formerNames),
      f(6, ...p.tags),
      f(5, CATEGORIES[p.category].label, ...p.platforms.flatMap((x) => [PLATFORMS[x.platform].label, ...(PLATFORM_ALIASES[x.platform] ?? [])])),
      f(4, p.summary, ...p.currentFeatures, ...(sc ? sc.features.map((x) => x.title) : [])),
      f(3, ...p.editions.map((e) => e.name), ...p.requirements, PUBLISHER_TERMS),
      // Planned features are left out: a search must not surface a product for something it cannot do yet.
      f(2, ...p.description, sc?.description),
    ],
  };
  INDEX.set(p, ix);
  return ix;
}

/**
 * Text search over names, aliases, tags, category, platforms, current features, editions, requirements, publisher
 * and descriptions. Every term must match somewhere (a term of three characters or fewer at the start of a word). The score adds, per term, the weight of the best field it is found in
 * (a term at the start of a word counts a little more), plus a bonus when the whole query is the product's name, so
 * ranking is deterministic and explainable.
 */
export function matchesText(p: Product, q: string): { match: boolean; nameHits: number; score: number } {
  const terms = normalise(q).split(/[^a-z0-9&+.#]+/).filter(Boolean);
  if (!terms.length) return { match: true, nameHits: 0, score: 0 };
  const { fields } = indexOf(p);
  let nameHits = 0;
  let score = 0;
  for (const t of terms) {
    let best = 0;
    for (const field of fields) {
      // Short terms ("mac", "pc") count only at the start of a word, so "mac" does not match "machine".
      let at = field.text.indexOf(t);
      let wordStart = false;
      while (at >= 0) {
        wordStart = at === 0 || !/[a-z0-9]/.test(field.text[at - 1]!);
        if (wordStart || t.length > 3) break;
        at = field.text.indexOf(t, at + 1);
      }
      if (at < 0) continue;
      best = Math.max(best, field.weight + (wordStart ? 1 : 0));
    }
    if (!best) return { match: false, nameHits, score: 0 };
    if (best >= 10) nameHits++;
    score += best;
  }
  const whole = normalise(q).trim();
  if (whole === normalise(p.name) || p.formerNames.some((n) => normalise(n) === whole)) score += 100;
  return { match: true, nameHits, score };
}

/** A product matches a platform when it is confirmed, in development or planned for it. */
export const matchesPlatforms = (p: Product, platforms: PlatformId[]): boolean =>
  platforms.length === 0 || p.platforms.some((x) => platforms.includes(x.platform));

export function matchesAvailability(a: Availability, f: AvailabilityFilter): boolean {
  if (f === "any") return true;
  return a === f;
}

export function filterProducts(c: Catalogue, query: CatalogueQuery): Product[] {
  const scored: { p: Product; score: number; avail: Availability }[] = [];
  for (const p of c.products) {
    if (p.supersededBy) continue; // merged into another product; reachable by its old link only
    if (p.visibility === "draft") continue; // prepared entry, not described yet: never listed
    const t = matchesText(p, query.q);
    if (!t.match) continue;
    if (!matchesPlatforms(p, query.platforms)) continue;
    if (query.category && p.category !== query.category) continue;
    if (query.status && p.developmentStatus !== query.status) continue;
    const avail = availability(c, p);
    if (!matchesAvailability(avail, query.availability)) continue;
    scored.push({ p, score: t.score, avail });
  }
  return scored
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.avail === "released") - Number(a.avail === "released") ||
        a.p.name.localeCompare(b.p.name, "en"),
    )
    .map((x) => x.p);
}

// ---- URL <-> query (shareable, bookmarkable filters) ----

export function queryFromParams(params: URLSearchParams): CatalogueQuery {
  const platforms = (params.get("platform") ?? "")
    .split(",")
    .filter((x): x is PlatformId => (PLATFORM_IDS as string[]).includes(x));
  const category = params.get("category");
  const status = params.get("status");
  const avail = params.get("availability");
  return {
    q: (params.get("q") ?? "").slice(0, 200),
    platforms: [...new Set(platforms)],
    category: category && (CATEGORY_IDS as string[]).includes(category) ? (category as CategoryId) : null,
    status: status && (DEVELOPMENT_STATUS_IDS as string[]).includes(status) ? (status as DevelopmentStatus) : null,
    availability: avail === "released" || avail === "coming-soon" ? avail : "any",
  };
}

export function paramsFromQuery(q: CatalogueQuery): URLSearchParams {
  const p = new URLSearchParams();
  if (q.q.trim()) p.set("q", q.q.trim());
  if (q.platforms.length) p.set("platform", q.platforms.join(","));
  if (q.category) p.set("category", q.category);
  if (q.status) p.set("status", q.status);
  if (q.availability !== "any") p.set("availability", q.availability);
  return p;
}

export const isEmptyQuery = (q: CatalogueQuery): boolean =>
  !q.q.trim() && !q.platforms.length && !q.category && !q.status && q.availability === "any";

export const statusLabel = (s: DevelopmentStatus) => DEVELOPMENT_STATUS[s].label;
