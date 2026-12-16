/**
 * Facade styles: what a building looks like, keyed by the `styleId` the city generator writes
 * on every BuildingPlan. Plain data (no Three.js) because both sides read it: the geometry
 * builder in the cell workers (bay counts, parapets, roofs, tints) and the facade material on
 * the main thread (window pattern, glass, frames), which receives the table as a small float
 * texture (styleTable()) and looks a style up by the index stored on every vertex.
 *
 * Colours are written as sRGB hex and converted to linear where they are used.
 */

/** Texture layers of the facade array (facadeTextures.ts loads the files in this order). */
export const FACADE_LAYERS = [
  { file: 'red_brick_03', size: 1.6, rough: 0.9, metal: 0 },
  { file: 'whitewashed_brick', size: 2, rough: 0.9, metal: 0 },
  { file: 'painted_plaster_wall', size: 2.4, rough: 0.86, metal: 0 },
  { file: 'white_stucco_02', size: 1.8, rough: 0.94, metal: 0 },
  { file: 'concrete_wall_008', size: 2.7, rough: 0.88, metal: 0 },
  { file: 'exterior_wall_cladding_03', size: 1.96, rough: 0.72, metal: 0 },
  { file: 'white_sandstone_blocks_02', size: 2.6, rough: 0.92, metal: 0 },
  { file: 'granite_tile_03', size: 1.8, rough: 0.35, metal: 0 },
  { file: 'corrugated_iron', size: 1.12, rough: 0.55, metal: 0.55 },
  { file: 'white_planks_clean', size: 1.8, rough: 0.8, metal: 0 },
  { file: 'clay_roof_tiles_02', size: 2.5, rough: 0.88, metal: 0 },
  { file: 'roof_slates_02', size: 3, rough: 0.85, metal: 0 },
  { file: 'bitumen', size: 9, rough: 0.92, metal: 0 },
  { file: 'painted_metal_shutter', size: 2, rough: 0.5, metal: 0.5 },
] as const;

export const LAYER = {
  Brick: 0, PaleBrick: 1, Plaster: 2, Stucco: 3, Concrete: 4, Cladding: 5, Stone: 6, Granite: 7, Corrugated: 8, Planks: 9,
  ClayTiles: 10, Slates: 11, Bitumen: 12, Shutter: 13,
} as const;

/** Window pattern of the upper floors. */
export const PATTERN = {
  /** No windows. */
  None: 0,
  /** Glass curtain wall: vision glass and spandrel bands between thin mullions. */
  Curtain: 1,
  /** A window per bay, set into a solid wall. */
  Punched: 2,
  /** A continuous strip of glass per floor. */
  Ribbon: 3,
  /** Tall windows between piers, with a recessed panel between floors. */
  Strip: 4,
  /** Stacked shipping containers (one colour per container). */
  Containers: 5,
} as const;

/** What a vertex is part of (fa.w); the facade material branches on it. */
export const CLS = {
  /** A wall with the style's window pattern. */
  Wall: 0,
  /** Flat roof surface. */
  RoofFlat: 1,
  /** Pitched roof surface (tiles run along fa.y). */
  RoofPitched: 2,
  /** Copings, cornices, fascias, soffits, canopies: smooth painted trim. */
  Trim: 3,
  /** Painted metal: rooftop plant, masts, cranes. */
  Metal: 4,
  /** Awning fabric (stripes along fa.x). */
  Awning: 5,
  /** A sign board: fa.xy is the position on the sign (0–1), fa.z the sign number. */
  Sign: 6,
  /** A sheet of glass: balcony rails, skylights. */
  Glass: 7,
  /** Metal railing with bars: fa.xy is (metres along it, height above its foot), fa.z its height. */
  Railing: 8,
  /** Wall material without windows: parapets, gable ends, chimneys, bulkheads. */
  Blank: 9,
  /** Helipad deck: fa.xy is the position from its centre (m), fa.z its radius. */
  Helipad: 10,
} as const;

