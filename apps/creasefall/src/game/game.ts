import { Vector3 } from 'three/webgpu';
import { AudioEngine } from '../audio/audio.ts';
import { soundFor } from '../audio/events.ts';
import { BALANCE, DT, WEAPONS } from '../config/balance.ts';
import { DEG, clamp, clamp01, lerp, smoothstep, vec, wrapAngle } from '../core/math.ts';
import { DebugOverlay } from '../debug/overlay.ts';
import { Input, PITCH_LIMIT, zoomRatio } from '../input/input.ts';
import { TouchPad, touchFirst } from '../input/touch.ts';
import { Fighters } from '../render/fighters.ts';
import { FoldsView } from '../render/folds.ts';
import { GameCamera } from '../render/gameCamera.ts';
import { ACCENTS } from '../render/palette.ts';
import { TitleLetters } from '../render/title.ts';
import { Vfx } from '../render/vfx.ts';
import { View } from '../render/view.ts';
import type { Quality } from '../render/view.ts';
import { Flames } from '../render/flames.ts';
import { Scorch } from '../render/scorch.ts';
import { YardProps, blotSize } from '../render/yardProps.ts';
import { makeYardScene } from '../render/yardScene.ts';
import type { CutTarget, FoldTarget } from '../sim/build.ts';
import type { Fighter } from '../sim/fighter.ts';
import { refoldTarget } from '../sim/folding.ts';
import { initPhysics } from '../sim/physics.ts';
import { Sim } from '../sim/sim.ts';
import { emptyCommand } from '../sim/types.ts';
import type { InputCommand, PieceKind, SimEvent } from '../sim/types.ts';
import { crosshairPoint } from '../sim/weapons.ts';
import { buildYard } from '../sim/yard.ts';
import { YardMode } from '../sim/yardMode.ts';
import { h } from '../ui/dom.ts';
import { sign } from '../ui/glyphs.ts';
import { Hud } from '../ui/hud.ts';
import { grainTile } from '../ui/icons.ts';
import { Lessons } from '../ui/lessons.ts';
import { Menus } from '../ui/menus.ts';
import { Governor } from './governor.ts';
import { loadRecords, loadSettings, saveRecords } from './settings.ts';
import type { Records, Settings } from './settings.ts';

const TITLE_YAW = -1.32;
const TITLE_CAMERA = new Vector3(8.6, 3.05, 4.9);
const TITLE_LOOK = new Vector3(-7, 4.2, 4.9);

export interface GameOptions { forceWebGL: boolean; quality: Quality | null; fixedScale: boolean }

export class Game {
  readonly settings: Settings = loadSettings();
  readonly records: Records = loadRecords();
  readonly view: View;
  readonly input: Input;
  readonly touch: TouchPad;
  readonly audio: AudioEngine;
  readonly overlay = new DebugOverlay();
  readonly hud: Hud;
  readonly menus: Menus;
  readonly lessons: Lessons;
  readonly camera = new GameCamera();
  sim!: Sim;
  mode!: YardMode;
  player!: Fighter;
  state: 'title' | 'playing' | 'paused' = 'title';

  private readonly root: HTMLElement;
  private readonly lookHint = h('div', { class: 'lookhint sheet', hidden: true }, 'Click to look around');
  private fighters!: Fighters;
  private vfx!: Vfx;
  private folds!: FoldsView;
  private props!: YardProps;
  private scorch!: Scorch;
  private flames!: Flames;
  /** Where the sheet in hand would go, and what refolding would cut. Worked out once a frame for the ghost and the HUD. */
  private ghost: FoldTarget | null = null;
  private opening: CutTarget | null = null;
  private foldedAt = -99;
  private letters!: TitleLetters;
  private governor: Governor;
  private readonly fixed: { quality: Quality | null; scale: boolean };
  private last = 0;
  private acc = 0;
  private manual = false;
  private turnIn = 0;
  private range = 999;
  private unlockedFor = 0;
  private intensity = 0;
  private times = { interval: 0, cpu: 0, sim: 0, ticks: 0 };
  private readonly commands = new Map<number, InputCommand>();
  private readonly reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly aimPoint = vec();
  /** Feeds commands instead of the keyboard; used by the automated play-through. */
  autopilot: ((tick: number) => InputCommand) | null = null;
  /** Milliseconds from page start to the first interactive frame. */
  readyAt = 0;

