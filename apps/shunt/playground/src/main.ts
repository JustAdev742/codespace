import './ui/style.css';
import * as THREE from 'three';
import { loadShunt, type Assists } from 'shunt-physics';
import { Stage } from './gfx/stage';
import { Pace } from './gfx/pace';
import { Effects } from './gfx/effects';
import { rehearsal } from './gfx/wreck';
import { ForceOverlay } from './gfx/overlay';
import { StressOverlay } from './gfx/structure';
import { Ground } from './world/ground';
import { Scenery } from './world/scenery';
import { CameraRig, type CameraMode } from './game/camera';
import { Input } from './game/input';
import { cars, places, towed, twins, type Place } from './game/places';
import { Session, STEP_HZ, TICK, vehicleFile, type Entry } from './game/session';
import { BASELINE_HZ, NodeBeamCar } from './game/versus';
import { Sound } from './audio/sound';
import { Hud } from './ui/hud';
import { Menu } from './ui/menu';
import { Telemetry } from './ui/telemetry';
import { TouchPads, iconButton } from './ui/touch';
import { Tuning } from './ui/tuning';
import { VersusPanel } from './ui/versus';
import { h } from './ui/dom';
import { WALL } from './world/layout';

const query = new URLSearchParams(location.search);
type Quality = 'low' | 'medium' | 'high';
const fingers = matchMedia('(pointer: coarse)').matches, quality = (query.get('quality') as Quality | null) ?? (fingers ? 'low' : 'high');