/** How a wall meets its surroundings (packed into fc.w with the ground floor use). */
export const FACING = {
  /** On the lot line against a neighbour: no openings. */
  Party: 0,
  /** Faces a yard, an alley or the block interior: windows, service doors. */
  Secondary: 1,
  /** Faces a street: shopfronts and the entrance. */
  Street: 2,
} as const;

/** Ground floor uses (BuildingPlan.groundFloor) as numbers for the vertex data. */
export const USE_CODE: Record<string, number> = {
  none: 0, shop: 1, restaurant: 2, office_lobby: 3, residential: 4, hotel_lobby: 5, bank: 6, civic: 7, industrial: 8, transport: 9, garage: 10,
};

/** Storefront geometry shared by the builder (awnings, signs) and the material. */
export const SHOPFRONT = {
  /** Height of the fascia band under the first floor line (m). */
  fascia: 0.9,
  /** Solid pier at each end of a unit (m). */
  pier: 0.3,
  /** Stall riser under the glass (m). */
  riser: 0.45,
} as const;

/** Number of signs in the sign atlas (signAtlas.ts): columns × rows. */
export const SIGN_COLS = 8;
export const SIGN_ROWS = 16;
export const SIGN_COUNT = SIGN_COLS * SIGN_ROWS;
/** Step between the sign numbers of neighbouring shops; odd, so a wall never repeats a sign. */
export const SIGN_STEP = 37;

/**
 * Sign number of shop unit `k` of a wall whose first unit has sign `first`. The builder puts
 * that sign's board over the unit and the material shows the matching shop behind its glass
 * (it gets `first` in fc.w and applies the same rule).
 */
export function signOf(first: number, k: number): number {
  return (first + SIGN_STEP * k) % SIGN_COUNT;
}

export interface FacadeStyle {
  /** Wall texture layer. */
  wall: number;
  /** Wall colours a building picks from (sRGB hex). */
  tints: number[];
  /** Coping, cornice, fascia and eaves colour (sRGB hex). */
  trim: number;
  pattern: number;
  /** Target bay width (m); a wall is divided into whole bays. */
  bay: number;
  /** Window width as a fraction of the bay. */
  winW: number;
  /** Sill and head height above the floor line (m); negative values count down from the next floor line. */
  sill: number;
  head: number;
  /** How far the glass sits behind the wall face (m). */
  reveal: number;
  frame: number;
  frameW: number;
  /** Panes across and up. */
  panes: [number, number];
  glass: number;
  /** 0–1: how mirror-like the glass is. */
  reflect: number;
  /** Curtain wall spandrel band / panel between floors of a Strip facade (sRGB hex). */
  spandrel: number;
  /** Solid margin at both ends of a wall (m). */
  edge: number;
  /** Height of a stone band at every floor line (m), 0 for none. */
  belt: number;
  /** Flat roof colours. */
  roofTints: number[];
  /** Texture layer and colours of a pitched roof. */
  pitched: number;
  pitchedTints: number[];
  /** Rise over run of a pitched roof. */
  pitch: number;
  /** Parapet height above a flat roof (m). */
  parapet: number;
  /** How far a cornice projects (m), 0 for none. */
  cornice: number;
  /** Every n-th bay has balconies (0: none). */
  balcony: number;
  /** Share of shop units with an awning. */
  awning: number;
  /** Share of windows lit at night, and how warm the light is (0 office white – 1 lamp). */
  lit: number;
  warm: number;
  /** Rooms behind the glass: 0 office, 1 home, 2 industrial. */
  interior: number;
  /** Domes, spires and other metal roofs (sRGB hex). */
  metal: number;
}

const BASE: FacadeStyle = {
  wall: LAYER.Plaster, tints: [0xd9d2c5], trim: 0xcfc9bd, pattern: PATTERN.Punched, bay: 3.2, winW: 0.5, sill: 0.95, head: 2.45,
  reveal: 0.18, frame: 0x2b2e33, frameW: 0.05, panes: [2, 1], glass: 0x40515c, reflect: 0.35, spandrel: 0x30363c, edge: 0.6, belt: 0,
  roofTints: [0x8a8780, 0x6f6c66, 0xa9a69e, 0x5b5d60], pitched: LAYER.Slates, pitchedTints: [0x55504b], pitch: 0.42, parapet: 0.9, cornice: 0,
  balcony: 0, awning: 0.5, lit: 0.35, warm: 0.3, interior: 0, metal: 0x8c9296,
};

