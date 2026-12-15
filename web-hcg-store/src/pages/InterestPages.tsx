/**
 * Free interest registration links (LIFEOS-PREORDER-001): /interest/confirm and /interest/remove, from the double
 * opt-in email. The token is sent only when the person presses the button, so a mail scanner that opens the link
 * confirms nothing. Nothing here is a purchase or reserves an offer.
 */
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { guestApi } from "../account/guest-api";
import { PageMeta } from "../components/PageMeta";

export function InterestTokenPage({ action }: { action: "confirm" | "remove" }) {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [result, setResult] = useState<{ product: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const valid = /^[A-Za-z0-9_-]{43}$/.test(token);
  const title = action === "confirm" ? "Confirm your registration" : "Remove your registration";

  async function go() {
    setState("busy");
    try {
      const r = await guestApi.interestToken(action, token);
      setResult({ product: r.product });
      setState("done");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Something went wrong.");
      setState("error");
    }
  }

  return (
    <>
      <PageMeta title={title} noindex />
      <div className="page-width page-pad purchase">
        <header className="page-head">
          <p className="eyebrow eyebrow--accent">Pre-order notice</p>
          <h1>{state === "done" ? (action === "confirm" ? "Registration confirmed" : "Registration removed") : title}</h1>
        </header>
        <div className="panel" role="status" aria-live="polite">
          {!valid && <p>This link is not valid. Use the link from the email exactly as it was sent.</p>}
          {valid && state !== "done" && (
            <>
              <p>
                {action === "confirm"
                  ? "Press the button to confirm that you want one email when pre-orders open, and about changes to the launch. This is not an order and costs nothing."
                  : "Press the button to remove your registration. We delete it straight away and will not email you about this launch."}
              </p>
              <p>
                <button type="button" className="button button--primary" disabled={state === "busy"} onClick={() => void go()}>
                  {action === "confirm" ? "Confirm" : "Remove my registration"}
                </button>
              </p>
              {msg && <p role="alert" className="purchase__error">{msg}</p>}
            </>
          )}
          {state === "done" && result && (
            <p>
              {action === "confirm"
                ? `Thank you. We will email you once when pre-orders for ${result.product} open. You can remove the registration with the link in the email at any time.`
                : `Your registration for ${result.product} has been removed.`}
            </p>
          )}
          <p><Link to="/apps">Back to the Store</Link></p>
        </div>
      </div>
    </>
  );
}
