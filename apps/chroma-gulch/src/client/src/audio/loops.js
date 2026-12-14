// Persistent voices: engines, tyres, held interactions. engine.loop(id, name, params) makes one
// of these per id and passes every later call to set(params); tick(now, dt) runs each frame;
// stop(fade) ends it. Continuous layers are built once and steered through smoothed AudioParams;
// discrete layers (hooves, clinks, bell strikes) are scheduled a little ahead as tiny bags that
// free themselves, so a long-running loop never accumulates nodes.
import { Bag, REF, CULL } from './engine.js';
import { sample, noise, tone } from './synth.js';
import { PUTTER, RADIAL, GRAVEL, CLINK, CREAK, KNOCK, TICK, HOOF, STROKE, BELL, TAMB, POP } from './renders.js';
import { clamp, fin, rand, smooth, mtof } from './util.js';

const FAR = 1e5; // "until stopped"
const LOOK = 0.12; // event lookahead, seconds
const expo = (rate) => -Math.log(1 - Math.random()) / rate;

/** Poisson event clock: run() calls fn(t) for every event due before now + LOOK. */
class Clock {
  constructor() { this.next = -1; }
  run(now, rate, fn) {
    if (!(rate > 0.01)) { this.next = -1; return; }
    if (this.next < 0 || this.next < now - 0.25 || this.next - now > 3 / rate) this.next = now + expo(rate) * 0.5;
    for (let guard = 0; this.next < now + LOOK && guard < 32; guard++) {
      fn(Math.max(this.next, now + 0.01));
      this.next += expo(rate);
    }
  }
}

class Loop {
  static ref = REF;
  static rev = 0.1;
  static level = 1;
  static cull = CULL;

  constructor(E, name, p = {}) {
    const C = this.constructor, b = new Bag(E, 'loop'), bus = E.bus.sfx;
    this.E = E;
    this.name = name;
    this.bag = b;
    this.alive = true;
    this.t0 = b.t = E.now();
    this.q = {};
    this.gainT = 1;
    this.pitchT = 1;
    this.pitch = 1;
    this.pr = E.sfxPitch;
    this.level = 0;
    this.revLvl = -1;
    this.revMul = 1;
    this.muted = false;
    this.out = b.gain(0); // master fader: fade-in, gain, distance cull
    this.in = b.gain(C.level, this.out);
    // a silent source that lives until stop(), so the bag frees itself even for loops whose
    // sound is all short events
    const keep = b.add(E.ctx.createConstantSource());
    keep.offset.value = 0;
    keep.connect(this.in);
    b.run(keep, this.t0, this.t0 + FAR);
    this.revG = b.gain(C.rev, bus.rev);
    this.out.connect(this.revG);
    this.spatial = p.x != null || p.y != null || p.z != null;
    if (this.spatial) {
      this.pos = { x: fin(p.x, 0), y: fin(p.y, 0), z: fin(p.z, 0) };
      this.pan = E.panner(b, this.pos.x, this.pos.y, this.pos.z, C.ref);
      this.out.connect(this.pan).connect(bus.in);
    } else this.out.connect(bus.in);
    this.build(p);
  }

  build() {}
  update() {}
  end() {}

  set(p) {
    if (!p || !this.alive) return;
    if (p.gain !== undefined) this.gainT = clamp(fin(p.gain, 1), 0, 4);
    if (p.pitch !== undefined) this.pitchT = clamp(fin(p.pitch, 1), 0.25, 4);
    if (this.spatial && (p.x != null || p.y != null || p.z != null)) {
      const P = this.pos, nx = fin(p.x, P.x), ny = fin(p.y, P.y), nz = fin(p.z, P.z), n = this.pan, now = this.E.now();
      const jump = Math.hypot(nx - P.x, ny - P.y, nz - P.z) > 12;
      P.x = nx; P.y = ny; P.z = nz;
      if (n.positionX) {
        for (const [prm, val] of [[n.positionX, nx], [n.positionY, ny], [n.positionZ, nz]]) {
          if (jump) prm.setValueAtTime(val, now); else prm.setTargetAtTime(val, now, 0.03);
        }
      } else n.setPosition(nx, ny, nz);
    }
    for (const k in p) if (k !== 'x' && k !== 'y' && k !== 'z' && k !== 'gain' && k !== 'pitch') this.q[k] = p[k];
  }

