// The world bed. Continuous layers (wind, insects, crickets, frogs, water, fire, leaves, the
// high-altitude roar) fade with the biome and the game's params; scheduled one-shots (songbirds,
// owls, coyotes, ducks, fire pops, the town's sign and piano) are placed around the listener at
// random distances, so the bed is spatial and never audibly loops.
import { Bag } from './engine.js';
import { tone, noise, sample } from './synth.js';
import { squawk, tweet, trill, hoot, howl } from './creatures.js';
import { piano } from './instruments.js';
import { CRICKETS, INSECTS, FROGS, CREEK, LAP, FIRE, RUSTLE } from './textures.js';
import { POP, CREAK, KNOCK, CLANG, PIANO } from './renders.js';
import { clamp, fin, rand, pick, smooth } from './util.js';

const FAR = 1e5;
export const BIOMES = ['desert', 'grass', 'forest', 'marsh', 'lake', 'mesa', 'town', 'nest'];
// names the game might use for terrain rather than biome
const ALIAS = { rock: 'mesa', canyon: 'mesa', salt: 'desert', sand: 'desert', road: 'desert', mud: 'marsh', water: 'lake', plank: 'town', roost: 'nest' };
const randInt = (lo, hi) => lo + ((Math.random() * (hi - lo + 1)) | 0);
const expo = (rate) => -Math.log(1 - Math.random()) / rate;
const TOWN_PIANO = [62, 64, 66, 69, 71, 74, 76, 78, 81];

// ------------------------------------------------------------------------- event sounds
// bus 'ambOut': the outside world, muffled with the beds when indoors (see _build)
const amb = (fn, o) => ({ amb: true, bus: 'ambOut', prio: 0, cap: 2, ref: 30, rev: 0.3, vary: 0.4, fn, ...o });

function songbird(v) {
  const kind = randInt(0, 2), base = rand(2600, 4200);
  if (kind === 0) trill(v, { n: randInt(6, 12), d: 0.035, gap: rand(0.045, 0.06), f0: base, f1: base * rand(1.1, 1.3), g: 0.1, drift: rand(-0.015, 0.015), fade: 0.4 });
  else if (kind === 1) {
    for (let k = 0, t = 0, n = randInt(3, 5); k < n; k++, t += rand(0.14, 0.22)) {
      const f = base * rand(0.8, 1.2);
      tweet(v, { t, d: rand(0.08, 0.15), g: 0.1, path: [[0, f], [0.04, f * rand(1.05, 1.3)], [0.12, f * rand(0.8, 1)]] });
    }
  } else {
    tweet(v, { d: 0.12, g: 0.1, path: [[0, base], [0.12, base * 1.4]] });
    tweet(v, { t: 0.18, d: 0.1, g: 0.08, path: [[0, base * 1.3], [0.1, base * 0.9]] });
    trill(v, { t: 0.35, n: 5, d: 0.03, gap: 0.045, f0: base * 1.1, f1: base * 1.3, g: 0.07 });
  }
}

