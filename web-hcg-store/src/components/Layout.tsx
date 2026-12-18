import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { runtimeConfig } from "../config/runtime";
import { assetUrl } from "../lib/format";
import { useAccount } from "../account/account-context";
import { signInUrl } from "../account/api";
import { pagePreviewProduct, useCatalogueState } from "../app/catalogue-context";
import type { Catalogue } from "../domain/catalogue";
import { listedProducts } from "../domain/model";
import { CATEGORIES, PLATFORMS, PLATFORM_IDS, type CategoryId } from "../domain/taxonomy";
import { AmbientBackground } from "../theme/AmbientBackground";
import { ThemeProvider, useThemeId } from "../theme/ThemeContext";
import { resolveStorefront } from "../storefront/config";
import { ThemeChoices, ThemeMenu } from "../theme/ThemeMenu";
import { IconChevronDown, IconClose, IconControl, IconExternal, IconGrid, IconMenu, IconNew, IconOrbit, IconSearch, IconSpark, IconUser } from "./Icons";
import { canAdminister, PublishingAccessProvider, usePublishingAccess } from "../admin/publishing-access";
import { RouteFocus } from "./RouteFocus";


/** Categories and platforms that have at least one listed product, with counts (never empty entries). */
function useFacets() {
  const state = useCatalogueState();
  if (state.status !== "ready") return { categories: [], platforms: [] };
  const products = listedProducts(state.catalogue);
  const categories = (Object.keys(CATEGORIES) as CategoryId[])
    .map((key) => ({ key, label: CATEGORIES[key].label, count: products.filter((p) => p.category === key).length }))
    .filter((c) => c.count > 0);
  const platforms = PLATFORM_IDS.map((key) => ({ key, label: PLATFORMS[key].label, count: products.filter((p) => p.platforms.some((x) => x.platform === key)).length })).filter(
    (x) => x.count > 0,
  );
  return { categories, platforms };
}

/**
 * The homepage flagship (storefront.json `flagship`), linked from the header and footer so it is one click away from
 * every page. "loading" until the catalogue is ready (the header keeps its place, so nothing shifts); null when no
 * flagship is configured.
 */
function useFlagshipLink(): { to: string; label: string } | "loading" | null {
  const state = useCatalogueState();
  if (state.status === "loading") return "loading";
  if (state.status !== "ready") return null;
  const product = resolveStorefront(state.catalogue).flagship?.product;
  if (!product) return null;
  return { to: `/apps/${product.slug}`, label: product.name.replace(/^HCG\s+/, "") };
}

/** A header disclosure menu (Categories, Platforms). Links only; closes on navigation, Escape and outside clicks. */
function NavDisclosure({ label, items }: { label: string; items: { to: string; label: string; count: number }[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLLIElement>(null);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname, location.search]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);
  // Rendered even before the catalogue has loaded, so the navigation does not shift when it arrives.
  return (
    <li ref={wrap} className="nav-disclosure">
      <button type="button" className="site-nav__link nav-disclosure__button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        {label} <IconChevronDown className="nav-disclosure__chevron" />
      </button>
      <div id={id} className="nav-disclosure__panel" hidden={!open}>
        <ul>
          {items.map((i) => (
            <li key={i.to}>
              <Link to={i.to} className="nav-disclosure__link">
                <span>{i.label}</span> <span className="chip__count">{i.count}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </li>
  );
}

/**
 * Scroll entrances: elements marked data-reveal fade in once when they enter the viewport. Without
 * IntersectionObserver (or with effects off / reduced motion, see effects.css) everything is simply visible.
 */
function useRevealObserver() {
  const location = useLocation();
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const root = document.documentElement;
    root.classList.add("reveal-ready");
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            (e.target as HTMLElement).dataset.revealed = "";
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: "0px 0px -6% 0px", threshold: 0.05 },
    );
    const scan = () => document.querySelectorAll<HTMLElement>("[data-reveal]:not([data-revealed])").forEach((el) => io.observe(el));
    scan();
    const mo = new MutationObserver(scan);
    const main = document.getElementById("main");
    if (main) mo.observe(main, { childList: true, subtree: true });
    return () => {
      io.disconnect();
      mo.disconnect();
    };
  }, [location.pathname]);
}

export function Layout() {
  return (
    <ThemeProvider>
      <PublishingAccessProvider>
        <Shell />
      </PublishingAccessProvider>
    </ThemeProvider>
  );
}

