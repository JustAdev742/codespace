/**
 * The sign atlas: SIGN_COLS × SIGN_ROWS shop signs drawn on a canvas at start-up and sampled by
 * the facade material for the sign boards buildingBuild.ts hangs on shopfronts. Every name is
 * made up for Isla Santos from the two word lists below (a place or family name plus a trade,
 * in English or Spanish as the island would mix them); none is a real brand.
 *
 * signSpec() is pure (the tests check it); createSignAtlas() needs a canvas.
 */
import * as THREE from 'three';
import { Rng } from '../../../shared/math/rng';
import { SIGN_COLS, SIGN_COUNT, SIGN_ROWS } from '../build/facadeStyles';

const NAMES = [
  'Marea', 'Brisa', 'Solano', 'Caracola', 'Vega', "Lupe's", 'Tidewater', 'Palmetto', 'Coral Key', 'La Garza', 'El Faro', 'Santos',
  'Bahía', 'Mango Row', 'Dos Palmas', 'Arrecife', 'Luna Baja', 'Old Harbor', 'Pelican', 'Saltline', 'Cayo', 'Don Rafa', "Abuela's",
  "Kiko's", "Nina's", 'Third Tide', 'Bluefin', 'Sandbar', 'Azul', 'Verano', 'Isla', 'Paloma', 'Canela', 'Mar y Sol', 'Guava',
  'Hibisco', 'Sirena', 'Trade Wind', 'Low Tide', 'Harborview', 'Dockside', 'Mirador', 'Tamarindo', 'Cumbre', 'Estrella', 'Colibrí',
  'Jacaranda', 'Manatee', 'Driftwood', 'Seagrape', 'Banyan', 'Key Lime', 'Sugar Sand', 'Halcyon', 'Ojo de Agua', 'Punta Norte',
  'Calle Sal', 'Farolito', 'Ceiba', 'Pargo Rojo', 'Nueve Olas', 'Tía Carmen', 'Gallo Fino', 'Costa Vieja',
] as const;

const TRADES = [
  'Coffee', 'Bakery', 'Taquería', 'Bodega', 'Laundry', 'Pharmacy', 'Books', 'Records', 'Hardware', 'Barber', 'Nails', 'Tattoo', 'Pawn',
  'Liquor', 'Market', 'Deli', 'Pizza', 'Noodles', 'Ceviche', 'Café', 'Surf Shop', 'Bikes', 'Tailor', 'Florist', 'Optical', 'Dental',
  'Phone Repair', 'Camera', 'Jewelers', 'Cigars', 'Gelato', 'Juice Bar', 'Gym', 'Yoga', 'Arcade', 'Comics', 'Vintage', 'Thrift',
  'Pet Supply', 'Auto Parts', 'Travel', 'Dry Cleaners', 'Shoe Repair', 'Keys & Locks', 'Gallery', 'Tacos', 'Burgers', 'Grill',
  'Cantina', 'Lounge', 'Diner', 'Donuts', 'Tea House', 'Mini Mart', 'Electronics', 'Furniture', 'Fabrics', 'Botánica', 'Panadería',
  'Frutería', 'Lavandería', 'Farmacia', 'Librería', 'Ferretería', 'Heladería', 'Bait & Tackle', 'Dive Shop', 'Print Shop',
] as const;

/** Under-lines for the two-line layouts. */
const TAGS = ['Est. 1962', 'Open late', 'Family owned', 'Since 1978', 'Abierto', 'Open 7 days', 'Hecho aquí', 'Isla Santos', 'Est. 1991', 'Walk-ins welcome'] as const;

/** Background, lettering, accent. */
const PALETTES: ReadonlyArray<readonly [string, string, string]> = [
  ['#101114', '#f2efe6', '#e2b33c'], ['#f2efe6', '#1b1d20', '#b23a2a'], ['#7a1f1f', '#f6ead2', '#f0c987'], ['#12314f', '#f4f1e8', '#f0c04a'],
  ['#1d4a36', '#f1ead6', '#e9c46a'], ['#e7b92e', '#1a1a1a', '#7a1f1f'], ['#c2462c', '#fff4e0', '#ffe08a'], ['#0e5a63', '#f3f0e6', '#f7c873'],
  ['#3c2a4d', '#f4e9d8', '#e9a5c0'], ['#d9d2c0', '#273043', '#b23a2a'], ['#1c2026', '#7fe0d4', '#f25f8f'], ['#f3ede0', '#1d4a36', '#c2462c'],
  ['#28221e', '#e9c46a', '#f3ede0'], ['#e9e4d8', '#12314f', '#c2462c'], ['#b5532a', '#fdf3df', '#2b2b2e'], ['#2b2b2e', '#ff9d3c', '#ffd27a'],
];

const FONTS = [
  'Impact, "Arial Narrow", "Helvetica Neue", sans-serif',
  'Georgia, "Times New Roman", serif',
  '"Trebuchet MS", "Segoe UI", Helvetica, Arial, sans-serif',
  '"Brush Script MT", "Segoe Script", "Snell Roundhand", cursive',
  '"Courier New", Courier, monospace',
  'Futura, "Century Gothic", "Avenir Next", Verdana, sans-serif',
] as const;

