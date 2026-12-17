import { afterEach, describe, expect, it } from 'vitest';
import { fovForAspect, localPoint, planStage, setStageSideways, setStageTurn, stageDelta, stageSideways, stageTurn } from './device';

/** An element as the browser reports it: its box in window pixels. */
function box(left: number, top: number, width: number, height: number): Element {
  return { getBoundingClientRect: () => ({ left, top, right: left + width, bottom: top + height, width, height }) } as unknown as Element;
}

afterEach(() => {
  setStageSideways(false);
});

describe('stage coordinates', () => {
  it('reads a window point as the element sees it while the stage is upright', () => {
    expect(localPoint(box(40, 20, 300, 200), 100, 50)).toEqual({ x: 60, y: 30 });
    expect(stageDelta(5, -3)).toEqual({ x: 5, y: -3 });
  });

  it('turns points and movements with the stage', () => {
    expect(setStageSideways(true)).toBe(true);
    expect(setStageSideways(true)).toBe(false);
    expect(stageSideways()).toBe(true);
    // An 844 x 390 stage turned a quarter turn clockwise in a 390 x 844 window: the browser
    // reports its box with the sides swapped. The stage's top left is the window's top right.
    const stage = box(0, 0, 390, 844);
    expect(localPoint(stage, 390, 0)).toEqual({ x: 0, y: 0 });
    // Its bottom right is the window's bottom left.
    expect(localPoint(stage, 0, 844)).toEqual({ x: 844, y: 390 });
    // A point 100 px down the window's left edge is 100 px along the stage's bottom edge.
    expect(localPoint(stage, 0, 100)).toEqual({ x: 100, y: 390 });
    // Down the glass is to the right on the stage; to the right on the glass is up the stage.
    expect(stageDelta(4, 10)).toEqual({ x: 10, y: -4 });
    expect(stageDelta(-7, -2)).toEqual({ x: -2, y: 7 });
  });

  it('turns points and movements the other way for a phone held with its top to the right', () => {
    expect(setStageTurn(-1)).toBe(true);
    expect(setStageTurn(-1)).toBe(false);
    expect(stageTurn()).toBe(-1);
    expect(stageSideways()).toBe(true);
    // Turned anticlockwise, the stage's top left is the window's bottom left...
    const stage = box(0, 0, 390, 844);
    expect(localPoint(stage, 0, 844)).toEqual({ x: 0, y: 0 });
    // ...and its bottom right is the window's top right.
    expect(localPoint(stage, 390, 0)).toEqual({ x: 844, y: 390 });
    // A point 100 px up from the window's bottom right is 100 px along the stage's bottom edge.
    expect(localPoint(stage, 390, 744)).toEqual({ x: 100, y: 390 });
    // Up the glass is to the right on the stage; to the right on the glass is down the stage.
    expect(stageDelta(4, -10)).toEqual({ x: 10, y: 4 });
    expect(stageDelta(-7, 2)).toEqual({ x: -2, y: -7 });
    // From one turn straight to the other, and back to none.
    expect(setStageTurn(1)).toBe(true);
    expect(stageDelta(4, 10)).toEqual({ x: 10, y: -4 });
    expect(setStageTurn(0)).toBe(true);
    expect(stageSideways()).toBe(false);
  });

  it('measures inside an element on a stage turned anticlockwise', () => {
    setStageTurn(-1);
    // The same 200 x 100 panel, 50 px along and 30 px down the stage. On the glass (window 844
    // tall) it covers x from 30 to 130, y from 844 - 50 - 200 to 844 - 50.
    const panel = box(30, 594, 100, 200);
    expect(localPoint(panel, 30, 794)).toEqual({ x: 0, y: 0 });
    expect(localPoint(panel, 130, 594)).toEqual({ x: 200, y: 100 });
  });

  it('measures inside an element that does not start at the stage corner', () => {
    setStageSideways(true);
    // A 200 x 100 panel whose top left is 50 px along and 30 px down the stage. On the glass
    // (window 390 wide) it covers x from 390 - 30 - 100 to 390 - 30, y from 50 to 250.
    const panel = box(260, 50, 100, 200);
    expect(localPoint(panel, 360, 50)).toEqual({ x: 0, y: 0 });
    expect(localPoint(panel, 260, 250)).toEqual({ x: 200, y: 100 });
  });

  it('writes into the point it is given', () => {
    const out = { x: 0, y: 0 };
    expect(localPoint(box(0, 0, 10, 10), 3, 4, out)).toBe(out);
    expect(stageDelta(1, 2, out)).toBe(out);
    expect(out).toEqual({ x: 1, y: 2 });
  });
});

describe('how the game sits on a phone held upright', () => {
  it('asks a phone held upright to turn, and plays a wide window as it is', () => {
    expect(planStage('auto', true, true)).toEqual({ turn: 0, ask: true, choice: 'auto' });
    expect(planStage('auto', false, true)).toEqual({ turn: 0, ask: false, choice: 'auto' });
  });

  it('turns the game for a screen that will not rotate, whichever way the phone is held', () => {
    expect(planStage('left', true, true)).toEqual({ turn: 1, ask: false, choice: 'left' });
    expect(planStage('right', true, true)).toEqual({ turn: -1, ask: false, choice: 'right' });
  });

  it('forgets the turn once the page has rotated by itself, so the phone is asked again next time', () => {
    expect(planStage('left', false, true)).toEqual({ turn: 0, ask: false, choice: 'auto' });
    expect(planStage('right', false, true)).toEqual({ turn: 0, ask: false, choice: 'auto' });
  });

  it('plays upright when that was chosen, and never asks a tablet', () => {
    expect(planStage('upright', true, true)).toEqual({ turn: 0, ask: false, choice: 'upright' });
    expect(planStage('auto', true, false)).toEqual({ turn: 0, ask: false, choice: 'auto' });
    // A tablet's turn is only ever chosen in Settings, so it is kept.
    expect(planStage('left', false, false)).toEqual({ turn: 0, ask: false, choice: 'left' });
    expect(planStage('left', true, false)).toEqual({ turn: 1, ask: false, choice: 'left' });
  });
});

describe('field of view on a narrow screen', () => {
  const horizontal = (vertical: number, aspect: number) => (2 * Math.atan(Math.tan((vertical * Math.PI) / 360) * aspect) * 180) / Math.PI;

  it('leaves a wide view alone', () => {
    expect(fovForAspect(70, 16 / 9)).toBe(70);
    expect(fovForAspect(70, 4 / 3)).toBe(70);
    expect(fovForAspect(55, 844 / 390)).toBe(55);
  });

  it('widens an upright view until it shows enough to the sides', () => {
    const phone = fovForAspect(70, 390 / 844);
    expect(phone).toBeGreaterThan(70);
    expect(horizontal(phone, 390 / 844)).toBeCloseTo(58, 5);
    // A tablet held upright already shows nearly enough.
    const tablet = fovForAspect(70, 3 / 4);
    expect(tablet).toBeGreaterThanOrEqual(70);
    expect(tablet).toBeLessThan(76);
  });

  it('never goes past a fisheye and survives a view with no size', () => {
    expect(fovForAspect(70, 0.2)).toBe(110);
    expect(fovForAspect(70, 0)).toBe(70);
    expect(fovForAspect(70, Number.NaN)).toBe(70);
  });

  it('changes smoothly as the screen narrows', () => {
    let last = 0;
    for (let aspect = 2; aspect >= 0.4; aspect -= 0.05) {
      const f = fovForAspect(70, aspect);
      expect(f).toBeGreaterThanOrEqual(last);
      last = f;
    }
  });
});
