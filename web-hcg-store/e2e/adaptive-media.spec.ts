/**
 * STORE-MEDIA-002, adaptive product media, in a real browser against the TEST HCG Store (server/test/admin-e2e-server.ts).
 * Uses the real LifeOS Founding Player artwork file (assets/products/hcg-lifeos/showcase.png, 1672 × 941, about 16:9)
 * on the isolated fixture product "Fixture Nebula Pad", and a 3:1 cover on "Fixture Pocket Relay" to check that the
 * default 3:1 layout is unchanged. Nothing here touches a real product or the real catalogue. Screenshots go to
 * $CONTROL_CENTER_SHOTS (default test-results/control-center).
 */
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { png } from "../server/test/png";

const STORE = "http://127.0.0.1:4177";
const IDP = "http://127.0.0.1:4178";
const SHOTS = process.env.CONTROL_CENTER_SHOTS ?? "test-results/control-center";
const ADAPTIVE = "fixture-nebula-pad";
const LEGACY = "fixture-pocket-relay";
const LIFEOS_ART = join("..", "assets", "products", "hcg-lifeos", "showcase.png");
const FILES = join("test-results", "adaptive-media-files");
mkdirSync(SHOTS, { recursive: true });
mkdirSync(FILES, { recursive: true });
const WIDE = join(FILES, "pocket-cover-3x1.png");
writeFileSync(WIDE, png(2400, 800, [30, 120, 90], [240, 240, 240]));

async function grant(sub: string, what: string) {
  expect((await fetch(`${STORE}/__e2e/grant/${sub}/${encodeURIComponent(what)}`, { method: "POST" })).status).toBe(204);
}
async function signIn(browser: Browser, sub: string, returnTo: string, viewport = { width: 1360, height: 900 }): Promise<Page> {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await fetch(`${IDP}/__test/next-user/${sub}`, { method: "POST" });
  const page = await ctx.newPage();
  await page.goto(`${STORE}/auth/login?return_to=${encodeURIComponent(returnTo)}`);
  await page.waitForURL((u) => u.pathname === returnTo.split("?")[0]);
  return page;
}
const shot = async (page: Page, name: string, full = true) => {
  await page.evaluate(() => document.querySelectorAll<HTMLElement>(".site-header, .adm-top").forEach((e) => e.style.setProperty("position", "static", "important")));
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: full });
};

/**
 * Measures artwork in a frame: the frame's and the content's aspect ratios, whether the image is drawn at its own
 * proportions (not stretched), and whether the whole image is inside the visible frame (not cropped).
 */
async function measure(frame: Locator) {
  return frame.evaluate((el) => {
    const f = el.getBoundingClientRect();
    const img = el.querySelector("img")!;
    const r = img.getBoundingClientRect();
    const tol = 1.5;
    return {
      frameAspect: f.width / f.height,
      drawnAspect: r.width / r.height,
      naturalAspect: img.naturalWidth / img.naturalHeight,
      whole: r.left >= f.left - tol && r.right <= f.right + tol && r.top >= f.top - tol && r.bottom <= f.bottom + tol,
      loaded: img.complete && img.naturalWidth > 0,
      currentSrc: img.currentSrc,
      width: f.width,
    };
  });
}

test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

