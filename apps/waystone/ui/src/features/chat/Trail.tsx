// The trail: an answer's route drawn as stones on a path.
//
// One stone per stage, sized by the tier of the model that ran it (pebble < cobble <
// boulder < summit). A stone carries its checks: a tick when content checks passed, a cross
// when one failed, nothing when nothing was checkable. The path steps up each time the
// task was handed to another model. The plan not yet reached is drawn in outline.

import type { Tier } from '../../api/types';
import type { Stone, StoneState } from '../../state/route';

/** Stone silhouettes in a unit box (x right, y down), scaled to each tier's size. */
const SHAPES: Record<Exclude<Tier, 'tool'>, string> = {
  pebble: 'M0.04 0.60C0.04 0.24 0.26 0.04 0.54 0.04C0.80 0.04 0.97 0.26 0.97 0.56C0.97 0.84 0.78 0.97 0.48 0.97C0.20 0.97 0.04 0.88 0.04 0.60Z',
  cobble: 'M0.03 0.66C0.01 0.36 0.16 0.08 0.44 0.04C0.70 0.00 0.90 0.16 0.96 0.44C1.00 0.70 0.90 0.92 0.62 0.96C0.34 1.00 0.06 0.94 0.03 0.66Z',
  boulder: 'M0.02 0.74C0.00 0.50 0.08 0.24 0.26 0.12C0.42 0.02 0.62 0.00 0.76 0.10C0.92 0.22 1.00 0.46 0.98 0.72C0.97 0.90 0.86 0.97 0.52 0.97C0.18 0.97 0.04 0.92 0.02 0.74Z',
  summit: 'M0.02 0.80C0.02 0.62 0.14 0.44 0.24 0.30C0.32 0.18 0.38 0.03 0.50 0.03C0.62 0.03 0.68 0.20 0.76 0.32C0.86 0.46 0.98 0.62 0.98 0.80C0.98 0.93 0.84 0.97 0.50 0.97C0.16 0.97 0.02 0.93 0.02 0.80Z',
};

/** Width and height of each tier's stone at scale 1, in px. */
const SIZES: Record<Exclude<Tier, 'tool'>, [number, number]> = {
  pebble: [14, 11],
  cobble: [18, 14],
  boulder: [23, 18],
  summit: [26, 25],
};

function shapeTier(tier: Tier): Exclude<Tier, 'tool'> {
  return tier === 'tool' ? 'pebble' : tier;
}

/** Scale a unit-box path to a w×h box at (x, y). */
function scalePath(path: string, x: number, y: number, w: number, h: number): string {
  let isX = true;
  return path.replace(/-?\d*\.?\d+/g, (token) => {
    const value = Number(token);
    const out = isX ? x + value * w : y + value * h;
    isX = !isX;
    return String(Math.round(out * 100) / 100);
  });
}

const STATE_TEXT: Record<StoneState, string> = {
  passed: 'checks passed',
  failed: 'a check failed',
  plain: 'nothing checkable',
  skipped: 'could not run',
  stopped: 'stopped',
  running: 'working now',
  planned: 'in the plan, not reached',
};

export function stoneTitle(stone: Stone): string {
  const attempt = stone.repair ? ', corrected attempt' : '';
  return `${stone.name}${attempt}: ${STATE_TEXT[stone.state]}`;
}

interface Placed {
  stone: Stone;
  x: number;
  base: number;
  w: number;
  h: number;
}

export interface TrailLayout {
  width: number;
  height: number;
  placed: Placed[];
  /** The dotted ground line the stones stand on, with its steps. */
  path: string;
}

