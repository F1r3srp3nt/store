/**
 * The reusable purchase button (STORE-UX-003). Every state comes from HCG Store's commercial decision; the fixtures
 * below are isolated, synthetic server answers. Nothing here touches a real server, HCG Payments or Stripe.
 *
 * The activation test is the one the founder asked for: the homepage moves from "Pre-order (Soon)" to "Pre-order Now"
 * because the server's decision changed, with no code change or redeploy, and falls back to "Soon" when the decision
 * can no longer be verified.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../../account/account-context";
import { AppRoutes } from "../../App";
import { CatalogueStateProvider } from "../../app/catalogue-context";
import type { ShowcaseOffers } from "../../commerce/useShowcaseOffers";
import type { CommerceState, ShowcaseOffer, ShowcaseOffersDoc } from "../../domain/showcase-offers";
import { realCatalogue, staticProvider } from "../../test/fixtures";
import { PURCHASE_LABELS, purchaseAction } from "./PurchaseButton";

const offer = (over: Partial<ShowcaseOffer> & { id: string }): ShowcaseOffer => ({
  title: over.id === "lifeos-founding-player" ? "Founding Edition" : "Standard Edition",
  editionId: null,
  kind: "one-time",
  interval: null,
  currency: "NOK",
  unitAmount: over.id === "lifeos-founding-player" ? 69900 : 99900,
  status: "announced",
  availableFrom: null,
  availableUntil: null,
  window: "upcoming",
  purchasable: false,
  ...over,
});
const commerce = (over: Partial<CommerceState>): CommerceState => ({
  state: "coming-soon", offerId: null, preorder: null, interestRegistration: false, interestConsent: null, foundingEnded: false, reason: null, ...over,
});
const ANNOUNCED = [offer({ id: "lifeos-founding-player" }), offer({ id: "lifeos-standalone" })];
const OPEN_FOUNDING = offer({ id: "lifeos-founding-player", status: "approved-for-sale", window: "open", purchasable: true });
const ready = (c: CommerceState, offers: ShowcaseOffer[] = ANNOUNCED, source: "live" | "registry" = "live"): ShowcaseOffers => ({
  status: "ready", offers, source, checkoutAvailable: source === "live", commerce: c,
});
const lifeos = { id: "hcg-lifeos" };

describe("purchaseAction: every commercial state, in isolation", () => {
  it("loading: 'Pre-order (Soon)', disabled", () => {
    expect(purchaseAction(lifeos, { status: "loading" })).toMatchObject({ kind: "soon", label: "Pre-order (Soon)", href: null });
  });

  it("announced (coming-soon): 'Pre-order (Soon)' with the server's reason", () => {
    const a = purchaseAction(lifeos, ready(commerce({ reason: "commercial_activation_pending" })));
    expect(a).toMatchObject({ kind: "soon", label: PURCHASE_LABELS.soon, href: null, offer: null });
    expect(a.note).toMatch(/once HCG approves the commercial launch/);
  });

  it("pre-order open: 'Pre-order Now', linked to HCG Store's checkout page for the server's offer only", () => {
    const a = purchaseAction(lifeos, ready(commerce({ state: "preorder-open", offerId: "lifeos-founding-player" }), [OPEN_FOUNDING, ANNOUNCED[1]!]));
    expect(a).toMatchObject({ kind: "preorder", label: "Pre-order Now", href: "/buy/hcg-lifeos?offer=lifeos-founding-player" });
    expect(a.offer?.id).toBe("lifeos-founding-player");
  });

  it("released and on sale: 'Purchase'", () => {
    const standard = offer({ id: "lifeos-standalone", status: "approved-for-sale", window: "open", purchasable: true });
    expect(purchaseAction(lifeos, ready(commerce({ state: "available", offerId: "lifeos-standalone" }), [standard]))).toMatchObject({
      kind: "purchase", label: "Purchase", href: "/buy/hcg-lifeos?offer=lifeos-standalone",
    });
  });

  it("temporarily unavailable: 'Currently Unavailable'", () => {
    const a = purchaseAction(lifeos, ready(commerce({ state: "preorder-unavailable", reason: "payments_unavailable" })));
    expect(a).toMatchObject({ kind: "unavailable", label: "Currently Unavailable", href: null });
    expect(a.note).toMatch(/nothing is charged/);
  });

  it("ended offer: the expired-offer presentation", () => {
    const a = purchaseAction(lifeos, ready(commerce({ state: "founding-expired", foundingEnded: true }), [ANNOUNCED[1]!]));
    expect(a).toMatchObject({ kind: "ended", label: "Founding Edition ended", href: null });
    expect(a.note).toMatch(/has ended/);
  });

  it.each([
    ["the open decision names an offer the server did not list", ready(commerce({ state: "preorder-open", offerId: "lifeos-unknown" }))],
    ["the named offer is not purchasable", ready(commerce({ state: "preorder-open", offerId: "lifeos-founding-player" }))],
    ["the decision comes from the bundled registry, not the server", ready(commerce({ state: "preorder-open", offerId: "lifeos-founding-player" }), [OPEN_FOUNDING], "registry")],
    ["'available' names no offer", ready(commerce({ state: "available", offerId: null }), [OPEN_FOUNDING])],
    ["the state is one this page does not know", ready(commerce({ state: "open-everything" as never, offerId: "lifeos-founding-player" }), [OPEN_FOUNDING])],
  ])("fails closed when %s", (_label, offers) => {
    const a = purchaseAction(lifeos, offers);
    expect(a.href).toBeNull();
    expect(a.kind).toBe("unavailable");
  });
});

// ---------------------------------------------------------------- homepage, with a synthetic HCG Store server
type Answer = "fail" | ShowcaseOffersDoc;
let answer: Answer | null = null;
let calls: { path: string; method: string }[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const doc = (offers: ShowcaseOffer[], c: CommerceState): ShowcaseOffersDoc => ({
  format: "hcg.store.offers/1", product: { id: "hcg-lifeos", slug: "hcg-lifeos", name: "HCG LifeOS" }, serverTime: "2026-12-18T08:00:00.000Z", checkoutAvailable: c.state === "preorder-open", offers, commerce: c,
});

beforeEach(() => {
  answer = null;
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = String(input);
      calls.push({ path, method: (init?.method ?? "GET").toUpperCase() });
      if (!answer) throw new TypeError("Failed to fetch");
      if (path.endsWith("/api/v1/session")) return json({ configured: true, signedIn: false, user: null });
      if (path.endsWith("/api/public/v1/offers/hcg-lifeos")) return answer === "fail" ? json({ error: { code: "unavailable", message: "Unavailable." } }, 503) : json(answer);
      return json({ error: { code: "not_found", message: "Not found." } }, 404);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderHome() {
  return render(
    <CatalogueStateProvider provider={staticProvider(realCatalogue())}>
      <AccountProvider accountService="same-origin-server">
        <MemoryRouter initialEntries={["/"]}>
          <AppRoutes />
        </MemoryRouter>
      </AccountProvider>
    </CatalogueStateProvider>,
  );
}
const flagship = async () => (await screen.findByRole("heading", { level: 2, name: /Turn your ambitions into an adventure/ })).closest("section")!;
const noWrites = () => {
  expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  expect(calls.filter((c) => /checkout|\/buy|orders|payments|stripe/i.test(c.path))).toEqual([]);
};
async function tabBecomesVisible() {
  await act(async () => {
    fireEvent(document, new Event("visibilitychange"));
  });
}

describe("homepage flagship: the button follows HCG Store's decision", () => {
  it("on a static host: 'Pre-order (Soon)', announced 699 and 999 NOK, nothing to buy", async () => {
    renderHome();
    const f = await flagship();
    // Wait for the answer (here: no server, so the bundled registry), not the loading state.
    await vi.waitFor(() => expect(f.querySelector("[data-source='registry']")).not.toBeNull());
    const button = within(f).getByTestId("preorder-button");
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Pre-order (Soon)");
    expect(button).toHaveAccessibleDescription(/Nothing can be bought or charged yet/);
    expect(within(f).getByRole("link", { name: /Explore LifeOS/ })).toHaveAttribute("href", "/apps/hcg-lifeos");
    expect(within(f).getByRole("link", { name: /HCG LifeOS at Hakmi Capital Group/ })).toHaveAttribute("href", "https://beta.hakmicapitalgroup.com/products/hcg-lifeos");
    const prices = within(f).getByRole("list", { name: "LifeOS pricing" });
    expect(prices.textContent).toMatch(/Founding Edition.*699 NOK/);
    expect(prices.textContent).toMatch(/Standard Edition.*999 NOK/);
    expect(f.querySelector("a[href*='/buy/']")).toBeNull();
    // No date, countdown or scarcity: the campaign window belongs to HCG Payments.
    expect(f.textContent).not.toMatch(/\b(20\d\d|countdown|days left|ends in|only \d+ left|hurry)\b/i);
    fireEvent.click(button);
    noWrites();
  });

  it("activation: Soon → Now when the server's decision changes, with no redeploy; back to Soon when it cannot be verified", async () => {
    answer = doc(ANNOUNCED, commerce({ reason: "commercial_activation_pending" }));
    renderHome();
    const f = await flagship();
    await vi.waitFor(() => expect(f.querySelector("[data-commerce-state='coming-soon'][data-source='live']")).not.toBeNull());
    expect(within(f).getByTestId("preorder-button")).toHaveAttribute("data-purchase-state", "soon");

    // HCG Store (following HCG Payments) authorises the Founding pre-order. Same build, same page.
    answer = doc([OPEN_FOUNDING, ANNOUNCED[1]!], commerce({ state: "preorder-open", offerId: "lifeos-founding-player" }));
    await tabBecomesVisible();
    const now = await within(f).findByRole("link", { name: /^Pre-order Now\s*Founding Edition · 699 NOK/ });
    expect(now).toHaveAttribute("href", "/buy/hcg-lifeos?offer=lifeos-founding-player");
    expect(within(f).getByText("Open now")).toBeInTheDocument();

    // The server stops answering: the page fails closed, it never keeps a stale "Now".
    answer = "fail";
    await tabBecomesVisible();
    await vi.waitFor(() => expect(f.querySelector("[data-source='registry']")).not.toBeNull());
    expect(within(f).getByTestId("preorder-button")).toHaveAttribute("data-purchase-state", "soon");
    expect(within(f).getByTestId("preorder-button")).toBeDisabled();
    expect(f.querySelector("a[href*='/buy/']")).toBeNull();
    noWrites();
  });

  it("the homepage and the product page show the same state", async () => {
    answer = doc(ANNOUNCED, commerce({ state: "preorder-unavailable", reason: "campaign_authority_unavailable" }));
    const { unmount } = renderHome();
    const f = await flagship();
    await vi.waitFor(() => expect(within(f).getByTestId("preorder-button")).toHaveTextContent("Currently Unavailable"));
    unmount();
    render(
      <CatalogueStateProvider provider={staticProvider(realCatalogue())}>
        <AccountProvider accountService="same-origin-server">
          <MemoryRouter initialEntries={["/apps/hcg-lifeos"]}>
            <AppRoutes />
          </MemoryRouter>
        </AccountProvider>
      </CatalogueStateProvider>,
    );
    const panel = await screen.findByRole("region", { name: /pricing/i });
    await vi.waitFor(() => expect(within(panel).getByTestId("preorder-button")).toHaveTextContent("Currently Unavailable"));
    noWrites();
  });
});