const S = (o: Partial<FacadeStyle>): FacadeStyle => ({ ...BASE, ...o });

const CURTAIN: Partial<FacadeStyle> = {
  wall: LAYER.Concrete, tints: [0x9aa0a4], trim: 0x8a9196, pattern: PATTERN.Curtain, bay: 1.5, winW: 1, sill: 0.85, head: -0.35, reveal: 0.03,
  frameW: 0.06, panes: [1, 1], edge: 0, parapet: 1.8, lit: 0.3, warm: 0.1, awning: 0.15,
};

const HOUSE: Partial<FacadeStyle> = {
  pattern: PATTERN.Punched, bay: 3.4, winW: 0.42, sill: 0.9, head: 2.2, reveal: 0.1, frame: 0xf2efe8, frameW: 0.06, panes: [2, 2], edge: 0.7,
  parapet: 0.3, lit: 0.5, warm: 1, interior: 1, awning: 0, glass: 0x3b4a52, reflect: 0.3, roofTints: [0xb9b5ab, 0x8f8b83],
};

const SHED: Partial<FacadeStyle> = {
  pattern: PATTERN.None, edge: 1, parapet: 0, lit: 0.1, warm: 0.2, interior: 2, awning: 0, pitched: LAYER.Corrugated,
  pitchedTints: [0x9aa2a6, 0x8a9296, 0xa7a79f], pitch: 0.25, roofTints: [0x8f9498, 0x7a7f83],
};

