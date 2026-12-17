/**
 * Privacy notices on HCG Store: the Store's own notice (/privacy) and one entry per product (/privacy/<product slug>).
 * The URLs are stable: they do not change when HCG's main website moves.
 *
 * catalogue/privacy.json (public, shipped with the site) holds every notice's STATUS, and the full text only of notices
 * that are PUBLISHED. Drafts with open questions live in privacy-drafts/ and are never bundled, so placeholder text can
 * never appear on the site as a finished policy (validated here: a published notice may contain no open-question
 * marker or placeholder, and must have every required section, a complete operator record, an effective date, a
 * last-updated date and a version history).
 *
 * Processing by the Store (browsing, sign-in, library, downloads, publishing) is the Store notice. Processing by an
 * app is that app's notice. A third-party product points to its PUBLISHER's own policy: HCG Store never describes
 * itself as responsible for a third party's processing.
 */
import { z } from "zod";

export const PRIVACY_STATUSES = ["published", "in-preparation", "publisher-policy"] as const;
export type PrivacyStatus = (typeof PRIVACY_STATUSES)[number];

/** Sections every published HCG notice must contain, in this order. */
export const REQUIRED_SECTIONS = [
  ["scope", "What this notice covers"],
  ["controller", "Who is responsible"],
  ["processing", "What we process, why, and on what legal basis"],
  ["providers", "Service providers and recipients"],
  ["transfers", "Transfers outside the EEA"],
  ["retention", "How long we keep it"],
  ["rights", "Your rights"],
  ["complaints", "Questions and complaints"],
  ["changes", "Changes to this notice"],
] as const;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a date as YYYY-MM-DD");
const httpsUrl = z.string().url().refine((u) => u.startsWith("https://"), "an https:// URL");
const text = z.string().trim().min(1).max(4000);

export const PrivacyBlock = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("p"), text }),
  z.strictObject({ type: z.literal("list"), items: z.array(text).min(1).max(40) }),
  z.strictObject({ type: z.literal("table"), caption: text.optional(), columns: z.array(text).min(2).max(6), rows: z.array(z.array(text)).min(1).max(60) }),
]);
export type PrivacyBlock = z.infer<typeof PrivacyBlock>;

export const PrivacySection = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/),
  heading: text,
  blocks: z.array(PrivacyBlock).min(1).max(40),
});
export type PrivacySection = z.infer<typeof PrivacySection>;

/** The operator (controller) as it is legally identified. Every field is required before a notice is published. */
export const PrivacyController = z.strictObject({
  tradingName: text,
  legalName: text,
  organisationNumber: text,
  registeredAddress: text,
  country: text,
  privacyContactEmail: text,
});

export const PrivacyDocument = z.strictObject({
  version: z.string().regex(/^\d+\.\d+$/, "a version such as 1.0"),
  effectiveDate: isoDate,
  lastUpdated: isoDate,
  history: z.array(z.strictObject({ version: z.string().regex(/^\d+\.\d+$/), date: isoDate, changes: text })).min(1),
  controller: PrivacyController,
  /** One or two sentences shown at the top of the page. */
  summary: text,
  sections: z.array(PrivacySection).min(REQUIRED_SECTIONS.length),
});
export type PrivacyDocument = z.infer<typeof PrivacyDocument>;

export const PrivacyPublisher = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("hcg") }),
  z.strictObject({ kind: z.literal("third-party"), name: text, policyUrl: httpsUrl.nullable() }),
]);
export type PrivacyPublisher = z.infer<typeof PrivacyPublisher>;

export const PrivacyEntry = z.strictObject({
  /** "store" for the Store's own notice, otherwise the product's slug (the URL is /privacy/<slug>). */
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  scope: z.enum(["store", "product"]),
  /** Catalogue product ID (product scope only). */
  productId: z.string().optional(),
  publisher: PrivacyPublisher,
  status: z.enum(PRIVACY_STATUSES),
  /** Factual status line shown while a notice is in preparation (never draft policy text). */
  statusNote: text.optional(),
  /** Full text: only for a published notice. */
  document: PrivacyDocument.optional(),
  /**
   * The founder's approval of this exact text in the HCG ERP Legal Suite (the system of record for legal texts). Required
   * for a published notice and only allowed on one. sha256 is the SHA-256 of noticeDigestInput(document); the build
   * recomputes it, so any change to the published text after approval fails validation.
   */
  approval: z
    .strictObject({
      /** "test-fixture" only in test catalogues: the real catalogue refuses it (validatePrivacy `allowTestFixture`). */
      source: z.enum(["hcg-erp-legal-suite", "test-fixture"]),
      erpVersionId: z.string().trim().min(1).max(120),
      approvedBy: z.enum(["founder", "test-fixture"]),
      approvedAt: isoDate,
      sha256: z.string().regex(/^[0-9a-f]{64}$/, "a lowercase SHA-256 hex digest"),
    })
    .optional(),
});
export type PrivacyEntry = z.infer<typeof PrivacyEntry>;