test("the LifeOS 16:9 artwork: uploaded once, shown whole (Adaptive), every display mode and ratio, no new upload needed", async ({ browser }) => {
  await grant("am-owner", "store.publish");
  await grant("am-owner", "store.admin");
  const page = await signIn(browser, "am-owner", `/control-center/products/${ADAPTIVE}/page`);
  const slot = page.getByTestId("slot-cover");
  const pres = page.getByTestId("presentation-cover");
  await expect(slot.getByText(/any aspect ratio \(3:1 frame by default/)).toBeVisible();

  await page.getByTestId("upload-cover").setInputFiles(LIFEOS_ART);
  await expect(page.getByTestId("slot-cover-state")).toContainText("1672 × 941 px");
  await expect(page.getByTestId("slot-cover-state")).toContainText("Adaptive (original aspect ratio)");
  await expect(page.getByTestId("slot-cover-note")).toContainText("shown whole");
  // Responsive sizes are made from the original in the browser and checked by the server; the original is kept.
  await expect(slot.getByTestId("responsive-sizes")).toContainText(/Responsive sizes: 640 px .*1280 px/, { timeout: 30_000 });
  await expect(slot.getByTestId("responsive-sizes")).toContainText(`Original kept unchanged: 1672 × 941 px`);
  await slot.getByLabel("Product cover / card image alt text").fill("HCG LifeOS Founding Player artwork: wordmark, quest, organisation and progression tiles, licence prices and PIP the fox.");

  // Desktop and phone previews of the storefront's own frames: the whole artwork at 1672:941 everywhere.
  const frames = page.getByTestId("frames-cover");
  await expect(frames.locator(".art-frame")).toHaveCount(4);
  for (const f of await frames.locator(".art-frame").all()) {
    await expect.poll(async () => (await measure(f)).loaded).toBe(true);
    const m = await measure(f);
    expect(m.whole).toBe(true);
    expect(Math.abs(m.frameAspect - 1672 / 941)).toBeLessThan(0.02);
    expect(Math.abs(m.drawnAspect - m.naturalAspect)).toBeLessThan(0.01);
  }
  await shot(page, "40-adaptive-media-editor-lifeos-adaptive");

  // Contain in a 1:1 frame: the whole artwork with space around it; no crop tool.
  await pres.getByLabel(/^Contain/).check();
  await pres.getByLabel("Product cover / card image frame aspect ratio").selectOption("1:1");
  await expect(slot.getByRole("button", { name: "Crop / reposition" })).toHaveCount(0);
  const card = frames.locator(".ppe-frames__item[data-surface=card][data-device=desktop] .art-frame");
  let m = await measure(card);
  expect(Math.abs(m.frameAspect - 1)).toBeLessThan(0.02);
  expect(m.whole).toBe(true);
  expect(Math.abs(m.drawnAspect - m.naturalAspect)).toBeLessThan(0.01);
  // On the desktop page banner the 1:1 frame is limited to 4:3, still showing all of it.
  m = await measure(frames.locator(".ppe-frames__item[data-surface=banner][data-device=desktop] .art-frame"));
  expect(Math.abs(m.frameAspect - 4 / 3)).toBeLessThan(0.02);
  expect(m.whole).toBe(true);

  // Cover at 4:5: the crop tool keeps 4:5; zoom, move, reset (the existing controls).
  await pres.getByLabel(/^Cover/).check();
  await pres.getByLabel("Product cover / card image frame aspect ratio").selectOption("4:5");
  await slot.getByRole("button", { name: "Crop / reposition" }).click();
  const tool = slot.getByTestId("crop-tool");
  await expect(tool).toContainText("The frame keeps the 4:5 (portrait) shape");
  const toolBox = await tool.locator(".ppe-croptool__box").boundingBox();
  expect(Math.abs(toolBox!.width / toolBox!.height - 0.8)).toBeLessThan(0.02);
  await tool.getByLabel("Zoom").fill("1.5");
  await tool.getByRole("button", { name: "Move right" }).click();
  m = await measure(card);
  expect(Math.abs(m.frameAspect - 0.8)).toBeLessThan(0.02);
  expect(Math.abs(m.drawnAspect - m.naturalAspect)).toBeLessThan(0.01); // cropped, never stretched
  await shot(page, "41-adaptive-media-editor-cover-4x5");
  await tool.getByRole("button", { name: "Reset" }).click();

  // A custom ratio within limits; one outside them is refused before it is used.
  await pres.getByLabel("Product cover / card image frame aspect ratio").selectOption("custom");
  await pres.getByLabel("Custom ratio width").fill("10");
  await pres.getByLabel("Custom ratio height").fill("1");
  await expect(pres.getByRole("alert")).toContainText("between 9:16 and 4:1");
  await pres.getByLabel("Custom ratio width").fill("21");
  await pres.getByLabel("Custom ratio height").fill("9");
  await pres.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByTestId("slot-cover-state")).toContainText("Cover, Custom 21:9");

  // Back to the whole artwork: Adaptive, the same upload.
  await pres.getByLabel(/^Adaptive/).check();
  await expect(pres.getByLabel("Product cover / card image frame aspect ratio")).toBeDisabled();
  await expect(page.getByTestId("slot-cover-state")).toContainText("Adaptive (original aspect ratio)");
  // The hero defaults to the cover: its preview is the whole artwork too.
  await expect(page.getByTestId("slot-hero-state")).toContainText("Default: the cover is the banner");
  await page.getByRole("button", { name: "Save draft" }).first().click();
  await expect(page.getByText(/Draft saved\. The public page is unchanged/)).toBeVisible();
  await expect(page.getByTestId("changes")).toContainText("Cover / card image replaced with a new image");

  // A 3:1 cover on another product keeps the default 3:1 frame (no display choice is made for it).
  const legacy = await signIn(browser, "am-owner", `/control-center/products/${LEGACY}/page`);
  await legacy.getByTestId("upload-cover").setInputFiles(WIDE);
  await expect(legacy.getByTestId("slot-cover-state")).toContainText("3:1 frame (default)");
  await expect(legacy.getByTestId("slot-cover-note")).toHaveCount(0);
  await legacy.getByTestId("slot-cover").getByLabel("Product cover / card image alt text").fill("Pocket Relay cover");
  await legacy.getByRole("button", { name: "Save draft" }).first().click();
  await expect(legacy.getByText(/Draft saved\. The public page is unchanged/)).toBeVisible();
});

