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
import { GuestApiError, guestApi, money, type DeliveryChoice, type GuestOffer, type GuestOffersDoc, type OrderView } from "../account/guest-api";
import { PageMeta } from "../components/PageMeta";
import { useLang, type Lang } from "../privacy/i18n";
import { purchaseStatus, purchaseStatusLabel } from "../domain/purchase-status";

/** Checkout and order-page text (STORE-LEGAL-001). The legal statements themselves come from the server, versioned. */
const CT = {
  en: {
    seller: "Seller", product: "Product", requirements: "System requirements", compatibility: "Compatibility", licence: "Licence",
    licencePerpetual: (upd: string) => `Lifetime (perpetual) licence for personal use. ${upd} Verified on your device without an internet connection. No cloud services, HCG Connect features or other products are included.`,
    updatesAll: "Includes all updates to this product.", updatesMajor: (m: number | null) => `Includes updates within major version ${m ?? "—"}.`,
    total: "Total price", offerEnds: "Offer ends", oslo: "Oslo time", delivery: "Delivery",
    deliveryImmediate: "Immediately after the payment is confirmed (usually within a minute).",
    deliveryDeferred: (days: number) => `After the ${days}-day withdrawal period has ended.`,
    documents: "Documents for this purchase", draft: "DRAFT — not in force (test mode)", forInfo: "for information",
    privacyNote: "How we process your personal data is described in the privacy policy. Reading it is not consent; no consent to processing is asked for here.",
    deliveryChoice: "When should the licence be delivered?", choose: "Choose one",
    immediateLabel: "Deliver immediately", deferredLabel: "Keep my right of withdrawal",
    deferredUnavailable: "Delivery after the withdrawal period is not available for this purchase yet.",
    payButton: (p: string) => `Order with obligation to pay — ${p}`, starting: "Starting payment…",
    payFine: "You pay on the next page (HCG Payments, card payment by Stripe). HCG Store never sees your card details. The order is binding once the payment is completed.",
    missing: "The purchase terms for this product are not available, so it cannot be bought yet. Nothing can be charged.",
    confirmation: "Purchase confirmation", downloadConfirmation: "Download the confirmation (.txt)",
    confirmationNote: "The same confirmation was sent to your email address. It lists the exact versions of the documents you agreed to.",
    withdrawTitle: "Withdraw from the purchase", withdrawButton: "Send notice of withdrawal",
    withdrawImmediate: "You asked for immediate delivery and acknowledged that the right of withdrawal ends when delivery begins. You can still send a notice; we will review it. Your rights if the product is faulty always apply.",
    withdrawDeferred: (until: string) => `You kept your right of withdrawal. You can withdraw until the end of ${until} without giving a reason.`,
    withdrawSent: (at: string) => `Notice of withdrawal received ${at}. A confirmation was sent by email. Refunds are made to the same payment method.`,
    deferredStatus: (at: string) => `Your payment is confirmed. As you chose, the licence is delivered after the withdrawal period, on ${at}. We will email you when it is ready.`,
    deliveryConfirming: "Your payment is confirmed. We are confirming the delivery details with our payment provider before the licence is delivered. You do not need to do anything; we will email you when it is ready.",
    withdrawalForm: "Withdrawal form",
    preorder: "Pre-order", preorderTitle: (n: string) => `Pre-order ${n}`,
    preorderIntro: (n: string) => `This is a paid pre-order. ${n} is not available yet: you pay now, and your licence is delivered when the release is available.`,
    expected: "Expected delivery", longStop: "Delivery guarantee", longStopText: (d: string) => `If it is not released by the end of ${d}, you are refunded in full automatically.`,
    cancelRule: "You can cancel for a full refund at any time before delivery, on your order page.",
    withdrawalRow: "Right of withdrawal",
    withdrawalPre: (days: number) => `${days} days from your order (the contract date), not from the release. Without the optional request below, a release inside that period is delivered the day after it ends.`,
    earlyTitle: "Optional: delivery at release inside the withdrawal period",
    earlyBoth: "Tick both boxes, or neither.",
    otherChoice: "You already have an unpaid checkout for this offer with a different delivery choice. Open it, or try again when it has expired (at most 30 minutes). Nothing was charged.",
    heldForWithdrawal: (d: string) => `Released. You kept your right of withdrawal, so the licence is delivered on ${d}, the day after it ends. Until then you can still cancel for a full refund.`,
    withdrawPreorder: (until: string) => `Your 14-day right of withdrawal ran from your order until the end of ${until}. You can still send a notice; we will review it under the terms you accepted. Your rights if the product is faulty always apply.`,
    platforms: "Platforms", includedAtDelivery: "Included at delivery", recognition: "Recorded in your licence",
    deliveryAtRelease: (d: string | null) => `When the release is available${d ? ` (expected ${d})` : ""}. Your licence is delivered on your order page and by email.`,
    preorderButton: (p: string) => `Pre-order with obligation to pay — ${p}`,
    preorderPayFine: "You pay on the next page (HCG Payments, card payment by Stripe). HCG Store never sees your card details. The pre-order is binding once the payment is completed, and you can cancel it for a full refund until delivery.",
    alreadyBought: "You already bought this in this browser with the same email address.", openOrder: "Open that purchase", buyAnother: "Buy another licence",
    inProgress: "A payment for this order is already being processed. Wait for it to finish: you will not be charged twice.",
    preorderConfirmed: "Pre-order confirmed",
    preorderPaid: (n: string, d: string | null) => `Your pre-order is paid and confirmed. ${n} is not available yet.${d ? ` Expected delivery: ${d}.` : ""} Your licence is delivered here and by email when the release is available.`,
    preorderReleased: "The release is available. Your licence is being delivered; this page updates by itself.",
    cancelTitle: "Cancel the pre-order", cancelText: "You can cancel at any time before delivery and get a full refund to the same payment method.",
    cancelButton: "Cancel pre-order", cancelConfirm: "Yes, cancel and refund in full", cancelKeep: "Keep my pre-order",
    cancelRequested: "Cancellation received. The full refund is on its way; you will get an email when it is done.",
    cancelCompleted: "This pre-order was cancelled and refunded in full.",
    cancelFailed: "Your cancellation is recorded. The refund could not be completed automatically, so HCG is handling it by hand. You do not need to do anything.",
    longStopRefund: "The release was not available by the guaranteed date, so this pre-order is being refunded in full automatically.",
    claimLater: "You do not need an HCG account. You can add this pre-order to an HCG account later, from purchase recovery.",
    entitlement: { "lifeos.founding-player": "Founding Player status", "lifeos.founding-generation.2026": "Founding generation 2026", "pip.founding-player.2026": "Founding PIP cosmetic entitlement (current and future eligible PIP skins in compatible HCG applications)" } as Record<string, string>,
    reservedNote: "Reserved with this order and issued in your signed licence at delivery.",
  },
  nb: {
    seller: "Selger", product: "Produkt", requirements: "Systemkrav", compatibility: "Kompatibilitet", licence: "Lisens",
    licencePerpetual: (upd: string) => `Varig (livstids) lisens til personlig bruk. ${upd} Kontrolleres på enheten din uten internettforbindelse. Skytjenester, HCG Connect-funksjoner og andre produkter er ikke inkludert.`,
    updatesAll: "Omfatter alle oppdateringer av dette produktet.", updatesMajor: (m: number | null) => `Omfatter oppdateringer innen hovedversjon ${m ?? "—"}.`,
    total: "Totalpris", offerEnds: "Tilbudet slutter", oslo: "norsk tid", delivery: "Levering",
    deliveryImmediate: "Straks betalingen er bekreftet (vanligvis innen ett minutt).",
    deliveryDeferred: (days: number) => `Etter at angrefristen på ${days} dager er ute.`,
    documents: "Dokumenter for kjøpet", draft: "UTKAST – gjelder ikke (testmodus)", forInfo: "til informasjon",
    privacyNote: "Hvordan vi behandler personopplysningene dine, står i personvernerklæringen. Å lese den er ikke et samtykke, og vi ber ikke om samtykke til behandling her.",
    deliveryChoice: "Når skal lisensen leveres?", choose: "Velg ett alternativ",
    immediateLabel: "Lever straks", deferredLabel: "Behold angreretten",
    deferredUnavailable: "Levering etter angrefristen er ikke tilgjengelig for dette kjøpet ennå.",
    payButton: (p: string) => `Bestill med betalingsforpliktelse – ${p}`, starting: "Starter betaling …",
    payFine: "Du betaler på neste side (HCG Payments, kortbetaling via Stripe). HCG Store ser aldri kortopplysningene dine. Bestillingen er bindende når betalingen er gjennomført.",
    missing: "Kjøpsvilkårene for dette produktet er ikke tilgjengelige, så det kan ikke kjøpes ennå. Ingenting kan belastes.",
    confirmation: "Ordrebekreftelse", downloadConfirmation: "Last ned bekreftelsen (.txt)",
    confirmationNote: "Den samme bekreftelsen er sendt til e-postadressen din. Den viser nøyaktig hvilke dokumentversjoner du godtok.",
    withdrawTitle: "Gå fra kjøpet", withdrawButton: "Send melding om bruk av angrerett",
    withdrawImmediate: "Du ba om straks levering og bekreftet at angreretten går tapt når leveringen begynner. Du kan likevel sende en melding, så vurderer vi den. Rettighetene dine ved mangler gjelder alltid.",
    withdrawDeferred: (until: string) => `Du har beholdt angreretten. Du kan gå fra kjøpet uten å oppgi grunn til og med ${until}.`,
    withdrawSent: (at: string) => `Melding om angrerett mottatt ${at}. En bekreftelse er sendt på e-post. Pengene tilbakebetales til samme betalingsmåte.`,
    deferredStatus: (at: string) => `Betalingen er bekreftet. Som du valgte, leveres lisensen etter angrefristen, ${at}. Vi sender deg en e-post når den er klar.`,
    deliveryConfirming: "Betalingen er bekreftet. Vi bekrefter leveringsdetaljene med betalingsleverandøren vår før lisensen leveres. Du trenger ikke gjøre noe; vi sender deg en e-post når den er klar.",
    withdrawalForm: "Angreskjema",
    preorder: "Forhåndsbestilling", preorderTitle: (n: string) => `Forhåndsbestill ${n}`,
    preorderIntro: (n: string) => `Dette er en betalt forhåndsbestilling. ${n} er ikke tilgjengelig ennå: du betaler nå, og lisensen leveres når utgivelsen er tilgjengelig.`,
    expected: "Forventet levering", longStop: "Leveringsgaranti", longStopText: (d: string) => `Er den ikke utgitt innen utgangen av ${d}, får du automatisk hele beløpet tilbake.`,
    cancelRule: "Du kan avbestille og få hele beløpet tilbake når som helst før levering, på ordresiden din.",
    withdrawalRow: "Angrerett",
    withdrawalPre: (days: number) => `${days} dager fra bestillingen (avtaledatoen), ikke fra utgivelsen. Uten det valgfrie ønsket nedenfor leveres en utgivelse innenfor denne fristen dagen etter at den er ute.`,
    earlyTitle: "Valgfritt: levering ved utgivelsen innenfor angrefristen",
    earlyBoth: "Kryss av for begge, eller ingen.",
    otherChoice: "Du har allerede en ubetalt betaling for dette tilbudet med et annet leveringsvalg. Åpne den, eller prøv igjen når den er utløpt (høyst 30 minutter). Ingenting ble belastet.",
    heldForWithdrawal: (d: string) => `Utgitt. Du har beholdt angreretten, så lisensen leveres ${d}, dagen etter at angrefristen er ute. Frem til da kan du fortsatt avbestille og få hele beløpet tilbake.`,
    withdrawPreorder: (until: string) => `Angreretten på 14 dager løp fra bestillingen til og med ${until}. Du kan likevel sende en melding, så vurderer vi den etter vilkårene du godtok. Rettighetene dine ved mangler gjelder alltid.`,
    platforms: "Plattformer", includedAtDelivery: "Inkludert ved levering", recognition: "Registreres i lisensen din",
    deliveryAtRelease: (d: string | null) => `Når utgivelsen er tilgjengelig${d ? ` (forventet ${d})` : ""}. Lisensen leveres på ordresiden og på e-post.`,
    preorderButton: (p: string) => `Forhåndsbestill med betalingsforpliktelse – ${p}`,
    preorderPayFine: "Du betaler på neste side (HCG Payments, kortbetaling via Stripe). HCG Store ser aldri kortopplysningene dine. Forhåndsbestillingen er bindende når betalingen er gjennomført, og du kan avbestille med full refusjon frem til levering.",
    alreadyBought: "Du har allerede kjøpt dette i denne nettleseren med samme e-postadresse.", openOrder: "Åpne det kjøpet", buyAnother: "Kjøp en lisens til",
    inProgress: "En betaling for denne bestillingen behandles allerede. Vent til den er ferdig: du belastes ikke to ganger.",
    preorderConfirmed: "Forhåndsbestilling bekreftet",
    preorderPaid: (n: string, d: string | null) => `Forhåndsbestillingen er betalt og bekreftet. ${n} er ikke tilgjengelig ennå.${d ? ` Forventet levering: ${d}.` : ""} Lisensen leveres her og på e-post når utgivelsen er tilgjengelig.`,
    preorderReleased: "Utgivelsen er tilgjengelig. Lisensen din leveres nå; siden oppdateres av seg selv.",
    cancelTitle: "Avbestill forhåndsbestillingen", cancelText: "Du kan avbestille når som helst før levering og få hele beløpet tilbake til samme betalingsmåte.",
    cancelButton: "Avbestill", cancelConfirm: "Ja, avbestill og refunder alt", cancelKeep: "Behold forhåndsbestillingen",
    cancelRequested: "Avbestillingen er mottatt. Hele beløpet blir refundert; du får en e-post når det er gjort.",
    cancelCompleted: "Denne forhåndsbestillingen er avbestilt og refundert i sin helhet.",
    cancelFailed: "Avbestillingen er registrert. Refusjonen kunne ikke fullføres automatisk, så HCG behandler den manuelt. Du trenger ikke gjøre noe.",
    longStopRefund: "Utgivelsen var ikke tilgjengelig innen den garanterte datoen, så hele beløpet for forhåndsbestillingen refunderes automatisk.",
    claimLater: "Du trenger ingen HCG-konto. Du kan legge forhåndsbestillingen til en HCG-konto senere, via kjøpsgjenoppretting.",
    entitlement: { "lifeos.founding-player": "Founding Player-status", "lifeos.founding-generation.2026": "Grunnleggergenerasjon 2026", "pip.founding-player.2026": "Founding PIP-kosmetikk (nåværende og fremtidige kvalifiserte PIP-drakter i kompatible HCG-programmer)" } as Record<string, string>,
    reservedNote: "Reservert med denne bestillingen og utstedt i den signerte lisensen ved levering.",
  },
} as const;
const osloDate = (iso: string, lang: Lang, time = false) =>
  new Date(iso).toLocaleString(lang === "nb" ? "nb-NO" : "en-GB", { dateStyle: "long", ...(time ? { timeStyle: "short" } : {}), timeZone: "Europe/Oslo" });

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
  const lang = useLang();
  const [terms, setTerms] = useState(false);
  const [consent, setConsent] = useState(false);
  const [acknowledge, setAcknowledge] = useState(false);
  // Never preselected: the customer chooses immediate or deferred delivery.
  const [deliveryMode, setDeliveryMode] = useState<"" | "immediate" | "after-withdrawal-period">("");
  const [preAck, setPreAck] = useState(false);
  // Pre-orders (A1): optional, never preselected, both or neither.
  const [preEarly, setPreEarly] = useState(false);
  const [preEarlyAck, setPreEarlyAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The server found an earlier paid purchase (409 already_purchased) or a payment in progress for this browser and email. */
  const [existing, setExisting] = useState<{ kind: "bought" | "in-progress" | "other-choice"; orderId: string } | null>(null);

  useEffect(() => {
    guestApi.offers(productId, lang).then(
      (d) => {
        setDoc(d);
        const first = d.offers.find((o) => o.purchasable);
        setOfferId((cur) => (d.offers.some((o) => o.id === cur && o.purchasable) ? cur : first?.id ?? ""));
      },
      (e) => setLoadError(errorText(e)),
    );
  }, [productId, lang]);

  const purchasable = doc?.offers.filter((o) => o.purchasable) ?? [];
  const offer: GuestOffer | undefined = purchasable.find((o) => o.id === offerId);
  const productName = doc?.offers[0]?.productName ?? "this product";

  const pre = !!offer?.preorder;
  const t = CT[lang];

  async function submit(e: FormEvent | null, confirmAdditional = false) {
    e?.preventDefault();
    if (!offer || !doc) return;
    setBusy(true);
    setError(null);
    setExisting(null);
    try {
      const legal = doc.legal;
      const delivery: DeliveryChoice | undefined = legal
        ? pre ? { mode: "at-release", acknowledgement: true, ...(preEarly && preEarlyAck ? { consent: true as const, withdrawalAcknowledgement: true as const } : {}) }
        : deliveryMode === "immediate" ? { mode: "immediate", consent: true, acknowledgement: true } : { mode: "after-withdrawal-period" }
        : undefined;
      const o = await guestApi.createOrder(legal
        ? { offerId: offer.id, email, quote: { amount: offer.amount, currency: offer.currency }, terms: { version: legal.setId ?? doc.termsVersion, accepted: true }, language: lang, delivery, ...(confirmAdditional ? { confirmAdditional: true as const } : {}) }
        : { offerId: offer.id, email, quote: { amount: offer.amount, currency: offer.currency }, terms: { version: doc.termsVersion, accepted: true }, deliveryConsent: true });
      if (!safeCheckout(o.checkoutUrl, doc.testCheckoutOrigins)) throw new Error("The payment page could not be opened safely. Nothing was charged.");
      window.location.assign(o.checkoutUrl);
    } catch (err) {
      if (err instanceof GuestApiError && err.code === "price_changed" && err.body.offer) {
        // Show the server's price and ask again; the client price is never used.
        const fresh = err.body.offer as GuestOffer;
        setDoc((d) => (d ? { ...d, offers: d.offers.map((x) => (x.id === fresh.id ? fresh : x)) } : d));
        setTerms(false);
      }
      if (err instanceof GuestApiError && err.code === "terms_changed") {
        setTerms(false);
        guestApi.offers(productId, lang).then(setDoc, () => undefined);
      }
      if (err instanceof GuestApiError && (err.code === "already_purchased" || err.code === "payment_in_progress" || err.code === "open_checkout_other_choice") && typeof err.body.orderId === "string") {
        setExisting({ kind: err.code === "already_purchased" ? "bought" : err.code === "open_checkout_other_choice" ? "other-choice" : "in-progress", orderId: err.body.orderId });
        setBusy(false);
        return;
      }
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <>
      <PageMeta title={pre ? t.preorderTitle(productName) : `Buy ${productName}`} noindex />
      <div className="page-width page-pad purchase">
        <header className="page-head">
          <p className="eyebrow eyebrow--accent">{pre ? t.preorder : "Checkout"}</p>
          <h1>{pre ? t.preorderTitle(productName) : `Buy ${productName}`}</h1>
        </header>
        {offer?.preorder && <PreorderSummary offer={offer} lang={lang} />}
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
              <p>Optional. Purchases made while signed in appear in your HCG Library. You can also add guest purchases{pre ? " and pre-orders" : ""} to an HCG account later, if you choose.</p>
              <a className="button" href={signInUrl(`/buy/${encodeURIComponent(productId)}`)}>Sign in with HCG Connect</a>
            </section>
          </div>
        )}
        {doc && offer && mode === "guest" && (
          <form className="panel purchase__form" onSubmit={(e) => void submit(e)} noValidate={false}>
            {existing && (
              <div className="purchase__existing" role="alert">
                <p>{existing.kind === "bought" ? t.alreadyBought : existing.kind === "other-choice" ? t.otherChoice : t.inProgress}</p>
                <p>
                  <Link className="button" to={`/purchase/complete?order=${encodeURIComponent(existing.orderId)}`}>{t.openOrder}</Link>{" "}
                  {existing.kind === "bought" && <button type="button" className="button button--ghost" disabled={busy} onClick={() => void submit(null, true)}>{t.buyAnother}</button>}
                </p>
              </div>
            )}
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
            {doc.legal ? (
              <LegalCheckout
                doc={doc} offer={offer} lang={lang} busy={busy} error={error} email={email}
                terms={terms} setTerms={setTerms} consent={consent} setConsent={setConsent} acknowledge={acknowledge} setAcknowledge={setAcknowledge}
                deliveryMode={deliveryMode} setDeliveryMode={setDeliveryMode} onBack={() => setMode("choose")}
                preAck={preAck} setPreAck={setPreAck} preEarly={preEarly} setPreEarly={setPreEarly} preEarlyAck={preEarlyAck} setPreEarlyAck={setPreEarlyAck}
              />
            ) : (
              <>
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
              </>
            )}
          </form>
        )}
      </div>
    </>
  );
}

