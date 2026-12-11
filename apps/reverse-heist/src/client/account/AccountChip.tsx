// A compact menu button: "Sign in", or the signed-in name with how syncing is going.

import { Key, Led, type LedColor } from "../ui/common";
import { startAccountSync, type AccountState } from "./sync";
import { useAccount } from "./useAccount";
import "./account.css";

// the chip is on the menu, which every visit passes through: that is when syncing starts
startAccountSync();

export function syncLabel(a: AccountState): { text: string; led: LedColor; blink: boolean } {
  switch (a.phase) {
    case "signed-out":
      return { text: "Not signed in", led: "off", blink: false };
    case "syncing":
      return { text: "Syncing", led: "amber", blink: true };
    case "offline":
      return { text: "Offline", led: "amber", blink: false };
    case "error":
      return { text: "Sync problem", led: "red", blink: false };
    case "conflict":
      return { text: "Choose a save", led: "amber", blink: true };
    default:
      return a.pending ? { text: "Waiting to sync", led: "amber", blink: false } : { text: "Synced", led: "green", blink: false };
  }
}

export function AccountChip({ onOpen }: { onOpen: () => void }) {
  const a = useAccount();
  const s = syncLabel(a);
  const name = a.username;
  return (
    <Key size="sm" className={`acct-chip${name ? "" : " signed-out"}`} onClick={onOpen} aria-label={name ? `Account: ${name}, ${s.text}` : "Account: sign in"}>
      <Led color={s.led} blink={s.blink} />
      <span className="acct-chip-name">{name ?? "Sign in"}</span>
      {name && <span className="acct-chip-state">{s.text}</span>}
    </Key>
  );
}
