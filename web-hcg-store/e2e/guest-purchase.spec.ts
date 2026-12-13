import { expect, test } from "@playwright/test";
import { ACCOUNT, collectErrors, horizontalOverflow } from "./helpers";

/**
 * Guest purchase end to end (docs/GUEST-COMMERCE.md) against the TEST server: email only, the simulated HCG Payments
 * checkout, the completion page that reports what the server verified, and a copied completion URL that grants nothing
 * in another browser. Synthetic data; no money moves.
 */
test("a guest buys with an email address, gets a licence and a download, and a copied link opens nothing elsewhere", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const page = await ctx.newPage();
  const errors = collectErrors(page);
  await page.goto(`${ACCOUNT}/buy/fixture-quasar-shell`, { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { level: 1, name: "Buy Fixture Quasar Shell" })).toBeVisible();
  await expect(page.locator("#main").getByRole("link", { name: "Sign in with HCG Connect" })).toBeVisible();
  await page.getByRole("button", { name: "Continue as a guest" }).click();

  await page.getByLabel("Email address").fill("e2e-guest@example.test");
  const pay = page.getByRole("button", { name: /Order with obligation to pay/ });
  await expect(pay).toBeDisabled();
  const summary = page.getByLabel("Order summary");
  await expect(summary).toContainText("699,00");
  await expect(summary).toContainText("macOS 14 Sonoma or later (TEST)");
  await expect(summary).toContainText("No VAT is charged");
  // The verified seller and the exact documents are shown before payment.
  await expect(page.getByLabel("Seller")).toContainText("HAKMI CAPITAL GROUP");
  await expect(page.getByLabel("Seller")).toContainText("936 378 625");
  await expect(page.getByLabel("Documents for this purchase")).toContainText("DRAFT");
  // Nothing is preselected.
  for (const box of await page.locator(".purchase__form input[type=checkbox], .purchase__form input[type=radio]").all()) await expect(box).not.toBeChecked();
  await page.getByLabel(/I have read and accept/).check();
  await page.getByLabel("Deliver immediately").check();
  await expect(pay).toBeDisabled();
  await page.getByLabel(/I expressly ask HCG to deliver/).check();
  await expect(pay).toBeDisabled();
  await page.getByLabel(/I lose my right of withdrawal/).check();
  expect(await horizontalOverflow(page)).toBe(0);
  await pay.click();

  // The simulated HCG Payments page (test mode only), then back to the approved completion destination.
  await expect(page.getByText("TEST MODE — simulated HCG Payments.")).toBeVisible();
  await page.getByRole("button", { name: "Simulate successful payment" }).click();
  await expect(page).toHaveURL(/\/purchase\/complete\?order=ord_/);
  await expect(page.getByRole("heading", { level: 1, name: "Purchase complete" })).toBeVisible();
  await expect(page.getByLabel("Licence key")).toHaveValue(/^HCGL1\./);
  await expect(page.getByText(/HCG-[A-Z0-9]{4}-[A-Z0-9]{4}/)).toBeVisible();
  expect(await horizontalOverflow(page)).toBe(0);

  await expect(page.getByRole("link", { name: "Download the confirmation (.txt)" })).toBeVisible();
  await expect(page.getByText(/right of withdrawal ends when delivery begins/)).toBeVisible();

  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Download fixture|^Download com\./ }).first().click();
  expect((await dl).suggestedFilename()).toBe("com.example.fixture.quasar.unleashed_1.0.0_iphoneos-arm64.deb");

  // The same completion URL in another browser shows nothing of the purchase.
  const url = page.url();
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await p2.goto(url, { waitUntil: "networkidle" });
  await expect(p2.getByRole("heading", { level: 1, name: "Purchase not available here" })).toBeVisible();
  await expect(p2.getByText(/HCGL1\./)).toHaveCount(0);
  await expect(p2.getByRole("link", { name: /Recover a purchase/ })).toBeVisible();
  expect(errors).toEqual([]);
  await other.close();
  await ctx.close();
});

test("without consent to immediate delivery, the guest keeps the right of withdrawal and can withdraw from the order page", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = collectErrors(page);
  await page.goto(`${ACCOUNT}/buy/fixture-quasar-shell?lang=nb`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Continue as a guest" }).click();
  await page.getByLabel("Email address").fill("e2e-deferred@example.test");
  await expect(page.getByLabel("Selger")).toContainText("enkeltpersonforetak");
  await expect(page.getByLabel("Order summary")).toContainText("Ingen merverdiavgift");
  await page.getByLabel(/Jeg har lest og godtar/).check();
  await page.getByLabel(/Behold angreretten/).check();
  await expect(page.getByLabel("Order summary")).toContainText("Etter at angrefristen på 14 dager er ute.");
  await page.getByRole("button", { name: /Bestill med betalingsforpliktelse/ }).click();
  await page.getByRole("button", { name: "Simulate successful payment" }).click();
  await expect(page).toHaveURL(/\/purchase\/complete\?order=ord_/);
  await expect(page.getByText(/leveres lisensen etter angrefristen/)).toBeVisible();
  await expect(page.getByLabel("Licence key")).toHaveCount(0);
  await page.getByRole("button", { name: "Send melding om bruk av angrerett" }).click();
  await expect(page.getByText(/Melding om angrerett mottatt/)).toBeVisible();

  // The exact document version is readable, with its draft banner.
  const href = await page.locator("a[href^='/legal/digital-purchase-terms/nb/']").first().getAttribute("href");
  await page.goto(`${ACCOUNT}${href}`, { waitUntil: "networkidle" });
  await expect(page.getByText(/UTKAST – gjelder ikke/)).toBeVisible();
  await expect(page.getByText(/SHA-256/)).toBeVisible();
  expect(await horizontalOverflow(page)).toBe(0);
  expect(errors).toEqual([]);
  await ctx.close();
});