function Shell() {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const menuId = useId();
  const { categories, platforms } = useFacets();
  const flagship = useFlagshipLink();
  useRevealObserver();
  useHashScroll();
  // NavLink ignores the query string, so the catalogue's own sections are matched here.
  const section =
    location.pathname === "/apps" ? (new URLSearchParams(location.search).get("availability") === "released" ? "releases" : "products") : null;
  useEffect(() => setMenuOpen(false), [location.pathname, location.search]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    window.addEventListener("keydown", onKey);
    document.documentElement.classList.add("sheet-open");
    return () => {
      window.removeEventListener("keydown", onKey);
      document.documentElement.classList.remove("sheet-open");
    };
  }, [menuOpen]);

  const { deployment } = runtimeConfig;

  return (
    <>
      <AmbientBackground />
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      {pagePreviewProduct() && (
        <div className="fixture-banner preview-banner" role="note" data-testid="page-preview-banner">
          <strong>Draft preview.</strong> This is the unpublished product page draft. Visitors still see the published page.
        </div>
      )}
      {deployment.fixtureMode && (
        <div className="fixture-banner" role="note">
          <strong>Test fixture data.</strong> The products and releases shown in this build are not real HCG software.
        </div>
      )}
      <header className="site-header">
        <div className="site-header__inner">
          <Link to="/" className="brand" aria-label="HCG Store home">
            <img
              className="brand__mark"
              src={assetUrl("brand/hcg-mark-240.webp")}
              srcSet={`${assetUrl("brand/hcg-mark-240.webp")} 240w, ${assetUrl("brand/hcg-mark-480.webp")} 480w`}
              sizes="88px"
              width={240}
              height={109}
              alt=""
            />
            <BrandStore />
          </Link>

          <nav className="site-nav" aria-label="Primary">
            <ul>
              <li>
                <NavLink to="/" end className="site-nav__link">
                  Discover
                </NavLink>
              </li>
              {flagship === "loading" ? (
                // Holds the flagship link's place while the catalogue loads, so the links after it do not jump.
                <li className="site-nav__placeholder" aria-hidden="true">
                  <span className="site-nav__link site-nav__link--flagship">LifeOS</span>
                </li>
              ) : (
                flagship && (
                  <li>
                    <NavLink to={flagship.to} className="site-nav__link site-nav__link--flagship">
                      {flagship.label}
                    </NavLink>
                  </li>
                )
              )}
              <li>
                <Link to="/apps" className={`site-nav__link${section === "products" ? " active" : ""}`} aria-current={section === "products" ? "page" : undefined}>
                  Products
                </Link>
              </li>
              <NavDisclosure label="Categories" items={categories.map((c) => ({ to: `/apps?category=${c.key}`, label: c.label, count: c.count }))} />
              <NavDisclosure label="Platforms" items={platforms.map((p) => ({ to: `/apps?platform=${p.key}`, label: p.label, count: p.count }))} />
              <li>
                <Link
                  to="/apps?availability=released"
                  className={`site-nav__link site-nav__link--wide${section === "releases" ? " active" : ""}`}
                  aria-current={section === "releases" ? "page" : undefined}
                >
                  New releases
                </Link>
              </li>
              <li>
                <a href={runtimeConfig.repoBaseUrl} className="site-nav__link">
                  HCG Repo <IconExternal className="nav-external" />
                </a>
              </li>
              <li>
                <NavLink to="/account" className="site-nav__link site-nav__link--wide">
                  Account
                </NavLink>
              </li>
            </ul>
          </nav>

          <div className="site-header__tools">
            <HeaderSearch />
            <ThemeMenu />
            <AccountMenu />
            <button
              type="button"
              className="menu-toggle tool-button"
              aria-expanded={menuOpen}
              aria-controls={menuId}
              onClick={() => setMenuOpen((o) => !o)}
            >
              {menuOpen ? <IconClose /> : <IconMenu />}
              <span className="visually-hidden">{menuOpen ? "Close menu" : "Open menu"}</span>
            </button>
          </div>
        </div>
      </header>
      <div id={menuId} className="mobile-sheet" hidden={!menuOpen}>
        <div className="mobile-sheet__inner">
          <HeaderSearch mobile />
          <nav aria-label="Primary (mobile)">
            <ul className="mobile-tiles">
              <MobileTile to="/" end icon={<IconOrbit />} label="Discover" />
              {flagship && flagship !== "loading" && <MobileTile to={flagship.to} icon={<IconSpark />} label={flagship.label} />}
              <MobileTile to="/apps" icon={<IconGrid />} label="Products" active={section === "products"} />
              <MobileTile to="/apps?availability=released" icon={<IconNew />} label="New releases" active={section === "releases"} />
              <li>
                <a href={runtimeConfig.repoBaseUrl} className="mobile-tile">
                  <IconExternal /> <span>HCG Repo</span>
                </a>
              </li>
              <MobileTile to="/library" icon={<IconUser />} label="My Library" />
              <MobileTile to="/account" icon={<IconUser />} label="Account" />
            </ul>
            {categories.length > 0 && (
              <div className="mobile-sheet__group">
                <p className="mobile-sheet__label">Categories</p>
                <ul className="chip-wrap">
                  {categories.map((c) => (
                    <li key={c.key}>
                      <Link to={`/apps?category=${c.key}`} className="chip">
                        {c.label} <span className="chip__count">{c.count}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {platforms.length > 0 && (
              <div className="mobile-sheet__group">
                <p className="mobile-sheet__label">Platforms</p>
                <ul className="chip-wrap">
                  {platforms.map((p) => (
                    <li key={p.key}>
                      <Link to={`/apps?platform=${p.key}`} className="chip">
                        {p.label} <span className="chip__count">{p.count}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <ul className="mobile-sheet__links">
              <li>
                <NavLink to="/getting-started" className="mobile-menu__link">
                  Getting started
                </NavLink>
              </li>
            </ul>
          </nav>
          <MobileAccountMenu />
          <div className="mobile-sheet__group">
            <ThemeChoices compact />
          </div>
        </div>
      </div>

      <RouteFocus targetId="main" />
      <main id="main" tabIndex={-1} className="site-main">
        <Outlet />
      </main>
      <SiteFooter />
    </>
  );
}

function MobileTile({ to, label, icon, end = false, active }: { to: string; label: string; icon: ReactNode; end?: boolean; active?: boolean }) {
  return (
    <li>
      {active === undefined ? (
        <NavLink to={to} end={end} className="mobile-tile">
          {icon} <span>{label}</span>
        </NavLink>
      ) : (
        <Link to={to} className={`mobile-tile${active ? " active" : ""}`} aria-current={active ? "page" : undefined}>
          {icon} <span>{label}</span>
        </Link>
      )}
    </li>
  );
}

function HeaderSearch({ mobile = false }: { mobile?: boolean }) {
  const navigate = useNavigate();
  const id = useId();
  const [q, setQ] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const term = q.trim();
    navigate(term ? `/apps?q=${encodeURIComponent(term)}` : "/apps");
    setQ("");
  };
  return (
    <form role="search" className={mobile ? "header-search header-search--mobile" : "header-search"} onSubmit={submit}>
      <label htmlFor={id} className="visually-hidden">
        Search apps
      </label>
      <IconSearch className="header-search__icon" />
      <input id={id} type="search" placeholder={mobile ? "Search HCG Store" : "Search"} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
    </form>
  );
}

/**
 * Sign-in state in the header: "Sign in", or the account menu: My Library, Account & Connections, Control Center (only
 * when HCG Store's server reports HCG's central administration grant for this account) and Sign out. Presentation
 * only: hiding or showing the entry grants nothing, and the server authorises every administration request again.
 */
function AccountMenu() {
  const { state, signOut } = useAccount();
  const { state: access } = usePublishingAccess();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(false), [location.pathname, location.search]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);
  if (state.status === "signed-out") {
    return (
      <a href={signInUrl(location.pathname + location.search)} className="account-chip">
        <IconUser /> <span className="account-chip__label">Sign in</span>
      </a>
    );
  }
  if (state.status !== "signed-in") return null;
  const label = state.profile?.displayName ?? state.user.name ?? state.user.email ?? "Your account";
  return (
    <div ref={wrap} className="account-menu">
      <button type="button" className="account-chip" aria-expanded={open} aria-controls={id} aria-haspopup="true" onClick={() => setOpen((o) => !o)} title={`Signed in as ${label}`}>
        <IconUser /> <span className="account-chip__label">Account</span> <IconChevronDown className="nav-disclosure__chevron" />
      </button>
      <div id={id} className="nav-disclosure__panel account-menu__panel" hidden={!open}>
        <p className="account-menu__who">Signed in as <b>{label}</b></p>
        <ul>
          <li><Link to="/library" className="nav-disclosure__link">My Library</Link></li>
          <li><Link to="/account" className="nav-disclosure__link">Account &amp; Connections</Link></li>
          {canAdminister(access) && (
            <li><Link to="/control-center" className="nav-disclosure__link" data-testid="menu-control-center"><span>Control Center</span> <IconControl /></Link></li>
          )}
          <li>
            <button type="button" className="nav-disclosure__link account-menu__signout" onClick={() => { setOpen(false); void signOut(); }}>Sign out</button>
          </li>
        </ul>
      </div>
    </div>
  );
}

/** Sign-in state in the mobile sheet. */
/**
 * The Account menu in the phone menu sheet, in the same order as the header's account menu: My Library, Account &
 * Connections, Control Center (administrators only, as the server reports it) and Sign out. Signed out: "Sign in".
 */
function MobileAccountMenu() {
  const { state, signOut } = useAccount();
  const { state: access } = usePublishingAccess();
  if (state.status !== "signed-in") return <AccountChip mobile />;
  const label = state.profile?.displayName ?? state.user.name ?? state.user.email ?? "Your account";
  return (
    <nav className="mobile-sheet__group mobile-account" aria-label="Account (mobile)" data-testid="mobile-account-menu">
      <p className="mobile-sheet__label">Account · <span className="mobile-account__who">{label}</span></p>
      <ul className="mobile-sheet__links">
        <li><Link to="/library" className="mobile-menu__link">My Library</Link></li>
        <li><Link to="/account" className="mobile-menu__link">Account &amp; Connections</Link></li>
        {canAdminister(access) && (
          <li><Link to="/control-center" className="mobile-menu__link" data-testid="mobile-menu-control-center">Control Center <IconControl /></Link></li>
        )}
        <li><button type="button" className="mobile-menu__link mobile-account__signout" onClick={() => void signOut()}>Sign out</button></li>
      </ul>
    </nav>
  );
}

function AccountChip({ mobile = false }: { mobile?: boolean }) {
  const { state } = useAccount();
  const location = useLocation();
  const cls = mobile ? "account-chip account-chip--mobile" : "account-chip";
  if (state.status === "signed-in") {
    const label = state.user.name ?? state.user.email ?? "Your account";
    return (
      <Link to="/library" className={cls} title={`Signed in as ${label}`}>
        <IconUser /> <span className="account-chip__label">{mobile ? `Library · ${label}` : "Library"}</span>
      </Link>
    );
  }
  if (state.status === "signed-out") {
    return (
      <a href={signInUrl(location.pathname + location.search)} className={cls}>
        <IconUser /> <span className="account-chip__label">Sign in</span>
      </a>
    );
  }
  return null;
}

/**
 * The global footer: the official HCG STORE wordmark and slogan, then four groups of real destinations. Technical
 * details (catalogue source, build) live with the service status on Account & Connections, not here.
 */
function SiteFooter() {
  const state = useCatalogueState();
  const { state: account } = useAccount();
  const location = useLocation();
  const theme = useThemeId();
  const variant = theme === "frost" ? "light" : "dark";
  const spotlight = state.status === "ready" ? footerProducts(state.catalogue) : [];
  const groups: { title: string; links: { label: string; to?: string; href?: string; external?: boolean }[] }[] = [
    {
      title: "Marketplace",
      links: [
        { label: "Discover", to: "/" },
        { label: "All products", to: "/apps" },
        { label: "New releases", to: "/apps?availability=released" },
        { label: "Coming soon", to: "/apps?availability=coming-soon" },
        { label: "For developers", to: "/developers" },
      ],
    },
    {
      title: "HCG Ecosystem",
      links: [
        { label: "Ecosystem map", to: "/#ecosystem" },
        ...spotlight.map((p) => ({ label: p.name, to: `/apps/${p.slug}` })),
        { label: "HCG Repo", href: runtimeConfig.repoBaseUrl, external: true },
      ],
    },
    {
      title: "Resources & Support",
      links: [
        { label: "Getting started", to: "/getting-started" },
        { label: "How downloads work", to: "/getting-started#how-downloads-work" },
        { label: "Verify a download", to: "/getting-started#verify" },
        { label: "Platform notes", to: "/getting-started#platforms" },
        { label: "Security principles", to: "/getting-started#security" },
      ],
    },
    {
      title: "Your Account",
      links: [
        ...(account.status === "signed-out" ? [{ label: "Sign in with HCG Connect", href: signInUrl(location.pathname + location.search) }] : []),
        { label: "Account & Connections", to: "/account" },
        { label: "My Library", to: "/library" },
        { label: "Store status", to: "/account#store-status" },
      ],
    },
  ];
  return (
    <footer className="site-footer">
      <div className="site-footer__circuit" aria-hidden="true" />
      <div className="site-footer__inner">
        <div className="site-footer__brand">
          <Link to="/" className="site-footer__wordmark-link" aria-label="HCG Store home">
            <img
              className="site-footer__wordmark"
              src={assetUrl(`brand/hcg-store-wordmark-${variant}-720.webp`)}
              srcSet={`${assetUrl(`brand/hcg-store-wordmark-${variant}-720.webp`)} 720w, ${assetUrl(`brand/hcg-store-wordmark-${variant}-1440.webp`)} 1440w`}
              sizes="260px"
              width={1440}
              height={variant === "light" ? 276 : 282}
              alt=""
              loading="lazy"
              decoding="async"
            />
          </Link>
          <p className="site-footer__byline">A Hakmi Capital Group platform</p>
          <p className="site-footer__about">Applications and developer tools from Hakmi Capital Group, each one useful on its own and better together.</p>
          <p className="site-footer__slogan">EVERYTHING IS INTERCHANGEABLE.</p>
        </div>
        <nav className="site-footer__nav" aria-label="Footer">
          {groups.map((g) => (
            <div key={g.title} className="site-footer__group">
              <p className="site-footer__heading" id={`footer-${g.title.toLowerCase().replace(/[^a-z]+/g, "-")}`}>
                {g.title}
              </p>
              <ul aria-labelledby={`footer-${g.title.toLowerCase().replace(/[^a-z]+/g, "-")}`}>
                {g.links.map((l) => (
                  <li key={l.label}>
                    {l.to ? (
                      <Link to={l.to}>{l.label}</Link>
                    ) : (
                      <a href={l.href}>
                        {l.label}
                        {l.external && <IconExternal />}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="site-footer__bar">
        <p>
          <img src={assetUrl("brand/hcg-mark-240.webp")} width={240} height={109} alt="" className="site-footer__mark" loading="lazy" decoding="async" />
          <span>HCG Store · Hakmi Capital Group</span>
        </p>
        <p className="site-footer__bar-note">Browsing is open to everyone. Payments are not open yet.</p>
      </div>
    </footer>
  );
}

/** Up to three products the storefront spotlights or features (public, listed products only). */
function footerProducts(catalogue: Catalogue) {
  const listed = listedProducts(catalogue);
  const store = resolveStorefront(catalogue);
  // The flagship first, then the configured spotlight and featured products.
  const ids = [...(store.flagship ? [store.flagship.product] : []), ...store.spotlight, ...store.featured].map((p) => p.id);
  return [...new Set(ids)].map((id) => listed.find((p) => p.id === id)).filter((p): p is NonNullable<typeof p> => !!p).slice(0, 3);
}

/** Section links (#…) scroll to their section after client-side navigation, as on a full page load. */
function useHashScroll() {
  const location = useLocation();
  useEffect(() => {
    if (!location.hash) return;
    const id = decodeURIComponent(location.hash.slice(1));
    let tries = 0;
    const t = window.setInterval(() => {
      const el = document.getElementById(id);
      if (el || ++tries > 20) {
        window.clearInterval(t);
        el?.scrollIntoView({ block: "start" });
      }
    }, 50);
    return () => window.clearInterval(t);
  }, [location.pathname, location.hash]);
}

/**
 * The STORE lettering of the approved HCG STORE wordmark (homepage branding), cut from the same artwork
 * (assets/brand/hcg-store-nav-store-dark.webp): never a font. Sized and placed against the HCG mark in the artwork's own
 * proportions (layout.css). If the image cannot load, the word appears as text.
 */
function BrandStore() {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="brand__store brand__store--text">Store</span>;
  const src = (w: number) => assetUrl(`brand/hcg-store-nav-store-${w}.webp`);
  return (
    <img
      className="brand__store"
      src={src(264)}
      srcSet={`${src(132)} 132w, ${src(264)} 264w, ${src(396)} 396w`}
      sizes="(max-width: 480px) 108px, 131px"
      width={1079}
      height={228}
      alt=""
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}
