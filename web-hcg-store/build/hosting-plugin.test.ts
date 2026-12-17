import { describe, expect, it } from "vitest";
import { knownRoutes, metaCsp, securityHeaders } from "./hosting-plugin";
import { parseDeploymentConfig } from "../src/config/deployment";

describe("GitHub Pages hosting helpers", () => {
  it("lists every storefront route, including each product and its release history", () => {
    const r = knownRoutes(["hcg-terminal", "hcg-nexus"]);
    expect(r).toEqual(
      expect.arrayContaining(["apps", "getting-started", "account", "library", "checkout/return", "apps/hcg-terminal", "apps/hcg-terminal/releases", "apps/hcg-nexus"]),
    );
    expect(r.every((x) => !x.startsWith("/"))).toBe(true);
  });

  it("puts the same CSP in a meta tag, minus frame-ancestors (not allowed in meta)", () => {
    const env = { VITE_DEPLOY_ENV: "production", VITE_PUBLIC_ORIGIN: "https://store.hakmicapitalgroup.com" };
    const csp = metaCsp(securityHeaders(parseDeploymentConfig(env), env));
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain("frame-ancestors");
  });
});

describe("static product pages (GitHub Pages)", async () => {
  const { staticProductPages } = await import("./hosting-plugin");
  const { realCatalogue } = await import("../src/test/fixtures");
  const shell = '<!doctype html><html><head>\n<meta name="description" content="default" />\n<title>HCG Store</title>\n</head><body></body></html>';
  const pages = staticProductPages(realCatalogue(), "https://store.example.test", shell);

  it("gives the LifeOS page and its short link the showcase's social head", () => {
    const page = pages.find((p) => p.route === "apps/hcg-lifeos")!;
    const short = pages.find((p) => p.route === "lifeos")!;
    expect(short.html).toBe(page.html);
    // No separate social card: the approved product banner (the old card carried superseded offer names).
    expect(page.html).toContain('<meta property="og:image" content="https://store.example.test/media/products/hcg-lifeos/banner-2000.webp" />');
    expect(page.html).toContain('<link rel="canonical" href="https://store.example.test/apps/hcg-lifeos" />');
    expect(page.html).toContain("<title>HCG LifeOS: Your life. Your world. Your progression. · HCG Store</title>");
    expect(page.html).not.toContain("default");
  });

  it("covers every listed product and no draft", () => {
    const listed = realCatalogue().products.filter((p) => p.visibility !== "draft" && !p.supersededBy);
    expect(pages.filter((p) => p.route.startsWith("apps/")).map((p) => p.route).sort()).toEqual(listed.map((p) => `apps/${p.slug}`).sort());
  });
});