export interface SignSpec {
  /** Main line and the smaller line under it ('' for none). */
  main: string;
  sub: string;
  background: string;
  ink: string;
  accent: string;
  font: string;
  weight: string;
  italic: boolean;
  upper: boolean;
  /** 0 none, 1 thin outline, 2 accent bars left and right. */
  border: number;
}

export { SIGN_COUNT };

/** The trade on sign number `i` (the word that says what the shop sells). */
export function signTrade(i: number): string {
  return TRADES[(i * 53 + 11) % TRADES.length]!;
}

/** What sign number `i` says and how it is lettered. Deterministic. */
export function signSpec(i: number): SignSpec {
  const rng = new Rng(0x51c0de + i * 7919);
  // Coprime strides walk both lists without repeating a pair within the atlas.
  const name = NAMES[(i * 37 + 5) % NAMES.length]!;
  const trade = signTrade(i);
  const pal = PALETTES[(i * 7 + rng.int(0, 2)) % PALETTES.length]!;
  const fontI = rng.int(0, FONTS.length - 1);
  const script = fontI === 3;
  const layout = rng.int(0, 2);
  let main: string, sub: string;
  if (layout === 0) {
    main = `${name} ${trade}`;
    sub = '';
  } else if (layout === 1) {
    main = name;
    sub = trade;
  } else {
    main = `${name} ${trade}`;
    sub = TAGS[rng.int(0, TAGS.length - 1)]!;
  }
  return {
    main,
    sub,
    background: pal[0],
    ink: pal[1],
    accent: pal[2],
    font: FONTS[fontI]!,
    weight: fontI === 0 || script ? '400' : '700',
    italic: fontI === 1 && rng.chance(0.4),
    upper: !script && rng.chance(0.65),
    border: rng.int(0, 2),
  };
}

export interface SignAtlas {
  texture: THREE.CanvasTexture;
  /** Pixels per sign (width); the height is a quarter of it. */
  cell: number;
}

/** Draw the atlas. `cell` is the width of one sign in pixels (signs are 4 : 1). */
export function createSignAtlas(cell: number, anisotropy: number): SignAtlas {
  const cw = cell, ch = cell / 4;
  const canvas = document.createElement('canvas');
  canvas.width = cw * SIGN_COLS;
  canvas.height = ch * SIGN_ROWS;
  const g = canvas.getContext('2d')!;
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  for (let i = 0; i < SIGN_COUNT; i++) {
    const s = signSpec(i);
    const x0 = (i % SIGN_COLS) * cw, y0 = Math.floor(i / SIGN_COLS) * ch;
    g.fillStyle = s.background;
    g.fillRect(x0, y0, cw, ch);
    let left = cw * 0.06, right = cw * 0.94;
    if (s.border === 1) {
      g.strokeStyle = s.accent;
      g.lineWidth = Math.max(1, ch * 0.035);
      g.strokeRect(x0 + ch * 0.09, y0 + ch * 0.09, cw - ch * 0.18, ch - ch * 0.18);
      left = cw * 0.08;
      right = cw * 0.92;
    } else if (s.border === 2) {
      g.fillStyle = s.accent;
      g.fillRect(x0, y0, cw * 0.035, ch);
      g.fillRect(x0 + cw * 0.965, y0, cw * 0.035, ch);
    }
    const main = s.upper ? s.main.toUpperCase() : s.main;
    const sub = s.sub.toUpperCase();
    const width = right - left;
    const style = s.italic ? 'italic ' : '';
    // Largest size at which the line fits the board.
    const fit = (text: string, size: number, font: string, weight: string): number => {
      g.font = `${style}${weight} ${size}px ${font}`;
      const w = g.measureText(text).width;
      return w > width ? (size * width) / w : size;
    };
    const mainSize = fit(main, ch * (sub ? 0.5 : 0.62), s.font, s.weight);
    g.fillStyle = s.ink;
    g.font = `${style}${s.weight} ${mainSize}px ${s.font}`;
    g.fillText(main, x0 + cw / 2, y0 + ch * (sub ? 0.4 : 0.52));
    if (sub) {
      const subFont = FONTS[2];
      const subSize = fit(sub, ch * 0.2, subFont, '700');
      g.fillStyle = s.accent;
      g.font = `700 ${subSize}px ${subFont}`;
      // Letter-spaced small capitals under the name.
      const spaced = sub.split('').join(' ');
      g.fillText(spaced, x0 + cw / 2, y0 + ch * 0.78);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.min(4, anisotropy);
  texture.needsUpdate = true;
  // Drawn once: after the upload the canvas is only memory (several MB on a phone), so shrink it.
  // Nothing uploads this texture again; a lost graphics context reloads the page.
  texture.onUpdate = () => {
    texture.onUpdate = null;
    canvas.width = canvas.height = 1;
  };
  return { texture, cell };
}
