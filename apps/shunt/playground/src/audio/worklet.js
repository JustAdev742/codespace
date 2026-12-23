// Sound synthesis for one car, running on the audio thread. No samples: the engine is a
// train of exhaust pulses sent down two delay lines (the exhaust pipe and the muffler),
// tires are noise and a stick-slip oscillator, impacts are struck resonators.
const PI2 = 2 * Math.PI;

class Resonator {                       // two-pole band-pass
  constructor() { this.y1 = this.y2 = 0; this.a1 = this.a2 = this.g = 0; }
  set(f, q) { const w = (PI2 * Math.min(f, sampleRate * 0.45)) / sampleRate, r = Math.exp(-w / (2 * q)); this.a1 = 2 * r * Math.cos(w); this.a2 = -r * r; this.g = (1 - r * r) * Math.sin(w); return this; }
  run(x) { const y = this.g * x + this.a1 * this.y1 + this.a2 * this.y2; this.y2 = this.y1; return (this.y1 = y); }
}
class Pipe {                            // closed-open tube: the reflection comes back inverted and duller
  constructor(n) { this.buf = new Float32Array(4096); this.i = 0; this.n = n; this.lp = 0; }
  run(x, feedback, damp) { const b = this.buf, d = this.n, j = (this.i - Math.floor(d) + 8192) & 4095, k = (j - 1) & 4095, f = d - Math.floor(d), back = b[j] * (1 - f) + b[k] * f; this.lp += (back - this.lp) * damp; const y = x - this.lp * feedback; b[this.i] = y; this.i = (this.i + 1) & 4095; return y; }
}

