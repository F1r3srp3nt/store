/**
 * Legal document registry for HCG Store (mission STORE-LEGAL-001, legal/README.md).
 *
 *   npm run legal:registry          regenerate legal/registry.json and legal/REGISTRY.md
 *   npm run legal:check             fail if they are stale or any rule below is broken
 *
 * Inputs: legal/documents/<id>/<lang>.md (current texts), legal/archive/<id>/<lang>/<version>.md (superseded texts,
 * kept for historical retrieval), legal/seller.json (verified seller identity), legal/approvals.json (the founder's
 * approval records, mirroring the HCG ERP Legal Suite, which stays the system of record).
 *
 * This script never approves or publishes anything. It refuses a document that claims a state its approval record
 * does not prove, an approved text whose bytes changed (a new version is required, and the old text must be archived),
 * and a non-draft text that still contains [[FOUNDER: …]] / [[COUNSEL: …]] placeholders.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { z } from "zod";

export const LEGAL_REGISTRY_SCHEMA = "hcg.store-legal-registry/1";
export const LANGUAGES = ["en", "nb"] as const;
const PHASES = ["first-party-launch", "conditional", "before-third-party", "organisational"] as const;
const STATES = ["draft", "approved", "active", "archived"] as const;
const ACCEPTANCE = ["none", "notification", "checkout", "clickwrap", "signature"] as const;
const AUDIENCE = ["consumer", "developer", "organisation", "public"] as const;
const SEMVER = /^\d+\.\d+\.\d+$/;
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const FrontMatterSchema = z.strictObject({
  id: z.string().regex(ID),
  language: z.enum(LANGUAGES),
  title: z.string().min(3).max(160),
  version: z.string().regex(SEMVER),
  status: z.enum(STATES),
  phase: z.enum(PHASES),
  category: z.string().regex(ID),
  audience: z.enum(AUDIENCE),
  acceptance: z.enum(ACCEPTANCE),
  products: z.array(z.string().regex(/^[a-z0-9.-]+$/)).min(1),
  jurisdictions: z.array(z.string().regex(/^[A-Z]{2,3}$/)).min(1),
  summary: z.string().min(3).max(400),
});
export type FrontMatter = z.infer<typeof FrontMatterSchema>;

export const SellerSchema = z.strictObject({
  $comment: z.string().optional(),
  name: z.string().min(1),
  legalForm: z.strictObject({ code: z.string(), en: z.string(), nb: z.string() }),
  organisationNumber: z.string().regex(/^\d{9}$/),
  address: z.strictObject({ street: z.string(), postalCode: z.string(), city: z.string(), country: z.string().length(2) }),
  vatRegistered: z.boolean(),
  vatNumber: z.string().nullable(),
  verifiedAt: z.string().date(),
  source: z.string(),
  supportContact: z.string().nullable(),
  privacyContact: z.string().nullable(),
  securityContact: z.string().nullable(),
});

export const ApprovalSchema = z.strictObject({
  id: z.string().regex(ID),
  language: z.enum(LANGUAGES),
  version: z.string().regex(SEMVER),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  state: z.enum(["approved", "active", "archived"]),
  erpVersionId: z.string().min(1),
  approvedBy: z.string().min(1),
  approvedAt: z.string().datetime({ offset: true }),
  effectiveDate: z.string().date().nullable(),
  evidence: z.string().min(1),
  materialChange: z.boolean(),
  changeSummary: z.string().nullable(),
});
const ApprovalsSchema = z.strictObject({ $comment: z.string().optional(), approvals: z.array(ApprovalSchema) });

const PLACEHOLDER = /\[\[(FOUNDER|COUNSEL)\s*:/g;
const TRANSLATION_PENDING = /norsk versjon er ikke skrevet ennå|translation (?:is )?pending/i;

export function sha256(text: string): string {
  return createHash("sha256").update(text.replace(/\r\n/g, "\n"), "utf8").digest("hex");
}

/** Parses the `key: value` front matter the legal workspace uses (lists as `[a, b]`; `#` starts a comment). */
export function parseFrontMatter(text: string): { data: Record<string, unknown>; body: string } {
  const src = text.replace(/\r\n/g, "\n");
  if (!src.startsWith("---\n")) throw new Error("missing front matter");
  const end = src.indexOf("\n---\n", 4);
  if (end < 0) throw new Error("unterminated front matter");
  const data: Record<string, unknown> = {};
  for (const line of src.slice(4, end).split("\n")) {
    const stripped = line.replace(/\s+#.*$/, "").trimEnd();
    if (!stripped.trim()) continue;
    const m = /^([A-Za-z][A-Za-z0-9_]*):\s*(.*)$/.exec(stripped);
    if (!m) throw new Error(`bad front matter line: ${line}`);
    let v: unknown = m[2]!.trim();
    const s = v as string;
    if (s.startsWith("[") && s.endsWith("]")) v = s.slice(1, -1).split(",").map((x) => x.trim()).filter(Boolean);
    else if (/^".*"$/.test(s) || /^'.*'$/.test(s)) v = s.slice(1, -1);
    data[m[1]!] = v;
  }
  return { data, body: src.slice(end + 5) };
}

export interface Variant {
  language: (typeof LANGUAGES)[number];
  title: string;
  version: string;
  status: (typeof STATES)[number];
  sha256: string;
  path: string;
  placeholders: number;
  words: number;
  /** The text only says that this language version has not been written yet. */
  translationPending: boolean;
  effectiveDate: string | null;
  approval: { erpVersionId: string; approvedBy: string; approvedAt: string; evidence: string } | null;
  materialChange: boolean;
  changeSummary: string | null;
}
export interface RegistryDocument {
  id: string;
  phase: FrontMatter["phase"];
  category: string;
  audience: FrontMatter["audience"];
  acceptance: FrontMatter["acceptance"];
  products: string[];
  jurisdictions: string[];
  summary: string;
  variants: Variant[];
}

const cmpSemver = (a: string, b: string) => {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i]! !== pb[i]!) return pa[i]! - pb[i]!;
  return 0;
};

