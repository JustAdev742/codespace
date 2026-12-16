// Chroma Gulch client entry: boot, connect, then one loop - sample input and predict at
// 60 Hz, interpolate everything else, draw.
import '@fontsource/rye/400.css';
import '@fontsource/zilla-slab/400.css';
import '@fontsource/zilla-slab/600.css';
import '../styles/app.css';
import * as THREE from 'three';
import { getWorld } from '../../shared/world.js';
import { DT, PHASE, BTN, MOUNT, TEAM } from '../../shared/constants.js';
import { Room } from '../../server/room.js';
import { Engine } from './render/engine.js';
import { Sky } from './render/sky.js';
import { Terrain } from './render/terrain.js';
import { Water } from './render/water.js';
import { Scenery } from './render/scenery.js';
import { Entities } from './render/entities.js';
import { prewarmModels } from './render/models/index.js';
import { rehearse } from './render/rehearsal.js';
import { CameraRig } from './render/camera.js';
import { Effects } from './render/fx.js';
import { Telegraphs } from './render/telegraphs.js';
import { Projectiles } from './render/projectiles.js';
import { globalTime } from './render/materials.js';
import { Input } from './input.js';
import { Net } from './net.js';
import { ClientState } from './state.js';
import { UI } from './ui/ui.js';
import { loadSettings, saveSettings, query } from './settings.js';
import { createSound } from './sound.js';
import { createAudio } from './audio/index.js';
import { Director } from './director.js';
import { TouchControls } from './touch.js';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const SESSION_KEY = 'chroma-gulch.seat.v1';
// Refusals after which a saved saddle is no use: its posse is gone, or has gone on without it. Any
// other (a busy server, a mistyped code) may pass, and the saddle is kept for the next try.
const FINAL = new Set(['gone', 'unseated', 'restart', 'closed', 'replaced']);
/** A one-off word for an ask to start a posse, so that asking again after a lost answer is the same ask. */
const askWord = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, '0')).join('');

