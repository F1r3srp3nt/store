import { usePublishingAccess, type AdminState } from "./publishing-access";

export type { AdminState };

/**
 * What HCG lets the signed-in person do in HCG Store (shared, see publishing-access.tsx). Only used to show or hide
 * controls: every operation is authorised again by the server.
 */
export function useAdminMe(): AdminState {
  return usePublishingAccess().state;
}
