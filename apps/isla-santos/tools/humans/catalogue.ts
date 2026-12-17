/**
 * What goes into the people kit: the bodies, skins, eyes, brows, lashes, clothes, shoes, hats
 * and hair taken from the CC0 MakeHuman assets, with how each is worn.
 *
 * Costume pieces in the packs (pirate boots, anime hair, a Mycenaean tunic) are left out: the
 * kit dresses the people of a modern coastal city.
 */
import type { SourceId } from './sources';

export type Sex = 'm' | 'f';
export type Slot = 'body' | 'eyes' | 'brows' | 'lashes' | 'hair' | 'hat' | 'outfit' | 'top' | 'bottom' | 'dress' | 'shoes';

/** A rectangle of a texture, in its own pixels (the source textures are 2048 square unless noted). */
export type Box = [x0: number, y0: number, x1: number, y1: number];

/** Paint-over for branding printed on a texture: either copied fabric from a plain area, or a flat fill. */
export type Fix =
  | { kind: 'patch'; box: Box; from: [dx: number, dy: number] }
  | { kind: 'fill'; box: Box };

export interface ItemDef {
  id: string;
  src: SourceId;
  /** Folder of the item inside its archive. */
  dir: string;
  slot: Slot;
  sex: Sex[];
  label: string;
  /**
   * keep: the texture's own colours. tint: the texture is stored as shading only and each person
   * colours it (solid garments, hair, brows), from `palette` when the item names one.
   */
  colour: 'keep' | 'tint';
  palette?: string[];
  fixes?: Fix[];
  /** Texture size in the kit. */
  size?: number;
  /** A top worn inside the bottom (tucked in) rather than over it. */
  tucked?: boolean;
  /** How often random people pick it relative to others of its slot (default 1). */
  weight?: number;
  /** Random people older than this (years) do not pick it: hot pants and mini skirts. */
  maxAge?: number;
}

const SYS: SourceId = 'system';

/** The MakeHuman logo on the system T-shirts: copy plain fabric over it (and drop the site watermark). */
const LOGO = {
  m02: [{ kind: 'patch', box: [1015, 195, 1280, 480], from: [0, 300] }, { kind: 'fill', box: [1650, 1920, 2048, 2048] }] as Fix[],
  m04: [{ kind: 'patch', box: [1015, 195, 1280, 480], from: [0, 300] }, { kind: 'fill', box: [1650, 1920, 2048, 2048] }] as Fix[],
  f01: [{ kind: 'patch', box: [1455, 315, 1830, 630], from: [-380, 0] }, { kind: 'fill', box: [1650, 1920, 2048, 2048] }] as Fix[],
  f02: [{ kind: 'patch', box: [1455, 315, 1830, 630], from: [-380, 0] }, { kind: 'fill', box: [1650, 1920, 2048, 2048] }, { kind: 'fill', box: [1545, 815, 1680, 945] }] as Fix[],
  /** White tee: the logo on the chest, its echo on the back and a speck on the sleeve. */
  m06: [
    { kind: 'patch', box: [915, 248, 1275, 408], from: [0, 330] },
    { kind: 'patch', box: [408, 238, 602, 332], from: [0, 330] },
    { kind: 'patch', box: [1503, 316, 1542, 360], from: [0, 120] },
  ] as Fix[],
};

/** Everyday garment colours (sRGB): neutrals, navy, denim, olive, earth tones and a few brights. */
const GARMENT = ['#f2f0ea', '#d9d4c7', '#9a9a96', '#4a4c50', '#1d1e22', '#24324d', '#3f5f8a', '#6d8db5', '#556046', '#7c6a4e', '#a0522d', '#b83a32', '#d98c3a', '#e8c547', '#2f7d6d', '#8e5c8a', '#d77ba0', '#5bb0c9'];
const TROUSERS = ['#1d1e22', '#33363b', '#24324d', '#4b4f56', '#6b5b45', '#a89a7d', '#d6cfbd', '#3d4733'];
const SUIT = ['#1b1c20', '#262b36', '#2e3a52', '#4a4d52', '#6b6f75', '#8a7b66', '#c9c2b2'];
const SKIRT = ['#1d1e22', '#24324d', '#556046', '#7c6a4e', '#a0522d', '#8c2f39', '#8e5c8a', '#d9d4c7', '#2f7d6d', '#c98b4a'];

