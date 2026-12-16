/**
 * Subjects and the message types of HCG Store's transactional mail, in Norwegian (bokmål) and English (docs/EMAIL.md).
 *
 * The seven commerce messages the founder asked for, and the template that carries each:
 *
 * | Message | Template | When |
 * |---|---|---|
 * | Order confirmation | `receipt` | Once, when HCG Payments confirms the payment (the contract is concluded then). Seller, product, price, VAT, terms, withdrawal information. Never a licence |
 * | Payment confirmation | `payment-confirmation` | Only when a payment is confirmed *after* the order confirmation went out (a delayed or verified payment). With card payments it is part of the order confirmation |
 * | Pending delivery | `delivery-pending` | When delivery is held beyond the time the customer was told (HCG Payments has not authorised it, or a record needs review) |
 * | Licence delivery | `licence-delivered` | Once, when the licence is delivered. Kept separate from the order confirmation. It says where to fetch the licence, never the licence itself |
 * | Refund confirmation | `refund-confirmed` (`licence-revoked` when a delivered licence is withdrawn; `founding-late-refund`, `preorder-cancelled`) | When HCG Payments reports the refund |
 * | Withdrawal confirmation | `withdrawal-received` | When the customer's withdrawal request is recorded |
 * | Delivery failure | `delivery-failed` | Once per order, when fulfilment fails after payment. Payment is safe; the Store retries |
 *
 * Bodies are plain text. None contains a licence token, a download link or a lasting credential.
 */
export type MailLanguage = "nb" | "en";

const SUBJECTS: Record<string, { nb: string; en: string }> = {
  "recovery-code": { nb: "Koden din for å finne kjøp", en: "Your code to find your purchases" },
  receipt: { nb: "Ordrebekreftelse", en: "Order confirmation" },
  "payment-confirmation": { nb: "Betalingen er bekreftet", en: "Payment confirmed" },
  "delivery-pending": { nb: "Leveringen tar litt lengre tid", en: "Your delivery is taking a little longer" },
  "licence-delivered": { nb: "Lisensen din er levert", en: "Your licence has been delivered" },
  "delivery-failed": { nb: "Vi kunne ikke levere lisensen ennå", en: "We could not deliver your licence yet" },
  "licence-revoked": { nb: "Lisensen er trukket tilbake", en: "Your licence has been withdrawn" },
  "withdrawal-received": { nb: "Angremeldingen er mottatt", en: "Your withdrawal has been received" },
  "refund-confirmed": { nb: "Refusjonen er bekreftet", en: "Refund confirmed" },
  "founding-late-refund": { nb: "Betalingen din er refundert", en: "Your payment has been refunded" },
  "preorder-cancelled": { nb: "Forhåndsbestillingen er avbestilt", en: "Your pre-order has been cancelled" },
  "interest-confirm": { nb: "Bekreft varselet ditt", en: "Confirm your notification" },
};

/** "HCG Store – Order confirmation (HCG-1234)". */
export function subjectOf(template: string, lang: MailLanguage, reference?: string): string {
  const s = SUBJECTS[template];
  if (!s) throw new Error(`No subject for mail template ${template}.`);
  return `HCG Store – ${s[lang]}${reference ? ` (${reference})` : ""}`;
}

export const MAIL_TEMPLATES = Object.keys(SUBJECTS);

const recover = (nb: boolean) =>
  nb ? "Du finner kjøpet på ordresiden eller med «Finn kjøpene dine» og e-postadressen du kjøpte med." : "You can find your purchase on the order page or with “Recover purchases” and the email address you bought with.";
const support = (nb: boolean) => (nb ? "Har du spørsmål, svar ikke på denne e-posten, men kontakt kundeservice." : "If you have questions, do not reply to this email; contact customer support.");

/** Payment confirmed after the order confirmation was sent. */
export function paymentConfirmationText(lang: MailLanguage, reference: string, amount: string, confirmedAt: string): string {
  const nb = lang === "nb";
  return [
    nb ? `Betalingen for ordre ${reference} er bekreftet.` : `The payment for order ${reference} is confirmed.`,
    `${nb ? "Beløp" : "Amount"}: ${amount}`,
    `${nb ? "Bekreftet" : "Confirmed"}: ${confirmedAt}`,
    "",
    nb ? "Ordrebekreftelsen du har fått gjelder fortsatt. Vi sender en egen e-post når lisensen er levert." : "The order confirmation you received still applies. We send a separate email when the licence is delivered.",
    recover(nb), support(nb),
  ].join("\n");
}

/** Delivery is held beyond the time the customer was told. Never says why in detail (no internal codes). */
export function deliveryPendingText(lang: MailLanguage, reference: string): string {
  const nb = lang === "nb";
  return [
    nb ? `Lisensen for ordre ${reference} er ikke levert ennå.` : `The licence for order ${reference} has not been delivered yet.`,
    nb ? "Betalingen din er trygg. Vi venter på en bekreftelse fra betalingssystemet før vi kan levere, og leverer så snart den er på plass. Du trenger ikke gjøre noe." : "Your payment is safe. We are waiting for a confirmation from our payment system before we can deliver, and we deliver as soon as it arrives. You do not need to do anything.",
    nb ? "Du kan fortsatt angre i angrefristen, og du får da hele beløpet tilbake." : "You can still withdraw within the withdrawal period, for a full refund.",
    "", recover(nb), support(nb),
  ].join("\n");
}

/** Fulfilment failed after payment; the Store retries. */
export function deliveryFailedText(lang: MailLanguage, reference: string): string {
  const nb = lang === "nb";
  return [
    nb ? `Vi kunne ikke levere lisensen for ordre ${reference} ennå, på grunn av en teknisk feil hos oss.` : `We could not deliver the licence for order ${reference} yet, because of a technical problem on our side.`,
    nb ? "Betalingen din er trygg, og vi prøver igjen automatisk. Du får en egen e-post når lisensen er levert." : "Your payment is safe and we retry automatically. You will get a separate email when the licence is delivered.",
    nb ? "Er den fortsatt ikke levert etter et døgn, kontakt kundeservice. Du kan også be om full refusjon." : "If it is still not delivered after a day, contact customer support. You can also ask for a full refund.",
    "", recover(nb), support(nb),
  ].join("\n");
}