export const AMB = {
  'amb.songbird': amb(songbird),
  'amb.meadowlark': amb((v) => {
    const b = rand(2200, 2800);
    tweet(v, { d: 0.25, g: 0.12, path: [[0, b * 1.3], [0.25, b * 1.25]], h2: 0.1 });
    tweet(v, { t: 0.3, d: 0.15, g: 0.1, path: [[0, b * 1.1], [0.15, b]] });
    for (let k = 0; k < 4; k++) tweet(v, { t: 0.5 + k * 0.09, d: 0.07, g: 0.09, path: [[0, b * (1 - k * 0.06)], [0.07, b * (0.9 - k * 0.06)]] });
  }),
  'amb.dove': amb((v) => {
    const f = rand(480, 560);
    hoot(v, 0, f, 0.3, 0.12);
    hoot(v, 0.4, f * 1.2, 0.5, 0.14);
    for (const t of [1.05, 1.45, 1.85]) hoot(v, t, f * 0.95, 0.32, 0.11);
  }),
  'amb.quail': amb((v) => {
    const f = rand(1500, 1800);
    tweet(v, { d: 0.08, g: 0.1, path: [[0, f], [0.08, f * 1.1]] });
    tweet(v, { t: 0.15, d: 0.14, g: 0.13, path: [[0, f * 1.3], [0.07, f * 1.6], [0.14, f * 1.4]] });
    tweet(v, { t: 0.33, d: 0.12, g: 0.1, path: [[0, f * 1.3], [0.12, f * 1.05]] });
  }),
  'amb.woodpecker': amb((v) => {
    const n = randInt(12, 18), r = rand(16, 21);
    for (let k = 0; k < n; k++) sample(v, KNOCK, { t: k / r, g: 0.3 * (1 - k / (n * 1.4)), rate: rand(2.2, 2.6) });
  }),
  'amb.hawk': amb((v) => {
    squawk(v, { d: 1.6, g: 0.2, a: 0.08, r: 0.5, wave: 'glottal', path: [[0, 2600], [0.25, 3000], [1.6, 1700]], formants: [[3000, 3, 1], [4500, 4, 0.3]], noise: 0.35, rough: [30, 0.3], jitter: [9, 40] });
  }, { ref: 40, rev: 0.45 }),
  'amb.raven': amb((v) => {
    for (let k = 0, n = randInt(1, 3); k < n; k++) squawk(v, { t: k * rand(0.45, 0.6), d: 0.28, g: 0.18, path: [[0, 520], [0.05, 600], [0.28, 470]], formants: [[1000, 3, 1], [1900, 4, 0.5]], rough: [42, 0.6], noise: 0.25 });
  }),
  'amb.owl': amb((v) => {
    const f = rand(330, 400);
    hoot(v, 0, f, 0.35, 0.16);
    hoot(v, 0.55, f * 1.04, 0.16, 0.12);
    hoot(v, 0.75, f * 1.04, 0.16, 0.12);
    hoot(v, 1.05, f, 0.45, 0.15);
  }, { rev: 0.45 }),
  'amb.coyote': amb((v) => { howl(v, 0); }, { ref: 40, rev: 0.5 }),
  'amb.poorwill': amb((v) => {
    const f = rand(1500, 1800);
    tweet(v, { d: 0.12, g: 0.12, path: [[0, f], [0.12, f * 1.05]] });
    tweet(v, { t: 0.22, d: 0.22, g: 0.13, path: [[0, f * 0.9], [0.08, f * 1.25], [0.22, f * 1.15]] });
  }, { rev: 0.4 }),
  'amb.duck': amb((v) => {
    for (let k = 0, n = randInt(2, 4); k < n; k++) squawk(v, { t: k * rand(0.16, 0.22), d: 0.12, g: 0.2, path: [[0, 300], [0.03, 330], [0.12, 260]], formants: [[1000, 4, 1], [2400, 5, 0.5]], rough: [70, 0.3], noise: 0.15 });
  }),
  'amb.loon': amb((v) => {
    const f = rand(700, 800);
    tweet(v, { d: 1.8, g: 0.12, a: 0.2, r: 0.5, path: [[0, f], [0.6, f * 1.5], [1.4, f * 1.45], [1.8, f * 1.2]], h2: 0.08 });
  }, { ref: 40, rev: 0.55 }),
  'amb.plop': amb((v) => {
    tone(v, { f: rand(500, 800), f1: rand(1200, 1600), gd: 0.04, d: 0.06, g: 0.12 });
    noise(v, { d: 0.12, g: 0.08, type: 'bandpass', f: 1200, q: 1, color: 'pink' });
    for (let k = 0; k < 3; k++) tone(v, { t: 0.08 + rand(0, 0.25), f: rand(900, 1500), f1: rand(1500, 2400), gd: 0.02, d: 0.03, g: 0.04 });
  }, { ref: 12 }),
  'amb.frog': amb((v) => {
    const f = rand(110, 140);
    for (let k = 0, n = randInt(1, 3); k < n; k++) squawk(v, { t: k * 0.45, d: 0.32, g: 0.22, path: [[0, f], [0.1, f * 1.1], [0.32, f * 0.9]], formants: [[300, 3, 1], [800, 4, 0.5]], rough: [rand(18, 26), 0.9] });
  }),
  'amb.heron': amb((v) => {
    squawk(v, { d: 0.4, g: 0.2, path: [[0, 320], [0.06, 290], [0.4, 220]], formants: [[650, 3, 1], [1250, 3, 0.7]], rough: [46, 0.75], noise: 0.25 });
  }, { ref: 40 }),
  'amb.sign': amb((v) => {
    sample(v, CREAK, { g: 0.3, rate: rand(0.4, 0.55) });
    sample(v, CREAK, { t: rand(0.7, 1), g: 0.22, rate: rand(0.45, 0.6) });
  }, { ref: 10 }),
  // a distant saloon piano: a few notes of the D pentatonic, only if already rendered
  'amb.piano': amb((v) => {
    for (let k = 0, t = 0, n = randInt(2, 4); k < n; k++, t += rand(0.2, 0.45)) {
      const m = pick(TOWN_PIANO);
      if (v.E.assets.peek(PIANO, m)) piano(v, v.at(t), m, rand(0.2, 0.35));
    }
  }, { vary: 0, rev: 0.4 }),
  'amb.clank': amb((v) => { sample(v, CLANG, { g: 0.15, rate: rand(0.5, 0.7) }); }, { ref: 20 }),
  'amb.cluck': amb((v) => {
    for (let k = 0, n = randInt(3, 6); k < n; k++) squawk(v, { t: k * rand(0.12, 0.2), d: 0.07, g: 0.16, path: [[0, 420], [0.02, 480], [0.07, 380]], formants: [[800, 3, 1], [1700, 4, 0.5]], rough: [50, 0.5], noise: 0.2 });
  }, { ref: 15 }),
  'amb.chicks': amb((v) => {
    for (let k = 0, n = randInt(4, 8); k < n; k++) tweet(v, { t: k * rand(0.12, 0.25), d: 0.08, g: 0.08, path: [[0, rand(3200, 3800)], [0.08, rand(2600, 3000)]] });
  }, { ref: 12 }),
  'amb.gust': amb((v) => {
    noise(v, { d: rand(1.5, 3), g: 0.14, color: 'pink', type: 'bandpass', f: rand(300, 500), f1: rand(700, 1100), q: 0.6, shape: 'swell' });
  }, { ref: 40, rev: 0.1 }),
  'amb.pop': amb((v) => {
    sample(v, POP, { g: rand(0.2, 0.45), rate: rand(0.8, 1.3) });
  }, { ref: 4, rev: 0.12, cap: 3, bus: 'amb' }), // the fire is right here: never muffled
};

