import { createContext, useCallback, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useAccount } from "../account/account-context";
import { signInUrl } from "../account/api";
import { DevelopersPanel } from "../admin/DevelopersPanel";
import { FounderStatusPanel } from "../admin/FounderStatusPanel";
import { PaymentProviderStudio } from "../admin/PaymentProviderStudio";
import { RepoIntegrationPanel } from "../admin/RepoIntegrationPanel";
import { ProductsPanel } from "../admin/ProductsPanel";
import { ProductPageEditor } from "../admin/ProductPageEditor";
import { confirmLeave } from "../admin/unsaved";
import { ReleasesPanel } from "../admin/ReleasesPanel";
import { UploadPanel, type Operation } from "../admin/UploadPanel";
import { RetryNotice } from "../admin/RetryNotice";
import { PublishingAccessProvider, usePublishingAccess } from "../admin/publishing-access";
import type { Me } from "../admin/admin-api";
import { PUBLISHING_TIMEOUT_MS, withTimeout } from "../admin/bounded";
import { usePublishingProducts } from "../admin/usePublishingProducts";
import { workspaceApi, type AuditEntry, type MediaAsset, type Overview, type OverviewRelease, type StatusCheck } from "../admin/workspace-api";
import { IconArrowLeft, IconClose, IconInfo, IconLock, IconMenu, IconShield } from "../components/Icons";
import { PageMeta } from "../components/PageMeta";
import { RouteFocus } from "../components/RouteFocus";
import { runtimeConfig } from "../config/runtime";
import { assetUrl } from "../lib/format";
import { ThemeProvider, useThemeId } from "../theme/ThemeContext";
import { ThemeMenu } from "../theme/ThemeMenu";

const ROOT = "/control-center";
const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const when = (ms: number | null) => (ms ? new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "—");
const enc = encodeURIComponent;

/** Sidebar sections. `needs` hides a section whose every action needs an action permission the account lacks. */
const NAV: { group: string; items: { to: string; label: string; end?: boolean; badge?: keyof Overview["counts"]; testid: string }[] }[] = [
  { group: "Workspace", items: [
    { to: ROOT, label: "Overview", end: true, testid: "nav-overview" },
    { to: `${ROOT}/products`, label: "Products", testid: "nav-products" },
    { to: `${ROOT}/media`, label: "Media", testid: "nav-media" },
    { to: `${ROOT}/releases`, label: "Releases", testid: "nav-releases" },
    { to: `${ROOT}/review`, label: "Review queue", badge: "awaitingApproval", testid: "nav-review" },
    { to: `${ROOT}/activity`, label: "Activity", testid: "nav-activity" },
    { to: `${ROOT}/system`, label: "System status", badge: "failures", testid: "nav-system" },
  ] },
  { group: "Commerce", items: [
    { to: `${ROOT}/payments`, label: "Payment provider", testid: "nav-payments" },
    { to: `${ROOT}/repo`, label: "HCG Repo integration", testid: "nav-repo" },
    { to: `${ROOT}/developers`, label: "Developers & sales", testid: "nav-developers" },
  ] },
];

/** Old `?tab=` links (Account page, other apps, bookmarks) open the matching section. */
function legacyTarget(params: URLSearchParams): string | null {
  const tab = params.get("tab");
  if (!tab) return null;
  const product = params.get("product");
  const q = (o: Record<string, string | null>) => {
    const s = new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1])).toString();
    return s ? `?${s}` : "";
  };
  switch (tab) {
    case "upload": return `${ROOT}/releases/upload${q({ product, op: params.get("op") })}`;
    case "releases": return `${ROOT}/releases${q({ product, state: params.get("state") })}`;
    case "products": return product ? `${ROOT}/products/${enc(product)}${params.get("view") === "page" ? "/page" : ""}` : `${ROOT}/products`;
    case "payments": case "repo": case "developers": return `${ROOT}/${tab}`;
    default: return ROOT;
  }
}

type OverviewCtx = { overview: Overview | null; error: string | null; reload: () => void };
const OverviewContext = createContext<OverviewCtx>({ overview: null, error: null, reload: () => undefined });

/**
 * HCG Store administration (the Control Center): a separate workspace for HCG Store administrators, outside the public
 * storefront. It opens only for accounts HCG grants HCG Store's central administration permission; product ownership,
 * purchases, all-features access and publishing permissions alone never open it. Inside it, each action still needs its
 * own permission (submit, approve, publish, offers). The page only shows controls: the server authorises every request.
 */
