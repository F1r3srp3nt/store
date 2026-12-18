import { z } from "zod";
import {
  ACCESS_REQUIREMENT_IDS,
  ARTIFACT_FORMAT_IDS,
  BUILD_PROVIDER_IDS,
  EDITION_TIER_IDS,
  PRICING_MODEL_IDS,
  CATEGORY_IDS,
  DEVELOPMENT_STATUS_IDS,
  EDITION_CHANNEL_IDS,
  IDENTIFIER_KIND_IDS,
  PLATFORM_IDS,
  PLATFORM_SUPPORT_IDS,
  RELEASE_CHANNEL_IDS,
  SIGNING_STATUS_IDS,
} from "./taxonomy";
import { isSemver } from "./version";

/** Bump when the catalogue file format changes incompatibly. */
export const CATALOGUE_SCHEMA_VERSION = 1;

const kebab = z
  .string()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase kebab-case (a-z, 0-9 and single hyphens).");
const text = z.string().trim().min(1);
/** Media path relative to the site base, e.g. "media/products/x/shot.webp". No schemes, no "..". */
const relativeAsset = z
  .string()
  .regex(/^(?!\/)(?!.*\.\.)[A-Za-z0-9._\-/]+$/, "Use a relative path inside public/ (no leading slash, no '..', no URL).");

export const MediaSchema = z.strictObject({
  /** "screenshot" = a real capture of the software. "concept" = artwork that does not depict a working app. */
  kind: z.enum(["screenshot", "concept"]),
  src: relativeAsset,
  alt: text,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  caption: text,
  /** Optional smaller renditions for responsive loading (srcset). */
  variants: z.array(z.strictObject({ src: relativeAsset, width: z.number().int().positive() })).default([]),
  /** Where the asset came from (repository, path, commit, build). Required for traceability. */
  provenance: text,
  /**
   * Screenshots: the operating system the captured build ran on, when it was one (null for a headless render that is
   * not a capture of a particular platform). Product pages group the gallery by it.
   */
  platform: z.enum(PLATFORM_IDS).nullable().default(null),
  /** Screenshots: the app version shown in the capture, when known. */
  appVersion: text.nullable().default(null),
});

export const PlatformEntrySchema = z
  .strictObject({
    platform: z.enum(PLATFORM_IDS),
    support: z.enum(PLATFORM_SUPPORT_IDS),
    /** Only for confirmed support. */
    architectures: z.array(text).default([]),
    /** Only for confirmed support, when verified. */
    minimumOs: text.nullable().default(null),
    note: text.nullable().default(null),
  })
  .superRefine((p, ctx) => {
    if (p.support !== "confirmed" && (p.architectures.length > 0 || p.minimumOs !== null)) {
      ctx.addIssue({
        code: "custom",
        message: "Architectures and minimum OS may only be stated for confirmed platform support. Use 'note' for development details.",
      });
    }
  });

/** A separately built edition or platform-specific build of a product, as declared by its development repository. */
export const EditionSchema = z.strictObject({
  id: kebab,
  name: text,
  summary: text,
  platforms: z.array(z.enum(PLATFORM_IDS)).min(1),
  /** Intended distribution channel. Never implies the edition is available there. */
  channel: z.enum(EDITION_CHANNEL_IDS),
  /** The development or release state of this edition, as stated by HCG. */
  status: text,
  /** Bundle identifiers and package identifiers declared in the edition's own build configuration. */
  identifiers: z.array(z.strictObject({ kind: z.enum(IDENTIFIER_KIND_IDS), value: text })).default([]),
  /** Package layouts (e.g. iphoneos-arm64 rootless) that the build tooling declares. Not a compatibility promise. */
  layouts: z.array(z.strictObject({ architecture: text, label: text, note: text.nullable().default(null) })).default([]),
  note: text.nullable().default(null),
  /**
   * The key HCG's central licensing uses for this edition: a module-scope licence with scope_key
   * "edition:<key>" (decision D2). Null = not mapped centrally. An unmapped edition is never checked
   * against a product-wide grant or another edition: its central check reports "access unknown".
   */
  centralEditionKey: kebab.nullable().default(null),
  /** Catalogue v2: which variant this is. Null = not stated. */
  tier: z.enum(EDITION_TIER_IDS).nullable().default(null),
  /** How HCG intends to charge for it. Never a price, never "available". */
  pricingModel: z.enum(PRICING_MODEL_IDS).default("not-set"),
  /** What HCG Connect requires for it, as stated by HCG. */
  access: z.enum(ACCESS_REQUIREMENT_IDS).default("unknown"),
});