  tick(now, dt) {
    if (!this.alive) return;
    const C = this.constructor;
    let target = this.gainT, dist = 0;
    if (this.spatial) {
      dist = this.E.distTo(this.pos.x, this.pos.y, this.pos.z);
      if (dist > C.cull) target = 0; // out of earshot: silent, and no events scheduled
    }
    // like one-shots: the reverb share grows with distance while the whole fades with it
    const rv = C.rev * this.revMul * (this.spatial ? (0.6 + 0.6 * clamp(dist / 40)) * Math.sqrt(C.ref / Math.max(dist, C.ref)) : 1);
    if (Math.abs(rv - this.revLvl) > 0.005) { this.revLvl = rv; this.revG.gain.setTargetAtTime(rv, now, 0.1); }
    this.pitch += (this.pitchT - this.pitch) * smooth(dt, 0.1);
    this.pr = this.pitch * this.E.sfxPitch;
    if (Math.abs(target - this.level) > 0.002) { this.level = target; this.out.gain.setTargetAtTime(target, now, 0.06); }
    this.muted = target < 0.002;
    this.update(now, dt);
  }

  /**
   * Calls fn(buffer, now) once def's buffer exists: at once if cached, else when the background
   * render lands a frame or two later (urgent), so starting a loop never renders on the spot.
   */
  withBuffer(def, fn) {
    this.E.assets.want(def, undefined, (buf) => { if (this.alive) fn(buf, this.E.now()); }, true);
  }

  /** A short event (t absolute) built by fn(bag) into the loop's input; frees itself. */
  fx(t, fn, to = this.in) {
    const b = new Bag(this.E, 'loopfx');
    b.t = t;
    b.pr = this.pr;
    b.ts = 1 / this.pr;
    b.out = to;
    fn(b);
    if (b.live === 0) b.free();
  }

  stop(fade = 0.25) {
    if (!this.alive) return;
    this.alive = false;
    const now = this.E.now(), g = this.out.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0, now + fade);
    this.bag.stop(now + fade + 0.05);
    this.end(now + fade + 0.05);
  }
}

// ------------------------------------------------------------------------- buggy engine
/** A small two-stroke putter: firing pulses through an exhaust body, a pulsed rasp under load. */
class BuggyEngine extends Loop {
  static ref = 9;
  static rev = 0.08;
  static level = 0.42;
  build() {
    const b = this.bag, E = this.E, t = this.t0;
    this.q = { rpm: 0.2, load: 0, speed: 0 };
    this.s = { rpm: 0.2, load: 0, speed: 0 };
    this.fire = 20;
    this.wander = 1;
    this.wanderT = 1;
    this.nextWander = 0;
    this.bfAt = 0;
    this.lp = b.filter('lowpass', 1500, 0.8, this.in);
    const body = b.filter('peaking', 160, 1.2, this.lp, 4);
    const putIn = b.gain(0.9, body);
    this.put = null;
    this.withBuffer(PUTTER, (buf, now) => { this.put = b.src(buf, now, now + FAR, putIn, this.fire / 20, true, rand(0, 2)); });
    // exhaust rasp: hiss pulsed at the firing rate (0.5 +- 0.5 square AM)
    this.rasp = b.gain(0, this.in);
    const pulse = b.gain(0.5, this.rasp);
    this.am = b.osc('square', 12, t, t + FAR, null);
    this.am.connect(b.gain(0.5, pulse.gain));
    b.src(E.noise('white'), t, t + FAR, b.filter('bandpass', 1800, 0.8, pulse), 1, true, rand(0, 2));
    // a faint gearbox whine that follows road speed
    this.whine = b.gain(0, this.in);
    this.wosc = b.osc('triangle', 220, t, t + FAR, b.filter('bandpass', 600, 2, this.whine));
  }
  update(now, dt) {
    const q = this.q, s = this.s;
    const loadT = clamp(fin(q.load, 0)), lastLoad = s.load;
    s.rpm += (clamp(fin(q.rpm, 0.2)) - s.rpm) * smooth(dt, 0.12);
    s.load += (loadT - s.load) * smooth(dt, 0.08);
    s.speed += (Math.max(0, fin(q.speed, 0)) - s.speed) * smooth(dt, 0.3);
    if (now > this.nextWander) { this.wanderT = rand(0.985, 1.015); this.nextWander = now + rand(0.25, 0.6); }
    this.wander += (this.wanderT - this.wander) * smooth(dt, 0.2);
    const fire = (this.fire = (11 + 51 * s.rpm ** 0.9) * this.wander * this.pr); // firing rate, Hz
    if (this.put) this.put.playbackRate.setTargetAtTime(fire / 20, now, 0.05);
    this.am.frequency.setTargetAtTime(fire, now, 0.05);
    this.lp.frequency.setTargetAtTime(900 + 2400 * s.load + 1600 * s.rpm, now, 0.08);
    this.rasp.gain.setTargetAtTime(0.05 + 0.16 * s.load * (0.4 + 0.6 * s.rpm), now, 0.08);
    this.wosc.frequency.setTargetAtTime((180 + 26 * s.speed) * this.pr, now, 0.1);
    this.whine.gain.setTargetAtTime(0.03 * clamp(s.speed / 15), now, 0.2);
    // a backfire or two when the throttle snaps shut at revs
    if (lastLoad - loadT > 0.45 && s.rpm > 0.4 && !this.muted && now > this.bfAt) {
      this.bfAt = now + 1.5;
      if (Math.random() < 0.6) {
        for (let i = 0, n = 1 + ((Math.random() * 2) | 0); i < n; i++) {
          this.fx(now + 0.05 + i * rand(0.07, 0.12), (b) => {
            sample(b, POP, { lazy: true, g: 0.5, rate: rand(0.35, 0.5) });
            noise(b, { d: 0.12, g: 0.25, type: 'lowpass', f: 700, color: 'pink' });
          });
        }
      }
    }
  }
}

