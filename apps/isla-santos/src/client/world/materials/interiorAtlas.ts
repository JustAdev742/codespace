/**
 * The interior atlas: what is seen through shop windows and lobby glass. Three kinds of picture,
 * all drawn on one canvas at start-up (no downloads, nothing copied from anywhere):
 *
 *   back modules     a 1.1 m wide, 2.2 m tall bay of the shop's back wall: shelves of goods,
 *                    drink coolers, clothes rails, bookcases, a counter under menu boards, lift
 *                    doors... The facade shader lines them up along the back wall of the room.
 *   display modules  one thing standing in the window, with transparency: a mannequin, a plant,
 *                    a stack of goods, a table with stools, a reception desk.
 *   decals           what hangs on the glass itself: neon signs and posters.
 *
 * shopTable() says which modules a shop uses. It is indexed by the shop's sign number, so a
 * shop whose sign says "Bakery" shows bread and a counter. Rows past the signs are the lobbies
 * (offices, hotels, banks), which have no sign.
 *
 * shopTable() and the layout constants are pure; createInteriorAtlas() needs a canvas.
 */
import * as THREE from 'three';
import { Rng } from '../../../shared/math/rng';
import { SIGN_COUNT, signSpec, signTrade } from './signAtlas';

/** Back modules: BACK_COLS × BACK_ROWS cells of MODULE_W × MODULE_H pixels (at scale 1), from the top of the atlas. */
export const BACK_COLS = 16;
export const BACK_ROWS = 4;
/** Display modules: the same cell size, under the back modules. */
export const DISPLAY_COLS = 16;
export const DISPLAY_ROWS = 2;
/** Decals: DECAL_COLS × DECAL_ROWS cells twice as wide as tall, under the display modules. */
export const DECAL_COLS = 8;
export const DECAL_ROWS = 4;
export const MODULE_W = 128;
export const MODULE_H = 256;
export const ATLAS_W = BACK_COLS * MODULE_W;
export const ATLAS_H = (BACK_ROWS + DISPLAY_ROWS) * MODULE_H + DECAL_ROWS * (MODULE_H / 2);
/** Size of a module in the world (m). */
export const MODULE_M: readonly [number, number] = [1.1, 2.2];

/** Variants drawn of every back, display and decal drawer. */
const VARIANTS = 4;

const BACK = ['goods', 'bottles', 'boxes', 'cooler', 'bins', 'counter', 'barback', 'rail', 'spines', 'pegboard', 'screens', 'washers', 'frames', 'booth', 'lifts', 'feature'] as const;
const DISPLAY = ['mannequin', 'plant', 'stack', 'table', 'barrel', 'plinth', 'bike', 'desk'] as const;
const DECAL = ['open', 'abierto', 'glyph', 'word', 'sale', 'bill', 'hours', 'notice'] as const;
/** Drawers per kind of picture; a table entry is drawer + drawers · variant. */
export const BACK_DRAWERS = BACK.length;
export const DISPLAY_DRAWERS = DISPLAY.length;
export const DECAL_DRAWERS = DECAL.length;
type Back = (typeof BACK)[number];
type Display = (typeof DISPLAY)[number];
type Decal = (typeof DECAL)[number];

/** Floors of the room (the shader draws them). */
export const FLOOR = { Tile: 0, Wood: 1, Check: 2, Concrete: 3, Marble: 4 } as const;

interface Category {
  /** Four bays of back wall the shop mixes. */
  back: readonly [Back, Back, Back, Back];
  /** Things in the window; 'none' leaves the slot empty. */
  display: readonly (Display | 'none')[];
  floor: number;
  /** Colour of the lamps: 0 cool white, 1 warm. */
  warm: number;
  /** Neon on the glass, if any, and how often a shop of this kind has one. */
  neon: readonly Decal[];
  neonShare: number;
}

const C = (back: Category['back'], display: Category['display'], floor: number, warm: number, neon: readonly Decal[] = ['open', 'abierto'], neonShare = 0.5): Category => ({
  back, display, floor, warm, neon, neonShare,
});

export const CATEGORIES = {
  grocery: C(['goods', 'goods', 'cooler', 'bins'], ['stack', 'barrel', 'none'], FLOOR.Tile, 0.25, ['open', 'abierto', 'word'], 0.6),
  liquor: C(['bottles', 'bottles', 'cooler', 'bottles'], ['barrel', 'stack', 'none'], FLOOR.Wood, 0.75, ['open', 'glyph', 'word'], 0.8),
  pharmacy: C(['boxes', 'boxes', 'counter', 'boxes'], ['stack', 'plant', 'none'], FLOOR.Tile, 0.05, ['open', 'glyph'], 0.5),
  bakery: C(['bins', 'counter', 'bins', 'counter'], ['plinth', 'table', 'none'], FLOOR.Check, 0.85, ['open', 'abierto', 'glyph'], 0.5),
  cafe: C(['counter', 'barback', 'frames', 'counter'], ['table', 'plant', 'table'], FLOOR.Wood, 0.9, ['open', 'glyph', 'word'], 0.7),
  restaurant: C(['booth', 'barback', 'booth', 'counter'], ['table', 'plant', 'table'], FLOOR.Check, 0.85, ['open', 'abierto', 'glyph', 'word'], 0.8),
  bar: C(['barback', 'barback', 'booth', 'frames'], ['table', 'barrel', 'none'], FLOOR.Wood, 1, ['glyph', 'word', 'open'], 0.95),
  clothing: C(['rail', 'rail', 'boxes', 'rail'], ['mannequin', 'mannequin', 'none'], FLOOR.Wood, 0.6, ['open'], 0.2),
  books: C(['spines', 'spines', 'spines', 'frames'], ['stack', 'plant', 'none'], FLOOR.Wood, 0.8, ['open'], 0.25),
  music: C(['spines', 'frames', 'pegboard', 'spines'], ['plinth', 'stack', 'none'], FLOOR.Concrete, 0.6, ['open', 'glyph', 'word'], 0.6),
  hardware: C(['pegboard', 'boxes', 'pegboard', 'goods'], ['stack', 'barrel', 'none'], FLOOR.Concrete, 0.2, ['open', 'abierto'], 0.4),
  electronics: C(['screens', 'boxes', 'screens', 'counter'], ['stack', 'plinth', 'none'], FLOOR.Tile, 0.1, ['open', 'word'], 0.6),
  laundry: C(['washers', 'washers', 'washers', 'frames'], ['plant', 'none', 'none'], FLOOR.Check, 0.15, ['open', 'abierto', 'word'], 0.7),
  barber: C(['barback', 'barback', 'frames', 'barback'], ['plant', 'none', 'none'], FLOOR.Check, 0.5, ['open', 'glyph'], 0.7),
  arcade: C(['screens', 'screens', 'screens', 'frames'], ['none', 'stack', 'none'], FLOOR.Concrete, 0.45, ['glyph', 'word', 'open'], 0.95),
  gallery: C(['frames', 'frames', 'frames', 'frames'], ['plinth', 'plant', 'none'], FLOOR.Concrete, 0.5, ['open'], 0.1),
  florist: C(['bins', 'pegboard', 'bins', 'counter'], ['plant', 'plant', 'plant'], FLOOR.Concrete, 0.6, ['open', 'abierto'], 0.4),
  sports: C(['pegboard', 'rail', 'boxes', 'pegboard'], ['bike', 'mannequin', 'none'], FLOOR.Concrete, 0.4, ['open', 'word'], 0.4),
  studio: C(['frames', 'barback', 'frames', 'counter'], ['plant', 'plinth', 'none'], FLOOR.Wood, 0.6, ['open', 'glyph'], 0.5),
  office: C(['counter', 'frames', 'boxes', 'frames'], ['plant', 'none', 'none'], FLOOR.Tile, 0.3, ['open'], 0.25),
  // Lobbies (no sign): the rows after the signs in the table.
  lobby: C(['lifts', 'feature', 'lifts', 'frames'], ['desk', 'plant', 'none'], FLOOR.Marble, 0.5, [], 0),
  hotel: C(['feature', 'lifts', 'frames', 'barback'], ['desk', 'plant', 'table'], FLOOR.Marble, 0.9, [], 0),
  bank: C(['counter', 'feature', 'counter', 'lifts'], ['desk', 'plant', 'none'], FLOOR.Marble, 0.4, [], 0),
} as const satisfies Record<string, Category>;
export type CategoryId = keyof typeof CATEGORIES;

