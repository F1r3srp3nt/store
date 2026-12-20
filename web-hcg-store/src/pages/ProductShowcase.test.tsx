/**
 * The LifeOS commercial presentation (STORE-LIFEOS-SHOWCASE-001): what the page shows for each answer HCG Store's
 * server can give, and that it never sells, dates or charges anything on its own.
 *
 * Prices on a static host come from the bundled offer registry (server/data/offers.json), which holds only "announced"
 * offers. The button's state comes only from the server's `commerce` decision; the fixtures below stand in for it.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../account/account-context";
import { AppRoutes } from "../App";
import { CatalogueStateProvider } from "../app/catalogue-context";
import type { CommerceState, ShowcaseOffer, ShowcaseOffersDoc } from "../domain/showcase-offers";
import { realCatalogue, staticProvider } from "../test/fixtures";

type Offers = "404" | "fail" | ShowcaseOffersDoc;
let server: null | { offers: Offers } = null;
let calls: { path: string; method: string }[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  server = null;
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = String(input);
      calls.push({ path, method: (init?.method ?? "GET").toUpperCase() });
      if (!server) throw new TypeError("Failed to fetch");
      if (path.endsWith("/api/v1/session")) return json({ configured: true, signedIn: false, user: null });
      if (path.endsWith("/api/v1/interest") && init?.method === "POST") return json({ status: "pending" }, 202);
      if (path.endsWith("/api/public/v1/offers/hcg-lifeos")) {
        if (server.offers === "404") return json({ error: { code: "not_found", message: "Not found." } }, 404);
        if (server.offers === "fail") return json({ error: { code: "unavailable", message: "Unavailable." } }, 503);
        return json(server.offers);
      }
      return json({ error: { code: "not_found", message: "Not found." } }, 404);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderAt(path: string) {
  return render(
    <CatalogueStateProvider provider={staticProvider(realCatalogue())}>
      <AccountProvider accountService="same-origin-server">
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>
      </AccountProvider>
    </CatalogueStateProvider>,
  );
}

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
const doc = (offers: ShowcaseOffer[], c?: CommerceState, checkoutAvailable = false): ShowcaseOffersDoc => ({
  format: "hcg.store.offers/1",
  product: { id: "hcg-lifeos", slug: "hcg-lifeos", name: "HCG LifeOS" },
  serverTime: "2026-12-17T08:00:00.000Z",
  checkoutAvailable,
  offers,
  ...(c ? { commerce: c } : {}),
});
const ANNOUNCED = [offer({ id: "lifeos-founding-player" }), offer({ id: "lifeos-standalone" })];

const button = () => screen.getByTestId("preorder-button");
const panel = async () => screen.findByRole("region", { name: /pricing/i });
const noCheckoutLink = (c: HTMLElement) => {
  expect(c.querySelector("a[href*='/buy/']")).toBeNull();
  expect(screen.queryByRole("link", { name: /^(pre-order|buy) /i })).toBeNull();
};
/** No date of any kind: campaign dates belong to HCG Payments and are not published. */
const DATE = /\b(20\d\d|\d{1,2}\.\s?\d{1,2}\.|january|february|march|april|may|june|july|august|september|october|november|december|countdown|days left|ends in)\b/i;
/** Nothing may write to the server or start a checkout from this page in an inactive state. */
const noWrites = () => {
  expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  expect(calls.filter((c) => /checkout|\/buy|orders|payments/i.test(c.path))).toEqual([]);
};