// --------------------------------------------------------------------------- buggy roll
// Per surface: grav [gain, band Hz, Q] (gravel crackle), wash [noise, filter, Hz, Q, gain],
// plus a discrete detail layer.
const SURF = {
  sand: { grav: [0.35, 1600, 0.7], wash: ['pink', 'bandpass', 700, 0.6, 0.5] },
  grass: { grav: [0.12, 3000, 0.8], wash: ['pink', 'highpass', 1800, 0.7, 0.4] },
  rock: { grav: [0.75, 2600, 0.9], wash: ['brown', 'lowpass', 500, 0.7, 0.45] },
  road: { grav: [0.2, 2000, 0.7], wash: ['brown', 'lowpass', 380, 0.7, 0.7] },
  mud: { grav: [0, 1000, 0.7], wash: ['brown', 'lowpass', 300, 1.2, 0.7], detail: 'squelch' },
  salt: { grav: [0.6, 4200, 0.8], wash: ['pink', 'highpass', 2500, 0.7, 0.25] },
  forest: { grav: [0.3, 2400, 0.8], wash: ['pink', 'bandpass', 1500, 0.6, 0.35], detail: 'twig' },
  plank: { grav: [0.08, 2000, 0.7], wash: ['brown', 'lowpass', 260, 0.9, 0.55], detail: 'seam' },
  water: { grav: [0, 1000, 0.7], wash: ['pink', 'bandpass', 1100, 0.7, 0.75], detail: 'spray' },
};

/**
 * Tyres on the surface plus the egg crate in the back. `rattle` is a warning players read:
 * a few clinks, then constant clinking with creaks, then the box knocking, then shell-stress
 * crackles just before eggs start cracking.
 */