class CarSound extends AudioWorkletProcessor {
  constructor() {
    super();
    this.to = { rpm: 900, load: 0, running: 1, speed: 0, squeal: 0, squealPitch: 0.5, loose: 0, road: 0, boost: 0, electric: 0, level: 1, inside: 0 }; this.p = { ...this.to };
    this.cyl = 4; this.firing = null; this.exhaust = new Pipe(200); this.muffler = new Pipe(90); this.phase = 0; this.event = 0; this.env = 0; this.amp = 1; this.noise = 0;
    this.body = [new Resonator().set(92, 3), new Resonator().set(210, 4), new Resonator().set(520, 3)];
    this.sq = [0, 0.37]; this.sqLp = 0; this.wind = 0; this.wind2 = 0; this.road = 0; this.road2 = 0; this.grit = new Resonator().set(1900, 1.2); this.turbo = 0; this.motor = [0, 0, 0]; this.dc = 0; this.dcx = 0; this.pop = 0; this.hits = []; this.seed = 1234567; this.lpOut = [0, 0];
    this.port.onmessage = e => { const m = e.data; if (m.engine) { this.cyl = m.engine.cylinders; this.exhaust.n = (sampleRate * 2 * m.engine.exhaust) / 480; this.muffler.n = (sampleRate * 2 * 0.62) / 480; } if (m.set) Object.assign(this.to, m.set); if (m.hit) this.strike(m.hit); };
  }
  rnd() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) | 0; return this.seed / 2147483648; }
  /** A blow of `dv` m/s: a thud, sheet metal and, if hard enough, glass. */
  strike(dv) {
    const a = Math.min(1, dv / 9), v = []; const add = (f, q, g, t) => v.push({ r: new Resonator().set(f * (0.92 + 0.16 * Math.abs(this.rnd())), q), g, t });
    add(58, 2.2, 5, 0); add(118, 3, 3, 0); for (const f of [240, 390, 610, 880, 1370, 2150]) add(f, 9 + 9 * a, 0.9, 0); if (a > 0.45) for (const f of [3300, 4700, 6100, 7900]) add(f, 26, 0.7, 0.03);
    this.hits.push({ v, a, age: 0 }); if (this.hits.length > 5) this.hits.shift();
  }
  process(_, outputs) {
    const L = outputs[0][0], R = outputs[0][1] || L, p = this.p, q = this.to, sr = sampleRate;
    for (let n = 0; n < L.length; ++n) {
      if ((n & 15) === 0) for (const k in q) p[k] += (q[k] - p[k]) * (k === 'rpm' ? 0.05 : 0.02);
      const w = this.rnd(); let out = 0, stereo = 0;
      // ---- combustion engine
      if (this.cyl > 0) {
        const f = (p.rpm / 60) * this.cyl * 0.5; this.phase += f / sr;                                // four-stroke: each cylinder fires every second turn
        if (this.phase >= 1) { this.phase -= 1; ++this.event; const uneven = this.cyl === 8 ? [1, 0.72, 1.08, 0.8][this.event & 3] : 1 + 0.10 * ((this.event % this.cyl) / this.cyl - 0.5); this.amp = uneven * (1 + 0.10 * this.rnd()); if (p.load < 0.06 && p.rpm > 3200 && this.rnd() > 0.93) this.pop = 1; }
        const t = this.phase, burn = p.running * (0.22 + 0.78 * p.load), rise = Math.min(1, t * 14), pulse = rise * Math.exp(-t * (4.2 - 1.6 * p.load)) * this.amp - 0.23;
        this.pop *= 1 - 90 / sr; const x = pulse * burn + w * burn * 0.10 * Math.exp(-t * 5) + this.pop * w * 0.9;
        const e = this.muffler.run(this.exhaust.run(x, 0.62, 0.42), 0.34, 0.5); const b = this.body[0].run(e) * 5 + this.body[1].run(e) * 3.2 + this.body[2].run(e) * 1.6;
        const intake = w * p.load * (0.4 + 0.6 * Math.sin(PI2 * t)) * 0.05, mech = Math.sin(PI2 * this.phase * 2 + 2 * Math.sin(PI2 * t)) * 0.02 * Math.min(1, p.rpm / 6000);
        out += (e * 0.34 + b * 0.30 + intake + mech) * (0.55 + 0.45 * Math.min(1, p.rpm / 5000));
        if (p.boost > 0.03) { this.turbo += (3200 + 7200 * p.boost) / sr; out += Math.sin(PI2 * this.turbo) * 0.010 * p.boost * p.boost + w * 0.012 * p.boost * p.load; }
      } else {
        const f = p.rpm / 60; this.motor[0] += (f * 8) / sr; this.motor[1] += (f * 24) / sr; this.motor[2] += 9000 / sr; out += (Math.sin(PI2 * this.motor[0]) * 0.05 + Math.sin(PI2 * this.motor[1]) * 0.035) * (0.25 + 0.75 * p.load) * Math.min(1, p.rpm / 1500) + Math.sin(PI2 * this.motor[2]) * 0.003 * p.load;
      }
      // ---- tires: stick-slip squeal, rolling roar, stones
      if (p.squeal > 0.004) { const base = 620 + 520 * p.squealPitch; for (let k = 0; k < 2; ++k) { this.sq[k] += (base * (1 + 0.31 * k) * (1 + 0.02 * w)) / sr; if (this.sq[k] > 1) this.sq[k] -= 1; } const s = (Math.sin(PI2 * this.sq[0]) + 0.35 * Math.sin(2 * PI2 * this.sq[0]) + 0.5 * Math.sin(PI2 * this.sq[1])) * (0.75 + 0.25 * w); this.sqLp += (s + w * 0.7 - this.sqLp) * 0.35; const g = this.sqLp * p.squeal * 0.13; out += g; stereo += g * 0.2; }
      this.road += (w - this.road) * 0.035; this.road2 += (this.road - this.road2) * 0.05; out += (this.road2 * 2.6 + this.road * 0.25) * p.road;
      if (p.loose > 0.004) out += this.grit.run(Math.abs(this.rnd()) > 0.93 ? this.rnd() * 9 : w * 0.25) * p.loose * 1.3 + this.road * p.loose * 0.7;
      const ws = Math.min(1.4, p.speed / 45); this.wind += (w - this.wind) * (0.03 + 0.09 * ws); this.wind2 += (this.wind - this.wind2) * 0.2; out += this.wind2 * ws * ws * 0.55;
      // ---- impacts
      for (const h of this.hits) { const age = h.age++ / sr, src = age < 0.05 ? this.rnd() * Math.exp(-age * 45) : age < 0.4 ? this.rnd() * 0.05 * Math.exp(-age * 9) : 0; let s = 0; for (const m of h.v) if (age >= m.t) s += m.r.run(src) * m.g; out += Math.tanh(s * 5 * h.a) * 0.55; stereo += s * 0.2 * h.a; }
      // Inside the cabin everything above a kilohertz is muffled.
      const y = out - this.dcx + 0.9985 * this.dc; this.dcx = out; this.dc = y; const cut = 1 - 0.80 * p.inside; this.lpOut[0] += (y - this.lpOut[0]) * cut; const o = Math.tanh(this.lpOut[0] * 1.25) * p.level;
      L[n] = o + stereo * p.level; R[n] = o - stereo * p.level;
    }
    while (this.hits.length && this.hits[0].age > sr * 2.5) this.hits.shift();
    return true;
  }
}
registerProcessor('shunt-car', CarSound);