export const ITEMS: ItemDef[] = [
  // Bodies (one per sex), eyes, brows, lashes.
  { id: 'body-m', src: SYS, dir: 'proxymeshes/male_generic', slot: 'body', sex: ['m'], label: 'Body', colour: 'keep' },
  { id: 'body-f', src: SYS, dir: 'proxymeshes/female_generic', slot: 'body', sex: ['f'], label: 'Body', colour: 'keep' },
  { id: 'eyes', src: SYS, dir: 'eyes/high-poly', slot: 'eyes', sex: ['m', 'f'], label: 'Eyes', colour: 'keep', size: 256 },
  { id: 'brows-1', src: SYS, dir: 'eyebrows/eyebrow001', slot: 'brows', sex: ['m', 'f'], label: 'Brows', colour: 'tint', size: 256 },
  { id: 'brows-2', src: SYS, dir: 'eyebrows/eyebrow002', slot: 'brows', sex: ['m', 'f'], label: 'Brows', colour: 'tint', size: 256 },
  { id: 'brows-6', src: SYS, dir: 'eyebrows/eyebrow006', slot: 'brows', sex: ['m', 'f'], label: 'Brows', colour: 'tint', size: 256 },
  { id: 'brows-10', src: SYS, dir: 'eyebrows/eyebrow010', slot: 'brows', sex: ['m', 'f'], label: 'Brows', colour: 'tint', size: 256 },
  { id: 'lashes-1', src: SYS, dir: 'eyelashes/eyelashes01', slot: 'lashes', sex: ['m', 'f'], label: 'Lashes', colour: 'tint', size: 256 },
  { id: 'lashes-2', src: SYS, dir: 'eyelashes/eyelashes02', slot: 'lashes', sex: ['m', 'f'], label: 'Lashes', colour: 'tint', size: 256 },

  // Whole outfits from the system assets.
  { id: 'm-check-jeans', src: SYS, dir: 'clothes/male_casualsuit01', slot: 'outfit', sex: ['m'], label: 'Checked shirt and jeans', colour: 'keep', weight: 0.8 },
  { id: 'm-tee-jeans', src: SYS, dir: 'clothes/male_casualsuit02', slot: 'outfit', sex: ['m'], label: 'T-shirt and jeans', colour: 'keep', fixes: LOGO.m02 },
  { id: 'm-stripe-jeans', src: SYS, dir: 'clothes/male_casualsuit03', slot: 'outfit', sex: ['m'], label: 'Striped shirt and jeans', colour: 'keep' },
  { id: 'm-longtee-jeans', src: SYS, dir: 'clothes/male_casualsuit04', slot: 'outfit', sex: ['m'], label: 'Long-sleeve tee and jeans', colour: 'keep', fixes: LOGO.m04 },
  { id: 'm-jacket-jeans', src: SYS, dir: 'clothes/male_casualsuit05', slot: 'outfit', sex: ['m'], label: 'Jacket and jeans', colour: 'keep', weight: 0.8 },
  { id: 'm-white-jeans', src: SYS, dir: 'clothes/male_casualsuit06', slot: 'outfit', sex: ['m'], label: 'White tee and jeans', colour: 'keep', fixes: LOGO.m06 },
  { id: 'm-suit', src: SYS, dir: 'clothes/male_elegantsuit01', slot: 'outfit', sex: ['m'], label: 'Business suit', colour: 'keep', weight: 0.55 },
  { id: 'm-overalls', src: SYS, dir: 'clothes/male_worksuit01', slot: 'outfit', sex: ['m'], label: 'Work overalls', colour: 'keep', weight: 0.3 },
  { id: 'f-tee-jeans', src: SYS, dir: 'clothes/female_casualsuit01', slot: 'outfit', sex: ['f'], label: 'T-shirt and jeans', colour: 'keep', fixes: LOGO.f01 },
  { id: 'f-tee-shorts', src: SYS, dir: 'clothes/female_casualsuit02', slot: 'outfit', sex: ['f'], label: 'T-shirt and denim shorts', colour: 'keep', fixes: LOGO.f02, maxAge: 45 },
  { id: 'f-office', src: SYS, dir: 'clothes/female_elegantsuit01', slot: 'outfit', sex: ['f'], label: 'Blazer and skirt', colour: 'keep' },
  { id: 'f-sport', src: SYS, dir: 'clothes/female_sportsuit01', slot: 'outfit', sex: ['f'], label: 'Sports top and leggings', colour: 'keep', maxAge: 50 },

  // Suits from the community pack.
  { id: 'm-suit-tie', src: 'suits01', dir: 'clothes/toigo_male_suit_tie_and_jacket', slot: 'outfit', sex: ['m'], label: 'Suit and tie', colour: 'keep', weight: 0.55 },
  { id: 'm-suit-3', src: 'suits01', dir: 'clothes/toigo_male_suit_3', slot: 'outfit', sex: ['m'], label: 'Three-piece suit', colour: 'keep', weight: 0.45 },
  { id: 'f-suit', src: 'suits01', dir: 'clothes/toigo_female_suit', slot: 'outfit', sex: ['f'], label: 'Trouser suit', colour: 'keep', weight: 0.5 },

  // Separates.
  { id: 'm-tee', src: 'shirts01', dir: 'clothes/elvs_crude_t-shirt_male', slot: 'top', sex: ['m'], label: 'T-shirt', colour: 'tint', palette: GARMENT },
  { id: 'm-polo', src: 'shirts01', dir: 'clothes/namuhekam_male_polo_shirt', slot: 'top', sex: ['m'], label: 'Polo shirt', colour: 'tint', palette: GARMENT },
  { id: 'f-tee', src: 'shirts01', dir: 'clothes/joepal_crude_t-shirt_female', slot: 'top', sex: ['f'], label: 'T-shirt', colour: 'tint', palette: GARMENT },
  { id: 'f-tucked-tee', src: 'shirts01', dir: 'clothes/toigo_basic_tucked_t-shirt', slot: 'top', sex: ['f'], label: 'Tucked T-shirt', colour: 'tint', palette: GARMENT, tucked: true },
  { id: 'f-camisole', src: 'shirts01', dir: 'clothes/toigo_camisole_top', slot: 'top', sex: ['f'], label: 'Camisole', colour: 'keep', maxAge: 55 },
  { id: 'f-halter', src: 'shirts01', dir: 'clothes/toigo_turtleneck_halter_top', slot: 'top', sex: ['f'], label: 'Halter top', colour: 'tint', palette: GARMENT },
  { id: 'cargo', src: 'pants01', dir: 'clothes/cortu_cargo_pants', slot: 'bottom', sex: ['m', 'f'], label: 'Cargo trousers', colour: 'tint', palette: TROUSERS },
  // Cut very short: on men they read as underwear.
  { id: 'denim-shorts', src: 'pants01', dir: 'clothes/cortu_jeans_shorts', slot: 'bottom', sex: ['f'], label: 'Denim shorts', colour: 'keep', maxAge: 40 },
  { id: 'trousers', src: 'pants01', dir: 'clothes/toigo_wool_pants', slot: 'bottom', sex: ['m', 'f'], label: 'Trousers', colour: 'tint', palette: TROUSERS },
  // Its own print is loud enough to be noticed twice in a street: plain colours instead.
  { id: 'f-long-skirt', src: 'skirts01', dir: 'clothes/toigo_long_full_skirt', slot: 'bottom', sex: ['f'], label: 'Long skirt', colour: 'tint', palette: SKIRT },
  { id: 'f-mini-skirt', src: 'skirts01', dir: 'clothes/toigo_tiered_mini_skirt', slot: 'bottom', sex: ['f'], label: 'Tiered mini skirt', colour: 'tint', palette: SUIT, maxAge: 45 },
  { id: 'f-halter-dress', src: 'dress01', dir: 'clothes/toigo_halter_dress_knee_length', slot: 'dress', sex: ['f'], label: 'Halter dress', colour: 'tint', palette: GARMENT },
  { id: 'f-shift-dress', src: 'dress01', dir: 'clothes/toigo_shift_dress', slot: 'dress', sex: ['f'], label: 'Shift dress', colour: 'tint', palette: GARMENT },
  { id: 'f-sun-dress', src: 'dress01', dir: 'clothes/toigo_camisole_dress_with_full_skirt', slot: 'dress', sex: ['f'], label: 'Sun dress', colour: 'keep' },

  // Shoes.
  { id: 'brogues', src: SYS, dir: 'clothes/shoes01', slot: 'shoes', sex: ['m', 'f'], label: 'Brown shoes', colour: 'keep', size: 512 },
  { id: 'trail', src: SYS, dir: 'clothes/shoes02', slot: 'shoes', sex: ['m', 'f'], label: 'Trail shoes', colour: 'keep', size: 512 },
  { id: 'boots', src: SYS, dir: 'clothes/shoes03', slot: 'shoes', sex: ['m', 'f'], label: 'Boots', colour: 'keep', size: 512 },
  { id: 'oxfords', src: SYS, dir: 'clothes/shoes04', slot: 'shoes', sex: ['m', 'f'], label: 'Black shoes', colour: 'keep', size: 512 },
  { id: 'white-sneakers', src: SYS, dir: 'clothes/shoes05', slot: 'shoes', sex: ['m', 'f'], label: 'White trainers', colour: 'keep', size: 512 },
  { id: 'blue-sneakers', src: SYS, dir: 'clothes/shoes06', slot: 'shoes', sex: ['m', 'f'], label: 'Blue trainers', colour: 'keep', size: 512 },
  { id: 'f-ankle-boots', src: 'shoes01', dir: 'clothes/toigo_ankle_boots_female', slot: 'shoes', sex: ['f'], label: 'Ankle boots', colour: 'keep', size: 512 },

  // Hats.
  { id: 'fedora', src: SYS, dir: 'clothes/fedora01', slot: 'hat', sex: ['m'], label: 'Fedora', colour: 'tint', palette: ['#3a3a3c', '#6b5b45', '#c9c2b2', '#24324d'], size: 512 },

  // Hair (coloured per person).
  { id: 'short-1', src: SYS, dir: 'hair/short01', slot: 'hair', sex: ['m'], label: 'Short', colour: 'tint' },
  { id: 'short-2', src: SYS, dir: 'hair/short02', slot: 'hair', sex: ['m', 'f'], label: 'Short', colour: 'tint' },
  { id: 'short-3', src: SYS, dir: 'hair/short03', slot: 'hair', sex: ['m'], label: 'Crop', colour: 'tint' },
  { id: 'short-4', src: SYS, dir: 'hair/short04', slot: 'hair', sex: ['m'], label: 'Buzz', colour: 'tint' },
  { id: 'afro', src: SYS, dir: 'hair/afro01', slot: 'hair', sex: ['m', 'f'], label: 'Afro', colour: 'tint' },
  { id: 'bob-1', src: SYS, dir: 'hair/bob01', slot: 'hair', sex: ['f'], label: 'Bob', colour: 'tint' },
  { id: 'bob-2', src: SYS, dir: 'hair/bob02', slot: 'hair', sex: ['f'], label: 'Straight bob', colour: 'tint' },
  { id: 'long', src: SYS, dir: 'hair/long01', slot: 'hair', sex: ['f'], label: 'Long', colour: 'tint' },
  { id: 'ponytail', src: SYS, dir: 'hair/ponytail01', slot: 'hair', sex: ['f'], label: 'Ponytail', colour: 'tint' },
  { id: 'braid', src: SYS, dir: 'hair/braid01', slot: 'hair', sex: ['f'], label: 'Braid', colour: 'tint' },
  { id: 'messy', src: 'hair01', dir: 'hair/cortu_short_messy_hair', slot: 'hair', sex: ['m', 'f'], label: 'Messy', colour: 'tint' },
  // Not used: hair/rehmanpolanski_hair_bun_brown, whose own file says AGPL3 although the pack is CC0.
  { id: 'curled-bob', src: 'hair01', dir: 'hair/toigo_curled_under_bob', slot: 'hair', sex: ['f'], label: 'Curled bob', colour: 'tint' },
];

/** Skin textures: [folder, sex, age band, complexion]. */
export const SKINS: [dir: string, sex: Sex, age: 'young' | 'middle' | 'old', tone: 'african' | 'asian' | 'caucasian'][] = [];
for (const age of ['young', 'middleage', 'old'] as const) {
  for (const tone of ['african', 'asian', 'caucasian'] as const) {
    for (const [sex, word] of [['m', 'male'], ['f', 'female']] as const) {
      SKINS.push([`skins/${age}_${tone}_${word}`, sex, age === 'middleage' ? 'middle' : age, tone]);
    }
  }
}

/** Eye colours: material files in eyes/materials. */
export const EYE_COLOURS = ['brown', 'brownlight', 'green', 'bluegreen', 'blue', 'grey'];