class BuggyRoll extends Loop {
  static ref = 8;
  static rev = 0.06;
  static level = 0.7;
  build() {
    this.q = { speed: 0, surface: 'sand', rattle: 0 };
    this.s = { speed: 0, rattle: 0 };
    this.strips = [];
    this.cur = null;
    this.clk = { detail: new Clock(), clink: new Clock(), creak: new Clock(), knock: new Clock(), stress: new Clock() };
  }
  strip(surf, now) {
    const E = this.E, cfg = SURF[surf], b = new Bag(E, 'loop'), S = { surf, cfg, bag: b };
    S.g = b.gain(0, this.in);
    if (cfg.grav[0] > 0) {
      S.gBP = b.filter('bandpass', cfg.grav[1], cfg.grav[2], b.gain(cfg.grav[0], S.g));
      this.withBuffer(GRAVEL, (buf, t) => {
        if (this.strips.includes(S)) S.gSrc = b.src(buf, t, t + FAR, S.gBP, (0.55 + 0.9 * clamp(this.s.speed / 18)) * this.pr, true, rand(0, 2));
      });
    }
    const [color, type, f, q, lvl] = cfg.wash;
    S.wF = b.filter(type, f, q, b.gain(lvl, S.g));
    b.src(E.noise(color), now, now + FAR, S.wF, 1, true, rand(0, 2.5));
    this.strips.push(S);
    return S;
  }
  update(now, dt) {
    const q = this.q, s = this.s, surf = SURF[q.surface] ? q.surface : 'sand';
    s.speed += (Math.max(0, fin(q.speed, 0)) - s.speed) * smooth(dt, 0.12);
    s.rattle += (clamp(fin(q.rattle, 0)) - s.rattle) * smooth(dt, 0.08);
    if (!this.cur || this.cur.surf !== surf) {
      const old = this.cur;
      if (old) {
        old.g.gain.setTargetAtTime(0, now, 0.12);
        old.bag.stop(now + 0.9);
        this.strips = this.strips.filter((x) => x !== old);
      }
      this.cur = this.strip(surf, now);
    }
    const S = this.cur, sp = s.speed, v = clamp(sp / 12);
    S.g.gain.setTargetAtTime(v ** 0.7, now, 0.1);
    if (S.gSrc) S.gSrc.playbackRate.setTargetAtTime((0.55 + 0.9 * clamp(sp / 18)) * this.pr, now, 0.1);
    S.wF.frequency.setTargetAtTime(S.cfg.wash[2] * (0.7 + 0.6 * v) * this.pr, now, 0.1);
    if (this.muted) return;
    const fx = (fn) => (t) => this.fx(t, fn), d = S.cfg.detail;
    const detail = {
      seam: [Math.min(16, sp / 0.5), (b) => sample(b, KNOCK, { lazy: true, g: rand(0.15, 0.35) * v, rate: rand(0.7, 0.95) })],
      squelch: [sp / 1.5, (b) => { tone(b, { f: rand(250, 400), f1: rand(600, 900), gd: 0.04, d: 0.06, g: 0.12 * v }); noise(b, { d: 0.1, g: 0.08 * v, color: 'brown', type: 'lowpass', f: 500 }); }],
      twig: [sp / 3, (b) => sample(b, TICK, { lazy: true, g: rand(0.1, 0.25) * v, rate: rand(0.5, 0.9) })],
      spray: [sp / 1.2, (b) => noise(b, { d: rand(0.08, 0.2), g: rand(0.06, 0.14) * v, type: 'bandpass', f: rand(1500, 3500), q: 1, shape: 'swell' })],
    }[d];
    this.clk.detail.run(now, detail ? detail[0] : 0, detail ? fx(detail[1]) : null);
    const r = s.rattle;
    this.clk.clink.run(now, r > 0.03 ? 1.5 + 16 * r * r : 0, fx((b) => sample(b, CLINK, { lazy: true, g: (0.08 + 0.32 * r) * rand(0.6, 1), rate: rand(0.85, 1.3) })));
    this.clk.creak.run(now, r > 0.1 ? 0.4 + 2.4 * r : 0, fx((b) => sample(b, CREAK, { lazy: true, g: (0.06 + 0.22 * r) * rand(0.7, 1), rate: rand(0.8, 1.25) })));
    this.clk.knock.run(now, r > 0.25 ? 1 + 5 * r : 0, fx((b) => sample(b, KNOCK, { lazy: true, g: (0.1 + 0.25 * r) * rand(0.7, 1), rate: rand(1.15, 1.6) })));
    this.clk.stress.run(now, r > 0.65 ? 3 + (10 * (r - 0.65)) / 0.35 : 0, fx((b) => sample(b, TICK, { lazy: true, g: (r - 0.6) * 0.7 * rand(0.6, 1), rate: rand(1.6, 2.3) })));
  }
  end(t) { for (const S of this.strips) S.bag.stop(t); }
}