/** What kind of shop each trade on a sign is (every trade of the sign atlas is listed). */
export const TRADE_CATEGORY: Record<string, CategoryId> = {
  Coffee: 'cafe', Bakery: 'bakery', Taquería: 'restaurant', Bodega: 'grocery', Laundry: 'laundry', Pharmacy: 'pharmacy', Books: 'books',
  Records: 'music', Hardware: 'hardware', Barber: 'barber', Nails: 'barber', Tattoo: 'studio', Pawn: 'electronics', Liquor: 'liquor',
  Market: 'grocery', Deli: 'grocery', Pizza: 'restaurant', Noodles: 'restaurant', Ceviche: 'restaurant', Café: 'cafe', 'Surf Shop': 'sports',
  Bikes: 'sports', Tailor: 'clothing', Florist: 'florist', Optical: 'office', Dental: 'office', 'Phone Repair': 'electronics',
  Camera: 'electronics', Jewelers: 'gallery', Cigars: 'liquor', Gelato: 'bakery', 'Juice Bar': 'cafe', Gym: 'studio', Yoga: 'studio',
  Arcade: 'arcade', Comics: 'books', Vintage: 'clothing', Thrift: 'clothing', 'Pet Supply': 'grocery', 'Auto Parts': 'hardware',
  Travel: 'office', 'Dry Cleaners': 'laundry', 'Shoe Repair': 'clothing', 'Keys & Locks': 'hardware', Gallery: 'gallery', Tacos: 'restaurant',
  Burgers: 'restaurant', Grill: 'restaurant', Cantina: 'bar', Lounge: 'bar', Diner: 'restaurant', Donuts: 'bakery', 'Tea House': 'cafe',
  'Mini Mart': 'grocery', Electronics: 'electronics', Furniture: 'gallery', Fabrics: 'clothing', Botánica: 'florist', Panadería: 'bakery',
  Frutería: 'grocery', Lavandería: 'laundry', Farmacia: 'pharmacy', Librería: 'books', Ferretería: 'hardware', Heladería: 'bakery',
  'Bait & Tackle': 'sports', 'Dive Shop': 'sports', 'Print Shop': 'office',
};

/** What kind of shop a trade (a word on a sign) is. */
export function tradeCategory(trade: string): CategoryId {
  return TRADE_CATEGORY[trade] ?? 'office';
}

/** Table rows after the signs: the lobbies, picked by the shader from the ground floor use. */
export const LOBBY_ROWS: readonly CategoryId[] = ['lobby', 'lobby', 'lobby', 'hotel', 'bank', 'lobby', 'lobby', 'hotel'];
export const LOBBY_ROW0 = SIGN_COUNT;
export const TABLE_W = SIGN_COUNT + LOBBY_ROWS.length;
/**
 * Texel rows per shop: back modules; display modules; (floor, lamp warmth, neon decal, poster
 * decal); (the sign's background colour as sRGB, 255 where the shop paints its front in it).
 */
export const TABLE_H = 4;
/** Share of shops that paint their piers, riser and fascia in their sign's colour. */
const PAINTED_SHARE = 0.62;
/** "Nothing here" in the table. */
export const NONE = 255;

/**
 * The shop table as RGBA bytes, TABLE_W × TABLE_H: row 0 four back modules, row 1 four display
 * modules, row 2 floor kind, lamp warmth (0–255), neon decal and poster decal (NONE: none),
 * row 3 the shopfront's paint.
 */
export function shopTable(): Uint8Array {
  const out = new Uint8Array(TABLE_W * TABLE_H * 4);
  for (let i = 0; i < TABLE_W; i++) {
    const cat = CATEGORIES[i < SIGN_COUNT ? tradeCategory(signTrade(i)) : LOBBY_ROWS[i - SIGN_COUNT]!];
    const rng = new Rng(0x1a7e + i * 2654435761);
    for (let k = 0; k < 4; k++) {
      out[i * 4 + k] = BACK.indexOf(cat.back[k]!) + BACK.length * rng.int(0, VARIANTS - 1);
      const d = cat.display[k % cat.display.length]!;
      out[(TABLE_W + i) * 4 + k] = d === 'none' ? NONE : DISPLAY.indexOf(d) + DISPLAY.length * rng.int(0, VARIANTS - 1);
    }
    const o = (2 * TABLE_W + i) * 4;
    out[o] = cat.floor;
    out[o + 1] = Math.round(cat.warm * 255);
    out[o + 2] = cat.neon.length > 0 && rng.chance(cat.neonShare) ? DECAL.indexOf(rng.pick(cat.neon)) + DECAL.length * rng.int(0, VARIANTS - 1) : NONE;
    out[o + 3] = i < SIGN_COUNT && rng.chance(0.55) ? DECAL.indexOf(rng.pick(['sale', 'bill', 'hours', 'notice'] as const)) + DECAL.length * rng.int(0, VARIANTS - 1) : NONE;
    if (i < SIGN_COUNT) {
      const rgb = parseInt(signSpec(i).background.slice(1), 16);
      const p = (3 * TABLE_W + i) * 4;
      out[p] = rgb >> 16;
      out[p + 1] = (rgb >> 8) & 255;
      out[p + 2] = rgb & 255;
      out[p + 3] = rng.chance(PAINTED_SHARE) ? 255 : 0;
    }
  }
  return out;
}

/** Module index → its column and row in the back (or display) grid: index = drawer + drawers · variant. */
export function moduleCell(index: number, drawers: number, cols: number): [number, number] {
  const flat = (index % drawers) * VARIANTS + Math.floor(index / drawers);
  return [flat % cols, Math.floor(flat / cols)];
}

// ----------------------------------------------------------------------------------------
// Drawing. Every drawer works in a W × H box with the origin at its top left corner.
// ----------------------------------------------------------------------------------------

type G = CanvasRenderingContext2D;
const W = MODULE_W, H = MODULE_H;
/** Pixels per metre in a module. */
const PPM = H / MODULE_M[1];

const hsl = (h: number, s: number, l: number, a = 1): string => `hsla(${((h % 360) + 360) % 360},${Math.round(s * 100)}%,${Math.round(l * 100)}%,${a})`;
const box = (g: G, x: number, y: number, w: number, h: number, fill: string): void => {
  g.fillStyle = fill;
  g.fillRect(x, y, w, h);
};
function round(g: G, x: number, y: number, w: number, h: number, r: number, fill: string): void {
  g.fillStyle = fill;
  g.beginPath();
  g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
  g.fill();
}
function disc(g: G, x: number, y: number, r: number, fill: string): void {
  g.fillStyle = fill;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}
function poly(g: G, pts: number[], fill: string): void {
  g.fillStyle = fill;
  g.beginPath();
  g.moveTo(pts[0]!, pts[1]!);
  for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i]!, pts[i + 1]!);
  g.closePath();
  g.fill();
}
/** Soft light and shade over a finished back module: a wash from the ceiling lights, darker low down and at the sides. */
function lightBack(g: G): void {
  const v = g.createLinearGradient(0, 0, 0, H);
  v.addColorStop(0, 'rgba(255,250,235,0.16)');
  v.addColorStop(0.35, 'rgba(255,250,235,0)');
  v.addColorStop(1, 'rgba(0,0,0,0.3)');
  g.fillStyle = v;
  g.fillRect(0, 0, W, H);
}
const PRODUCT_HUES = [4, 18, 32, 46, 58, 96, 140, 172, 200, 214, 262, 300, 338];

/** A wall behind everything: paint, a skirting board. */
function wall(g: G, rng: Rng, hue: number, sat: number, light: number): void {
  box(g, 0, 0, W, H, hsl(hue, sat, light));
  box(g, 0, H - 9, W, 9, hsl(hue, sat * 0.6, light * 0.55));
  void rng;
}

/** A shelf unit: `rows` shelves between y0 and y1, each filled by `item` from left to right. */
function shelving(g: G, rng: Rng, y0: number, y1: number, rows: number, frame: string, item: (x: number, floorY: number, room: number) => number): void {
  const pitch = (y1 - y0) / rows;
  box(g, 3, y0 - 3, W - 6, y1 - y0 + 5, 'rgba(0,0,0,0.28)');
  for (let r = 0; r < rows; r++) {
    const floorY = y0 + (r + 1) * pitch - 3;
    let x = 6 + rng.range(0, 3);
    while (x < W - 10) x += item(x, floorY, pitch - 6) + rng.range(0.5, 2.5);
    box(g, 3, floorY, W - 6, 3, frame);
    box(g, 3, floorY + 3, W - 6, 1.5, 'rgba(0,0,0,0.35)');
  }
  box(g, 2, y0 - 4, 3, y1 - y0 + 6, frame);
  box(g, W - 5, y0 - 4, 3, y1 - y0 + 6, frame);
}