// rate: events per minute at full weight; by: biome weights; when: day | night | dusk | any;
// dist: metres from the listener; high: up in the sky; wind/water/fire: scaled by that param.
const EVENTS = [
  { name: 'amb.songbird', rate: 8, by: { grass: 1, forest: 1, lake: 0.6, town: 0.5, marsh: 0.4, desert: 0.15, mesa: 0.15, nest: 0.3 }, when: 'day', dist: [15, 60] },
  { name: 'amb.meadowlark', rate: 2, by: { grass: 1, desert: 0.3, mesa: 0.2, lake: 0.3 }, when: 'day', dist: [30, 80] },
  { name: 'amb.dove', rate: 1.5, by: { desert: 0.8, grass: 0.6, town: 1, mesa: 0.5, forest: 0.3 }, when: 'day', dist: [25, 70] },
  { name: 'amb.quail', rate: 1.2, by: { desert: 1, mesa: 0.6, grass: 0.5 }, when: 'day', dist: [20, 60] },
  { name: 'amb.woodpecker', rate: 1.2, by: { forest: 1, lake: 0.2 }, when: 'day', dist: [25, 70] },
  { name: 'amb.hawk', rate: 0.8, by: { desert: 1, mesa: 1.2, grass: 0.5 }, when: 'day', dist: [60, 120], high: true },
  { name: 'amb.raven', rate: 1, by: { desert: 0.8, mesa: 1, forest: 0.4, nest: 0.6 }, when: 'any', dist: [40, 100], high: true },
  { name: 'amb.owl', rate: 1.5, by: { forest: 1, grass: 0.6, desert: 0.4, town: 0.4, mesa: 0.3, lake: 0.4 }, when: 'night', dist: [30, 80] },
  { name: 'amb.coyote', rate: 0.6, by: { desert: 1, mesa: 1, grass: 0.6 }, when: 'night', dist: [80, 130] },
  { name: 'amb.poorwill', rate: 1.5, by: { desert: 1, mesa: 0.8, grass: 0.5 }, when: 'night', dist: [25, 70] },
  { name: 'amb.duck', rate: 2, by: { lake: 1, marsh: 0.8 }, when: 'day', dist: [20, 70], water: true },
  { name: 'amb.loon', rate: 0.6, by: { lake: 1 }, when: 'dusk', dist: [60, 120] },
  { name: 'amb.plop', rate: 2, by: { lake: 1, marsh: 0.6 }, when: 'any', dist: [6, 25], water: true },
  { name: 'amb.frog', rate: 3, by: { marsh: 1, lake: 0.4 }, when: 'any', dist: [8, 40] },
  { name: 'amb.heron', rate: 0.6, by: { marsh: 1, lake: 0.5 }, when: 'day', dist: [40, 90] },
  { name: 'amb.sign', rate: 2.5, by: { town: 1 }, when: 'any', dist: [8, 25], wind: true },
  { name: 'amb.piano', rate: 1.4, by: { town: 1 }, when: 'any', dist: [30, 60] },
  { name: 'amb.clank', rate: 1, by: { town: 0.8, grass: 0.15 }, when: 'any', dist: [30, 80], wind: true },
  { name: 'amb.cluck', rate: 4, by: { nest: 1 }, when: 'day', dist: [8, 35] },
  { name: 'amb.chicks', rate: 2, by: { nest: 1 }, when: 'any', dist: [6, 25] },
  { name: 'amb.gust', rate: 1.5, by: null, when: 'any', dist: [20, 60], wind: true },
  { name: 'amb.pop', rate: 30, by: null, when: 'any', dist: [1.5, 4], fire: true },
];