export const FACADE_STYLES: Record<string, FacadeStyle> = {
  // --- Towers and offices -----------------------------------------------------------------
  glass_blue: S({ ...CURTAIN, frame: 0x8e979e, glass: 0x3a6a96, spandrel: 0x2a4e73, reflect: 0.78 }),
  glass_green: S({ ...CURTAIN, frame: 0xb5bcc0, glass: 0x478576, spandrel: 0x2e5d52, reflect: 0.74 }),
  glass_black: S({ ...CURTAIN, frame: 0x24282c, glass: 0x1d252b, spandrel: 0x13181c, reflect: 0.86, bay: 1.35 }),
  glass_silver: S({ ...CURTAIN, frame: 0xd0d6da, glass: 0x97abb8, spandrel: 0x77888f, reflect: 0.9, bay: 1.8 }),
  meridian_glass: S({ ...CURTAIN, frame: 0xc4ad74, glass: 0x56799e, spandrel: 0x375576, reflect: 0.9, bay: 2, parapet: 2.4 }),
  terminal_glass: S({ ...CURTAIN, frame: 0xe8ecee, glass: 0x6a98b0, spandrel: 0x9fb0b8, reflect: 0.6, bay: 3, sill: 0.3, parapet: 0.6, pitched: LAYER.Corrugated, pitchedTints: [0xc9cdd0] }),
  stone_deco: S({
    wall: LAYER.Plaster, tints: [0xcdbfa6, 0xd8cdb8, 0xbfae92], trim: 0xd9cfba, pattern: PATTERN.Strip, bay: 2.8, winW: 0.5, sill: 0.75,
    head: -0.55, reveal: 0.28, frame: 0x3a3f45, panes: [1, 2], glass: 0x2e3d47, reflect: 0.4, spandrel: 0x6b5a42, edge: 1.2, parapet: 1.5,
    cornice: 0.4, lit: 0.3, warm: 0.4,
  }),
  concrete_grid: S({
    wall: LAYER.Concrete, tints: [0xb9b6ae, 0xa9a69f, 0xc7c2b6], trim: 0xb4b1a9, pattern: PATTERN.Punched, bay: 3, winW: 0.74, sill: 0.8,
    head: -0.7, reveal: 0.45, frame: 0x24272b, panes: [2, 1], glass: 0x26333d, reflect: 0.45, edge: 0.8, parapet: 1.2, lit: 0.3, warm: 0.15,
  }),
  office_concrete: S({
    wall: LAYER.Concrete, tints: [0xbdb9b0, 0xa8a59e, 0xc9c5ba], trim: 0xaeaba3, pattern: PATTERN.Ribbon, bay: 3.2, sill: 0.95, head: 2.55,
    reveal: 0.12, frame: 0x2a2d31, panes: [2, 1], glass: 0x33444f, reflect: 0.45, edge: 0.5, lit: 0.3, warm: 0.15,
  }),
  office_brick: S({
    wall: LAYER.Brick, tints: [0x8a4b3a, 0x7a4334, 0x9a6247], trim: 0xcfc6b4, pattern: PATTERN.Punched, bay: 3, winW: 0.6, sill: 0.9, head: 2.6,
    reveal: 0.22, frame: 0xe6e2d8, panes: [2, 2], belt: 0.25, cornice: 0.3, parapet: 1, lit: 0.3, warm: 0.3,
  }),
  medical_white: S({
    wall: LAYER.Cladding, tints: [0xe9ebea, 0xdfe3e4], trim: 0xd5d9da, pattern: PATTERN.Ribbon, bay: 3.6, sill: 1, head: 2.5, reveal: 0.08,
    frame: 0x9aa3a8, glass: 0x4a6e7d, reflect: 0.5, edge: 0.4, parapet: 1, lit: 0.6, warm: 0.05, awning: 0,
  }),
  // --- Mid-rise and low-rise ----------------------------------------------------------------
  boutique_stone: S({
    wall: LAYER.Stone, tints: [0xd9ccb3, 0xcbbd9f, 0xe2d8c4], trim: 0xe0d6c2, bay: 3.4, winW: 0.55, sill: 0.6, head: 2.7, reveal: 0.3,
    frame: 0x1e2124, panes: [1, 1], cornice: 0.45, awning: 0.7, lit: 0.4, warm: 0.7,
  }),
  boutique_white: S({
    wall: LAYER.Plaster, tints: [0xf0ede6, 0xe9e4da, 0xe4e6e3], trim: 0xf4f2ec, bay: 3.2, winW: 0.6, sill: 0.6, head: 2.7, reveal: 0.22,
    frame: 0x1b1d20, panes: [1, 1], cornice: 0.25, awning: 0.6, lit: 0.4, warm: 0.7,
  }),
  mid_brick: S({
    wall: LAYER.Brick, tints: [0x8f4f3c, 0x7d4636, 0xa0694d, 0x6f4a3d], trim: 0xd2c8b6, bay: 3, winW: 0.48, sill: 0.9, head: 2.4, reveal: 0.2,
    frame: 0xe8e4da, panes: [1, 2], cornice: 0.35, lit: 0.45, warm: 0.85, interior: 1,
  }),
  mid_stucco: S({
    wall: LAYER.Stucco, tints: [0xe8dcc6, 0xdcc9a8, 0xe2b99a, 0xcfd6d2, 0xf0e6d2], trim: 0xe9e2d2, bay: 3.2, winW: 0.5, sill: 0.9, head: 2.4,
    reveal: 0.16, frame: 0x3b3e42, panes: [2, 1], parapet: 0.8, balcony: 2, lit: 0.45, warm: 0.85, interior: 1,
  }),
  mid_tile: S({
    wall: LAYER.Cladding, tints: [0xd7d9d6, 0xc4cbd0, 0xe5dccb], trim: 0xc9cdcd, bay: 3.2, winW: 0.62, sill: 0.85, head: 2.45, reveal: 0.12,
    frame: 0x2a2d31, panes: [2, 1], balcony: 3, lit: 0.45, warm: 0.8, interior: 1,
  }),
  mid_concrete: S({
    wall: LAYER.Concrete, tints: [0xb5b2aa, 0xc2beb4, 0xa9aaa6], trim: 0xb0ada5, bay: 3.3, winW: 0.6, sill: 0.85, head: 2.45, reveal: 0.3,
    frame: 0x26292d, panes: [2, 1], balcony: 2, lit: 0.45, warm: 0.8, interior: 1,
  }),
  low_brick: S({
    wall: LAYER.Brick, tints: [0x8f4f3c, 0x7d4636, 0xa0694d, 0x6f4a3d, 0xb08a6a], trim: 0xd2c8b6, bay: 2.8, winW: 0.45, sill: 0.9, head: 2.3,
    reveal: 0.2, frame: 0xe8e4da, panes: [1, 2], cornice: 0.3, parapet: 0.7, awning: 0.6, lit: 0.45, warm: 0.85, interior: 1,
    pitchedTints: [0x554e49, 0x65574c],
  }),
  low_stucco: S({
    wall: LAYER.Stucco, tints: [0xead9bb, 0xe4c3a0, 0xd9d3c4, 0xf1e9d8, 0xc9b79a], trim: 0xece4d3, bay: 3, winW: 0.45, sill: 0.9, head: 2.3,
    reveal: 0.16, frame: 0x44403b, panes: [2, 1], parapet: 0.6, awning: 0.55, lit: 0.45, warm: 0.85, interior: 1, pitched: LAYER.ClayTiles,
    pitchedTints: [0xb5593a, 0xa64d33],
  }),
  low_painted: S({
    wall: LAYER.PaleBrick, tints: [0xd8d2c6, 0xb9c4c9, 0xd9c08e, 0xc9a28e, 0xa9b8a2], trim: 0xe6e1d6, bay: 2.9, winW: 0.46, sill: 0.9, head: 2.3,
    reveal: 0.18, frame: 0xf0ede6, panes: [1, 2], parapet: 0.7, cornice: 0.2, awning: 0.6, lit: 0.45, warm: 0.85, interior: 1,
    pitchedTints: [0x554e49, 0x4a4f55],
  }),
  low_tile: S({
    wall: LAYER.Cladding, tints: [0xdad6cc, 0xc7ccd0, 0xe6dfd0], trim: 0xcfd1ce, bay: 3, winW: 0.55, sill: 0.9, head: 2.35, reveal: 0.12,
    frame: 0x2d3034, panes: [2, 1], parapet: 0.6, awning: 0.5, lit: 0.45, warm: 0.8, interior: 1, pitchedTints: [0x5a5550],
  }),
  // --- Houses and estates -------------------------------------------------------------------
  house_ranch: S({
    ...HOUSE, wall: LAYER.Cladding, tints: [0xd9d3c4, 0xc8cfd2, 0xb7a98e, 0xe8e2d2, 0x9aa7ad], trim: 0xf0ede6,
    pitched: LAYER.Slates, pitchedTints: [0x5a5550, 0x6b5d50, 0x4a4f55], pitch: 0.36,
  }),
  house_spanish: S({
    ...HOUSE, wall: LAYER.Stucco, tints: [0xf1e7d3, 0xe9d7b8, 0xe6c7a2, 0xf5efe2], trim: 0xe9dcc4, winW: 0.38, reveal: 0.25, frame: 0x4a3526,
    pitched: LAYER.ClayTiles, pitchedTints: [0xb5593a, 0xa64d33, 0xc0684a], pitch: 0.34,
  }),
  house_craftsman: S({
    ...HOUSE, wall: LAYER.Planks, tints: [0x7d8a73, 0x8a6f55, 0x5f7480, 0xa39274, 0x6d5a4c], trim: 0xf0ead8, frame: 0xf0ead8,
    pitched: LAYER.Slates, pitchedTints: [0x4d4a47, 0x5d5045], pitch: 0.5,
  }),
  house_modern: S({
    ...HOUSE, wall: LAYER.Plaster, tints: [0xf2f1ed, 0xdcdcda, 0x3a3d40, 0xcfc8ba], trim: 0x2a2c2f, winW: 0.75, sill: 0.5, head: 2.6,
    frame: 0x1d1f22, panes: [3, 1], reveal: 0.12, parapet: 0.4, pitched: LAYER.Corrugated, pitchedTints: [0x3e4347, 0x54595d], pitch: 0.16,
  }),
  beach_cottage: S({
    ...HOUSE, wall: LAYER.Planks, tints: [0xf3f1ea, 0xbfd8e0, 0xf0d9a8, 0xe7b7a3, 0xc4dcc6], trim: 0xfaf8f2, frame: 0xfaf8f2,
    pitched: LAYER.Slates, pitchedTints: [0x6a6660, 0x8a8478], pitch: 0.45,
  }),
  estate_mediterranean: S({
    ...HOUSE, wall: LAYER.Stucco, tints: [0xf3ead8, 0xead9bd, 0xe8cdb0], trim: 0xe6d6bb, winW: 0.4, reveal: 0.3, frame: 0x3d2c20, bay: 3.8,
    head: 2.5, pitched: LAYER.ClayTiles, pitchedTints: [0xb5593a, 0xa64d33], pitch: 0.34, balcony: 3,
  }),
  estate_modern: S({
    ...HOUSE, wall: LAYER.Plaster, tints: [0xf4f3f0, 0xe2e0db, 0x2f3235], trim: 0x232527, winW: 0.82, sill: 0.2, head: 2.9, frame: 0x17191b,
    panes: [3, 1], bay: 4.2, reveal: 0.14, parapet: 0.4, pitched: LAYER.Corrugated, pitchedTints: [0x3a3f43], pitch: 0.14,
  }),
  estate_tudor: S({
    ...HOUSE, wall: LAYER.PaleBrick, tints: [0xd9cdb8, 0xc7b79d, 0xb39c82], trim: 0x3a2d22, frame: 0x33261c, panes: [3, 3], bay: 3.6,
    pitched: LAYER.Slates, pitchedTints: [0x4a403a, 0x5a4a3d], pitch: 0.62,
  }),
  estate_colonial: S({
    ...HOUSE, wall: LAYER.Cladding, tints: [0xf4f2ec, 0xe9e4d6, 0xd2d9dc], trim: 0xfaf9f5, frame: 0xfaf9f5, panes: [2, 3], bay: 3.6,
    pitched: LAYER.Slates, pitchedTints: [0x3f4245, 0x4b4744], pitch: 0.45,
  }),
  club_white: S({
    wall: LAYER.Cladding, tints: [0xf6f5f1], trim: 0xfbfaf7, pattern: PATTERN.Ribbon, bay: 3.6, sill: 0.4, head: 2.7, reveal: 0.1, frame: 0xdfe3e4,
    glass: 0x4d7a88, reflect: 0.5, edge: 0.5, parapet: 0.6, awning: 0.6, lit: 0.6, warm: 0.8, interior: 1,
  }),
  // --- Industry ---------------------------------------------------------------------------
  shed_metal: S({ ...SHED, wall: LAYER.Corrugated, tints: [0xaab3b8, 0x8fa0ab, 0xc2c0b6, 0x7e8c7a, 0xb6a58a], trim: 0x6f777c }),
  warehouse_port: S({ ...SHED, wall: LAYER.Corrugated, tints: [0x8794a0, 0xa35d45, 0x6f8496, 0xb9b3a4], trim: 0x5d666c }),
  hangar_metal: S({ ...SHED, wall: LAYER.Corrugated, tints: [0xb9c0c4, 0xa7b1b7], trim: 0x7b858b, pitchedTints: [0xb4bbbf, 0xa3abb0] }),
  warehouse_concrete: S({
    ...SHED, wall: LAYER.Concrete, tints: [0xb7b4ac, 0xa5a29b, 0xc3bfb4], trim: 0xa6a39b, pattern: PATTERN.Punched, bay: 6, winW: 0.6, sill: -2.6,
    head: -1.2, reveal: 0.2, frame: 0x3a3f44, panes: [4, 2], glass: 0x4a5a62, reflect: 0.3, parapet: 0.6,
  }),
  shed_brick: S({
    ...SHED, wall: LAYER.Brick, tints: [0x8a4a38, 0x7a4636, 0x96604a], trim: 0xc9bfad, pattern: PATTERN.Punched, bay: 5, winW: 0.62, sill: -3,
    head: -1.2, reveal: 0.24, frame: 0x2f3438, panes: [4, 3], glass: 0x4a5a62, reflect: 0.3, cornice: 0.2, parapet: 0.6,
  }),
  farm_white: S({ ...HOUSE, wall: LAYER.Cladding, tints: [0xf2efe6, 0xe6e0cf], trim: 0xf7f5ee, pitched: LAYER.Corrugated, pitchedTints: [0x8f9499, 0x7c4a3c], pitch: 0.5 }),
  farm_timber: S({ ...HOUSE, wall: LAYER.Planks, tints: [0x8a6e52, 0x74583f, 0x9b8162], trim: 0xe9e2d0, pitched: LAYER.Slates, pitchedTints: [0x5a5048], pitch: 0.5 }),
  barn_red: S({ ...SHED, wall: LAYER.Planks, tints: [0x8e2f26, 0x7b2a22, 0x9a3b2c], trim: 0xf0ece2, pitchedTints: [0x8f9499, 0x5b4a40], pitch: 0.6 }),
  containers: S({ ...SHED, wall: LAYER.Corrugated, tints: [0xffffff], pattern: PATTERN.Containers, bay: 12.2, edge: 0, roofTints: [0x6a6f73] }),
  crane_red: S({ ...SHED, wall: LAYER.Shutter, tints: [0xb23a2a], trim: 0xb23a2a, metal: 0xb23a2a }),
  crane_blue: S({ ...SHED, wall: LAYER.Shutter, tints: [0x2a5c9a], trim: 0x2a5c9a, metal: 0x2a5c9a }),
  // --- Landmarks ---------------------------------------------------------------------------
  civic_beaux_arts: S({
    wall: LAYER.Plaster, tints: [0xe4dccb], trim: 0xece5d6, pattern: PATTERN.Strip, bay: 4.2, winW: 0.45, sill: 1, head: -1, reveal: 0.4,
    frame: 0x2e3338, panes: [2, 3], glass: 0x2b3942, spandrel: 0xcfc6b2, edge: 2, belt: 0.5, cornice: 0.8, parapet: 1.4, lit: 0.5, warm: 0.7,
    metal: 0x6f9c8c, awning: 0,
  }),
  neoclassical_bank: S({
    wall: LAYER.Plaster, tints: [0xdcd3bf], trim: 0xe6dfcd, pattern: PATTERN.Strip, bay: 4.6, winW: 0.42, sill: 1.1, head: -1.1, reveal: 0.5,
    frame: 0x30343a, panes: [2, 3], glass: 0x27343d, spandrel: 0xc6bca6, edge: 2.4, belt: 0.5, cornice: 0.9, parapet: 1.5, lit: 0.3, warm: 0.7,
    pitched: LAYER.Slates, pitchedTints: [0x9a9486], pitch: 0.3, awning: 0,
  }),
  station_mission: S({
    wall: LAYER.Stucco, tints: [0xf0e6d0], trim: 0xe4d6ba, bay: 5, winW: 0.42, sill: 1.2, head: -1.4, reveal: 0.4, frame: 0x4a3526,
    panes: [2, 3], edge: 2, parapet: 0.8, pitched: LAYER.ClayTiles, pitchedTints: [0xb5593a], pitch: 0.4, lit: 0.6, warm: 0.8, awning: 0,
  }),
  civic_concrete: S({
    wall: LAYER.Concrete, tints: [0xa9a69e], trim: 0x9c9991, pattern: PATTERN.Strip, bay: 3.2, winW: 0.4, sill: 0.8, head: -0.7, reveal: 0.4,
    frame: 0x202327, panes: [1, 2], glass: 0x1f2a33, reflect: 0.5, spandrel: 0x8d8a83, edge: 1.2, parapet: 1.2, lit: 0.6, warm: 0.1, awning: 0,
  }),
  observatory_deco: S({
    wall: LAYER.Plaster, tints: [0xf3f0e8], trim: 0xf7f5ef, pattern: PATTERN.Strip, bay: 4, winW: 0.3, sill: 1, head: -1.2, reveal: 0.3,
    frame: 0x3a3f45, panes: [1, 3], spandrel: 0xe4e0d6, edge: 1.5, parapet: 1, cornice: 0.4, metal: 0x7aa898, awning: 0,
  }),
  lighthouse_white: S({ wall: LAYER.Plaster, tints: [0xf5f4f0], trim: 0xb23a2a, pattern: PATTERN.None, parapet: 1, metal: 0x2d3338, pitchedTints: [0xb23a2a], awning: 0 }),
  tower_concrete: S({
    wall: LAYER.Concrete, tints: [0xbcb9b1], trim: 0xaaa79f, pattern: PATTERN.Ribbon, bay: 3, sill: 1, head: 2.6, reveal: 0.1, frame: 0x24272b,
    glass: 0x2f4654, reflect: 0.6, edge: 0.3, parapet: 1, awning: 0,
  }),
  stadium_concrete: S({
    wall: LAYER.Concrete, tints: [0xbcb9b1], trim: 0xc9c6be, pattern: PATTERN.Strip, bay: 6, winW: 0.5, sill: 1, head: -1.5, reveal: 0.6,
    frame: 0x2a2d31, panes: [2, 2], spandrel: 0xa7a49c, edge: 1, parapet: 1.2, awning: 0,
  }),
  dam_concrete: S({ wall: LAYER.Concrete, tints: [0xb3b0a8], trim: 0xa5a29a, pattern: PATTERN.None, parapet: 1.1, awning: 0 }),
};

