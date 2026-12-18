import { lazy, Suspense, useMemo, type ReactNode } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { AccountProvider } from "./account/account-context";
import { CatalogueStateProvider } from "./app/catalogue-context";
import { Layout } from "./components/Layout";
import { BrowsePage } from "./pages/BrowsePage";
import { DevelopersPage } from "./pages/DevelopersPage";
import { GettingStartedPage } from "./pages/GettingStartedPage";
import { HomePage } from "./pages/HomePage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { ProductPage, ShortLinkPage } from "./pages/ProductPage";
import { ReleaseHistoryPage } from "./pages/ReleaseHistoryPage";
import { selectCatalogueProvider, type CatalogueProvider } from "./providers";

/*
 * Pages only signed-in customers and HCG staff open (account, library, checkout return, release manager, Store
 * administration) load as separate chunks, so the public pages that visitors and search engines see download less
 * JavaScript (STORE-SEO-002). Public pages stay in the main bundle and render without waiting.
 */
const AccountPage = lazy(() => import("./pages/AccountPage").then((m) => ({ default: m.AccountPage })));
const CheckoutReturnPage = lazy(() => import("./pages/CheckoutReturnPage").then((m) => ({ default: m.CheckoutReturnPage })));
const ControlCenterPage = lazy(() => import("./pages/ControlCenterPage").then((m) => ({ default: m.ControlCenterPage })));
const ReleaseManagerPage = lazy(() => import("./pages/ReleaseManagerPage").then((m) => ({ default: m.ReleaseManagerPage })));
const LibraryPage = lazy(() => import("./pages/LibraryPage").then((m) => ({ default: m.LibraryPage })));

/** While a private page's chunk loads (usually a fraction of a second): the layout stays, the content area waits. */
const Private = ({ children }: { children: ReactNode }) => (
  <Suspense fallback={<div className="page-width page-pad" role="status" aria-busy="true" aria-label="Loading" />}>{children}</Suspense>
);

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="apps" element={<BrowsePage />} />
        <Route path="apps/:slug" element={<ProductPage />} />
        <Route path="apps/:slug/releases" element={<ReleaseHistoryPage />} />
        <Route path="getting-started" element={<GettingStartedPage />} />
        <Route path="developers" element={<DevelopersPage />} />
        <Route path="account" element={<Private><AccountPage /></Private>} />
        <Route path="library" element={<Private><LibraryPage /></Private>} />
        <Route path="release-manager" element={<Private><ReleaseManagerPage /></Private>} />
        <Route path="checkout/return" element={<Private><CheckoutReturnPage /></Private>} />
        <Route path=":short" element={<ShortLinkPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      {/* HCG Store administration: its own layout, outside the public storefront (administrators only). */}
      <Route path="control-center/*" element={<Private><ControlCenterPage /></Private>} />
    </Routes>
  );
}

export function App({ provider }: { provider?: CatalogueProvider }) {
  const p = useMemo(() => provider ?? selectCatalogueProvider(), [provider]);
  return (
    <CatalogueStateProvider provider={p}>
      <AccountProvider>
        {/*
          useTransitions={false}: render location changes as urgent updates, not React transitions.
          With transitions the URL changes at once but the new location can render much later on a
          busy device, so the page on screen disagrees with the URL, and useSearchParams' functional
          setter merges into the last *rendered* params: clearing the search and then ticking a filter
          before that render lands silently restores the cleared search. No route here suspends, so
          transitions bought nothing. The lazily loaded private pages show their own Suspense placeholder.
        */}
        <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "") || "/"} useTransitions={false}>
          <AppRoutes />
        </BrowserRouter>
      </AccountProvider>
    </CatalogueStateProvider>
  );
}