// Continuous beds: peak gain, biome weights, day / night weights.
const BEDS = {
  insects: { def: INSECTS, gain: 0.14, by: { desert: 0.8, grass: 1, forest: 0.7, marsh: 0.6, lake: 0.5, mesa: 0.7, town: 0.4, nest: 0.5 }, day: 1, night: 0.08 },
  crickets: { def: CRICKETS, gain: 0.13, by: { desert: 0.8, grass: 1, forest: 0.8, marsh: 0.7, lake: 0.7, mesa: 0.6, town: 0.6, nest: 0.5 }, day: 0.04, night: 1 },
  frogs: { def: FROGS, gain: 0.2, by: { marsh: 1, lake: 0.45 }, day: 0.3, night: 1 },
  rustle: { def: RUSTLE, gain: 0.16, by: { grass: 0.8, forest: 1, marsh: 0.6, lake: 0.3, nest: 0.5, town: 0.2 }, day: 1, night: 1, wind: true },
  creek: { def: CREEK, gain: 0.3, water: { lake: 0.35, marsh: 0.5 }, base: 1 },
  lap: { def: LAP, gain: 0.34, water: { lake: 1, marsh: 0.5 }, base: 0.2 },
  fire: { def: FIRE, gain: 0.5, fire: true },
};
const WIND = { desert: 1, mesa: 1.15, grass: 0.8, forest: 0.6, marsh: 0.65, lake: 0.8, town: 0.7, nest: 0.9 };
const OPEN = { desert: 1, mesa: 1, grass: 0.5, lake: 0.4 }; // where the wind whistles

export class Ambience {
  constructor(E) {
    this.E = E;
    this.on = false; // silent until the game first describes the world
    this.p = { biome: 'desert', night: 0, wind: 0.4, water: 0, fire: 0, altitude: 0, indoors: 0 };
    this.s = { night: 0, wind: 0.4, water: 0, fire: 0, altitude: 0, indoors: 0 };
    this.w = Object.fromEntries(BIOMES.map((b) => [b, b === 'desert' ? 1 : 0]));
    this.beds = {};
    this.events = EVENTS.map((e) => ({ ...e, next: -1 }));
    this.gust = { t: 0, g: 1, tau: 1 };
    this.warmedTown = false;
  }

