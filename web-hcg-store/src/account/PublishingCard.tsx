import { Link } from "react-router-dom";
import { canAdminister, usePublishingAccess } from "../admin/publishing-access";
import { RetryNotice } from "../admin/RetryNotice";
import { usePublishingProducts } from "../admin/usePublishingProducts";
import { IconControl } from "../components/Icons";

const SHORTCUTS = [
  { to: "/control-center?tab=upload", label: "Upload application", detail: "New product, new version or another platform's file", needs: "submit" },
  { to: "/control-center?tab=upload&op=continue", label: "Drafts", detail: "Resume a draft and its interrupted uploads", needs: "submit" },
  { to: "/control-center?tab=releases", label: "Releases", detail: "Review, approve, publish and lifecycle", needs: null },
  { to: "/control-center?tab=products", label: "Products", detail: "Platforms, editions and current releases", needs: null },
] as const;

/**
 * Publishing shortcuts at the top of Account & Connections, for accounts HCG grants an HCG Store publishing or
 * administration permission (as HCG Store's server reports it). It never waits for the catalogue, and the products
 * list it shows is loaded with a time limit and a retry. Presentation only: every Control Center request is authorised
 * again on the server.
 */
export function PublishingCard() {
  const { state, retry } = usePublishingAccess();
  const admin = canAdminister(state);
  const products = usePublishingProducts("review", admin);
  if (state.status === "unavailable") {
    return (
      <section className="panel publishing-card" aria-labelledby="publishing-title">
        <h2 id="publishing-title" className="publishing-card__title"><IconControl /> Publishing</h2>
        <RetryNotice message={`Your HCG Store publishing permissions could not be checked: ${state.message}`} onRetry={retry} />
      </section>
    );
  }
  if (!admin) return null;
  const { me } = state;
  return (
    <section className="panel publishing-card" aria-labelledby="publishing-title" data-testid="publishing-card">
      <div className="publishing-card__head">
        <h2 id="publishing-title" className="publishing-card__title"><IconControl /> Publishing</h2>
        <Link to="/control-center" className="button button--primary button--small">Open Control Center</Link>
      </div>
      <p className="muted">
        HCG grants this account {[me.permissions.submit && "upload and submit", me.permissions.approve && "approve", me.permissions.publish && "publish"].filter(Boolean).join(", ")} in HCG Store.
        {me.publishingMode !== "enabled" && " This HCG Store accepts private uploads only: approval, publication and customer downloads are switched off."}
      </p>
      <ul className="publishing-card__shortcuts">
        {SHORTCUTS.filter((s) => !s.needs || me.permissions[s.needs]).map((s) => (
          <li key={s.to}>
            <Link to={s.to} className="publishing-shortcut">
              <span className="publishing-shortcut__label">{s.label}</span>
              <span className="publishing-shortcut__detail">{s.detail}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="publishing-card__products" aria-live="polite">
        {products.state.status === "error" ? (
          <RetryNotice message={products.state.message} onRetry={products.retry} />
        ) : products.state.status === "loading" ? (
          <p className="muted" role="status">Loading the products you can manage…</p>
        ) : products.state.products.length === 0 ? (
          <p className="muted">No product is available to this account yet. Create one with Upload application → Add new product.</p>
        ) : (
          <p className="fine">
            {products.state.products.length} product{products.state.products.length === 1 ? "" : "s"} you can manage:{" "}
            {products.state.products.slice(0, 6).map((p, i) => (
              <span key={p.id}>{i > 0 && ", "}<Link to={`/control-center?tab=products&product=${encodeURIComponent(p.id)}`}>{p.title}</Link>{p.source === "draft" && " (draft)"}</span>
            ))}
            {products.state.products.length > 6 && ` and ${products.state.products.length - 6} more`}.
          </p>
        )}
      </div>
    </section>
  );
}