export const PrivacyRegistry = z.strictObject({
  $comment: z.string().optional(),
  schemaVersion: z.literal(1),
  /**
   * Contact shown on pages whose notice is not published yet: only an address the operator already publishes, with
   * where it is published. Not a substitute for a notice's own privacy contact.
   */
  publicContact: z.strictObject({ email: z.string().email(), publishedIn: text }).optional(),
  notices: z.array(PrivacyEntry).min(1),
});
export type PrivacyRegistry = z.infer<typeof PrivacyRegistry>;

/**
 * Text that must never appear in a published notice: open-question markers (⟦Q…⟧) used in drafts, template
 * brackets and the usual placeholder words.
 */
const PLACEHOLDER = /⟦|⟧|\{\{|\}\}|\b(TBD|TBC|TODO|FIXME|XXX|lorem ipsum)\b|\[(?:[^\]]*\b(?:fill in|insert|placeholder|confirm|missing|to be (?:confirmed|decided|added))\b[^\]]*)\]|\[Fyll inn/i;

function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out));
  return out;
}

/** Problems with one notice document (empty: fit to publish). Also used for drafts, to list what still blocks them. */
export function documentProblems(doc: PrivacyDocument, where: string): string[] {
  const problems: string[] = [];
  const ids = doc.sections.map((s) => s.id);
  REQUIRED_SECTIONS.forEach(([id], i) => {
    if (!ids.includes(id)) problems.push(`${where}: the required section "${id}" is missing.`);
    else if (ids.indexOf(id) !== i) problems.push(`${where}: section "${id}" must be number ${i + 1}.`);
  });
  if (new Set(ids).size !== ids.length) problems.push(`${where}: section IDs must be unique.`);
  if (!z.string().email().safeParse(doc.controller.privacyContactEmail).success) problems.push(`${where}: controller.privacyContactEmail must be an e-mail address.`);
  if (doc.lastUpdated < doc.effectiveDate) problems.push(`${where}: lastUpdated (${doc.lastUpdated}) is before effectiveDate (${doc.effectiveDate}).`);
  const last = doc.history[doc.history.length - 1]!;
  if (last.version !== doc.version) problems.push(`${where}: the last version-history entry is ${last.version}, the notice is ${doc.version}.`);
  if (last.date !== doc.lastUpdated) problems.push(`${where}: the last version-history date (${last.date}) must equal lastUpdated (${doc.lastUpdated}).`);
  for (let i = 1; i < doc.history.length; i++) {
    if (doc.history[i]!.date < doc.history[i - 1]!.date) problems.push(`${where}: version history must be in date order.`);
  }
  for (const s of strings(doc)) {
    const m = PLACEHOLDER.exec(s);
    if (m) problems.push(`${where}: contains placeholder or open-question text ("${m[0]}") in: ${s.slice(0, 90)}`);
  }
  for (const s of doc.sections) {
    for (const b of s.blocks) if (b.type === "table" && b.rows.some((r) => r.length !== b.columns.length)) problems.push(`${where}: a table in "${s.id}" has a row with the wrong number of cells.`);
  }
  return problems;
}

/** Canonical JSON of a notice's text (keys sorted at every level): the input of approval.sha256. */
export function noticeDigestInput(doc: PrivacyDocument): string {
  const canon = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v;
  return JSON.stringify(canon(doc));
}

export type PrivacyValidation = { ok: true; registry: PrivacyRegistry } | { ok: false; errors: string[] };

/**
 * Validates catalogue/privacy.json against the catalogue's products. With `sha256` (the build passes node:crypto), a
 * published notice's approval digest is checked against its text. Test-fixture approvals are refused unless
 * `allowTestFixture` (test catalogues only).
 */
