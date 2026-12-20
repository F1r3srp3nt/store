import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { collectErrors, horizontalOverflow, REAL } from "./helpers";

/**
 * LIFEOS-PREORDER-001 qualification, end to end, on the REAL storefront build and the shipped catalogue, against the
 * TEST server on 4179 (server/test/lifeos-e2e-server.ts): TEST copies of the LifeOS offers with an approved pre-order
 * policy and test dates, SIMULATED HCG Payments, the draft legal documents. No money moves; nothing is published.
 *
 * The tests share one server (its clock, the Payments switch and the release) and run in order. The clock only moves
 * forward: 15 Dec 2026 → 1 Jan 2027 (founding offer ends) → 2 Mar 2027 (release).
 * Set HCG_CAPTURE_SCREENSHOTS=1 to write the report screenshots to docs/qualification/lifeos-preorder/.
 */
const STORE = "http://127.0.0.1:4179";
const OUT = resolve(import.meta.dirname, "../docs/qualification/lifeos-preorder");
const CAPTURE = !!process.env.HCG_CAPTURE_SCREENSHOTS;
test.describe.configure({ mode: "serial" });

const control = (page: Page, path: string, method = "POST") => page.request.fetch(`${STORE}/__e2e/${path}`, { method });
const desktop = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: CAPTURE ? 2 : 1, reducedMotion: "reduce" as const };
const mobile = { viewport: { width: 390, height: 844 }, deviceScaleFactor: CAPTURE ? 2 : 1, isMobile: true, hasTouch: true, reducedMotion: "reduce" as const };
async function shot(page: Page, name: string, fullPage = false) {
  if (!CAPTURE) return;
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 82, fullPage });
}
async function context(browser: Browser, kind: "desktop" | "mobile") {
  const ctx = await browser.newContext(kind === "desktop" ? desktop : mobile);
  const page = await ctx.newPage();
  return { ctx, page, errors: collectErrors(page) };
}

/** Steps 1–5: offer → review → accept pre-order terms → guest checkout → simulated HCG Payments page. */
async function checkoutAsGuest(page: Page, email: string) {
  await page.getByRole("button", { name: "Continue as a guest" }).click();
  await page.getByLabel("Email address").fill(email);
  const pay = page.getByRole("button", { name: /Pre-order with obligation to pay/ });
  for (const box of await page.locator(".purchase__form input[type=checkbox], .purchase__form input[type=radio]").all()) await expect(box).not.toBeChecked();
  await page.getByLabel(/I have read and accept/).check();
  await expect(pay).toBeDisabled();
  await page.getByTestId("preorder-ack").check();
  await expect(pay).toBeEnabled();
  return pay;
}

let keptOrderUrl = "";


test("the LifeOS page on a static host (no server) is coming soon and sells nothing", async ({ browser }) => {
  const { ctx, page, errors } = await context(browser, "desktop");
  await page.clock.setFixedTime(new Date("2026-12-15T12:00:00Z"));
  await page.goto(`${REAL}/apps/hcg-lifeos`, { waitUntil: "networkidle" });
  const offer = page.locator(".lx-offer");
  await expect(offer).toHaveAttribute("data-commerce-state", "coming-soon");
  await expect(offer.getByRole("button", { name: /Pre-order opening soon/ })).toBeDisabled();
  await expect(offer).toContainText("699 NOK");
  await expect(page.getByRole("link", { name: /^Pre-order|^Buy/ })).toHaveCount(0);
  await shot(page, "01-static-coming-soon-1440");
  expect(errors).toEqual([]);
  await ctx.close();
});

