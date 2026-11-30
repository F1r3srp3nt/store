import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAccount } from "../account/account-context";
import { StoreApiError } from "../account/api";
import { adminApi, type Me } from "./admin-api";
import { PUBLISHING_TIMEOUT_MS, withTimeout } from "./bounded";

export type AdminState =
  | { status: "loading" }
  | { status: "signed-out" }
  | { status: "unavailable"; message: string }
  | { status: "disabled" }
  | { status: "ok"; me: Me };

type Ctx = { state: AdminState; retry: () => void };
const PublishingAccessContext = createContext<Ctx | null>(null);

/**
 * What HCG lets the signed-in person do in HCG Store, as the server reports it (GET /api/v1/publishing/me, checked
 * with HCG on every call). Asked once per sign-in for the whole site (header, Account, Control Center, product pages),
 * independently of the catalogue, with a time limit and a retry. Only used to show or hide controls: every operation
 * is authorised again by the server, so a hidden button or a changed page grants nothing.
 */
export function PublishingAccessProvider({ children }: { children: ReactNode }) {
  const { state: account } = useAccount();
  const [state, setState] = useState<AdminState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const signedInSub = account.status === "signed-in" ? account.user.sub : null;

  useEffect(() => {
    if (account.status === "loading") {
      setState({ status: "loading" });
      return;
    }
    if (!signedInSub) {
      setState(account.status === "signed-out" ? { status: "signed-out" } : { status: "unavailable", message: "Sign-in with HCG Connect is not available on this site." });
      return;
    }
    let live = true;
    setState({ status: "loading" });
    withTimeout(adminApi.me(), PUBLISHING_TIMEOUT_MS, "HCG Store did not answer in time while checking your publishing permissions.")
      .then((me) => live && setState(me.publishingMode === "disabled" ? { status: "disabled" } : { status: "ok", me }))
      .catch((e) => {
        if (!live) return;
        if (e instanceof StoreApiError && e.code === "publishing_disabled") setState({ status: "disabled" });
        else setState({ status: "unavailable", message: e instanceof Error ? e.message : "HCG Store could not check your permissions." });
      });
    return () => { live = false; };
    // Re-asked when the signed-in account changes or on retry; not on every account-context render.
  }, [account.status, signedInSub, attempt]);

  const value = useMemo(() => ({ state, retry }), [state, retry]);
  return <PublishingAccessContext.Provider value={value}>{children}</PublishingAccessContext.Provider>;
}

export function usePublishingAccess(): Ctx {
  const ctx = useContext(PublishingAccessContext);
  if (!ctx) throw new Error("usePublishingAccess needs <PublishingAccessProvider>.");
  return ctx;
}

/** True only when HCG grants this account HCG Store administration (the central administration permission). Publishing permissions alone do not. */
export function canAdminister(state: AdminState): state is { status: "ok"; me: Me } {
  return state.status === "ok" && state.me.administrator;
}
