/**
 * HCG Store ⇄ HCG Repo integration studio (Control Center → HCG Repo integration): one read-only report of everything
 * that decides whether a jailbreak package can be sold and delivered through Sileo and Zebra, with an exact remedy for
 * each problem. Nothing here changes state.
 *
 * Sources:
 * - HCG Repo, live: each associated APT source's `Packages` index and `payment_endpoint` (public files, fetched by the
 *   server with a short timeout and cached for a minute);
 * - HCG Store: the Jailbreak Packages catalogue, the Studio's channels, offers, Ship to Store releases, the deliverable
 *   files and their SHA-256, the provider profile and gates, the entitlement authority and the payment environment.
 */
import { offersFor } from "./registry";
import { findProduct } from "./registry";
import { normalizeRepo } from "./commerce";
import { eligibleFiles, SILEO_BASE, type SileoCtx } from "./sileo";

export type Severity = "ok" | "info" | "warning" | "error";
export interface Finding { severity: Severity; area: string; subject: string; message: string; remedy: string | null }

export interface IndexEntry { package: string; version: string; architecture: string; filename: string; sha256: string | null; size: number | null; commercial: boolean; name: string | null; depends: string | null; description: string | null }
export interface SourceState {
  url: string;
  reachable: boolean;
  error: string | null;
  packages: IndexEntry[];
  /** The provider URL the source advertises (`payment_endpoint`), or null when it advertises none. */
  advertised: string | null;
}

/** Parses an APT `Packages` file (RFC 822-style stanzas). */
export function parsePackages(text: string): IndexEntry[] {
  const out: IndexEntry[] = [];
  for (const stanza of text.split(/\n\s*\n/)) {
    const f: Record<string, string> = {};
    let last = "";
    for (const line of stanza.split("\n")) {
      if (/^\s/.test(line) && last) f[last] += "\n" + line.trim();
      else {
        const m = /^([A-Za-z0-9-]+):\s*(.*)$/.exec(line);
        if (m) f[(last = m[1]!.toLowerCase())] = m[2]!;
      }
    }
    if (!f.package) continue;
    out.push({
      package: f.package, version: f.version ?? "", architecture: f.architecture ?? "", filename: f.filename ?? "",
      sha256: f.sha256 ?? null, size: f.size ? Number(f.size) : null,
      commercial: /(^|[,\s])cydia::commercial([,\s]|$)/.test(f.tag ?? ""),
      name: f.name ?? null, depends: f.depends ?? null, description: f.description ?? null,
    });
  }
  return out;
}

const cache = new Map<string, { at: number; state: SourceState }>();

export async function readSource(url: string, fetchImpl: typeof fetch, now: number): Promise<SourceState> {
  const hit = cache.get(url);
  if (hit && now - hit.at < 60_000) return hit.state;
  const get = async (path: string) => {
    const r = await fetchImpl(url + path, { redirect: "error", signal: AbortSignal.timeout(8_000), headers: { "user-agent": "HCG-Store-Integration-Studio/1" } });
    return { status: r.status, text: r.ok ? await r.text() : "" };
  };
  let state: SourceState;
  try {
    const idx = await get("Packages");
    if (idx.status !== 200) throw new Error(`Packages answered HTTP ${idx.status}`);
    const ep = await get("payment_endpoint").catch(() => ({ status: 0, text: "" }));
    state = { url, reachable: true, error: null, packages: parsePackages(idx.text), advertised: ep.status === 200 && ep.text.trim() ? ep.text.trim() : null };
  } catch (e) {
    state = { url, reachable: false, error: e instanceof Error ? e.message.slice(0, 160) : "unreachable", packages: [], advertised: null };
  }
  cache.set(url, { at: now, state });
  return state;
}