const BACK_DRAW: Record<Back, (g: G, rng: Rng) => void> = {
  // Packets, tins and cartons in every colour.
  goods(g, rng) {
    wall(g, rng, 40, 0.1, 0.8);
    const tall = rng.chance(0.5);
    shelving(g, rng, 14, H - 12, tall ? 5 : 6, '#d8d4c8', (x, y, room) => {
      const w = rng.range(7, 13), h = Math.min(room, rng.range(room * 0.55, room * 0.98));
      const hue = rng.pick(PRODUCT_HUES), n = rng.int(1, 3);
      for (let k = 0; k < n; k++) {
        const xx = x + k * (w + 0.5);
        if (xx + w > W - 6) return k * (w + 0.5);
        box(g, xx, y - h, w, h, hsl(hue, rng.range(0.55, 0.85), rng.range(0.42, 0.62)));
        box(g, xx, y - h * 0.62, w, h * 0.3, hsl(hue + 20, 0.25, 0.9, 0.85));
        box(g, xx, y - h, 1, h, 'rgba(0,0,0,0.22)');
      }
      return n * (w + 0.5);
    });
    lightBack(g);
  },
  // Bottles on glass shelves, lit from behind.
  bottles(g, rng) {
    const glow = g.createLinearGradient(0, 0, 0, H);
    glow.addColorStop(0, '#f1d9a4');
    glow.addColorStop(1, '#b5803f');
    box(g, 0, 0, W, H, '#3a2618');
    g.fillStyle = glow;
    g.fillRect(6, 10, W - 12, H - 60);
    shelving(g, rng, 12, H - 52, 5, 'rgba(255,255,255,0.75)', (x, y, room) => {
      const w = rng.range(5.5, 8), h = Math.min(room, rng.range(room * 0.7, room));
      const hue = rng.pick([28, 36, 44, 90, 120, 200, 350, 14]), light = rng.range(0.16, 0.5);
      round(g, x, y - h * 0.68, w, h * 0.68, 2, hsl(hue, 0.7, light, 0.92));
      box(g, x + w * 0.32, y - h, w * 0.36, h * 0.36, hsl(hue, 0.7, light, 0.92));
      box(g, x + w * 0.3, y - h, w * 0.4, 2.2, '#d9c070');
      box(g, x + 1, y - h * 0.5, w - 2, h * 0.24, 'rgba(245,238,220,0.85)');
      return w;
    });
    // Cupboards under the shelves.
    box(g, 4, H - 50, W - 8, 44, '#2b1c12');
    for (let k = 0; k < 3; k++) box(g, 8 + k * 38, H - 45, 34, 35, '#3b281a');
    lightBack(g);
  },
  // White cartons and neat rows: a pharmacy, a phone shop, a shoe wall.
  boxes(g, rng) {
    wall(g, rng, 205, 0.06, 0.9);
    const accent = rng.pick([205, 150, 350, 28]);
    shelving(g, rng, 34, H - 12, 6, '#eef0f0', (x, y, room) => {
      const w = rng.range(8, 16), h = Math.min(room, rng.range(room * 0.4, room * 0.92));
      const white = rng.chance(0.62);
      box(g, x, y - h, w, h, white ? hsl(accent, 0.05, rng.range(0.9, 0.97)) : hsl(accent + rng.range(-25, 25), 0.55, rng.range(0.45, 0.62)));
      box(g, x, y - h * 0.4, w, h * 0.16, hsl(accent, 0.6, 0.5, white ? 0.9 : 0.3));
      box(g, x, y - h, w, 1, 'rgba(0,0,0,0.12)');
      box(g, x + w - 1, y - h, 1, h, 'rgba(0,0,0,0.14)');
      return w;
    });
    // A lit header band over the shelves.
    box(g, 4, 8, W - 8, 20, hsl(accent, 0.55, 0.46));
    box(g, 12, 15, W - 40, 5, 'rgba(255,255,255,0.85)');
    lightBack(g);
  },
  // Drink coolers: glass doors, a bright inside, rows of bottles and cans.
  cooler(g, rng) {
    box(g, 0, 0, W, H, '#23272c');
    box(g, 0, 0, W, 22, hsl(rng.pick([205, 8, 150, 40]), 0.7, 0.42));
    box(g, 10, 7, W - 46, 7, 'rgba(255,255,255,0.9)');
    for (let d = 0; d < 2; d++) {
      const x0 = 5 + d * 60, w = 58;
      const inside = g.createLinearGradient(0, 26, 0, H - 14);
      inside.addColorStop(0, '#f4fbff');
      inside.addColorStop(1, '#c3d6e2');
      g.fillStyle = inside;
      g.fillRect(x0, 26, w, H - 40);
      for (let r = 0; r < 6; r++) {
        const y = 26 + (r + 1) * ((H - 44) / 6);
        const hue = rng.pick(PRODUCT_HUES), cans = rng.chance(0.4);
        for (let x = x0 + 3; x < x0 + w - 6; x += cans ? 6.5 : 7.5) {
          const h = cans ? 13 : rng.range(22, 27);
          round(g, x, y - h - 2, cans ? 5.5 : 6, h, 2, hsl(hue + rng.range(-8, 8), 0.72, rng.range(0.4, 0.56)));
          if (!cans) box(g, x + 1.6, y - h - 5, 2.8, 4, hsl(hue, 0.3, 0.85));
          box(g, x, y - h * 0.55 - 2, cans ? 5.5 : 6, h * 0.22, 'rgba(255,255,255,0.75)');
        }
        box(g, x0, y - 2, w, 2, '#aab6bd');
      }
      // Door frame, handle and a streak of reflection on the glass.
      g.strokeStyle = '#11151a';
      g.lineWidth = 3;
      g.strokeRect(x0, 26, w, H - 40);
      box(g, x0 + (d === 0 ? w - 7 : 4), H * 0.5 - 16, 2.5, 32, '#c9d0d4');
      poly(g, [x0 + 8, 30, x0 + 20, 30, x0 + 6, H - 20, x0 + 2, H - 20], 'rgba(255,255,255,0.16)');
    }
    box(g, 0, H - 12, W, 12, '#15181c');
  },
  // Crates and baskets of round things: fruit, bread, flowers.
  bins(g, rng) {
    wall(g, rng, rng.pick([36, 90, 24]), 0.16, 0.72);
    const kind = rng.int(0, 2);
    const tiers = 4;
    for (let t = 0; t < tiers; t++) {
      const y = 30 + t * 54, depth = 46;
      box(g, 3, y + depth - 8, W - 6, 10, '#6b4a2e');
      for (let b = 0; b < 2; b++) {
        const x0 = 6 + b * 60, bw = 56;
        const hue = kind === 0 ? rng.pick([8, 28, 46, 96, 110, 280, 350]) : kind === 1 ? rng.range(28, 40) : rng.pick([330, 350, 46, 280, 12]);
        poly(g, [x0, y + 14, x0 + bw, y + 14, x0 + bw - 4, y + depth - 8, x0 + 4, y + depth - 8], kind === 2 ? '#3d5a36' : '#8a6238');
        for (let k = 0; k < 16; k++) {
          const px = x0 + 6 + rng.range(0, bw - 12), py = y + 8 + rng.range(0, 14);
          if (kind === 1) round(g, px - 7, py - 3.5, 14, 7.5, 3.5, hsl(hue + rng.range(-6, 6), 0.62, rng.range(0.42, 0.6)));
          else disc(g, px, py, kind === 0 ? rng.range(3.6, 5.2) : rng.range(2.6, 4.2), hsl(hue + rng.range(-10, 10), 0.75, rng.range(0.45, 0.62)));
          if (kind !== 1) disc(g, px - 1.2, py - 1.4, 1.2, 'rgba(255,255,255,0.4)');
        }
        box(g, x0 + 14, y + depth - 20, 28, 9, 'rgba(250,245,225,0.92)');
        box(g, x0 + 18, y + depth - 17, 20, 2.4, 'rgba(40,30,20,0.75)');
      }
    }
    lightBack(g);
  },
  // A counter under menu boards: cafés, bakeries, take-aways, a bank's teller line.
  counter(g, rng) {
    const hue = rng.pick([24, 200, 150, 8, 40]);
    wall(g, rng, hue, 0.12, 0.74);
    // Menu boards.
    for (let k = 0; k < 2; k++) {
      const x = 6 + k * 60;
      round(g, x, 14, 56, 62, 3, '#1b1d1f');
      box(g, x + 6, 21, 30, 4.5, hsl(rng.pick([46, 8, 150]), 0.8, 0.6));
      for (let r = 0; r < 6; r++) {
        box(g, x + 6, 32 + r * 6.5, rng.range(20, 32), 2, 'rgba(240,238,230,0.85)');
        box(g, x + 44, 32 + r * 6.5, 7, 2, 'rgba(240,238,230,0.7)');
      }
    }
    // Back shelf with machines and jars.
    box(g, 0, 118, W, 4, '#3a2d22');
    round(g, 10, 86, 34, 32, 4, '#b9bec2');
    box(g, 16, 92, 22, 9, '#2a2d30');
    disc(g, 22, 110, 3, '#2a2d30');
    disc(g, 33, 110, 3, '#2a2d30');
    for (let k = 0; k < 5; k++) round(g, 54 + k * 14, 96 + rng.range(0, 6), 10, 22, 3, hsl(rng.pick(PRODUCT_HUES), 0.5, 0.6));
    // The counter itself with a glass case.
    box(g, 0, 150, W, H - 150, hsl(hue, 0.3, 0.3));
    box(g, 0, 146, W, 6, '#d9d4c8');
    box(g, 6, 160, W - 12, 3, hsl(hue, 0.3, 0.22));
    g.fillStyle = 'rgba(220,240,250,0.28)';
    g.fillRect(8, 112, 70, 34);
    g.strokeStyle = 'rgba(255,255,255,0.7)';
    g.lineWidth = 1.5;
    g.strokeRect(8, 112, 70, 34);
    for (let k = 0; k < 9; k++) disc(g, 14 + (k % 5) * 14 + rng.range(0, 3), 124 + Math.floor(k / 5) * 14, 4.5, hsl(rng.pick([28, 36, 20, 340, 46]), 0.6, 0.58));
    round(g, 92, 126, 26, 20, 2, '#24272a');
    box(g, 95, 129, 20, 9, '#5ad1c0');
    lightBack(g);
  },
  // A back bar or a row of mirrors: bottles before a mirror, lamps over it.
  barback(g, rng) {
    const hue = rng.pick([20, 28, 350, 200]);
    wall(g, rng, hue, 0.3, 0.28);
    const mirror = g.createLinearGradient(0, 30, W, 150);
    mirror.addColorStop(0, '#9fb0b8');
    mirror.addColorStop(0.5, '#d9e3e6');
    mirror.addColorStop(1, '#8696a0');
    round(g, 10, 26, W - 20, 116, 6, '#5a4630');
    g.fillStyle = mirror;
    g.fillRect(15, 31, W - 30, 106);
    for (let r = 0; r < 3; r++) {
      const y = 31 + (r + 1) * 34;
      for (let x = 19; x < W - 24; x += rng.range(7, 10)) {
        const h = rng.range(18, 28), bh = rng.pick([28, 36, 110, 200, 350, 14]);
        round(g, x, y - h * 0.7 - 3, 6, h * 0.7, 2, hsl(bh, 0.65, rng.range(0.22, 0.5), 0.95));
        box(g, x + 1.8, y - h - 3, 2.4, h * 0.34, hsl(bh, 0.65, 0.4, 0.95));
      }
      box(g, 15, y - 3, W - 30, 3, 'rgba(255,255,255,0.8)');
    }
    // Wall lamps either side.
    for (const x of [6, W - 6]) {
      const halo = g.createRadialGradient(x, 60, 1, x, 60, 34);
      halo.addColorStop(0, 'rgba(255,214,150,0.85)');
      halo.addColorStop(1, 'rgba(255,214,150,0)');
      g.fillStyle = halo;
      g.fillRect(x - 34, 26, 68, 68);
    }
    box(g, 0, 150, W, H - 150, hsl(hue, 0.35, 0.18));
    box(g, 0, 146, W, 6, '#2a1d14');
    for (let k = 0; k < 3; k++) {
      disc(g, 22 + k * 42, 178, 11, hsl(hue, 0.5, 0.36));
      box(g, 20.5 + k * 42, 186, 3, 60, '#8a8d90');
      box(g, 12 + k * 42, 244, 20, 3, '#8a8d90');
    }
    lightBack(g);
  },
  // Clothes on a rail, folded piles above, shoes below.
  rail(g, rng) {
    wall(g, rng, rng.pick([36, 200, 0]), 0.06, 0.86);
    box(g, 4, 30, W - 8, 4, '#cfd3d6');
    for (let x = 8; x < W - 14; x += rng.range(7, 10)) {
      const hue = rng.pick([8, 24, 46, 150, 200, 214, 262, 330, 0, 0]), neutral = rng.chance(0.35);
      const top = 40, len = rng.range(70, 120), w = rng.range(12, 17);
      const fill = neutral ? hsl(0, 0, rng.range(0.14, 0.9)) : hsl(hue, rng.range(0.4, 0.75), rng.range(0.36, 0.62));
      box(g, x + w * 0.45, 32, 1.4, 8, '#8f9498');
      poly(g, [x + w * 0.2, top, x + w * 0.8, top, x + w, top + 10, x + w * 0.9, top + len, x + w * 0.1, top + len, x, top + 10], fill);
      box(g, x + w * 0.5, top, 1, len, 'rgba(0,0,0,0.18)');
    }
    // Folded piles on the shelf above.
    box(g, 4, 26, W - 8, 3, '#e6e2d8');
    for (let x = 8; x < W - 22; x += 21) {
      const n = rng.int(2, 4);
      for (let k = 0; k < n; k++) round(g, x, 22 - k * 4.5, 18, 4, 1.5, hsl(rng.pick([8, 46, 200, 214, 150, 0]), rng.range(0.1, 0.6), rng.range(0.4, 0.8)));
    }
    // Shoes on a low shelf.
    box(g, 4, 212, W - 8, 3, '#e6e2d8');
    for (let x = 8; x < W - 20; x += 19) round(g, x, 203, 15, 8, 3, hsl(rng.pick([0, 28, 200, 8]), rng.range(0.1, 0.5), rng.range(0.2, 0.75)));
    for (let x = 8; x < W - 20; x += 19) round(g, x, 232, 15, 8, 3, hsl(rng.pick([0, 28, 200, 8]), rng.range(0.1, 0.5), rng.range(0.2, 0.75)));
    lightBack(g);
  },
  // Spines: books, records, comics, files.
  spines(g, rng) {
    box(g, 0, 0, W, H, '#4a3524');
    shelving(g, rng, 10, H - 10, 7, '#6b4e34', (x, y, room) => {
      const w = rng.range(2.6, 6.5), h = Math.min(room, rng.range(room * 0.68, room * 0.98));
      const hue = rng.pick([8, 24, 40, 96, 150, 200, 214, 262, 340, 0]);
      if (rng.chance(0.06)) return rng.range(6, 14);
      box(g, x, y - h, w, h, hsl(hue, rng.range(0.25, 0.7), rng.range(0.24, 0.62)));
      if (w > 4) box(g, x + 1, y - h * 0.8, w - 2, 2, 'rgba(240,225,180,0.75)');
      box(g, x, y - h, 0.7, h, 'rgba(0,0,0,0.3)');
      return w;
    });
    lightBack(g);
  },
  // Things hung on a board: tools, bikes, guitars, surfboards.
  pegboard(g, rng) {
    wall(g, rng, 38, 0.3, 0.7);
    g.fillStyle = 'rgba(60,40,20,0.22)';
    for (let y = 12; y < H - 60; y += 8) for (let x = 8; x < W - 4; x += 8) g.fillRect(x, y, 1.2, 1.2);
    const kind = rng.int(0, 3);
    if (kind === 0) {
      // Hand tools in outline rows.
      for (let r = 0; r < 4; r++) for (let x = 12; x < W - 16; x += rng.range(15, 22)) {
        const y = 22 + r * 44, hue = rng.pick([8, 46, 200, 0]);
        box(g, x + 2, y, 3, 30, '#8a8f93');
        round(g, x, y + 20, 7, 16, 2, hsl(hue, 0.7, 0.45));
        box(g, x - 3, y - 2, 13, 6, '#6f7478');
      }
    } else if (kind === 1) {
      // Guitars.
      for (let k = 0; k < 3; k++) {
        const x = 24 + k * 40, y = 40 + rng.range(0, 20), hue = rng.pick([20, 8, 46, 200, 0]);
        box(g, x - 2, y, 4, 70, '#3a2a1c');
        box(g, x - 4, y - 10, 8, 14, '#2a1d12');
        disc(g, x, y + 92, 15, hsl(hue, 0.7, 0.4));
        disc(g, x, y + 72, 11, hsl(hue, 0.7, 0.4));
        disc(g, x, y + 86, 4, '#1a1410');
      }
    } else if (kind === 2) {
      // Boards standing in a rack.
      for (let k = 0; k < 4; k++) {
        const x = 16 + k * 30, hue = rng.pick([172, 200, 46, 8, 330, 96]);
        g.fillStyle = hsl(hue, 0.6, 0.6);
        g.beginPath();
        g.ellipse(x, 110, 11, 92, 0, 0, Math.PI * 2);
        g.fill();
        box(g, x - 1, 24, 2, 172, 'rgba(255,255,255,0.55)');
        box(g, x - 9, 100 + rng.range(-30, 30), 18, 6, hsl(hue + 140, 0.6, 0.5));
      }
    } else {
      // Bikes on hooks.
      for (let k = 0; k < 2; k++) {
        const y = 60 + k * 86, hue = rng.pick([8, 200, 46, 150, 0]);
        g.strokeStyle = '#1b1d1f';
        g.lineWidth = 3;
        for (const x of [30, 96]) {
          g.beginPath();
          g.arc(x, y + 20, 21, 0, Math.PI * 2);
          g.stroke();
        }
        g.strokeStyle = hsl(hue, 0.75, 0.5);
        g.lineWidth = 3.5;
        g.beginPath();
        g.moveTo(30, y + 20);
        g.lineTo(52, y - 8);
        g.lineTo(84, y - 8);
        g.lineTo(96, y + 20);
        g.moveTo(52, y - 8);
        g.lineTo(62, y + 20);
        g.lineTo(84, y - 8);
        g.moveTo(62, y + 20);
        g.lineTo(30, y + 20);
        g.stroke();
        box(g, 44, y - 15, 14, 4, '#1b1d1f');
      }
    }
    box(g, 0, H - 52, W, 52, '#5c5f62');
    box(g, 0, H - 54, W, 4, '#c9cdd0');
    lightBack(g);
  },
  // Screens that glow: televisions, arcade cabinets.
  screens(g, rng) {
    box(g, 0, 0, W, H, '#16181c');
    const arcade = rng.chance(0.5);
    if (arcade) {
      for (let k = 0; k < 2; k++) {
        const x = 6 + k * 60, hue = rng.pick([300, 200, 140, 28, 350]);
        poly(g, [x, 46, x + 56, 46, x + 56, H - 8, x, H - 8], hsl(hue, 0.5, 0.22));
        round(g, x + 3, 20, 50, 24, 3, hsl(hue, 0.9, 0.6));
        box(g, x + 10, 28, 36, 7, 'rgba(255,255,255,0.9)');
        const scr = g.createLinearGradient(x, 56, x + 50, 116);
        scr.addColorStop(0, hsl(hue + 60, 0.9, 0.62));
        scr.addColorStop(1, hsl(hue + 180, 0.9, 0.42));
        g.fillStyle = scr;
        g.fillRect(x + 6, 54, 44, 60);
        for (let p = 0; p < 12; p++) box(g, x + 8 + rng.range(0, 38), 58 + rng.range(0, 50), 4, 4, hsl(rng.range(0, 360), 0.9, 0.7));
        poly(g, [x + 3, 122, x + 53, 122, x + 56, 142, x, 142], '#2a2d33');
        disc(g, x + 16, 132, 4, '#e24a4a');
        disc(g, x + 30, 132, 3, '#f0c04a');
        disc(g, x + 40, 132, 3, '#4ad1e2');
      }
    } else {
      for (let k = 0; k < 3; k++) {
        const y = 14 + k * 62, hue = rng.range(0, 360);
        round(g, 8, y, W - 16, 54, 2, '#050608');
        const scr = g.createLinearGradient(8, y, W - 8, y + 54);
        scr.addColorStop(0, hsl(hue, 0.8, 0.55));
        scr.addColorStop(0.6, hsl(hue + 70, 0.8, 0.4));
        scr.addColorStop(1, hsl(hue + 140, 0.7, 0.25));
        g.fillStyle = scr;
        g.fillRect(11, y + 3, W - 22, 48);
        disc(g, 30 + rng.range(0, 60), y + 22, 9, 'rgba(255,255,255,0.35)');
        box(g, 11, y + 40, W - 22, 11, 'rgba(0,0,0,0.3)');
      }
      box(g, 0, 204, W, 4, '#c9cdd0');
      for (let x = 8; x < W - 20; x += 22) box(g, x, 214, 18, 30, hsl(rng.pick([200, 0, 28]), 0.2, rng.range(0.6, 0.9)));
    }
  },
  // Washing machines, stacked two high.
  washers(g, rng) {
    wall(g, rng, 200, 0.12, 0.84);
    box(g, 0, 20, W, 4, hsl(rng.pick([200, 8, 46]), 0.6, 0.5));
    for (let r = 0; r < 2; r++) for (let k = 0; k < 2; k++) {
      const x = 5 + k * 60, y = 44 + r * 104;
      round(g, x, y, 58, 100, 3, '#e8ebed');
      box(g, x + 4, y + 5, 50, 13, '#cfd5d8');
      box(g, x + 8, y + 8, 16, 6, '#3fbf8a');
      disc(g, x + 44, y + 11.5, 4, '#9aa3a8');
      disc(g, x + 29, y + 60, 25, '#b9c1c6');
      const glass = g.createRadialGradient(x + 24, y + 54, 2, x + 29, y + 60, 20);
      glass.addColorStop(0, '#6f8794');
      glass.addColorStop(1, '#1d2a33');
      disc(g, x + 29, y + 60, 20, '#1d2a33');
      g.fillStyle = glass;
      g.beginPath();
      g.arc(x + 29, y + 60, 20, 0, Math.PI * 2);
      g.fill();
      if (rng.chance(0.5)) disc(g, x + 29 + rng.range(-6, 6), y + 66, 9, hsl(rng.pick(PRODUCT_HUES), 0.5, 0.55, 0.8));
    }
    lightBack(g);
  },
  // Framed pictures and posters on a plain wall, each under its own spot of light.
  frames(g, rng) {
    wall(g, rng, rng.pick([40, 200, 0, 24]), rng.range(0.02, 0.18), rng.range(0.78, 0.93));
    const posters = rng.chance(0.4);
    const n = posters ? 3 : rng.int(1, 2);
    for (let k = 0; k < n; k++) {
      const w = posters ? 34 : rng.range(46, 80), h = posters ? 50 : rng.range(50, 84);
      const x = posters ? 6 + k * 40 : (W - w) / 2 + (n === 2 ? (k - 0.5) * 8 : 0), y = posters ? 50 + rng.range(-6, 6) : 44 + k * 92;
      const spot = g.createRadialGradient(x + w / 2, y - 6, 2, x + w / 2, y + h / 2, h);
      spot.addColorStop(0, 'rgba(255,246,220,0.5)');
      spot.addColorStop(1, 'rgba(255,246,220,0)');
      g.fillStyle = spot;
      g.fillRect(x - 20, y - 20, w + 40, h + 40);
      box(g, x - 2, y - 2, w + 4, h + 4, posters ? '#f1eee6' : '#1c1a18');
      const hue = rng.range(0, 360);
      box(g, x, y, w, h, hsl(hue, 0.5, 0.5));
      for (let s = 0; s < 5; s++) {
        const a = rng.range(0, w * 0.7), b = rng.range(0, h * 0.7);
        if (rng.chance(0.5)) disc(g, x + a + 8, y + b + 8, rng.range(4, 14), hsl(hue + rng.range(40, 200), 0.65, rng.range(0.35, 0.7)));
        else box(g, x + a, y + b, Math.min(rng.range(8, 30), w - a), Math.min(rng.range(6, 26), h - b), hsl(hue + rng.range(40, 200), 0.6, rng.range(0.3, 0.75)));
      }
      if (posters) box(g, x + 4, y + h - 12, w - 8, 6, 'rgba(255,255,255,0.9)');
    }
    // A bench or a low cabinet under the pictures.
    box(g, 14, H - 44, W - 28, 6, '#2a2520');
    box(g, 18, H - 38, 4, 32, '#2a2520');
    box(g, W - 22, H - 38, 4, 32, '#2a2520');
    lightBack(g);
  },
  // A booth: padded seat backs, a table between them, a lamp over it.
  booth(g, rng) {
    const hue = rng.pick([8, 350, 28, 172, 200]);
    wall(g, rng, hue + 20, 0.2, 0.62);
    box(g, 0, 0, W, 150, hsl(40, 0.2, 0.78));
    box(g, 0, 146, W, 4, '#3a2d22');
    // Pictures on the wall.
    for (let k = 0; k < 2; k++) {
      box(g, 14 + k * 58, 44, 42, 32, '#1c1a18');
      box(g, 17 + k * 58, 47, 36, 26, hsl(rng.range(0, 360), 0.4, 0.55));
    }
    // Hanging lamp.
    box(g, W / 2 - 0.7, 0, 1.4, 92, '#1b1b1b');
    poly(g, [W / 2 - 14, 108, W / 2 + 14, 108, W / 2 + 7, 92, W / 2 - 7, 92], hsl(hue, 0.6, 0.4));
    const halo = g.createRadialGradient(W / 2, 112, 2, W / 2, 130, 60);
    halo.addColorStop(0, 'rgba(255,226,170,0.75)');
    halo.addColorStop(1, 'rgba(255,226,170,0)');
    g.fillStyle = halo;
    g.fillRect(0, 70, W, 130);
    // Seats and table.
    for (const x of [2, W - 46]) {
      round(g, x, 132, 44, 78, 6, hsl(hue, 0.6, 0.36));
      for (let k = 0; k < 3; k++) box(g, x + 6 + k * 12, 138, 1.5, 64, 'rgba(0,0,0,0.2)');
      box(g, x, 204, 44, 30, hsl(hue, 0.6, 0.28));
    }
    box(g, 34, 184, 60, 5, '#d9d2c2');
    box(g, 61, 189, 6, 56, '#8a8d90');
    for (let k = 0; k < 2; k++) round(g, 46 + k * 26, 172, 7, 12, 2, hsl(rng.pick([8, 46, 200]), 0.6, 0.5));
    lightBack(g);
  },
  // Lift doors in a stone wall, with the call panel and the floor indicator.
  lifts(g, rng) {
    const hue = rng.pick([36, 30, 210, 0]), light = rng.range(0.5, 0.78);
    box(g, 0, 0, W, H, hsl(hue, 0.12, light));
    for (let y = 0; y < H; y += 64) box(g, 0, y, W, 1.2, 'rgba(0,0,0,0.16)');
    for (let x = 0; x < W; x += 64) box(g, x, 0, 1.2, H, 'rgba(0,0,0,0.12)');
    box(g, 18, 44, 92, H - 44, '#2d2f33');
    const steel = g.createLinearGradient(22, 0, 106, 0);
    steel.addColorStop(0, '#9aa1a6');
    steel.addColorStop(0.5, '#d5dadd');
    steel.addColorStop(1, '#8b9297');
    g.fillStyle = steel;
    g.fillRect(22, 48, 84, H - 48);
    box(g, 63.3, 48, 1.4, H - 48, 'rgba(0,0,0,0.5)');
    for (let y = 56; y < H; y += 5) box(g, 22, y, 84, 0.6, 'rgba(255,255,255,0.12)');
    round(g, 46, 22, 36, 14, 2, '#0c0d0e');
    box(g, 52, 27, 10, 4, '#ffb347');
    poly(g, [70, 32, 76, 32, 73, 25], '#ffb347');
    round(g, 4, 130, 9, 22, 2, '#c9cdd0');
    disc(g, 8.5, 137, 2.4, '#ffb347');
    disc(g, 8.5, 145, 2.4, '#565a5e');
    lightBack(g);
  },
  // A feature wall: timber slats or stone lit from above, with a plaque or a logo disc.
  feature(g, rng) {
    const timber = rng.chance(0.55), hue = timber ? rng.range(22, 34) : rng.pick([210, 36, 0]);
    box(g, 0, 0, W, H, timber ? hsl(hue, 0.5, 0.3) : hsl(hue, 0.08, 0.55));
    if (timber) for (let x = 0; x < W; x += 8) {
      box(g, x, 0, 5.5, H, hsl(hue + rng.range(-3, 3), 0.5, rng.range(0.32, 0.42)));
      box(g, x + 5.5, 0, 2.5, H, 'rgba(0,0,0,0.55)');
    } else for (let k = 0; k < 40; k++) box(g, rng.range(0, W), rng.range(0, H), rng.range(8, 40), 1, 'rgba(255,255,255,0.08)');
    const wash = g.createLinearGradient(0, 0, 0, 150);
    wash.addColorStop(0, 'rgba(255,236,200,0.6)');
    wash.addColorStop(1, 'rgba(255,236,200,0)');
    g.fillStyle = wash;
    g.fillRect(0, 0, W, 150);
    if (rng.chance(0.6)) {
      disc(g, W / 2, 96, 26, 'rgba(250,246,236,0.95)');
      disc(g, W / 2, 96, 19, hsl(rng.pick([200, 150, 8, 40]), 0.6, 0.4));
      box(g, W / 2 - 12, 93, 24, 6, 'rgba(250,246,236,0.95)');
    } else {
      round(g, 20, 80, W - 40, 30, 2, '#b08d57');
      box(g, 30, 90, W - 60, 3.5, 'rgba(40,30,15,0.75)');
      box(g, 40, 98, W - 80, 2.5, 'rgba(40,30,15,0.6)');
    }
    lightBack(g);
  },
};

