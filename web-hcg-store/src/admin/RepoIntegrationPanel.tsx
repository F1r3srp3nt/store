import { useCallback, useEffect, useState } from "react";
import { commerceApi, money, type Finding, type IntegrationReport } from "./commerce-api";

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const MARK: Record<Finding["severity"], string> = { ok: "✓", info: "i", warning: "!", error: "✕" };
const POLICY: Record<string, string> = { free: "Free (public)", account: "HCG account", paid: "Paid" };

/**
 * HCG Store ⇄ HCG Repo integration studio: the live HCG Repo index next to HCG Store's associations, channels, offers,
 * approved files, entitlement service, payment environment and provider advertisement, with the remedy for each
 * problem and every package's publication readiness. Read-only.
 */
export function RepoIntegrationPanel() {
  const [r, setR] = useState<IntegrationReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setBusy(true);
    commerceApi.repoIntegration().then((x) => { setR(x); setError(null); }).catch((e) => setError(errorText(e))).finally(() => setBusy(false));
  }, []);
  useEffect(() => { load(); }, [load]);
  if (error && !r) return <div className="panel"><h2>HCG Repo integration</h2><p className="notice" role="alert">{error}</p></div>;
  if (!r) return <p className="muted">Reading HCG Repo and HCG Store…</p>;
  const problems = r.findings.filter((f) => f.severity === "error" || f.severity === "warning");
  return (
    <div className="cc-stack" data-testid="repo-integration">
      <section className="panel">
        <p className="eyebrow">HCG Store ⇄ HCG Repo</p>
        <h2>Integration status</h2>
        <div className="cc-status">
          <span className={`cc-chip ${r.ok ? "cc-chip--on" : "cc-chip--warn"}`} data-testid="integration-state">{r.ok ? "No blocking problem" : `${r.findings.filter((f) => f.severity === "error").length} blocking problem(s)`}</span>
          <span className="cc-chip">Provider: {r.provider.availability}</span>
          <span className="cc-chip">{r.payments.environment}</span>
          <span className={`cc-chip ${r.entitlements.authority === "hcg-ecosystem" ? "cc-chip--on" : ""}`}>Entitlements: {r.entitlements.authority}</span>
          <span className={`cc-chip ${r.entitlements.protectedDownloads ? "cc-chip--on" : ""}`}>Protected downloads {r.entitlements.protectedDownloads ? "on" : "off"}</span>
          <span className="cc-chip">{r.counts.paid} paid · {r.counts.account} account · {r.counts.free} free · {r.counts.unmapped} unmapped</span>
        </div>
        <div className="cc-table-wrap"><table className="cc-table" data-testid="integration-sources">
          <thead><tr><th>HCG Repo source</th><th>Connection</th><th>Index entries</th><th>Payment provider advertised</th></tr></thead>
          <tbody>{r.sources.map((s) => (
            <tr key={s.url}><td><code>{s.url}</code></td><td>{s.reachable ? "Reachable" : `Not reachable: ${s.error}`}</td><td>{s.packages}</td>
              <td>{s.advertised ? <code>{s.advertised}</code> : "None (not advertised)"}</td></tr>
          ))}</tbody>
        </table></div>
        <p className="fine">Provider endpoint <code>{r.endpoint}</code>. Checked {new Date(r.checkedAt).toISOString().slice(0, 16).replace("T", " ")} UTC (HCG Repo files are cached for a minute).</p>
        <button type="button" className="button button--ghost button--small" disabled={busy} onClick={load}>{busy ? "Checking…" : "Check again"}</button>
      </section>

      <section className="panel" aria-labelledby="ri-problems">
        <h2 id="ri-problems">Problems and how to fix them</h2>
        {problems.length === 0 ? <p className="muted">Nothing to fix.</p> : (
          <ul className="studio-checks" data-testid="integration-findings">
            {problems.map((f, i) => (
              <li key={i} className={f.severity === "error" ? "is-bad" : ""}><span aria-hidden="true">{MARK[f.severity]}</span> <b>{f.subject}</b>: {f.message}
                {f.remedy && <><br /><span className="fine"><b>Fix:</b> {f.remedy}</span></>}</li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel" aria-labelledby="ri-packages">
        <h2 id="ri-packages">Jailbreak packages</h2>
        <p className="fine">Association from the Jailbreak Packages catalogue, operational channel from the Payment Provider Studio, price from HCG Store's offers, files from HCG Store's approved releases, and what HCG Repo indexes now.</p>
        {r.packages.map((p) => (
          <details key={p.package} className="ri-package" open={p.checks.some((c) => c.severity === "error")} data-testid={`ri-${p.package}`}>
            <summary>
              <code>{p.package}</code> · {p.productName ?? "no HCG Store product"}{p.productVisibility === "draft" ? " (draft)" : ""} · {p.entitlement ? POLICY[p.entitlement] : "no policy"}
              {p.readiness.ready !== null && <span className={`cc-chip ${p.readiness.ready ? "cc-chip--on" : ""}`}>{p.readiness.ready ? "Ready to sell" : "Not ready"}</span>}
            </summary>
            <dl className="kv kv--compact">
              <div><dt>Product / edition</dt><dd>{p.productId ?? "—"}{p.editionId ? ` / ${p.editionId}` : ""}</dd></div>
              <div><dt>Approved build</dt><dd>{p.association?.approved ? `${p.association.approved.version} · ${p.association.approved.releaseId} · ${p.association.approved.sha256.slice(0, 16)}…` : "Current approved release (no pin)"}</dd></div>
              <div><dt>Channel</dt><dd>{p.channel ? `${p.channel.status} · ${p.channel.access}` : "none"}</dd></div>
              <div><dt>Price</dt><dd>{p.entitlement === "paid" ? p.offers.map((o) => `${money(o.unitAmount, o.currency)}${o.testOnly ? " (TEST)" : ""}`).join(", ") || "No offer approved" : "—"}</dd></div>
              <div><dt>HCG Store releases</dt><dd>{p.releases.map((x) => `${x.n} ${x.status}`).join(" · ") || "none"}; deliverable: {p.files.map((f) => `${f.version} (${f.architectures.join("/")})`).join(", ") || "none"}</dd></div>
              <div><dt>HCG Repo index</dt><dd>{p.index.map((x) => `${x.version} ${x.architecture}${x.commercial ? " commercial" : ""}`).join(", ") || "not indexed"}</dd></div>
            </dl>
            {p.readiness.ready !== null && (
              <ol className="ri-gates">{p.readiness.gates.map((g) => <li key={g.gate} className={g.ok ? "is-ok" : "is-bad"}><span aria-hidden="true">{g.ok ? "✓" : "✕"}</span> {g.gate}</li>)}</ol>
            )}
            <ul className="studio-checks">{p.checks.map((c, i) => (
              <li key={i} className={c.severity === "error" ? "is-bad" : c.severity === "ok" ? "is-ok" : ""}><span aria-hidden="true">{MARK[c.severity]}</span> {c.message}{c.remedy && <><br /><span className="fine"><b>Fix:</b> {c.remedy}</span></>}</li>
            ))}</ul>
          </details>
        ))}
      </section>
    </div>
  );
}