interface LegalCheckoutProps {
  doc: GuestOffersDoc; offer: GuestOffer; lang: Lang; busy: boolean; error: string | null; email: string;
  terms: boolean; setTerms: (v: boolean) => void; consent: boolean; setConsent: (v: boolean) => void; acknowledge: boolean; setAcknowledge: (v: boolean) => void;
  deliveryMode: "" | "immediate" | "after-withdrawal-period"; setDeliveryMode: (v: "immediate" | "after-withdrawal-period") => void; onBack: () => void;
  preAck: boolean; setPreAck: (v: boolean) => void;
  preEarly: boolean; setPreEarly: (v: boolean) => void; preEarlyAck: boolean; setPreEarlyAck: (v: boolean) => void;
}

/**
 * The checkout disclosures and choices (STORE-LEGAL-001; legal/research/REQUIREMENTS-REGISTER.md): seller, product,
 * system requirements, licence, total price and VAT, delivery, the exact document versions, the delivery choice and
 * the payment-obligation button. Nothing is preselected. The statements are the server's versioned texts.
 */
function LegalCheckout(p: LegalCheckoutProps) {
  const { doc, offer, lang } = p;
  const legal = doc.legal!;
  const t = CT[lang];
  const accepted = legal.documents.filter((d) => d.role === "accepted");
  const informed = legal.documents.filter((d) => d.role === "informed");
  const deferredOk = legal.deferredDeliveryAvailable;
  const ready = !!legal.setId && legal.missing.length === 0;
  const pre = offer.preorder ?? null;
  const preConsent = legal.consents["preorder-acknowledgement"];
  const earlyOffered = !!pre && deferredOk && !!legal.consents["preorder-early-delivery"];
  const deliveryOk = pre ? p.preAck && !!preConsent && pre.available && p.preEarly === p.preEarlyAck : p.deliveryMode === "immediate" ? p.consent && p.acknowledge : p.deliveryMode === "after-withdrawal-period" && deferredOk;
  const docLink = (d: { href: string; title: string; version: string; status: string }) => (
    <a href={d.href} target="_blank" rel="noreferrer">{d.title}</a>
  );
  const licence = offer.licence;
  return (
    <>
      {legal.seller && (
        <section className="purchase__seller" aria-label={t.seller}>
          <h2>{t.seller}</h2>
          <p>{legal.seller.lines.map((l, i) => <span key={i}>{l}<br /></span>)}</p>
        </section>
      )}
      <dl className="purchase__summary" aria-label="Order summary">
        <div><dt>{t.product}</dt><dd>{offer.productName}{offer.editionName ? ` — ${offer.editionName}` : ""} ({offer.title}){offer.summary ? <><br /><small>{offer.summary}</small></> : null}</dd></div>
        {offer.systemRequirements && offer.systemRequirements.length > 0 && <div><dt>{t.requirements}</dt><dd><ul>{offer.systemRequirements.map((r) => <li key={r}>{r}</li>)}</ul></dd></div>}
        {offer.compatibility && offer.compatibility.length > 0 && <div><dt>{t.compatibility}</dt><dd><ul>{offer.compatibility.map((r) => <li key={r}>{r}</li>)}</ul></dd></div>}
        <div><dt>{t.licence}</dt><dd>{licence?.type === "perpetual" ? t.licencePerpetual(licence.updates === "all" ? t.updatesAll : t.updatesMajor(licence.major)) : "—"}</dd></div>
        <div><dt>{t.total}</dt><dd><strong>{money(offer.amount, offer.currency)}</strong><br /><small>{legal.seller && !legal.seller.vatRegistered ? legal.seller.vat : offer.taxAmount !== null ? `${offer.taxLabel ?? "VAT"} ${money(offer.taxAmount, offer.currency)}` : ""}</small></dd></div>
        <div><dt>{t.delivery}</dt><dd>{pre ? t.deliveryAtRelease(pre.expectedDelivery ? osloDate(pre.expectedDelivery, lang) : null) : p.deliveryMode === "after-withdrawal-period" ? t.deliveryDeferred(legal.withdrawalPeriodDays) : t.deliveryImmediate}</dd></div>
        {pre && <div><dt>{t.withdrawalRow}</dt><dd>{t.withdrawalPre(legal.withdrawalPeriodDays)}</dd></div>}
        {pre?.longStop && <div><dt>{t.longStop}</dt><dd>{t.longStopText(osloDate(new Date(Date.parse(pre.longStop) - 1).toISOString(), lang))} {t.cancelRule}</dd></div>}
        {offer.licenceEntitlements && offer.licenceEntitlements.length > 0 && (
          <div><dt>{t.recognition}</dt><dd><ul>{offer.licenceEntitlements.map((k) => <li key={k}>{t.entitlement[k] ?? k}</li>)}</ul><small>{t.reservedNote}</small></dd></div>
        )}
        {offer.availableUntil && <div><dt>{t.offerEnds}</dt><dd>{osloDate(offer.availableUntil, lang, true)} ({t.oslo})</dd></div>}
      </dl>
      {!ready && <p role="alert" className="purchase__error">{t.missing}</p>}
      <section aria-label={t.documents} className="purchase__documents">
        <h2>{t.documents}</h2>
        <ul>
          {accepted.map((d) => <li key={d.id}>{docLink(d)} <small>v{d.version}{d.status === "draft" ? ` · ${t.draft}` : ""}</small></li>)}
          {informed.map((d) => <li key={d.id}>{docLink(d)} <small>v{d.version} · {t.forInfo}{d.status === "draft" ? ` · ${t.draft}` : ""}</small></li>)}
        </ul>
        <p className="purchase__fine">{t.privacyNote}</p>
      </section>
      <label className="purchase__check">
        <input type="checkbox" checked={p.terms} onChange={(e) => p.setTerms(e.target.checked)} required /> {legal.consents["terms-acceptance"].text}
      </label>
      {pre ? (
        <fieldset className="field purchase__delivery">
          <legend>{t.preorder}</legend>
          <label className="purchase__check">
            <input type="checkbox" checked={p.preAck} onChange={(e) => p.setPreAck(e.target.checked)} required data-testid="preorder-ack" /> {preConsent?.text}
          </label>
          {earlyOffered && (
            <fieldset className="purchase__subchecks" data-testid="preorder-early">
              <legend>{t.earlyTitle}</legend>
              <label className="purchase__check">
                <input type="checkbox" checked={p.preEarly} onChange={(e) => p.setPreEarly(e.target.checked)} data-testid="preorder-early-consent" /> {legal.consents["preorder-early-delivery"].text}
              </label>
              <label className="purchase__check">
                <input type="checkbox" checked={p.preEarlyAck} onChange={(e) => p.setPreEarlyAck(e.target.checked)} data-testid="preorder-early-ack" /> {legal.consents["withdrawal-acknowledgement"].text}
              </label>
              {p.preEarly !== p.preEarlyAck && <p className="purchase__fine" role="status">{t.earlyBoth}</p>}
            </fieldset>
          )}
        </fieldset>
      ) : (
      <fieldset className="field purchase__delivery">
        <legend>{t.deliveryChoice}</legend>
        <label className="purchase__check">
          <input type="radio" name="delivery" value="immediate" checked={p.deliveryMode === "immediate"} onChange={() => p.setDeliveryMode("immediate")} /> <strong>{t.immediateLabel}</strong>
        </label>
        {p.deliveryMode === "immediate" && (
          <div className="purchase__subchecks">
            <label className="purchase__check">
              <input type="checkbox" checked={p.consent} onChange={(e) => p.setConsent(e.target.checked)} /> {legal.consents["immediate-delivery"].text}
            </label>
            <label className="purchase__check">
              <input type="checkbox" checked={p.acknowledge} onChange={(e) => p.setAcknowledge(e.target.checked)} /> {legal.consents["withdrawal-acknowledgement"].text}
            </label>
          </div>
        )}
        <label className="purchase__check">
          <input type="radio" name="delivery" value="after-withdrawal-period" disabled={!deferredOk} checked={p.deliveryMode === "after-withdrawal-period"} onChange={() => p.setDeliveryMode("after-withdrawal-period")} /> <strong>{t.deferredLabel}</strong> — {legal.consents["deferred-delivery"].text}
        </label>
        {!deferredOk && <p className="purchase__fine">{t.deferredUnavailable}</p>}
      </fieldset>
      )}
      {p.error && <p role="alert" className="purchase__error">{p.error}</p>}
      <p className="purchase__actions">
        <button type="submit" className="button button--primary" disabled={p.busy || !ready || !p.terms || !deliveryOk || !p.email}>
          {p.busy ? t.starting : pre ? t.preorderButton(money(offer.amount, offer.currency)) : t.payButton(money(offer.amount, offer.currency))}
        </button>
        <button type="button" className="button" onClick={p.onBack}>{lang === "nb" ? "Tilbake" : "Back"}</button>
      </p>
      <p className="purchase__fine">{pre ? t.preorderPayFine : t.payFine}</p>
    </>
  );
}

