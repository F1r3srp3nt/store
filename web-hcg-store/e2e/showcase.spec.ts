import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { collectErrors, horizontalOverflow, REAL } from "./helpers";

/**
 * LifeOS showcase (announced product, no release) on the production build of the real catalogue, at the widths the
 * mission lists. Static host: prices come from the bundled HCG Store offer registry; the pre-order button is disabled.
 */
const WIDTHS = [320, 375, 390, 430, 768, 1024, 1440];
const SHOTS = process.env.HCG_SHOWCASE_SHOTS ? resolve(process.env.HCG_SHOWCASE_SHOTS) : null;

for (const width of WIDTHS) {
  test(`LifeOS showcase at ${width}px: no overflow, artwork whole, purchasing disabled`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    const errors = collectErrors(page);
    await page.goto(`${REAL}/apps/hcg-lifeos`, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: /HCG LifeOS\s+Your life\. Your quests\. Your progress\./ })).toBeVisible();

    // The founding offer, from HCG Store's offer registry. The static host has no server, so the state is
    // "coming soon" and the pre-order button is disabled (docs/PREORDERS.md).
    const offer = page.locator(".showcase-offer").first();
    await expect(offer).toHaveAttribute("data-commerce-state", "coming-soon");
    await expect(offer).toContainText("699 NOK");
    await expect(offer.getByRole("button", { name: /Pre-order LifeOS — 699 NOK · coming soon/ })).toBeDisabled();

    // Nothing wider than the viewport, at any width.
    expect(await horizontalOverflow(page)).toBe(0);
    const wide = await page.evaluate((vw) => {
      const out: string[] = [];
      for (const el of Array.from(document.querySelectorAll<HTMLElement>(".showcase *"))) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.right > vw + 0.5 || r.left < -0.5)) out.push(`${el.tagName.toLowerCase()}.${el.className}`);
      }
      return out.slice(0, 10);
    }, width);
    expect(wide).toEqual([]);

    // The artwork is shown whole (its own aspect ratio, nothing cropped) and loaded at a size suited to the screen.
    const art = page.locator(".showcase-hero__art img");
    await expect(art).toBeVisible();
    const box = await art.evaluate((img: HTMLImageElement) => ({ w: img.clientWidth, h: img.clientHeight, natural: img.naturalWidth, src: img.currentSrc, fit: getComputedStyle(img).objectFit }));
    expect(box.natural).toBeGreaterThan(0);
    expect(Math.abs(box.w / box.h - 1672 / 941)).toBeLessThan(0.02);
    expect(box.fit).not.toBe("cover");
    if (width <= 430) expect(box.src).not.toMatch(/promo-1672/);

    // Readable text: body copy at least 15 px, small labels at least 11 px.
    const fonts = await page.evaluate(() => ({
      lede: parseFloat(getComputedStyle(document.querySelector(".showcase-hero__lede")!).fontSize),
      smallest: Math.min(...Array.from(document.querySelectorAll<HTMLElement>(".showcase p, .showcase li, .showcase span")).filter((e) => e.textContent?.trim()).map((e) => parseFloat(getComputedStyle(e).fontSize))),
    }));
    expect(fonts.lede).toBeGreaterThanOrEqual(15);
    expect(fonts.smallest).toBeGreaterThanOrEqual(11);

    // Touch targets of the interactive controls are at least 44 px high.
    for (const b of await page.locator(".showcase-offer__buy, .quest-demo button, .quest-demo input").all()) {
      const h = (await b.boundingBox())!.height;
      expect(h).toBeGreaterThanOrEqual(43.5);
    }

    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: resolve(SHOTS, `lifeos-${width}.png`), fullPage: true });
    }
    expect(errors).toEqual([]);
    await ctx.close();
  });
}

test("LifeOS illustrative demo completes a quest and levels up (390 px)", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(`${REAL}/apps/hcg-lifeos#demo`);
  const demo = page.getByRole("group", { name: /Illustration/ });
  await demo.getByLabel("A responsibility").fill("Water the plants");
  await demo.getByRole("button", { name: "Make it a quest" }).click();
  await demo.getByRole("button", { name: "Add to the board" }).click();
  await demo.getByRole("button", { name: /Complete quest/ }).click();
  await expect(demo.getByText("Level up! On to the next quest.")).toBeVisible();
  expect(await horizontalOverflow(page)).toBe(0);
  await ctx.close();
});

test("/lifeos short link opens the LifeOS page with the showcase's social head", async ({ page }) => {
  await page.goto(`${REAL}/lifeos?utm_source=linkedin`);
  await expect(page).toHaveURL(/\/apps\/hcg-lifeos\?utm_source=linkedin$/);
  await expect(page.getByRole("heading", { level: 1, name: /^HCG LifeOS/ })).toBeVisible();
});