/** Fallback style per building kind for ids the table does not know. */
const KIND_STYLE: Record<string, string> = {
  tower: 'glass_blue', office: 'office_concrete', midrise: 'mid_stucco', lowrise: 'low_stucco', landmark: 'civic_concrete', house: 'house_ranch',
  estate: 'estate_modern', farmhouse: 'farm_white', shed: 'shed_metal', garage: 'house_ranch', barn: 'barn_red', hangar: 'hangar_metal',
  container_stack: 'containers', crane: 'crane_red',
};

export const STYLE_IDS: readonly string[] = Object.keys(FACADE_STYLES);
const STYLE_INDEX = new Map(STYLE_IDS.map((id, i) => [id, i]));

/** Row of a style in the table (falls back by building kind, then to the first style). */
export function styleIndex(styleId: string, kind: string): number {
  return STYLE_INDEX.get(styleId) ?? STYLE_INDEX.get(KIND_STYLE[kind] ?? '') ?? 0;
}

export function styleAt(index: number): FacadeStyle {
  return FACADE_STYLES[STYLE_IDS[index]!]!;
}

/** sRGB hex → linear RGB (0–1). */
export function linear(hex: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const f = (v: number): number => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  out[0] = f((hex >> 16) & 255);
  out[1] = f((hex >> 8) & 255);
  out[2] = f(hex & 255);
  return out;
}

