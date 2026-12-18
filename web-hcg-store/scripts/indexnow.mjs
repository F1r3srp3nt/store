#!/usr/bin/env node
/**
 * IndexNow (STORE-SEO-002): tell participating search engines (Bing, Yandex, Naver, Seznam, Yep; not Google) that
 * public HCG Store pages changed. Run by the operator after an approved public change, never by the server per request.
 *
 *   HCG_STORE_INDEXNOW_KEY=<key> node scripts/indexnow.mjs --origin https://store.hakmicapitalgroup.com          (dry run)
 *   HCG_STORE_INDEXNOW_KEY=<key> node scripts/indexnow.mjs --origin https://store.hakmicapitalgroup.com --submit
 *   ... --path /apps/hcg-lifeos  (only these pages; each must be in the live sitemaps)
 *
 * URLs come from the live site's own sitemaps, so only canonical, indexable public pages are ever submitted. It refuses
 * to submit unless the site serves the key file (the server does when HCG_STORE_INDEXNOW_KEY is set). A 200 or 202
 * means the endpoint received the list; it is not confirmation that anything was crawled or indexed.
 */
export const ENDPOINT = "https://api.indexnow.org/indexnow";
export const KEY_PATTERN = /^[a-zA-Z0-9-]{8,128}$/;

/** <loc> values of a sitemap or sitemap index. */
export function sitemapLocs(xml) {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"'));
}

/** Every page URL in the live sitemaps of `origin` (the index, then its page sitemaps; not the image sitemap). */
export async function liveSitemapUrls(origin, fetchImpl = fetch) {
  const get = async (url) => {
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.text();
  };
  const files = sitemapLocs(await get(`${origin}/sitemap.xml`)).filter((u) => !u.endsWith("/sitemap-images.xml"));
  const urls = [];
  for (const f of files) {
    if (new URL(f).origin !== origin) throw new Error(`${f} is not on ${origin}`);
    urls.push(...sitemapLocs(await get(f)));
  }
  return [...new Set(urls)];
}

export function submission(origin, key, urls) {
  if (!KEY_PATTERN.test(key)) throw new Error("The IndexNow key must be 8–128 letters, digits or hyphens.");
  const host = new URL(origin).host;
  const own = urls.filter((u) => new URL(u).host === host);
  if (own.length !== urls.length) throw new Error("Every URL must be on the same host as the key.");
  if (own.length === 0 || own.length > 10000) throw new Error("Submit between 1 and 10,000 URLs.");
  return { host, key, keyLocation: `${origin}/${key}.txt`, urlList: own };
}

/** What an IndexNow response means (indexnow.org documentation). */
export function interpret(status) {
  if (status === 200 || status === 202) return { ok: true, text: "Received by IndexNow. This is not confirmation of crawling or indexing." };
  const why = { 400: "bad request", 403: "key not valid (key file missing or different)", 422: "URLs not on the key's host, or key format wrong", 429: "too many requests; try later" }[status];
  return { ok: false, text: `IndexNow refused the submission (HTTP ${status}${why ? `: ${why}` : ""}).` };
}

async function main(argv) {
  const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const origin = (arg("--origin") ?? "").replace(/\/+$/, "");
  if (!/^https:\/\/[^/]+$/.test(origin)) throw new Error("--origin https://<host> is required.");
  const key = (process.env.HCG_STORE_INDEXNOW_KEY ?? "").trim();
  const live = await liveSitemapUrls(origin);
  const wanted = argv.flatMap((a, i) => (argv[i - 1] === "--path" ? [`${origin}${a}`] : []));
  const missing = wanted.filter((u) => !live.includes(u));
  if (missing.length) throw new Error(`Not in the live sitemaps (not public or not canonical): ${missing.join(", ")}`);
  const body = submission(origin, key, wanted.length ? wanted : live);
  if (!argv.includes("--submit")) {
    process.stdout.write(`Dry run: would submit ${body.urlList.length} URLs to ${ENDPOINT}\n${body.urlList.join("\n")}\n`);
    return;
  }
  const keyFile = await fetch(body.keyLocation);
  if (!keyFile.ok || (await keyFile.text()).trim() !== key) throw new Error(`${body.keyLocation} does not serve the key; set HCG_STORE_INDEXNOW_KEY on the server first.`);
  const res = await fetch(ENDPOINT, { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify(body) });
  const r = interpret(res.status);
  process.stdout.write(`${r.text} ${body.urlList.length} URLs.\n`);
  if (!r.ok) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((e) => {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  });
}
