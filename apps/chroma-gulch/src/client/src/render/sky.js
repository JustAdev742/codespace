// Sky, sun and atmosphere. A handful of authored times of day, blended smoothly; every
// light in the scene and the camouflage shader's notion of "ground light" come from here.
import * as THREE from 'three';
import { groundLight, globalTime } from './materials.js';

const hex = (h) => new THREE.Color(h);
const sunDir = (azDeg, elDeg) => {
  // azimuth: 0 = north (-z), 90 = east (+x), 270 = west; elevation above the horizon
  const az = (azDeg * Math.PI) / 180, el = (elDeg * Math.PI) / 180;
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
};

/** The valley's moods. Colours are authored in sRGB. */
export const TIMES = {
  dawn: { sun: sunDir(95, 9), sunC: hex('#ffb37a'), sunI: 2.1, skyC: hex('#b9c6e6'), gndC: hex('#7a5c4a'), hemiI: 1.25, zenith: hex('#4f6fb5'), horizon: hex('#f6c3a0'), fog: hex('#e9c4ae'), fogD: 0.00105, stars: 0.15, cloud: 0.45, cloudC: hex('#ffd9c2') },
  morning: { sun: sunDir(125, 38), sunC: hex('#fff0d6'), sunI: 3.0, skyC: hex('#bcd6f5'), gndC: hex('#9c7c58'), hemiI: 1.45, zenith: hex('#2f6fc4'), horizon: hex('#cfe3f2'), fog: hex('#b9d2ea'), fogD: 0.00058, stars: 0, cloud: 0.4, cloudC: hex('#ffffff') },
  noon: { sun: sunDir(185, 74), sunC: hex('#fffaf0'), sunI: 3.4, skyC: hex('#c4dcf7'), gndC: hex('#a98a63'), hemiI: 1.6, zenith: hex('#1f62c2'), horizon: hex('#c9e2f5'), fog: hex('#bcd6f0'), fogD: 0.00048, stars: 0, cloud: 0.3, cloudC: hex('#ffffff') },
  afternoon: { sun: sunDir(238, 42), sunC: hex('#ffe9c4'), sunI: 3.0, skyC: hex('#c1d3ee'), gndC: hex('#a07c57'), hemiI: 1.45, zenith: hex('#3069bd'), horizon: hex('#e6dcc4'), fog: hex('#d9cdb8'), fogD: 0.00062, stars: 0, cloud: 0.45, cloudC: hex('#fff3df') },
  dusk: { sun: sunDir(268, 13), sunC: hex('#ff9a52'), sunI: 2.5, skyC: hex('#c9a9c9'), gndC: hex('#7d5346'), hemiI: 1.2, zenith: hex('#4a4f9c'), horizon: hex('#ff9d5c'), fog: hex('#e8a583'), fogD: 0.00105, stars: 0.12, cloud: 0.55, cloudC: hex('#ffb38a') },
  sunset: { sun: sunDir(270, 5), sunC: hex('#ff6f3c'), sunI: 2.2, skyC: hex('#b88fc2'), gndC: hex('#6b4540'), hemiI: 1.05, zenith: hex('#3b3a86'), horizon: hex('#ff7a45'), fog: hex('#d98568'), fogD: 0.0012, stars: 0.3, cloud: 0.6, cloudC: hex('#ff8f6a') },
  night: { sun: sunDir(140, 52), sunC: hex('#9db8ff'), sunI: 0.9, skyC: hex('#5b6fa8'), gndC: hex('#2a2a3c'), hemiI: 0.95, zenith: hex('#0b1232'), horizon: hex('#27345f'), fog: hex('#1d2748'), fogD: 0.0012, stars: 1, cloud: 0.3, cloudC: hex('#5a6a9a') },
  campfire: { sun: sunDir(160, 46), sunC: hex('#8fa6e8'), sunI: 0.55, skyC: hex('#46557f'), gndC: hex('#231f2c'), hemiI: 0.7, zenith: hex('#070b22'), horizon: hex('#1c2547'), fog: hex('#141a33'), fogD: 0.0016, stars: 1, cloud: 0.2, cloudC: hex('#45527a') },
};

const VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
  gl_Position.z = gl_Position.w; // always at the far plane
}`;
const FRAG = /* glsl */`
precision highp float;
varying vec3 vDir;
uniform vec3 uZenith, uHorizon, uSunDir, uSunColor, uCloudColor, uFog;
uniform float uStars, uCloud, uTime, uNight;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
void main() {
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 col = mix(uHorizon, uZenith, pow(h, 0.48));
  // haze band hugging the horizon, and the ground side of the dome fading to fog
  col = mix(col, uFog, smoothstep(0.12, -0.02, d.y) * 0.9);
  float sd = max(dot(d, uSunDir), 0.0);
  // warm bloom around the sun, strongest when it sits low
  float low = 1.0 - smoothstep(0.0, 0.5, uSunDir.y);
  col += uSunColor * (pow(sd, 6.0) * 0.16 + pow(sd, 48.0) * 0.3) * (0.5 + low);
  // disc (sun by day, moon by night)
  float disc = smoothstep(0.9993 - uNight * 0.0006, 0.9996 - uNight * 0.0005, sd);
  col = mix(col, uSunColor * (2.2 - uNight * 1.1), disc);
  // stars
  if (uStars > 0.01 && d.y > 0.0) {
    vec2 sp = d.xz / (d.y + 0.35) * 190.0;
    vec2 id = floor(sp); vec2 f = fract(sp) - 0.5;
    float r = hash(id);
    float tw = 0.75 + 0.25 * sin(uTime * (1.5 + r * 3.0) + r * 40.0);
    float st = step(0.965, r) * smoothstep(0.14, 0.0, length(f + (vec2(hash(id + 3.1), hash(id + 7.7)) - 0.5) * 0.6)) * tw;
    col += st * uStars * smoothstep(0.0, 0.25, d.y) * vec3(0.95, 0.97, 1.0);
  }
  // cloud deck
  if (d.y > 0.01) {
    vec2 cp = d.xz / (d.y + 0.18) * 1.6 + vec2(uTime * 0.006, uTime * 0.0025);
    float c = fbm(cp);
    float m = smoothstep(1.0 - uCloud * 0.72, 1.12 - uCloud * 0.6, c + 0.25) * smoothstep(0.01, 0.16, d.y);
    vec3 lit = mix(uCloudColor * 0.72, uCloudColor + uSunColor * 0.22, smoothstep(0.35, 0.9, fbm(cp + uSunDir.xz * 0.25)));
    col = mix(col, lit, m * 0.85);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// A fight is watched from straight above, where a low sun means shadows four times as long as
// whoever casts them and a floor too dim to read. So for as long as the camera hangs overhead the
// key light is lifted to at least this elevation and the sky fill opened up. (The sim's notion of
// light, which camouflage is judged by, never changes: this is only how the fight is lit.)
const FIGHT_EL = (31 * Math.PI) / 180, FIGHT_FILL = 1.35;
const KEYS = ['sunC', 'skyC', 'gndC', 'zenith', 'horizon', 'fog', 'cloudC'];
const NUMS = ['sunI', 'hemiI', 'fogD', 'stars', 'cloud'];

export class Sky {
  constructor(engine) {
    this.engine = engine;
    const scene = engine.scene;
    this.cur = this._clone(TIMES.morning);
    this.from = this._clone(TIMES.morning);
    this.to = TIMES.morning;
    this.name = 'morning';
    this.t = 1; this.dur = 1;
    this.uniforms = {
      uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color() }, uCloudColor: { value: new THREE.Color() }, uFog: { value: new THREE.Color() },
      uStars: { value: 0 }, uCloud: { value: 0.4 }, uTime: globalTime, uNight: { value: 0 },
    };
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1, 32, 16),
      new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false }),
    );
    dome.frustumCulled = false; dome.renderOrder = -1000; dome.scale.setScalar(engine.q.far * 0.9);
    this.dome = dome;
    scene.add(dome);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = engine.q.shadows > 0;
    if (this.sun.castShadow) {
      const s = this.sun.shadow;
      s.mapSize.set(engine.q.shadows, engine.q.shadows);
      const R = 46;
      s.camera.left = -R; s.camera.right = R; s.camera.top = R; s.camera.bottom = -R; s.camera.near = 1; s.camera.far = 400;
      s.bias = -0.0005; s.normalBias = 0.35;
    }
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1.3);
    scene.add(this.sun, this.sun.target, this.hemi);
    scene.fog = new THREE.FogExp2(0xffffff, 0.0008);
    this.focus = new THREE.Vector3();
    this.fight = false;
    this.lightDir = new THREE.Vector3(0, 1, 0); // where the key light actually comes from
    this._apply();
  }
  _clone(p) {
    const o = { sun: p.sun.clone() };
    for (const k of KEYS) o[k] = p[k].clone();
    for (const k of NUMS) o[k] = p[k];
    return o;
  }
  /** Move toward a named time of day over `seconds` (0 = cut). */
  setTime(name, seconds = 6) {
    const target = TIMES[name];
    if (!target || (name === this.name && this.t >= 1)) return;
    if (name === this.name) return;
    this.name = name;
    this.from = this._clone(this.cur);
    this.to = target;
    this.t = seconds <= 0 ? 1 : 0;
    this.dur = Math.max(0.001, seconds);
    if (seconds <= 0) this._mix(1);
  }
  /** Light the scene for a fight seen from above (see FIGHT_EL). Call it on the cut, not mid-shot. */
  setFight(on) {
    on = !!on;
    if (on === this.fight) return;
    this.fight = on;
    this._apply();
  }
  _mix(u) {
    const a = this.from, b = this.to, c = this.cur;
    const e = u * u * (3 - 2 * u);
    for (const k of KEYS) c[k].copy(a[k]).lerp(b[k], e);
    for (const k of NUMS) c[k] = a[k] + (b[k] - a[k]) * e;
    c.sun.copy(a.sun).lerp(b.sun, e).normalize();
    this._apply();
  }
  _apply() {
    const c = this.cur, u = this.uniforms;
    u.uZenith.value.copy(c.zenith); u.uHorizon.value.copy(c.horizon); u.uSunColor.value.copy(c.sunC); u.uCloudColor.value.copy(c.cloudC);
    u.uFog.value.copy(c.fog); u.uSunDir.value.copy(c.sun); u.uStars.value = c.stars; u.uCloud.value = c.cloud;
    u.uNight.value = c.stars > 0.6 ? 1 : 0;
    const L = this.lightDir.copy(c.sun);
    let hemiI = c.hemiI;
    if (this.fight) {
      hemiI *= FIGHT_FILL;
      if (L.y < Math.sin(FIGHT_EL)) {
        const flat = Math.hypot(L.x, L.z) || 1, k = Math.cos(FIGHT_EL) / flat;
        L.set(L.x * k, Math.sin(FIGHT_EL), L.z * k);
      }
    }
    this.sun.color.copy(c.sunC); this.sun.intensity = c.sunI;
    this.hemi.color.copy(c.skyC); this.hemi.groundColor.copy(c.gndC); this.hemi.intensity = hemiI;
    const fog = this.engine.scene.fog;
    fog.color.copy(c.fog); fog.density = c.fogD;
    // light arriving on flat open ground, as the Lambert terrain shades it (three divides by pi)
    const k = Math.max(0, L.y) * c.sunI;
    groundLight.value.setRGB(
      (c.sunC.r * k + c.skyC.r * hemiI) / Math.PI,
      (c.sunC.g * k + c.skyC.g * hemiI) / Math.PI,
      (c.sunC.b * k + c.skyC.b * hemiI) / Math.PI,
    );
    this.night = c.stars;
  }
  /** @param focus THREE.Vector3 the shadow frustum follows (the player) */
  update(dt, focus) {
    if (this.t < 1) { this.t = Math.min(1, this.t + dt / this.dur); this._mix(this.t); }
    const cam = this.engine.camera;
    this.dome.position.copy(cam.position);
    if (focus) this.focus.copy(focus);
    // keep the shadow map centred on the action, snapped to texels so it does not shimmer
    const f = this.focus, d = this.lightDir;
    this.sun.target.position.copy(f);
    this.sun.position.set(f.x + d.x * 160, f.y + d.y * 160, f.z + d.z * 160);
    this.sun.target.updateMatrixWorld();
  }
}
