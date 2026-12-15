import { GuestCheckoutPage, PurchaseCompletePage, RecoverPurchasesPage } from "./pages/GuestPurchasePages";
import { InterestTokenPage } from "./pages/InterestPages";
import { LegalDocumentPage } from "./pages/LegalDocumentPage";
import { useMemo } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { AccountProvider } from "./account/account-context";
import { CatalogueStateProvider } from "./app/catalogue-context";
import { Layout } from "./components/Layout";
import { AccountPage } from "./pages/AccountPage";
import { BrowsePage } from "./pages/BrowsePage";
import { CheckoutReturnPage } from "./pages/CheckoutReturnPage";
import { ControlCenterPage } from "./pages/ControlCenterPage";
import { GettingStartedPage } from "./pages/GettingStartedPage";
import { LegacyProductPrivacyRedirect, PrivacyChangelogPage, PrivacyCookiesPage, PrivacyPage, PrivacyProductsPage, PrivacyRightsPage, ProductPrivacyPage, TermsPage } from "./pages/PrivacyPage";
import { HomePage } from "./pages/HomePage";
import { ReleaseManagerPage } from "./pages/ReleaseManagerPage";
import { LibraryPage } from "./pages/LibraryPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { ProductPage, ShortLinkPage } from "./pages/ProductPage";
import { ReleaseHistoryPage } from "./pages/ReleaseHistoryPage";
import { selectCatalogueProvider, type CatalogueProvider } from "./providers";

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="apps" element={<BrowsePage />} />
        <Route path="apps/:slug" element={<ProductPage />} />
        <Route path="apps/:slug/releases" element={<ReleaseHistoryPage />} />
        <Route path="getting-started" element={<GettingStartedPage />} />
        <Route path="privacy" element={<PrivacyPage />} />
        <Route path="privacy/products" element={<PrivacyProductsPage />} />
        <Route path="privacy/products/:slug" element={<ProductPrivacyPage />} />
        <Route path="privacy/cookies" element={<PrivacyCookiesPage />} />
        <Route path="privacy/rights" element={<PrivacyRightsPage />} />
        <Route path="privacy/changelog" element={<PrivacyChangelogPage />} />
        <Route path="privacy/:slug" element={<LegacyProductPrivacyRedirect />} />
        <Route path="terms" element={<TermsPage />} />
        <Route path="account" element={<AccountPage />} />
        <Route path="library" element={<LibraryPage />} />
        <Route path="release-manager" element={<ReleaseManagerPage />} />
        <Route path="checkout/return" element={<CheckoutReturnPage />} />
        <Route path="buy/:productId" element={<GuestCheckoutPage />} />
        <Route path="purchase/complete" element={<PurchaseCompletePage />} />
        <Route path="purchases/recover" element={<RecoverPurchasesPage />} />
        <Route path="interest/confirm" element={<InterestTokenPage action="confirm" />} />
        <Route path="interest/remove" element={<InterestTokenPage action="remove" />} />
        <Route path="legal/:id/:lang/:version?" element={<LegalDocumentPage />} />
        {/* Product short links (catalogue showcase.social.shortPath, e.g. /lifeos); any other single segment is not found. */}
        <Route path=":short" element={<ShortLinkPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      {/* HCG Store administration: its own layout, outside the public storefront (administrators only). */}
      <Route path="control-center/*" element={<ControlCenterPage />} />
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
          transitions bought nothing.
        */}
        <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "") || "/"} useTransitions={false}>
          <AppRoutes />
        </BrowserRouter>
      </AccountProvider>
    </CatalogueStateProvider>
  );
}