/** Texels per style in the style table. */
export const STYLE_TEXELS = 7;

/**
 * The style table as RGBA float texels, STYLE_TEXELS per style (one row each):
 *   0  wall layer, pattern, edge, belt
 *   1  window width, sill, head, reveal
 *   2  frame rgb, frame width
 *   3  glass rgb, reflect
 *   4  spandrel rgb, (unused)
 *   5  panes x, panes y, balcony period, pitched roof layer
 *   6  lit share, warmth, interior kind, (unused)
 */
export function styleTable(): Float32Array {
  const out = new Float32Array(STYLE_IDS.length * STYLE_TEXELS * 4);
  const c: [number, number, number] = [0, 0, 0];
  STYLE_IDS.forEach((id, i) => {
    const s = FACADE_STYLES[id]!;
    const o = i * STYLE_TEXELS * 4;
    out.set([s.wall, s.pattern, s.edge, s.belt], o);
    out.set([s.winW, s.sill, s.head, s.reveal], o + 4);
    linear(s.frame, c);
    out.set([c[0], c[1], c[2], s.frameW], o + 8);
    linear(s.glass, c);
    out.set([c[0], c[1], c[2], s.reflect], o + 12);
    linear(s.spandrel, c);
    out.set([c[0], c[1], c[2], 0], o + 16);
    out.set([s.panes[0], s.panes[1], s.balcony, s.pitched], o + 20);
    out.set([s.lit, s.warm, s.interior, 0], o + 24);
  });
  return out;
}