describe("LifeOS page: inactive (before authorisation)", () => {
  it("on a static host shows the announced prices and a visible but disabled 'Pre-order opening soon'", async () => {
    const { container } = renderAt("/apps/hcg-lifeos");
    expect(await screen.findByRole("heading", { level: 1, name: /Your life\. Your world\. Your progression\./ })).toBeInTheDocument();
    const p = await panel();
    expect(p).toHaveAttribute("data-commerce-state", "coming-soon");
    expect(p).toHaveAttribute("data-source", "registry");
    expect(within(p).getByText("Announced pricing")).toBeInTheDocument();
    expect(within(p).getByText("Founding Edition")).toBeInTheDocument();
    expect(within(p).getByText("Standard Edition")).toBeInTheDocument();
    expect(within(p).getByText(/699\sNOK|699 NOK|NOK\s?699/)).toBeInTheDocument();
    expect(within(p).getByText(/999\sNOK|999 NOK|NOK\s?999/)).toBeInTheDocument();
    expect(within(p).getAllByText("one-time purchase")).toHaveLength(2);
    expect(within(p).queryByText(/per (month|year)|subscription plan/i)).toBeNull();
    expect(button()).toBeVisible();
    expect(button()).toBeDisabled();
    expect(button()).toHaveTextContent("Pre-order opening soon");
    expect(button()).toHaveAccessibleDescription(/Nothing can be bought or charged yet/);
    noCheckoutLink(container);
    expect(p.textContent).not.toMatch(DATE);
    expect(container.querySelector(".lx-sticky")).toBeNull();
  });

  it("clicking the inactive control does nothing and creates no payment session", async () => {
    server = { offers: "404" };
    renderAt("/apps/hcg-lifeos");
    await panel();
    fireEvent.click(button());
    fireEvent.keyDown(button(), { key: "Enter" });
    expect(screen.getByRole("heading", { level: 1, name: /Your life/ })).toBeInTheDocument();
    noWrites();
  });

  it.each([
    ["the server has no offers view (404)", "404" as Offers],
    ["the offers view fails", "fail" as Offers],
    ["the server gives prices but no button decision", doc([offer({ id: "lifeos-founding-player", status: "approved-for-sale", window: "open", purchasable: true })])],
  ])("falls back to 'opening soon' when %s", async (_label, offers) => {
    server = { offers };
    const { container } = renderAt("/apps/hcg-lifeos");
    const p = await panel();
    expect(p).toHaveAttribute("data-source", "registry");
    expect(p).toHaveAttribute("data-commerce-state", "coming-soon");
    expect(button()).toBeDisabled();
    noCheckoutLink(container);
    noWrites();
  });

  it("live 'coming-soon' keeps the control disabled even if an offer claims to be purchasable", async () => {
    server = { offers: doc([offer({ id: "lifeos-founding-player", purchasable: true, window: "open" }), ANNOUNCED[1]!], commerce({ reason: "commercial_activation_pending" })) };
    const { container } = renderAt("/apps/hcg-lifeos");
    const p = await panel();
    expect(p).toHaveAttribute("data-source", "live");
    expect(button()).toBeDisabled();
    expect(screen.getByText(/once HCG approves the commercial launch/)).toBeInTheDocument();
    noCheckoutLink(container);
  });
});

