/**
 * TEST ONLY. Stands in for the Payment Provider Studio in test environments that run HCG Store's server code (this
 * repository's harnesses, HCG Repo's commercial TEST environment `tools/commercial-test/store-test-server.mts`).
 *
 * - The provider profile: available ("public" when HCG_STORE_SILEO_PUBLIC_APPROVED=founder-approved is set for the
 *   TEST server, else "internal"), TEST payments, the given repositories associated.
 * - One active distribution channel per catalogue edition that declares a Debian package identifier: "paid" when the
 *   edition has offers approved for sale or is not free, otherwise "account" (free with an HCG account). Architectures
 *   come from the edition's approved catalogue files (iphoneos-arm64 when none is declared).
 *
 * Refused outside test mode: production providers are configured by a person in the Studio, with an audit entry.
 */
import type { StoreApp } from "../src/app";
import { ARCHITECTURES } from "../src/commerce";
import { offersFor } from "../src/registry";

export function provisionTestProvider(app: StoreApp, opts: { repositories: string[]; availability?: "internal" | "public"; operator?: string }) {
  const { cfg, registry } = app.deps;
  if (cfg.mode !== "test") throw new Error("provisionTestProvider is for test mode only.");
  if (!opts.repositories.length) throw new Error("Give at least one repository (the APT source URL package managers send as `repo`).");
  const who = opts.operator ?? "test-provisioning";
  const c = app.commerce;
  const cur = c.profile();
  c.updateProfile(who, { ...cur.value, availability: opts.availability ?? (cfg.sileo.publicApproved ? "public" : "internal"), paymentMode: "test", repositories: opts.repositories }, cur.revision);
  const created: string[] = [];
  for (const product of registry.catalogue.products) {
    for (const edition of product.editions) {
      for (const id of edition.identifiers.filter((i) => i.kind === "debian-package").map((i) => i.value)) {
        const sold = offersFor(registry, product, edition.id).length > 0;
        const declared = registry.catalogue.releases
          .filter((r) => r.productId === product.id)
          .flatMap((r) => r.artifacts.filter((a) => a.editionId === edition.id).flatMap((a) => a.architectures))
          .filter((a): a is (typeof ARCHITECTURES)[number] => (ARCHITECTURES as readonly string[]).includes(a));
        const reviewed = registry.jailbreakPackages?.find((x) => x.package === id);
        const existing = c.channel(id);
        c.upsertChannel(who, id, {
          productId: product.id,
          editionId: edition.id,
          status: "active",
          access: reviewed ? reviewed.entitlement : sold || edition.pricingModel !== "free" ? "paid" : "account",
          architectures: reviewed ? reviewed.architectures : declared.length ? [...new Set(declared)] : ["iphoneos-arm64"],
          minIos: null,
          maxIos: null,
          updatePolicy: "all-updates",
          repository: opts.repositories[0]!,
          ...(existing ? { revision: existing.revision } : {}),
        });
        created.push(id);
      }
    }
  }
  return { profile: c.effective(), channels: created };
}
