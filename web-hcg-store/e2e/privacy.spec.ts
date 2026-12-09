import { expect, test } from "@playwright/test";
import { collectErrors, FIXTURE, horizontalOverflow, REAL } from "./helpers";

/**
 * Privacy notices, signed out, on desktop and phone widths. The fixture build has a published TEST Store notice, a
 * published TEST product notice, a third-party product with its publisher's policy, and notices in preparation; the
 * real build has every notice in preparation (only its factual status, never draft text).
 */
const SHOTS = "test-results/privacy";

for (const [name, viewport] of [["desktop", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
  test.describe(`privacy pages (${name}, signed out)`, () => {
    test.use({ viewport });

    test("a published notice shows its version, effective and last-updated dates, every section and its version history", async ({ page }) => {
      const errors = collectErrors(page);
      await page.goto(FIXTURE + "/privacy");
      await expect(page.getByRole("heading", { level: 1, name: "HCG Store Privacy Policy" })).toBeVisible();
      const meta = page.getByTestId("privacy-meta");
      await expect(meta).toContainText("Version1.1");
      await expect(meta).toContainText("Effective1 November 2026");
      await expect(meta).toContainText("Last updated20 November 2026");
      for (const h of ["What this notice covers", "Who is responsible", "What we process, why, and on what legal basis", "Service providers and recipients", "Transfers outside the EEA", "How long we keep it", "Your rights", "Questions and complaints", "Changes to this notice", "Version history"]) {
        await expect(page.getByRole("heading", { level: 2, name: h })).toBeVisible();
      }
      await expect(page.getByTestId("privacy-history").locator("tbody tr")).toHaveCount(2);
      await expect(page.getByRole("link", { name: "https://www.datatilsynet.no" })).toHaveAttribute("href", "https://www.datatilsynet.no");
      expect(await horizontalOverflow(page)).toBe(0);
      await page.screenshot({ path: `${SHOTS}/store-${name}.png`, fullPage: true });
      expect(errors).toEqual([]);
    });

    test("product notices: published, the publisher's own policy for a third-party app, and not published yet", async ({ page }) => {
      await page.goto(FIXTURE + "/privacy/fixture-orbit-notes");
      await expect(page.getByRole("heading", { level: 1, name: "Fixture Orbit Notes Privacy Policy" })).toBeVisible();
      await expect(page.getByTestId("privacy-meta")).toContainText("Version1.1");
      await expect(page.getByTestId("privacy-store-note").getByRole("link")).toHaveAttribute("href", "/privacy");
      expect(await horizontalOverflow(page)).toBe(0);

      await page.goto(FIXTURE + "/privacy/fixture-quasar-shell");
      const pub = page.getByTestId("publisher-policy");
      await expect(pub).toContainText("is published by Quasar Labs (TEST publisher), not by Hakmi Capital Group");
      await expect(page.getByTestId("publisher-policy-link")).toHaveAttribute("href", "https://quasar.example/privacy");
      await page.screenshot({ path: `${SHOTS}/third-party-${name}.png`, fullPage: true });

      await page.goto(FIXTURE + "/privacy/fixture-signal-desk");
      await expect(page.getByTestId("privacy-not-published")).toContainText("is being finalised and is not published yet");
      await expect(page.getByTestId("privacy-meta")).toHaveCount(0);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    });

    test("the product listing and the footer link to the privacy policy", async ({ page }) => {
      await page.goto(FIXTURE + "/apps/fixture-orbit-notes");
      const link = page.getByTestId("product-privacy-link").first();
      await expect(link).toBeVisible();
      await link.click();
      await expect(page).toHaveURL(/\/privacy\/products\/fixture-orbit-notes$/);
      await expect(page.getByRole("heading", { level: 1, name: "Fixture Orbit Notes Privacy Policy" })).toBeVisible();
      await page.getByTestId("footer-privacy").click();
      await expect(page).toHaveURL(/\/privacy$/);
    });

    test("Privacy Centre: the legacy address redirects, every page is public, and Norwegian works", async ({ page }) => {
      const errors = collectErrors(page);
      await page.goto(FIXTURE + "/privacy/fixture-orbit-notes");
      await expect(page).toHaveURL(/\/privacy\/products\/fixture-orbit-notes$/);
      await expect(page.getByTestId("privacy-declaration")).toBeVisible();
      for (const [path, h1] of [["/privacy/products", "Product privacy"], ["/privacy/cookies", "Cookies and browser storage"], ["/privacy/rights", "Your privacy rights"], ["/privacy/changelog", "Changes"], ["/terms", "Terms of use"]] as const) {
        await page.goto(FIXTURE + path);
        await expect(page.getByRole("heading", { level: 1, name: h1 })).toBeVisible();
        expect(await horizontalOverflow(page)).toBe(0);
      }
      await page.goto(FIXTURE + "/privacy/rights?lang=nb");
      await expect(page.getByRole("heading", { level: 1, name: "Dine personvernrettigheter" })).toBeVisible();
      await expect(page.getByTestId("privacy-request-closed")).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/rights-nb-${name}.png`, fullPage: true });
      expect(errors).toEqual([]);
    });

    test("the real build: HCG Mail's prepared declaration is marked as not reviewed", async ({ page }) => {
      await page.goto(REAL + "/privacy/products/hcg-mail");
      await expect(page.getByTestId("privacy-declaration-prepared")).toContainText("not yet reviewed or approved");
      await expect(page.getByTestId("privacy-declaration-approved")).toHaveCount(0);
      expect(await horizontalOverflow(page)).toBe(0);
      await page.screenshot({ path: `${SHOTS}/real-hcg-mail-declaration-${name}.png`, fullPage: true });
    });

    test("the real build: every notice states that it is not published yet, without draft text", async ({ page }) => {
      await page.goto(REAL + "/privacy");
      await expect(page.getByTestId("privacy-not-published")).toContainText("HCG Store's privacy notice is being finalised");
      await page.goto(REAL + "/privacy/hcg-mail");
      await expect(page.getByTestId("privacy-not-published")).toContainText("The privacy notice for HCG Mail is being finalised");
      expect(await page.content()).not.toMatch(/⟦|Q\d+⟧/);
      expect(await horizontalOverflow(page)).toBe(0);
      await page.screenshot({ path: `${SHOTS}/real-hcg-mail-${name}.png`, fullPage: true });
    });
  });
}