test("desktop: pre-orders open — the page, the Founding offer, PIP, the roadmap and the disclosures", async ({ browser }) => {
  const { ctx, page, errors } = await context(browser, "desktop");
  await control(page, "clock?at=2026-12-15T12:00:00Z");
  await control(page, "payments?down=0");
  await page.goto(`${STORE}/apps/hcg-lifeos`, { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { level: 1, name: /HCG LifeOS/ })).toBeVisible();
  const offer = page.locator(".lx-offer");
  await expect(offer).toHaveAttribute("data-commerce-state", "preorder-open");
  const cta = offer.getByRole("link", { name: "Pre-order Founding Edition · 699 NOK" });
  await expect(cta).toBeVisible();
  await expect(offer).toContainText("Paid pre-order. LifeOS is not released yet");
  // The delivery commitment (expected delivery, long-stop) is shown in checkout before any details are entered.
  await expect(offer).toContainText("Expected delivery, the long-stop date and your cancellation and refund rights are shown before you pay.");
  await expect(offer.locator('[data-offer="lifeos-standalone"]')).toContainText("999 NOK");
  expect(await horizontalOverflow(page)).toBe(0);
  await shot(page, "02-hero-preorder-open-1440");
  await page.locator("#worlds").scrollIntoViewIfNeeded();
  await shot(page, "03-worlds-1440");
  await page.locator("#founding").scrollIntoViewIfNeeded();
  await expect(page.locator("#founding")).toContainText("It is not the experimental Founders Beta");
  await expect(page.locator("#founding").getByRole("link", { name: /^Pre-order/ })).toHaveCount(0);
  await shot(page, "04-founding-offer-1440");
  await page.locator("#future").scrollIntoViewIfNeeded();
  await expect(page.locator("#future .lx-future__item")).toHaveCount(6);
  await shot(page, "05-roadmap-1440");
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "00-lifeos-page-full-1440", true);
  // Accessibility basics: one h1, every image has alt text, the main button is keyboard-reachable.
  await expect(page.locator("h1")).toHaveCount(1);
  for (const img of await page.locator("main img").all()) expect(await img.getAttribute("alt")).not.toBeNull();
  await cta.focus();
  await expect(cta).toBeFocused();
  expect(errors).toEqual([]);
  await ctx.close();
});