/** A public https link (documentation, support). No credentials, no internal hosts. */
const publicLink = z.strictObject({
  label: text,
  url: z
    .string()
    .url()
    .refine((u) => {
      const x = new URL(u);
      return x.protocol === "https:" && !x.username && !x.password && !/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/.test(x.hostname) && !x.hostname.endsWith(".internal") && !x.hostname.endsWith(".local");
    }, "Use a public https URL without credentials (no localhost, private or .internal hosts)."),
});

/** A product video (trailer or walkthrough), self-hosted next to the site like screenshots. */
export const TrailerSchema = z.strictObject({
  src: relativeAsset,
  poster: relativeAsset.nullable().default(null),
  title: text,
  /** "recording" = real footage of the software; "concept" = an animation that does not show a working app. */
  kind: z.enum(["recording", "concept"]),
  durationSeconds: z.number().int().positive().nullable().default(null),
  provenance: text,
});

/** Product artwork: an icon and/or a cover image from an approved source, with provenance. */
export const ArtworkImageSchema = z.strictObject({
  src: relativeAsset,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Empty alt only for purely decorative art next to the product name. */
  alt: z.string(),
  provenance: text,
  /** "official" = supplied by HCG / the product repository; "concept" = illustration, labelled as such. */
  kind: z.enum(["official", "concept"]).default("official"),
  /** Smaller renditions for responsive loading. */
  variants: z.array(z.strictObject({ src: relativeAsset, width: z.number().int().positive() })).default([]),
  /**
   * An AVIF copy exists next to `src` and every variant (same name, `.avif`). Browsers that support
   * AVIF load it; the WebP files remain the fallback.
   */
  avif: z.boolean().default(false),
  /**
   * The visible part of the image (0–1, the image's own coordinates), set in the Control Center's product page editor.
   * Its pixel aspect ratio is the slot's, so the image is shown cropped, never stretched. null: the whole image.
   */
  crop: z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().gt(0).max(1), h: z.number().gt(0).max(1) }).nullable().default(null),
});

export const ProductArtworkSchema = z.strictObject({
  icon: ArtworkImageSchema.nullable().default(null),
  cover: ArtworkImageSchema.nullable().default(null),
  /**
   * The product page's hero banner. heroMode "cover" (default): the cover is the banner; "custom": `hero`;
   * "none": no banner. Set by HCG Store product pages (published revisions), not in the catalogue file.
   */
  hero: ArtworkImageSchema.nullable().default(null),
  heroMode: z.enum(["cover", "custom", "none"]).default("cover"),
  /** Accent used for the product's branded fallback and highlights (restrained). */
  accent: z.enum(["cyan", "violet", "silver", "mint", "amber", "crimson"]).default("cyan"),
  /**
   * The product page's visual atmosphere (v3), a presentation choice derived from the product's approved branding.
   * Decorative only: it never changes metadata, prices, controls or availability.
   */
  atmosphere: z
    .enum(["default", "infrastructure", "security", "fabrication", "rpg", "terminal", "signal", "media", "markets", "crimson"])
    .default("default"),
  /**
   * "app": a full-bleed app icon, shown with the platform's rounded mask.
   * "framed": the artwork draws its own frame, so it is shown whole (no mask, no extra ring).
   */
  iconStyle: z.enum(["app", "framed"]).default("app"),
});

export const LANDING_FEATURE_ICONS = ["sync", "send", "accounts", "read", "appearance", "health", "organise", "shield"] as const;

