/**
 * Product privacy declarations (`hcg.privacy-declaration` v1): what a product, as released, actually does with personal
 * data. They are structured facts, one per product version range, shared by the website (Privacy Centre), the Store
 * server (review workflow and the release privacy gate), HCG Store Manager (editing and approval) and HCG Executable
 * Maker (privacy metadata for Ship to Store). Contracts: docs/privacy/CONTRACTS.md.
 *
 * Every topic answers one question with an explicit classification:
 *   yes · no · not-applicable · unverified
 * Nothing is ever inferred from absence: every topic must be present, a missing topic is invalid (never "no"), and "no"
 * or "not-applicable" need evidence and a stated basis, otherwise the answer is "unverified".
 *
 * A declaration becomes the operator's statement only through a PERSON's approval in HCG Store (founder or an
 * authorised privacy reviewer). AI-assisted or automated preparation never approves anything.
 */
import { z } from "zod";
import { compareSemver, parseSemver } from "./version";

export const CLASSIFICATIONS = ["yes", "no", "not-applicable", "unverified"] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

/** Who or what produced a statement or a piece of evidence. Only "human" evidence can stand alone at approval. */
export const ORIGINS = ["human", "automated", "ai-assisted"] as const;
export type Origin = (typeof ORIGINS)[number];

export const EVIDENCE_KINDS = ["source", "binary", "configuration", "documentation", "release-record", "vendor", "test", "operator-statement", "other"] as const;

export const RELEASE_CHANNELS = ["stable", "beta", "alpha", "preview", "experimental", "enterprise", "internal"] as const;
export type ReleaseChannel = (typeof RELEASE_CHANNELS)[number];

export const DECLARATION_PLATFORMS = ["windows", "macos", "linux", "ios", "ipados", "android", "web", "jailbroken-ios", "server"] as const;

/**
 * The topics, in display order, each with the exact question its classification answers (English and Norwegian).
 * The user's required declaration fields map onto these plus the top-level fields (product, platforms and versions,
 * channel, controller, policy version, last verification, approval status).
 */
export const DECLARATION_TOPICS = [
  ["accountRequirements", "Is an account required to use the product?", "Kreves det en konto for å bruke produktet?"],
  ["personalData", "Does the product handle personal data?", "Håndterer produktet personopplysninger?"],
  ["dataSources", "Does the product obtain personal data from any source?", "Henter produktet personopplysninger fra noen kilde?"],
  ["localProcessing", "Is personal data processed or stored on the user's own device?", "Behandles eller lagres personopplysninger på brukerens egen enhet?"],
  ["serverProcessing", "Is personal data processed on HCG's servers?", "Behandles personopplysninger på HCGs servere?"],
  ["purposes", "Is personal data processed for defined purposes?", "Behandles personopplysninger for bestemte formål?"],
  ["legalBases", "Does HCG rely on a legal basis for its own processing?", "Bygger HCG sin egen behandling på et rettslig grunnlag?"],
  ["permissions", "Does the product request operating-system permissions?", "Ber produktet om tillatelser fra operativsystemet?"],
  ["networkConnections", "Does the product make network connections?", "Kobler produktet seg til nettverket?"],
  ["thirdPartyRecipients", "Does personal data go to third parties?", "Går personopplysninger til tredjeparter?"],
  ["analyticsTelemetry", "Does the product collect analytics, telemetry or crash reports?", "Samler produktet inn analyse, telemetri eller krasjrapporter?"],
  ["advertisingTracking", "Does the product show advertising or track users across apps or sites?", "Viser produktet reklame eller sporer brukere på tvers av apper eller nettsteder?"],
  ["aiProcessing", "Does the product process personal data with AI?", "Behandler produktet personopplysninger med kunstig intelligens?"],
  ["internationalTransfers", "Does HCG transfer personal data outside the EEA?", "Overfører HCG personopplysninger ut av EØS?"],
  ["retention", "Is personal data kept beyond immediate use?", "Lagres personopplysninger utover umiddelbar bruk?"],
  ["deletion", "Can personal data be deleted, and how?", "Kan personopplysninger slettes, og hvordan?"],
  ["userControls", "Does the product give users privacy controls?", "Gir produktet brukerne personvernkontroller?"],
  ["automatedDecisions", "Does the product make automated decisions with legal or similarly significant effects?", "Tar produktet automatiserte avgjørelser med rettsvirkning eller tilsvarende betydning?"],
  ["children", "Is the product directed at children, or does it apply age-specific measures?", "Er produktet rettet mot barn, eller har det aldersbestemte tiltak?"],
] as const;
export type TopicKey = (typeof DECLARATION_TOPICS)[number][0];
export const TOPIC_KEYS = DECLARATION_TOPICS.map((t) => t[0]) as TopicKey[];

