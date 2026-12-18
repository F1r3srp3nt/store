import { expect, test } from "@playwright/test";
import { collectErrors, horizontalOverflow, REAL } from "./helpers";

/**
 * STORE-UX-003 homepage on the static storefront (no HCG Store server, as in production today): HCG LifeOS is the first
 * thing after a compact hero, its pre-order control is visible but cannot start anything, and the page stays within
 * the screen at every width.
 */
for (const [label, width, height] of [["desktop", 1440, 900], ["iPhone", 393, 852], ["narrow phone", 320, 700]] as const) {
  test(`homepage on ${label} (${width}px): LifeOS flagship in the first screen, inactive pre-order, no overflow`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width, height } });
    const page = await ctx.newPage();
    const errors = collectErrors(page);
    const writes: string[] = [];
    page.on("request", (r) => {
      if (r.method() !== "GET" || /\/(buy|checkout)\b|\/api\/v1\/(checkout|orders)|payments|stripe/.test(r.url())) writes.push(`${r.method()} ${r.url()}`);
    });
    await page.goto(REAL + "/");
    const title = page.getByRole("heading", { level: 2, name: /Turn your ambitions into an adventure/ });
    await expect(title).toBeVisible();
    // The flagship's headline starts within the first screen.
    expect((await title.boundingBox())!.y).toBeLessThan(height);

    const flagship = page.locator("section.flagship");
    const button = flagship.getByTestId("preorder-button");
    await expect(button).toBeDisabled();
    await expect(button).toHaveText(/Pre-order \(Soon\)/);
    // On a 1440 × 900 laptop the pre-order button itself is in the first screen too.
    if (width >= 1440) expect((await button.boundingBox())!.y).toBeLessThan(height);
    await expect(flagship.getByText("Nothing can be bought or charged yet.", { exact: false })).toBeVisible();
    await expect(flagship.locator(".flagship-founding")).toContainText("699 NOK");
    await expect(flagship.locator(".flagship-founding")).toContainText("999 NOK");
    // Touch targets.
    const explore = flagship.getByRole("link", { name: /Explore LifeOS/ });
    for (const el of [button, explore]) expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await button.click({ force: true });
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("a[href*='/buy/']")).toHaveCount(0);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    await explore.click();
    await expect(page).toHaveURL(/\/apps\/hcg-lifeos$/);
    await expect(page.getByTestId("preorder-button")).toHaveText(/Pre-order \(Soon\)/);
    expect(writes).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
    await ctx.close();
  });
}

test("reduced motion: the flagship's companion does not float", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.goto(REAL + "/");
  const pip = page.locator(".flagship__companion");
  await expect(pip).toBeVisible();
  expect(await pip.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  await ctx.close();
});

test("the integration explorer is one click away and keyboard reachable", async ({ page }) => {
  await page.goto(REAL + "/");
  const summary = page.locator("details.gateway__explore > summary");
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("details.gateway__explore")).toHaveAttribute("open", "");
  await expect(page.locator(".eco__detail")).toBeVisible();
});

test("LifeOS is one click away from every page: header link on desktop, menu tile on phones, first in the footer", async ({ browser }) => {
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await desk.newPage();
  await page.goto(REAL + "/developers");
  const link = page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "LifeOS" });
  await expect(link).toBeVisible();
  await expect(page.locator("footer").getByRole("link", { name: "HCG LifeOS" }).first()).toHaveAttribute("href", "/apps/hcg-lifeos");
  await link.click();
  await expect(page).toHaveURL(/\/apps\/hcg-lifeos$/);
  await expect(page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "LifeOS" })).toHaveAttribute("aria-current", "page");
  await desk.close();

  const phone = await browser.newContext({ viewport: { width: 393, height: 852 } });
  const mobile = await phone.newPage();
  await mobile.goto(REAL + "/apps");
  await mobile.getByRole("button", { name: "Open menu" }).click();
  await mobile.getByRole("navigation", { name: "Primary (mobile)" }).getByRole("link", { name: "LifeOS" }).click();
  await expect(mobile).toHaveURL(/\/apps\/hcg-lifeos$/);
  await phone.close();
});
