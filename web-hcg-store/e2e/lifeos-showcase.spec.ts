import { expect, test } from "@playwright/test";
import { horizontalOverflow, REAL } from "./helpers";

/**
 * The LifeOS commercial presentation on the static storefront (STORE-LIFEOS-SHOWCASE-001): no HCG Store server, so the
 * page shows announced prices and a visible, disabled "Pre-order opening soon" control that cannot start anything.
 */
for (const [label, width, height] of [["desktop", 1440, 900], ["tablet", 820, 1180], ["mobile", 390, 844]] as const) {
  test(`LifeOS page on ${label} (${width}px): announced pricing, inactive pre-order control, no overflow`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width, height } });
    const page = await ctx.newPage();
    const writes: string[] = [];
    page.on("request", (r) => {
      if (r.method() !== "GET" || /\/(buy|checkout)\b|\/api\/v1\/(checkout|orders)|payments/.test(r.url())) writes.push(`${r.method()} ${r.url()}`);
    });
    await page.goto(REAL + "/apps/hcg-lifeos");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Your life. Your world. Your progression.");
    const offer = page.getByRole("region", { name: /pricing/i });
    await expect(offer).toContainText("Announced pricing");
    await expect(offer).toContainText("Founding Edition");
    await expect(offer).toContainText("699");
    await expect(offer).toContainText("Standard Edition");
    await expect(offer).toContainText("999");
    const button = page.getByTestId("preorder-button");
    await expect(button).toBeVisible();
    await expect(button).toBeDisabled();
    await expect(button).toHaveText(/Pre-order opening soon/);
    await button.click({ force: true });
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/apps\/hcg-lifeos$/);
    await expect(page.locator("a[href*='/buy/']")).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await ctx.close();
  });
}

test("LifeOS gallery opens a screenshot full size and closes with Escape", async ({ page }) => {
  await page.goto(REAL + "/apps/hcg-lifeos#gallery");
  const open = page.getByRole("button", { name: /^View full size:/ }).first();
  await open.scrollIntoViewIfNeeded();
  await open.click();
  const viewer = page.getByRole("dialog", { name: "Screenshot viewer" });
  await expect(viewer).toBeVisible();
  await expect(viewer.locator("img").first()).toHaveAttribute("src", /\/screens\//);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(open).toBeFocused();
});

test("/lifeos is a short link to the LifeOS page", async ({ page }) => {
  await page.goto(REAL + "/lifeos");
  await expect(page).toHaveURL(/\/apps\/hcg-lifeos$/);
});
