/**
 * How far the last run got, kept in localStorage, so a start can tell a crash from a close.
 *
 * iOS gives a page no warning when it closes a tab that ran out of memory: Safari just loads the
 * page again, and without a record the game would load the same way and close again. The
 * journal notes the build, the loading stage reached, the first frame, a heartbeat every
 * 10 s while the page is shown, graphics resets, and whether the page was hidden or left
 * normally. A run that ended while it was shown, without being left, crashed; the next start is
 * then a safe one (main.ts: low quality, one parked car, a little traffic, a nearer skyline).
 *
 * A tab the phone closed while the game was in the background is not a crash: the journal says
 * the page was hidden when it ended.
 */

/** One run, as the journal keeps it. */
export interface RunRecord {
  build: string;
  /** Date.now() when the run started. */
  startedAt: number;
  /** The last loading stage reached. */
  stage: string;
  firstFrame: boolean;
  /** Date.now() of the last record (stage, heartbeat, visibility). */
  beatAt: number;
  /** Whether the page was shown at the last record. */
  shown: boolean;
  /** 'left': the page was hidden for good or reloaded on purpose (pagehide). */
  ended: 'left' | null;
  contextLosses: number;
  /** This run started in the safe profile. */
  safe: boolean;
  /** Safe starts in a row before this run (a crash in safe mode keeps counting). */
  crashes: number;
}

/** What a start learns from the run before it. */
export interface StartPlan {
  safe: boolean;
  /** Why: the last run crashed while loading or playing, or the player asked after a reset. */
  reason: 'crash-loading' | 'crash-playing' | 'asked' | null;
  /** Crashes in a row, this one included (0 when the last run ended normally). */
  crashes: number;
  previous: RunRecord | null;
}

export const JOURNAL_KEY = 'isla-santos.run';
/** Set by "try again" after graphics resets: the next start is a safe one, whatever the journal says. */
export const SAFE_NEXT_KEY = 'isla-santos.safe-next';
export const HEARTBEAT_MS = 10_000;

/** The storage the journal uses (localStorage in the page, a map in tests). */
export interface JournalStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function read(store: JournalStore): RunRecord | null {
  try {
    const raw = store.getItem(JOURNAL_KEY);
    if (!raw) return null;
    const r = JSON.parse(raw) as Partial<RunRecord>;
    if (typeof r !== 'object' || r === null || typeof r.startedAt !== 'number') return null;
    return {
      build: String(r.build ?? ''),
      startedAt: r.startedAt,
      stage: String(r.stage ?? ''),
      firstFrame: r.firstFrame === true,
      beatAt: typeof r.beatAt === 'number' ? r.beatAt : r.startedAt,
      shown: r.shown !== false,
      ended: r.ended === 'left' ? 'left' : null,
      contextLosses: typeof r.contextLosses === 'number' ? r.contextLosses : 0,
      safe: r.safe === true,
      crashes: typeof r.crashes === 'number' ? r.crashes : 0,
    };
  } catch {
    return null;
  }
}

/** Decide how to start from the last run's record (pure: the journal's rule, tested alone). */
export function planStart(previous: RunRecord | null, askedSafe: boolean): StartPlan {
  if (askedSafe) return { safe: true, reason: 'asked', crashes: previous?.crashes ?? 0, previous };
  if (!previous) return { safe: false, reason: null, crashes: 0, previous };
  const crashed = previous.ended === null && previous.shown;
  if (!crashed) return { safe: false, reason: null, crashes: 0, previous };
  return { safe: true, reason: previous.firstFrame ? 'crash-playing' : 'crash-loading', crashes: previous.crashes + 1, previous };
}

/** The journal of this run: start it once at boot, then note stages and the first frame. */
export class BootJournal {
  readonly plan: StartPlan;
  readonly #store: JournalStore | null;
  readonly #run: RunRecord;
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(build: string, store: JournalStore | null = defaultStore(), now = Date.now(), shown = pageShown()) {
    this.#store = store;
    let askedSafe = false;
    let previous: RunRecord | null = null;
    if (store) {
      previous = read(store);
      try {
        askedSafe = store.getItem(SAFE_NEXT_KEY) === '1';
        store.removeItem(SAFE_NEXT_KEY);
      } catch {
        /* storage refused: no plan beyond the default */
      }
    }
    this.plan = planStart(previous, askedSafe);
    this.#run = {
      build, startedAt: now, stage: 'start', firstFrame: false, beatAt: now, shown, ended: null,
      contextLosses: 0, safe: this.plan.safe, crashes: this.plan.safe ? this.plan.crashes : 0,
    };
    this.#save();
  }

  get run(): Readonly<RunRecord> {
    return this.#run;
  }

  stage(label: string, now = Date.now()): void {
    if (this.#run.stage === label) return;
    this.#run.stage = label;
    this.#run.beatAt = now;
    this.#save();
  }

  firstFrame(now = Date.now()): void {
    this.#run.firstFrame = true;
    this.#run.stage = 'playing';
    this.#run.beatAt = now;
    this.#save();
  }

  contextLost(now = Date.now()): void {
    this.#run.contextLosses++;
    this.#run.beatAt = now;
    this.#save();
  }

  /** The page was hidden or shown again (a hidden page that never comes back did not crash). */
  visibility(shown: boolean, now = Date.now()): void {
    this.#run.shown = shown;
    this.#run.beatAt = now;
    if (shown) this.#run.ended = null;
    this.#save();
  }

  /** The page is being left or reloaded on purpose. */
  left(now = Date.now()): void {
    this.#run.ended = 'left';
    this.#run.shown = false;
    this.#run.beatAt = now;
    this.#save();
  }

  beat(now = Date.now()): void {
    this.#run.beatAt = now;
    this.#save();
  }

  /** Ask for a safe start next time (the player's "try again" after graphics resets). */
  safeNext(): void {
    try {
      this.#store?.setItem(SAFE_NEXT_KEY, '1');
    } catch {
      /* storage refused: the next start is a normal one */
    }
  }

  /** Follow the page: heartbeats while shown, hidden and shown again, and leaving. */
  attach(): void {
    if (typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', () => this.visibility(document.visibilityState === 'visible'));
    // pagehide also fires when the page goes into the back-forward cache; pageshow undoes it.
    window.addEventListener('pagehide', () => this.left());
    window.addEventListener('pageshow', (e) => {
      if ((e as PageTransitionEvent).persisted) this.visibility(true);
    });
    this.#timer = setInterval(() => {
      if (document.visibilityState === 'visible') this.beat();
    }, HEARTBEAT_MS);
  }

  dispose(): void {
    if (this.#timer !== undefined) clearInterval(this.#timer);
  }

  #save(): void {
    try {
      this.#store?.setItem(JOURNAL_KEY, JSON.stringify(this.#run));
    } catch {
      /* storage full or refused: the next start cannot tell, and starts normally */
    }
  }
}

function defaultStore(): JournalStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function pageShown(): boolean {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}
