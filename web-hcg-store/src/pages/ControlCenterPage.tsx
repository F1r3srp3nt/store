import { useLocation, useSearchParams } from "react-router-dom";
import { signInUrl } from "../account/api";
import { DevelopersPanel } from "../admin/DevelopersPanel";
import { PaymentProviderStudio } from "../admin/PaymentProviderStudio";
import { RepoIntegrationPanel } from "../admin/RepoIntegrationPanel";
import { ProductsPanel } from "../admin/ProductsPanel";
import { ProductPageEditor } from "../admin/ProductPageEditor";
import { confirmLeave } from "../admin/unsaved";
import { ReleasesPanel } from "../admin/ReleasesPanel";
import { UploadPanel, type Operation } from "../admin/UploadPanel";
import { RetryNotice } from "../admin/RetryNotice";
import { usePublishingAccess } from "../admin/publishing-access";
import { IconInfo, IconLock, IconShield } from "../components/Icons";
import { PageMeta } from "../components/PageMeta";

const TABS = [
  { id: "upload", label: "Upload application" },
  { id: "releases", label: "Releases" },
  { id: "products", label: "Products" },
  { id: "payments", label: "Payment provider" },
  { id: "repo", label: "HCG Repo integration" },
  { id: "developers", label: "Developers & sales" },
] as const;
type Tab = (typeof TABS)[number]["id"];

/**
 * HCG Store Control Center: uploads, release lifecycle and product drafts, for the people HCG grants HCG Store's
 * publishing, approval or publication permission. The page only shows controls; HCG Store authorises every request
 * on the server with HCG's central permissions (a hidden button or a changed page grants nothing).
 */
export function ControlCenterPage() {
  const { state: admin, retry } = usePublishingAccess();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS.find((t) => t.id === params.get("tab"))?.id ?? "upload") as Tab;
  const productId = params.get("product");
  // Deep links from the header, the Account page and other apps: ?tab=upload&op=continue (drafts), ?tab=releases&state=…
  const op = (["update", "new-product", "add-to-listed", "continue"] as const).find((x) => x === params.get("op")) ?? null;
  const releaseState = params.get("state");
  const view = params.get("view");
  // Leaving an editor with unsaved changes asks first (the editor registers the guard).
  const go = (next: Tab, extra: Record<string, string> = {}) => { if (confirmLeave()) setParams({ tab: next, ...extra }); };
  const editPage = (p: string) => go("products", { product: p, view: "page" });

  return (
    <>
      <PageMeta title="Control Center" description="HCG Store administration." noindex />
      <div className="page-width page-pad cc">
        <header className="page-head">
          <p className="eyebrow eyebrow--accent">HCG Store administration</p>
          <h1>Control Center</h1>
          <p className="page-head__lead">Upload, validate, synchronize and distribute. One authoritative HCG Store for the website, HCG Executable Maker and HCG Store Manager.</p>
        </header>

        {admin.status === "loading" ? (
          <p className="muted">Checking your HCG permissions…</p>
        ) : admin.status === "signed-out" ? (
          <div className="panel">
            <h2><IconLock className="inline-icon" /> Sign in to administer HCG Store</h2>
            <p>Use the HCG account HCG has granted HCG Store permissions to.</p>
            <a className="button button--primary" href={signInUrl(location.pathname + location.search)}>Sign in with HCG Connect</a>
          </div>
        ) : admin.status === "disabled" ? (
          <p className="notice" role="note"><IconInfo className="inline-icon" /> Publishing is not enabled on this HCG Store.</p>
        ) : admin.status === "unavailable" ? (
          <RetryNotice message={admin.message} onRetry={retry} />
        ) : !admin.me.administrator ? (
          <div className="panel" data-testid="not-authorised">
            <h2><IconShield className="inline-icon" /> Not authorised</h2>
            <p>
              HCG has not granted this account an HCG Store permission (<code>store.publish</code>, <code>store.release.approve</code> or{" "}
              <code>store.release.publish</code> on <code>hcg.store</code>). Purchases, product ownership and HCG roles never grant them.
            </p>
          </div>
        ) : (
          <>
            <div className="cc-status" aria-label="Your HCG Store permissions">
              <span className={`cc-chip ${admin.me.publishingMode === "enabled" ? "cc-chip--on" : "cc-chip--warn"}`}>
                {admin.me.publishingMode === "enabled" ? "Publishing enabled" : "Private uploads only"}
              </span>
              <span className={`cc-chip ${admin.me.permissions.submit ? "cc-chip--on" : ""}`}>Upload and submit {admin.me.permissions.submit ? "✓" : "—"}</span>
              <span className={`cc-chip ${admin.me.permissions.approve ? "cc-chip--on" : ""}`}>Approve {admin.me.permissions.approve ? "✓" : "—"}</span>
              <span className={`cc-chip ${admin.me.permissions.publish ? "cc-chip--on" : ""}`}>Publish {admin.me.permissions.publish ? "✓" : "—"}</span>
              <span className="cc-chip" title={admin.me.devicePolicy.note}>Device policy: off</span>
              <span className="cc-chip">{admin.me.email ?? "Signed in"}</span>
            </div>
            {admin.me.publishingMode !== "enabled" && (
              <p className="notice" role="note">
                <IconInfo className="inline-icon" /> This HCG Store accepts private uploads only. Approval, publication, supersede, restore and every customer
                download stay switched off until they are separately approved.
              </p>
            )}
            <nav className="cc-tabs" role="tablist" aria-label="Control Center">
              {TABS.map((t) => (
                <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`cc-tab${tab === t.id ? " is-active" : ""}`} onClick={() => go(t.id, productId ? { product: productId } : {})}>
                  {t.label}
                </button>
              ))}
            </nav>
            <div role="tabpanel">
              {tab === "upload" ? (
                <UploadPanel key={op ?? "default"} me={admin.me} productId={productId} initialOp={op as Operation | null} onOpenReleases={(p) => go("releases", p ? { product: p } : {})} />
              ) : tab === "releases" ? (
                <ReleasesPanel key={releaseState ?? "all"} me={admin.me} productId={productId} initialState={releaseState} onProduct={(p) => go("releases", p ? { product: p } : {})} onEditPage={editPage} />
              ) : tab === "payments" ? (
                <PaymentProviderStudio />
              ) : tab === "repo" ? (
                <RepoIntegrationPanel />
              ) : tab === "developers" ? (
                <DevelopersPanel />
              ) : view === "page" && productId ? (
                <ProductPageEditor key={productId} productId={productId} onBack={() => go("products", { product: productId })} onReleases={(p) => go("releases", { product: p })} />
              ) : (
                <ProductsPanel me={admin.me} productId={productId} onSelect={(p) => go("products", p ? { product: p } : {})} onUpload={(p) => go("upload", { product: p })} onReleases={(p) => go("releases", { product: p })} onEditPage={editPage} />
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}