describe("LifeOS page: server-authorised states (isolated fixtures)", () => {
  it("preorder-open links the authoritative Founding offer to the guest checkout", async () => {
    const founding = offer({ id: "lifeos-founding-player", status: "approved-for-sale", window: "open", purchasable: true });
    server = {
      offers: doc([founding, ANNOUNCED[1]!], commerce({ state: "preorder-open", offerId: "lifeos-founding-player", preorder: { expectedDelivery: null, longStop: null, platforms: ["macOS 14 or later"], includedAtDelivery: [] } }), true),
    };
    const { container } = renderAt("/apps/hcg-lifeos");
    const p = await panel();
    expect(within(p).getByText("Pre-orders open")).toBeInTheDocument();
    const link = await screen.findByTestId("preorder-button");
    expect(link.tagName).toBe("A");
    expect(link).toHaveAttribute("href", "/buy/hcg-lifeos?offer=lifeos-founding-player");
    expect(link).toHaveTextContent(/^Pre-order Founding Edition · .*699/);
    expect(within(p).getByText("Founding offer · open now")).toBeInTheDocument();
    expect(within(p).getByLabelText("Pre-order terms")).toHaveTextContent(/Paid pre-order/);
    expect(container.querySelector(".lx-sticky a")).toHaveAttribute("href", "/buy/hcg-lifeos?offer=lifeos-founding-player");
    noWrites();
  });

  it("a preorder-open decision naming an offer the server did not list stays disabled", async () => {
    server = { offers: doc(ANNOUNCED, commerce({ state: "preorder-open", offerId: "lifeos-unknown" }), true) };
    const { container } = renderAt("/apps/hcg-lifeos");
    await panel();
    expect(button()).toBeDisabled();
    noCheckoutLink(container);
  });

  it("preorder-unavailable explains honestly and blocks checkout", async () => {
    server = { offers: doc(ANNOUNCED, commerce({ state: "preorder-unavailable", reason: "campaign_authority_unavailable" })) };
    const { container } = renderAt("/apps/hcg-lifeos");
    await panel();
    expect(button()).toBeDisabled();
    expect(button()).toHaveTextContent("Pre-orders temporarily unavailable");
    expect(screen.getByRole("status")).toHaveTextContent(/could not be confirmed right now, so nothing can be bought/);
    noCheckoutLink(container);
  });

  it("paused for release verification: no checkout link even when an offer was approved, and the reason is announced", async () => {
    const founding = offer({ id: "lifeos-founding-player", status: "approved-for-sale", window: "open", purchasable: false });
    server = { offers: doc([founding, ANNOUNCED[1]!], commerce({ state: "paused", reason: "release_verification", offerId: "lifeos-founding-player" })) };
    const { container } = renderAt("/apps/hcg-lifeos");
    await panel();
    expect(button()).toBeDisabled();
    expect(button()).toHaveTextContent("Purchases temporarily paused");
    expect(screen.getByRole("status")).toHaveTextContent(/paused while the release is verified\. Existing orders, cancellations and refunds are not affected/);
    noCheckoutLink(container);
  });

  it("after the Founding campaign the expired price is not purchasable", async () => {
    server = { offers: doc([ANNOUNCED[1]!], commerce({ state: "founding-expired", foundingEnded: true })) };
    const { container } = renderAt("/apps/hcg-lifeos");
    const p = await panel();
    expect(within(p).getByText("The Founding Edition offer has ended.")).toBeInTheDocument();
    expect(within(p).queryByText(/699/)).toBeNull();
    expect(button()).toBeDisabled();
    expect(button()).toHaveTextContent("Standard Edition opening soon");
    noCheckoutLink(container);
  });

  it("after the campaign the Standard offer is linked once authorised", async () => {
    const standard = offer({ id: "lifeos-standalone", status: "approved-for-sale", window: "open", purchasable: true });
    server = { offers: doc([standard], commerce({ state: "preorder-open", offerId: "lifeos-standalone", foundingEnded: true }), true) };
    renderAt("/apps/hcg-lifeos");
    const link = await screen.findByRole("link", { name: /^Pre-order Standard Edition · .*999/ });
    expect(link).toHaveAttribute("href", "/buy/hcg-lifeos?offer=lifeos-standalone");
    expect(screen.queryByRole("link", { name: /699/ })).toBeNull();
  });

  it("available (released, authorised) offers a purchase from the server's state", async () => {
    const standard = offer({ id: "lifeos-standalone", status: "approved-for-sale", window: "open", purchasable: true });
    server = { offers: doc([standard], commerce({ state: "available", offerId: "lifeos-standalone", foundingEnded: true }), true) };
    renderAt("/apps/hcg-lifeos");
    const link = await screen.findByRole("link", { name: /^Buy Standard Edition · .*999/ });
    expect(link).toHaveAttribute("href", "/buy/hcg-lifeos?offer=lifeos-standalone");
    expect(screen.getByText("Available now")).toBeInTheDocument();
  });

  it("offers free interest registration only when the server does: unticked consent, one POST to /api/v1/interest, no checkout", async () => {
    const consent = { version: "2026-12-15.1", text: "Email me once when pre-orders for this product open." };
    server = { offers: doc(ANNOUNCED, commerce({ state: "preorder-unavailable", reason: "payments_unavailable", interestRegistration: true, interestConsent: consent })) };
    const { container } = renderAt("/apps/hcg-lifeos");
    const p = await panel();
    const notify = within(p).getByRole("button", { name: "Notify me" });
    const box = within(p).getByLabelText(/Email me once when pre-orders/);
    expect(box).not.toBeChecked();
    expect(notify).toBeDisabled();
    fireEvent.change(within(p).getByLabelText("Email address"), { target: { value: "reader@example.com" } });
    expect(notify).toBeDisabled(); // consent is never assumed
    fireEvent.click(box);
    expect(notify).toBeEnabled();
    fireEvent.click(notify);
    expect(await within(p).findByText(/Check your inbox: confirm your address/)).toBeInTheDocument();
    expect(calls.filter((c) => c.method !== "GET").map((c) => c.path)).toEqual(["/api/v1/interest"]);
    noCheckoutLink(container);
  });

  it("shows no interest form when the server does not offer registration, or while pre-orders are open", async () => {
    const consent = { version: "2026-12-15.1", text: "Email me once when pre-orders for this product open." };
    server = { offers: doc(ANNOUNCED, commerce({ state: "coming-soon", reason: "commercial_activation_pending" })) };
    renderAt("/apps/hcg-lifeos");
    expect(within(await panel()).queryByRole("button", { name: "Notify me" })).toBeNull();
    cleanup();
    const founding = offer({ id: "lifeos-founding-player", status: "approved-for-sale", window: "open", purchasable: true });
    server = { offers: doc([founding, ANNOUNCED[1]!], commerce({ state: "preorder-open", offerId: "lifeos-founding-player", interestRegistration: true, interestConsent: consent }), true) };
    renderAt("/apps/hcg-lifeos");
    expect(within(await panel()).queryByRole("button", { name: "Notify me" })).toBeNull();
  });
});