export function ControlCenterPage() {
  return (
    <ThemeProvider>
      <PublishingAccessProvider>
        <AdminShell />
      </PublishingAccessProvider>
    </ThemeProvider>
  );
}

function AdminShell() {
  const { state: access, retry } = usePublishingAccess();
  const location = useLocation();
  const [params] = useSearchParams();
  const legacy = location.pathname.replace(/\/$/, "") === ROOT ? legacyTarget(params) : null;
  if (legacy) return <Navigate to={legacy} replace />;

  const gate = (body: ReactNode) => (
    <>
      <AdminTopBar />
      <main id="main" tabIndex={-1} className="adm-gate">{body}</main>
    </>
  );
  if (access.status === "loading") return gate(<p className="muted" role="status">Checking your HCG Store administration permission…</p>);
  if (access.status === "signed-out") {
    return gate(
      <div className="panel">
        <h1><IconLock className="inline-icon" /> Sign in to HCG Store administration</h1>
        <p>Use the HCG account HCG has granted HCG Store administration to.</p>
        <a className="button button--primary" href={signInUrl(location.pathname + location.search)}>Sign in with HCG Connect</a>
      </div>,
    );
  }
  if (access.status === "disabled") return gate(<p className="notice" role="note"><IconInfo className="inline-icon" /> Publishing and administration are not enabled on this HCG Store.</p>);
  if (access.status === "unavailable") return gate(<RetryNotice message={access.message} onRetry={retry} />);
  if (!access.me.administrator) return gate(<NotAdministrator me={access.me} />);
  return <Workspace me={access.me} />;
}

function NotAdministrator({ me }: { me: Me }) {
  const publisher = me.permissions.submit || me.permissions.approve || me.permissions.publish;
  return (
    <div className="panel" data-testid="not-authorised">
      <h1><IconShield className="inline-icon" /> HCG Store administration is for administrators</h1>
      <p>
        HCG has not granted this account HCG Store administration
        {me.adminPermission ? <> (<code>{me.adminPermission}</code> on <code>hcg.store</code>)</> : " (this HCG Store has no administration permission configured)"}.
        Product ownership, purchases, all-features access and publishing permissions do not grant it.
      </p>
      {publisher && (
        <p className="fine" data-testid="publisher-note">
          This account holds HCG Store publishing permissions. Submitting releases from HCG Executable Maker and HCG Store Manager keeps working with
          those permissions; it does not need administration.
        </p>
      )}
      <Link className="button button--ghost button--small" to="/account">Back to Account</Link>
    </div>
  );
}

function AdminTopBar({ onMenu, menuOpen, menuId }: { onMenu?: () => void; menuOpen?: boolean; menuId?: string }) {
  const variant = useThemeId() === "frost" ? "light" : "dark";
  const { state } = useAccount();
  const who = state.status === "signed-in" ? state.profile?.displayName ?? state.user.name ?? state.user.email ?? "Signed in" : null;
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      {runtimeConfig.deployment.fixtureMode && (
        <div className="fixture-banner" role="note"><strong>Test fixture data.</strong> The products and releases shown in this build are not real HCG software.</div>
      )}
      <header className="adm-top">
        {onMenu && (
          <button type="button" className="tool-button adm-top__menu" aria-expanded={menuOpen} aria-controls={menuId} onClick={onMenu} data-testid="admin-menu-toggle">
            {menuOpen ? <IconClose /> : <IconMenu />}
            <span className="visually-hidden">{menuOpen ? "Close administration menu" : "Open administration menu"}</span>
          </button>
        )}
        <div className="adm-top__brand">
          {/* The official HCG STORE wordmark the storefront uses (docs/ASSETS.md), transparent, in its own proportions. */}
          <Link to={ROOT} className="adm-top__logo-link" data-testid="admin-logo-link">
            <img
              className="adm-top__logo"
              src={assetUrl(`brand/hcg-store-wordmark-${variant}-720.webp`)}
              srcSet={`${assetUrl(`brand/hcg-store-wordmark-${variant}-720.webp`)} 720w, ${assetUrl(`brand/hcg-store-wordmark-${variant}-1440.webp`)} 1440w`}
              sizes="(max-width: 560px) 128px, 168px"
              width={1440}
              height={variant === "light" ? 276 : 282}
              alt="HCG Store"
              decoding="async"
              data-testid="admin-logo"
            />
          </Link>
          <span className="adm-top__tag">Administration</span>
        </div>
        <div className="adm-top__tools">
          <ThemeMenu />
          {who && <span className="adm-top__who" title={`Signed in as ${who}`}>{who}</span>}
          <Link to="/account" className="button button--ghost button--small adm-top__back"><IconArrowLeft /> <span>Back to store</span></Link>
        </div>
      </header>
    </>
  );
}

