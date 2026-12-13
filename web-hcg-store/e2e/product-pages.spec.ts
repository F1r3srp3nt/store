/**
 * Product page editor in a real browser against the TEST HCG Store (server/test/admin-e2e-server.ts): mock HCG Connect,
 * TEST entitlement ledger, fixture catalogue. Uses the isolated fixture product "Fixture Orbit Notes"; nothing here
 * touches a real product. Screenshots go to $CONTROL_CENTER_SHOTS (default test-results/control-center).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { png } from "../server/test/png";

const STORE = "http://127.0.0.1:4177";
const IDP = "http://127.0.0.1:4178";
const SHOTS = process.env.CONTROL_CENTER_SHOTS ?? "test-results/control-center";
const PRODUCT = "fixture-orbit-notes";
const FILES = join("test-results", "product-page-files");
mkdirSync(SHOTS, { recursive: true });
mkdirSync(FILES, { recursive: true });
const file = (name: string, bytes: Buffer) => { const p = join(FILES, name); writeFileSync(p, bytes); return p; };
const ICON = file("orbit-icon.png", png(1024, 1024, [40, 200, 220], [10, 30, 60]));
const COVER = file("orbit-cover.png", png(2400, 1200, [110, 60, 210], [240, 220, 90])); // 2:1 → needs a 3:1 crop
const HERO = file("orbit-hero.png", png(3000, 1000, [220, 90, 50], [250, 250, 250]));
const MAC1 = file("orbit-mac-main.png", png(1440, 900, [28, 32, 40], [90, 200, 255]));
const MAC2 = file("orbit-mac-settings.png", png(1440, 900, [40, 28, 32], [255, 150, 90]));
const WIN = file("orbit-windows.png", png(1280, 800, [0, 80, 160], [255, 255, 255]));
const IOS = file("orbit-iphone.png", png(645, 1398, [10, 120, 70], [255, 255, 255]));
const NOT_AN_IMAGE = file("notes.png", Buffer.from("this is not an image"));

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

test.describe.configure({ mode: "serial" });
test.setTimeout(180_000);

test("an editor uploads an icon, a cover, a banner and platform screenshots; reorders, captions, removes; saves; it persists after reload", async ({ browser }) => {
  await grant("pp-owner", "store.publish");
  await grant("pp-owner", "store.admin");
  const page = await signIn(browser, "pp-owner", "/control-center/products");
  // Find the product and open its page editor.
  await page.getByLabel("Search products").fill("orbit");
  await expect(page.getByRole("button", { name: "Edit product page: Fixture Orbit Notes" })).toBeVisible();
  await page.getByRole("button", { name: /Fixture Orbit Notes/ }).first().click();
  await page.getByTestId("edit-product-page").click();
  const editor = page.getByTestId("product-page-editor");
  await expect(editor.getByRole("heading", { name: "Fixture Orbit Notes" })).toBeVisible();
  for (const s of ["Product details", "Images and screenshots", "Releases and downloads", "Preview and publication"]) await expect(editor.getByRole("heading", { name: s, exact: true })).toBeVisible();
  // Limits are shown before uploading.
  await expect(page.getByTestId("slot-icon").getByText(/PNG, JPEG or WebP · up to 2\.0 MB · at least 256 × 256 px · recommended 1024 × 1024 px/)).toBeVisible();

  // A file that is not an image: an actionable error, nothing else changes.
  await page.getByTestId("upload-icon").setInputFiles(NOT_AN_IMAGE);
  await expect(page.getByTestId("slot-icon").getByRole("alert")).toContainText(/not a PNG, JPEG or WebP image/);
  await expect(page.getByTestId("slot-icon-state")).toContainText("Default");

  await page.getByTestId("upload-icon").setInputFiles(ICON);
  await expect(page.getByTestId("slot-icon-state")).toContainText("Uploaded image · 1024 × 1024 px");
  // A 2:1 cover is shown whole at first (Adaptive, STORE-MEDIA-002); Cover at 3:1 opens the crop tool (never
  // stretched): zoom and reposition, as before.
  await page.getByTestId("upload-cover").setInputFiles(COVER);
  await expect(page.getByTestId("slot-cover-note")).toContainText("shown whole (Adaptive)");
  await page.getByTestId("presentation-cover").getByLabel(/^Cover/).check();
  await expect(page.getByTestId("presentation-cover").getByLabel("Product cover / card image frame aspect ratio")).toHaveValue("3:1");
  await page.getByTestId("slot-cover").getByRole("button", { name: "Crop / reposition" }).click();
  await expect(page.getByTestId("slot-cover").getByTestId("crop-tool")).toBeVisible();
  await page.getByTestId("slot-cover").getByLabel("Zoom").fill("1.4");
  await page.getByTestId("slot-cover").getByRole("button", { name: "Move down" }).click();
  await page.getByTestId("slot-cover").getByLabel("Product cover / card image alt text").fill("Fixture Orbit Notes cover");
  await page.getByTestId("upload-hero").setInputFiles(HERO);
  await expect(page.getByTestId("slot-hero-state")).toContainText("3000 × 1000 px");
  await page.getByTestId("slot-hero").getByLabel("Hero / banner image alt text").fill("Fixture Orbit Notes banner");

  // Multiple screenshots per platform.
  await page.getByLabel("Platform for new screenshots").selectOption("macos");
  await page.getByTestId("upload-screenshots").setInputFiles([MAC1, MAC2]);
  await expect(page.getByTestId("shot")).toHaveCount(2);
  await page.getByLabel("Platform for new screenshots").selectOption("windows");
  await page.getByTestId("upload-screenshots").setInputFiles(WIN);
  await page.getByLabel("Platform for new screenshots").selectOption("ios");
  await page.getByTestId("upload-screenshots").setInputFiles(IOS);
  await expect(page.getByTestId("shot")).toHaveCount(4);
  // Captions, a reorder (accessible move buttons) and a removal.
  await page.getByLabel("Caption of screenshot 1").fill("Notes on macOS.");
  await page.getByLabel("Caption of screenshot 4").fill("Notes on iPhone.");
  await page.getByRole("button", { name: "Move screenshot 4 up" }).click();
  await page.getByRole("button", { name: "Remove screenshot 2" }).click();
  await expect(page.getByTestId("shot")).toHaveCount(3);
  await expect(page.getByLabel("Caption of screenshot 2")).toHaveValue("Notes on iPhone.");
  // Drag and drop: the last screenshot to the top.
  await page.getByTestId("shot").nth(2).dragTo(page.getByTestId("shot").nth(0));
  await expect(page.getByLabel("Platform of screenshot 1")).toHaveValue("windows");
  await expect(page.getByTestId("unsaved")).toBeVisible();
  await shot(page, "26-product-page-editor");

  // Full-size viewer.
  await page.getByRole("button", { name: /View full size/ }).first().click();
  await expect(page.getByRole("dialog", { name: "Screenshot viewer" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Leaving with unsaved changes asks first (dismissed: stay).
  page.once("dialog", (d) => d.dismiss());
  await page.getByTestId("nav-releases").click();
  await expect(page.getByTestId("product-page-editor")).toBeVisible();

  await page.getByRole("button", { name: "Save draft" }).first().click();
  await expect(page.getByText(/Draft saved\. The public page is unchanged/)).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("shot")).toHaveCount(3);
  await expect(page.getByLabel("Platform of screenshot 1")).toHaveValue("windows");
  await expect(page.getByLabel("Caption of screenshot 3")).toHaveValue("Notes on iPhone.");
  await expect(page.getByTestId("slot-icon-state")).toContainText("Uploaded image");
  await expect(page.getByTestId("changes")).toContainText("App icon replaced with a new image");
  // The editor cannot publish without HCG's publication permission.
  await expect(page.getByText(/Publishing needs HCG's publication permission/)).toBeVisible();
});

test("the preview shows the real page on desktop and mobile; the public page is unchanged until publication", async ({ browser }) => {
  const page = await signIn(browser, "pp-owner", `/control-center/products/${PRODUCT}/page`);
  const frame = page.frameLocator("[data-testid=page-preview]");
  await expect(frame.getByTestId("page-preview-banner")).toBeVisible();
  await expect(frame.getByRole("heading", { level: 1, name: "Fixture Orbit Notes" })).toBeVisible();
  await expect(frame.locator("img[src*='media/v1/']").first()).toBeVisible();
  await expect(frame.getByRole("group", { name: "Screenshots by platform" })).toBeVisible();
  await page.getByTestId("page-preview").scrollIntoViewIfNeeded();
  // The draft icon (served only to reviewers) really loads inside the preview.
  await expect.poll(() => frame.locator(".product-hero .product-mark img").first().evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBe(1024);
  await shot(page, "27-product-page-preview-desktop", false);
  await page.getByRole("button", { name: "Mobile" }).click();
  await expect(page.frameLocator("[data-testid=page-preview]").getByRole("heading", { level: 1, name: "Fixture Orbit Notes" })).toBeVisible();
  // The phone frame is really 390 px wide and tall enough to read.
  const box = await page.getByTestId("page-preview").boundingBox();
  expect(box && box.width).toBeGreaterThan(380);
  expect(box && box.height).toBeGreaterThan(600);
  await page.getByTestId("page-preview").scrollIntoViewIfNeeded();
  await shot(page, "28-product-page-preview-mobile", false);
  // The public page (no session): still the catalogue's presentation, no draft image anywhere.
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`${STORE}/apps/${PRODUCT}`);
  await expect(visitor.getByRole("heading", { level: 1, name: "Fixture Orbit Notes" })).toBeVisible();
  await visitor.waitForTimeout(500);
  expect(await visitor.locator("img[src*='media/v1/']").count()).toBe(0);
  const feed = await (await fetch(`${STORE}/api/public/v1/product-pages`)).json();
  expect(feed.products[PRODUCT]).toBeUndefined();
  // Even with the preview parameter, a visitor gets no draft.
  await visitor.goto(`${STORE}/apps/${PRODUCT}?pagePreview=${PRODUCT}`);
  await visitor.waitForTimeout(500);
  expect(await visitor.locator("img[src*='media/v1/']").count()).toBe(0);
});

test("a publisher publishes the page (all at once), edits it again, and restores the previous revision", async ({ browser }) => {
  await grant("pp-publisher", "store.publish");
  await grant("pp-publisher", "store.release.publish");
  await grant("pp-publisher", "store.admin");
  const page = await signIn(browser, "pp-publisher", `/control-center/products/${PRODUCT}/page`);
  await expect(page.getByTestId("publish-page")).toBeDisabled();
  await page.getByLabel(/I reviewed the preview/).check();
  await page.getByTestId("publish-page").click();
  await expect(page.getByText(/Published\. Every visitor now sees the new page/)).toBeVisible();
  await expect(page.getByTestId("history")).toContainText("Revision 1");

  // The storefront now renders the published media: product page, card and search.
  const visitor = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
  await visitor.goto(`${STORE}/apps/${PRODUCT}`);
  await expect(visitor.locator(".product-banner img[src*='media/v1/']")).toBeVisible();
  const gallery = visitor.getByRole("group", { name: "Screenshots by platform" });
  await expect(gallery.getByRole("button", { name: /^Windows/ })).toBeVisible();
  await gallery.getByRole("button", { name: /^iOS/ }).click();
  await expect(visitor.locator(".gallery-lead figcaption")).toContainText("Notes on iPhone.");
  await shot(visitor, "29-product-page-published");
  await visitor.goto(`${STORE}/apps?q=orbit`);
  await expect(visitor.locator("article, li").filter({ hasText: "Fixture Orbit Notes" }).locator("img[src*='media/v1/']").first()).toBeVisible();
  // Per-platform deep link.
  await visitor.goto(`${STORE}/apps/${PRODUCT}?platform=macos`);
  await expect(visitor.getByRole("group", { name: "Screenshots by platform" }).getByRole("button", { name: /^macOS/ })).toHaveAttribute("aria-pressed", "true");

  // Edit again: a new caption, publish as revision 2, then restore revision 1 (as revision 3).
  await page.getByLabel("Caption of screenshot 2").fill("Edited after publication.");
  await page.getByRole("button", { name: "Save draft" }).first().click();
  await expect(page.getByTestId("changes")).toContainText("1 screenshot: caption, alt text or platform changed");
  await visitor.goto(`${STORE}/apps/${PRODUCT}?platform=macos`);
  await expect(visitor.getByText("Edited after publication.")).toHaveCount(0); // draft: not public
  await page.getByLabel(/I reviewed the preview/).check();
  await page.getByTestId("publish-page").click();
  await expect(page.getByTestId("history")).toContainText("Revision 2");
  await visitor.reload();
  await expect(visitor.getByText("Edited after publication.").first()).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await page.getByTestId("history").getByRole("button", { name: "Restore" }).first().click();
  await expect(page.getByTestId("history")).toContainText("restored from revision 1");
  await visitor.reload();
  await expect(visitor.getByRole("heading", { level: 1, name: "Fixture Orbit Notes" })).toBeVisible();
  await expect(visitor.getByText("Edited after publication.")).toHaveCount(0);
  await shot(page, "30-product-page-history");
});

test("unauthorised accounts cannot edit or publish pages or media, and phones get a usable editor", async ({ browser }) => {
  // A customer: no editor, and the API refuses.
  const customer = await signIn(browser, "pp-customer", "/account");
  const status = await customer.evaluate(async (p) => {
    const a = await fetch(`/api/v1/publishing/products/${p}/page`);
    const b = await fetch(`/api/v1/publishing/products/${p}/media?role=icon`, { method: "POST", headers: { "content-type": "image/png" }, body: "x" });
    return [a.status, b.status];
  }, PRODUCT);
  expect(status.every((s) => s === 403)).toBe(true);
  // Another publisher's draft product.
  await grant("pp-other", "store.publish");
  await grant("pp-other", "store.admin");
  const owner = await signIn(browser, "pp-owner", "/control-center/products");
  expect(await owner.evaluate(async () => {
    const csrf = ((await (await fetch("/api/v1/publishing/me")).json()) as { csrfToken: string }).csrfToken;
    return (await fetch("/api/v1/publishing/products", { method: "POST", headers: { "content-type": "application/json", "x-hcg-csrf": csrf }, body: JSON.stringify({ id: "pp-owner-draft", title: "PP Owner Draft" }) })).status;
  })).toBe(201);
  const other = await signIn(browser, "pp-other", "/control-center/products/pp-owner-draft/page");
  await expect(other.getByText(/You can review this page, but not edit it/)).toBeVisible();
  await expect(other.getByTestId("upload-icon")).toHaveCount(0);
  expect(await other.evaluate(async () => {
    const csrf = ((await (await fetch("/api/v1/publishing/me")).json()) as { csrfToken: string }).csrfToken;
    return (await fetch("/api/v1/publishing/products/pp-owner-draft/page/draft", { method: "PUT", headers: { "content-type": "application/json", "x-hcg-csrf": csrf }, body: JSON.stringify({ document: { format: "hcg.store.product-page/1" } }) })).status;
  })).toBe(403);
  // Phone width: the editor stacks, nothing scrolls sideways.
  const phone = await signIn(browser, "pp-owner", `/control-center/products/${PRODUCT}/page`, { width: 390, height: 844 });
  await expect(phone.getByTestId("product-page-editor")).toBeVisible();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(phone, "31-product-page-editor-mobile");
});