const text = z.string().trim().min(1).max(2000);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a date as YYYY-MM-DD");

export const EvidenceRef = z.strictObject({
  kind: z.enum(EVIDENCE_KINDS),
  /** Where: a public repository path at a commit, a release ID, a document. Never an internal URL or a private repository name. */
  ref: text,
  note: text.optional(),
  origin: z.enum(ORIGINS),
});
export type EvidenceRef = z.infer<typeof EvidenceRef>;

export const TopicItem = z.strictObject({
  label: z.string().trim().min(1).max(200),
  detail: text,
  /** Optional per-item answer, e.g. one recipient that is still unverified. */
  classification: z.enum(CLASSIFICATIONS).optional(),
  evidence: z.array(EvidenceRef).max(20).default([]),
});
export type TopicItem = z.infer<typeof TopicItem>;

export const Topic = z.strictObject({
  classification: z.enum(CLASSIFICATIONS),
  /** Plain statement of the answer. Required for "no" and "not-applicable" (the basis for saying so). */
  summary: text.optional(),
  items: z.array(TopicItem).max(60).default([]),
  evidence: z.array(EvidenceRef).max(40).default([]),
});
export type Topic = z.infer<typeof Topic>;

const topicsShape = Object.fromEntries(TOPIC_KEYS.map((k) => [k, Topic])) as Record<TopicKey, typeof Topic>;
/** Every topic is required: absent information is never read as "no". */
export const Topics = z.strictObject(topicsShape);

export const AppliesTo = z.strictObject({
  platforms: z.array(z.strictObject({
    platform: z.enum(DECLARATION_PLATFORMS),
    /** Inclusive semantic-version range of the product's versions this declaration describes; `to: null` is open-ended. */
    versions: z.strictObject({ from: z.string().min(1).max(64), to: z.string().min(1).max(64).nullable() }),
  })).min(1).max(12),
  channels: z.array(z.enum(RELEASE_CHANNELS)).min(1),
  /** Exact HCG Store release IDs this declaration was verified against. */
  releaseIds: z.array(z.string().regex(/^rel-[a-f0-9]{16}$/)).max(50).default([]),
});
export type AppliesTo = z.infer<typeof AppliesTo>;

/**
 * Machine-comparable inventory. HCG Executable Maker reports what it detects in a new build in the same terms; anything
 * new (a permission, network host or dependency the approved declaration does not list) requires renewed review.
 */
export const Inventory = z.strictObject({
  permissions: z.array(z.string().min(1).max(200)).max(100).default([]),
  networkHosts: z.array(z.string().min(1).max(253)).max(200).default([]),
  dependencies: z.array(z.string().min(1).max(200)).max(400).default([]),
});
export type Inventory = z.infer<typeof Inventory>;

export const DeclarationController = z.discriminatedUnion("kind", [
  /** HCG: the controller record itself (legal name, organisation number, address, privacy contact) comes from the operator record, never repeated here. */
  z.strictObject({ kind: z.literal("hcg") }),
  z.strictObject({ kind: z.literal("third-party"), name: text, policyUrl: z.string().url().nullable() }),
  /** HCG processes nothing itself; the user's chosen providers are controllers of their own processing. */
  z.strictObject({ kind: z.literal("hcg-no-processing"), note: text }),
]);

/** The declaration's content: everything people review and approve (hashed for approval binding). */
export const DeclarationContent = z.strictObject({
  format: z.literal("hcg.privacy-declaration"),
  formatVersion: z.literal(1),
  productId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  /** Version of this declaration (major.minor), shown as the product's privacy disclosure version. */
  declarationVersion: z.string().regex(/^\d+\.\d+$/),
  appliesTo: AppliesTo,
  controller: DeclarationController,
  /** The notice this declaration belongs to (catalogue/privacy.json ID) and its version, or null while unpublished. */
  privacyPolicy: z.strictObject({ noticeId: z.string().min(1).max(64), version: z.string().regex(/^\d+\.\d+$/).nullable() }),
  topics: Topics,
  inventory: Inventory,
  verification: z.strictObject({
    lastVerified: isoDate.nullable(),
    /** How the facts were established, e.g. "source at tag v1.2 and the released binary's SHA-256". */
    method: text,
    origin: z.enum(ORIGINS),
  }),
});
export type DeclarationContent = z.infer<typeof DeclarationContent>;

