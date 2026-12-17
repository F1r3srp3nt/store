import { expect, test, type Page } from "@playwright/test";
import { collectErrors, REAL } from "./helpers";

/**
 * Privacy notice links and pages (privacy-only change from main). Nothing here publishes a notice: every notice in the
 * real catalogue is "in preparation", so the pages state that factually and show no draft text.
 */
const FOOTER_LINKS = [
  ["footer-privacy", "Privacy Policy", "/privacy"],
  ["footer-privacy-products", "Product privacy", "/privacy/products"],
  ["footer-cookies", "Cookies", "/privacy/cookies"],
  ["footer-privacy-rights", "Your privacy rights", "/privacy/rights"],
] as const;

const PAGES = [
  { path: "/privacy", h1: /Privacy/ },
  { path: "/privacy/products", h1: /Product privacy/ },
  { path: "/privacy/products/hcg-mail", h1: /HCG Mail/ },
  { path: "/privacy/cookies", h1: /Cookies/ },
  { path: "/privacy/rights", h1: /privacy rights/i },
  { path: "/privacy/changelog", h1: /Changes/ },
];

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
] as const;

/** WCAG contrast ratio between a link's text colour and the first opaque background behind it. */
async function contrast(page: Page, testId: string): Promise<number> {
  return page.getByTestId(testId).evaluate((el) => {
    const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
    };
    let bg: number[] = [];
    for (let n: Element | null = el; n; n = n.parentElement) {
      const c = rgb(getComputedStyle(n).backgroundColor);
      if (c.length >= 3 && (c.length < 4 || c[3]! > 0.95)) { bg = c; break; }
    }
    if (!bg.length) bg = rgb(getComputedStyle(document.body).backgroundColor);
    const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(bg)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
}

for (const vp of VIEWPORTS) {
  test.describe(`privacy links (${vp.name})`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test("the footer links to every privacy page on every main page, readable and keyboard operable", async ({ page }) => {
      for (const path of ["/", "/apps", "/apps/hcg-mail", "/getting-started"]) {
        await page.goto(`${REAL}${path}`);
        const nav = page.getByRole("navigation", { name: "Privacy" });
        await expect(nav).toBeVisible();
        for (const [id, label, href] of FOOTER_LINKS) {
          const link = nav.getByTestId(id);
          await expect(link).toHaveText(label);
          await expect(link).toHaveAttribute("href", href);
          const box = (await link.boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
          expect(box.height, `${id} target height`).toBeGreaterThanOrEqual(20);
          expect(await contrast(page, id), `${id} contrast on ${path}`).toBeGreaterThanOrEqual(4.5);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      }
      // Keyboard: each link takes focus with a visible indicator, and Enter follows it.
      await page.goto(`${REAL}/`);
      const first = page.getByTestId("footer-privacy");
      await first.focus();
      await expect(first).toBeFocused();
      const ring = await first.evaluate((el) => { const s = getComputedStyle(el); return `${s.outlineStyle}|${s.outlineWidth}|${s.boxShadow}`; });
      expect(ring).not.toBe("none|0px|none");
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(`${REAL}/privacy`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    });

    test("every privacy page renders, states its status and shows no draft text", async ({ page }) => {
      const errors = collectErrors(page);
      for (const p of PAGES) {
        await page.goto(`${REAL}${p.path}`);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(p.h1);
        const body = await page.locator("main").innerText();
        expect(body, p.path).not.toMatch(/⟦|⟧|\bTBD\b|\bTODO\b|lorem ipsum|\[Fyll inn/i);
        expect(body, p.path).not.toMatch(/\bTerms\b/);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), p.path).toBe(true);
        // Not published yet: never indexed.
        await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
      }
      expect(errors).toEqual([]);
    });
  });
}

test("the Store notice is shown as not published yet, with no policy text", async ({ page }) => {
  await page.goto(`${REAL}/privacy`);
  await expect(page.getByTestId("privacy-store")).toContainText("Not published yet");
  await expect(page.getByTestId("privacy-store")).toContainText("is being finalised and is not published yet");
  await expect(page.getByText("What we process, why, and on what legal basis")).toHaveCount(0);
});

test("the cookie list is exactly what this build sets", async ({ page }) => {
  await page.goto(`${REAL}/privacy/cookies`);
  const main = page.locator("main");
  for (const name of ["__Host-hcg_store_session", "hcg-store.theme", "hcg-store.effects", "hcg-store.uploads"]) await expect(main).toContainText(name);
  await expect(main).not.toContainText("hcg_purchase");
  await expect(main).not.toContainText("hcg_recovery");
});

test("online rights requests stay closed without the server feature", async ({ page }) => {
  await page.goto(`${REAL}/privacy/rights`);
  await expect(page.locator("main")).toContainText("Online requests are not open yet");
  await expect(page.getByTestId("privacy-request-form")).toHaveCount(0);
});

test("Norwegian pages keep their language and nothing commercial changes", async ({ page }) => {
  await page.goto(`${REAL}/privacy?lang=nb`);
  await expect(page.getByTestId("privacy-page")).toHaveAttribute("lang", "nb");
  await expect(page.getByTestId("privacy-lang").getByRole("link", { name: "Norsk" })).toHaveAttribute("aria-current", "true");
  await page.goto(`${REAL}/`);
  await expect(page.locator("footer")).toContainText("Payments are not open yet.");
  await page.goto(`${REAL}/terms`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Page not found/);
});
