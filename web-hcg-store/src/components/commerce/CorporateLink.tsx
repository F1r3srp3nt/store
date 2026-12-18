import type { Catalogue } from "../../domain/catalogue";
import type { Product } from "../../domain/schema";
import { resolveStorefront } from "../../storefront/config";
import { IconExternal } from "../Icons";

/**
 * The contextual link from a flagship product to its page on Hakmi Capital Group's corporate site (catalogue/
 * storefront.json `flagship.corporate`). Shown only for the configured flagship product.
 */
export function CorporateLink({ catalogue, product, className }: { catalogue: Catalogue; product: Pick<Product, "id">; className?: string }) {
  const f = resolveStorefront(catalogue).flagship;
  if (!f || f.product.id !== product.id || !f.corporate) return null;
  return (
    <a className={`text-link${className ? ` ${className}` : ""}`} href={f.corporate.href} rel="noopener">
      {f.corporate.label} <IconExternal />
    </a>
  );
}
