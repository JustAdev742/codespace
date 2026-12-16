import { useEffect, useRef, useState } from 'preact/hooks';
import type { HudApi, UiScreenProps } from '../../core/contracts';
import { useMenuNav } from '../../ui/menus/nav';
import { uiSound } from '../../ui/sound';
import type { SaveSlotInfo } from '../../../shared/services/api';
import { AUTOSAVE_SLOT, MANUAL_SLOTS, slotLabel } from '../save/store';
import { formatDollars } from '../services/common';
import type { GameServices } from '../services/tokens';
import { useAction, useTicker } from './hooks';

/**
 * Save & Load (single-player; pause-menu entry in story and free roam): the autosave and
 * three manual slots, each with its character, reputation level, money and play time. Save
 * into a manual slot (confirm before overwriting), load any slot (the game switches to it at
 * once), delete a slot that is not being played. Writes go to IndexedDB through SaveService.
 */

export interface SavesCtx {
  services: GameServices;
  hud: HudApi | null;
}

const ALL_SLOTS = [AUTOSAVE_SLOT, ...MANUAL_SLOTS];

export function SavesScreen({ back, closeAll, s }: UiScreenProps & { s: SavesCtx }) {
  const root = useRef<HTMLDivElement>(null);
  const save = s.services.save;
  const [slots, setSlots] = useState<Map<string, SaveSlotInfo> | null>(null);
  const [selected, setSelected] = useState<string>(save.current() ?? MANUAL_SLOTS[0]);
  const [confirm, setConfirm] = useState<'overwrite' | 'delete' | 'load' | null>(null);
  const [done, setDone] = useState<string | null>(null);
  useTicker(15_000);
  useMenuNav(root, [slots === null]);

  const reload = async () => {
    const list = await save.slots();
    setSlots(new Map(list.map((x) => [x.slot, x])));
  };
  useEffect(() => {
    void reload();
  }, []);

  const write = useAction(async () => {
    const info = await save.save(selected);
    await reload();
    setConfirm(null);
    setDone(`Saved to ${info.label}.`);
    uiSound('ui_select');
  });
  const load = useAction(async () => {
    await save.load(selected);
    uiSound('ui_select');
    s.hud?.notify(`Loaded *${slotLabel(selected)}*`, { kind: 'success' });
    closeAll();
  });
  const remove = useAction(async () => {
    await save.remove(selected);
    await reload();
    setConfirm(null);
    setDone(`${slotLabel(selected)} deleted.`);
    uiSound('ui_back');
  });

  const current = save.current();
  const info = slots?.get(selected) ?? null;
  const manual = selected !== AUTOSAVE_SLOT;
  const error = write.error ?? load.error ?? remove.error;
  const pick = (slot: string) => {
    setSelected(slot);
    setConfirm(null);
    setDone(null);
  };

  return (
    <div class="screen screen-dim" data-screen="saves" ref={root}>
      <div class="screen-header">
        <div class="brand">
          ISLA <span>SANTOS</span>
        </div>
        <div class="pause-meta">
          <b>Save &amp; Load</b>
          <span>{lastSaved(save.lastSavedAtMs())}</span>
        </div>
      </div>
      <div class="ol-body ol-estate">
        <section class="panel ol-panel">
          <div class="ol-list" data-list="saves">
            {ALL_SLOTS.map((slot, i) => {
              const x = slots?.get(slot) ?? null;
              return (
                <button
                  key={slot}
                  class="ol-offer"
                  data-slot={slot}
                  data-autofocus={slot === selected || (i === 0 && !ALL_SLOTS.includes(selected)) ? '' : undefined}
                  aria-current={slot === selected}
                  onFocus={() => pick(slot)}
                  onClick={() => pick(slot)}
                >
                  <div>
                    <div class="title">{slotLabel(slot)}</div>
                    <div class="sub">{x ? `${x.characterName} · Level ${x.repLevel} · ${playTime(x.playTimeS)}` : slots === null ? 'Reading…' : 'Empty'}</div>
                  </div>
                  <div class="price">
                    {x ? formatDollars(x.cash + x.bank) : ''}
                    <small>
                      {slot === current ? <span class="ol-chip owned">Playing</span> : x ? <span class="ol-chip available">{ago(x.savedAtMs)}</span> : null}
                    </small>
                  </div>
                </button>
              );
            })}
          </div>
          <p class="ol-note">The game also saves itself every two minutes, after every purchase and when you leave the page.</p>
        </section>
        <section class="panel ol-panel ol-detail" key={selected}>
          <div class="kind">{manual ? 'Manual save' : 'Written by the game'}</div>
          <h2>{slotLabel(selected)}</h2>
          {info ? (
            <div class="ol-facts">
              <div>
                <span>Character</span>
                <b>{info.characterName}</b>
              </div>
              <div>
                <span>Reputation</span>
                <b>Level {info.repLevel}</b>
              </div>
              <div>
                <span>Cash</span>
                <b>{formatDollars(info.cash)}</b>
              </div>
              <div>
                <span>Bank</span>
                <b>{formatDollars(info.bank)}</b>
              </div>
              <div>
                <span>Play time</span>
                <b>{playTime(info.playTimeS)}</b>
              </div>
              <div>
                <span>Saved</span>
                <b>{ago(info.savedAtMs)}</b>
              </div>
            </div>
          ) : (
            <p class="ol-lede">{manual ? 'Empty slot. Save here to keep this point of your game.' : 'The autosave appears after your first purchase or two minutes of play.'}</p>
          )}
          {confirm ? (
            <div class="ol-confirm">
              <p>
                {confirm === 'overwrite'
                  ? `Replace ${slotLabel(selected)} (${info?.characterName}) with your current game?`
                  : confirm === 'delete'
                    ? `Delete ${slotLabel(selected)} for good?`
                    : 'Progress since your last save is lost when you load.'}
              </p>
              <div class="ol-actions">
                <button
                  class={`btn ${confirm === 'delete' ? 'danger' : 'primary'}`}
                  data-autofocus
                  data-action={`confirm-${confirm}`}
                  disabled={write.pending || load.pending || remove.pending}
                  onClick={() => void (confirm === 'delete' ? remove.run() : confirm === 'load' ? load.run() : write.run())}
                >
                  {confirm === 'delete' ? 'Delete' : confirm === 'load' ? 'Load' : 'Overwrite'}
                </button>
                <button class="btn ghost" onClick={() => setConfirm(null)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div class="ol-actions">
              {manual && (
                <button class="btn primary" data-action="save" disabled={write.pending} onClick={() => (info && selected !== current ? setConfirm('overwrite') : void write.run())}>
                  {write.pending ? 'Saving…' : 'Save Here'}
                </button>
              )}
              {info && (
                <button class="btn" data-action="load" disabled={load.pending} onClick={() => (selected === current ? setConfirm('load') : void load.run())}>
                  {selected === current ? 'Reload' : 'Load'}
                </button>
              )}
              {info && manual && selected !== current && (
                <button class="btn ghost" data-action="delete" onClick={() => setConfirm('delete')}>
                  Delete
                </button>
              )}
            </div>
          )}
          {done && (
            <p class="ol-ok" role="status" data-result="ok">
              {done}
            </p>
          )}
          {error && (
            <p class="ol-error" role="alert" data-result="error">
              {error}
            </p>
          )}
        </section>
      </div>
      <div class="footer-hints">
        <span>
          <span class="key">↑</span>
          <span class="key">↓</span>Choose
        </span>
        <span>
          <span class="key">Enter</span>Select
        </span>
        <span>
          <span class="key">Esc</span>Back
        </span>
        <button class="btn" onClick={back}>
          Close
        </button>
      </div>
    </div>
  );
}

function playTime(s: number): string {
  const m = Math.floor(s / 60);
  if (m < 1) return 'under a minute';
  const h = Math.floor(m / 60);
  return h > 0 ? `${h} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`;
}

function ago(ms: number): string {
  const d = Date.now() - ms;
  if (d < 60_000) return 'Just now';
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} min ago`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)} h ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function lastSaved(ms: number | null): string {
  return ms === null ? 'Not saved yet' : `Last saved ${ago(ms).toLowerCase()}`;
}
