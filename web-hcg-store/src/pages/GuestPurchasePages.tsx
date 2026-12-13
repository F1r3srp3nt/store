/**
 * Guest purchase pages (docs/GUEST-COMMERCE.md):
 *   /buy/:productId          continue as a guest (email only) or sign in with HCG Connect
 *   /purchase/complete       where HCG Payments returns the browser; it reports what the SERVER has verified
 *   /purchases/recover       email verification, purchase recovery, and optional claiming into an HCG account
 * The pages display server decisions only. Returning to the completion page proves nothing and grants nothing.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { signInUrl, StoreServerUnavailable } from "../account/api";
import { GuestApiError, guestApi, money, type GuestOffer, type GuestOffersDoc, type OrderView } from "../account/guest-api";
import { PageMeta } from "../components/PageMeta";

const errorText = (e: unknown) =>
  e instanceof StoreServerUnavailable ? "Buying is not available on this site yet. Nothing was charged." : e instanceof Error ? e.message : "Something went wrong. Nothing was charged.";

/**
 * Only the simulated test checkout (same origin), Stripe Checkout, or (test-mode servers only) the exact local
 * simulated-Stripe origins the server lists; the server checks this too.
 */
function safeCheckout(url: string, testOrigins: readonly string[] = []): boolean {
  if (url.startsWith("/api/v1/test-payments/")) return true;
  try {
    const u = new URL(url);
    if (!u.username && !u.password && testOrigins.includes(u.origin)) return true;
    return u.protocol === "https:" && u.hostname === "checkout.stripe.com";
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ checkout

export function GuestCheckoutPage() {
  const { productId = "" } = useParams();
  const [params] = useSearchParams();
  const [doc, setDoc] = useState<GuestOffersDoc | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<"choose" | "guest">("choose");
  const [offerId, setOfferId] = useState<string>(params.get("offer") ?? "");
  const [email, setEmail] = useState("");
  const [terms, setTerms] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    guestApi.offers(productId).then(
      (d) => {
        setDoc(d);
        const first = d.offers.find((o) => o.purchasable);
        setOfferId((cur) => (d.offers.some((o) => o.id === cur && o.purchasable) ? cur : first?.id ?? ""));
      },
      (e) => setLoadError(errorText(e)),
    );
  }, [productId]);

  const purchasable = doc?.offers.filter((o) => o.purchasable) ?? [];
  const offer: GuestOffer | undefined = purchasable.find((o) => o.id === offerId);
  const productName = doc?.offers[0]?.productName ?? "this product";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!offer || !doc) return;
    setBusy(true);
    setError(null);
    try {
      const o = await guestApi.createOrder({ offerId: offer.id, email, quote: { amount: offer.amount, currency: offer.currency }, terms: { version: doc.termsVersion, accepted: true }, deliveryConsent: true });
      if (!safeCheckout(o.checkoutUrl, doc.testCheckoutOrigins)) throw new Error("The payment page could not be opened safely. Nothing was charged.");
      window.location.assign(o.checkoutUrl);
    } catch (err) {
      if (err instanceof GuestApiError && err.code === "price_changed" && err.body.offer) {
        // Show the server's price and ask again; the client price is never used.
        const fresh = err.body.offer as GuestOffer;
        setDoc((d) => (d ? { ...d, offers: d.offers.map((x) => (x.id === fresh.id ? fresh : x)) } : d));
        setTerms(false);
      }
      if (err instanceof GuestApiError && err.code === "terms_changed") setTerms(false);
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <>
      <PageMeta title={`Buy ${productName}`} noindex />
      <div className="page-width page-pad purchase">
        <header className="page-head">
          <p className="eyebrow eyebrow--accent">Checkout</p>
          <h1>Buy {productName}</h1>
        </header>
        {loadError && <div className="panel" role="alert"><p>{loadError}</p></div>}
        {doc && !purchasable.length && (
          <div className="panel" role="status">
            <p>{productName} cannot be bought yet. Prices shown on the product page are announced, not on sale. Nothing can be charged here.</p>
            <p><Link to="/apps">Back to the Store</Link></p>
          </div>
        )}
        {doc && purchasable.length > 0 && mode === "choose" && (
          <div className="purchase__choices">
            <section className="panel">
              <h2>Continue as a guest</h2>
              <p>Buy with your email address only. No account is created. Your receipt, licence and downloads are tied to this purchase, and you can recover them later by verifying your email address.</p>
              <button type="button" className="button button--primary" onClick={() => setMode("guest")}>Continue as a guest</button>
            </section>
            <section className="panel">
              <h2>Sign in with HCG Connect</h2>
              <p>Optional. Purchases made while signed in appear in your HCG Library. You can also add guest purchases to an HCG account later, if you choose.</p>
              <a className="button" href={signInUrl(`/buy/${encodeURIComponent(productId)}`)}>Sign in with HCG Connect</a>
            </section>
          </div>
        )}
        {doc && offer && mode === "guest" && (
          <form className="panel purchase__form" onSubmit={submit} noValidate={false}>
            {purchasable.length > 1 && (
              <fieldset className="field">
                <legend>Edition</legend>
                {purchasable.map((o) => (
                  <label key={o.id} className="purchase__check">
                    <input type="radio" name="offer" value={o.id} checked={o.id === offerId} onChange={() => setOfferId(o.id)} /> {o.title} — {money(o.amount, o.currency)}
                  </label>
                ))}
              </fieldset>
            )}
            <div className="field">
              <label htmlFor="guest-email">Email address</label>
              <input id="guest-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              <small>Used for your receipt and for purchase recovery. Not used for marketing.</small>
            </div>
            <dl className="purchase__summary" aria-label="Order summary">
              <div><dt>Product</dt><dd>{offer.productName}{offer.editionName ? ` — ${offer.editionName}` : ""} ({offer.title})</dd></div>
              <div><dt>Licence</dt><dd>{offer.licence?.type === "perpetual" ? "Perpetual licence, verified on your device without an internet connection" : "—"}</dd></div>
              <div><dt>Price</dt><dd><strong>{money(offer.amount, offer.currency)}</strong></dd></div>
              {offer.taxAmount !== null && <div><dt>Included {offer.taxLabel ?? "tax"} ({(offer.taxRateBasisPoints ?? 0) / 100} %)</dt><dd>{money(offer.taxAmount, offer.currency)}</dd></div>}
              {offer.availableUntil && <div><dt>Offer ends</dt><dd>{new Date(offer.availableUntil).toLocaleString("nb-NO", { timeZone: "Europe/Oslo" })} (Oslo time)</dd></div>}
            </dl>
            <label className="purchase__check">
              <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} required /> I accept the <Link to="/terms" target="_blank" rel="noreferrer">terms of sale</Link> (version {doc.termsVersion}).
            </label>
            <label className="purchase__check">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required /> I ask for the digital content to be delivered immediately, and I understand that my right of withdrawal ends when delivery starts.
            </label>
            {error && <p role="alert" className="purchase__error">{error}</p>}
            <p className="purchase__actions">
              <button type="submit" className="button button--primary" disabled={busy || !terms || !consent || !email}>
                {busy ? "Starting payment…" : `Continue to payment — ${money(offer.amount, offer.currency)}`}
              </button>
              <button type="button" className="button" onClick={() => setMode("choose")}>Back</button>
            </p>
            <p className="purchase__fine">Payment is handled by HCG Payments. HCG Store never sees your card details.</p>
          </form>
        )}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ completion

