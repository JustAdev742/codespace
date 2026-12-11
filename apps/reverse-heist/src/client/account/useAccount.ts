import { useSyncExternalStore } from "react";
import { getAccount, subscribeAccount, type AccountState } from "./sync";

/** The signed-in account and how syncing is going, re-rendering as it changes. */
export function useAccount(): AccountState {
  return useSyncExternalStore(subscribeAccount, getAccount, getAccount);
}