// --------------------------------------------------------------------------- buggy skid
class BuggySkid extends Loop {
  static ref = 8;
  static rev = 0.06;
  static level = 0.8;
  build() {
    const b = this.bag, E = this.E, t = this.t0;
    this.q = { amount: 0 };
    this.a = 0;
    this.g = b.gain(0, this.in);
    const scrape = b.gain(0.75, this.g); // scrape bursts: slow irregular AM
    this.lfo = b.osc('sine', 7, t, t + FAR, null);
    this.lfo.connect(b.gain(0.25, scrape.gain));
    this.gBP = b.filter('bandpass', 2200, 0.7, b.gain(0.8, scrape));
    this.gSrc = null;
    this.withBuffer(GRAVEL, (buf, now) => { this.gSrc = b.src(buf, now, now + FAR, this.gBP, (1 + 0.6 * this.a) * this.pr, true, rand(0, 2)); });
    this.nBP = b.filter('bandpass', 900, 0.9, b.gain(0.5, scrape));
    b.src(E.noise('pink'), t, t + FAR, this.nBP, 1, true, rand(0, 2.5));
  }
  update(now, dt) {
    this.a += (clamp(fin(this.q.amount, 0)) - this.a) * smooth(dt, 0.05);
    const a = this.a;
    this.g.gain.setTargetAtTime(a ** 0.8, now, 0.04);
    if (this.gSrc) this.gSrc.playbackRate.setTargetAtTime((1 + 0.6 * a) * this.pr, now, 0.05);
    this.nBP.frequency.setTargetAtTime((700 + 900 * a) * this.pr, now, 0.05);
    this.lfo.frequency.setTargetAtTime(rand(5, 14), now, 0.3);
  }
}

// -------------------------------------------------------------------------- horse gallop
// Gaits by speed (m/s): beat phases within a stride [phase, accent] and the stride period.
const GAITS = [
  { min: 0.3, lvl: 0.45, beats: [[0, 1], [0.25, 0.75], [0.5, 0.95], [0.75, 0.75]], period: (s) => clamp(1.3 - 0.18 * s, 0.9, 1.3) }, // walk
  { min: 2.4, lvl: 0.6, beats: [[0, 1], [0.025, 0.6], [0.5, 0.95], [0.525, 0.6]], period: (s) => clamp(0.85 - 0.04 * s, 0.6, 0.8) }, // trot
  { min: 5, lvl: 0.75, beats: [[0, 0.8], [0.24, 1], [0.27, 0.7], [0.5, 0.95]], period: (s) => clamp(0.75 - 0.02 * s, 0.55, 0.7) }, // canter
  { min: 8, lvl: 0.9, beats: [[0, 0.75], [0.11, 0.85], [0.23, 0.9], [0.35, 1]], period: (s) => clamp(0.62 - 0.012 * s, 0.38, 0.52) }, // gallop
];
const HOOF_KIND = { rock: 'hard', road: 'hard', salt: 'hard', plank: 'wood', water: 'water' };

class HorseGallop extends Loop {
  static ref = 9;
  static rev = 0.1;
  static level = 0.85;
  build() { this.q = { speed: 0, surface: 'sand' }; this.next = -1; }
  update(now) {
    const sp = Math.max(0, fin(this.q.speed, 0));
    if (sp < 0.3 || this.muted) { this.next = -1; return; }
    let G = GAITS[0];
    for (const g of GAITS) if (sp >= g.min) G = g;
    const kind = HOOF_KIND[this.q.surface] || 'soft', per = G.period(sp) / this.E.sfxPitch;
    if (this.next < 0 || this.next < now - 0.3) this.next = now + 0.02;
    while (this.next < now + LOOK) {
      const t0 = this.next, P = per * rand(0.97, 1.03);
      for (const [ph, acc] of G.beats) this.fx(t0 + ph * P + rand(-0.006, 0.006), (b) => sample(b, HOOF, { lazy: true, arg: kind, g: G.lvl * acc * rand(0.85, 1.05), rate: rand(0.94, 1.06) }));
      if (G.min >= 2.4 && Math.random() < 0.5) this.fx(t0, (b) => sample(b, TAMB, { lazy: true, g: 0.05 + 0.04 * G.lvl, rate: rand(1.6, 2) })); // tack jingle
      if (G.min >= 8 && Math.random() < 0.6) this.fx(t0 + 0.05, (b) => noise(b, { d: 0.18, g: 0.07, color: 'pink', type: 'bandpass', f: 600, q: 1, shape: 'swell' })); // breath
      this.next += P;
    }
  }
}

