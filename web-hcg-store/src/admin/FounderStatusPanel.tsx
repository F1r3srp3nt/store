import { useCallback, useEffect, useState } from "react";
import { adminApi, type FounderStatus } from "./admin-api";
import { PUBLISHING_TIMEOUT_MS, withTimeout } from "./bounded";

const LABEL: Record<FounderStatus["status"], { text: string; badge: string }> = {
  confirmed: { text: "Yes", badge: "badge badge--stable" },
  "not-confirmed": { text: "No", badge: "badge badge--warn" },
  unavailable: { text: "Unavailable", badge: "badge badge--muted" },
};

/**
 * One line in the Control Center Overview: does HCG confirm the signed-in person as the Founder for HCG Store? It asks
 * the server, which asks HCG live with the exact check a release's readiness panel uses before a founder exception
 * (HCG's /me Founder policy and /access for HCG Store). Read-only: it records nothing, grants nothing, and has no local
 * override. "Unavailable" is never shown as yes.
 */
export function FounderStatusPanel() {
  const [state, setState] = useState<{ kind: "loading" } | { kind: "error"; message: string } | { kind: "ok"; s: FounderStatus }>({ kind: "loading" });
  const load = useCallback(() => {
    setState({ kind: "loading" });
    withTimeout(adminApi.founderStatus(), PUBLISHING_TIMEOUT_MS, "HCG Store did not answer in time.")
      .then((s) => setState({ kind: "ok", s }))
      .catch((e) => setState({ kind: "error", message: e instanceof Error ? e.message : "HCG Store could not check this." }));
  }, []);
  useEffect(load, [load]);

  const s = state.kind === "ok" ? state.s : null;
  const label = s ? LABEL[s.status] : null;
  return (
    <section className="panel" aria-labelledby="ov-founder" data-testid="founder-status">
      <h2 id="ov-founder">Founder confirmation</h2>
      <p>
        HCG confirms you as Founder for HCG Store:{" "}
        {state.kind === "loading" ? <span className="muted" role="status">checking…</span>
          : state.kind === "error" ? <span className="badge badge--muted" data-testid="founder-status-value">Unavailable</span>
          : <span className={label!.badge} data-testid="founder-status-value">{label!.text}</span>}
        {" "}
        <button type="button" className="button button--ghost button--small" onClick={load} disabled={state.kind === "loading"} data-testid="founder-status-recheck">Check again</button>
      </p>
      {state.kind === "error" && <p className="fine" role="alert">{state.message}</p>}
      {s && (
        <>
          {s.missing.length > 0 && (
            <ul className="fine" data-testid="founder-status-missing">{s.missing.map((m) => <li key={m}>{m}</li>)}</ul>
          )}
          <p className="fine" data-testid="founder-status-detail">
            {s.canRecordFounderException
              ? "You can record a founder exception on a release you created or submitted, from its readiness panel."
              : "You cannot record a founder exception now; a release you created or submitted needs another person to approve it."}{" "}
            Checked with HCG at {s.checkedAt.slice(0, 16).replace("T", " ")} UTC. This only reads HCG's answer; it changes nothing.
          </p>
        </>
      )}
    </section>
  );
}
