// Smoke test: build every factory with every role/kind/gang/variant, drive every state and
// one-shot for a few simulated seconds (with uneven frame times), and check that no transform
// or bone matrix ever goes NaN. Also measures construction time (cold = first instance, warm =
// later instances) and triangle / draw counts. Runs in the browser (window.runSmoke()).
import * as THREE from 'three';
import {
  allSpecs, makeModel, chamState, birdState, CHAM_STATES, CHAM_PLAYS, BIRD_STATES, BIRD_PLAYS, BOSS_PLAYS, BOSS_SPECIALS,
} from './catalog.js';

const DTS = [1 / 60, 1 / 60, 1 / 30, 1 / 144, 0.1, 1 / 60, 0, 1 / 60];
function bad(o) {
  const v = [o.position.x, o.position.y, o.position.z, o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w, o.scale.x, o.scale.y, o.scale.z];
  return v.some((x) => !Number.isFinite(x));
}
function check(root, where, errors) {
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (bad(o)) errors.push(`${where}: NaN transform on ${o.type} "${o.name}"`);
    if (o.isSkinnedMesh) {
      o.skeleton.update();
      const a = o.skeleton.boneMatrices;
      for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) { errors.push(`${where}: NaN bone matrix in ${o.name}`); break; }
    }
  });
}
function countTris(root) {
  let n = 0;
  root.traverse((o) => { if (o.isMesh && o.geometry) n += o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3; });
  return Math.round(n);
}
function countDraws(root) {
  let n = 0;
  root.traverse((o) => { if ((o.isMesh || o.isLine) && o.visible) n++; });
  return n;
}
function geometries(root) {
  const s = new Set();
  root.traverse((o) => { if (o.geometry) s.add(o.geometry); });
  return s;
}

function drive(m, state, seconds, errors, where, clock) {
  let t = 0, i = 0;
  while (t < seconds) {
    const dt = DTS[i++ % DTS.length];
    t += dt; clock.t += dt;
    m.root.updateMatrixWorld(true);
    m.tick(dt, clock.t, state);
  }
  check(m.root, where, errors);
}