  constructor(canvas: HTMLCanvasElement, root: HTMLElement, o: GameOptions) {
    this.root = root;
    this.fixed = { quality: o.quality, scale: o.fixedScale };
    this.view = new View(canvas, { forceWebGL: o.forceWebGL });
    this.input = new Input(canvas, this.settings);
    this.touch = new TouchPad(root, this.input, this.settings);
    this.touch.onPause = () => this.pause();
    this.audio = new AudioEngine(this.settings);
    this.hud = new Hud(this.settings, this.records);
    this.lessons = new Lessons(this.settings, this.records);
    this.menus = new Menus(this.settings, this.records, this.input, {
      play: () => this.play(), resume: () => this.resume(), quit: () => this.toTitle(),
      resetLessons: () => { this.settings.lessons = true; this.lessons.reset(); },
      changed: (k) => this.changed(k),
      sound: (k) => this.audio.play(k === 'move' ? 'uiMove' : k === 'press' ? 'uiPress' : 'uiPage', { bus: 'interface', important: true }),
    });
    this.governor = new Governor(this.startQuality(), this.settings.quality === 'auto' && !o.quality, this.settings.dynamicResolution && !o.fixedScale);
    root.append(this.touch.root, this.hud.root, this.touch.buttons, this.lessons.root, this.lookHint, this.menus.root, this.overlay.root,
      h('div', { class: 'sideways', role: 'alert' }, sign('turn'), h('p', {}, 'Turn your phone sideways to play.')));
  }

  private startQuality(): Quality {
    if (this.fixed.quality) return this.fixed.quality;
    // Phones start low and are raised in the menu once they have shown they can take it.
    return this.settings.quality === 'auto' ? (touchFirst() ? 'low' : 'medium') : this.settings.quality;
  }