export const LandingSchema = z.strictObject({
  headline: text.max(80),
  tagline: text.max(200),
  /** Customer-facing feature cards. Only capabilities of the published build (checked in review). */
  features: z.array(z.strictObject({ icon: z.enum(LANDING_FEATURE_ICONS), title: text.max(60), text: text.max(240) })).max(12).default([]),
  /** Platforms announced as coming. Shown as "Coming soon" only: never a download, never availability. */
  upcoming: z.array(z.strictObject({ platform: z.enum(PLATFORM_IDS), label: text.max(60), note: text.max(160) })).max(6).default([]),
  /** Open Graph / social sharing image (1200×630), from approved artwork. */
  ogImage: relativeAsset.nullable().default(null),
  /** Brand line shown in the ecosystem section (an HCG principle, not a claim). */
  principle: text.max(80).nullable().default(null),
});

/**
 * available: in the approved current release (only once there is one). in-qualification: in the release candidate being
 * qualified. in-development: built, but not part of the release being qualified (or waiting for another system).
 * planned: not built. separate-product: a separate app, qualified and sold separately.
 */
export const SHOWCASE_FEATURE_STATUS = ["available", "in-qualification", "in-development", "planned", "separate-product"] as const;

/**
 * Pre-release product showcase: the commercial presentation of a product that HCG has announced but not yet released.
 * Shown when the product has no current release (the launch page takes over once it has one).
 *
 * Never written here: prices, campaign dates, release versions, download links or availability. Prices come only from
 * HCG Store's offer registry (server/data/offers.json), referenced here by offer ID; campaign windows come only from
 * HCG Payments through HCG Store. Screenshots come only from the product's media (catalogue `media` and the published
 * product page), never from here. Features are "available" only once the product has an approved current release.
 */
export const ShowcaseSchema = z.strictObject({
  headline: text.max(80),
  description: text.max(400),
  /** The commercial stage in plain words, e.g. "Preparing for commercial release". Never a version or release claim. */
  stage: z.strictObject({ label: text.max(60), text: text.max(400) }),
  features: z
    .array(
      z.strictObject({
        id: kebab,
        title: text.max(60),
        text: text.max(320),
        status: z.enum(SHOWCASE_FEATURE_STATUS),
        /** The chapter (`chapters[].id`) the feature is shown in. null: not shown in a chapter. */
        chapter: kebab.nullable().default(null),
      }),
    )
    .max(40)
    .default([]),
  /** The page's story, in order. Each shows its features with their status. */
  chapters: z.array(z.strictObject({ id: kebab, eyebrow: text.max(40), title: text.max(90), text: text.max(400) })).max(8).default([]),
  /**
   * Visual themes the app ships with ("Choose your world"), named as the app names them. A theme's picture is a
   * genuine screenshot from the product's media whose caption starts with the theme's name; none is drawn here.
   */
  themes: z.array(z.strictObject({ id: kebab, name: text.max(40), text: text.max(240) })).max(6).default([]),
  /** The app views a screenshot gallery is being prepared for, shown (as text) while they are missing from the media. */
  pendingViews: z.array(text.max(60)).max(12).default([]),
  /**
   * Official character artwork (e.g. PIP). `note` says what the image is and is not (e.g. promotional design, not yet
   * in the app). Never a generic or unofficial character.
   */
  characters: z
    .array(z.strictObject({ id: kebab, name: text.max(40), role: text.max(60), text: text.max(300), note: text.max(240).nullable().default(null), image: ArtworkImageSchema }))
    .max(4)
    .default([]),
  /**
   * The founding offer's presentation. The price comes from the offer (`offerId`, in licensing.offerIds) and its
   * window from HCG Payments, never from here. `pending` lists what is still to be confirmed, shown as such.
   */
  founding: z
    .strictObject({
      offerId: kebab,
      headline: text.max(90),
      text: text.max(400),
      includes: z.array(z.strictObject({ title: text.max(60), text: text.max(300) })).max(8).default([]),
      pending: z.array(z.strictObject({ title: text.max(60), text: text.max(300) })).max(8).default([]),
      excludes: z.array(text.max(240)).max(6).default([]),
    })
    .nullable()
    .default(null),
  /** The future of the product: never available, never promised for the first delivery. */
  roadmap: z
    .strictObject({
      headline: text.max(90),
      text: text.max(400),
      items: z.array(z.strictObject({ id: kebab, title: text.max(60), label: text.max(40), text: text.max(320) })).max(10).default([]),
      notes: z.array(text.max(300)).max(4).default([]),
    })
    .nullable()
    .default(null),
  licensing: z.strictObject({
    /** Offers shown with their HCG Store price (IDs in server/data/offers.json), the founding offer first. */
    offerIds: z.array(kebab).max(4).default([]),
    /** How the campaign works, in plain words (no dates: those come from HCG Payments). */
    campaign: text.max(400).nullable().default(null),
    notes: z.array(text.max(400)).max(6).default([]),
  }),
  platform: z.strictObject({
    statement: text.max(500),
    items: z.array(z.strictObject({ label: text.max(60), status: text.max(60), text: text.max(300) })).max(6).default([]),
  }),
  social: z.strictObject({
    title: text.max(90),
    description: text.max(200),
    /** Short path at the site root (e.g. "lifeos" for /lifeos), redirected to the product page. */
    shortPath: kebab.nullable().default(null),
  }),
  disclaimer: text.max(400).nullable().default(null),
  /**
   * Frequently asked questions, shown on the page and in its no-JavaScript content. Answers restate what the page and
   * the release state; no prices or dates (those come from HCG Payments), no promises about the roadmap.
   */
  faq: z.array(z.strictObject({ id: kebab, question: text.max(140), answer: text.max(600) })).max(12).default([]),
});

