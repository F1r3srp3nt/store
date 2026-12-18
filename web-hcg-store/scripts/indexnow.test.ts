// @vitest-environment node
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without type declarations
import { interpret, liveSitemapUrls, sitemapLocs, submission } from "./indexnow.mjs";

const ORIGIN = "https://store.example";
const KEY = "0123456789abcdef0123456789abcdef";

describe("IndexNow submissions", () => {
  it("submits only same-host URLs from the live sitemaps, with the key file on the site", async () => {
    const files: Record<string, string> = {
      [`${ORIGIN}/sitemap.xml`]: `<sitemapindex><sitemap><loc>${ORIGIN}/sitemap-pages.xml</loc></sitemap><sitemap><loc>${ORIGIN}/sitemap-images.xml</loc></sitemap><sitemap><loc>${ORIGIN}/sitemap-categories.xml</loc></sitemap></sitemapindex>`,
      [`${ORIGIN}/sitemap-pages.xml`]: `<urlset><url><loc>${ORIGIN}/</loc></url><url><loc>${ORIGIN}/apps</loc></url></urlset>`,
      [`${ORIGIN}/sitemap-categories.xml`]: `<urlset><url><loc>${ORIGIN}/apps?category=productivity&amp;x=1</loc></url></urlset>`,
    };
    const fake = async (u: string) => (files[u] ? new Response(files[u]) : new Response("", { status: 404 }));
    const urls = await liveSitemapUrls(ORIGIN, fake as typeof fetch);
    expect(urls).toEqual([`${ORIGIN}/`, `${ORIGIN}/apps`, `${ORIGIN}/apps?category=productivity&x=1`]);
    expect(submission(ORIGIN, KEY, urls)).toEqual({ host: "store.example", key: KEY, keyLocation: `${ORIGIN}/${KEY}.txt`, urlList: urls });
  });

  it("refuses other hosts, bad keys and empty lists", () => {
    expect(() => submission(ORIGIN, KEY, ["https://other.example/"])).toThrow(/same host/);
    expect(() => submission(ORIGIN, "short", [`${ORIGIN}/`])).toThrow(/key/);
    expect(() => submission(ORIGIN, KEY, [])).toThrow(/between 1/);
    expect(sitemapLocs("<loc>a&amp;b</loc>")).toEqual(["a&b"]);
  });

  it("never reports a submission as indexing", () => {
    expect(interpret(200)).toEqual({ ok: true, text: expect.stringContaining("not confirmation") });
    expect(interpret(403).ok).toBe(false);
    expect(interpret(429).text).toMatch(/too many/);
  });
});