test("drafts stay private; desktop and phone previews of the card grid and the page show the whole artwork", async ({ browser }) => {
  // A visitor sees nothing of the drafts, even with the preview parameter.
  const visitor = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
  for (const path of [`/apps/${ADAPTIVE}`, `/apps?pagePreview=${ADAPTIVE}`]) {
    await visitor.goto(`${STORE}${path}`);
    await expect(visitor.getByRole("heading", { level: 1 })).toBeVisible();
    await visitor.waitForTimeout(500);
    expect(await visitor.locator("img[src*='media/v1/']").count()).toBe(0);
  }
  const f = await (await fetch(`${STORE}/api/public/v1/product-pages`)).json();
  expect(f.products[ADAPTIVE]).toBeUndefined();

  const page = await signIn(browser, "am-owner", `/control-center/products/${ADAPTIVE}/page`);
  await page.getByLabel("Preview view").selectOption("browse");
  const frame = page.frameLocator("[data-testid=page-preview]");
  const art = frame.locator(`[data-product-id=${ADAPTIVE}] .product-cover--art .art-frame`);
  await expect(art).toBeVisible();
  await art.scrollIntoViewIfNeeded(); // lazy-loaded below the preview's fold
  await expect.poll(async () => (await measure(art)).loaded).toBe(true);
  const m = await measure(art);
  expect(m.whole).toBe(true);
  expect(Math.abs(m.frameAspect - 1672 / 941)).toBeLessThan(0.02);
  await page.getByTestId("page-preview").scrollIntoViewIfNeeded();
  await shot(page, "42-adaptive-media-preview-grid-desktop", false);
  await page.getByRole("button", { name: "Mobile" }).click();
  await expect(page.frameLocator("[data-testid=page-preview]").locator(`[data-product-id=${ADAPTIVE}] .art-frame`)).toBeVisible();
  await page.getByTestId("page-preview").scrollIntoViewIfNeeded();
  await shot(page, "43-adaptive-media-preview-grid-mobile", false);
});

