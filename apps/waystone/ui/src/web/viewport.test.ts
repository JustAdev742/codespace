import { describe, expect, it } from 'vitest';
import { viewportMetrics } from './viewport';

// An iPhone 14 Pro in portrait: 844 CSS pixels tall in Safari's standalone mode.
const LAYOUT = 844;

describe('viewport: the on-screen keyboard', () => {
  it('uses the whole page when nothing covers it', () => {
    expect(viewportMetrics(LAYOUT, LAYOUT, { height: 844, offsetTop: 0, scale: 1 })).toEqual({ height: 844, top: 0, hiddenBelow: 0, keyboard: false });
  });

  it('shrinks to what is visible above the keyboard (Safari pans instead of resizing)', () => {
    // The keyboard takes 336 pixels and Safari has scrolled the visible part down by 120.
    expect(viewportMetrics(LAYOUT, LAYOUT, { height: 508, offsetTop: 120, scale: 1 })).toEqual({ height: 508, top: 120, hiddenBelow: 216, keyboard: true });
    expect(viewportMetrics(LAYOUT, LAYOUT, { height: 508, offsetTop: 0, scale: 1 })).toEqual({ height: 508, top: 0, hiddenBelow: 336, keyboard: true });
  });

  it('tells a keyboard from a toolbar collapsing', () => {
    expect(viewportMetrics(LAYOUT, LAYOUT, { height: 790, offsetTop: 0, scale: 1 }).keyboard).toBe(false);
  });

  it('notices the keyboard where the browser shrinks the page itself (Chrome on Android)', () => {
    // The page is now as short as what is visible; the tallest height seen says it was taller.
    expect(viewportMetrics(508, LAYOUT, { height: 508, offsetTop: 0, scale: 1 })).toEqual({ height: 508, top: 0, hiddenBelow: 0, keyboard: true });
  });

  it('leaves a pinch-zoomed page alone', () => {
    expect(viewportMetrics(LAYOUT, LAYOUT, { height: 300, offsetTop: 200, scale: 2 })).toEqual({ height: LAYOUT, top: 0, hiddenBelow: 0, keyboard: false });
  });

  it('works without a visual viewport', () => {
    expect(viewportMetrics(LAYOUT, 0, null)).toEqual({ height: LAYOUT, top: 0, hiddenBelow: 0, keyboard: false });
  });
});