/** schema.org applicationCategory values that Google documents for SoftwareApplication. */
export const SEO_APPLICATION_CATEGORIES = [
  "BusinessApplication", "CommunicationApplication", "DeveloperApplication", "FinanceApplication", "LifestyleApplication",
  "ReferenceApplication", "SecurityApplication", "UtilitiesApplication", "EducationalApplication", "HealthApplication",
] as const;

/**
 * Search and social metadata overrides (STORE-SEO-001). Everything is optional: without a block, the title, description
 * and image come from the product's own content (see src/domain/seo.ts). Never a price, date, rating, review or
 * availability: those come from HCG Payments and HCG Store's release records only.
 */
export const SeoSchema = z.strictObject({
  /** The complete <title> and social title, used as written (no " · HCG Store" suffix). */
  title: text.max(70).nullable().default(null),
  /** Meta and social description. Must describe what the visible page says, nothing more. */
  description: text.min(50).max(170).nullable().default(null),
  /** Social preview image from approved artwork, ideally 1200×630 JPEG or PNG. */
  image: z
    .strictObject({ src: relativeAsset, width: z.number().int().positive(), height: z.number().int().positive(), alt: text.max(200) })
    .nullable()
    .default(null),
  applicationCategory: z.enum(SEO_APPLICATION_CATEGORIES).nullable().default(null),
  /** Keep the product page out of search results even in an indexable production build. */
  noindex: z.boolean().default(false),
  /** Earlier slugs of this product: /apps/<former> answers 301 to /apps/<slug>, so old links and rankings carry over. */
  formerSlugs: z.array(kebab).max(10).default([]),
  /**
   * Public HCG pages about this product (STORE-SEO-002): the corporate product description (`sameAs`, the same product)
   * and editorial coverage (`subjectOf`). Only https pages on hakmicapitalgroup.com hosts, checked to exist before
   * they are added. They tie the product's identity together across HCG sites; they are not shown as new page content.
   */
  related: z
    .array(
      z.strictObject({
        kind: z.enum(["corporate", "news"]),
        url: z
          .string()
          .url()
          .refine((u) => /^https:\/\/([a-z0-9-]+\.)*hakmicapitalgroup\.com\//.test(u), "must be an https page on a hakmicapitalgroup.com host"),
        title: text.max(140),
      }),
    )
    .max(6)
    .default([]),
});

/** Link from a Store product (or one of its editions) to its product page in HCG Repo. */
export const HcgRepoLinkSchema = z.strictObject({
  /** Product key in HCG Repo's config/products.toml; the page is <repo>/products/<key>/. */
  key: kebab,
  editionId: kebab.nullable().default(null),
});

export const ProductSchema = z.strictObject({
  /** Stable identifier. Never change it once published; use `slug` for URLs. */
  id: kebab,
  slug: kebab,
  name: text,
  /** 1–3 characters shown on the generated identification tile. */
  monogram: z.string().regex(/^[A-Z0-9]{1,3}$/),
  summary: z.string().trim().min(10).max(220),
  description: z.array(text).min(1),
  category: z.enum(CATEGORY_IDS),
  tags: z.array(text).default([]),
  developmentStatus: z.enum(DEVELOPMENT_STATUS_IDS),
  developmentNote: text.nullable().default(null),
  platforms: z.array(PlatformEntrySchema).default([]),
  media: z.array(MediaSchema).default([]),
  /** Explicit pointer to the current approved release. "Latest" is never inferred. */
  currentReleaseId: kebab.nullable().default(null),
  registry: z.strictObject({
    status: z.enum(["provisional", "central"]),
    /** Identifier in the HCG ERP product registry, once one exists. */
    centralId: text.nullable().default(null),
    references: z.array(z.strictObject({ system: text, value: text, note: text.optional() })).default([]),
  }),
  /** Public notes about open questions (naming, scope, classification). */
  catalogueNotes: z.array(text).default([]),
  editions: z.array(EditionSchema).default([]),
  hcgRepo: z.array(HcgRepoLinkSchema).default([]),
  /** Features the development repository states are implemented today. */
  currentFeatures: z.array(text).default([]),
  /** Capabilities the repository marks as planned / not yet working. Never shown as available. */
  plannedFeatures: z.array(text).default([]),
  /** Requirements as declared by the build configuration (OS versions, jailbreak layout, …). */
  requirements: z.array(text).default([]),
  artwork: ProductArtworkSchema.default({ icon: null, cover: null, hero: null, heroMode: "cover", accent: "cyan", atmosphere: "default", iconStyle: "app" }),
  /** Curated storefront collections. Content decision, kept here rather than in components. */
  collections: z.array(z.enum(["featured", "jailbreak", "developer-tools"])).default([]),
  /**
   * The product was merged into another one. It stays in the catalogue so its ID, links and any
   * entitlements keep working, but it is not listed; its page points to the successor.
   */
  supersededBy: kebab.nullable().default(null),
  /** Earlier names, shown on the successor's page so people can find it. */
  formerNames: z.array(text).default([]),
  /**
   * Catalogue v2. "draft": a prepared entry for a product HCG has named but not yet described. It is validated but
   * never listed, searched or linked, has no page, and can have no release, offer or collection.
   */
  visibility: z.enum(["listed", "draft"]).default("listed"),
  /** Product family (e.g. "hcg-lifeos" for LifeOS and LifeOS Companion). A grouping, not a licence. */
  family: kebab.nullable().default(null),
  trailers: z.array(TrailerSchema).default([]),
  /** Hardware requirements as declared by HCG (CPU, RAM, devices, jailbreak). Never inferred. */
  hardwareRequirements: z.array(text).default([]),
  documentation: z.array(publicLink).default([]),
  support: z.array(publicLink).default([]),
  /** Other HCG products that work with this one (catalogue IDs). */
  relatedProducts: z.array(kebab).default([]),
  /**
   * Integrations the product's own data states (v3 ecosystem explorer). `with` is a catalogue product ID or an HCG
   * system ("hcg-connect", "hcg-repo"). "available" is allowed only when both sides have an approved current release
   * (checked by validateCatalogue); everything else is "planned".
   */
  integrations: z
    .array(z.strictObject({ with: kebab, status: z.enum(["available", "planned"]), note: text }))
    .default([]),
  /**
   * Launch page content (marketing only), used once the product has a current published release. Version, files,
   * sizes, platforms, price and availability are never written here: they come from HCG Store's release records, so a
   * publication updates the page without touching this block.
   */
  landing: LandingSchema.nullable().default(null),
  /** Pre-release showcase (see ShowcaseSchema). Shown while the product has no current release. */
  showcase: ShowcaseSchema.nullable().default(null),
  /** Search and social metadata overrides (see SeoSchema). */
  seo: SeoSchema.nullable().default(null),
});

export const ArtifactSchema = z
  .strictObject({
    id: kebab,
    platform: z.enum(PLATFORM_IDS),
    architectures: z.array(text).default([]),
    fileName: z
      .string()
      .min(1)
      .max(255)
      .regex(/^[^/\\\u0000-\u001f]+$/, "A file name only, without directories."),
    format: z.enum(ARTIFACT_FORMAT_IDS),
    sizeBytes: z.number().int().positive().nullable().default(null),
    sha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/, "SHA-256 must be 64 lowercase hexadecimal characters.")
      .nullable()
      .default(null),
    minimumOs: text.nullable().default(null),
    signing: z
      .strictObject({
        status: z.enum(SIGNING_STATUS_IDS),
        /** Required for "signed" / "notarized": e.g. certificate subject + verification command output reference. */
        evidence: text.nullable().default(null),
      })
      .default({ status: "not-stated", evidence: null }),
    /** Edition this file belongs to, when the product has editions. */
    editionId: kebab.nullable().default(null),
    /** Provenance (catalogue v2), as reported by the build: the commit, where it was built, and with what. */
    sourceCommit: z.string().regex(/^[a-f0-9]{7,40}$/).nullable().default(null),
    buildProvider: z.enum(BUILD_PROVIDER_IDS).nullable().default(null),
    toolchain: text.nullable().default(null),
    /**
     * Files are delivered only by the HCG Store server after sign-in and an entitlement check
     * (see docs/ACCESS.md). The public catalogue therefore never contains a download URL.
     */
  })
  .superRefine((a, ctx) => {
    if ((a.signing.status === "signed" || a.signing.status === "notarized") && !a.signing.evidence) {
      ctx.addIssue({ code: "custom", path: ["signing", "evidence"], message: `Signing status "${a.signing.status}" requires evidence.` });
    }
  });