async function boot() {
  const settings = loadSettings();
  const canvas = document.getElementById('view');
  const ctx = { settings, saveSettings: () => saveSettings(settings), actions: {}, canvas };
  const ui = new UI(document.getElementById('ui'), ctx);
  await nextFrame();

  const world = getWorld();
  ui.setBoot('Raising the mountains…');
  await nextFrame();
  let engine;
  try { engine = new Engine(canvas, settings); } catch (err) {
    ui.setBoot('This browser could not start WebGL 2, which Chroma Gulch needs. Try a current Chrome, Edge, Firefox or Safari.');
    console.error(err);
    return;
  }
  const sky = new Sky(engine);
  const terrain = new Terrain(world, engine);
  await nextFrame();
  ui.setBoot('Planting cactus…');
  const water = new Water(world, engine, sky);
  const scenery = new Scenery(world, engine);
  await nextFrame();
  // Build every character's and vehicle's shared geometry now, behind the boot card, so nobody's
  // first step into a nest costs a dropped frame. One gang per frame keeps the card painting.
  ui.setBoot('Saddling up…');
  await nextFrame();
  prewarmModels({ birds: false });
  for (const gang of ['magpie', 'vulture', 'heron', 'rooster']) { await nextFrame(); prewarmModels({ gangs: [gang], vehicles: false }); }
  await nextFrame();
  const state = new ClientState(world);
  const entities = new Entities(engine, world, state);
  const camera = new CameraRig(engine, world, settings);
  const fx = new Effects(engine, world);
  const telegraphs = new Telegraphs(engine, world);
  const projectiles = new Projectiles(engine, world, fx);
  const input = new Input(canvas, settings);
  const net = new Net();
  const audio = createSound(settings, createAudio);
  // Browsers only let sound start from a gesture: the first click, tap or key anywhere wakes it, so
  // the title screen already has its music and nothing has to be rendered when a round begins.
  // A finger only counts once it lifts (a touch that might yet be a scroll is no gesture), hence
  // the ups and the click as well as the downs.
  const WAKE = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];
  const wake = () => {
    audio.unlock();
    if (audio.ready) for (const ev of WAKE) window.removeEventListener(ev, wake, true);
  };
  for (const ev of WAKE) window.addEventListener(ev, wake, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) audio.suspend(); else audio.resume(); });
  Object.assign(ctx, { world, engine, sky, terrain, water, scenery, state, entities, camera, fx, telegraphs, projectiles, input, net, audio });
  const director = new Director(ctx, ui);
  ctx.director = director;
  ctx.onSettings = () => { audio.setVolumes(settings); };
  // compile every shader now, behind the boot card, so that none is compiled in the middle of a ride or a fight
  ui.setBoot('Mixing the paint…');
  await nextFrame();
  try { engine.rehearsal = await rehearse(ctx); } catch (err) { console.warn('the shader rehearsal failed; shaders will compile as they are first needed', err); }
  ui.mount();
  const touch = new TouchControls(ctx, ui);
  ctx.touch = touch;
  touch.mount(ui.hud.el);

  // --- joining and leaving -----------------------------------------------------
  const remember = () => { try { if (net.token && !net.local) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ room: net.room, token: net.token })); } catch { /* fine */ } };
  const forget = () => { try { sessionStorage.removeItem(SESSION_KEY); } catch { /* fine */ } };
  const saved = () => { try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch { return null; } };
  let awaiting = ''; // what the menu says while a call to the server waits for its answer
  /** Ask the server for a posse, with a seat to take back if there is one, and say so until it answers. */
  const call = (text, hello, seat) => {
    awaiting = '';
    net.close();
    if (seat?.token) { net.token = seat.token; net.room = seat.room; }
    awaiting = text;
    ui.menu.setError(text);
    net.connect(hello);
  };
  Object.assign(ctx.actions, {
    create(name) { call('Rounding up a posse…', { name, create: true, nonce: askWord() }); },
    join(name, room) {
      // the code of the saddle this window last held: ride back into that saddle, not a stranger's
      const seat = saved();
      call('Riding to meet them…', { name, room }, seat?.room === room ? seat : null);
    },
    solo(name) {
      net.close();
      const room = new Room('SOLO', { debug: !!query().get('debug') });
      net.connectLocal(room, { name });
    },
    leave() { forget(); net.close(); state.lobby = null; ui.setScreen('menu'); director.reset(); },
    role(role) { net.lobby('role', { role }); },
    ready(on) { net.lobby('ready', { on }); },
    bots(n) { net.lobby('bots', { n }); },
    start() { net.lobby('start'); },
  });
  net.onMessage = (m) => {
    switch (m.t) {
      case 'welcome': awaiting = ''; state.myId = m.id; remember(); break;
      case 'sync': state.applySync(m); break;
      case 's': state.applySnapshot(m); break;
      case 'lobby':
        state.lobby = m;
        ui.menu.setError('');
        if (m.phase === PHASE.LOBBY) { director.endSession(); ui.onLobby(m); ui.setScreen('lobby'); } else ui.setScreen('game');
        break;
      case 'error': {
        awaiting = '';
        const back = net.token ? net.room : ''; // the posse this line held a saddle in, if it did
        if (FINAL.has(m.why)) forget();
        net.close();
        ui.error(m.error || 'Something went wrong.');
        // a refusal that may pass keeps the saddle: Join, with the code filled in, rides back into it
        if (back && !FINAL.has(m.why)) ui.menu.setCode(back);
        break;
      }
      default: break;
    }
  };
  net.onStatus = (s) => {
    if (net.local) return;
    if (awaiting) {
      // the menu is waiting on the server: say how that is going, and say so when it has failed
      if (s === 'reconnecting') ui.menu.setError(`${awaiting} The server has not answered yet, so still trying.`);
      else if (s === 'closed') { awaiting = ''; ui.error('Could not reach the server. Try again in a minute: if it was asleep, it is waking up now.'); }
      return;
    }
    if (s === 'reconnecting' && ui.screen === 'lobby') ui.lobby.connectionLost();
    if (s !== 'closed' || ui.screen === 'menu') return;
    if (net.hungUp === 'replaced') { forget(); ui.error('You took this saddle up in another window, so this one has let go of it.'); }
    else if (net.room) {
      // the seat's token is still saved, and Join with this code brings it along
      ui.error(`Lost the trail to the server. Your saddle is held for a while: press Join to ride back into posse ${net.room}.`);
      ui.menu.setCode(net.room);
    } else ui.error('Lost the trail to the server.');
    director.reset();
  };

  input.onAction = (a) => director.action(a);
  document.addEventListener('pointerlockchange', () => {
    // the browser takes Esc to release the mouse; treat that as "pause"
    if (!document.pointerLockElement && input.wantLock && !ui.blocking && !director.releasedLock) ui.pause();
    director.releasedLock = false;
  });
  window.__cg = { ...ctx, ui, director, touch };

  ui.setScreen('menu');
  // automation and returning players
  const q = query();
  const auto = q.get('auto');
  const who = settings.name || 'Stranger';
  if (auto === 'solo') ctx.actions.solo(who);
  else if (auto === 'create') ctx.actions.create(who);
  else if (auto === 'join' && q.get('room')) ctx.actions.join(who, q.get('room').toUpperCase());
  else {
    try {
      const seat = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
      if (seat && seat.token) call('Finding your saddle…', { name: who, room: seat.room }, seat);
    } catch { /* no saved seat */ }
  }

  // --- the loop ----------------------------------------------------------------
  let last = performance.now(), acc = 0;
  const focusVec = new THREE.Vector3(), prof = engine.prof;
  function frame(now) {
    requestAnimationFrame(frame);
    const raw = (now - last) / 1000, dt = Math.min(0.1, Math.max(0.0001, raw));
    last = now;
    engine.tick(dt);
    prof.begin(raw);
    globalTime.value += dt;
    const playing = ui.screen === 'game' && state.gotSnap && !!state.me;
    if (playing) {
      acc += dt;
      let n = 0;
      while (acc >= DT && n < 5) { acc -= DT; n++; net.send(state.predict(director.input())); }
      if (n === 5) acc = 0;
      state.advance(dt);
    } else acc = 0;
    for (const ev of state.drainEvents()) director.event(ev);
    prof.mark('sim');
    entities.update(dt, playing ? acc / DT : 1);
    prof.mark('entities');
    director.frame(dt, playing);
    touch.update(dt);
    prof.mark('director');
    const L = entities.local;
    focusVec.set(camera.target.x, camera.target.y, camera.target.z);
    sky.update(dt, focusVec);
    terrain.update(engine.camera.position);
    water.update(dt);
    scenery.update(dt, globalTime.value);
    fx.update(dt);
    prof.mark('world');
    engine.render();
    prof.mark('render');
    ui.update(dt, L);
    prof.mark('ui');
    audio.update(dt);
    prof.mark('audio');
  }
  requestAnimationFrame(frame);
}

boot().catch((err) => {
  console.error(err);
  const el = document.getElementById('ui');
  if (el) el.insertAdjacentHTML('beforeend', '<div class="screen boot"><p>Chroma Gulch hit a snag while starting. Reload the page to try again.</p></div>');
});

export { BTN, MOUNT, TEAM };