test("mobile guest pre-order: pay, verified confirmation, reserved Founding entitlement, duplicate prevention, cancel with full refund", async ({ browser }) => {
  const { ctx, page, errors } = await context(browser, "mobile");
  await page.goto(`${STORE}/apps/hcg-lifeos`, { waitUntil: "networkidle" });
  expect(await horizontalOverflow(page)).toBe(0);
  await shot(page, "10-mobile-hero-390");
  await page.locator(".lx-offer").getByRole("link", { name: "Pre-order Founding Edition · 699 NOK" }).click();
  await expect(page).toHaveURL(/\/buy\/hcg-lifeos\?offer=lifeos-founding-player/);
  await expect(page.getByRole("heading", { level: 1, name: "Pre-order HCG LifeOS" })).toBeVisible();
  // Step 2: the delivery commitment before any details are entered. Step 4: guest, or optional HCG Connect.
  const summary = page.getByTestId("preorder-summary");
  await expect(summary).toContainText("This is a paid pre-order. HCG LifeOS is not available yet");
  await expect(summary).toContainText("1 March 2027");
  await expect(summary).toContainText("you are refunded in full automatically");
  await expect(page.locator("#main").getByRole("link", { name: "Sign in with HCG Connect" })).toBeVisible();
  await shot(page, "11-mobile-checkout-choice-390", true);
  const pay = await checkoutAsGuest(page, "e2e-preorder@example.test");
  const order = page.getByLabel("Order summary");
  await expect(order).toContainText("699,00");
  await expect(order).toContainText("Founding Player status");
  await expect(order).toContainText("Founding PIP cosmetic entitlement");
  await expect(order).toContainText("Reserved with this order and issued in your signed licence at delivery.");
  await expect(page.getByLabel("Documents for this purchase")).toContainText("DRAFT");
  await expect(pay).toHaveText("Pre-order with obligation to pay — 699,00 kr");
  // A1: the withdrawal period runs from the order; delivery inside it only on an optional, unticked request.
  await expect(order).toContainText("14 days from your order (the contract date), not from the release.");
  const early = page.getByTestId("preorder-early");
  await expect(early.getByTestId("preorder-early-consent")).not.toBeChecked();
  await expect(early.getByTestId("preorder-early-ack")).not.toBeChecked();
  await early.getByTestId("preorder-early-consent").check();
  await expect(pay).toBeDisabled(); // both, or neither
  await expect(early).toContainText("Tick both boxes, or neither.");
  await early.getByTestId("preorder-early-consent").uncheck();
  await expect(pay).toBeEnabled();
  expect(await horizontalOverflow(page)).toBe(0);
  await shot(page, "12-mobile-checkout-terms-390", true);
  await pay.click();

  // Step 5: HCG Payments (simulated). Steps 6–9: the Store's verified record, the confirmation, the reservation.
  await expect(page.getByText("TEST MODE — simulated HCG Payments.")).toBeVisible();
  await page.getByRole("button", { name: "Simulate successful payment" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pre-order confirmed" })).toBeVisible();
  await expect(page.getByTestId("purchase-status")).toHaveText("Awaiting product release");
  const status = page.getByTestId("preorder-status");
  await expect(status).toContainText("Your pre-order is paid and confirmed. HCG LifeOS is not available yet. Expected delivery: 1 March 2027.");
  await expect(status).toContainText("Founding PIP cosmetic entitlement");
  await expect(page.getByLabel("Licence key")).toHaveCount(0); // nothing is issued before release
  await expect(page.getByRole("link", { name: "Download the confirmation (.txt)" })).toBeVisible();
  await expect(page.getByText(/HCG-[A-Z0-9]{4}-[A-Z0-9]{4}/)).toBeVisible();
  // Step 10 (St-7): account linking is off at the opening, so nothing promises it.
  await expect(page.getByText(/You can add this pre-order to an HCG account later/)).toHaveCount(0);
  expect(await horizontalOverflow(page)).toBe(0);
  await shot(page, "13-mobile-preorder-confirmed-390", true);
  const orderUrl = page.url();

  // Duplicate prevention: the same browser and email cannot pay twice by accident.
  await page.goto(`${STORE}/buy/hcg-lifeos?offer=lifeos-founding-player`, { waitUntil: "networkidle" });
  const pay2 = await checkoutAsGuest(page, "e2e-preorder@example.test");
  await pay2.click();
  await expect(page.getByRole("alert")).toContainText("You already bought this in this browser with the same email address.");
  await expect(page.getByRole("link", { name: "Open that purchase" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Buy another licence" })).toBeVisible();
  await shot(page, "14-mobile-duplicate-blocked-390");

  // Cancel before delivery: a full refund through HCG Payments (simulated), recorded once.
  await page.goto(orderUrl, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Cancel pre-order" }).click();
  await page.getByTestId("preorder-cancel-confirm").click();
  await expect(page.getByTestId("preorder-status")).toContainText("This pre-order was cancelled and refunded in full.");
  await expect(page.getByRole("heading", { level: 1, name: "Pre-order refunded" })).toBeVisible();
  await expect(page.getByTestId("purchase-status")).toHaveText("Cancelled and refunded in full");
  await shot(page, "15-mobile-cancelled-refunded-390");
  // The only failed request is the refused duplicate (409 already_purchased), by design.
  expect(errors.filter((e) => !/409/.test(e))).toEqual([]);
  await ctx.close();
});

test("declined and cancelled payments create no order to deliver; an abandoned payment is resumed, not duplicated", async ({ browser }) => {
  const { ctx, page, errors } = await context(browser, "desktop");
  // Declined.
  await page.goto(`${STORE}/buy/hcg-lifeos`, { waitUntil: "networkidle" });
  await (await checkoutAsGuest(page, "e2e-declined@example.test")).click();
  await page.getByRole("button", { name: "Simulate declined payment" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Payment not completed" })).toBeVisible();
  await expect(page.getByText("Nothing was delivered")).toBeVisible();
  await expect(page.getByTestId("preorder-status")).not.toContainText("paid and confirmed");
  await shot(page, "20-declined-1440");
  // Cancelled at the payment page.
  await page.goto(`${STORE}/buy/hcg-lifeos`, { waitUntil: "networkidle" });
  await (await checkoutAsGuest(page, "e2e-cancelled@example.test")).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Checkout cancelled|Waiting for payment/ })).toBeVisible();
  // Delayed confirmation: leave the payment page without paying, then start again: the same payment is reused.
  await page.goto(`${STORE}/buy/hcg-lifeos`, { waitUntil: "networkidle" });
  await (await checkoutAsGuest(page, "e2e-delayed@example.test")).click();
  await expect(page.getByText("TEST MODE — simulated HCG Payments.")).toBeVisible();
  const first = page.url();
  await page.goto(`${STORE}/buy/hcg-lifeos`, { waitUntil: "networkidle" });
  await (await checkoutAsGuest(page, "e2e-delayed@example.test")).click();
  await expect(page.getByText("TEST MODE — simulated HCG Payments.")).toBeVisible();
  expect(page.url()).toBe(first);
  await page.getByRole("button", { name: "Simulate successful payment" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pre-order confirmed" })).toBeVisible();
  keptOrderUrl = page.url();
  expect(errors).toEqual([]);
  await ctx.close();
});

test("payment service unavailable: no successful-looking order, the page says so and offers the free notice", async ({ browser }) => {
  const { ctx, page, errors } = await context(browser, "mobile");
  await control(page, "payments?down=1");
  await page.goto(`${STORE}/buy/hcg-lifeos`, { waitUntil: "networkidle" });
  await (await checkoutAsGuest(page, "e2e-outage@example.test")).click();
  await expect(page.getByRole("alert")).toContainText(/Nothing was charged/);
  await expect(page).toHaveURL(/\/buy\/hcg-lifeos/);
  await shot(page, "30-mobile-payments-down-checkout-390");
  await page.goto(`${STORE}/apps/hcg-lifeos`, { waitUntil: "networkidle" });
  const offer = page.locator(".lx-offer");
  await expect(offer).toHaveAttribute("data-commerce-state", "preorder-unavailable");
  await expect(offer.getByRole("button", { name: /Pre-orders temporarily unavailable/ })).toBeDisabled();
  await expect(offer).toContainText("The payment service is not responding right now.");
  await expect(page.getByRole("link", { name: /^Pre-order/ })).toHaveCount(0);
  // Free interest registration, double opt-in.
  await offer.getByLabel("Email address").fill("e2e-interest@example.test");
  await offer.getByLabel(/Email me once when pre-orders/).check();
  await offer.getByRole("button", { name: "Notify me" }).click();
  await expect(offer.getByText(/Check your inbox/)).toBeVisible();
  await shot(page, "31-mobile-unavailable-interest-390");
  const mail = (await (await control(page, "mail?to=e2e-interest@example.test", "GET")).json()) as { template: string; body: string }[];
  const link = /http:\/\/127\.0\.0\.1:4179(\/interest\/confirm\?token=[A-Za-z0-9_-]+)/.exec(mail.find((m) => m.template === "interest-confirm")!.body)![1]!;
  await page.goto(`${STORE}${link}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Registration confirmed" })).toBeVisible();
  // Payments back, and the degraded window (5 minutes) over: pre-orders open again.
  await control(page, "payments?down=0");
  await control(page, "clock?at=2026-12-15T12:30:00Z");
  await page.goto(`${STORE}/apps/hcg-lifeos`, { waitUntil: "networkidle" });
  await expect(page.locator(".lx-offer")).toHaveAttribute("data-commerce-state", "preorder-open");
  // The only failed request is the refused checkout while Payments is down (503), by design.
  expect(errors.filter((e) => !/503/.test(e))).toEqual([]);
  await ctx.close();
});

test("the Founding offer ends at 00:00 Oslo time on 1 January 2027: the page and checkout switch to the regular price", async ({ browser }) => {
  const { ctx, page, errors } = await context(browser, "desktop");
  await control(page, "clock?at=2027-01-01T00:00:00%2B01:00");
  await page.goto(`${STORE}/apps/hcg-lifeos`, { waitUntil: "networkidle" });
  const offer = page.locator(".lx-offer");
  await expect(offer.getByRole("link", { name: "Pre-order Standard Edition · 999 NOK" })).toBeVisible();
  await expect(offer).toContainText("The Founding Edition offer has ended.");
  await expect(page.locator("#founding")).toContainText("The Founding Edition offer has ended.");
  await shot(page, "40-founding-expired-1440");
  await page.goto(`${STORE}/buy/hcg-lifeos?offer=lifeos-founding-player`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Continue as a guest" }).click();
  await expect(page.getByLabel("Order summary")).toContainText("999,00");
  await expect(page.getByLabel("Order summary")).not.toContainText("Founding Player status");
  expect(errors).toEqual([]);
  await ctx.close();
});

test("at release: the kept pre-order is delivered (licence with the Founding entitlement), recovered by email, and the page sells the product normally", async ({ browser }) => {
  const { ctx, page, errors } = await context(browser, "desktop");
  expect(keptOrderUrl).toMatch(/\/purchase\/complete\?order=ord_/);
  await control(page, "clock?at=2027-03-02T12:00:00Z");
  const r = (await (await control(page, "release")).json()) as { delivered: number };
  expect(r.delivered).toBeGreaterThanOrEqual(1);
  const mails = async () => (await (await control(page, "mail?to=e2e-delayed@example.test", "GET")).json()) as { template: string; body: string }[];
  expect((await mails()).some((m) => m.template === "licence-delivered")).toBe(true);
  // Months later the purchase-session cookie has expired, so the order link alone opens nothing...
  await page.goto(keptOrderUrl, { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { level: 1, name: "Purchase not available here" })).toBeVisible();
  // ...and the buyer recovers it with the email address (no account needed).
  await page.goto(`${STORE}/purchases/recover`, { waitUntil: "networkidle" });
  await page.getByLabel("Email address").fill("e2e-delayed@example.test");
  await page.getByRole("button", { name: "Send a code" }).click();
  await expect(page.getByLabel("8-digit code")).toBeVisible();
  const code = /\b(\d{8})\b/.exec((await mails()).find((m) => m.template === "recovery-code")!.body)![1]!;
  await page.getByLabel("8-digit code").fill(code);
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Your purchases" })).toBeVisible();
  // St-7: account linking is off at the opening: no linking section, no button.
  await expect(page.getByRole("heading", { level: 2, name: "Add to an HCG account (optional)" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add to my HCG account" })).toHaveCount(0);
  await shot(page, "50-recovery-without-account-linking-1440");
  await page.getByRole("link", { name: "HCG LifeOS" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Purchase complete" })).toBeVisible();
  await expect(page.getByTestId("purchase-status")).toHaveText("Licence available");
  await expect(page.getByLabel("Licence key")).toHaveValue(/^HCGL1\./);
  await expect(page.getByTestId("preorder-status")).toContainText("Founding PIP cosmetic entitlement");
  await shot(page, "51-delivered-at-release-1440");
  // Option A: the Store's own release never reopens sales. Until HCG Payments confirms the commercial release the
  // page shows the purchases as paused (docs/RELEASE-AUTHORITY.md).
  await page.goto(`${STORE}/apps/hcg-lifeos`, { waitUntil: "networkidle" });
  const offer = page.locator(".lx-offer");
  await expect(offer).toHaveAttribute("data-commerce-state", "paused");
  await expect(offer.getByRole("button", { name: /Purchases temporarily paused/ })).toBeDisabled();
  await expect(offer.getByRole("status")).toContainText("paused while the release is verified");
  await expect(offer.getByRole("link", { name: /^Buy / })).toHaveCount(0);
  await shot(page, "52a-paused-until-commercial-release-1440");
  // HCG Payments confirms the commercial release: the product sells normally.
  await control(page, "payments-release");
  await page.goto(`${STORE}/apps/hcg-lifeos`, { waitUntil: "networkidle" });
  await expect(offer).toHaveAttribute("data-commerce-state", "available");
  await expect(offer.getByRole("link", { name: "Buy Standard Edition · 999 NOK" })).toBeVisible();
  await expect(offer).not.toContainText("Paid pre-order");
  await shot(page, "52-available-after-release-1440");
  // The only failed request is the expired-session order link (404), by design.
  expect(errors.filter((e) => !/^404 \/api\/v1\/orders\/ord_/.test(e))).toEqual([]);
  await ctx.close();
});
