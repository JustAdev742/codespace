import { useSyncExternalStore } from "react";
import { load, subscribe, type SaveData } from "./store";

/** The persisted save, re-rendering whenever it changes. */
export function useSave(): SaveData {
  return useSyncExternalStore(subscribe, load, load);
}