  set(o) {
    if (!o) return;
    if (!this.on) {
      this.on = true;
      // first description: start there rather than crossfading from the default desert
      if (typeof o.biome === 'string') { const b = ALIAS[o.biome] || o.biome; for (const k of BIOMES) this.w[k] = k === b ? 1 : 0; }
      for (const k in this.s) if (o[k] !== undefined) this.s[k] = clamp(fin(o[k], this.s[k]));
    }
    if (typeof o.biome === 'string') { const b = ALIAS[o.biome] || o.biome; this.p.biome = BIOMES.includes(b) ? b : 'desert'; }
    for (const k in this.s) if (o[k] !== undefined) this.p[k] = clamp(fin(o[k], this.p[k]));
  }

  _build() {
    const E = this.E, b = (this.bag = new Bag(E, 'amb-bed')), t = E.now();
    this.out = b.gain(1);
    this.lp = b.filter('lowpass', 22000, 0.5); // indoors: the world through walls
    this.out.connect(this.lp);
    this.lp.connect(E.bus.amb.in);
    this.lp.connect(b.gain(0.12, E.bus.amb.rev));
    // scheduled calls from outside go through the same muffling (reverb send included), and
    // through walls they are quieter as well as duller
    this.evIn = b.gain(1, this.lp);
    this.evRevLP = b.filter('lowpass', 22000, 0.5, E.bus.amb.rev);
    this.evRev = b.gain(1, this.evRevLP);
    E.bus.ambOut = { in: this.evIn, rev: this.evRev, slowmo: true };
    // local sources (the campfire) stay clear indoors or out
    this.near = b.gain(1, E.bus.amb.in);
    this.near.connect(b.gain(0.12, E.bus.amb.rev));
    this.windG = b.gain(0, this.out);
    this.windBP = b.filter('bandpass', 500, 0.6, this.windG);
    b.src(E.noise('pink'), t, t + FAR, this.windBP, 1, true, rand(0, 2.5));
    this.whisG = b.gain(0, this.out);
    this.whisBP = b.filter('bandpass', 1400, 9, this.whisG);
    b.src(E.noise('white'), t, t + FAR, this.whisBP, 1, true, rand(0, 2));
    this.highG = b.gain(0, this.out);
    b.src(E.noise('brown'), t, t + FAR, b.filter('lowpass', 700, 0.6, this.highG), 1, true, rand(0, 2.5));
    b.src(E.noise('pink'), t, t + FAR, b.filter('bandpass', 1500, 0.5, b.gain(0.3, this.highG)), 1, true, rand(0, 2.5));
    this.roomG = b.gain(0, E.bus.amb.in);
    b.src(E.noise('brown'), t, t + FAR, b.filter('lowpass', 180, 0.7, this.roomG), 1, true, rand(0, 2.5));
  }

  weigh(by) {
    if (!by) return 1;
    let s = 0;
    for (const k of BIOMES) if (by[k]) s += by[k] * this.w[k];
    return s;
  }

