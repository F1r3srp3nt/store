import { useCallback, useEffect, useState } from "react";
import { adminApi, type AdminProduct } from "./admin-api";
import { PUBLISHING_TIMEOUT_MS, withTimeout } from "./bounded";

export type ProductsState =
  | { status: "loading" }
  | { status: "ready"; products: AdminProduct[] }
  | { status: "error"; message: string };

/**
 * The products this account may publish to (scope "publish") or review (scope "review"), as HCG Store's server decides
 * them with HCG on every request. Bounded: a request that does not answer within the time limit becomes an error with a
 * retry, never an endless "Loading…". `reload` keeps the list on screen while it refreshes.
 */
export function usePublishingProducts(scope: "publish" | "review" = "publish", enabled = true) {
  const [state, setState] = useState<ProductsState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    withTimeout(adminApi.products(scope), PUBLISHING_TIMEOUT_MS, "HCG Store did not answer in time while listing your products.")
      .then((r) => live && setState({ status: "ready", products: r.products }))
      .catch((e) => live && setState({ status: "error", message: e instanceof Error ? e.message : "Your products could not be loaded." }));
    return () => { live = false; };
  }, [scope, enabled, attempt]);
  return { state, retry, reload, products: state.status === "ready" ? state.products : null };
}