export const REVIEW_STATUSES = ["unreviewed", "in-review", "changes-requested", "approved", "superseded", "rejected"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** A catalogue entry: the content plus its review state. Approved entries are generated by `npm run privacy:sync`. */
export const CatalogueDeclaration = z.strictObject({
  content: DeclarationContent,
  review: z.strictObject({
    status: z.enum(REVIEW_STATUSES),
    preparedBy: z.strictObject({ origin: z.enum(ORIGINS), note: text }),
    approval: z.strictObject({
      recordId: z.string().regex(/^pd-[a-f0-9]{16}$/),
      approvedAt: z.string().datetime(),
      reviewerRole: z.enum(["founder", "privacy-reviewer"]),
      contentSha256: z.string().regex(/^[a-f0-9]{64}$/),
      attestation: text,
    }).nullable(),
  }),
  source: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("prepared"), note: text }),
    z.strictObject({ kind: z.literal("hcg-store-privacy-approval"), declarationId: z.string().regex(/^pd-[a-f0-9]{16}$/) }),
  ]),
});
export type CatalogueDeclaration = z.infer<typeof CatalogueDeclaration>;

export const DeclarationsDocument = z.strictObject({
  $comment: z.string().optional(),
  schemaVersion: z.literal(1),
  declarations: z.array(CatalogueDeclaration),
});
export type DeclarationsDocument = z.infer<typeof DeclarationsDocument>;

/** Problems that make a declaration's content unusable (empty: consistent). Used by the validator, server and editors. */
export function contentProblems(c: DeclarationContent, where = c.productId): string[] {
  const out: string[] = [];
  for (const key of TOPIC_KEYS) {
    const t = c.topics[key];
    if (t.classification === "yes" && t.items.length === 0) out.push(`${where} ${key}: "yes" needs at least one item saying what.`);
    if ((t.classification === "no" || t.classification === "not-applicable") && !t.summary) out.push(`${where} ${key}: "${t.classification}" needs a summary stating the basis.`);
    if ((t.classification === "no" || t.classification === "not-applicable") && t.evidence.length === 0) out.push(`${where} ${key}: "${t.classification}" needs evidence; without it the answer is "unverified".`);
  }
  for (const p of c.appliesTo.platforms) {
    if (!parseSemver(p.versions.from)) out.push(`${where} appliesTo ${p.platform}: "from" must be a version such as 1.0.0.`);
    if (p.versions.to !== null && !parseSemver(p.versions.to)) out.push(`${where} appliesTo ${p.platform}: "to" must be a version or null.`);
    if (p.versions.to !== null && parseSemver(p.versions.from) && parseSemver(p.versions.to) && compareSemver(p.versions.from, p.versions.to) > 0) out.push(`${where} appliesTo ${p.platform}: "from" is after "to".`);
  }
  const unverified = TOPIC_KEYS.filter((k) => c.topics[k].classification === "unverified");
  if (c.verification.lastVerified === null && unverified.length < TOPIC_KEYS.length) out.push(`${where}: answers other than "unverified" need verification.lastVerified.`);
  for (const s of strings(c)) if (/https?:\/\/[^\s]*\b(internal|intranet|localhost|127\.0\.0\.1)\b/i.test(s)) out.push(`${where}: internal URLs never belong in a declaration ("${s.slice(0, 60)}").`);
  return out;
}

/** Topics whose answer (other than "unverified") rests only on automated or AI-assisted evidence. Approval must confirm them explicitly. */
export function machineOnlyTopics(c: DeclarationContent): TopicKey[] {
  return TOPIC_KEYS.filter((k) => {
    const t = c.topics[k];
    if (t.classification === "unverified") return false;
    const all = [...t.evidence, ...t.items.flatMap((i) => i.evidence)];
    return !all.some((e) => e.origin === "human");
  });
}

/** Deterministic JSON (sorted keys) of the content: what an approval's SHA-256 is computed over. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

export interface ReleaseCoordinates { platform: string; version: string; channel: string; releaseId?: string }

/** Whether the declaration describes this release (platform, version within range, channel). */
export function covers(c: DeclarationContent, r: ReleaseCoordinates): { covered: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const p = c.appliesTo.platforms.find((x) => x.platform === r.platform);
  if (!p) reasons.push(`The declaration does not cover ${r.platform}.`);
  else if (!parseSemver(r.version)) reasons.push(`Version "${r.version}" is not a semantic version, so coverage cannot be decided.`);
  else if (compareSemver(r.version, p.versions.from) < 0 || (p.versions.to !== null && compareSemver(r.version, p.versions.to) > 0)) reasons.push(`Version ${r.version} is outside the declared range ${p.versions.from}–${p.versions.to ?? "…"} for ${r.platform}.`);
  if (!(c.appliesTo.channels as string[]).includes(r.channel)) reasons.push(`The declaration does not cover the ${r.channel} channel.`);
  return { covered: reasons.length === 0, reasons };
}

