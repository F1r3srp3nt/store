/**
 * Everything HCG Store keeps in a visitor's browser. Tests check this list against the code that sets each item
 * (server/src/sessions.ts, server/src/guest-commerce.ts, src/theme/theme.ts, src/admin/uploader.ts), so it cannot drift silently.
 */
import type { Lang } from "./i18n";

export interface StorageItem { name: string; type: "cookie" | "localStorage"; when: Record<Lang, string>; purpose: Record<Lang, string>; kept: Record<Lang, string> }

export const SESSION_COOKIE = "__Host-hcg_store_session";
/** Guest purchases (docs/GUEST-COMMERCE.md): set only when buying without an account is switched on. */
export const GUEST_COOKIES = ["__Host-hcg_purchase", "__Host-hcg_recovery"] as const;
export const BROWSER_STORAGE_KEYS = ["hcg-store.theme", "hcg-store.effects", "hcg-store.uploads"] as const;

export const STORAGE_ITEMS: StorageItem[] = [
  {
    name: SESSION_COOKIE,
    type: "cookie",
    when: { en: "Only after you sign in with HCG Connect", nb: "Først når du logger inn med HCG Connect" },
    purpose: {
      en: "Keeps you signed in. A random value with no personal data in it; HttpOnly, Secure, SameSite=Lax. Strictly necessary.",
      nb: "Holder deg innlogget. En tilfeldig verdi uten personopplysninger; HttpOnly, Secure, SameSite=Lax. Strengt nødvendig.",
    },
    kept: { en: "Up to 30 days, or 7 days without activity; removed when you sign out", nb: "Inntil 30 dager, eller 7 dager uten aktivitet; fjernes når du logger ut" },
  },
  {
    name: "__Host-hcg_purchase",
    type: "cookie",
    when: { en: "Only when you buy without an HCG account (not available yet)", nb: "Bare når du kjøper uten HCG-konto (ikke tilgjengelig ennå)" },
    purpose: {
      en: "Lets this browser show the purchase you just made: your licence, downloads and confirmation. A random value; HttpOnly, Secure, SameSite=Lax. Strictly necessary.",
      nb: "Lar denne nettleseren vise kjøpet du nettopp gjorde: lisens, nedlastinger og bekreftelse. En tilfeldig verdi; HttpOnly, Secure, SameSite=Lax. Strengt nødvendig.",
    },
    kept: { en: "14 days", nb: "14 dager" },
  },
  {
    name: "__Host-hcg_recovery",
    type: "cookie",
    when: { en: "Only after you verify your email address to recover a purchase (not available yet)", nb: "Bare etter at du har bekreftet e-postadressen din for å finne igjen et kjøp (ikke tilgjengelig ennå)" },
    purpose: {
      en: "Shows your purchases after you proved you own the email address. A random value; HttpOnly, Secure, SameSite=Lax. Strictly necessary.",
      nb: "Viser kjøpene dine etter at du har bekreftet at du eier e-postadressen. En tilfeldig verdi; HttpOnly, Secure, SameSite=Lax. Strengt nødvendig.",
    },
    kept: { en: "30 minutes, or until you end recovery", nb: "30 minutter, eller til du avslutter" },
  },
  {
    name: "hcg-store.theme",
    type: "localStorage",
    when: { en: "When you choose a theme", nb: "Når du velger et tema" },
    purpose: { en: "Remembers your theme. Never sent to HCG Store.", nb: "Husker temaet ditt. Sendes aldri til HCG Store." },
    kept: { en: "In your browser until you clear it", nb: "I nettleseren til du sletter det" },
  },
  {
    name: "hcg-store.effects",
    type: "localStorage",
    when: { en: "When you turn visual effects on or off", nb: "Når du slår visuelle effekter av eller på" },
    purpose: { en: "Remembers your choice of visual effects. Never sent to HCG Store.", nb: "Husker valget ditt for visuelle effekter. Sendes aldri til HCG Store." },
    kept: { en: "In your browser until you clear it", nb: "I nettleseren til du sletter det" },
  },
  {
    name: "hcg-store.uploads",
    type: "localStorage",
    when: { en: "Only for publishers uploading releases", nb: "Bare for utgivere som laster opp versjoner" },
    purpose: { en: "Lets an interrupted upload resume: file name, size, checksum and IDs of your own uploads.", nb: "Lar en avbrutt opplasting fortsette: filnavn, størrelse, sjekksum og ID-er for dine egne opplastinger." },
    kept: { en: "In your browser until the upload finishes or you clear it", nb: "I nettleseren til opplastingen er ferdig eller du sletter det" },
  },
];
