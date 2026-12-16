import { afterEach, describe, expect, it } from 'vitest';
import { fovForAspect, localPoint, setStageSideways, stageDelta, stageSideways } from './device';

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