// -------------------------------------------------------------------------- plane engine
/** Seven-cylinder radial: smooth firing pulses, the prop's blade-pass beat on a band of air. */
class PlaneEngine extends Loop {
  static ref = 14;
  static rev = 0.1;
  static level = 0.6;
  build() {
    const b = this.bag, E = this.E, t = this.t0;
    this.q = { throttle: 0.3, speed: 0, altitude: 0 };
    this.s = { throttle: 0.3, altitude: 0 };
    this.lp = b.filter('lowpass', 2000, 0.7, this.in);
    const engIn = b.gain(0.9, this.lp);
    this.eng = null;
    this.fire = 30;
    this.withBuffer(RADIAL, (buf, now) => { this.eng = b.src(buf, now, now + FAR, engIn, this.fire / 60, true, rand(0, 1)); });
    this.prop = b.gain(0.4, this.in);
    const mod = b.gain(0.5, this.prop);
    this.blade = b.osc('sine', 20, t, t + FAR, null);
    this.blade.connect(b.gain(0.5, mod.gain));
    this.pBP = b.filter('bandpass', 450, 1.2, mod);
    b.src(E.noise('pink'), t, t + FAR, this.pBP, 1, true, rand(0, 2.5));
    this.thrum = b.osc('sine', 20, t, t + FAR, b.gain(0.12, this.in));
  }
  update(now, dt) {
    const q = this.q, s = this.s;
    s.throttle += (clamp(fin(q.throttle, 0.3)) - s.throttle) * smooth(dt, 0.25);
    s.altitude += (Math.max(0, fin(q.altitude, 0)) - s.altitude) * smooth(dt, 1);
    const fire = (this.fire = (30 + 65 * s.throttle ** 0.8) * this.pr), blade = fire / 1.75; // 3.5 firings per rev, 2 blades
    if (this.eng) this.eng.playbackRate.setTargetAtTime(fire / 60, now, 0.08);
    this.blade.frequency.setTargetAtTime(blade, now, 0.08);
    this.thrum.frequency.setTargetAtTime(blade, now, 0.08);
    this.pBP.frequency.setTargetAtTime((350 + 300 * s.throttle) * this.pr, now, 0.1);
    this.lp.frequency.setTargetAtTime(1200 + 2800 * s.throttle, now, 0.1);
    this.prop.gain.setTargetAtTime(0.25 + 0.35 * s.throttle, now, 0.1);
    this.revMul = 1 - 0.8 * clamp(s.altitude / 150); // high in open sky: no ground to reflect off
  }
}

class PlaneWind extends Loop {
  static ref = 10;
  static rev = 0.05;
  static level = 0.7;
  build() {
    const b = this.bag, E = this.E, t = this.t0;
    this.q = { speed: 0 };
    this.sp = 0;
    this.gust = 1;
    this.gustT = 1;
    this.nextGust = 0;
    this.g = b.gain(0, this.in);
    this.bp = b.filter('bandpass', 600, 0.7, this.g);
    b.src(E.noise('pink'), t, t + FAR, this.bp, 1, true, rand(0, 2.5));
    // bracing wires singing in the airflow
    this.wg = b.gain(0, this.in);
    this.w1 = b.filter('bandpass', 900, 25, this.wg);
    this.w2 = b.filter('bandpass', 1300, 25, b.gain(0.5, this.wg));
    b.src(E.noise('white'), t, t + FAR, this.w1, 1, true, rand(0, 2)).connect(this.w2);
  }
  update(now, dt) {
    this.sp += (Math.max(0, fin(this.q.speed, 0)) - this.sp) * smooth(dt, 0.3);
    if (now > this.nextGust) { this.gustT = rand(0.7, 1.25); this.nextGust = now + rand(0.4, 1.4); }
    this.gust += (this.gustT - this.gust) * smooth(dt, 0.35);
    const v = clamp(this.sp / 70), f = (500 + this.sp * 14) * this.pr * (0.97 + 0.06 * this.gust);
    this.g.gain.setTargetAtTime(0.65 * v ** 1.5 * this.gust, now, 0.1);
    this.bp.frequency.setTargetAtTime((300 + 3200 * v) * this.pr, now, 0.1);
    this.w1.frequency.setTargetAtTime(f, now, 0.15);
    this.w2.frequency.setTargetAtTime(f * 1.47, now, 0.15);
    this.wg.gain.setTargetAtTime(0.8 * clamp((this.sp - 15) / 50) * this.gust, now, 0.15);
  }
}

// --------------------------------------------------------------------------- paint brush
/**
 * Wet brush strokes left and right over a gloopy bed, with a soft glassy note that glides up
 * an octave as the coat completes. Without progress updates it rises on its own over ~3.5 s.
 */
