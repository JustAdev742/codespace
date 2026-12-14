// The account session and the cloud-save engine. No React in here (see
// useAccount.ts for the hook); it only talks to the local store through the
// store's own exports.
//
// How syncing works, in short:
//  - The save stays in localStorage exactly as before. Signing in only adds a
//    copy in the cloud; every failure leaves the local save untouched.
//  - "Is there anything to push?" is derived, not remembered: a hash of what
//    would be uploaded is compared with the hash of what was last confirmed,
//    so closing the tab mid-debounce, or being offline for a week, loses nothing.
//  - The cloud save has a version. A push says which version it was based on;
//    if the cloud moved on, the server answers 409 with its copy, and we either
//    carry on (nothing to lose), adopt it (this device has no progress) or ask.
//  - Leaderboard scores are the best figures in the save, re-sent whenever they
//    change; the server keeps the best of each.

import { load, save, sanitizeSave, subscribe, type SaveData } from "../lib/store";
import { dailyBoardEntries } from "../lib/daily";
import { api, ApiError, type AuthReply } from "./api";
import { boardEntries, cloudPayload, hasProgress, hashString, keepSettings, mergeSaves, progressKey, summarize, syncKey, type SaveSummary } from "./merge";

const KEY = "reverse-heist/account/v1";
const DEBOUNCE_MS = 3000;
const MAX_WAIT_MS = 20_000;
const RETRY_BASE_MS = 15_000;
const RETRY_MAX_MS = 5 * 60_000;
const PULL_EVERY_MS = 2 * 60_000;

export type SyncPhase = "signed-out" | "idle" | "syncing" | "offline" | "error" | "conflict";

export interface ConflictInfo {
  local: SaveSummary;
  cloud: SaveSummary;
  cloudUpdatedAt: number;
}

export interface AccountState {
  phase: SyncPhase;
  username: string | null;
  lastSyncedAt: number | null;
  /** changes on this device that have not reached the account yet */
  pending: boolean;
  /** something worth telling the player once ("Updated from your other device") */
  notice: string | null;
  /** why the last sync failed */
  error: string | null;
  conflict: ConflictInfo | null;
}

interface Persisted {
  token: string;
  username: string;
  /** the cloud version this device last synced with (0 = none) */
  baseVersion: number;
  /** hash of the payload last confirmed to be in the cloud */
  syncedKey: string;
  syncedAt: number | null;
  /** hash of the leaderboard scores last accepted */
  boardsKey: string;
}

const hasStorage = () => typeof localStorage !== "undefined";

function readPersisted(): Persisted | null {
  if (!hasStorage()) return null;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!raw || typeof raw !== "object" || typeof raw.token !== "string" || typeof raw.username !== "string" || !raw.token) return null;
    return {
      token: raw.token.slice(0, 120),
      username: raw.username.slice(0, 20),
      baseVersion: Number.isInteger(raw.baseVersion) && raw.baseVersion >= 0 ? raw.baseVersion : 0,
      syncedKey: typeof raw.syncedKey === "string" ? raw.syncedKey.slice(0, 64) : "",
      syncedAt: typeof raw.syncedAt === "number" && Number.isFinite(raw.syncedAt) ? raw.syncedAt : null,
      boardsKey: typeof raw.boardsKey === "string" ? raw.boardsKey.slice(0, 64) : "",
    };
  } catch {
    return null;
  }
}

let persisted: Persisted | null = readPersisted();

function writePersisted() {
  if (!hasStorage()) return;
  try {
    if (persisted) localStorage.setItem(KEY, JSON.stringify(persisted));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage full or blocked: the session lasts until the page closes */
  }
}

const signedOut = (notice: string | null = null): AccountState => ({ phase: "signed-out", username: null, lastSyncedAt: null, pending: false, notice, error: null, conflict: null });

function signedIn(): AccountState {
  return { phase: "idle", username: persisted!.username, lastSyncedAt: persisted!.syncedAt, pending: false, notice: null, error: null, conflict: null };
}

let state: AccountState = persisted ? signedIn() : signedOut();
const listeners = new Set<() => void>();