test("published: cards stay aligned, the page banner shows the whole artwork, phones too; a responsive size is loaded", async ({ browser }) => {
  await grant("am-publisher", "store.publish");
  await grant("am-publisher", "store.release.publish");
  await grant("am-publisher", "store.admin");
  for (const id of [ADAPTIVE, LEGACY]) {
    const pub = await signIn(browser, "am-publisher", `/control-center/products/${id}/page`);
    await pub.getByLabel(/I reviewed the preview/).check();
    await pub.getByTestId("publish-page").click();
    await expect(pub.getByText(/Published\. Every visitor now sees the new page/)).toBeVisible();
  }
  const feed = await (await fetch(`${STORE}/api/public/v1/product-pages`)).json();
  expect(feed.products[ADAPTIVE].cover.image).toMatchObject({ width: 1672, height: 941, crop: null, presentation: { ratio: "original", fit: "adaptive" } });
  expect(feed.products[ADAPTIVE].cover.image.variants.map((v: { width: number }) => v.width)).toEqual([640, 1280]);
  expect(feed.products[LEGACY].cover.image).toMatchObject({ width: 2400, height: 800, crop: null, presentation: null });

  for (const viewport of [{ width: 1360, height: 900 }, { width: 1024, height: 800 }, { width: 390, height: 844 }]) {
    const v = await (await browser.newContext({ viewport, deviceScaleFactor: 1 })).newPage();
    const bytes: Record<string, number> = {};
    v.on("response", async (r) => { if (r.url().includes("/media/v1/")) bytes[r.url()] = Number(r.headers()["content-length"] ?? 0); });
    await v.goto(`${STORE}/apps`);
    const adaptive = v.locator(`[data-product-id=${ADAPTIVE}] .product-cover--art .art-frame`);
    const legacy = v.locator(`[data-product-id=${LEGACY}] .product-cover--art .art-frame`);
    await expect(adaptive).toBeVisible();
    await adaptive.scrollIntoViewIfNeeded();
    await expect.poll(async () => (await measure(adaptive)).loaded).toBe(true);
    const a = await measure(adaptive);
    expect(a.whole, `whole at ${viewport.width}px`).toBe(true);
    expect(Math.abs(a.frameAspect - 1672 / 941)).toBeLessThan(0.02);
    expect(Math.abs(a.drawnAspect - a.naturalAspect)).toBeLessThan(0.01);
    // Image loading: a responsive WebP size, not the full PNG original, for a card.
    expect(a.currentSrc).toMatch(/\.webp$/);
    const l = await measure(legacy);
    expect(Math.abs(l.frameAspect - 3)).toBeLessThan(0.02); // default 3:1 unchanged
    // Card text aligned in each row; nothing scrolls sideways.
    const rows = await v.locator(".product-grid > li").evaluateAll((lis) => {
      const byRow = new Map<number, number[]>();
      for (const li of lis) {
        if (!li.querySelector(".product-cover--art")) continue; // cards without art start with their text, as before
        const top = Math.round(li.getBoundingClientRect().top);
        const body = li.querySelector(".product-card__body")!.getBoundingClientRect().top;
        byRow.set(top, [...(byRow.get(top) ?? []), body]);
      }
      return [...byRow.values()];
    });
    expect(rows.flat().length).toBeGreaterThanOrEqual(2);
    for (const r of rows) expect(Math.max(...r) - Math.min(...r)).toBeLessThan(1.5);
    expect(await v.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(v, `44-adaptive-media-grid-${viewport.width}`);

    // The product page banner: the whole artwork.
    await v.goto(`${STORE}/apps/${ADAPTIVE}`);
    const banner = v.locator(".product-banner .art-frame");
    await expect(banner).toBeVisible();
    await expect.poll(async () => (await measure(banner)).loaded).toBe(true);
    const b = await measure(banner);
    expect(b.whole).toBe(true);
    expect(Math.abs(b.frameAspect - 1672 / 941)).toBeLessThan(0.02);
    expect(Math.abs(b.drawnAspect - b.naturalAspect)).toBeLessThan(0.01);
    expect(await v.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(v, `45-adaptive-media-page-${viewport.width}`, false);
    // No image response was larger than the original upload.
    const original = statSync(LIFEOS_ART).size;
    for (const n of Object.values(bytes)) expect(n).toBeLessThanOrEqual(original);
    await v.context().close();
  }
});