class PaintBrush extends Loop {
  static ref = 5;
  static rev = 0.08;
  static level = 0.9;
  build() {
    const b = this.bag, E = this.E, t = this.t0;
    this.q = { progress: 0 };
    this.p = 0;
    this.got = false;
    this.next = -1;
    this.side = 1;
    const gl = b.gain(0.7, b.gain(0.14, this.in));
    b.osc('sine', 3.1, t, t + FAR, null).connect(b.gain(0.3, gl.gain));
    this.glBP = b.filter('bandpass', 500, 4, gl);
    b.src(E.noise('pink'), t, t + FAR, this.glBP, 1, true, rand(0, 2.5));
    this.fill = b.gain(0, this.in);
    this.f1 = b.osc('sine', mtof(62), t, t + FAR, this.fill);
    this.f2 = b.osc('sine', mtof(74), t, t + FAR, b.gain(0.25, this.fill));
    const vib = b.osc('sine', 5, t, t + FAR, null);
    vib.connect(b.gain(10, this.f1.detune));
    vib.connect(b.gain(10, this.f2.detune));
    this.spark = b.gain(0, this.in);
    b.src(E.noise('white'), t, t + FAR, b.filter('highpass', 8000, 0.7, this.spark), 1, true, rand(0, 2));
  }
  set(p) {
    super.set(p);
    if (p && fin(p.progress, 0) > 0) this.got = true;
  }
  update(now, dt) {
    const target = this.got ? clamp(fin(this.q.progress, 0)) : Math.min(0.9, (now - this.t0) / 3.5);
    this.p += (target - this.p) * smooth(dt, 0.15);
    const p = this.p;
    this.glBP.frequency.setTargetAtTime(rand(420, 620) * (1 + 0.7 * p) * this.pr, now, 0.12);
    this.f1.frequency.setTargetAtTime(mtof(62 + 12 * p) * this.pr, now, 0.08);
    this.f2.frequency.setTargetAtTime(mtof(74 + 12 * p) * this.pr, now, 0.08);
    this.fill.gain.setTargetAtTime(0.02 + 0.035 * p, now, 0.1);
    this.spark.gain.setTargetAtTime(p > 0.8 ? (p - 0.8) * 0.15 : 0, now, 0.1);
    if (this.muted) { this.next = -1; return; }
    if (this.next < 0) this.next = now + 0.02;
    while (this.next < now + LOOK) {
      const t = this.next, side = (this.side = -this.side);
      this.fx(t, (b) => sample(b, STROKE, { lazy: true, g: 0.32 * rand(0.8, 1), rate: (0.9 + 0.3 * p) * rand(0.95, 1.05), to: b.pan(side * rand(0.15, 0.35), this.in) }));
      this.next += rand(0.28, 0.4) * (1 - 0.25 * p);
    }
  }
}

// ------------------------------------------------------------------------- hold channel
/** A soft ratchet that quickens and rises while the player holds an interaction. */
class HoldChannel extends Loop {
  static ref = 5;
  static rev = 0.05;
  static level = 0.8;
  build() {
    const b = this.bag, t = this.t0;
    this.q = { progress: 0 };
    this.p = 0;
    this.next = -1;
    this.bed = b.gain(0, this.in);
    this.osc = b.osc('triangle', mtof(57), t, t + FAR, b.filter('lowpass', 1800, 0.7, this.bed));
  }
  update(now, dt) {
    this.p += (clamp(fin(this.q.progress, 0)) - this.p) * smooth(dt, 0.08);
    const p = this.p;
    this.osc.frequency.setTargetAtTime(mtof(57 + 17 * p) * this.pr, now, 0.06);
    this.bed.gain.setTargetAtTime(0.025 + 0.025 * p, now, 0.08);
    if (this.muted) { this.next = -1; return; }
    if (this.next < 0) this.next = now + 0.01;
    while (this.next < now + LOOK) {
      this.fx(this.next, (b) => sample(b, TICK, { lazy: true, g: 0.2 + 0.1 * p, rate: (0.8 + 0.6 * p) * rand(0.97, 1.03) }));
      this.next += 1 / (7 + 9 * p);
    }
  }
}

// ------------------------------------------------------------------------ showdown hold
const HOLD_CHORDS = { posse: [50, 57, 62, 66], bird: [50, 51, 57, 63] };

