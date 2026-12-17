import { describe, expect, it } from 'vitest';
import { BootJournal, JOURNAL_KEY, SAFE_NEXT_KEY, planStart, type JournalStore } from './bootJournal';

function memoryStore(): JournalStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe('the boot journal tells a crash from a close', () => {
  it('starts normally the first time', () => {
    const j = new BootJournal('b1', memoryStore(), 1000, true);
    expect(j.plan).toMatchObject({ safe: false, reason: null, crashes: 0, previous: null });
  });

  it('starts safe after a run that ended while loading, with the page shown', () => {
    const store = memoryStore();
    const a = new BootJournal('b1', store, 1000, true);
    a.stage('Streaming Downtown', 2000);
    // iOS closed the tab: no event, the page simply starts again.
    const b = new BootJournal('b1', store, 9000, true);
    expect(b.plan).toMatchObject({ safe: true, reason: 'crash-loading', crashes: 1 });
    expect(b.plan.previous?.stage).toBe('Streaming Downtown');
    expect(b.run.safe).toBe(true);
  });

  it('starts safe after a run that ended while playing, and counts crashes in a row', () => {
    const store = memoryStore();
    new BootJournal('b1', store, 1000, true).firstFrame(2000);
    const b = new BootJournal('b1', store, 5000, true);
    expect(b.plan).toMatchObject({ safe: true, reason: 'crash-playing', crashes: 1 });
    b.firstFrame(6000);
    const c = new BootJournal('b1', store, 9000, true);
    expect(c.plan).toMatchObject({ safe: true, reason: 'crash-playing', crashes: 2 });
  });

  it('starts normally after the page was left or reloaded', () => {
    const store = memoryStore();
    const a = new BootJournal('b1', store, 1000, true);
    a.firstFrame(2000);
    a.left(3000);
    expect(new BootJournal('b1', store, 4000, true).plan.safe).toBe(false);
  });

  it('does not call it a crash when the phone closed the tab in the background', () => {
    const store = memoryStore();
    const a = new BootJournal('b1', store, 1000, true);
    a.firstFrame(2000);
    a.visibility(false, 3000);
    expect(new BootJournal('b1', store, 60_000, true).plan.safe).toBe(false);
  });

  it('calls it a crash when the page came back from the background and then ended', () => {
    const store = memoryStore();
    const a = new BootJournal('b1', store, 1000, true);
    a.firstFrame(2000);
    a.left(3000);
    // Back from the back-forward cache: the run goes on, and can still crash.
    a.visibility(true, 4000);
    expect(new BootJournal('b1', store, 9000, true).plan.reason).toBe('crash-playing');
  });

  it('starts safe once when the player asks after graphics resets', () => {
    const store = memoryStore();
    const a = new BootJournal('b1', store, 1000, true);
    a.firstFrame(2000);
    a.safeNext();
    a.left(3000);
    expect(store.data.get(SAFE_NEXT_KEY)).toBe('1');
    const b = new BootJournal('b1', store, 4000, true);
    expect(b.plan).toMatchObject({ safe: true, reason: 'asked' });
    b.left(5000);
    expect(new BootJournal('b1', store, 6000, true).plan.safe).toBe(false);
  });

  it('survives a damaged record and storage that refuses', () => {
    const store = memoryStore();
    store.data.set(JOURNAL_KEY, '{not json');
    expect(new BootJournal('b1', store, 1000, true).plan.safe).toBe(false);
    const refusing: JournalStore = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    const j = new BootJournal('b1', refusing, 1000, true);
    expect(j.plan.safe).toBe(false);
    j.stage('x');
    j.firstFrame();
    j.safeNext();
    expect(new BootJournal('b1', null, 1000, true).plan.safe).toBe(false);
  });

  it('keeps the rule pure: a hidden page at the end is never a crash', () => {
    const base = { build: 'b', startedAt: 0, stage: 'playing', firstFrame: true, beatAt: 0, contextLosses: 0, safe: false, crashes: 0 };
    expect(planStart({ ...base, shown: false, ended: null }, false).safe).toBe(false);
    expect(planStart({ ...base, shown: true, ended: 'left' }, false).safe).toBe(false);
    expect(planStart({ ...base, shown: true, ended: null }, false).safe).toBe(true);
  });
});
