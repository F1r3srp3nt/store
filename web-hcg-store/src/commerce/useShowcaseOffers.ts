import { useEffect, useState } from "react";
import { useAccount } from "../account/account-context";
import { storeApi } from "../account/api";
import type { Product } from "../domain/schema";
import { snapshotCommerce, snapshotOffers, type CommerceState, type ShowcaseOffer } from "../domain/showcase-offers";

/**
 * A showcase product's offers and HCG Store's commercial decision for it (`commerce`), shared by the product page and
 * the homepage flagship so both always show the same state.
 *
 * The live source is HCG Store's server (`GET /api/public/v1/offers/<product>`), whose `commerce` decision follows HCG
 * Payments. Without a server, or when the server cannot be reached or gives no decision, the bundled registry is used,
 * and that is never purchasable ("coming-soon", reason `no_server`): the page fails closed.
 *
 * The decision is read again whenever the tab becomes visible, so a page left open moves from "Pre-order (Soon)" to
 * "Pre-order Now" (or back) when HCG Store's state changes, with no redeploy. It is still only a presentation: the
 * checkout re-checks everything on the server.
 */
export type ShowcaseOffers =
  | { status: "loading" }
  | { status: "ready"; offers: ShowcaseOffer[]; source: "live" | "registry"; checkoutAvailable: boolean; commerce: CommerceState };

export function useShowcaseOffers(product: Product): ShowcaseOffers {
  const { state: account } = useAccount();
  const [offers, setOffers] = useState<ShowcaseOffers>({ status: "loading" });
  const [round, setRound] = useState(0);
  const foundingId = product.showcase?.founding?.offerId ?? null;

  useEffect(() => {
    if (account.status === "loading" || account.status === "no-server") return;
    const again = () => document.visibilityState === "visible" && setRound((n) => n + 1);
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [account.status]);

  useEffect(() => {
    const fallback = () =>
      setOffers({
        status: "ready", offers: snapshotOffers(product.id, Date.now(), foundingId), source: "registry", checkoutAvailable: false,
        commerce: snapshotCommerce(product.id, Date.now(), foundingId),
      });
    if (account.status === "loading") return;
    if (account.status === "no-server") return fallback();
    let on = true;
    storeApi
      .publicOffers(product.slug)
      .then((d) => {
        if (!on) return;
        // A server that serves prices but no button decision is treated like no server: nothing can be bought.
        if (!d.commerce) return fallback();
        setOffers({ status: "ready", offers: d.offers, source: "live", checkoutAvailable: d.checkoutAvailable, commerce: d.commerce });
      })
      .catch(() => on && fallback());
    return () => {
      on = false;
    };
  }, [account.status, product.id, product.slug, foundingId, round]);
  return offers;
}