export function buildLegalRegistry(dir: string): { registry: unknown; markdown: string; problems: string[] } {
  const problems: string[] = [];
  const seller = SellerSchema.parse(JSON.parse(readFileSync(join(dir, "seller.json"), "utf8")));
  const approvalsFile = join(dir, "approvals.json");
  const approvals = existsSync(approvalsFile) ? ApprovalsSchema.parse(JSON.parse(readFileSync(approvalsFile, "utf8"))).approvals : [];
  const files: { path: string; archived: boolean }[] = [];
  const docsDir = join(dir, "documents");
  for (const id of existsSync(docsDir) ? readdirSync(docsDir).sort() : []) {
    for (const f of readdirSync(join(docsDir, id)).sort()) if (f.endsWith(".md")) files.push({ path: join(docsDir, id, f), archived: false });
  }
  const archDir = join(dir, "archive");
  for (const id of existsSync(archDir) ? readdirSync(archDir).sort() : []) {
    for (const lang of readdirSync(join(archDir, id)).sort()) {
      for (const f of readdirSync(join(archDir, id, lang)).sort()) if (f.endsWith(".md")) files.push({ path: join(archDir, id, lang, f), archived: true });
    }
  }

  const docs = new Map<string, RegistryDocument>();
  const seen = new Set<string>();
  for (const { path, archived } of files) {
    const rel = relative(dir, path).split("\\").join("/");
    const text = readFileSync(path, "utf8");
    let fm: FrontMatter;
    try {
      const parsed = parseFrontMatter(text);
      const r = FrontMatterSchema.safeParse(parsed.data);
      if (!r.success) {
        problems.push(`${rel}: invalid front matter: ${r.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
        continue;
      }
      fm = r.data;
      const parts = rel.split("/");
      if (parts[1] !== fm.id) problems.push(`${rel}: id "${fm.id}" does not match its directory`);
      if (!archived && parts[2] !== `${fm.language}.md`) problems.push(`${rel}: language "${fm.language}" does not match its file name`);
      if (archived && (parts[2] !== fm.language || parts[3] !== `${fm.version}.md`)) problems.push(`${rel}: archived text must live at archive/<id>/<lang>/<version>.md`);
      const key = `${fm.id}/${fm.language}/${fm.version}`;
      if (seen.has(key)) problems.push(`${rel}: duplicate ${key}`);
      seen.add(key);
      const hash = sha256(text);
      const placeholders = (parsed.body.match(PLACEHOLDER) ?? []).length;
      const approval = approvals.find((a) => a.id === fm.id && a.language === fm.language && a.version === fm.version) ?? null;
      if (fm.status !== "draft") {
        if (!approval) problems.push(`${rel}: status "${fm.status}" needs a founder approval record in approvals.json (HCG ERP Legal Suite version)`);
        else {
          if (approval.sha256 !== hash) problems.push(`${rel}: the approved text changed (hash differs from the approval). Publish a new version and archive this one; never change approved text in place.`);
          if (approval.state !== fm.status) problems.push(`${rel}: status "${fm.status}" differs from its approval record ("${approval.state}")`);
        }
        if (placeholders > 0) problems.push(`${rel}: ${placeholders} unresolved [[FOUNDER/COUNSEL]] placeholder(s) in a non-draft document`);
      }
      if (archived && fm.status !== "archived" && fm.status !== "draft") problems.push(`${rel}: archived texts must have status "archived" (or remain "draft" if never approved)`);
      const doc = docs.get(fm.id) ?? { id: fm.id, phase: fm.phase, category: fm.category, audience: fm.audience, acceptance: fm.acceptance, products: fm.products, jurisdictions: fm.jurisdictions, summary: fm.summary, variants: [] };
      if (!docs.has(fm.id)) docs.set(fm.id, doc);
      else if (!archived && (doc.phase !== fm.phase || doc.acceptance !== fm.acceptance || doc.audience !== fm.audience || doc.category !== fm.category || doc.products.join() !== fm.products.join() || doc.jurisdictions.join() !== fm.jurisdictions.join())) {
        problems.push(`${rel}: phase, category, audience, acceptance, products and jurisdictions must be the same in every language of "${fm.id}"`);
      }
      doc.variants.push({
        language: fm.language, title: fm.title, version: fm.version, status: fm.status, sha256: hash, path: rel, placeholders,
        words: parsed.body.split(/\s+/).filter(Boolean).length, translationPending: TRANSLATION_PENDING.test(parsed.body), effectiveDate: approval?.effectiveDate ?? null,
        approval: approval && approval.sha256 === hash ? { erpVersionId: approval.erpVersionId, approvedBy: approval.approvedBy, approvedAt: approval.approvedAt, evidence: approval.evidence } : null,
        materialChange: approval?.materialChange ?? false, changeSummary: approval?.changeSummary ?? null,
      });
    } catch (e) {
      problems.push(`${rel}: ${(e as Error).message}`);
    }
  }
  for (const a of approvals) {
    if (!seen.has(`${a.id}/${a.language}/${a.version}`)) problems.push(`approvals.json: ${a.id}/${a.language}/${a.version} has no text in documents/ or archive/ (historical texts must stay retrievable)`);
  }
  const list = [...docs.values()].sort((a, b) => a.id.localeCompare(b.id));
  for (const d of list) {
    d.variants.sort((a, b) => a.language.localeCompare(b.language) || cmpSemver(b.version, a.version));
    for (const lang of LANGUAGES) {
      const current = d.variants.filter((v) => v.language === lang && !v.path.startsWith("archive/"));
      if (current.length === 0) problems.push(`${d.id}: no current "${lang}" text (HCG Store documents are kept in English and Norwegian)`);
      if (current.length > 1) problems.push(`${d.id}: more than one current "${lang}" text`);
      if (d.phase === "first-party-launch" && current[0] && (current[0].words < 60 || current[0].translationPending)) problems.push(`${d.id}/${lang}: needed for the first-party launch, but the text is only a stub`);
      if (current[0]?.translationPending && current[0].status !== "draft") problems.push(`${d.id}/${lang}: a pending translation cannot leave draft`);
    }
    const active = d.variants.filter((v) => v.status === "active");
    for (const lang of LANGUAGES) if (active.filter((v) => v.language === lang).length > 1) problems.push(`${d.id}/${lang}: more than one active version`);
  }

  const registry = { $comment: "GENERATED by `npm run legal:registry` from legal/. Do not edit. Drafts are not in force.", schema: LEGAL_REGISTRY_SCHEMA, seller, documents: list };
  return { registry, markdown: renderMarkdown(list, seller), problems };
}

function renderMarkdown(docs: RegistryDocument[], seller: z.infer<typeof SellerSchema>): string {
  const out = [
    "# HCG Store legal document registry",
    "",
    "GENERATED by `npm run legal:registry`; do not edit. **Nothing listed as draft is in force.** Approval happens in the",
    "HCG ERP Legal Suite; `legal/approvals.json` mirrors it.",
    "",
    `Seller: ${seller.name} (${seller.legalForm.en}), org. no. ${seller.organisationNumber}, ${seller.address.street}, ${seller.address.postalCode} ${seller.address.city}. ` +
      `VAT registered: ${seller.vatRegistered ? "yes" : "no"} (verified ${seller.verifiedAt}, ${seller.source}).`,
    "",
  ];
  for (const phase of PHASES) {
    const ds = docs.filter((d) => d.phase === phase);
    if (!ds.length) continue;
    out.push(`## ${phase}`, "", "| Document | Lang | Version | State | Acceptance | Words | Placeholders | SHA-256 |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const d of ds) for (const v of d.variants) out.push(`| \`${d.id}\` ${v.title} | ${v.language} | ${v.version} | ${v.status}${v.translationPending ? " (translation pending)" : ""}${v.path.startsWith("archive/") ? " (archived text)" : ""} | ${d.acceptance} | ${v.words} | ${v.placeholders} | \`${v.sha256.slice(0, 16)}…\` |`);
    out.push("");
  }
  return out.join("\n");
}

const isMain = process.argv[1] && /legal-registry\.ts$/.test(process.argv[1]);
if (isMain) {
  const dir = join(process.cwd(), "legal");
  const check = process.argv.includes("--check");
  const { registry, markdown, problems } = buildLegalRegistry(dir);
  const json = `${JSON.stringify(registry, null, 2)}\n`;
  const md = `${markdown}\n`;
  if (check) {
    const stale = !existsSync(join(dir, "registry.json")) || readFileSync(join(dir, "registry.json"), "utf8") !== json || !existsSync(join(dir, "REGISTRY.md")) || readFileSync(join(dir, "REGISTRY.md"), "utf8") !== md;
    if (stale) problems.push("legal/registry.json or legal/REGISTRY.md is stale: run `npm run legal:registry`");
  } else {
    writeFileSync(join(dir, "registry.json"), json);
    writeFileSync(join(dir, "REGISTRY.md"), md);
  }
  for (const p of problems) console.error(`legal: ${p}`);
  if (problems.length) process.exit(1);
  console.log(`legal: ${(registry as { documents: unknown[] }).documents.length} documents ${check ? "checked" : "written"}`);
}