describe("LifeOS page: content", () => {
  it("tells the story in the directed sections, with the official banner and icon", async () => {
    const { container } = renderAt("/apps/hcg-lifeos");
    await panel();
    for (const h of ["Turn your ambitions into quests", "Build your personal operating environment", "Make progress visible", "Choose your world", "Your data. Your control.", "The future of LifeOS"]) {
      // The directed section titles (the catalogue writes them as sentences, with a full stop).
      expect(screen.getByRole("heading", { level: 2, name: new RegExp(`^${h.replace(/\./g, "\\.")}\\.?$`) })).toBeInTheDocument();
    }
    expect(screen.getByText(/transforms real-world ambitions into quests, missions and measurable progression/)).toBeInTheDocument();
    expect(container.querySelector(".lx-hero img[src*='/media/products/hcg-lifeos/banner']")).not.toBeNull();
    expect(container.querySelector(".lx-hero img[src*='/media/products/hcg-lifeos/icon']")).not.toBeNull();
    // One h1, and no heading level is skipped.
    const levels = [...container.querySelectorAll("h1,h2,h3,h4")].map((h) => Number(h.tagName[1]));
    expect(levels.filter((l) => l === 1)).toHaveLength(1);
    levels.forEach((l, i) => i > 0 && expect(l - levels[i - 1]!).toBeLessThanOrEqual(1));
  });

  it("keeps the Founding Edition apart from the Founders Beta and the roadmap labelled", async () => {
    renderAt("/apps/hcg-lifeos");
    await panel();
    const founding = screen.getByRole("region", { name: /Founding Edition/ });
    expect(founding.textContent).toMatch(/not the (experimental )?Founders Beta/i);
    expect(founding.textContent).not.toMatch(/lifetime upgrades?|exclusive skin|guaranteed/i);
    expect(founding.textContent).not.toMatch(DATE);
    const future = screen.getByRole("region", { name: /^The future of LifeOS/ });
    for (const label of [/^Founders Beta · experimental$/, /^Prototype$/, /^Planned$/, /^In development · separate app$/]) expect(within(future).getAllByText(label).length).toBeGreaterThan(0);
    // LifeOS review (17 Dec): Pets is an Apple Watch prototype, not installed and without reminders.
    expect(future.textContent).not.toMatch(/reminder/i);
    expect(within(future).getByText(/early Apple Watch prototype\. Not installed, not for sale\./)).toBeInTheDocument();
  });

  it("never shows fabricated stats, ratings, dollar prices or download links", async () => {
    const { container } = renderAt("/apps/hcg-lifeos");
    await panel();
    const text = container.textContent ?? "";
    for (const re of [/\b\d[\d,.]*\s*(downloads|installs|users)\b/i, /\brating/i, /\d\s*reviews?\b|\bwrite a review\b/i, /★/, /[$€£]\s?\d/, /released\b.*version/i]) expect(text).not.toMatch(re);
    expect(screen.queryByRole("link", { name: /^download/i })).toBeNull();
  });

  it("/lifeos is a short link to the product page", async () => {
    renderAt("/lifeos");
    expect(await screen.findByRole("heading", { level: 1, name: /Your life\. Your world\. Your progression\./ })).toBeInTheDocument();
  });
});

describe("Discover card", () => {
  it("shows 'Preparing for commercial release' and the announced prices, never as released", async () => {
    const { container } = renderAt("/apps");
    const card = await vi.waitFor(() => {
      const el = [...container.querySelectorAll("article.product-card")].find((a) => a.textContent?.includes("HCG LifeOS"));
      if (!el) throw new Error("no LifeOS card yet");
      return el as HTMLElement;
    });
    expect(card.textContent).toMatch(/Preparing for commercial release/);
    expect(card.textContent).not.toMatch(/In development|Released|Version 0\.2\.0/);
    const announced = card.querySelector(".product-card__announced")!;
    expect(announced.textContent).toMatch(/Announced/);
    expect(announced.textContent).toMatch(/Founding\s*699\sNOK.*Standard\s*999\sNOK/);
    expect(card.textContent).toMatch(/Turn real-world ambitions into quests/);
  });
});