function Workspace({ me }: { me: Me }) {
  const location = useLocation();
  const drawerId = useId();
  const [open, setOpen] = useState(false);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    document.documentElement.classList.add("sheet-open");
    return () => { window.removeEventListener("keydown", onKey); document.documentElement.classList.remove("sheet-open"); };
  }, [open]);
  // Counts for the sidebar and the Overview, refreshed on every section change.
  useEffect(() => {
    let live = true;
    withTimeout(workspaceApi.overview(), PUBLISHING_TIMEOUT_MS, "HCG Store did not answer in time while loading the overview.")
      .then((o) => { if (live) { setOverview(o); setError(null); } })
      .catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [location.pathname, attempt]);

  return (
    <OverviewContext.Provider value={{ overview, error, reload }}>
      <RouteFocus targetId="main" />
      <AdminTopBar onMenu={() => setOpen((o) => !o)} menuOpen={open} menuId={drawerId} />
      <div className={`adm${open ? " is-drawer-open" : ""}`}>
        <aside id={drawerId} className="adm-side" aria-label="Administration sections" data-testid="admin-sidebar">
          <button type="button" className="tool-button adm-side__close" onClick={() => setOpen(false)} data-testid="admin-menu-close">
            <IconClose /><span className="visually-hidden">Close administration menu</span>
          </button>
          <nav aria-label="Administration">
            {NAV.map((g) => (
              <div key={g.group} className="adm-side__group">
                <p className="adm-side__label">{g.group}</p>
                <ul>
                  {g.items.map((i) => {
                    const n = i.badge && overview ? overview.counts[i.badge] : 0;
                    return (
                      <li key={i.to}>
                        <NavLink to={i.to} end={i.end} className="adm-side__link" data-testid={i.testid}>
                          <span>{i.label}</span>
                          {n > 0 && <span className={`adm-badge${i.badge === "failures" ? " adm-badge--warn" : ""}`} aria-label={`${n} waiting`}>{n}</span>}
                        </NavLink>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
          <div className="adm-side__perm" aria-label="Your action permissions">
            <p className="adm-side__label">Your action permissions</p>
            <ul className="adm-perms">
              {([["submit", "Upload and submit"], ["approve", "Approve"], ["publish", "Publish"], ["offers", "Offers and prices"]] as const).map(([k, label]) => (
                <li key={k} className={me.permissions[k] ? "is-on" : ""}>{label} {me.permissions[k] ? "✓" : "—"}</li>
              ))}
            </ul>
          </div>
        </aside>
        <button type="button" className="adm-scrim" aria-hidden="true" tabIndex={-1} onClick={() => setOpen(false)} />
        <main id="main" tabIndex={-1} className="adm-main">
          {me.publishingMode !== "enabled" && (
            <p className="notice" role="note">
              <IconInfo className="inline-icon" /> This HCG Store accepts private uploads only. Approval, publication, supersede, restore and every customer
              download stay switched off until they are separately approved.
            </p>
          )}
          <Routes>
            <Route index element={<OverviewSection me={me} />} />
            <Route path="products" element={<ProductsSection me={me} />} />
            <Route path="products/:productId" element={<ProductsSection me={me} />} />
            <Route path="products/:productId/page" element={<PageEditorSection />} />
            <Route path="media" element={<MediaSection />} />
            <Route path="releases" element={<ReleasesSection me={me} />} />
            <Route path="releases/upload" element={<UploadSection me={me} />} />
            <Route path="review" element={<ReviewSection me={me} />} />
            <Route path="activity" element={<ActivitySection />} />
            <Route path="system" element={<SystemSection />} />
            <Route path="payments" element={<AdminPage title="Payment provider" crumbs={[["Commerce", null]]}><PaymentProviderStudio /></AdminPage>} />
            <Route path="repo" element={<AdminPage title="HCG Repo integration" crumbs={[["Commerce", null]]}><RepoIntegrationPanel /></AdminPage>} />
            <Route path="developers" element={<AdminPage title="Developers & sales" crumbs={[["Commerce", null]]}><DevelopersPanel /></AdminPage>} />
            <Route path="*" element={<AdminPage title="Not found"><p>This administration page does not exist. <Link to={ROOT}>Open the overview</Link>.</p></AdminPage>} />
          </Routes>
        </main>
      </div>
    </OverviewContext.Provider>
  );
}

/** Page frame: breadcrumbs, title, lead and actions. */
function AdminPage({ title, crumbs = [], lead, actions, children }: { title: string; crumbs?: [string, string | null][]; lead?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <>
      <PageMeta title={`${title} · Store administration`} description="HCG Store administration." noindex />
      <nav className="adm-crumbs" aria-label="Breadcrumb">
        <ol>
          <li><Link to={ROOT}>Store administration</Link></li>
          {crumbs.map(([label, to]) => <li key={label}>{to ? <Link to={to}>{label}</Link> : <span>{label}</span>}</li>)}
          <li aria-current="page"><span>{title}</span></li>
        </ol>
      </nav>
      <header className="adm-head">
        <div>
          <h1>{title}</h1>
          {lead && <p className="adm-head__lead">{lead}</p>}
        </div>
        {actions && <div className="adm-head__actions">{actions}</div>}
      </header>
      {children}
    </>
  );
}

/** navigate() for the panels: asks first when an editor has unsaved changes. */
function useGo() {
  const navigate = useNavigate();
  return useCallback((to: string) => { if (confirmLeave()) navigate(to); }, [navigate]);
}

function useProductTitle(productId: string | undefined) {
  const { products } = usePublishingProducts("review", !!productId);
  return productId ? products?.find((p) => p.id === productId)?.title ?? productId : null;
}

/* ---------------- Overview ---------------- */

function OverviewSection({ me }: { me: Me }) {
  const { overview: o, error, reload } = useContext(OverviewContext);
  return (
    <AdminPage title="Overview" lead="What needs attention in HCG Store now. Every figure is read from this HCG Store's own records.">
      {error && !o ? <RetryNotice message={error} onRetry={reload} /> : !o ? <p className="muted" role="status">Loading the overview…</p> : (
        <div className="cc-stack" data-testid="admin-overview">
          <section className="panel" aria-labelledby="ov-failures">
            <h2 id="ov-failures">Actionable failures</h2>
            {o.failures.length === 0 ? (
              <p className="muted" data-testid="no-failures">None found. Checked: refused files in open releases, the publishing audit chain, and the age and completeness of the newest backup.</p>
            ) : (
              <ul className="adm-alerts">{o.failures.map((f, i) => (
                <li key={i} className="adm-alert"><span>{f.message}</span>{f.link && <Link className="button button--ghost button--small" to={f.link}>Open</Link>}</li>
              ))}</ul>
            )}
          </section>
          <FounderStatusPanel />
          <div className="adm-tiles">
            <Tile to={`${ROOT}/review`} n={o.counts.awaitingApproval} label="Awaiting approval" testid="tile-approval" />
            <Tile to={`${ROOT}/review?queue=publication`} n={o.counts.awaitingPublication} label="Approved, awaiting publication" testid="tile-publication" />
            <Tile to={`${ROOT}/releases?state=draft`} n={o.counts.drafts} label="Release drafts" testid="tile-drafts" />
            <Tile to={`${ROOT}/products`} n={o.counts.pageDrafts} label="Product page drafts" testid="tile-page-drafts" />
          </div>
          <div className="adm-cols">
            <section className="panel">
              <h2>Pending approvals</h2>
              <ReleaseList rows={o.awaitingApproval.slice(0, 6)} empty="No release is waiting for approval." stamp={(r) => `submitted ${when(r.submittedAt)}`} />
              {me.permissions.approve ? null : <p className="fine">Approving needs HCG's approval permission, which this account does not hold.</p>}
            </section>
            <section className="panel">
              <h2>Product page drafts</h2>
              {o.pageDrafts.length === 0 ? <p className="muted">No unpublished product page draft.</p> : (
                <ul className="adm-rows">{o.pageDrafts.map((d) => (
                  <li key={d.productId}><Link to={`${ROOT}/products/${enc(d.productId)}/page`}>{d.productTitle}</Link><span className="fine">draft {d.draftRevision} · {when(d.updatedAt)}{d.updatedBy ? ` · ${d.updatedBy}` : ""}</span></li>
                ))}</ul>
              )}
            </section>
            <section className="panel">
              <h2>Release drafts</h2>
              <ReleaseList rows={o.drafts} empty="No release draft." stamp={(r) => `updated ${when(r.updatedAt)}`} />
            </section>
            <section className="panel">
              <h2>Recent releases</h2>
              <ReleaseList rows={o.recent} empty="Nothing has been published from HCG Store yet." stamp={(r) => `published ${when(r.publishedAt)}`} />
            </section>
          </div>
        </div>
      )}
    </AdminPage>
  );
}

function Tile({ to, n, label, testid }: { to: string; n: number; label: string; testid: string }) {
  return (
    <Link to={to} className="adm-tile" data-testid={testid}>
      <span className="adm-tile__n">{n}</span>
      <span className="adm-tile__label">{label}</span>
    </Link>
  );
}

function ReleaseList({ rows, empty, stamp }: { rows: OverviewRelease[]; empty: string; stamp: (r: OverviewRelease) => string }) {
  if (rows.length === 0) return <p className="muted">{empty}</p>;
  return (
    <ul className="adm-rows">{rows.map((r) => (
      <li key={r.id}>
        <Link to={`${ROOT}/releases?product=${enc(r.productId)}`}>{r.productTitle} {r.version} <span className="fine">build {r.build} · {r.channel}</span></Link>
        <span className="fine">{stamp(r)}{r.createdBy ? ` · by ${r.createdBy}` : ""}</span>
      </li>
    ))}</ul>
  );
}

/* ---------------- Products ---------------- */

function ProductsSection({ me }: { me: Me }) {
  const { productId } = useParams();
  const go = useGo();
  const title = useProductTitle(productId);
  return (
    <AdminPage title={productId ? title ?? productId : "Products"} crumbs={productId ? [["Products", `${ROOT}/products`]] : []}
      lead={productId ? undefined : "Search the catalogue and HCG Store's draft products. Listed products come from HCG's catalogue; HCG ERP is the source of truth."}>
      <ProductsPanel me={me} productId={productId ?? null}
        onSelect={(p) => go(p ? `${ROOT}/products/${enc(p)}` : `${ROOT}/products`)}
        onUpload={(p) => go(`${ROOT}/releases/upload?product=${enc(p)}`)}
        onReleases={(p) => go(`${ROOT}/releases?product=${enc(p)}`)}
        onEditPage={(p) => go(`${ROOT}/products/${enc(p)}/page`)} />
    </AdminPage>
  );
}

function PageEditorSection() {
  const { productId = "" } = useParams();
  const go = useGo();
  const title = useProductTitle(productId);
  return (
    <AdminPage title="Product page" crumbs={[["Products", `${ROOT}/products`], [title ?? productId, `${ROOT}/products/${enc(productId)}`]]}
      lead="Icon, cover, banner and per-platform screenshots, with crop, order, captions and alt text. Changes stay in a draft until you preview and publish them.">
      <ProductPageEditor key={productId} productId={productId} onBack={() => go(`${ROOT}/products/${enc(productId)}`)} onReleases={(p) => go(`${ROOT}/releases?product=${enc(p)}`)} />
    </AdminPage>
  );
}

/* ---------------- Media ---------------- */

const ROLE_LABEL: Record<string, string> = { icon: "Icon", cover: "Cover", hero: "Banner", screenshot: "Screenshot" };

function MediaSection() {
  const [params, setParams] = useSearchParams();
  const productId = params.get("product");
  const role = params.get("role") ?? "all";
  const { products } = usePublishingProducts("review");
  const [data, setData] = useState<{ assets: MediaAsset[]; totals: { count: number; bytes: number } } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError(null);
    withTimeout(workspaceApi.media(productId ?? undefined), PUBLISHING_TIMEOUT_MS, "HCG Store did not answer in time while listing images.")
      .then((d) => live && setData(d)).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [productId, attempt]);
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }); };
  const shown = (data?.assets ?? []).filter((a) => role === "all" || a.role === role);
  return (
    <AdminPage title="Media" lead="Icons, covers, banners and platform screenshots stored in HCG Store, with the product each belongs to and where it is used. Upload, crop, order and caption images in each product's page editor.">
      <div className="cc-filters">
        <label className="cc-field"><span>Product</span>
          <select aria-label="Product" value={productId ?? ""} onChange={(e) => set("product", e.target.value || null)}>
            <option value="">All products</option>
            {(products ?? []).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </label>
        <label className="cc-field"><span>Kind</span>
          <select aria-label="Kind" value={role} onChange={(e) => set("role", e.target.value === "all" ? null : e.target.value)}>
            <option value="all">All kinds</option>
            {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>
      {error ? <RetryNotice message={error} onRetry={() => setAttempt((n) => n + 1)} /> : !data ? <p className="muted" role="status">Loading images…</p> : (
        <>
          <p className="fine" data-testid="media-totals">{data.totals.count} image{data.totals.count === 1 ? "" : "s"} stored{productId ? " for this product" : ""} · {(data.totals.bytes / 1e6).toFixed(1)} MB</p>
          {shown.length === 0 ? (
            <div className="panel"><p className="muted">No image here yet. Images are added in a product's page editor, or arrive with releases from HCG Executable Maker.</p></div>
          ) : (
            <ul className="adm-media" data-testid="media-grid">{shown.map((a) => (
              <li key={a.id} className="adm-media__item">
                <div className={`adm-media__thumb adm-media__thumb--${a.role}`}>
                  {/* Draft-only images are served to administrators with the session; published ones are public, immutable URLs. */}
                  <img src={`${(import.meta.env.BASE_URL ?? "/").replace(/\/$/, "")}/${a.src}`} alt="" loading="lazy" width={a.width} height={a.height} />
                </div>
                <div className="adm-media__meta">
                  <b>{ROLE_LABEL[a.role] ?? a.role}</b> · <Link to={`${ROOT}/products/${enc(a.productId)}/page`}>{a.productTitle}</Link>
                  <span className="fine">{a.width} × {a.height} · {(a.sizeBytes / 1e3).toFixed(0)} KB · {a.source === "release" ? "sent with a release" : "uploaded in the editor"}</span>
                  <span className="adm-media__use">
                    {a.usage.published && <span className="badge badge--stable">On the public page</span>}
                    {a.usage.draft && <span className="badge badge--planned">In the draft</span>}
                    {a.usage.submittedWithRelease && <span className="badge badge--muted">Submitted with a release</span>}
                    {!a.usage.published && !a.usage.draft && <span className="badge badge--muted">Not used</span>}
                  </span>
                </div>
              </li>
            ))}</ul>
          )}
        </>
      )}
    </AdminPage>
  );
}

/* ---------------- Releases, upload and review ---------------- */

function ReleasesSection({ me }: { me: Me }) {
  const [params] = useSearchParams();
  const go = useGo();
  const productId = params.get("product");
  const state = params.get("state");
  return (
    <AdminPage title="Releases" lead="Versions, validation, approval, publication and lifecycle for every distribution target."
      actions={me.permissions.submit ? <Link className="button button--primary button--small" to={`${ROOT}/releases/upload${productId ? `?product=${enc(productId)}` : ""}`} data-testid="open-upload">Upload application</Link> : undefined}>
      <ReleasesPanel key={`${productId ?? ""}-${state ?? "all"}`} me={me} productId={productId} initialState={state}
        onProduct={(p) => go(`${ROOT}/releases${p ? `?product=${enc(p)}` : ""}`)} onEditPage={(p) => go(`${ROOT}/products/${enc(p)}/page`)} />
    </AdminPage>
  );
}

function UploadSection({ me }: { me: Me }) {
  const [params] = useSearchParams();
  const go = useGo();
  const op = (["update", "new-product", "add-to-listed", "continue"] as const).find((x) => x === params.get("op")) ?? null;
  return (
    <AdminPage title="Upload application" crumbs={[["Releases", `${ROOT}/releases`]]} lead="A new product, a new version, or another platform's file. Files are validated and hashed by HCG Store before anything can be submitted.">
      {me.permissions.submit ? (
        <UploadPanel key={op ?? "default"} me={me} productId={params.get("product")} initialOp={op as Operation | null} onOpenReleases={(p) => go(`${ROOT}/releases${p ? `?product=${enc(p)}` : ""}`)} />
      ) : (
        <div className="panel" data-testid="upload-not-permitted"><p>Uploading needs HCG's publishing permission (<code>store.publish</code> on <code>hcg.store</code>), which this account does not hold.</p></div>
      )}
    </AdminPage>
  );
}

function ReviewSection({ me }: { me: Me }) {
  const [params, setParams] = useSearchParams();
  const { overview: o } = useContext(OverviewContext);
  const go = useGo();
  const queue = params.get("queue") === "publication" ? "publication" : "approval";
  const productId = params.get("product");
  return (
    <AdminPage title="Review queue" lead="Submitted releases waiting for approval, and approved releases waiting for publication. Approval and publication each need their own HCG permission, and a public release is approved and published by someone other than its submitter.">
      <div className="cc-tabs" role="tablist" aria-label="Queue">
        {(["approval", "publication"] as const).map((q) => (
          <button key={q} type="button" role="tab" aria-selected={queue === q} className={`cc-tab${queue === q ? " is-active" : ""}`}
            onClick={() => { const n = new URLSearchParams(params); if (q === "publication") n.set("queue", q); else n.delete("queue"); setParams(n); }}>
            {q === "approval" ? "Awaiting approval" : "Awaiting publication"}{o ? ` (${q === "approval" ? o.counts.awaitingApproval : o.counts.awaitingPublication})` : ""}
          </button>
        ))}
      </div>
      {queue === "approval" && !me.permissions.approve && <p className="notice" role="note"><IconInfo className="inline-icon" /> This account can see the queue but not approve: HCG has not granted it the approval permission.</p>}
      {queue === "publication" && !me.permissions.publish && <p className="notice" role="note"><IconInfo className="inline-icon" /> This account can see the queue but not publish: HCG has not granted it the publication permission.</p>}
      <ReleasesPanel key={`${queue}-${productId ?? ""}`} me={me} productId={productId} initialState={queue === "approval" ? "submitted" : "approved"}
        onProduct={(p) => { const n = new URLSearchParams(params); if (p) n.set("product", p); else n.delete("product"); setParams(n); }}
        onEditPage={(p) => go(`${ROOT}/products/${enc(p)}/page`)} />
    </AdminPage>
  );
}

/* ---------------- Activity ---------------- */

const ACTION_TEXT: Record<string, string> = {
  "release.draft-created": "Created a release draft", "release.imported": "Imported a release", "release.updated": "Edited a release", "release.submitted": "Submitted for review",
  "release.approved": "Approved", "release.approval-invalidated": "Approval reset (files changed)", "release.published": "Published", "release.publication-refused": "Publication refused",
  "release.rejected": "Rejected", "release.changes-requested": "Requested changes", "release.withdrawn": "Withdrawn", "release.superseded": "Superseded",
  "release.request": "Recorded a request", "release.disabled": "Disabled", "release.enabled": "Enabled", "release.archived": "Archived", "release.revoked": "Revoked", "release.restored": "Restored as current", "release.checksums-verified": "Verified checksums", "release.media-submitted": "Images sent with a release",
  "artifact.declared": "Declared a file", "artifact.verified": "File verified", "artifact.rejected": "File refused", "artifact.removed": "Removed a file",
  "artifact.replaced": "Replaced a file", "artifact.aborted": "Upload aborted", "artifact.downloaded": "Downloaded a file", "artifact.passport-attached": "Attached a build passport",
  "artifact.signing-report-attached": "Attached a signing report", "product.draft-created": "Created a draft product", "product.draft-updated": "Edited a draft product",
  "product-page.published": "Published the product page", "product-page.restored": "Restored a product page revision", "product-page.draft-saved": "Saved a product page draft",
  "product-page.draft-discarded": "Discarded a product page draft", "product-page.media-uploaded": "Uploaded an image", "product-page.media-collected": "Removed unused images",
};

function ActivitySection() {
  const [tab, setTab] = useState<"publishing" | "commerce">("publishing");
  return (
    <AdminPage title="Activity" lead="The publishing audit history (hash-chained) and the commerce administration history. Accounts are shown by the last characters of their ID.">
      <div className="cc-tabs" role="tablist" aria-label="History">
        <button type="button" role="tab" aria-selected={tab === "publishing"} className={`cc-tab${tab === "publishing" ? " is-active" : ""}`} onClick={() => setTab("publishing")}>Publishing</button>
        <button type="button" role="tab" aria-selected={tab === "commerce"} className={`cc-tab${tab === "commerce" ? " is-active" : ""}`} onClick={() => setTab("commerce")}>Commerce administration</button>
      </div>
      {tab === "publishing" ? <PublishingActivity /> : <CommerceActivity />}
    </AdminPage>
  );
}

function PublishingActivity() {
  const [rows, setRows] = useState<AuditEntry[]>([]);
  const [intact, setIntact] = useState<boolean | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback((before?: number) => {
    setLoading(true);
    setError(null);
    withTimeout(workspaceApi.audit(before), PUBLISHING_TIMEOUT_MS, "HCG Store did not answer in time while loading the history.")
      .then((r) => { setRows((x) => (before ? [...x, ...r.entries] : r.entries)); setIntact(r.auditIntact); setNext(r.next); })
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => load(), [load]);
  return (
    <section className="panel" data-testid="publishing-activity">
      {intact !== null && (
        <p className={intact ? "fine" : "notice"} role={intact ? undefined : "alert"}>{intact ? "The audit chain verifies." : "The audit chain does NOT verify. Investigate before approving or publishing."}</p>
      )}
      {error && <RetryNotice message={error} onRetry={() => load()} />}
      {rows.length === 0 && !loading && !error ? <p className="muted">No publishing activity recorded yet.</p> : (
        <div className="cc-table-wrap"><table className="cc-table">
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>Product</th><th>Detail</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.seq}>
              <td>{when(r.at)}</td><td>{r.actor ?? "—"}</td><td>{ACTION_TEXT[r.action] ?? r.action}</td>
              <td>{r.productId ? <Link to={`${ROOT}/releases?product=${enc(r.productId)}`}>{r.productTitle}</Link> : "—"}{r.version && <span className="fine"> {r.version}</span>}</td>
              <td className="fine">{[r.reason, r.via && `via ${r.via}`].filter(Boolean).join(" · ") || ""}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {loading ? <p className="muted" role="status">Loading…</p> : next && <button type="button" className="button button--ghost button--small" onClick={() => load(next)}>Load older</button>}
    </section>
  );
}

function CommerceActivity() {
  const [rows, setRows] = useState<{ seq: number; at: number; actor: string; action: string; target: string | null }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError(null);
    import("../admin/commerce-api").then(({ commerceApi }) => withTimeout(commerceApi.audit(), PUBLISHING_TIMEOUT_MS, "HCG Store did not answer in time while loading the history."))
      .then((r) => live && setRows(r.entries)).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [attempt]);
  return (
    <section className="panel" data-testid="commerce-activity">
      {error ? <RetryNotice message={error} onRetry={() => setAttempt((n) => n + 1)} /> : !rows ? <p className="muted" role="status">Loading…</p> : rows.length === 0 ? <p className="muted">No commerce administration recorded yet.</p> : (
        <div className="cc-table-wrap"><table className="cc-table">
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>Target</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.seq}><td>{when(r.at)}</td><td>{r.actor}</td><td>{r.action}</td><td>{r.target ?? "—"}</td></tr>)}</tbody>
        </table></div>
      )}
    </section>
  );
}

/* ---------------- System status ---------------- */

const STATE_TEXT: Record<StatusCheck["state"], string> = { ok: "OK", warning: "Attention", error: "Failing", off: "Off", "not-measured": "Not measured" };
const STATE_TONE: Record<StatusCheck["state"], string> = { ok: "stable", warning: "planned", error: "warn", off: "muted", "not-measured": "muted" };

function SystemSection() {
  const [data, setData] = useState<{ checkedAt: number; checks: StatusCheck[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError(null);
    withTimeout(workspaceApi.status(), PUBLISHING_TIMEOUT_MS, "HCG Store did not answer in time while checking its status.")
      .then((d) => live && setData(d)).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [attempt]);
  const areas = data ? [...new Set(data.checks.map((c) => c.area))] : [];
  return (
    <AdminPage title="System status" lead="Integration, storage and backup state, read from this HCG Store server when you open the page. “Not measured” means the server has no way to check it here."
      actions={<button type="button" className="button button--ghost button--small" onClick={() => setAttempt((n) => n + 1)}>Check again</button>}>
      {error ? <RetryNotice message={error} onRetry={() => setAttempt((n) => n + 1)} /> : !data ? <p className="muted" role="status">Checking…</p> : (
        <div className="cc-stack" data-testid="system-status">
          <p className="fine">Checked {when(data.checkedAt)}.</p>
          {areas.map((area) => (
            <section key={area} className="panel">
              <h2>{area}</h2>
              <ul className="adm-checks">{data.checks.filter((c) => c.area === area).map((c) => (
                <li key={c.id} data-check={c.id} data-state={c.state}>
                  <span className={`badge badge--${STATE_TONE[c.state]}`}>{STATE_TEXT[c.state]}</span>
                  <span className="adm-checks__label">{c.label}</span>
                  <span className="fine adm-checks__detail">{c.detail}</span>
                </li>
              ))}</ul>
            </section>
          ))}
        </div>
      )}
    </AdminPage>
  );
}