export async function runSmoke() {
  const errors = [], rows = [];
  const t0 = performance.now();
  for (const spec of allSpecs()) {
    let m, cold = 0, warm = 0;
    try {
      let a = performance.now();
      m = makeModel(spec);
      cold = performance.now() - a;
      // warm: average of three more instances (shared geometry should make these cheap)
      a = performance.now();
      const extra = [makeModel(spec), makeModel(spec), makeModel(spec)];
      warm = (performance.now() - a) / 3;
      // sharing check: instances must reuse geometry
      const g0 = geometries(m.root), g1 = geometries(extra[0].root);
      let shared = 0; for (const g of g1) if (g0.has(g)) shared++;
      m.sharedGeo = g1.size ? shared / g1.size : 1;
      for (const e of extra) if (e.api.dispose) e.api.dispose();
    } catch (err) { errors.push(`${spec}: construct threw ${err && err.stack || err}`); continue; }
    const clock = { t: 0 };
    try {
      if (m.kind === 'cham') {
        const api = m.api;
        api.setPaint(0xc8754a, 1, true); api.setGhost(0.42); api.setGhost(1); api.setOutfit('ranger'); api.setOutfit('posse'); api.setPaint(-1, 0, false);
        for (const name of Object.keys(CHAM_STATES)) drive(m, chamState(name), 1.0, errors, `${spec} state ${name}`, clock);
        for (const [name, opts] of CHAM_PLAYS) {
          for (const base of ['idle', 'walk', 'carry1', 'seated', 'drive']) {
            api.play(name, opts);
            drive(m, chamState(base), 0.9, errors, `${spec} play ${name} over ${base}`, clock);
          }
        }
        api.setPaint(0x77984a, 0.6, true);
        drive(m, { t: 0 }, 0.5, errors, `${spec} empty state`, clock);
        drive(m, chamState({ speed: 40, aim: 12, steer: 5, vy: -60, carry: 7, mount: 9 }), 0.5, errors, `${spec} extreme state`, clock);
        api.play('nonsense'); api.play('emote', { k: 'nonsense' }); api.play('attack', { reach: 9999 }); api.play('emote');
        drive(m, chamState('walk'), 0.6, errors, `${spec} odd plays`, clock);
        api.dispose();
      } else if (m.kind === 'bird') {
        const api = m.api;
        for (const name of Object.keys(BIRD_STATES)) drive(m, birdState(name), 1.0, errors, `${spec} state ${name}`, clock);
        for (const name of [...BIRD_PLAYS, ...(spec.includes(':boss') ? BOSS_PLAYS : [])]) {
          for (const base of ['idle', 'patrol', 'chase']) { api.play(name); drive(m, birdState(base), 1.2, errors, `${spec} play ${name}`, clock); }
        }
        if (spec.includes(':boss')) for (const sp of BOSS_SPECIALS) drive(m, birdState({ state: 13, special: sp, head: 1.2, hp: 30 }), 1.5, errors, `${spec} special ${sp}`, clock);
        if (spec.includes(':turncoat')) for (const name of Object.keys(CHAM_STATES)) drive(m, Object.assign(chamState(name), birdState({})), 0.6, errors, `${spec} player-state ${name}`, clock);
        drive(m, { t: 0 }, 0.5, errors, `${spec} empty state`, clock);
        drive(m, birdState({ speed: 60, head: 40, alert: 9, state: 99 }), 0.5, errors, `${spec} extreme state`, clock);
        api.play('nonsense');
        drive(m, birdState('idle'), 0.3, errors, `${spec} odd play`, clock);
        if (api.dispose) api.dispose();
      } else if (m.kind === 'vehicle') {
        const s = spec.startsWith('buggy') ? { steer: 0.5, comp: [0.1, 0.2, 0.25, -0.2], spin: 3, speed: 8, engine: true }
          : spec.startsWith('horse') ? { speed: 0 } : { throttle: 0.2, speed: 0, air: false, pitch: 0, roll: 0 };
        for (const sp of [0, 1.5, 4, 8, 13, -3]) { s.speed = sp; if ('throttle' in s) { s.throttle = Math.abs(sp) / 13; s.air = sp > 5; s.pitch = sp * 0.03; s.roll = -sp * 0.04; } drive(m, s, 1.0, errors, `${spec} speed ${sp}`, clock); }
        drive(m, { t: 0 }, 0.5, errors, `${spec} empty state`, clock);
        if (spec.startsWith('horse')) drive(m, { speed: 1e5 }, 0.5, errors, `${spec} extreme speed`, clock);
        if (spec.startsWith('plane')) {
          const api = m.api, egg = makeModel('egg:1:4');
          api.cargo.add(egg.root);
          for (const [label, st] of [
            ['parked, engine off', { throttle: 0, speed: 0, air: false, pitch: 0.1, roll: 0, engine: false }],
            ['take-off run', { throttle: 1, speed: 20, air: false, pitch: 0, roll: 0, engine: true }],
            ['stalling bank', { throttle: 1, speed: 35, air: true, pitch: 0.4, roll: 0.9, stall: 0.8 }],
            ['wrecked', { throttle: 0.5, speed: 10, air: false, pitch: 0.1, roll: 0, wrecked: true }],
            ['extreme', { throttle: 9, speed: 1e6, air: true, pitch: 50, roll: -50, stall: 7 }],
          ]) drive(m, st, 1.0, errors, `${spec} ${label}`, clock);
          // the attitude changing every frame, then a hard touchdown (root y falls to the gear height)
          const st = { throttle: 0.6, speed: 25, air: true, pitch: 0, roll: 0 };
          let y = 5;
          for (let i = 0; i < 120; i++) {
            st.pitch = Math.sin(i * 0.1) * 0.4; st.roll = Math.cos(i * 0.07) * 0.8;
            m.root.rotation.set(-st.pitch, i * 0.03, -st.roll, 'YXZ');
            y = Math.max(0.95, y - 0.08); st.air = y > 0.95; m.root.position.y = y;
            drive(m, st, 1 / 60, errors, `${spec} manoeuvre`, clock);
          }
          api.cargo.remove(egg.root);
          drive(m, { throttle: 0.2, speed: 3, air: false, pitch: 0.1, roll: 0 }, 0.5, errors, `${spec} cargo out`, clock);
          if (api.dispose) api.dispose();
        }
      } else if (m.kind === 'egg') {
        m.api.setCracked(true); m.api.setCracked(false);
        check(m.root, spec, errors);
      } else {
        drive(m, {}, 1.0, errors, spec, clock);
        if (m.root.userData && m.root.userData.setLit) { m.root.userData.setLit(false); drive(m, {}, 0.3, errors, `${spec} unlit`, clock); m.root.userData.setLit(true); drive(m, {}, 0.3, errors, `${spec} lit`, clock); }
      }
    } catch (err) { errors.push(`${spec}: threw ${err && err.stack || err}`); }
    rows.push({ spec, tris: countTris(m.root), draws: countDraws(m.root), coldMs: +cold.toFixed(2), warmMs: +warm.toFixed(2), sharedGeo: m.sharedGeo });
  }
  return { ok: errors.length === 0, errors: errors.slice(0, 80), errorCount: errors.length, rows, seconds: +((performance.now() - t0) / 1000).toFixed(1), three: THREE.REVISION };
}