export function validatePrivacy(
  raw: unknown,
  products: { id: string; slug: string }[],
  opts: { sha256?: (s: string) => string; allowTestFixture?: boolean } = {},
): PrivacyValidation {
  const { sha256, allowTestFixture = false } = opts;
  const parsed = PrivacyRegistry.safeParse(raw);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((i) => `privacy.json ${i.path.join(".")}: ${i.message}`) };
  const reg = parsed.data;
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const n of reg.notices) {
    const where = `privacy.json notices["${n.id}"]`;
    if (seen.has(n.id)) errors.push(`${where}: duplicate notice ID.`);
    seen.add(n.id);
    if (n.scope === "store") {
      if (n.id !== "store") errors.push(`${where}: the Store's own notice has the ID "store".`);
      if (n.productId) errors.push(`${where}: the Store notice belongs to no product.`);
      if (n.publisher.kind !== "hcg") errors.push(`${where}: HCG Store's notice is HCG's.`);
    } else {
      const p = products.find((x) => x.id === n.productId);
      if (!p) errors.push(`${where}: productId "${n.productId ?? ""}" is not a catalogue product.`);
      else if (p.slug !== n.id) errors.push(`${where}: the ID must be the product's slug "${p.slug}" (the URL is /privacy/<slug>).`);
    }
    if (n.status === "published") {
      if (!n.document) errors.push(`${where}: a published notice needs its full text (document).`);
      else errors.push(...documentProblems(n.document, where));
      if (n.publisher.kind !== "hcg") errors.push(`${where}: a third-party product's notice is its publisher's policy (status "publisher-policy"), not HCG's.`);
      if (n.statusNote) errors.push(`${where}: statusNote is only for a notice in preparation.`);
      if (!n.approval) errors.push(`${where}: a published notice needs the founder's approval of its exact text in the HCG ERP Legal Suite (approval).`);
      else if ((n.approval.source === "test-fixture") !== (n.approval.approvedBy === "test-fixture")) errors.push(`${where}: a test-fixture approval is marked test-fixture in both source and approvedBy.`);
      else if (n.approval.source === "test-fixture" && !allowTestFixture) errors.push(`${where}: a test-fixture approval is not an approval. The real catalogue publishes only texts the founder approved in the HCG ERP Legal Suite.`);
      else if (n.document && sha256 && sha256(noticeDigestInput(n.document)) !== n.approval.sha256) {
        errors.push(`${where}: the text differs from the approved text (approval.sha256 does not match). Publish only the exact approved version.`);
      }
    } else if (n.approval) {
      errors.push(`${where}: only a published notice carries an approval.`);
    } else if (n.document) {
      errors.push(`${where}: only a published notice carries text here. Keep drafts in privacy-drafts/ (never bundled).`);
    }
    if (n.status === "publisher-policy" && (n.publisher.kind !== "third-party" || !n.publisher.policyUrl)) {
      errors.push(`${where}: "publisher-policy" needs a third-party publisher with its https policy URL.`);
    }
    if (n.status === "in-preparation" && !n.statusNote) errors.push(`${where}: say in statusNote, factually, why the notice is not published yet.`);
  }
  if (!reg.notices.some((n) => n.scope === "store")) errors.push(`privacy.json: the Store's own notice (ID "store") is missing.`);
  for (const p of products) {
    if (!reg.notices.some((n) => n.scope === "product" && n.productId === p.id)) errors.push(`privacy.json: no notice entry for product "${p.id}" (/privacy/${p.slug}).`);
  }
  return errors.length ? { ok: false, errors } : { ok: true, registry: reg };
}

/** The stable path of a notice. */
export function privacyPath(entry: Pick<PrivacyEntry, "scope" | "id">): string {
  return entry.scope === "store" ? "/privacy" : `/privacy/${entry.id}`;
}

/** What apps, distribution listings and APIs publish about a product's privacy policy. */
export interface PrivacyPolicyMetadata {
  /** The stable HCG Store URL (always present: the page states the status). */
  url: string;
  status: PrivacyStatus;
  /** Ready to use as an app's or listing's privacy-policy link (the notice or the publisher's policy is published). */
  available: boolean;
  /** For a third-party product: the publisher's own policy. */
  publisherPolicyUrl: string | null;
  version: string | null;
  lastUpdated: string | null;
}

export function privacyMetadata(entry: PrivacyEntry, origin: string): PrivacyPolicyMetadata {
  const publisherPolicyUrl = entry.publisher.kind === "third-party" ? entry.publisher.policyUrl : null;
  return {
    url: `${origin.replace(/\/$/, "")}${privacyPath(entry)}`,
    status: entry.status,
    available: entry.status === "published" || (entry.status === "publisher-policy" && !!publisherPolicyUrl),
    publisherPolicyUrl,
    version: entry.document?.version ?? null,
    lastUpdated: entry.document?.lastUpdated ?? null,
  };
}
