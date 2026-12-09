import { Link } from "react-router-dom";
import { productPrivacyPath } from "../privacy/registry";

/** The product's "Privacy Policy" link: the product's Privacy Centre page (/privacy/products/<slug>), which states the notice's and declaration's status. */
export function PrivacyPolicyLink({ slug, className = "text-link" }: { slug: string; className?: string }) {
  return (
    <Link to={productPrivacyPath(slug)} className={className} data-testid="product-privacy-link">
      Privacy Policy
    </Link>
  );
}