/** Step 2 of the pre-order journey: what is being bought and when it is delivered, before any details are entered. */
function PreorderSummary({ offer, lang }: { offer: GuestOffer; lang: Lang }) {
  const t = CT[lang];
  const pre = offer.preorder!;
  return (
    <section className="panel purchase__preorder" aria-label={t.preorder} data-testid="preorder-summary">
      <p><strong>{t.preorderIntro(offer.productName)}</strong></p>
      <dl className="purchase__summary">
        {pre.expectedDelivery && <div><dt>{t.expected}</dt><dd>{osloDate(pre.expectedDelivery, lang)}</dd></div>}
        {pre.longStop && <div><dt>{t.longStop}</dt><dd>{t.longStopText(osloDate(new Date(Date.parse(pre.longStop) - 1).toISOString(), lang))}</dd></div>}
        <div><dt>{t.delivery}</dt><dd>{t.cancelRule}</dd></div>
        {pre.platforms.length > 0 && <div><dt>{t.platforms}</dt><dd><ul>{pre.platforms.map((x) => <li key={x}>{x}</li>)}</ul></dd></div>}
        {pre.includedAtDelivery.length > 0 && <div><dt>{t.includedAtDelivery}</dt><dd><ul>{pre.includedAtDelivery.map((x) => <li key={x}>{x}</li>)}</ul></dd></div>}
      </dl>
    </section>
  );
}