/** Tremolo strings that tighten, brighten and climb while a side holds ten eggs; a clock ticks. */
class ShowdownHold extends Loop {
  static rev = 0.25;
  static level = 0.8;
  build() {
    this.q = { side: 'posse', progress: 0 };
    this.p = 0;
    this.next = -1;
    this.side = null;
    this.C = null;
    this.old = [];
  }
  chord(side, now) {
    const E = this.E, b = new Bag(E, 'loop'), t = now, C = { side, bag: b };
    C.g = b.gain(0, this.in);
    C.g.gain.setTargetAtTime(1, t, 0.25);
    C.padG = b.gain(0.06, C.g);
    const trem = b.gain(0.7, C.padG);
    C.lfo = b.osc('sine', 4, t, t + FAR, null);
    C.depth = b.gain(0.15, trem.gain);
    C.lfo.connect(C.depth);
    C.lp = b.filter('lowpass', 600, 0.9, trem);
    for (const m of HOLD_CHORDS[side]) for (const dc of [-6, 7]) b.osc('sawtooth', mtof(m) * this.pr, t, t + FAR, C.lp).detune.value = dc;
    C.rise = b.gain(0, C.g);
    C.base = side === 'bird' ? 63 : 62;
    C.ro = b.osc(E.wave('whistle'), mtof(C.base), t, t + FAR, C.rise);
    return C;
  }
  update(now, dt) {
    const side = this.q.side === 'bird' ? 'bird' : 'posse';
    if (side !== this.side) {
      if (this.C) { this.C.g.gain.setTargetAtTime(0, now, 0.15); this.C.bag.stop(now + 1); }
      this.C = this.chord(side, now);
      this.side = side;
    }
    this.p += (clamp(fin(this.q.progress, 0)) - this.p) * smooth(dt, 0.2);
    const p = this.p, C = this.C;
    C.lfo.frequency.setTargetAtTime(3 + 11 * p, now, 0.2);
    C.depth.gain.setTargetAtTime(0.15 + 0.35 * p, now, 0.2);
    C.lp.frequency.setTargetAtTime(500 + 3500 * p, now, 0.2);
    C.padG.gain.setTargetAtTime(0.05 + 0.08 * p, now, 0.2);
    C.ro.frequency.setTargetAtTime(mtof(C.base + 12 * p) * this.pr, now, 0.15);
    C.rise.gain.setTargetAtTime(0.02 + 0.05 * p, now, 0.2);
    if (this.muted) { this.next = -1; return; }
    if (this.next < 0) this.next = now + 0.02;
    while (this.next < now + LOOK) {
      this.fx(this.next, (b) => sample(b, TICK, { lazy: true, g: 0.18 + 0.12 * p, rate: side === 'bird' ? 0.7 : 0.9 }));
      this.next += 1 / (1.5 + 4.5 * p);
    }
  }
  end(t) { if (this.C) this.C.bag.stop(t); }
}

// ---------------------------------------------------------------------------- alarm bell
/** The nest's hand bell, rung back and forth, with the ringer pausing for breath now and then. */
class AlarmBell extends Loop {
  static ref = 14;
  static rev = 0.2;
  static level = 0.8;
  build() { this.next = -1; this.k = 0; }
  update(now) {
    if (this.muted) { this.next = -1; return; }
    if (this.next < 0) this.next = now + 0.02;
    while (this.next < now + LOOK) {
      const strong = this.k++ % 2 === 0;
      this.fx(this.next, (b) => sample(b, BELL, { lazy: true, g: (strong ? 0.5 : 0.36) * rand(0.9, 1.05), rate: rand(0.985, 1.015), d: 1.2 }));
      this.next += (strong ? 0.17 : 0.2) * rand(0.95, 1.05);
      if (this.k % 24 === 0) this.next += rand(0.25, 0.5);
    }
  }
}

export const LOOPS = {
  'buggy.engine': BuggyEngine,
  'buggy.roll': BuggyRoll,
  'buggy.skid': BuggySkid,
  'horse.gallop': HorseGallop,
  'plane.engine': PlaneEngine,
  'plane.wind': PlaneWind,
  'paint.brush': PaintBrush,
  'hold.channel': HoldChannel,
  'showdown.hold': ShowdownHold,
  'alarm.bell': AlarmBell,
};
export const LOOP_NAMES = Object.keys(LOOPS);
