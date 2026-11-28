/**
 * Jailbreak Packages distribution channel (catalogue/jailbreak-packages.json): the reviewed, stable association of each
 * Debian package HCG distributes through HCG Repo with its HCG Store product and edition, its entitlement policy, the
 * architectures it is built for, and, once a person has approved one, the exact release and artifact (by SHA-256) that
 * package managers may receive.
 *
 * Public by design: no price, no account data, no download location. Prices stay in HCG Store's offers; the
 * operational state (active, suspended, associated repository, update policy) is set in the Payment Provider Studio and
 * must agree with this file.
 */
import { z } from "zod";
import type { Catalogue } from "./catalogue";

export const ENTITLEMENT_POLICIES = {
  free: "Free: public in HCG Repo, no account; never delivered through the payment provider",
  account: "Free with an HCG account: delivered by HCG Store after sign-in",
  paid: "Paid: delivered by HCG Store to accounts HCG has entitled (purchase, licence, Founder/Owner)",
} as const;
export type EntitlementPolicy = keyof typeof ENTITLEMENT_POLICIES;

const kebab = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export const JailbreakPackageSchema = z.strictObject({
  /** The Debian `Package` field, exactly as in the .deb's control file. */
  package: z.string().regex(/^[a-z0-9][a-z0-9.+-]{1,127}$/),
  productId: kebab,
  editionId: kebab,
  entitlement: z.enum(["free", "account", "paid"]),
  architectures: z.array(z.enum(["iphoneos-arm", "iphoneos-arm64", "iphoneos-arm64e"])).min(1),
  /**
   * The approved build package managers may receive, pinned by SHA-256 (HCG Repo pins the same hash in its index).
   * Null: whatever release HCG Store has approved and made current for the edition. `releaseId` is either a catalogue
   * release or an HCG Store published release (rel-…).
   */
  approved: z
    .strictObject({
      version: z.string().regex(/^[A-Za-z0-9.+~:-]{1,64}$/),
      releaseId: z.string().regex(/^[a-z0-9][a-z0-9-]{2,80}$/),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      approvedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    })
    .nullable(),
  /** Why this association exists, in plain words (source of the decision). */
  note: z.string().trim().min(10).max(500),
});
export type JailbreakPackage = z.infer<typeof JailbreakPackageSchema>;

export const JailbreakPackagesSchema = z.strictObject({
  $comment: z.string().optional(),
  packages: z.array(JailbreakPackageSchema),
});

/** Cross-checks against the catalogue: the product, the edition, its declared package identifier and its pricing. */
export function validateJailbreakPackages(catalogue: Catalogue, raw: unknown): { ok: true; packages: JailbreakPackage[] } | { ok: false; errors: string[] } {
  const parsed = JailbreakPackagesSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((i) => `jailbreak-packages.json ${i.path.join(".")}: ${i.message}`) };
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const p of parsed.data.packages) {
    const where = `jailbreak-packages.json "${p.package}"`;
    if (seen.has(p.package)) errors.push(`${where}: listed twice.`);
    seen.add(p.package);
    const product = catalogue.products.find((x) => x.id === p.productId);
    if (!product) {
      errors.push(`${where}: unknown product "${p.productId}".`);
      continue;
    }
    const edition = product.editions.find((e) => e.id === p.editionId);
    if (!edition) {
      errors.push(`${where}: "${p.productId}" has no edition "${p.editionId}".`);
      continue;
    }
    if (!edition.identifiers.some((i) => i.kind === "debian-package" && i.value === p.package)) {
      errors.push(`${where}: edition "${p.productId}/${p.editionId}" does not declare debian-package "${p.package}".`);
    }
    if (edition.channel !== "jailbreak-package") errors.push(`${where}: edition "${p.productId}/${p.editionId}" is not a jailbreak-package edition.`);
    if (p.entitlement === "paid" && edition.pricingModel === "free") errors.push(`${where}: the edition is free, so it cannot be paid.`);
    if (p.entitlement !== "paid" && (edition.pricingModel === "paid" || edition.pricingModel === "subscription")) errors.push(`${where}: the edition is ${edition.pricingModel}, so the entitlement must be "paid".`);
    if (p.approved) {
      const rel = catalogue.releases.find((r) => r.id === p.approved!.releaseId);
      if (rel) {
        if (rel.productId !== p.productId) errors.push(`${where}: release "${rel.id}" belongs to another product.`);
        const file = rel.artifacts.find((a) => a.sha256 === p.approved!.sha256);
        if (!file) errors.push(`${where}: release "${rel.id}" has no file with SHA-256 ${p.approved.sha256}.`);
      } else if (!p.approved.releaseId.startsWith("rel-")) {
        errors.push(`${where}: unknown release "${p.approved.releaseId}" (a catalogue release, or an HCG Store published release rel-…).`);
      }
    }
  }
  // Every declared jailbreak package should be listed, so nothing commercial is left without a policy.
  for (const product of catalogue.products) {
    for (const e of product.editions) {
      for (const id of e.identifiers.filter((i) => i.kind === "debian-package").map((i) => i.value)) {
        if (!seen.has(id)) errors.push(`jailbreak-packages.json: "${product.id}/${e.id}" declares debian-package "${id}" but has no entry (add one with its entitlement policy).`);
      }
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, packages: parsed.data.packages };
}