/** Pre-order status and cancellation on the order page (owner only; the server decides and refunds). */
function PreorderStatus({ order, onChange }: { order: OrderView; onChange: (o: OrderView) => void }) {
  const lang: Lang = order.documents?.[0]?.language === "nb" ? "nb" : "en";
  const t = CT[lang];
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pre = order.preorder;
  if (!pre) return null;
  async function cancel() {
    setBusy(true);
    setErr(null);
    try {
      await guestApi.cancelPreorder(order.orderId);
      onChange(await guestApi.order(order.orderId));
      setAsk(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  }
  const expected = pre.expectedDelivery ? osloDate(pre.expectedDelivery, lang) : null;
  return (
    <section aria-label={t.preorder} className="purchase__preorder-status" data-testid="preorder-status">
      {order.status === "payment_confirmed" && !pre.cancellation && <p>{pre.released ? (order.delivery?.deliverAfter && Date.parse(order.delivery.deliverAfter) > Date.now() ? t.heldForWithdrawal(osloDate(order.delivery.deliverAfter, lang)) : t.preorderReleased) : t.preorderPaid(order.product.name, expected)}</p>}
      {pre.longStop && order.status === "payment_confirmed" && !pre.cancellation && <p className="purchase__fine">{t.longStopText(osloDate(new Date(Date.parse(pre.longStop) - 1).toISOString(), lang))}</p>}
      {pre.cancellation === "requested" && <p role="status">{pre.cancellationReason === "long_stop" ? t.longStopRefund : t.cancelRequested}</p>}
      {pre.cancellation === "completed" && <p role="status">{t.cancelCompleted}</p>}
      {pre.cancellation === "failed" && <p role="status">{t.cancelFailed}</p>}
      {order.licenceEntitlements && order.licenceEntitlements.length > 0 && order.status !== "refunded" && !pre.cancellation && (
        <>
          <h2>{t.recognition}</h2>
          <ul>{order.licenceEntitlements.map((k) => <li key={k}>{t.entitlement[k] ?? k}</li>)}</ul>
          {order.status !== "fulfilled" && <p className="purchase__fine">{t.reservedNote}</p>}
        </>
      )}
      {pre.cancellable && (
        <>
          <h2>{t.cancelTitle}</h2>
          <p>{t.cancelText}</p>
          {!ask ? (
            <p><button type="button" className="button" onClick={() => setAsk(true)}>{t.cancelButton}</button></p>
          ) : (
            <p>
              <button type="button" className="button button--primary" disabled={busy} onClick={() => void cancel()} data-testid="preorder-cancel-confirm">{t.cancelConfirm}</button>{" "}
              <button type="button" className="button" onClick={() => setAsk(false)}>{t.cancelKeep}</button>
            </p>
          )}
          {err && <p role="alert" className="purchase__error">{err}</p>}
        </>
      )}
    </section>
  );
}

/** Confirmation, delivery state and withdrawal on the order page (owner only; the server decides everything). */
function OrderLegal({ order, onChange }: { order: OrderView; onChange: (o: OrderView) => void }) {
  const lang: Lang = order.documents?.[0]?.language === "nb" ? "nb" : "en";
  const t = CT[lang];
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!order.delivery || !order.documents?.length) return null;
  const d = order.delivery;
  async function withdraw() {
    setBusy(true);
    setErr(null);
    try {
      await guestApi.withdraw(order.orderId);
      onChange(await guestApi.order(order.orderId));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {order.status === "payment_confirmed" && d.deliveryConfirming && !d.withdrawalRequested && <p role="status">{t.deliveryConfirming}</p>}
      {d.mode === "after-withdrawal-period" && order.status === "payment_confirmed" && d.deliverAfter && !d.deliveryConfirming && !d.withdrawalRequested && <p>{t.deferredStatus(osloDate(d.deliverAfter, lang))}</p>}
      {order.confirmationAvailable && (
        <section aria-label={t.confirmation}>
          <h2>{t.confirmation}</h2>
          {order.seller && <p className="purchase__fine">{order.seller.lines.join(" · ")}</p>}
          <p><a className="button" href={guestApi.confirmationUrl(order.orderId)}>{t.downloadConfirmation}</a></p>
          <p className="purchase__fine">{t.confirmationNote}</p>
          <ul className="purchase__fine">
            {order.documents.map((x) => <li key={x.id}><a href={x.href} target="_blank" rel="noreferrer">{x.id}</a> v{x.version} · SHA-256 <code>{x.sha256.slice(0, 12)}…</code></li>)}
          </ul>
        </section>
      )}
      {order.confirmationAvailable && order.status !== "refunded" && (d.mode !== "at-release" || order.status === "fulfilled") && (
        <section aria-label={t.withdrawTitle}>
          <h2>{t.withdrawTitle}</h2>
          {d.withdrawalRequested ? (
            <p role="status">{t.withdrawSent(osloDate(d.withdrawalRequested, lang, true))}</p>
          ) : (
            <>
              <p>{d.mode === "at-release" ? (order.preorder?.earlyDeliveryConsent ? t.withdrawImmediate : t.withdrawPreorder(d.withdrawalUntil ? osloDate(d.withdrawalUntil, lang) : "—")) : d.mode === "immediate" ? t.withdrawImmediate : t.withdrawDeferred(d.withdrawalUntil ? osloDate(d.withdrawalUntil, lang) : "—")}</p>
              <p><button type="button" className="button" disabled={busy} onClick={() => void withdraw()}>{t.withdrawButton}</button> <a href={`/legal/withdrawal-form/${lang}`}>{t.withdrawalForm}</a></p>
              {err && <p role="alert" className="purchase__error">{err}</p>}
            </>
          )}
        </section>
      )}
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
        const waitingForPeriod = o.status === "payment_confirmed" && (o.delivery?.mode === "after-withdrawal-period" || (o.delivery?.mode === "at-release" && !o.preorder?.released && !o.preorder?.cancellation));
        if (!TERMINAL.has(o.status) && !waitingForPeriod && ++polls.current < 60) timer = window.setTimeout(tick, 3000);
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
          <h1>{state === "ok" && order ? (order.preorder && order.status === "payment_confirmed" && !order.preorder.cancellation ? "Pre-order confirmed" : order.preorder && order.status === "refunded" ? "Pre-order refunded" : HEADINGS[order.status]) : state === "not-found" ? "Purchase not available here" : "Checking your purchase"}</h1>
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
                <div><dt>Status</dt><dd data-testid="purchase-status" data-status={purchaseStatus(order)}>{purchaseStatusLabel(purchaseStatus(order), order.documents?.[0]?.language === "nb" ? "nb" : "en")}</dd></div>
                <div><dt>Order reference</dt><dd><code>{order.reference}</code></dd></div>
                <div><dt>Product</dt><dd>{order.product.name}{order.edition ? ` — ${order.edition.name}` : ""}</dd></div>
                <div><dt>Amount</dt><dd>{money(order.amount, order.currency)}{order.seller ? "" : ` (including ${money(order.taxAmount, order.currency)} tax)`}</dd></div>
              </dl>
              {(order.status === "awaiting_payment" || order.status === "created" || order.status === "payment_processing") && (
                <p>HCG Store has not received confirmation from HCG Payments yet. Your purchase is delivered only after that confirmation. You can close this page; nothing is lost.</p>
              )}
              {(order.status === "payment_confirmed" || order.status === "fulfillment_pending") && order.delivery?.mode !== "after-withdrawal-period" && order.delivery?.mode !== "at-release" && <p>Your payment is confirmed. Your licence and downloads are being prepared; this page updates by itself. You will not be charged again.</p>}
              {order.status === "payment_failed" && <p>HCG Payments reported that the payment did not go through. Nothing was delivered. You can start a new checkout.</p>}
              {(order.status === "expired" || order.status === "cancelled") && <p>The checkout ended before a payment was confirmed. Nothing was charged.</p>}
              {order.status === "refunded" && !order.preorder && <p>This payment was refunded, so the purchase no longer includes downloads.</p>}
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
              <PreorderStatus order={order} onChange={setOrder} />
              <OrderLegal order={order} onChange={setOrder} />
              <section aria-label="Recovery">
                <h2>Keep access to your purchase</h2>
                <p>
                  This page works only in this browser. In another browser or later, use <Link to="/purchases/recover">purchase recovery</Link>: you verify the email address you bought with, and you can download again or show your licence.
                  {!order.recoveryAvailable && " (Email recovery is not switched on yet on this Store.)"}
                </p>
                {/* St-7: no account-linking promise unless the server says linking is switched on. */}
                {order.claimAvailable === true && !order.claimed && order.preorder && <p>{CT[order.documents?.[0]?.language === "nb" ? "nb" : "en"].claimLater}</p>}
                {order.claimAvailable === true && !order.claimed && !order.preorder && (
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
              {/* St-7: the linking section appears only when the server says account linking is switched on, or the
                  purchases are already in an account (so the customer can still find their Library). */}
              {(claim?.available === true || claim?.claimed) && (
              <section aria-label="HCG account" className="purchase__claim">
                <h2>{claim?.available === true ? "Add to an HCG account (optional)" : "HCG account"}</h2>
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
              )}
              <p><button type="button" className="button" onClick={() => void guestApi.recoveryEnd().then(() => { setList(null); setStep("email"); })}>Finish</button></p>
            </>
          )}
          {error && <p role="alert" className="purchase__error">{error}</p>}
        </div>
      </div>
    </>
  );
}