async function main(): Promise<void> {
  const sharpest = Math.min(2, devicePixelRatio || 1), stage = new Stage(document.getElementById('view') as HTMLCanvasElement, fingers && quality === 'low' ? { quality, sharpness: sharpest } : { quality }), pace = fingers && !query.has('quality') && !query.has('manualclock') ? new Pace(sharpest, Math.min(sharpest, 0.8), r => stage.setSharpness(r)) : null, ground = new Ground(), scenery = new Scenery(ground, quality), effects = new Effects(stage.airUniforms), overlay = new ForceOverlay(), stress = new StressOverlay(), versus = new VersusPanel();
  stage.scene.add(scenery.group, effects.group, overlay.group, rehearsal()); stage.air.add(effects.air);
  const session = new Session(await loadShunt(), stage.scene, ground); await session.init(); scenery.showMud(ground, session.world, quality);
  const grips = new Map<string, number>(), gripOf = (s: string) => { let g = grips.get(s); if (g === undefined) grips.set(s, (g = Math.max(0.05, session.world.surface(s).grip))); return g; };
  const rig = new CameraRig(stage.camera, session.world, stage.renderer.domElement), pads = new TouchPads(), input = new Input(window, pads, fingers ? 'touch' : 'keyboard'), sound = new Sound(), hud = new Hud(), telemetry = new Telemetry(), menu = new Menu({ car: query.get('car') ?? 'coupe', place: query.get('place') ?? 'course' });
  const assists: Assists = { abs: 1, traction: 0.5, stability: 0.4, steering: 0.75, countersteer: 0.55, autoGears: true, autoClutch: true, autoReverse: true }, tuning = new Tuning(assists);

  // ---- state -----------------------------------------------------------------------------
  let player: Entry, other: Entry | null = null, place: Place = places[0], rate = 1, wantRate = 1, manualGear = 1, liveMode: CameraMode = 'chase', instruments = true;
  const before = new Map<Entry, THREE.Vector3>();
  const go = (id: string) => {
    place = places.find(p => p.id === id) ?? places[0]; if (other) { session.removeCar(other); other = null; }
    if (place.other) { other = session.addCar(place.other.car, place.other, 0xb9b2a4); Object.assign(other.vehicle.controls, { gear: 0 }); }
    if (session.trailer) { session.removeCar(session.trailer); session.trailer = null; }
    if (place.tow && towed[player.choice.id]) session.trailer = session.addCar(towed[player.choice.id], { ...place.spawn, x: place.spawn.x - 14 });
    session.setVersus(null); versus.clear(); rig.beside = place.versus && twins.includes(player.choice.id) ? APART / 2 : 0; const twin = !!place.versus && twins.includes(player.choice.id), s = place.spawn; void wantVersus(twin ? player.choice.id : '');
    session.place(player, s); restart(); title.textContent = place.name; hint.classList.remove('read'); clearTimeout(hintTimer); hintTimer = window.setTimeout(() => hint.classList.add('read'), 7000); hint.textContent = place.tow && !session.trailer ? `${player.vehicle.info.name} has no towbar. Try the Longhaul, the Hauler, the Meridian or the Pika` : place.versus && !twin ? `The baseline only models cars. Try the Kestrel 330, the Pika, the Meridian or the Hauler` : `${player.vehicle.info.name}. ${place.hint}`;
  };
  // The car of the other solver takes a moment to load the first time.
  const APART = 5.4; let asked = 0; const wantVersus = async (id: string) => {
    const mine = ++asked; if (!id) return; const s = place.spawn, car = await NodeBeamCar.create(vehicleFile(id), s.x, 0, s.z + APART, s.speed ?? 0, WALL.x - s.x); if (mine !== asked || !place.versus) { car.remove(); return; }
    session.setVersus(car); versus.facts({ hz: STEP_HZ, parts: `${player.vehicle.members().filter(m => m.kind === 'frame').length} members` }, { hz: BASELINE_HZ, parts: `${car.beams} beams` }); restart();
  };
  const restart = () => { session.reset(); versus.clear(); effects.clear(); telemetry.clear(); before.clear(); rig.cut(); manualGear = 1; setReplay(false); };
  const setCar = (id: string) => { const spawn = place.spawn; if (player) session.removeCar(player); player = session.addCar(id, spawn); session.entries.splice(session.entries.indexOf(player), 1); session.entries.unshift(player); player.vehicle.assists && Object.assign(player.vehicle.assists, assists); tuning.load(vehicleFile(id)); go(place.id); };

  // ---- interface --------------------------------------------------------------------------
  const ui = document.getElementById('ui')!, title = h('h1'), hint = h('p'), toast = h('div', { class: 'toast', role: 'status' }); let toastTimer = 0, hintTimer = 0;
  const say = (s: string) => { toast.textContent = s; toast.classList.add('on'); clearTimeout(toastTimer); toastTimer = window.setTimeout(() => toast.classList.remove('on'), 1300); };
  const toggle = (key: string, label: string, f: () => void) => { const b = h('button', { 'aria-pressed': 'false', 'aria-label': label, onclick: () => { f(); b.blur(); } }, h('span', {}, label), h('kbd', {}, key)); return b; };
  const press = (b: HTMLElement, on: boolean) => b.setAttribute('aria-pressed', String(on));
  const bSlow = toggle('Q', 'Slow motion', () => slow()), bReplay = toggle('P', 'Replay', () => setReplay(!session.replaying)), bTele = toggle('T', 'Telemetry', () => showTelemetry()), bForce = toggle('F', 'Forces', () => showForces()), bStress = toggle('B', 'Structure', () => showStress()), bTune = toggle('U', 'Tuning', () => showTuning()), bMenu = toggle('Esc', 'Menu', () => setMenu(true));
  // On a touch screen the row of tools is a sheet behind one of five round buttons, and holds what otherwise only has a key.
  const extra = (label: string, f: () => void) => h('button', { class: 'touch-only', onclick: f }, h('span', {}, label)), bManual = extra('Manual gears', () => manual()), bMute = extra('Mute', () => mute()); for (const b of [bSlow, bMenu]) b.classList.add('no-touch'); for (const b of [bManual, bMute]) b.setAttribute('aria-pressed', 'false');
  const bar = h('nav', { class: 'bar', id: 'tools', 'aria-label': 'Tools' }, bSlow, bReplay, bTele, bForce, bStress, bTune, extra('Recover here', () => recover()), extra('Next car', () => nextCar()), extra('Couple trailer', () => trailer()), bManual, bMute, ...(screenButton() ? [screenButton('touch-only')!] : []), bMenu);
  const qSlow = iconButton('slow', 'Slow motion', () => slow()), qTools = iconButton('tools', 'Tools', () => showTools()); qSlow.setAttribute('aria-pressed', 'false'); qTools.setAttribute('aria-expanded', 'false'); qTools.setAttribute('aria-controls', 'tools');
  const quick = h('nav', { class: 'quick touch-only', 'aria-label': 'Controls' }, iconButton('reset', 'Reset', () => restart()), iconButton('camera', 'Camera', () => nextCamera()), qSlow, qTools, iconButton('menu', 'Menu', () => setMenu(true)));
  const showTools = (on = !bar.classList.contains('open')) => { bar.classList.toggle('open', on); qTools.setAttribute('aria-expanded', String(on)); };
  bar.addEventListener('click', () => showTools(false)); addEventListener('pointerdown', e => { if (!bar.contains(e.target as Node) && !quick.contains(e.target as Node)) showTools(false); });
  for (const [p, f] of [[telemetry.el, () => showTelemetry(false)], [tuning.el, () => showTuning(false)]] as const) { const b = iconButton('close', 'Close', f); b.className = 'touch-only shut'; p.prepend(b); }
  menu.more.append(...(screenButton() ? [screenButton('quiet')!] : [])); if (!screenButton() && !matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches) menu.touch.append(h('p', {}, 'For a full screen, share this page to your home screen and open it from there.'));
  const scrub = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: 0, 'aria-label': 'Replay position' }), clock = h('output'), speed = h('select', { 'aria-label': 'Replay speed' }, ...[['1', 'Full speed'], ['0.5', 'Half'], ['0.25', 'Quarter'], ['0.08', 'Very slow'], ['0', 'Paused']].map(([v, t]) => h('option', { value: v }, t))), view = h('select', { 'aria-label': 'Replay camera' }, ...[['trackside', 'Trackside'], ['orbit', 'Free'], ['chase', 'Chase'], ['wheel', 'Wheel']].map(([v, t]) => h('option', { value: v }, t)));
  const replayBar = h('div', { class: 'panel replay hidden' }, view, speed, scrub, clock, h('button', { class: 'quiet', onclick: () => setReplay(false) }, 'Back to driving'));
  scrub.addEventListener('input', () => { session.seek(+scrub.value); effects.cut(); rig.cut(); }); speed.addEventListener('change', () => { wantRate = +speed.value; }); view.addEventListener('change', () => { rig.mode = view.value as CameraMode; rig.cut(); });
  ui.append(h('div', { class: 'place' }, title, hint), ...hud.parts, pads.el, quick, bar, toast, telemetry.el, tuning.el, versus.el, replayBar, menu.el);

  const slow = () => { if (session.replaying) return; wantRate = wantRate < 1 ? 1 : 0.2; markSlow(); }, markSlow = () => { press(bSlow, wantRate < 1); press(qSlow, wantRate < 1); };
  const showTelemetry = (on = telemetry.el.classList.contains('hidden')) => { telemetry.el.classList.toggle('hidden', !on); hud.parts[1].classList.toggle('covered', on); press(bTele, on); if (on && input.device === 'touch') showTuning(false); };
  const showForces = (on = !overlay.group.visible) => { overlay.group.visible = on; press(bForce, on); };
  const showStress = (on = !stress.mesh.visible) => { stress.mesh.visible = on; for (const e of session.entries) e.view.ghost(on && e === player); press(bStress, on); };
  const trailer = () => {
    if (session.replaying || menu.open) return; const t = session.trailer; if (!t) { say('There is no trailer here'); return; }
    if (player.vehicle.towing) { if (Math.abs(player.vehicle.speed) > 1.5) { player.vehicle.uncouple(true); say('Uncoupled'); } else { player.vehicle.uncouple(); say('Uncoupling: legs first'); } } else say(player.vehicle.tow(t.vehicle, false) ? 'Coupled' : 'Back up until the couplings meet');
  };
  const showTuning = (on = tuning.el.classList.contains('hidden')) => { tuning.el.classList.toggle('hidden', !on); press(bTune, on); if (on && input.device === 'touch') showTelemetry(false); };
  const setInstruments = () => { const m = menu.open, on = input.device === 'touch', watch = on && !!session.versus; pads.show(on && !m && !watch && !session.replaying); versus.el.classList.toggle('covered', on && session.replaying);      // both cars roll in by themselves: the table takes the place of the pedals
    quick.classList.toggle('hidden', m); frameView(); bar.classList.toggle('hidden', m || !instruments); title.parentElement!.classList.toggle('hidden', m || !instruments); hud.show(!m && instruments && !watch && !session.replaying); versus.el.classList.toggle('hidden', m || !instruments || !session.versus); };
  const setMenu = (on: boolean) => { if (on) setReplay(false); menu.show(on); showTools(false); if (on && input.device === 'touch') { showTuning(false); showTelemetry(false); } input.clear(); if (on) { liveMode = rig.mode === 'orbit' ? liveMode : rig.mode; rig.mode = 'orbit'; rig.orbitYaw = -0.95; rig.orbitPitch = 0.13; rig.orbitZoom = 0.95; } else { rig.mode = liveMode; stage.renderer.domElement.focus({ preventScroll: true }); } rig.cut(); setInstruments(); };
  const setReplay = (on: boolean) => {
    if (on === session.replaying) { replayBar.classList.toggle('hidden', !on); return; }
    if (on) { if (!session.startReplay()) { say('Drive a little first, then replay it'); return; } liveMode = rig.mode; rig.mode = view.value as CameraMode; speed.value = '1'; wantRate = 1; scrub.max = String(session.length); }
    else { session.stopReplay(); rig.mode = liveMode; wantRate = 1; }
    markSlow();
    effects.cut(); rig.cut(); before.clear(); press(bReplay, on); replayBar.classList.toggle('hidden', !on); setInstruments();
  };
  menu.onDrive = () => { void sound.start(); setMenu(false); }; menu.onChange = (s, what) => { if (what === 'car') setCar(s.car); else go(s.place); rig.cut(); };
  tuning.onFile = json => {     // rebuild the car in place from the edited file
    const v = player.vehicle, p = { ...v.position }, q = { ...v.rotation }, u = { ...v.velocity }; setReplay(false); const made = session.world.addVehicle(json); session.swap(player, made); made.place({ x: p.x, y: p.y + 0.02, z: p.z }, q, u); player.view.snap(); Object.assign(made.assists, assists); before.clear();
  };
  const shift = (d: number) => { if (assists.autoGears) { assists.autoGears = false; manualGear = Math.max(1, player.vehicle.gear); say('Manual gears. X returns to automatic'); markGears(); } manualGear = Math.max(-1, Math.min(player.vehicle.info.gears, manualGear + d)); };
  const markGears = () => { press(bManual, !assists.autoGears); pads.manual(!assists.autoGears); }; pads.onShift = shift;
  const manual = () => { assists.autoGears = !assists.autoGears; manualGear = Math.max(1, player.vehicle.gear); markGears(); say(assists.autoGears ? 'Automatic gears' : input.device === 'touch' ? 'Manual gears' : 'Manual gears: E up, Z down'); };
  const mute = () => { sound.muted = !sound.muted; press(bMute, sound.muted); say(sound.muted ? 'Sound off' : 'Sound on'); };
  const nextCar = () => { const i = cars.findIndex(c => c.id === player.choice.id); menu.state.car = cars[(i + 1) % cars.length].id; menu.mark(); setCar(menu.state.car); say(player.vehicle.info.name); };
  const nextCamera = () => { if (!session.replaying && !menu.open) say({ chase: 'Chase camera', close: 'Close chase camera', bonnet: 'Bonnet camera', driver: 'Driver’s eyes', wheel: 'Wheel camera', orbit: '', trackside: '' }[rig.next()]); };
  const recover = () => { if (session.replaying) return; const v = player.vehicle, f = new THREE.Vector3(1, 0, 0).applyQuaternion(v.rotation as THREE.Quaternion), home = player.home; session.place(player, { x: v.position.x, z: v.position.z, heading: Math.atan2(-f.z, f.x) }); player.home = home; before.clear(); };
  input.on('reset', () => { restart(); }).on('recover', recover).on('camera', nextCamera).on('slow', slow).on('replay', () => { if (!menu.open) setReplay(!session.replaying); }).on('telemetry', () => showTelemetry()).on('overlay', () => showForces()).on('stress', () => showStress()).on('trailer', trailer).on('menu', () => setMenu(!menu.open)).on('hud', () => { instruments = !instruments; setInstruments(); })
    .on('gearUp', () => shift(1)).on('gearDown', () => shift(-1)).on('manual', manual).on('nextCar', nextCar).on('mute', mute).on('tuning', () => showTuning());
  // Fingers get their own layout, and lose it again to the first key, gamepad or wheel that is used.
  const layout = () => { const on = input.device === 'touch'; document.documentElement.classList.toggle('touch', on); hud.compact(on); setInstruments(); }; input.onDevice = layout;
  // The middle of the picture: beside or above the menu, and above the thumbs when the phone is upright.
  const frameView = () => { const on = input.device === 'touch', tall = innerHeight > innerWidth; if (!on) stage.frameAt(0, 0); else if (menu.open) { stage.frameAt(tall ? 0 : 0.24, tall ? -0.25 : 0); rig.orbitZoom = 0.95 * (tall ? 1 : Math.max(1, (1.9 * innerHeight) / innerWidth)); } else if (session.replaying) stage.frameAt(0, 0); else if (session.versus) stage.frameAt(tall ? 0 : -0.2, tall ? -0.15 : 0); else stage.frameAt(0, tall ? -0.1 : -0.07); };
  const fit = () => { stage.resize(); frameView(); }; addEventListener('resize', fit); new ResizeObserver(fit).observe(stage.renderer.domElement);
  // Phones only allow sound once a finger has left the glass, and stop drawing when the page is out of sight.
  for (const t of ['pointerdown', 'pointerup'] as const) addEventListener(t, () => { if (!menu.open) void sound.start(); });
  document.addEventListener('visibilitychange', () => { sound.sleep(document.hidden); pads.release(); }); addEventListener('blur', () => pads.release());
  // A phone may take the graphics memory away from a page in the background. What was drawn into it is gone, so start again at the same place.
  stage.renderer.domElement.addEventListener('webglcontextrestored', () => { const q = new URLSearchParams(location.search); q.set('car', menu.state.car); q.set('place', menu.state.place); location.search = String(q); }); addEventListener('keydown', () => { if (!menu.open) void sound.start(); });

  // ---- frame ------------------------------------------------------------------------------------
  setCar(menu.state.car); go(menu.state.place); setMenu(!query.has('drive')); layout(); if (query.has('drive')) { rig.mode = 'chase'; rig.cut(); }
  // A sudden change of velocity within one tick is a hit: it knocks the camera, sounds and throws grit.
  const drift = new THREE.Vector3();                                         // the player's velocity, averaged over about a tenth of a second
  session.onTick = () => { for (const e of session.entries) { const v = e.vehicle, now = new THREE.Vector3(v.velocity.x, v.velocity.y, v.velocity.z), last = before.get(e); if (e === player) { if (last) drift.lerp(now, 0.06); else drift.copy(now); if (v.contactForce > 0 && now.distanceTo(drift) > 5) rig.wrecked(player.view); } if (last && v.contactForce > 0) { const dv = now.distanceTo(last), age = (hits.get(e) ?? 0); if (dv > 0.35 && session.world.time - age > 0.09) { hits.set(e, session.world.time); if (e === player) { rig.hit(dv * 3); input.rumble(dv / 2, 0.3); } sound.hit(v, dv * 4); effects.impact(new THREE.Vector3(v.contactPoint.x, v.contactPoint.y, v.contactPoint.z), last, Math.min(12, dv * 4), e.view.livery.paint, v.position.y); } } before.set(e, now); } };
  session.onBreak = (e, at, panel, size) => { const v = e.vehicle; effects.shatter(at, new THREE.Vector3(v.velocity.x, v.velocity.y, v.velocity.z), size, v.position.y + 0.01, panel); };
  const hits = new Map<Entry, number>(), eyeRight = new THREE.Vector3(); let last = performance.now(), wall = 0;
  const frame = (dt: number, draw = true) => {
    wall += dt; const v = player.vehicle; rate += (wantRate - rate) * Math.min(1, 9 * dt); if (Math.abs(rate - wantRate) < 0.005) rate = wantRate; const paused = document.hidden;
    if (!session.replaying) { const c = v.controls; if (menu.open) Object.assign(c, { steer: 0, throttle: 0, brake: place.spawn.speed ? 0 : 0.4, handbrake: 1 }); else input.poll(c, dt); c.gear = assists.autoGears ? 1 : manualGear; Object.assign(v.assists, assists); }
    const sdt = menu.open && place.spawn.speed ? 0 : dt * rate; session.advance(sdt);
    session.entries.forEach((e, i) => effects.vehicle(`${i}:`, e.vehicle, sdt)); effects.update(sdt); if (menu.open) rig.orbitYaw += dt * 0.05; rig.update(dt, player.view, !session.replaying && input.lookBack); overlay.update(v, stage.camera.position, gripOf); stress.update(v, player.view.root, sdt);
    scenery.update(stage.renderer, stage.camera.position, wall); stage.follow(player.view.root.position); const sp = Math.hypot(v.velocity.x, v.velocity.z); stage.grade.uniforms.speed.value = rig.mode === 'chase' || rig.mode === 'close' || rig.mode === 'bonnet' ? Math.max(0, Math.min(1, (sp - 22) / 45)) : 0; stage.grade.uniforms.time.value = wall % 10;
    hud.update(v, dt); telemetry.sample(v, sdt); telemetry.draw(); if (session.versus) { if (versus.el.classList.contains('hidden')) setInstruments(); if (sdt > 0) versus.sample(session.solver, session.versusCost); versus.draw(Math.abs(v.speed) * 3.6, session.versus.kmh); } else if (!versus.el.classList.contains('hidden')) setInstruments(); if (session.replaying) { if (document.activeElement !== scrub) scrub.value = String(session.position); clock.textContent = `${session.position.toFixed(1)} / ${session.length.toFixed(1)} s`; }
    eyeRight.set(1, 0, 0).applyQuaternion(stage.camera.quaternion); sound.update(session.entries, stage.camera.position, eyeRight, rig.mode === 'driver', rate, paused || menu.open || rate < 0.01); input.rumble(0, Math.min(0.5, v.wheels.reduce((s, w) => s + w.slidePower, 0) / 60000)); if (draw) { stage.render(); effects.afterRender(); }
  };
  // Scripts drive the page through this: fixed time steps, any controls, no waiting for the clock.
  const auto = query.has('manualclock'); Object.assign(window, { game: { session, input, rig, stage, effects, menu, telemetry, overlay, stress, versus, sound, showStress, showForces, showTelemetry, trailer, tick: TICK, get player() { return player; }, get rate() { return rate; }, run: (seconds: number, controls: object | null, fps = 60) => { input.override = controls; const n = Math.round(seconds * fps); for (let i = 0; i < n; ++i) frame(1 / fps, i === n - 1); }, sim: (seconds: number, controls: object | null) => { input.override = controls; for (let i = 0; i < Math.round(seconds * 60); ++i) { input.poll(player.vehicle.controls); player.vehicle.controls.gear = 1; Object.assign(player.vehicle.assists, assists); session.advance(1 / 60); effects.vehicle('0:', player.vehicle, 1 / 60); effects.update(1 / 60); telemetry.sample(player.vehicle, 1 / 60); } rig.cut(); }, go, setCar, setReplay, setMenu, slow, versusWanted: () => !!place.versus && twins.includes(player.choice.id), lists: { cars: cars.map(c => c.id), places: places.map(p => p.id) } }, ready: true });
  document.getElementById('boot')!.remove(); if (auto) frame(1 / 60); else stage.renderer.setAnimationLoop(() => { const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); pace?.tick((now - last) / 1000); last = now; frame(dt); });
}
/** Switches the full screen on and off, where the browser can do that. */
function screenButton(kind = ''): HTMLButtonElement | null {
  const root = document.documentElement; if (!document.fullscreenEnabled || !root.requestFullscreen) return null; const b = h('button', { class: kind, 'aria-pressed': 'false', onclick: () => void (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen({ navigationUI: 'hide' })).catch(() => undefined) }, h('span', {}, 'Full screen'));
  document.addEventListener('fullscreenchange', () => b.setAttribute('aria-pressed', String(!!document.fullscreenElement))); return b;
}
main().catch(e => { console.error(e); const b = document.getElementById('boot'); if (b) b.textContent = `The proving ground could not start: ${(e as Error).message}`; });
