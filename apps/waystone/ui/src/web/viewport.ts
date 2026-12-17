// The on-screen keyboard. Safari on the iPhone does not shrink the page when the keyboard opens:
// it pans the visible part (the visual viewport) instead, which can leave the composer behind the
// keyboard or scroll the top bar away. The app is sized to the visible part, so the composer
// sits right above the keyboard, and the bottom navigation steps aside while it is open.

export interface VisualViewportLike {
  height: number;
  offsetTop: number;
  scale: number;
}

export interface ViewportMetrics {
  /** Height of what is visible, in CSS pixels. */
  height: number;
  /** How far the visible part is scrolled down within the page. */
  top: number;
  /** Page height hidden below the visible part (the keyboard, mostly). */
  hiddenBelow: number;
  /** The on-screen keyboard is open (as far as a page can tell). */
  keyboard: boolean;
}

/** Below this much lost height, it is a toolbar collapsing, not a keyboard. */
const KEYBOARD_MIN_PX = 150;

/**
 * `layoutHeight` is the page's own height, `tallest` the tallest visible height seen in this
 * orientation (Chrome on Android shrinks the page itself with the keyboard, Safari does not).
 * While the page is pinch-zoomed nothing is resized: the person is looking closer, not typing.
 */
export function viewportMetrics(layoutHeight: number, tallest: number, vv: VisualViewportLike | null): ViewportMetrics {
  if (!vv || Math.abs(vv.scale - 1) > 0.01) return { height: layoutHeight, top: 0, hiddenBelow: 0, keyboard: false };
  const height = Math.min(vv.height, layoutHeight);
  const top = Math.max(0, Math.min(vv.offsetTop, layoutHeight - height));
  const hiddenBelow = Math.max(0, layoutHeight - height - top);
  const keyboard = Math.max(layoutHeight, tallest) - height >= KEYBOARD_MIN_PX;
  return { height, top, hiddenBelow, keyboard };
}

/** Scrolling lists that follow their end (a conversation's messages). */
const PINNED_LISTS = '.thread';

/** Keep `--vvh`, `--vvt`, `--vvb` and `html[data-keyboard]` in step with the visible area. */
export function trackViewport(win: Window = window): () => void {
  const root = win.document.documentElement;
  const vv = win.visualViewport;
  let tallest = 0;
  let width = win.innerWidth;
  let frame = 0;

  const apply = () => {
    frame = 0;
    if (win.innerWidth !== width) {
      // Turned around: what was tall before says nothing now.
      width = win.innerWidth;
      tallest = 0;
    }
    const layout = root.clientHeight || win.innerHeight;
    const metrics = viewportMetrics(layout, tallest, vv ? { height: vv.height, offsetTop: vv.offsetTop, scale: vv.scale } : null);
    if (!metrics.keyboard) tallest = Math.max(tallest, metrics.height);
    // A conversation that showed its newest lines keeps showing them when the keyboard takes
    // the lower part of the screen.
    const atEnd = Array.from(root.querySelectorAll<HTMLElement>(PINNED_LISTS)).filter((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 96);
    root.style.setProperty('--vvh', `${Math.round(metrics.height)}px`);
    root.style.setProperty('--vvt', `${Math.round(metrics.top)}px`);
    root.style.setProperty('--vvb', `${Math.round(metrics.hiddenBelow)}px`);
    if (metrics.keyboard) root.setAttribute('data-keyboard', '');
    else root.removeAttribute('data-keyboard');
    for (const el of atEnd) el.scrollTop = el.scrollHeight;
  };
  const schedule = () => {
    if (!frame) frame = win.requestAnimationFrame(apply);
  };

  vv?.addEventListener('resize', schedule);
  vv?.addEventListener('scroll', schedule);
  win.addEventListener('resize', schedule);
  win.addEventListener('orientationchange', schedule);
  apply();
  return () => {
    vv?.removeEventListener('resize', schedule);
    vv?.removeEventListener('scroll', schedule);
    win.removeEventListener('resize', schedule);
    win.removeEventListener('orientationchange', schedule);
    if (frame) win.cancelAnimationFrame(frame);
  };
}
