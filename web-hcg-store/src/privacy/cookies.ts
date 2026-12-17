/**
 * Everything HCG Store keeps in a visitor's browser. Tests check this list against the code that sets each item
 * (server/src/sessions.ts, src/theme/theme.ts, src/admin/uploader.ts), so it cannot drift silently. Only what this build's code
 * sets is listed; cookies of features that do not exist here are not.
 */
import type { Lang } from "./i18n";

export interface StorageItem { name: string; type: "cookie" | "localStorage"; when: Record<Lang, string>; purpose: Record<Lang, string>; kept: Record<Lang, string> }

export const SESSION_COOKIE = "__Host-hcg_store_session";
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
