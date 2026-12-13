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
  const pay = page.getByRole("button", { name: /Continue to payment/ });
  await expect(pay).toBeDisabled();
  await expect(page.getByLabel("Order summary")).toContainText("699,00");
  await page.getByLabel(/I accept the/).check();
  await page.getByLabel(/delivered immediately/).check();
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

  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Download / }).click();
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