const TERMINAL = new Set(["fulfilled", "payment_failed", "expired", "cancelled", "refunded", "disputed"]);
const HEADINGS: Record<string, string> = {
  created: "Waiting for payment", awaiting_payment: "Waiting for payment confirmation", payment_processing: "Payment processing",
  payment_confirmed: "Payment confirmed", fulfillment_pending: "Payment confirmed — preparing your purchase", fulfilled: "Purchase complete",
  payment_failed: "Payment not completed", expired: "Checkout expired", cancelled: "Checkout cancelled", refunded: "Payment refunded", disputed: "Payment under dispute",
};

export function PurchaseCompletePage() {
  const [params] = useSearchParams();
  const id = params.get("order") ?? "";
  const [order, setOrder] = useState<OrderView | null>(null);
  const [state, setState] = useState<"loading" | "not-found" | "unavailable" | "ok">("loading");
  const [dlError, setDlError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const polls = useRef(0);

  useEffect(() => {
    if (!/^ord_[A-Za-z0-9_-]{16,40}$/.test(id)) return setState("not-found");
    let live = true;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const o = await guestApi.order(id);
        if (!live) return;
        setOrder(o);
        setState("ok");
        if (!TERMINAL.has(o.status) && ++polls.current < 60) timer = window.setTimeout(tick, 3000);
      } catch (e) {
        if (!live) return;
        setState(e instanceof GuestApiError && e.status === 404 ? "not-found" : "unavailable");
      }
    };
    void tick();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [id]);

  async function download(artifactId: string) {
    setDlError(null);
    try {
      const g = await guestApi.downloadGrant(id, artifactId);
      // A short-lived link for this browser only; it is never stored or shown.
      window.location.assign(g.url);
    } catch (e) {
      setDlError(errorText(e));
    }
  }

  return (
    <>
      <PageMeta title="Your purchase" noindex />
      <div className="page-width page-pad purchase">
        <header className="page-head">
          <p className="eyebrow eyebrow--accent">Purchase</p>
          <h1>{state === "ok" && order ? HEADINGS[order.status] : state === "not-found" ? "Purchase not available here" : "Checking your purchase"}</h1>
        </header>
        <div className="panel" role="status" aria-live="polite">
          {state === "loading" && <p>Asking HCG Store what HCG Payments has confirmed…</p>}
          {state === "unavailable" && <p>Your purchase could not be checked right now. Nothing changes while this page is closed: try again shortly.</p>}
          {state === "not-found" && (
            <>
              <p>This purchase is not available in this browser. A purchase link only works in the browser that bought it.</p>
              <p><Link className="button button--primary" to="/purchases/recover">Recover a purchase with your email address</Link></p>
            </>
          )}
          {state === "ok" && order && (
            <>
              <dl className="purchase__summary">
                <div><dt>Order reference</dt><dd><code>{order.reference}</code></dd></div>
                <div><dt>Product</dt><dd>{order.product.name}{order.edition ? ` — ${order.edition.name}` : ""}</dd></div>
                <div><dt>Amount</dt><dd>{money(order.amount, order.currency)} (including {money(order.taxAmount, order.currency)} tax)</dd></div>
              </dl>
              {(order.status === "awaiting_payment" || order.status === "created" || order.status === "payment_processing") && (
                <p>HCG Store has not received confirmation from HCG Payments yet. Your purchase is delivered only after that confirmation. You can close this page; nothing is lost.</p>
              )}
              {(order.status === "payment_confirmed" || order.status === "fulfillment_pending") && <p>Your payment is confirmed. Your licence and downloads are being prepared; this page updates by itself. You will not be charged again.</p>}
              {order.status === "payment_failed" && <p>HCG Payments reported that the payment did not go through. Nothing was delivered. You can start a new checkout.</p>}
              {(order.status === "expired" || order.status === "cancelled") && <p>The checkout ended before a payment was confirmed. Nothing was charged.</p>}
              {order.status === "refunded" && <p>This payment was refunded, so the purchase no longer includes downloads.</p>}
              {order.status === "disputed" && <p>This payment is under dispute with the card issuer. Downloads are paused until it is resolved.</p>}
              {order.status === "fulfilled" && (
                <>
                  {order.downloads.length > 0 ? (
                    <section aria-label="Downloads">
                      <h2>Downloads</h2>
                      <ul className="purchase__downloads">
                        {order.downloads.map((d) => (
                          <li key={d.artifactId}>
                            <button type="button" className="button button--primary" onClick={() => void download(d.artifactId)}>Download {d.fileName}</button>
                            <small>SHA-256 <code>{d.sha256}</code></small>
                          </li>
                        ))}
                      </ul>
                      {dlError && <p role="alert">{dlError}</p>}
                    </section>
                  ) : (
                    <p>Downloads are not available yet. Your purchase is recorded; download it later from this browser or through purchase recovery.</p>
                  )}
                  {order.licence && (
                    <section aria-label="Licence">
                      <h2>Your licence</h2>
                      <p>Activate the app by pasting this licence into it. It is checked on your device, without an internet connection or an account. Keep it private: it is your proof of purchase.</p>
                      <textarea className="purchase__licence" readOnly rows={4} value={order.licence.token} aria-label="Licence key" />
                      <p>
                        <button type="button" className="button" onClick={() => void navigator.clipboard?.writeText(order.licence!.token).then(() => setCopied(true))}>{copied ? "Copied" : "Copy licence"}</button>
                      </p>
                    </section>
                  )}
                </>
              )}
              <section aria-label="Recovery">
                <h2>Keep access to your purchase</h2>
                <p>
                  This page works only in this browser. In another browser or later, use <Link to="/purchases/recover">purchase recovery</Link>: you verify the email address you bought with, and you can download again or show your licence.
                  {!order.recoveryAvailable && " (Email recovery is not switched on yet on this Store.)"}
                </p>
                {!order.claimed && (
                  <p>You do not need an HCG account. If you want this purchase in an HCG Library, you can add it from purchase recovery after signing in with HCG Connect.</p>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ recovery and claiming

export function RecoverPurchasesPage() {
  const [params] = useSearchParams();
  const [step, setStep] = useState<"email" | "code" | "list">("email");
  const [email, setEmail] = useState("");
  const [challenge, setChallenge] = useState<string>(params.get("challenge") ?? "");
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [list, setList] = useState<Awaited<ReturnType<typeof guestApi.recoveryPurchases>> | null>(null);
  const [claim, setClaim] = useState<Awaited<ReturnType<typeof guestApi.claimStatus>> | null>(null);
  const [claimConsent, setClaimConsent] = useState(false);
  const [claimDone, setClaimDone] = useState<string | null>(null);

  const loadList = async () => {
    const l = await guestApi.recoveryPurchases();
    setList(l);
    setStep("list");
    setClaim(await guestApi.claimStatus().catch(() => null));
  };

  useEffect(() => {
    const token = params.get("token");
    const ch = params.get("challenge");
    if (ch && token) {
      guestApi.recoveryVerify({ challengeId: ch, token }).then(loadList, (e) => setError(errorText(e)));
    } else {
      // Already verified in this browser (e.g. back from HCG Connect sign-in)?
      loadList().catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function start(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const r = await guestApi.recoveryStart(email);
      setChallenge(r.challengeId);
      setMessage(r.message);
      setStep("code");
    } catch (err) {
      setError(errorText(err));
    }
  }
  async function verify(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await guestApi.recoveryVerify({ challengeId: challenge, code: code.trim() });
      await loadList();
    } catch (err) {
      setError(errorText(err));
    }
  }
  async function doClaim() {
    setError(null);
    try {
      const r = await guestApi.claim();
      setClaimDone(r.references.length ? `Added to your HCG account: ${r.references.join(", ")}.` : "Your purchases are in your HCG account.");
      setClaim(await guestApi.claimStatus().catch(() => null));
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <>
      <PageMeta title="Recover a purchase" noindex />
      <div className="page-width page-pad purchase">
        <header className="page-head">
          <p className="eyebrow eyebrow--accent">Purchases</p>
          <h1>Recover a purchase</h1>
        </header>
        <div className="panel">
          {step === "email" && (
            <form onSubmit={start} className="purchase__form">
              <p>Enter the email address you used when buying. If it has purchases, we send a one-time code to it. You do not need an HCG account.</p>
              <div className="field">
                <label htmlFor="recover-email">Email address</label>
                <input id="recover-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <p><button type="submit" className="button button--primary" disabled={!email}>Send a code</button></p>
            </form>
          )}
          {step === "code" && (
            <form onSubmit={verify} className="purchase__form">
              <p role="status">{message} The code expires in 15 minutes and works once.</p>
              <div className="field">
                <label htmlFor="recover-code">8-digit code</label>
                <input id="recover-code" inputMode="numeric" pattern="\d{8}" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} />
              </div>
              <p><button type="submit" className="button button--primary">Verify</button> <button type="button" className="button" onClick={() => setStep("email")}>Use another address</button></p>
            </form>
          )}
          {step === "list" && list && (
            <>
              <h2>Your purchases</h2>
              {list.purchases.length === 0 ? <p>No purchases were found.</p> : (
                <ul className="purchase__list">
                  {list.purchases.map((p) => (
                    <li key={p.orderId}>
                      <Link to={`/purchase/complete?order=${encodeURIComponent(p.orderId)}`}>{p.productName}{p.editionName ? ` — ${p.editionName}` : ""}</Link> · <code>{p.reference}</code> · {HEADINGS[p.status]}
                    </li>
                  ))}
                </ul>
              )}
              <section aria-label="HCG account" className="purchase__claim">
                <h2>Add to an HCG account (optional)</h2>
                {claim?.claimedByYou || claimDone ? (
                  <p>{claimDone ?? "These purchases are in your HCG account."} <Link to="/library">Open your library</Link></p>
                ) : claim?.claimed ? (
                  <p>These purchases are already in an HCG account. If that is not yours, contact HCG support.</p>
                ) : claim && !claim.signedIn ? (
                  <p>You can keep using your purchases without an account. To see them in an HCG Library, <a href={signInUrl("/purchases/recover")}>sign in with HCG Connect</a> and come back here within 30 minutes.</p>
                ) : claim?.signedIn ? (
                  <>
                    <label className="purchase__check">
                      <input type="checkbox" checked={claimConsent} onChange={(e) => setClaimConsent(e.target.checked)} /> Add every purchase made with this email address to the HCG account I am signed in with. This cannot be moved to another account later.
                    </label>
                    <p><button type="button" className="button button--primary" disabled={!claimConsent} onClick={() => void doClaim()}>Add to my HCG account</button></p>
                  </>
                ) : null}
              </section>
              <p><button type="button" className="button" onClick={() => void guestApi.recoveryEnd().then(() => { setList(null); setStep("email"); })}>Finish</button></p>
            </>
          )}
          {error && <p role="alert" className="purchase__error">{error}</p>}
        </div>
      </div>
    </>
  );
}