/** The floor line of a display module (objects stand on it). */
const FLOOR_Y = H - 4;
function shadowUnder(g: G, x: number, w: number): void {
  const s = g.createRadialGradient(x, FLOOR_Y, 1, x, FLOOR_Y, w);
  s.addColorStop(0, 'rgba(0,0,0,0.45)');
  s.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = s;
  g.fillRect(x - w, FLOOR_Y - 5, w * 2, 9);
}

const DISPLAY_DRAW: Record<Display, (g: G, rng: Rng) => void> = {
  // A dressed shop dummy.
  mannequin(g, rng) {
    const cx = W / 2 + rng.range(-8, 8), skin = rng.pick(['#e9e4dc', '#d9d2c8', '#2a2a2c', '#c9b8a3']);
    const top = rng.pick([8, 46, 150, 200, 214, 262, 330, 0]), topL = rng.range(0.3, 0.7), topS = rng.chance(0.3) ? 0.05 : rng.range(0.4, 0.75);
    const dress = rng.chance(0.4), legs = hsl(rng.pick([214, 0, 28]), rng.range(0.1, 0.5), rng.range(0.15, 0.5));
    const headY = FLOOR_Y - 1.74 * PPM;
    shadowUnder(g, cx, 34);
    // Stand.
    box(g, cx - 1.2, FLOOR_Y - 96, 2.4, 96, '#9aa0a4');
    g.fillStyle = '#9aa0a4';
    g.beginPath();
    g.ellipse(cx, FLOOR_Y - 1, 17, 3.4, 0, 0, Math.PI * 2);
    g.fill();
    // Legs.
    if (!dress) {
      poly(g, [cx - 14, FLOOR_Y - 100, cx - 1, FLOOR_Y - 100, cx - 3, FLOOR_Y - 6, cx - 13, FLOOR_Y - 6], legs);
      poly(g, [cx + 1, FLOOR_Y - 100, cx + 14, FLOOR_Y - 100, cx + 13, FLOOR_Y - 6, cx + 3, FLOOR_Y - 6], legs);
    } else {
      box(g, cx - 9, FLOOR_Y - 60, 6, 56, skin);
      box(g, cx + 3, FLOOR_Y - 60, 6, 56, skin);
      poly(g, [cx - 15, FLOOR_Y - 112, cx + 15, FLOOR_Y - 112, cx + 24, FLOOR_Y - 52, cx - 24, FLOOR_Y - 52], hsl(top, topS, topL));
    }
    // Arms, torso, neck, head.
    const cloth = hsl(top, topS, topL);
    poly(g, [cx - 19, headY + 30, cx - 13, headY + 30, cx - 15, headY + 104, cx - 22, headY + 104], rng.chance(0.5) ? cloth : skin);
    poly(g, [cx + 13, headY + 30, cx + 19, headY + 30, cx + 22, headY + 104, cx + 15, headY + 104], rng.chance(0.5) ? cloth : skin);
    poly(g, [cx - 17, headY + 27, cx + 17, headY + 27, cx + 14, FLOOR_Y - 98, cx - 14, FLOOR_Y - 98], cloth);
    box(g, cx - 0.6, headY + 30, 1.2, 70, 'rgba(0,0,0,0.16)');
    box(g, cx - 3.5, headY + 18, 7, 10, skin);
    g.fillStyle = skin;
    g.beginPath();
    g.ellipse(cx, headY + 10, 8.2, 10.5, 0, 0, Math.PI * 2);
    g.fill();
  },
  // A tall plant in a pot.
  plant(g, rng) {
    const cx = W / 2 + rng.range(-10, 10), potH = rng.range(26, 44), potW = rng.range(20, 30);
    shadowUnder(g, cx, potW * 1.3);
    const height = rng.range(90, 170), n = rng.int(9, 15);
    box(g, cx - 1.5, FLOOR_Y - potH - height * 0.55, 3, height * 0.55, '#4a3a22');
    for (let k = 0; k < n; k++) {
      const a = -Math.PI / 2 + rng.range(-1.15, 1.15), len = rng.range(height * 0.35, height * 0.8);
      const bx = cx + rng.range(-3, 3), by = FLOOR_Y - potH - rng.range(0, height * 0.45);
      g.save();
      g.translate(bx, by);
      g.rotate(a + Math.PI / 2);
      g.fillStyle = hsl(rng.range(96, 140), rng.range(0.4, 0.62), rng.range(0.2, 0.4));
      g.beginPath();
      g.ellipse(0, -len / 2, rng.range(5, 10), len / 2, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    poly(g, [cx - potW / 2, FLOOR_Y - potH, cx + potW / 2, FLOOR_Y - potH, cx + potW * 0.38, FLOOR_Y, cx - potW * 0.38, FLOOR_Y], rng.pick(['#b5673f', '#e8e4dc', '#2a2c2e', '#8a8f93']));
    box(g, cx - potW / 2 - 1, FLOOR_Y - potH - 3, potW + 2, 5, 'rgba(0,0,0,0.25)');
  },
  // Goods piled on a low table.
  stack(g, rng) {
    const cx = W / 2 + rng.range(-6, 6), tw = rng.range(64, 92), th = rng.range(40, 62);
    shadowUnder(g, cx, tw * 0.75);
    box(g, cx - tw / 2, FLOOR_Y - th, tw, 5, '#e9e4d8');
    box(g, cx - tw / 2 + 4, FLOOR_Y - th + 5, 4, th - 5, '#6f6a60');
    box(g, cx + tw / 2 - 8, FLOOR_Y - th + 5, 4, th - 5, '#6f6a60');
    const hue = rng.pick(PRODUCT_HUES), rows = rng.int(3, 5), bw = rng.range(11, 15), bh = rng.range(11, 16);
    for (let r = 0; r < rows; r++) {
      const count = rows - r + 1, y = FLOOR_Y - th - (r + 1) * bh;
      for (let k = 0; k < count; k++) {
        const x = cx - (count * (bw + 1)) / 2 + k * (bw + 1);
        box(g, x, y, bw, bh - 1, hsl(hue + rng.range(-12, 12), 0.65, rng.range(0.42, 0.6)));
        box(g, x, y + bh * 0.3, bw, bh * 0.3, 'rgba(255,255,255,0.7)');
      }
    }
  },
  // A small table with two stools: a seat in the window.
  table(g, rng) {
    const cx = W / 2, top = FLOOR_Y - rng.range(78, 96), wood = rng.pick(['#8a6238', '#d9d2c2', '#2a2520', '#b9a27a']);
    shadowUnder(g, cx, 54);
    box(g, cx - 28, top, 56, 5, wood);
    box(g, cx - 2.2, top + 5, 4.4, FLOOR_Y - top - 8, '#3a3a3c');
    box(g, cx - 14, FLOOR_Y - 3, 28, 3, '#3a3a3c');
    for (const s of [-1, 1]) {
      const sx = cx + s * 44, seat = FLOOR_Y - rng.range(54, 62);
      round(g, sx - 12, seat, 24, 6, 3, rng.pick(['#b23a2a', '#1d4a36', '#2a2520', '#d9b24a']));
      box(g, sx - 9, seat + 6, 2, FLOOR_Y - seat - 6, '#3a3a3c');
      box(g, sx + 7, seat + 6, 2, FLOOR_Y - seat - 6, '#3a3a3c');
      box(g, sx - 9, seat + 30, 18, 2, '#3a3a3c');
    }
    // A cup, a small vase.
    round(g, cx - 18, top - 9, 9, 9, 2, '#f4f1ea');
    box(g, cx + 8, top - 16, 5, 16, hsl(rng.pick([200, 150, 8]), 0.4, 0.6));
    disc(g, cx + 10.5, top - 20, 6, hsl(rng.pick([340, 46, 12]), 0.75, 0.6));
  },
  // A barrel or a crate with bottles on it.
  barrel(g, rng) {
    const cx = W / 2 + rng.range(-8, 8), crate = rng.chance(0.5), h = rng.range(60, 84), w = rng.range(46, 58);
    shadowUnder(g, cx, w * 0.9);
    if (crate) {
      box(g, cx - w / 2, FLOOR_Y - h, w, h, '#a8804f');
      for (let k = 0; k < 4; k++) box(g, cx - w / 2, FLOOR_Y - h + k * (h / 4), w, 2, 'rgba(60,40,20,0.5)');
      box(g, cx - w / 2 + 4, FLOOR_Y - h, 5, h, 'rgba(60,40,20,0.35)');
      box(g, cx + w / 2 - 9, FLOOR_Y - h, 5, h, 'rgba(60,40,20,0.35)');
    } else {
      g.fillStyle = '#7a5230';
      g.beginPath();
      g.ellipse(cx, FLOOR_Y - h / 2, w / 2, h / 2 + 4, 0, 0, Math.PI * 2);
      g.fill();
      box(g, cx - w / 2, FLOOR_Y - h, w, 6, '#7a5230');
      for (const f of [0.18, 0.5, 0.82]) box(g, cx - w / 2 + 1, FLOOR_Y - h * f - 2, w - 2, 4, '#3a3d40');
    }
    for (let k = 0; k < rng.int(2, 4); k++) {
      const x = cx - w / 2 + 8 + k * 12, bh = rng.range(26, 34), hue = rng.pick([28, 110, 350, 200]);
      round(g, x, FLOOR_Y - h - bh * 0.7, 8, bh * 0.7, 2, hsl(hue, 0.6, 0.3));
      box(g, x + 2.5, FLOOR_Y - h - bh, 3, bh * 0.34, hsl(hue, 0.6, 0.3));
      box(g, x + 1, FLOOR_Y - h - bh * 0.5, 6, bh * 0.22, 'rgba(245,238,220,0.9)');
    }
  },
  // One thing on a pedestal: a vase, a sculpture, a cake under glass.
  plinth(g, rng) {
    const cx = W / 2 + rng.range(-6, 6), ph = rng.range(70, 100), pw = rng.range(30, 40);
    shadowUnder(g, cx, pw);
    box(g, cx - pw / 2, FLOOR_Y - ph, pw, ph, rng.pick(['#f1eee8', '#2a2c2e', '#d9d2c2']));
    box(g, cx + pw / 2 - 5, FLOOR_Y - ph, 5, ph, 'rgba(0,0,0,0.14)');
    const kind = rng.int(0, 2), hue = rng.range(0, 360);
    if (kind === 0) {
      g.fillStyle = hsl(hue, 0.55, 0.5);
      g.beginPath();
      g.ellipse(cx, FLOOR_Y - ph - 24, 13, 24, 0, 0, Math.PI * 2);
      g.fill();
      box(g, cx - 5, FLOOR_Y - ph - 56, 10, 12, hsl(hue, 0.55, 0.5));
      box(g, cx - 8, FLOOR_Y - ph - 22, 3, 14, 'rgba(255,255,255,0.4)');
    } else if (kind === 1) {
      poly(g, [cx - 14, FLOOR_Y - ph, cx + 4, FLOOR_Y - ph - 60, cx + 16, FLOOR_Y - ph - 30, cx + 8, FLOOR_Y - ph], hsl(hue, 0.2, 0.35));
      disc(g, cx + 2, FLOOR_Y - ph - 64, 9, hsl(hue, 0.2, 0.45));
    } else {
      for (let k = 0; k < 3; k++) round(g, cx - 15 + k * 3, FLOOR_Y - ph - 12 - k * 11, 30 - k * 6, 11, 2, hsl(rng.pick([340, 30, 46]), 0.55, 0.72));
      g.strokeStyle = 'rgba(255,255,255,0.75)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(cx, FLOOR_Y - ph - 4, 22, Math.PI, 0);
      g.stroke();
    }
  },
  // A bicycle (or a board on a stand).
  bike(g, rng) {
    const hue = rng.pick([8, 200, 46, 150, 0, 330]), y = FLOOR_Y - 30;
    shadowUnder(g, W / 2, 62);
    g.strokeStyle = '#1b1d1f';
    g.lineWidth = 3;
    for (const x of [26, 100]) {
      g.beginPath();
      g.arc(x, y, 27, 0, Math.PI * 2);
      g.stroke();
      disc(g, x, y, 2.5, '#8a8f93');
    }
    g.strokeStyle = hsl(hue, 0.75, 0.48);
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(26, y);
    g.lineTo(50, y - 40);
    g.lineTo(88, y - 40);
    g.lineTo(100, y);
    g.moveTo(50, y - 40);
    g.lineTo(62, y);
    g.lineTo(88, y - 40);
    g.moveTo(62, y);
    g.lineTo(26, y);
    g.moveTo(88, y - 40);
    g.lineTo(84, y - 54);
    g.stroke();
    box(g, 76, y - 58, 18, 4, '#1b1d1f');
    box(g, 40, y - 48, 18, 5, '#1b1d1f');
  },
  // A reception desk with a screen and a lamp: stands near the lobby glass.
  desk(g, rng) {
    const top = FLOOR_Y - 1.08 * PPM, hue = rng.pick([28, 210, 0, 36]);
    shadowUnder(g, W / 2, 70);
    const front = g.createLinearGradient(0, top, 0, FLOOR_Y);
    front.addColorStop(0, hsl(hue, 0.35, 0.34));
    front.addColorStop(1, hsl(hue, 0.35, 0.2));
    g.fillStyle = front;
    g.fillRect(4, top, W - 8, FLOOR_Y - top);
    box(g, 2, top - 5, W - 4, 6, '#e9e4d8');
    box(g, 4, top + 10, W - 8, 3, 'rgba(255,236,200,0.75)');
    for (let x = 16; x < W - 10; x += 16) box(g, x, top + 16, 1.2, FLOOR_Y - top - 16, 'rgba(0,0,0,0.25)');
    round(g, 24, top - 34, 34, 24, 2, '#111315');
    box(g, 27, top - 31, 28, 18, '#5aa9d1');
    box(g, 39, top - 10, 4, 6, '#111315');
    box(g, 92, top - 44, 2, 40, '#c9b27a');
    poly(g, [82, top - 44, 104, top - 44, 99, top - 58, 87, top - 58], '#f1e2b8');
    void rng;
  },
};

const NEON_HUES = [350, 8, 200, 172, 300, 46, 140];
/** Glowing tube lettering: a blurred pass under a bright core. */
function neonText(g: G, text: string, cx: number, cy: number, size: number, hue: number, font: string): void {
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `700 ${size}px ${font}`;
  g.shadowColor = hsl(hue, 1, 0.55);
  g.shadowBlur = size * 0.45;
  g.fillStyle = hsl(hue, 1, 0.6);
  g.fillText(text, cx, cy);
  g.fillText(text, cx, cy);
  g.shadowBlur = 0;
  g.fillStyle = hsl(hue, 0.6, 0.93);
  g.fillText(text, cx, cy);
}
function neonStroke(g: G, hue: number, width: number, path: () => void): void {
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.shadowColor = hsl(hue, 1, 0.55);
  g.shadowBlur = 12;
  g.strokeStyle = hsl(hue, 1, 0.6);
  g.lineWidth = width;
  path();
  g.stroke();
  g.stroke();
  g.shadowBlur = 0;
  g.strokeStyle = hsl(hue, 0.6, 0.93);
  g.lineWidth = width * 0.45;
  path();
  g.stroke();
}
const SANS = '"Trebuchet MS", "Segoe UI", Helvetica, Arial, sans-serif';
const SCRIPT = '"Brush Script MT", "Segoe Script", "Snell Roundhand", cursive';
const DW = MODULE_W * 2, DH = MODULE_H / 2;

const DECAL_DRAW: Record<Decal, (g: G, rng: Rng) => void> = {
  open(g, rng) {
    const hue = rng.pick(NEON_HUES), frame = rng.pick(NEON_HUES);
    neonStroke(g, frame, 5, () => {
      g.beginPath();
      g.roundRect(34, 22, DW - 68, DH - 44, 26);
    });
    neonText(g, rng.chance(0.3) ? 'OPEN 24' : 'OPEN', DW / 2, DH / 2 + 2, 50, hue, SANS);
  },
  abierto(g, rng) {
    const hue = rng.pick(NEON_HUES);
    neonText(g, rng.pick(['ABIERTO', 'Abierto']), DW / 2, DH / 2 - 6, 46, hue, rng.chance(0.5) ? SCRIPT : SANS);
    neonStroke(g, rng.pick(NEON_HUES), 4, () => {
      g.beginPath();
      g.moveTo(52, DH - 26);
      g.lineTo(DW - 52, DH - 26);
    });
  },
  // A sign that is a picture: a cup, a glass, a slice, a pair of scissors.
  glyph(g, rng) {
    const hue = rng.pick(NEON_HUES), hue2 = rng.pick(NEON_HUES), cx = DW / 2, cy = DH / 2, kind = rng.int(0, 3);
    if (kind === 0) {
      neonStroke(g, hue, 5, () => {
        g.beginPath();
        g.moveTo(cx - 34, cy - 18);
        g.lineTo(cx - 28, cy + 30);
        g.lineTo(cx + 18, cy + 30);
        g.lineTo(cx + 24, cy - 18);
        g.closePath();
        g.moveTo(cx + 23, cy - 8);
        g.bezierCurveTo(cx + 50, cy - 10, cx + 50, cy + 20, cx + 20, cy + 18);
      });
      neonStroke(g, hue2, 4, () => {
        g.beginPath();
        for (const dx of [-18, -4, 10]) {
          g.moveTo(cx + dx, cy - 28);
          g.bezierCurveTo(cx + dx - 8, cy - 38, cx + dx + 8, cy - 42, cx + dx, cy - 52);
        }
      });
    } else if (kind === 1) {
      neonStroke(g, hue, 5, () => {
        g.beginPath();
        g.moveTo(cx - 34, cy - 38);
        g.lineTo(cx + 34, cy - 38);
        g.lineTo(cx, cy + 2);
        g.closePath();
        g.moveTo(cx, cy + 2);
        g.lineTo(cx, cy + 36);
        g.moveTo(cx - 20, cy + 38);
        g.lineTo(cx + 20, cy + 38);
      });
      neonStroke(g, hue2, 4, () => {
        g.beginPath();
        g.arc(cx + 22, cy - 46, 7, 0, Math.PI * 2);
      });
    } else if (kind === 2) {
      neonStroke(g, hue, 5, () => {
        g.beginPath();
        g.moveTo(cx - 44, cy - 34);
        g.lineTo(cx + 46, cy - 6);
        g.lineTo(cx - 44, cy + 36);
        g.closePath();
      });
      neonStroke(g, hue2, 4, () => {
        g.beginPath();
        for (const [dx, dy] of [[-22, -8], [-4, 4], [-26, 14]] as const) {
          g.moveTo(cx + dx + 6, cy + dy);
          g.arc(cx + dx, cy + dy, 6, 0, Math.PI * 2);
        }
      });
    } else {
      neonStroke(g, hue, 5, () => {
        g.beginPath();
        g.moveTo(cx - 46, cy - 26);
        g.lineTo(cx + 40, cy + 22);
        g.moveTo(cx - 46, cy + 26);
        g.lineTo(cx + 40, cy - 22);
      });
      neonStroke(g, hue2, 4, () => {
        g.beginPath();
        g.arc(cx + 52, cy + 28, 11, 0, Math.PI * 2);
        g.moveTo(cx + 63, cy - 28);
        g.arc(cx + 52, cy - 28, 11, 0, Math.PI * 2);
      });
    }
  },
  word(g, rng) {
    const text = rng.pick(['TACOS', 'BAR', 'CAFÉ', 'PIZZA', 'ATM', 'LOTTO', 'Cócteles', 'Live Music', 'COLD BEER', 'ARCADE', 'Vinyl', 'TATTOO']);
    neonText(g, text, DW / 2, DH / 2, text.length > 7 ? 40 : 54, rng.pick(NEON_HUES), text[1] === text[1]!.toLowerCase() ? SCRIPT : SANS);
  },
  sale(g, rng) {
    const hue = rng.pick([4, 46, 350]);
    round(g, 30, 10, DW - 60, DH - 20, 4, hsl(hue, 0.85, 0.5));
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = hue === 46 ? '#1a1a1a' : '#fff6e6';
    // The big word, as large as fits the board.
    const word = rng.pick(['SALE', '-50%', 'OFERTA', '2 x 1', 'REBAJAS']);
    g.font = `700 62px Impact, "Arial Narrow", sans-serif`;
    const size = Math.min(62, (62 * (DW - 84)) / g.measureText(word).width);
    g.font = `700 ${size.toFixed(1)}px Impact, "Arial Narrow", sans-serif`;
    g.fillText(word, DW / 2, DH / 2 - 8);
    g.font = `700 17px ${SANS}`;
    g.fillText(rng.pick(['THIS WEEK ONLY', 'TODO DEBE IRSE', 'WHILE IT LASTS', 'SOLO HOY']), DW / 2, DH - 30);
  },
  // Two bills stuck to the glass: gigs, events, lost cats.
  bill(g, rng) {
    for (let k = 0; k < 2; k++) {
      const x = 22 + k * 118 + rng.range(-6, 6), w = 96, h = DH - 14, hue = rng.range(0, 360);
      g.save();
      g.translate(x + w / 2, DH / 2);
      g.rotate(rng.range(-0.05, 0.05));
      box(g, -w / 2, -h / 2, w, h, hsl(hue, 0.55, rng.range(0.45, 0.85)));
      disc(g, rng.range(-20, 20), -12, rng.range(16, 26), hsl(hue + 150, 0.7, 0.5));
      g.fillStyle = hsl(hue, 0.4, 0.12);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `700 17px Impact, "Arial Narrow", sans-serif`;
      g.fillText(rng.pick(['FRI · SAT', 'EN VIVO', 'ONE NIGHT', 'FIESTA', 'OPEN MIC', 'MERCADO']), 0, h / 2 - 34);
      box(g, -w / 2 + 12, h / 2 - 22, w - 24, 3, hsl(hue, 0.4, 0.12, 0.8));
      box(g, -w / 2 + 22, h / 2 - 14, w - 44, 3, hsl(hue, 0.4, 0.12, 0.6));
      g.restore();
    }
  },
  hours(g, rng) {
    round(g, 60, 8, DW - 120, DH - 16, 6, 'rgba(20,22,26,0.88)');
    g.fillStyle = '#f2efe6';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `700 19px ${SANS}`;
    g.fillText(rng.pick(['HOURS', 'HORARIO']), DW / 2, 26);
    g.font = `400 14px ${SANS}`;
    const open = rng.int(6, 10), close = rng.int(6, 11);
    g.fillText(`MON – FRI   ${open}:00 – ${close}:00`, DW / 2, 52);
    g.fillText(`SAT   ${open + 1}:00 – ${close}:00`, DW / 2, 72);
    g.fillText(rng.chance(0.5) ? 'SUN   CLOSED' : `SUN   ${open + 2}:00 – ${close - 2}:00`, DW / 2, 92);
  },
  notice(g, rng) {
    const w = 132, x = DW / 2 - w / 2 + rng.range(-30, 30);
    round(g, x, 14, w, DH - 28, 3, rng.pick(['#f6f2e6', '#fff1a8', '#e6f0f6']));
    g.fillStyle = '#1b1d20';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `700 20px ${SANS}`;
    const [a, b] = rng.pick([['NOW', 'HIRING'], ['CASH', 'ONLY'], ['SE BUSCA', 'AYUDA'], ['NO CASH', 'KEPT HERE'], ['WE', 'DELIVER'], ['BACK IN', '5 MIN']] as const);
    g.fillText(a, x + w / 2, DH / 2 - 14);
    g.fillText(b, x + w / 2, DH / 2 + 12);
    box(g, x + w / 2 - 12, 10, 24, 9, 'rgba(210,205,180,0.8)');
  },
};

export interface InteriorAtlas {
  texture: THREE.CanvasTexture;
  /** The shop table (shopTable()) as a texture, TABLE_W × TABLE_H RGBA bytes. */
  table: THREE.DataTexture;
}

/**
 * Draw the atlas. `scale` is 1 for the full ATLAS_W × ATLAS_H picture and 0.5 for a quarter of
 * the memory (the low profile and phones).
 */
export function createInteriorAtlas(scale: number, anisotropy: number): InteriorAtlas {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(ATLAS_W * scale);
  canvas.height = Math.round(ATLAS_H * scale);
  const g = canvas.getContext('2d')!;
  g.scale(scale, scale);
  const cell = (x: number, y: number, w: number, h: number, draw: () => void): void => {
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.translate(x, y);
    draw();
    g.restore();
  };
  BACK.forEach((name, d) => {
    for (let v = 0; v < VARIANTS; v++) {
      const [col, row] = moduleCell(d + BACK.length * v, BACK.length, BACK_COLS);
      cell(col * W, row * H, W, H, () => BACK_DRAW[name](g, new Rng(0xbac0 + d * 131 + v * 7919)));
    }
  });
  DISPLAY.forEach((name, d) => {
    for (let v = 0; v < VARIANTS; v++) {
      const [col, row] = moduleCell(d + DISPLAY.length * v, DISPLAY.length, DISPLAY_COLS);
      cell(col * W, (BACK_ROWS + row) * H, W, H, () => DISPLAY_DRAW[name](g, new Rng(0xd15 + d * 197 + v * 6113)));
    }
  });
  DECAL.forEach((name, d) => {
    for (let v = 0; v < VARIANTS; v++) {
      const [col, row] = moduleCell(d + DECAL.length * v, DECAL.length, DECAL_COLS);
      cell(col * DW, (BACK_ROWS + DISPLAY_ROWS) * H + row * DH, DW, DH, () => DECAL_DRAW[name](g, new Rng(0xdeca1 + d * 211 + v * 5003)));
    }
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.min(4, anisotropy);
  texture.flipY = false;
  texture.premultiplyAlpha = false;
  texture.needsUpdate = true;
  // Drawn once: after the upload the canvas is only memory (several MB on a phone), so shrink it.
  // Nothing uploads this texture again; a lost graphics context reloads the page.
  texture.onUpdate = () => {
    texture.onUpdate = null;
    canvas.width = canvas.height = 1;
  };
  const table = new THREE.DataTexture(shopTable(), TABLE_W, TABLE_H, THREE.RGBAFormat, THREE.UnsignedByteType);
  table.magFilter = table.minFilter = THREE.NearestFilter;
  table.generateMipmaps = false;
  table.needsUpdate = true;
  return { texture, table };
}