  update(now, dt) {
    if (!this.on) return;
    if (!this.bag) {
      if (!this.E.noiseReady) return; // the wind beds want their pink / brown noise (a frame or two)
      this._build();
    }
    const p = this.p, s = this.s, kb = smooth(dt, 1.5);
    for (const b of BIOMES) this.w[b] += ((b === p.biome ? 1 : 0) - this.w[b]) * kb;
    for (const k in s) s[k] += (p[k] - s[k]) * smooth(dt, k === 'fire' || k === 'water' ? 0.8 : 1.2);
    const out = 1 - 0.85 * s.indoors, day = 1 - s.night;

    // wind: a band of noise that drifts, gusts and, in open country, whistles
    if (now > this.gust.t) {
      this.gust = { t: now + rand(1, 4), g: rand(0.55, 1.25), tau: rand(0.6, 1.6) };
      this.windBP.frequency.setTargetAtTime(rand(320, 900), now, this.gust.tau);
      this.whisBP.frequency.setTargetAtTime(rand(1100, 1900), now, this.gust.tau * 1.5);
    }
    const wind = (0.05 + 0.32 * s.wind) * this.weigh(WIND) * out * (1 - 0.6 * s.altitude);
    this.windG.gain.setTargetAtTime(wind * this.gust.g, now, this.gust.tau);
    this.whisG.gain.setTargetAtTime(0.9 * wind * this.weigh(OPEN) * clamp(this.gust.g - 0.8) * s.wind, now, 0.8);
    this.highG.gain.setTargetAtTime(0.5 * s.altitude ** 1.3 * (0.6 + 0.4 * s.wind) * out, now, 0.5);
    const muffle = s.indoors > 0.01 ? 600 + 21400 * (1 - s.indoors) ** 3 : 22000;
    this.lp.frequency.setTargetAtTime(muffle, now, 0.3);
    this.evRevLP.frequency.setTargetAtTime(muffle, now, 0.3);
    const wall = 1 - 0.8 * s.indoors; // calls: -14 dB through walls (the beds already scale by `out`)
    if (Math.abs(wall - (this.wall ?? 1)) > 0.001) {
      this.wall = wall;
      this.evIn.gain.setTargetAtTime(wall, now, 0.3);
      this.evRev.gain.setTargetAtTime(wall, now, 0.3);
    }
    this.roomG.gain.setTargetAtTime(0.015 * s.indoors, now, 0.3); // a faint room tone, felt more than heard

    for (const name in BEDS) {
      const B = BEDS[name];
      let lvl;
      if (B.fire) lvl = s.fire * (1 - 0.3 * s.indoors);
      else if (B.water) lvl = s.water * (this.weigh(B.water) + B.base * (1 - this.weigh({ lake: 1, marsh: 1 }))) * out;
      else lvl = this.weigh(B.by) * (B.day * day + B.night * s.night) * (B.wind ? 0.3 + 0.9 * s.wind : 1) * out;
      this._bed(name, B, lvl * B.gain * (1 - 0.8 * s.altitude), now);
    }

    if (!this.warmedTown && this.w.town > 0.01) {
      this.warmedTown = true;
      for (const m of TOWN_PIANO) this.E.assets.prewarm(PIANO, m);
    }
    for (const ev of this.events) {
      let r = (ev.rate / 60) * this.weigh(ev.by) * out;
      if (ev.when === 'day') r *= day;
      else if (ev.when === 'night') r *= s.night;
      else if (ev.when === 'dusk') r *= Math.min(1, 0.3 * s.night + 4 * s.night * day);
      if (ev.wind) r *= 0.3 + s.wind;
      if (ev.water) r *= s.water;
      if (ev.fire) r = (ev.rate / 60) * s.fire;
      if (ev.name !== 'amb.pop') r *= 1 - 0.7 * s.altitude;
      if (r < 0.0005) { ev.next = -1; continue; }
      if (ev.next < 0 || ev.next - now > 3 / r) ev.next = now + expo(r);
      if (now >= ev.next) {
        this._spawn(ev);
        ev.next = now + Math.max(ev.fire ? 0.15 : 2.5, expo(r));
      }
    }
  }

  _bed(name, B, lvl, now) {
    let S = this.beds[name];
    if (lvl > 0.002) {
      if (!S) {
        S = this.beds[name] = { pending: true, lvl: 0, quiet: 0 };
        this.E.assets.want(B.def, undefined, (buf) => {
          if (this.beds[name] !== S) return;
          const b = new Bag(this.E, 'amb-bed'), t = this.E.now();
          S.bag = b;
          S.g = b.gain(0, B.fire ? this.near : this.out);
          b.src(buf, t, t + FAR, S.g, 1, true, rand(0, buf.duration));
          S.pending = false;
        });
      }
      S.quiet = 0;
    } else if (S && !S.pending) {
      if (!S.quiet) S.quiet = now;
      if (now - S.quiet > 6) { // long silent: release its nodes
        S.g.gain.setTargetAtTime(0, now, 0.2);
        S.bag.stop(now + 1.5);
        delete this.beds[name];
        return;
      }
    }
    if (S && !S.pending && Math.abs(lvl - S.lvl) > 0.001) { S.lvl = lvl; S.g.gain.setTargetAtTime(lvl, now, 1); }
  }

  _spawn(ev) {
    const L = this.E.listener, a = Math.random() * Math.PI * 2, d = rand(ev.dist[0], ev.dist[1]);
    this.E.spawn(ev.name, AMB[ev.name], {
      x: L.x + Math.sin(a) * d,
      y: L.y + (ev.high ? rand(25, 60) : rand(-1, 4)),
      z: L.z + Math.cos(a) * d,
      gain: rand(0.7, 1),
    });
  }

  get info() { return { on: this.on, biome: this.p.biome, beds: Object.keys(this.beds) }; }
}