/** What a new build adds that the declaration does not list (each addition requires renewed human review). */
export function inventoryChanges(declared: Inventory, detected: Partial<Inventory>): { added: { kind: keyof Inventory; value: string }[]; removed: { kind: keyof Inventory; value: string }[] } {
  const added: { kind: keyof Inventory; value: string }[] = [];
  const removed: { kind: keyof Inventory; value: string }[] = [];
  for (const kind of ["permissions", "networkHosts", "dependencies"] as const) {
    const norm = (s: string) => (kind === "networkHosts" ? s.toLowerCase() : s);
    const d = new Set(declared[kind].map(norm));
    const got = detected[kind];
    if (!got) continue;
    const g = new Set(got.map(norm));
    for (const v of g) if (!d.has(v)) added.push({ kind, value: v });
    for (const v of d) if (!g.has(v)) removed.push({ kind, value: v });
  }
  return { added, removed };
}

/** The topics still "unverified": outstanding compliance requirements for this declaration. */
export const unverifiedTopics = (c: DeclarationContent): TopicKey[] => TOPIC_KEYS.filter((k) => c.topics[k].classification === "unverified");

function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out));
  return out;
}

/** An empty declaration: every topic "unverified" (the honest starting point for a product nobody has audited yet). */
export function unverifiedDeclaration(productId: string, noticeId: string, platforms: AppliesTo["platforms"], channels: ReleaseChannel[]): DeclarationContent {
  const topics = Object.fromEntries(TOPIC_KEYS.map((k) => [k, { classification: "unverified", items: [], evidence: [] }])) as unknown as DeclarationContent["topics"];
  return {
    format: "hcg.privacy-declaration", formatVersion: 1, productId, declarationVersion: "0.1",
    appliesTo: { platforms, channels, releaseIds: [] }, controller: { kind: "hcg" }, privacyPolicy: { noticeId, version: null },
    topics, inventory: { permissions: [], networkHosts: [], dependencies: [] },
    verification: { lastVerified: null, method: "Not audited yet.", origin: "human" },
  };
}

export type DeclarationsValidation = { ok: true; document: DeclarationsDocument } | { ok: false; errors: string[] };

/**
 * Validates catalogue/privacy-declarations.json. `sha256` (node:crypto in scripts and the server) binds approved
 * entries to their content: an approved entry edited by hand no longer matches its approval and is refused.
 */
export function validateDeclarations(raw: unknown, products: { id: string }[], sha256: (s: string) => string): DeclarationsValidation {
  const parsed = DeclarationsDocument.safeParse(raw);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((i) => `privacy-declarations.json ${i.path.join(".")}: ${i.message}`) };
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const d of parsed.data.declarations) {
    const c = d.content;
    const where = `privacy-declarations.json ${c.productId} ${c.declarationVersion}`;
    if (seen.has(`${c.productId}@${c.declarationVersion}`)) errors.push(`${where}: duplicate declaration version.`);
    seen.add(`${c.productId}@${c.declarationVersion}`);
    if (!products.some((p) => p.id === c.productId)) errors.push(`${where}: "${c.productId}" is not a catalogue product.`);
    errors.push(...contentProblems(c, where));
    const approved = d.review.status === "approved" || d.review.status === "superseded";
    if (approved) {
      if (d.source.kind !== "hcg-store-privacy-approval") errors.push(`${where}: an approved declaration comes only from an approval in HCG Store (npm run privacy:sync), never by hand.`);
      if (!d.review.approval) errors.push(`${where}: approved without an approval record.`);
      else if (d.review.approval.contentSha256 !== sha256(canonicalJson(c))) errors.push(`${where}: the content differs from what was approved (contentSha256). Approved declarations are never edited by hand.`);
    } else {
      if (d.review.approval) errors.push(`${where}: only an approved declaration carries an approval.`);
      if (d.source.kind !== "prepared") errors.push(`${where}: a declaration that is not approved has source "prepared".`);
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, document: parsed.data };
}