function setState(patch: Partial<AccountState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export const getAccount = () => state;
export function subscribeAccount(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function clearNotice() {
  if (state.notice) setState({ notice: null });
}

// ------------------------------------------------------------------ the cycle
let applying = false;
let cloudAhead: { cloud: SaveData; version: number } | null = null;
let running: Promise<void> | null = null;
let rerun = false;
let wantPull = false;
let debounce: ReturnType<typeof setTimeout> | null = null;
let firstPending = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let attempts = 0;
let lastCycleAt = 0;

function applyLocal(next: SaveData) {
  applying = true;
  try {
    save(next);
  } finally {
    applying = false;
  }
}

/** Take the cloud's progress; this device keeps its own settings (unless it never changed them) and its online seat. */
function adoptCloud(cloud: SaveData, version: number, notice: string | null) {
  const local = load();
  applyLocal(sanitizeSave({ ...cloud, settings: keepSettings(local.settings, cloud.settings), multiplayer: local.multiplayer }));
  const p = persisted!;
  p.baseVersion = version;
  p.syncedKey = hashString(syncKey(load()));
  p.syncedAt = Date.now();
  writePersisted();
  setState({ lastSyncedAt: p.syncedAt, conflict: null, notice });
  cloudAhead = null;
}

/** The server holds a newer save than the one this push was based on. */
async function cloudMovedOn(body: Record<string, any>, local: SaveData, key: string, depth: number): Promise<void> {
  const p = persisted!;
  const cloud = sanitizeSave(body.save);
  const version = Number(body.version) || 0;
  if (!hasProgress(cloud) || progressKey(cloud) === progressKey(local)) {
    // nothing to lose either way: carry on from the cloud's version
    p.baseVersion = version;
    writePersisted();
    if (depth < 2) return push(local, key, depth + 1);
    return;
  }
  if (!hasProgress(local)) {
    adoptCloud(cloud, version, "Loaded the progress saved on your account.");
    return;
  }
  cloudAhead = { cloud, version };
  setState({
    phase: "conflict",
    conflict: { local: summarize(local), cloud: summarize(cloud), cloudUpdatedAt: Number(body.updatedAt) || 0 },
  });
}

async function push(local: SaveData, key: string, depth = 0): Promise<void> {
  const p = persisted!;
  try {
    const r = await api.putSave(p.token, cloudPayload(local), p.baseVersion);
    p.baseVersion = r.version;
    p.syncedKey = key;
    p.syncedAt = Date.now();
    writePersisted();
    setState({ lastSyncedAt: p.syncedAt });
  } catch (e) {
    if (e instanceof ApiError && e.status === 409 && e.body) return cloudMovedOn(e.body, local, key, depth);
    throw e;
  }
}

/** The first sync on this device for this account: look at what the cloud holds before writing anything, so the usual sign-in is not a refused write. */
async function firstSync(local: SaveData, key: string) {
  const p = persisted!;
  const r = await api.getSave(p.token);
  p.syncedAt = Date.now();
  writePersisted();
  if (r.save) await cloudMovedOn({ save: r.save, version: r.version, updatedAt: r.updatedAt }, local, key, 0);
  else {
    p.baseVersion = r.version;
    writePersisted();
  }
}

async function pull() {
  const p = persisted!;
  const r = await api.getSave(p.token, p.baseVersion);
  p.syncedAt = Date.now();
  writePersisted();
  setState({ lastSyncedAt: p.syncedAt });
  if (r.unchanged || !r.save) return;
  // this device has nothing unsynced (we only pull then), so the newer save simply replaces it
  adoptCloud(sanitizeSave(r.save), r.version, "Updated with the progress saved on your account.");
}

async function submitBoards() {
  const p = persisted!;
  // the save's own boards, and the Daily Shift's, which is kept beside the save
  const entries = [...boardEntries(load()), ...dailyBoardEntries()];
  if (!entries.length) return;
  const key = hashString(JSON.stringify(entries));
  if (key === p.boardsKey) return;
  try {
    await api.submitScores(p.token, entries);
  } catch (e) {
    // a refusal that retrying cannot fix is dropped rather than retried forever
    if (!(e instanceof ApiError) || e.transient || e.status === 401) throw e;
  }
  p.boardsKey = key;
  writePersisted();
}

async function oneCycle(pullToo: boolean) {
  const p = persisted;
  if (!p) return;
  lastCycleAt = Date.now();
  try {
    if (!state.conflict) {
      let local = load();
      let key = hashString(syncKey(local));
      if (key !== p.syncedKey || pullToo) setState({ phase: "syncing", error: null });
      if (!p.syncedKey && p.baseVersion === 0) {
        await firstSync(local, key); // may adopt the cloud's save, raise a conflict, or settle on its version
        pullToo = false;
      }
      if (persisted && !state.conflict) {
        local = load();
        key = hashString(syncKey(local));
        if (key !== persisted.syncedKey) await push(local, key);
        else if (pullToo) await pull();
      }
    }
    await submitBoards();
    if (!persisted) return;
    attempts = 0;
    const stillDirty = hashString(syncKey(load())) !== persisted.syncedKey;
    setState({ phase: state.conflict ? "conflict" : "idle", error: null, pending: stillDirty && !state.conflict });
  } catch (e) {
    fail(e);
  }
}

function fail(e: unknown) {
  if (!persisted) return;
  if (e instanceof ApiError && e.status === 401) {
    // the session ended (expired, or this account was signed out elsewhere): the local save stays exactly as it is
    endSession("Your sign-in has expired. Sign in again to keep syncing. Your progress is safe on this device.");
    return;
  }
  const apiErr = e instanceof ApiError ? e : null;
  const offline = !apiErr || apiErr.status === 0;
  setState({ phase: offline ? "offline" : "error", error: apiErr ? apiErr.message : "Sync failed. It will try again.", pending: true });
  if (!apiErr || apiErr.transient) {
    attempts += 1;
    const wait = apiErr?.retryAfter ? apiErr.retryAfter * 1000 : Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (attempts - 1));
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => void cycle(true), Math.min(RETRY_MAX_MS, Math.max(5000, wait)));
  }
}