/** Positions for a row of stones. Pure: the same stones always give the same drawing. */
export function layoutTrail(stones: Stone[], scale = 1): TrailLayout {
  const pad = 3 * scale;
  const gap = 9 * scale;
  const repairGap = 5 * scale;
  const step = 5 * scale;
  const lead = 6 * scale;
  const maxLevel = stones.reduce((max, stone) => Math.max(max, stone.level), 0);
  const tallest = stones.reduce((max, stone) => Math.max(max, SIZES[shapeTier(stone.tier)][1] * scale + stone.level * step), SIZES.pebble[1] * scale);
  const height = Math.ceil(Math.max(tallest, maxLevel * step + SIZES.pebble[1] * scale) + pad * 2);
  const ground = height - pad;

  const placed: Placed[] = [];
  let x = pad + lead;
  let d = `M${pad} ${ground}`;
  let previousBase = ground;
  stones.forEach((stone, i) => {
    const [bw, bh] = SIZES[shapeTier(stone.tier)];
    const w = bw * scale;
    const h = bh * scale;
    const base = ground - stone.level * step;
    if (i > 0) {
      const g = stone.repair ? repairGap : gap;
      if (base !== previousBase) {
        // A step up: the path rises in the middle of the gap.
        const mid = x + g / 2;
        d += ` L${round(mid - step * 0.5)} ${round(previousBase)} L${round(mid + step * 0.5)} ${round(base)}`;
      }
      x += g;
    }
    placed.push({ stone, x, base, w, h });
    x += w;
    previousBase = base;
  });
  const width = Math.ceil(x + lead + pad);
  d += ` L${round(width - pad)} ${round(previousBase)}`;
  return { width, height, placed, path: d };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function Mark({ state, cx, cy, size }: { state: StoneState; cx: number; cy: number; size: number }) {
  const s = size;
  if (state === 'passed') {
    return <path className="stone__mark stone__mark--draw" d={`M${round(cx - s * 0.5)} ${round(cy + s * 0.02)} L${round(cx - s * 0.12)} ${round(cy + s * 0.38)} L${round(cx + s * 0.52)} ${round(cy - s * 0.36)}`} pathLength={1} />;
  }
  if (state === 'failed') {
    return (
      <path
        className="stone__mark stone__mark--draw"
        d={`M${round(cx - s * 0.36)} ${round(cy - s * 0.36)} L${round(cx + s * 0.36)} ${round(cy + s * 0.36)} M${round(cx + s * 0.36)} ${round(cy - s * 0.36)} L${round(cx - s * 0.36)} ${round(cy + s * 0.36)}`}
        pathLength={1}
      />
    );
  }
  if (state === 'stopped') {
    return <rect className="stone__stop" x={round(cx - s * 0.3)} y={round(cy - s * 0.3)} width={round(s * 0.6)} height={round(s * 0.6)} rx={0.8} />;
  }
  return null;
}

export interface TrailSvgProps {
  stones: Stone[];
  /** 1 for the quiet line under an answer; larger in the route card. */
  scale?: number;
  /** Read out as the image's description. Leave empty when the text next to it says the same. */
  label?: string;
  className?: string;
}

export function TrailSvg({ stones, scale = 1, label, className }: TrailSvgProps) {
  const layout = layoutTrail(stones, scale);
  return (
    <svg
      className={`trailsvg${className ? ` ${className}` : ''}`}
      width={layout.width}
      height={layout.height}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      role={label ? 'img' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <path className="trailsvg__path" d={layout.path} />
      {layout.placed.map(({ stone, x, base, w, h }) => {
        const tier = shapeTier(stone.tier);
        // The mark sits a little below the middle, where the stone is widest.
        const cx = x + w * 0.5;
        const cy = base - h * (tier === 'summit' ? 0.36 : 0.46);
        const markSize = Math.min(w, h) * (tier === 'summit' ? 0.42 : 0.5);
        return (
          <g key={stone.key} className={`stone stone--${stone.state}${stone.withdrawn ? ' stone--withdrawn' : ''}${stone.answered ? ' stone--answered' : ''}`} style={{ transformOrigin: `${round(cx)}px ${round(base)}px` }}>
            <title>{stoneTitle(stone)}</title>
            <path className="stone__body" d={scalePath(SHAPES[tier], x, base - h, w, h)} />
            <Mark state={stone.state} cx={cx} cy={cy} size={markSize} />
          </g>
        );
      })}
    </svg>
  );
}

/** A single stone, used as the glyph for a model tier (model cards, stage rows, the chrome). */
export function StoneGlyph({ tier, state = 'plain', scale = 1, title }: { tier: Tier; state?: StoneState; scale?: number; title?: string }) {
  const t = shapeTier(tier);
  const [bw, bh] = SIZES[t];
  const w = bw * scale;
  const h = bh * scale;
  const pad = 1.5;
  return (
    <svg className="stoneglyph" width={Math.ceil(w + pad * 2)} height={Math.ceil(h + pad * 2)} viewBox={`0 0 ${Math.ceil(w + pad * 2)} ${Math.ceil(h + pad * 2)}`} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} focusable="false">
      <g className={`stone stone--${state} stone--static`}>
        <path className="stone__body" d={scalePath(SHAPES[t], pad, pad, w, h)} />
        <Mark state={state} cx={pad + w * 0.5} cy={pad + h * (t === 'summit' ? 0.64 : 0.54)} size={Math.min(w, h) * (t === 'summit' ? 0.42 : 0.5)} />
      </g>
    </svg>
  );
}

/** The four tiers side by side, smallest to largest: the family at a glance. */
export function TierScale({ highlight }: { highlight?: Tier }) {
  const tiers: Exclude<Tier, 'tool'>[] = ['pebble', 'cobble', 'boulder', 'summit'];
  return (
    <span className="tierscale" aria-hidden>
      {tiers.map((tier) => (
        <span key={tier} className={`tierscale__item${highlight === tier ? ' tierscale__item--on' : ''}`}>
          <StoneGlyph tier={tier} scale={1.15} />
        </span>
      ))}
    </span>
  );
}

/** The Waystone mark: three stacked stones, a waymark. */
export function Waymark({ size = 28 }: { size?: number }) {
  return (
    <svg className="waymark" width={size} height={size} viewBox="0 0 32 32" aria-hidden focusable="false">
      <path className="waymark__base" d="M4.5 25.4c0-2.5 2.9-4 11.6-4s11.4 1.6 11.4 3.9c0 1.8-2.9 2.7-11.5 2.7S4.5 27.1 4.5 25.4Z" />
      <path className="waymark__mid" d="M8.4 17c0-2.4 2.6-3.9 7.8-3.9s7.6 1.5 7.6 3.8c0 1.9-2.3 3-7.7 3S8.4 18.8 8.4 17Z" />
      <path className="waymark__top" d="M11.6 9c0-2.6 1.8-4.8 4.7-4.8s4.4 2.2 4.4 4.6c0 1.9-1.7 2.9-4.6 2.9S11.6 10.7 11.6 9Z" />
    </svg>
  );
}
