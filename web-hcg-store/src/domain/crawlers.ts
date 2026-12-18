/**
 * Crawler policy for robots.txt (STORE-SEO-002), following the HCG News strategy: allow search engines and AI search
 * that retrieves pages to answer a person's question with a link back; disallow crawlers whose purpose is collecting
 * training data for AI models. Change a bot's `policy` here, in review, to change what robots.txt says.
 *
 * robots.txt is a request, not access control. Private pages keep their own authentication on the server, and every
 * response for them also carries `X-Robots-Tag: noindex`. User-initiated fetchers (a person asking an assistant to open
 * a page) may not consult robots.txt at all; their operators say so in their documentation.
 *
 * Tokens and purposes as documented by each operator (sources and dates in docs/SEO-002.md §4). The disallowed list matches
 * HCG News's published robots.txt (checked 18 Dec 2026), so the HCG sites answer every crawler the same way.
 */
export type CrawlerPurpose = "search" | "ai-search" | "user-fetch" | "training";
export type CrawlerPolicy = "allow" | "disallow";

export interface CrawlerRule {
  /** robots.txt user-agent token. */
  token: string;
  operator: string;
  purpose: CrawlerPurpose;
  policy: CrawlerPolicy;
  note?: string;
}

/** Default by purpose: everything that sends people to the page is allowed; training collection is not. */
export const DEFAULT_POLICY: Record<CrawlerPurpose, CrawlerPolicy> = {
  search: "allow",
  "ai-search": "allow",
  "user-fetch": "allow",
  training: "disallow",
};

const rule = (token: string, operator: string, purpose: CrawlerPurpose, note?: string): CrawlerRule => ({
  token,
  operator,
  purpose,
  policy: DEFAULT_POLICY[purpose],
  ...(note ? { note } : {}),
});

export const CRAWLERS: CrawlerRule[] = [
  rule("Googlebot", "Google", "search"),
  rule("Bingbot", "Microsoft", "search", "Also the index behind Microsoft Copilot answers."),
  rule("DuckDuckBot", "DuckDuckGo", "search"),
  rule("Applebot", "Apple", "search", "Siri and Spotlight suggestions."),
  rule("OAI-SearchBot", "OpenAI", "ai-search", "ChatGPT search results, with links."),
  rule("ChatGPT-User", "OpenAI", "user-fetch"),
  rule("Claude-SearchBot", "Anthropic", "ai-search"),
  rule("Claude-User", "Anthropic", "user-fetch"),
  rule("PerplexityBot", "Perplexity", "ai-search"),
  rule("Perplexity-User", "Perplexity", "user-fetch"),
  rule("DuckAssistBot", "DuckDuckGo", "ai-search"),
  rule("meta-externalfetcher", "Meta", "user-fetch"),
  rule("GPTBot", "OpenAI", "training"),
  rule("ClaudeBot", "Anthropic", "training"),
  rule("Google-Extended", "Google", "training", "A control token, not a crawler: Googlebot still crawls for Search, and Search is unaffected. It also covers grounding in Gemini Apps and Vertex AI, so disallowing it removes the Store from those answers (founder decision, docs/SEO-002.md §4)."),
  rule("Applebot-Extended", "Apple", "training", "A control token, not a crawler: Applebot still crawls for search."),
  rule("CCBot", "Common Crawl", "training", "Open dataset widely used to train models."),
  rule("meta-externalagent", "Meta", "training", "Meta documents it for training and for indexing in its products."),
  rule("Bytespider", "ByteDance", "training"),
  // Also refused by HCG News: kept identical across HCG sites.
  rule("anthropic-ai", "Anthropic", "training", "Older Anthropic training token, still honoured by some deployments."),
  rule("Amazonbot", "Amazon", "training", "Amazon does not separate search from model training clearly; refused as HCG News does."),
  rule("cohere-ai", "Cohere", "training"),
  rule("Diffbot", "Diffbot", "training", "Builds a commercial knowledge graph and datasets."),
  rule("Omgilibot", "Webz.io", "training", "Collects web data sold as datasets, including for model training."),
  rule("AI2Bot", "Allen Institute for AI", "training"),
];

/** The robots.txt groups for crawlers this policy disallows (the rest follow the `User-agent: *` group). */
export function disallowedCrawlerGroups(crawlers: CrawlerRule[] = CRAWLERS): string[] {
  return crawlers.filter((c) => c.policy === "disallow").flatMap((c) => [`User-agent: ${c.token}`, "Disallow: /", ""]);
}