export const ReleaseSchema = z
  .strictObject({
    id: kebab,
    productId: kebab,
    version: z.string().refine(isSemver, "Version must be Semantic Versioning 2.0.0, e.g. 1.2.0 or 0.3.0-beta.1."),
    build: text.nullable().default(null),
    channel: z.enum(RELEASE_CHANNEL_IDS),
    /** "approved" releases may be offered; "withdrawn" ones are kept for history but never offered. */
    status: z.enum(["approved", "withdrawn"]),
    withdrawnReason: text.nullable().default(null),
    /** ISO date (YYYY-MM-DD), only when supplied by HCG. */
    releaseDate: z.iso.date().nullable().default(null),
    releaseNotes: z.array(text).default([]),
    knownLimitations: z.array(text).default([]),
    artifacts: z.array(ArtifactSchema).default([]),
    /**
     * Set only by `npm run releases:sync`: the release was approved in HCG Store (Ship to Store) by a person HCG allows
     * to approve the product, other than its creator. That approval is the release review; this entry is generated
     * from it and must not be edited by hand.
     */
    source: z
      .strictObject({
        kind: z.literal("hcg-store-approval"),
        approvals: z
          .array(
            z.strictObject({
              storeReleaseId: kebab,
              editionId: kebab.nullable(),
              build: text,
              approvedAt: z.iso.datetime(),
              /** Hash of the approval entry in HCG Store's hash-chained publishing audit. */
              approvalAudit: z.string().regex(/^[a-f0-9]{64}$/),
            }),
          )
          .min(1),
      })
      .optional(),
  })
  .superRefine((r, ctx) => {
    if (r.status === "withdrawn" && !r.withdrawnReason) {
      ctx.addIssue({ code: "custom", path: ["withdrawnReason"], message: "Withdrawn releases need a reason." });
    }
  });

export const ProductsDocumentSchema = z.strictObject({
  $comment: z.string().optional(),
  schemaVersion: z.literal(CATALOGUE_SCHEMA_VERSION),
  products: z.array(ProductSchema),
});

export const ReleasesDocumentSchema = z.strictObject({
  $comment: z.string().optional(),
  schemaVersion: z.literal(CATALOGUE_SCHEMA_VERSION),
  releases: z.array(ReleaseSchema),
});

export type Media = z.infer<typeof MediaSchema>;
export type Showcase = z.infer<typeof ShowcaseSchema>;
export type PlatformEntry = z.infer<typeof PlatformEntrySchema>;
export type Product = z.infer<typeof ProductSchema>;
export type Artifact = z.infer<typeof ArtifactSchema>;
export type Edition = z.infer<typeof EditionSchema>;
export type HcgRepoLink = z.infer<typeof HcgRepoLinkSchema>;
export type ArtworkImage = z.infer<typeof ArtworkImageSchema>;
export type Release = z.infer<typeof ReleaseSchema>;