export async function integrationReport(ctx: SileoCtx, opts: { fetchImpl?: typeof fetch; sources?: string[] } = {}) {
  const { cfg, commerce, registry, db } = ctx;
  const eff = commerce.effective();
  const endpoint = `${cfg.publicOrigin}${SILEO_BASE}`;
  const sourceUrls = [...new Set([...(opts.sources ?? []), ...eff.repositories, ...commerce.channels().map((c) => normalizeRepo(c.repository)).filter((x): x is string => !!x)])];
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sources = await Promise.all(sourceUrls.map((u) => readSource(u, fetchImpl, ctx.now())));
  const findings: Finding[] = [];
  const add = (severity: Severity, area: string, subject: string, message: string, remedy: string | null = null) => findings.push({ severity, area, subject, message, remedy });

  // ---------------------------------------------------------------- repository connection and advertisement
  if (!sources.length) add("error", "repository", "HCG Repo", "No HCG Repo source is associated with the provider.", "Payment provider → Provider profile → add https://repo.hakmicapitalgroup.com/repo/ under Associated repositories.");
  for (const s of sources) {
    if (!s.reachable) add("error", "repository", s.url, `HCG Repo source not reachable: ${s.error}.`, "Check the URL and that HCG Repo's Publish run deployed the site; then reload this page.");
    else add("ok", "repository", s.url, `Reachable; ${s.packages.length} package entr${s.packages.length === 1 ? "y" : "ies"} in the index.`);
    if (s.advertised) {
      const same = s.advertised.replace(/\/*$/, "/") === endpoint;
      if (!same) add("error", "advertisement", s.url, `The source advertises another payment provider: ${s.advertised}.`, `HCG Repo config/repo.toml [payment_provider] url must be ${endpoint}; republish.`);
      else if (eff.availability !== "public") add("error", "advertisement", s.url, `The source advertises HCG Store, but the provider is "${eff.availability}": package managers would fail.`, "Either set the provider to public (with the founder approval on the server) or set HCG Repo [payment_provider] advertise = false and republish.");
      else add("ok", "advertisement", s.url, "Advertises HCG Store as its payment provider.");
    } else add(eff.availability === "public" ? "warning" : "info", "advertisement", s.url, "Not advertising a payment provider (no payment_endpoint).", eff.availability === "public" ? "When launch is approved: HCG Repo [payment_provider] advertise = true with the owner's approval record, then Publish with advertise_payment_provider." : null);
  }

  // ---------------------------------------------------------------- provider, entitlements, payments
  add(eff.availability === "disabled" ? "warning" : "ok", "provider", "Availability", `Provider availability in force: ${eff.availability}.${eff.notes.length ? " " + eff.notes.join(" ") : ""}`, eff.availability === "disabled" ? "Payment provider → Availability: internal testing (Founder and staff) or public (needs HCG_STORE_SILEO_PUBLIC_APPROVED=founder-approved)." : null);
  add(cfg.publicOrigin.startsWith("https://") ? "ok" : "warning", "provider", "Endpoint", `${endpoint}`, cfg.publicOrigin.startsWith("https://") ? null : "Sileo and Zebra require https; this is a test server.");
  add(ctx.hasConnect ? "ok" : "error", "entitlements", "HCG Connect", ctx.hasConnect ? "Sign-in configured (PKCE)." : "HCG Connect sign-in is not configured.", ctx.hasConnect ? null : "Set the HCG_CONNECT_* variables (docs/PRODUCTION-DEPLOY.md).");
  const authority = ctx.accessDeps.authority.kind;
  add(authority === "hcg-ecosystem" ? "ok" : authority === "test-ledger" ? "info" : "error", "entitlements", "Entitlement authority", authority === "hcg-ecosystem" ? `HCG's central licensing (${cfg.ecosystem?.baseUrl ?? "?"}).` : authority === "test-ledger" ? "TEST ledger (test mode only)." : "No entitlement authority: nothing can be owned.", authority === "none" ? "Set HCG_STORE_ENTITLEMENT_AUTHORITY=hcg-ecosystem and HCG_ECOSYSTEM_API_URL." : null);
  const payHealth = ctx.payments ? await ctx.payments.health() : null;
  const payEnv = cfg.paymentProvider === "none" ? "Payments disabled" : cfg.paymentProvider === "test" ? "HCG Store TEST provider (test mode, no money)" : `HCG Payments, Stripe test mode${payHealth ? payHealth.ok ? ` (reachable, mode ${payHealth.mode}, v${payHealth.version})` : ` (NOT reachable: ${payHealth.error})` : ""}`;
  add(cfg.paymentProvider === "none" ? "info" : payHealth && !payHealth.ok ? "error" : "ok", "payments", "Payment environment", `${payEnv}. Live payments: not available.`, cfg.paymentProvider === "none" ? "Sandbox: run a test-mode Store with HCG_STORE_PAYMENT_PROVIDER=hcg-payments (docs/SILEO-PAYMENT-PROVIDER.md). Live: founder approval and a reviewed live provider." : payHealth && !payHealth.ok ? "Start HCG Payments, or check HCG_STORE_PAYMENTS_URL." : null);
  add(eff.paymentMode === "test" ? "ok" : "info", "payments", "Package-manager purchases", eff.paymentMode === "test" ? "Sandbox purchases enabled for Sileo and Zebra." : "Purchases from package managers are off.", null);
  add(cfg.protectedDownloads ? "ok" : "warning", "delivery", "Protected downloads", cfg.protectedDownloads ? "Entitled downloads are switched on." : "HCG_STORE_PROTECTED_DOWNLOADS is not enabled: no paid package can be delivered.", cfg.protectedDownloads ? null : "Launch decision: HCG_STORE_PROTECTED_DOWNLOADS=enabled with HCG_STORE_LAUNCH_APPROVED=founder-approved.");

  // ---------------------------------------------------------------- packages
  const associations = registry.jailbreakPackages ?? [];
  const channels = commerce.channels();
  const indexByPkg = new Map<string, { source: string; e: IndexEntry }[]>();
  for (const s of sources) for (const e of s.packages) indexByPkg.set(e.package, [...(indexByPkg.get(e.package) ?? []), { source: s.url, e }]);
  const ids = [...new Set([...associations.map((a) => a.package), ...channels.map((c) => c.packageId), ...[...indexByPkg.keys()].filter((p) => p.startsWith("com.hakmicapitalgroup."))])].sort();

  const packages = ids.map((id) => {
    const a = associations.find((x) => x.package === id) ?? null;
    const c = channels.find((x) => x.packageId === id) ?? null;
    const product = a ? findProduct(registry, a.productId) : c ? findProduct(registry, c.productId) : undefined;
    const editionId = a?.editionId ?? c?.editionId ?? null;
    const offers = product ? offersFor(registry, product, editionId) : [];
    const files = product ? eligibleFiles(ctx, product, editionId, null, {}).map((f) => ({ releaseId: f.file.releaseId, artifactId: f.file.id, version: f.version, architectures: f.architectures, sha256: f.file.sha256 })) : [];
    const releases = product
      ? (db.prepare("SELECT status, COUNT(*) AS n FROM pub_releases WHERE product_id = ? AND (edition_id IS ? OR edition_id = ?) GROUP BY status").all(product.id, editionId, editionId) as { status: string; n: number }[])
      : [];
    const index = indexByPkg.get(id) ?? [];
    const entitlement = a?.entitlement ?? c?.access ?? null;
    const checks: Finding[] = [];
    const chk = (severity: Severity, message: string, remedy: string | null = null) => checks.push({ severity, area: "package", subject: id, message, remedy });

    if (!a) chk("error", "Not in the Jailbreak Packages catalogue: HCG Store has no reviewed association or entitlement policy for it.", `Add it to catalogue/jailbreak-packages.json (and the product edition's debian-package identifier), run npm run validate:catalogue, and merge.${product ? "" : " If it has no HCG Store product yet, create the product (a draft is enough) first."}`);
    else chk("ok", `Associated with ${a.productId}/${a.editionId}; entitlement policy ${a.entitlement}.`);
    if (a?.entitlement !== "free") {
      if (!c) chk(a ? "warning" : "info", "No distribution channel in the Payment Provider Studio.", "Payment provider → Repository packages → Add a repository package (status Active when ready).");
      else if (c.status !== "active") chk("warning", `Channel is ${c.status}.`, "Payment provider → Repository packages → Edit → Status: Active (when it may be sold or delivered).");
      else chk("ok", "Channel active.");
      if (entitlement === "paid") {
        if (!offers.length) chk("warning", "No offer approved for sale: package managers show \"Not for sale\".", "HCG sets the price in HCG ERP; add the approved offer to server/data/offers.json (with its HCG Payments product and price) after an approved current release exists.");
        else chk("ok", `Offer approved for sale: ${offers.map((o) => `${(o.unitAmount / 100).toFixed(2)} ${o.currency}${o.testOnly ? " (TEST)" : ""}`).join(", ")}.`);
      }
      if (!files.length) chk("warning", "No approved, deliverable .deb in HCG Store.", "Ship to Store: upload the .deb (destination HCG Repo), submit, approve as public and publish it (Control Center → Releases).");
      else chk("ok", `Deliverable: ${files.map((f) => `${f.version} (${f.architectures.join("/")})`).join(", ")}.`);
      if (a?.approved) {
        if (!files.some((f) => f.sha256 === a.approved!.sha256)) chk("error", `The pinned build ${a.approved.version} (${a.approved.sha256.slice(0, 12)}…) is not a deliverable HCG Store file.`, "Publish that exact file in HCG Store, or update the pin in catalogue/jailbreak-packages.json.");
        else chk("ok", `Pinned build ${a.approved.version} is deliverable.`);
      }
    }
    // HCG Repo index vs HCG Store
    for (const { source, e } of index) {
      const where = `${source} ${e.version} ${e.architecture}`;
      if (entitlement && entitlement !== "free") {
        if (!e.commercial) chk("error", `${where}: indexed WITHOUT Tag: cydia::commercial, so package managers would download it directly instead of asking HCG Store.`, "HCG Repo: re-import with import-store-release (protected level) and republish; verify reports protected-exposed if a file is public.");
        if (!e.filename.startsWith("protected/")) chk("error", `${where}: Filename "${e.filename}" is not a protected (never deployed) path.`, "HCG Repo: the paid build must be indexed with Filename protected/<file>; rebuild and run bin/hcgrepo verify.");
        if (e.sha256 && !files.some((f) => f.sha256 === e.sha256)) chk("error", `${where}: HCG Repo indexes SHA-256 ${e.sha256.slice(0, 12)}…, which is not a deliverable HCG Store file. Sileo would refuse the download (hash mismatch) or HCG Store would refuse to authorise it.`, "HCG Repo: bin/hcgrepo store plan, then record the Store's current release with import-store-release; or publish that exact file in HCG Store.");
        else if (e.sha256) chk("ok", `${where}: matches HCG Store's approved file.`);
        if (a && !a.architectures.includes(e.architecture as never)) chk("warning", `${where}: architecture not in the Jailbreak Packages catalogue (${a.architectures.join(", ")}).`, "Add the architecture to catalogue/jailbreak-packages.json if it is approved, or remove it from HCG Repo.");
        if (c && normalizeRepo(c.repository) !== source && source === eff.repositories[0]) chk("info", `${where}: indexed in a source other than the channel's repository (${c.repository}).`, null);
      } else if (e.commercial) chk("warning", `${where}: tagged commercial, but HCG Store's policy for it is "${entitlement ?? "none"}".`, "Align HCG Repo's access level with catalogue/jailbreak-packages.json.");
      if (!e.name) chk("warning", `${where}: no Name field.`, "Add Name to the package's control file.");
      if (!e.description) chk("warning", `${where}: no Description field.`, "Add Description to the package's control file.");
      if (!e.sha256) chk("error", `${where}: no SHA256 in the index.`, "Rebuild the HCG Repo index (bin/hcgrepo build).");
    }
    if (!index.length && sources.some((s) => s.reachable)) chk(entitlement === "free" ? "info" : "info", "Not in the HCG Repo index of the associated sources (not yet published there).", entitlement === "free" ? null : "When ready: HCG Repo records the Store release (import-store-release) and the provider is advertised.");

    // Publication readiness (paid and account packages): every gate, in order.
    const gates = [
      { gate: "Reviewed association", ok: !!a },
      { gate: "Channel active", ok: entitlement === "free" || c?.status === "active" },
      { gate: "Offer approved for sale", ok: entitlement !== "paid" || offers.length > 0 },
      { gate: "Approved, deliverable .deb", ok: entitlement === "free" || files.length > 0 },
      { gate: "HCG Repo indexes the same build (commercial)", ok: entitlement === "free" || (index.length > 0 && index.every(({ e }) => e.commercial && files.some((f) => f.sha256 === e.sha256))) },
      { gate: "Protected downloads launched", ok: entitlement === "free" || cfg.protectedDownloads },
      { gate: "Provider public and advertised", ok: entitlement === "free" || (eff.availability === "public" && sources.some((s) => s.advertised?.replace(/\/*$/, "/") === endpoint)) },
      { gate: "Payments available (sandbox or approved live)", ok: entitlement !== "paid" || (eff.paymentMode === "test" && ctx.paymentsReady) },
    ];
    const ready = gates.every((g) => g.ok);
    return {
      package: id, productId: a?.productId ?? c?.productId ?? null, productName: product?.name ?? null, productVisibility: product?.visibility ?? null, editionId,
      entitlement, association: a, channel: c ? { status: c.status, access: c.access, repository: c.repository, revision: c.revision } : null,
      offers: offers.map((o) => ({ id: o.id, unitAmount: o.unitAmount, currency: o.currency, testOnly: o.testOnly, hcgPayments: o.payments ?? null })),
      files, releases, index: index.map(({ source, e }) => ({ source, ...e })), checks, readiness: { ready: entitlement === "free" ? null : ready, gates },
    };
  });

  for (const p of packages) findings.push(...p.checks.filter((c) => c.severity === "error" || c.severity === "warning"));
  const counts = { free: packages.filter((p) => p.entitlement === "free").length, account: packages.filter((p) => p.entitlement === "account").length, paid: packages.filter((p) => p.entitlement === "paid").length, unmapped: packages.filter((p) => !p.association).length };
  return {
    checkedAt: ctx.now(),
    endpoint,
    provider: { availability: eff.availability, paymentMode: eff.paymentMode, publicApproved: cfg.sileo.publicApproved, livePayments: false },
    payments: { provider: cfg.paymentProvider, environment: payEnv, hcgPayments: payHealth },
    entitlements: { authority, hcgConnect: ctx.hasConnect, protectedDownloads: cfg.protectedDownloads },
    sources: sources.map((s) => ({ url: s.url, reachable: s.reachable, error: s.error, packages: s.packages.length, advertised: s.advertised })),
    counts,
    packages,
    findings: findings.sort((x, y) => ["error", "warning", "info", "ok"].indexOf(x.severity) - ["error", "warning", "info", "ok"].indexOf(y.severity)),
    ok: !findings.some((f) => f.severity === "error"),
  };
}
