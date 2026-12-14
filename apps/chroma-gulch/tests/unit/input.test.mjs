// The keyboard and mouse reader, driven with plain event targets standing in for the browser's
// window, document and canvas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BTN, DT } from '../../src/shared/constants.js';
import { HoldLatch } from '../../src/client/src/latch.js';

const win = globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
const { Input } = await import('../../src/client/src/input.js');

const ev = (type, props) => Object.assign(new Event(type), props);
const key = (code, down) => win.dispatchEvent(ev(down ? 'keydown' : 'keyup', { code }));
function rig() {
  const canvas = new EventTarget();
  const input = new Input(canvas, {});
  return { canvas, input, click: (button) => { canvas.dispatchEvent(ev('mousedown', { button })); win.dispatchEvent(ev('mouseup', { button })); } };
}

test('a key pressed and let go between two polls still counts, once', () => {
  const { input } = rig();
  key('KeyE', true); key('KeyE', false);
  assert.ok(input.buttons() & BTN.INTERACT, 'the tap was lost: nothing was down by the time anyone looked');
  assert.equal(input.buttons(), 0, 'and it is spent: one tick, not a held key');
  key('Space', true); key('Space', false); key('KeyX', true); key('KeyX', false);
  assert.equal(input.buttons(), BTN.JUMP | BTN.SWAP, 'the same goes for a hop and for the swap key');
});

test('a held key reads as down on every poll, and up as soon as it is let go', () => {
  const { input } = rig();
  key('KeyE', true);
  for (let i = 0; i < 3; i++) assert.equal(input.buttons(), BTN.INTERACT);
  key('KeyE', false);
  assert.equal(input.buttons(), 0);
});

test('a click that came and went still lands; the click that captures the pointer is not also a blow', () => {
  const { input, click } = rig();
  click(2);
  assert.equal(input.buttons(), BTN.PAINT, 'a quick right click still paints for a tick');
  assert.equal(input.buttons(), 0);
  input.wantLock = true; input.locked = false; // third person, pointer not yet captured
  click(0);
  assert.equal(input.buttons(), 0, 'the click that takes the pointer swings at nothing');
  input.locked = true;
  click(0);
  assert.equal(input.buttons(), BTN.ATTACK);
  assert.equal(input.buttons(), 0);
});

test('a key struck while typing, or polled away behind a menu, is not saved up for the game', () => {
  const { input } = rig();
  input.enabled = false; // a text field has the keyboard
  key('KeyE', true); key('KeyE', false);
  assert.equal(input.buttons(), 0);
  input.enabled = true;
  assert.equal(input.buttons(), 0, 'nothing typed into the chat turns into a press afterwards');
  key('KeyE', true); key('KeyE', false);
  input.buttons(); // the director polls on every tick and throws the answer away while a card is up
  assert.equal(input.buttons(), 0, 'a key struck behind the card is not played when the card closes');
});

test('tap instead of hold: a tap that fits between two frames still starts the coat', () => {
  const { input, click } = rig();
  const latch = new HoldLatch();
  click(2);
  assert.equal(latch.apply(input.buttons(), 0, false, DT), BTN.PAINT, 'the one tick of the tap is the edge the latch needs');
  assert.equal(latch.apply(input.buttons(), 0, true, DT), BTN.PAINT, 'and it keeps the brush down with nothing held');
});

test('a button that has the keyboard keeps the keys that work it, and at the campfire Tab walks the buttons', () => {
  // a window of its own: the readers the other tests left listening on the shared one would answer too
  const own = globalThis.window = new EventTarget();
  const input = new Input(new EventTarget(), {});
  globalThis.window = win;
  const acts = [];
  input.onAction = (a) => acts.push(a);
  const button = { tagName: 'BUTTON', closest: (sel) => (sel.includes('button') ? button : null) };
  const ground = { tagName: 'BODY', closest: () => null };
  /** Press and release a key with the focus on `target`; true if the browser was told to ignore it. */
  const press = (code, target) => {
    let kept = false;
    for (const type of ['keydown', 'keyup']) {
      const e = new Event(type, { cancelable: true });
      Object.defineProperty(e, 'code', { value: code });
      Object.defineProperty(e, 'target', { value: target });
      own.dispatchEvent(e);
      kept = kept || e.defaultPrevented;
    }
    return kept;
  };

  assert.equal(press('Space', button), false, 'Space on a focused button is left to press that button');
  assert.equal(input.buttons(), 0, 'and is not also a jump');
  assert.equal(press('Enter', button), false);
  assert.deepEqual(acts, [], 'Enter on a focused button presses it: it does not open the chat as well');
  assert.equal(press('Space', ground), true, 'with no control focused, Space is the game\'s');
  assert.equal(input.buttons(), BTN.JUMP);
  press('KeyE', button);
  assert.equal(input.buttons(), BTN.INTERACT, 'a key that means nothing to a button still plays, focus or no focus');

  assert.equal(press('Tab', ground), true, 'on the trail Tab is the map key, and the browser does not get it');
  assert.deepEqual(acts.filter((a) => a === 'map'), ['map']);
  input.tabWalks = true; // the campfire: votes and poll are buttons on the screen
  assert.equal(press('Tab', ground), false, 'at the campfire Tab is the browser\'s, or the vote buttons could not be reached without a mouse');
  assert.deepEqual(acts.filter((a) => a === 'map'), ['map'], 'and it does not unfold the map');
});