  async load(): Promise<void> {
    await Promise.all([this.view.init(), initPhysics(), document.fonts.load('20px "Creasefall Fold"')]);
    const level = buildYard();
    this.mode = new YardMode();
    this.sim = new Sim((Math.random() * 1e9) | 0, level, this.mode);
    this.player = this.mode.player;
    const { scene, paper } = this.view;
    this.scorch = new Scorch(this.sim.fire);
    this.flames = new Flames(paper, 1800);
    scene.add(makeYardScene(level, paper, this.scorch));
    this.fighters = new Fighters(paper, 100);
    this.vfx = new Vfx(paper);
    this.folds = new FoldsView(paper, 512);
    this.props = new YardProps(paper);
    this.letters = new TitleLetters(paper);
    scene.add(this.fighters.group, this.vfx.group, this.folds.group, this.props.group, this.letters.group, this.flames.mesh);
    this.root.style.setProperty('--grain', `url(${grainTile(paper.grain)})`);
    document.documentElement.style.setProperty('--grain', `url(${grainTile(paper.grain)})`);
    this.view.setQuality(this.governor.quality);
    this.applyLook();

    this.input.onPause = () => { if (this.state === 'playing') this.pause(); else this.menus.back(); };
    this.input.onDebug = () => this.overlay.toggle();
    this.input.onDevice = () => {
      this.lessons.render(this.input.device);
      this.root.classList.toggle('by-touch', this.input.device === 'touch');
    };
    this.input.onMenu = (b) => { this.audio.unlock(); this.menus.pad(b); };
    const unlock = (): void => this.audio.unlock();
    addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);
    addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      this.audio.hold(document.hidden);
      if (document.hidden && this.state === 'playing') this.pause();
      this.governor.pause(0.6);
    });
    this.reducedQuery.addEventListener('change', () => this.applyLook());
    this.resize();

    this.toTitle();
    this.warm();
    this.last = performance.now();
    this.view.renderer.setAnimationLoop(() => this.frame());
  }

  /** Draws one of everything out of sight, so the first shot does not wait for a shader. */
  private warm(): void {
    this.fighters.warm();
    this.vfx.warm();
    this.folds.warm();
    this.flames.warm();
    this.view.render();
  }

  private resize(): void {
    this.view.resize(innerWidth, innerHeight);
    this.governor.pause(0.4);
    if (touchFirst() && innerHeight > innerWidth) this.pause();
  }

  /** Phones give the page the whole screen, held sideways, where they allow it. */
  private fillScreen(): void {
    if (this.input.device !== 'touch' || document.fullscreenElement) return;
    void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })
      .then(() => (screen.orientation as unknown as { lock?(o: string): Promise<void> }).lock?.('landscape'))
      .catch(() => { /* not offered here, and the game plays without it */ });
  }

  private get calm(): boolean { return this.settings.motion === 'reduced' || (this.settings.motion === 'system' && this.reducedQuery.matches); }

  private applyLook(): void {
    const a = ACCENTS[this.settings.colours], css = document.documentElement.style;
    css.setProperty('--danger', a.danger); css.setProperty('--laminate', a.laminate);
    css.setProperty('--touch', String(this.settings.touchSize));
    this.vfx?.setAccents(a);
    this.folds?.setAccents(a);
    this.root.classList.toggle('calm', this.calm);
  }

  private changed(key: keyof Settings): void {
    if (['master', 'effects', 'music', 'ambience', 'interfaceVolume'].includes(key)) this.audio.applyVolumes();
    if (key === 'colours' || key === 'motion' || key === 'touchSize') this.applyLook();
    if (key === 'lessons' || key === 'bindings') this.lessons.render(this.input.device);
    if (key === 'damageNumbers' && !this.settings.damageNumbers) this.hud.hideNumbers();
    if (key === 'quality' || key === 'dynamicResolution') {
      this.governor = new Governor(this.startQuality(), this.settings.quality === 'auto' && !this.fixed.quality, this.settings.dynamicResolution && !this.fixed.scale);
      this.view.setQuality(this.governor.quality);
      this.view.setDynamicScale(1);
    }
  }

  // ---------------------------------------------------------------- states

  private setState(s: Game['state']): void {
    this.state = s;
    this.root.classList.toggle('playing', s !== 'title');
    this.root.classList.toggle('held', s === 'paused');
  }

  private toTitle(): void {
    this.input.stop();
    const { spawn } = this.sim.level;
    this.mode.reset(this.sim);
    this.player.restore();
    this.player.place(spawn.x, spawn.y, spawn.z, spawn.yaw);
    this.player.yaw = this.player.prevYaw = TITLE_YAW;
    this.sim.drain();
    this.letters.stand();
    this.setState('title');
    this.menus.open('title');
  }

  play(): void {
    this.audio.unlock();
    this.audio.play('glideOpen', { bus: 'interface', gain: 0.7 });
    this.menus.close();
    this.setState('playing');
    this.letters.drop();
    this.camera.snap();
    this.camera.sweepFrom(this.view.camera, this.calm ? 0.05 : 0.95);
    // The fighter turns to face the range while the camera swings in behind.
    this.turnIn = wrapAngle(this.sim.level.spawn.yaw - this.player.yaw);
    this.lessons.render(this.input.device);
    this.input.start();
    this.fillScreen();
  }

  pause(): void {
    if (this.state !== 'playing') return;
    this.setState('paused');
    this.input.stop();
    this.touch.reset();
    this.menus.open('pause');
  }

  resume(): void {
    if (this.state !== 'paused') return;
    this.menus.close();
    this.setState('playing');
    this.input.start();
    this.fillScreen();
    this.last = performance.now();
  }

  // ---------------------------------------------------------------- loop

  private tick(): void {
    const cmd = this.state !== 'playing' ? emptyCommand() : this.autopilot ? this.autopilot(this.sim.tick) : this.input.take();
    if (this.turnIn !== 0) {
      const step = clamp(this.turnIn, -0.055, 0.055);
      cmd.lookYaw += step;
      this.turnIn = Math.abs(this.turnIn - step) < 1e-4 ? 0 : this.turnIn - step;
    }
    this.commands.set(this.player.id, cmd);
    this.sim.step(this.commands);
    for (const ev of this.sim.drain()) this.present(ev);
  }

  private present(ev: SimEvent): void {
    const { sim, player } = this;
    this.fighters.handle(ev, sim);
    this.vfx.handle(ev, sim, this.fighters);
    this.folds.handle(ev, sim, this.player);
    if (this.state === 'title') return;
    soundFor(ev, sim, this.audio, player.id, this.mode.drill.streak);
    this.lessons.handle(ev, player);
    // Records change after the slip has compared the new result with the old one.
    this.hud.handle(ev, sim, player.id);
    switch (ev.type) {
      case 'shot': if (ev.fighter === player.id) this.camera.kick(ev.weapon === 'punch' ? 1.7 : ev.weapon === 'wax' ? 1.4 : ev.weapon === 'compass' ? 1.2 : 0.24); break;
      case 'explosion': this.camera.shake(clamp01(1.05 - Math.hypot(ev.point.x - player.pos.x, ev.point.y - player.pos.y, ev.point.z - player.pos.z) / 22) * 0.85); break;
      case 'damage': if (ev.target === player.id && ev.cause !== 'ink') this.camera.shake(ev.cause === 'fire' ? 0.08 : 0.22 + ev.amount / 160); break;
      case 'land': if (ev.fighter === player.id && ev.speed > 11) this.camera.shake(clamp01((ev.speed - 9) / 22) * 0.6); break;
      case 'refold': if (ev.fighter === player.id) { this.camera.snap(); this.input.pendingYaw = this.input.pendingPitch = 0; } break;
      case 'drill': if (ev.phase === 'end' && ev.score > this.records.drill) { this.records.drill = ev.score; saveRecords(this.records); } break;
      case 'course': if (ev.phase === 'end' && (this.records.course === 0 || ev.time < this.records.course)) { this.records.course = ev.time; saveRecords(this.records); } break;
      case 'fold': if (ev.fighter === this.player.id) this.foldedAt = this.sim.tick; break;
      case 'climb': if (ev.phase === 'end' && (this.records.climb === 0 || ev.time < this.records.climb)) { this.records.climb = ev.time; saveRecords(this.records); } break;
    }
  }

  /**
   * Stops the clock and lets a test move time itself: exact 60 Hz frames, drawn only when asked.
   * Everything else, from key presses to the page, runs as it does in play.
   */
  advance(frames: number, show = false): void {
    if (!this.manual) { this.manual = true; this.view.renderer.setAnimationLoop(null); this.acc = 0; }
    for (let i = 0; i < frames; i++) this.frame(1 / 60, false);
    if (show) this.frame(1 / 60, true);
  }

  private frame(fixed = 0, show = true): void {
    const start = performance.now();
    const interval = fixed || (start - this.last) / 1000;
    this.last = start;
    // A long stall is dropped, not replayed.
    const dt = Math.min(interval, 0.1);
    this.input.poll(dt);

    let ticks = 0, simMs = 0;
    const pressed = this.input.urgent && this.state === 'playing' ? this.input.pressedAt : 0;
    if (this.state !== 'paused') {
      this.acc += dt;
      const t0 = performance.now();
      while (this.acc >= DT) { this.tick(); this.acc -= DT; ticks++; }
      // A press never waits for the clock: its tick runs now and the clock catches up after.
      if (this.input.urgent && this.state === 'playing' && this.acc >= 0) { this.tick(); this.acc -= DT; ticks++; }
      simMs = performance.now() - t0;
    }
    const alpha = clamp(this.acc / DT, -1, 1);
    this.draw(alpha, this.state === 'paused' ? 0 : dt, show);

    if (pressed > 0 && ticks > 0) this.overlay.press(performance.now() - pressed);
    const t = this.times;
    t.interval = interval; t.cpu = performance.now() - start; t.sim = simMs; t.ticks = ticks;
    this.overlay.update(t, this.view.stats(), this.governor.quality, this.sim, this.player, this.audio.state.voices);
    if (!document.hidden && !this.manual) {
      const change = this.governor.frame(interval, this.state !== 'playing');
      if (change) {
        if (change.quality !== this.quality) { this.quality = change.quality; this.view.setQuality(change.quality); }
        this.view.setDynamicScale(change.scale);
      }
    }
    if (this.readyAt === 0) { this.readyAt = performance.now(); (globalThis as Record<string, unknown>).creasefallReady = true; }
  }

  private quality: Quality = 'medium';

  private draw(alpha: number, dt: number, show: boolean): void {
    const { sim, player: f, view, input } = this;
    const cam = view.camera;
    // Look movement shows at once. Only the recoil part of the last tick is eased in.
    const still = 1 - clamp01(alpha);
    const kickYaw = f.yaw - f.prevYaw - f.command.lookYaw, kickPitch = f.pitch - f.prevPitch - f.command.lookPitch;
    const live = this.state === 'playing' && f.alive;
    const yaw = f.yaw - (Math.abs(kickYaw) < 0.3 ? kickYaw * still : 0) + (live ? input.pendingYaw : 0);
    const pitch = clamp(f.pitch - (Math.abs(kickPitch) < 0.3 ? kickPitch * still : 0) + (live ? input.pendingPitch : 0), -PITCH_LIMIT, PITCH_LIMIT);

    if (this.state === 'title') {
      const t = performance.now() / 1000;
      cam.position.copy(TITLE_CAMERA);
      if (!this.calm) { cam.position.y += Math.sin(t * 0.31) * 0.12; cam.position.z += Math.sin(t * 0.23) * 0.35; }
      cam.lookAt(TITLE_LOOK);
      // The word fits the width of the window, whatever its shape.
      view.setFov(clamp((2 * Math.atan(0.9 / cam.aspect)) / DEG, 30, 75));
    } else {
      this.camera.update(cam, sim.physics, f, alpha, dt, yaw, pitch, { fov: this.settings.fov, shake: this.settings.shake, calm: this.calm });
      view.setFov(this.camera.fov);
    }
    cam.updateMatrixWorld();

    this.fighters.update(sim, alpha, dt, cam, { id: f.id, yaw, pitch, hidden: this.camera.scope > 0.35 ? 1 : 0 });
    const ready = this.state !== 'title' && f.alive && f.motion !== 'glide' && f.motion !== 'mantle';
    this.ghost = ready && f.folding >= 0 ? sim.folds.target(f, f.folding as PieceKind) : null;
    // On the move with a sheet in hand the outline would only be in the way. The key works all the same.
    const busy = f.folding >= 0 && (sim.tick - this.foldedAt < 24 || Math.hypot(f.vel.x, f.vel.z) > 2.5);
    this.opening = ready && f.ads < 0.3 && (!busy || f.refoldPiece >= 0) ? refoldTarget(sim, f) : null;
    this.vfx.update(sim, alpha, dt, this.fighters, f, (streaks) => {
      if (this.opening) this.folds.outline(this.opening.piece, this.opening.cut, cam.position, streaks, f.folding >= 0 || f.refoldPiece >= 0 ? 0.95 : 0.6);
    });
    this.folds.update(sim, alpha, dt, this.ghost);
    this.touch.show(f.folding >= 0, this.opening !== null, f.tool);
    this.props.update(sim, this.mode, f, alpha, dt);
    this.letters.update(dt);
    this.scorch.update(sim, dt);
    this.flames.update(sim, alpha, dt, this.vfx.puffs, cam.position);
    this.ink(alpha);
    view.paper.wind.value.set(sim.wind.x, sim.wind.z);
    view.paper.breeze.value = (view.paper.breeze.value + dt * Math.hypot(sim.wind.x, sim.wind.z) * 0.9) % (Math.PI * 2);
    view.paper.eye.value.copy(cam.position);
    if (this.state === 'title') view.paper.focus.value.set(0, -999, 0);
    else view.paper.focus.value.set(lerp(f.prevPos.x, f.pos.x, alpha), lerp(f.prevPos.y, f.pos.y, alpha) + f.height * 0.55, lerp(f.prevPos.z, f.pos.z, alpha));
    view.backdrop.update(dt, sim.wind);

    if (this.state !== 'title') {
      const w = f.weapon, spec = w ? WEAPONS[w.id] : null;
      const hit = crosshairPoint(sim, f, this.camera.rig, this.aimPoint);
      this.range = hit.distance;
      const ads = clamp01(f.ads);
      input.setLook({
        ads: spec?.scoped ? this.camera.scope : smoothstep(0, 1, ads),
        zoom: spec ? zoomRatio(BALANCE.camera.fov, spec.adsFov) : 1,
        friction: this.settings.aimSlowdown && hit.fighter && hit.distance < 90 ? lerp(0.62, 0.5, ads) : 1,
      });
      input.idle = f.folding < 0 && sim.nearestInteractable(f) === null;
      input.onTarget = f.folding < 0 && hit.fighter !== null && f.alive && (spec !== null && hit.distance < spec.falloff.end);
      this.hud.update({
        sim, mode: this.mode, f, alpha, dt, camera: cam, yaw, pitch, fov: cam.fov, scope: this.camera.scope,
        width: innerWidth, height: innerHeight, device: input.device, range: this.range, opening: this.opening,
      });
      if (this.state === 'playing') this.lessons.update(f, dt);
      this.unlockedFor = this.state === 'playing' && input.device === 'keys' && !input.locked && !this.autopilot ? this.unlockedFor + dt : 0;
      this.lookHint.hidden = this.unlockedFor < 0.6;
    } else this.lookHint.hidden = true;

    this.listen(cam.position, yaw, pitch, dt);
    if (show) view.render();
  }

  /** Where the ink stands, what it has just left, and the circles held dry. */
  private ink(alpha: number): void {
    const { ink, tick } = this.sim, { paper } = this.view;
    const level = lerp(ink.prev, ink.level, alpha);
    paper.inkLevel.value = level;
    paper.tideMark.value.set(ink.peak, ink.peak > level + 0.03 ? clamp01(1.25 * (1 - ((tick - ink.peakTick) * DT) / BALANCE.wet.grassDry)) : 0);
    paper.blots.forEach((u, i) => {
      const b = ink.blots[i];
      if (b && level < b.y + BALANCE.blotter.height) u.value.set(b.x, b.z, blotSize(b.left) * BALANCE.blotter.radius); else u.value.z = -9;
    });
  }

  private listen(at: Vector3, yaw: number, pitch: number, dt: number): void {
    const { sim, player: f } = this;
    const c = Math.cos(pitch);
    this.audio.listen(at, { x: -Math.sin(yaw) * c, y: Math.sin(pitch), z: -Math.cos(yaw) * c });
    // Music leans in while something is happening.
    const busy = this.mode.drill.running ? 0.62 : this.mode.course.running || this.mode.climb.running ? 0.72 : f.sinceHurt < 6 ? 0.55 : f.sinceShot < 5 ? 0.36 : 0.2;
    this.intensity = lerp(this.intensity, this.state === 'playing' ? busy : 0.1, 1 - Math.exp(-dt * 0.8));
    this.audio.update({
      wind: Math.hypot(sim.wind.x, sim.wind.z), shore: Math.max(clamp01(Math.hypot(f.pos.x / 60, (f.pos.z + 19) / 80)), clamp01(1 - (f.pos.y - sim.ink.level) / 1.6)),
      speed: Math.hypot(f.vel.x, f.vel.y, f.vel.z), gliding: f.motion === 'glide', intensity: this.intensity, playing: this.state === 'playing', fire: this.flames.heard(at),
    });
  }

  /** Numbers for the automated play-through. */
  report(): Record<string, unknown> {
    return { ...this.times, ...this.view.stats(), state: this.state, quality: this.governor.quality, latency: [...this.overlay.latency], readyAt: this.readyAt, audio: this.audio.state };
  }
}
