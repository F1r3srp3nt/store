import { Link } from "react-router-dom";
import { canAdminister, usePublishingAccess } from "../admin/publishing-access";
import { RetryNotice } from "../admin/RetryNotice";
import { IconControl } from "../components/Icons";

const SECTIONS = [
  { to: "/control-center", label: "Overview", detail: "Pending approvals, drafts, recent releases and failures" },
  { to: "/control-center/products", label: "Products", detail: "Catalogue and product page editing" },
  { to: "/control-center/review", label: "Review queue", detail: "Approval and publication" },
  { to: "/control-center/system", label: "System status", detail: "Integrations, storage and backups" },
] as const;

/**
 * "Store administration" at the top of Account & Connections. The only entry to the Control Center on the site (the
 * public storefront header has none), shown only when HCG Store's server reports that HCG grants this account HCG
 * Store's central administration permission. Product ownership, purchases, all-features access and publishing
 * permissions alone never show it. Presentation only: the server authorises every administration request again.
 */
export function StoreAdministrationCard() {
  const { state, retry } = usePublishingAccess();
  if (state.status === "unavailable") {
    return (
      <section className="panel admin-card" aria-labelledby="admin-card-title">
        <h2 id="admin-card-title" className="admin-card__title"><IconControl /> Store administration</h2>
        <RetryNotice message={`Your HCG Store administration permission could not be checked: ${state.message}`} onRetry={retry} />
      </section>
    );
  }
  if (!canAdminister(state)) return null;
  const { me } = state;
  const actions = [me.permissions.submit && "upload and submit", me.permissions.approve && "approve", me.permissions.publish && "publish", me.permissions.offers && "offers and prices"].filter(Boolean);
  return (
    <section className="panel admin-card" aria-labelledby="admin-card-title" data-testid="store-admin-card">
      <div className="admin-card__head">
        <div>
          <p className="eyebrow eyebrow--accent">Administrators only</p>
          <h2 id="admin-card-title" className="admin-card__title"><IconControl /> Store administration</h2>
        </div>
        <Link to="/control-center" className="button button--primary" data-testid="open-control-center">Open Control Center</Link>
      </div>
      <p className="muted">
        HCG grants this account HCG Store administration{actions.length ? `, with permission to ${actions.join(", ")}` : " (no publishing action permission)"}.
        {me.publishingMode !== "enabled" && " This HCG Store accepts private uploads only: approval, publication and customer downloads are switched off."}
      </p>
      <ul className="admin-card__links">
        {SECTIONS.map((s) => (
          <li key={s.to}>
            <Link to={s.to} className="publishing-shortcut">
              <span className="publishing-shortcut__label">{s.label}</span>
              <span className="publishing-shortcut__detail">{s.detail}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