/** One sync at a time; a request that arrives during one runs straight after it. */
function cycle(pullToo: boolean): Promise<void> {
  if (!persisted) return Promise.resolve();
  wantPull ||= pullToo;
  if (running) {
    rerun = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        rerun = false;
        const withPull = wantPull;
        wantPull = false;
        await oneCycle(withPull);
      } while (rerun && persisted);
    } finally {
      running = null; // cleared in the same turn the loop ends, so a request cannot slip between the last pass and here
    }
  })();
  return running;
}

function onLocalChange() {
  if (!persisted || applying) return;
  const now = Date.now();
  if (!firstPending) firstPending = now;
  if (!state.pending) setState({ pending: true });
  if (debounce) clearTimeout(debounce);
  const wait = Math.max(0, Math.min(DEBOUNCE_MS, firstPending + MAX_WAIT_MS - now));
  debounce = setTimeout(() => {
    debounce = null;
    firstPending = 0;
    void cycle(false);
  }, wait);
}

function endSession(notice: string | null) {
  persisted = null;
  cloudAhead = null;
  writePersisted();
  if (debounce) clearTimeout(debounce);
  if (retryTimer) clearTimeout(retryTimer);
  debounce = retryTimer = null;
  attempts = 0;
  state = signedOut(notice);
  listeners.forEach((l) => l());
}

// ------------------------------------------------------------------ actions
async function begin(r: AuthReply) {
  if (persisted) await signOut();
  persisted = { token: r.token, username: r.user.username, baseVersion: 0, syncedKey: "", syncedAt: null, boardsKey: "" };
  writePersisted();
  state = { ...signedIn(), phase: "syncing" };
  listeners.forEach((l) => l());
  await cycle(true); // finds out what the cloud holds; asks only if both sides have progress
}

/** Throws ApiError (bad name, wrong password, no connection...) for the form to show. */
export async function signIn(username: string, password: string) {
  await begin(await api.login(username, password));
}
export async function signUp(username: string, password: string) {
  await begin(await api.register(username, password));
}

export async function signOut() {
  const p = persisted;
  if (!p) return;
  // one last push, so the account has this device's latest; it never holds the player up for long
  if (!state.conflict) await Promise.race([cycle(false), new Promise((r) => setTimeout(r, 6000))]).catch(() => {});
  endSession(null);
  void api.logout(p.token).catch(() => {});
}

/** Throws ApiError if the password is wrong. Progress on this device is not touched. */
export async function deleteAccount(password: string) {
  const p = persisted;
  if (!p) return;
  await api.deleteAccount(p.token, password);
  endSession("Your account was deleted. Your progress is still on this device.");
}

export function syncNow(): Promise<void> {
  return cycle(true);
}
/** Push what changed and refresh the leaderboard scores soon (used when a screen needs them current). */
export function syncSoon(): Promise<void> {
  return cycle(false);
}

export type ConflictChoice = "cloud" | "local" | "merge";

export async function resolveConflict(choice: ConflictChoice) {
  const ahead = cloudAhead;
  const p = persisted;
  if (!ahead || !p) return;
  if (choice === "cloud") {
    adoptCloud(ahead.cloud, ahead.version, "Now using the progress saved on your account.");
    setState({ phase: "idle", pending: false });
    void cycle(false);
    return;
  }
  if (choice === "merge") applyLocal(mergeSaves(load(), ahead.cloud));
  // both remaining choices replace the cloud copy with what this device now holds
  p.baseVersion = ahead.version;
  p.syncedKey = "";
  writePersisted();
  cloudAhead = null;
  setState({ conflict: null, phase: "syncing", notice: choice === "merge" ? "Merged both saves and uploaded the result." : "Kept this device's progress and uploaded it." });
  await cycle(false);
}

// ------------------------------------------------------------------ the signed-in token, for the leaderboard screen
export function currentToken(): string | null {
  return persisted?.token ?? null;
}
export function currentUsername(): string | null {
  return persisted?.username ?? null;
}

let started = false;

/** Begin watching the save and the connection. Safe to call any number of times. */
export function startAccountSync() {
  if (started || typeof window === "undefined") return;
  started = true;
  subscribe(onLocalChange);
  window.addEventListener("online", () => void cycle(true));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && persisted && Date.now() - lastCycleAt > PULL_EVERY_MS) void cycle(true);
  });
  // another tab signed in or out
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    persisted = readPersisted();
    state = persisted ? signedIn() : signedOut();
    listeners.forEach((l) => l());
  });
  if (persisted) setTimeout(() => void cycle(true), 1200);
}
