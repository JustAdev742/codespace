import { Vector3 } from 'three/webgpu';
import { AudioEngine } from '../audio/audio.ts';
import { soundFor } from '../audio/events.ts';
import { BALANCE, DT, WEAPONS } from '../config/balance.ts';
import { DEG, clamp, clamp01, lerp, lerpAngle, smoothstep, vec } from '../core/math.ts';
import { DebugOverlay } from '../debug/overlay.ts';
import { Input, PITCH_LIMIT, zoomRatio } from '../input/input.ts';
import { TouchPad, touchFirst } from '../input/touch.ts';
import { FieldProps, blotSize } from '../render/fieldProps.ts';
import { Fighters } from '../render/fighters.ts';
import { FoldsView } from '../render/folds.ts';
import { GameCamera } from '../render/gameCamera.ts';
import { hourOf } from '../render/light.ts';
import { placeAt } from '../sim/island/plan.ts';
import { PlaceSounds } from '../audio/places.ts';
import { VictoryCamera } from '../render/victoryCamera.ts';
import { ReplayCamera } from '../render/replayCamera.ts';
import { ACCENTS, hex } from '../render/palette.ts';
import type { Setting } from '../render/sky.ts';
import { Vfx } from '../render/vfx.ts';
import { View } from '../render/view.ts';
import type { Quality } from '../render/view.ts';
import { Flames } from '../render/flames.ts';
import { levelFor, makeWorld } from '../render/worlds.ts';
import type { World } from '../render/worlds.ts';
import { YardProps } from '../render/yardProps.ts';
import { Show, tally } from '../replay/show.ts';
import type { Ending } from '../replay/show.ts';
import { Tape } from '../replay/tape.ts';
import type { CutTarget, FoldTarget } from '../sim/build.ts';
import type { Fighter } from '../sim/fighter.ts';
import { refoldTarget } from '../sim/folding.ts';
import { MatchMode } from '../sim/matchMode.ts';
import { initPhysics } from '../sim/physics.ts';
import { Sim } from '../sim/sim.ts';
import { emptyCommand } from '../sim/types.ts';
import { Nav } from '../sim/bots/nav.ts';
import type { InputCommand, Level, PieceKind, SimEvent } from '../sim/types.ts';
import { crosshairPoint } from '../sim/weapons.ts';
import { YardMode } from '../sim/yardMode.ts';
import { Diary, collect, nearest } from '../looks/looks.ts';
import type { LookItem } from '../looks/looks.ts';
import { worn } from '../render/fighterModel.ts';
import { h } from '../ui/dom.ts';
import { sign } from '../ui/glyphs.ts';
import { Hud } from '../ui/hud.ts';
import { grainTile } from '../ui/icons.ts';
import { Lessons } from '../ui/lessons.ts';
import { MapSheet } from '../ui/map.ts';
import { Menus } from '../ui/menus.ts';
import { ReplaySheet } from '../ui/replaySheet.ts';
import { replayText, resultOf } from '../ui/result.ts';
import { Fitting } from './fitting.ts';
import { Governor } from './governor.ts';
import { loadRecords, loadSettings, saveRecords } from './settings.ts';
import type { Records, Settings } from './settings.ts';

/** Seconds the camera takes from the title screen up to the lamp, and down again to whoever is being watched. */
const RISE = 1.5;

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
  /** One of the two is set: what is being played right now. */
  match: MatchMode | null = null;
  yard: YardMode | null = null;
  player!: Fighter;
  /** `replay`: the clock stands still while the last seconds are shown again. `result`: the sheet with the outcome is up. */
  state: 'title' | 'playing' | 'paused' | 'replay' | 'result' = 'title';
  readonly map: MapSheet;

  private readonly root: HTMLElement;
  private readonly lookHint = h('div', { class: 'lookhint sheet', hidden: true }, 'Click to look around');
  private fighters!: Fighters;
  private vfx!: Vfx;
  private folds!: FoldsView;
  private props!: YardProps;
  private field!: FieldProps;
  private world!: World;
  private readonly worlds = new Map<Setting, World>();
  private island!: Level;
  private flames!: Flames;
  /** Where the sheet in hand would go, and what refolding would cut. Worked out once a frame for the ghost and the HUD. */
  private ghost: FoldTarget | null = null;
  private opening: CutTarget | null = null;
  private foldedAt = -99;
  /** Seconds until the result comes up, once the player's part in a match is over. */
  private ending = -1;
  /** The last seconds of play, and the ending on it that can be shown. */
  readonly tape = new Tape();
  ended: Ending | null = null;
  private endedAt = 0;
  show: Show | null = null;
  private showSheet: ReplaySheet | null = null;
  private readonly lookBack = new ReplayCamera();
  /** Where the game goes on once the replay is over. */
  private then: 'result' | 'back' | 'yard' = 'result';
  /** The figure beside the album, while that is open. */
  fitting: Fitting | null = null;
  private readonly diary = new Diary(this.records.life);
  /** Looks earned since the match began. */
  private earned: LookItem[] = [];
  /** Whoever the camera follows behind the result sheet. */
  private watched: Fighter | null = null;
  private governor: Governor;
  private readonly fixed: { quality: Quality | null; scale: boolean };
  private last = 0;
  private acc = 0;
  private manual = false;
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
    this.map = new MapSheet();
    this.hud = new Hud(this.settings, this.records, this.map);
    this.hud.hooks = { stamped: () => this.audio.play('uiPage', { bus: 'interface', important: true }) };
    this.lessons = new Lessons(this.settings, this.records);
    this.menus = new Menus(this.settings, this.records, this.input, {
      match: () => this.playMatch(), yard: () => this.playYard(), resume: () => this.resume(), quit: () => this.toTitle(),
      resetLessons: () => { this.settings.lessons = true; this.lessons.reset(); },
      changed: (k) => this.changed(k),
      map: () => (this.match ? this.map.page(this.match, this.sim, this.player, this.player.yaw) : null),
      fit: (look, kind) => {
        worn.look = look ?? this.records.look;
        if (!look) { this.fitting = null; this.hour = -1; this.wipe(); this.camera.snap(); return; }
        if (!this.fitting) { this.wipe(); this.hour = -1; this.fitting = new Fitting(this.sim, this.player); }
        this.fitting.kind = kind;
      },
      spin: (by) => { if (this.fitting) this.fitting.turn += by * 0.011; },
      skip: () => this.skipShow(), again: () => this.startShow('back'),
      sound: (k) => this.audio.play(k === 'move' ? 'uiMove' : k === 'press' ? 'uiPress' : 'uiPage', { bus: 'interface', important: true }),
    });
    this.governor = new Governor(this.startQuality(), this.settings.quality === 'auto' && !o.quality, this.settings.dynamicResolution && !o.fixedScale);
    this.hud.lesson = this.lessons.root;
    root.append(this.touch.root, this.hud.root, this.touch.buttons, this.lessons.root, this.lookHint, this.menus.root, this.overlay.root,
      h('div', { class: 'sideways', role: 'alert' }, sign('turn'), h('p', {}, 'Turn your phone sideways to play.')));
  }

  private startQuality(): Quality {
    if (this.fixed.quality) return this.fixed.quality;
    // Phones start low and are raised in the menu once they have shown they can take it.
    return this.settings.quality === 'auto' ? (touchFirst() ? 'low' : 'medium') : this.settings.quality;
  }

  async load(): Promise<void> {
    const parts = Promise.all([this.view.init(), initPhysics(), document.fonts.load('20px "Creasefall Fold"')]);
    // The browser fetches and compiles those on other threads. The island is folded meanwhile.
    await new Promise((done) => setTimeout(done));
    this.island = levelFor('island');
    Nav.of(this.island);
    await parts;
    const { scene, paper } = this.view;
    this.flames = new Flames(paper, 1800);
    this.fighters = new Fighters(paper, 110);
    this.vfx = new Vfx(paper);
    this.folds = new FoldsView(paper, 960);
    this.props = new YardProps(paper);
    this.field = new FieldProps(paper);
    scene.add(this.fighters.group, this.vfx.group, this.folds.group, this.props.group, this.field.group, this.flames.mesh);
    document.documentElement.style.setProperty('--grain', `url(${grainTile(paper.grain)})`);
    this.view.setQuality(this.governor.quality);
    this.applyLook();

    this.input.onPause = () => { if (this.state === 'playing') this.pause(); else this.menus.back(); };
    this.input.onDebug = () => this.overlay.toggle();
    this.input.onMap = () => { if (!this.match || this.state !== 'playing') return; this.map.toggle(); this.audio.play('uiPage', { bus: 'interface' }); this.lessons.did('map'); };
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
    await this.warm();
    this.last = performance.now();
    this.view.renderer.setAnimationLoop(() => this.frame());
    // The title does not show the map, so it is drawn once the menu is up.
    setTimeout(() => this.map.engrave(this.island), 400);
  }

  /** Draws one of everything out of sight, so the first shot does not wait for a shader. */
  private async warm(): Promise<void> {
    this.fighters.warm();
    this.vfx.warm();
    this.folds.warm();
    this.flames.warm();
    this.field.warm();
    await this.view.compile();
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
    this.field?.setLaminate(hex(a.laminate));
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
    this.root.classList.toggle('playing', s === 'playing' || s === 'paused');
    this.root.classList.toggle('held', s === 'paused');
  }

  /** Starts a new simulation in one of the two places. The place itself is drawn once and kept. */
  private enter(setting: Setting, mode: MatchMode | YardMode): void {
    this.sim?.physics.dispose();
    let world = this.worlds.get(setting);
    const level = world?.level ?? (setting === 'island' ? this.island : levelFor(setting)), { paper, scene } = this.view;
    this.match = mode instanceof MatchMode ? mode : null;
    this.yard = mode instanceof YardMode ? mode : null;
    this.sim = new Sim((Math.random() * 1e9) | 0, level, mode);
    if (world) world.scorch.reset();
    else {
      world = makeWorld(setting, level, paper, this.sim);
      this.worlds.set(setting, world);
      scene.add(world.group);
    }
    for (const w of this.worlds.values()) w.group.visible = w === world;
    this.world = world;
    this.props.group.visible = setting === 'yard';
    paper.air.value = world.air;
    this.player = mode.player;
    this.ending = -1;
    this.watched = null;
    this.show = null; this.showSheet = null; this.ended = null; this.earned = []; this.since = -1;
    this.root.classList.remove('triumph');
    worn.look = this.records.look;
    this.tape.clear();
    this.audio.tempo = 1;
    this.commands.clear();
    this.fighters.clear(); this.vfx.clear(); this.folds.clear(); this.flames.clear(); this.field.clear();
    this.hud.clear();
    if (this.match && !this.match.options.watch) this.map.begin(level);
    this.sim.drain();
  }

  /** The title screen looks over the lagoon while a handful of others play a match of their own. */
  private toTitle(): void {
    this.input.stop();
    if (this.sim) saveRecords(this.records);
    this.enter('island', new MatchMode({ bots: BALANCE.match.extras, difficulty: 'even', watch: true }));
    this.world.letters?.stand();
    this.setState('title');
    this.menus.open('title');
  }

  /** From the menu, or from the end of the last match, to the top of the lighthouse. */
  playMatch(): void {
    this.audio.unlock();
    this.audio.play('glideOpen', { bus: 'interface', gain: 0.7 });
    this.enter('island', new MatchMode({ bots: BALANCE.match.bots, difficulty: this.settings.difficulty }));
    this.world.letters?.drop();
    this.begin(this.calm ? 0.05 : RISE);
  }

  playYard(): void {
    this.audio.unlock();
    this.audio.play('glideOpen', { bus: 'interface', gain: 0.7 });
    this.enter('yard', new YardMode());
    this.view.camera.position.set(this.player.pos.x + 9, 6, this.player.pos.z + 6);
    this.begin(this.calm ? 0.05 : 0.95);
  }

  private begin(sweep: number): void {
    this.menus.close();
    this.setState('playing');
    this.camera.snap();
    this.camera.sweepFrom(this.view.camera, sweep);
    this.lessons.use(this.match ? 'match' : 'yard');
    this.lessons.render(this.input.device);
    this.input.start();
    this.fillScreen();
    this.last = performance.now();
  }

  /** Shows the ending on tape once more, then goes on to wherever it was called from. */
  private startShow(then: 'result' | 'back' | 'yard'): void {
    if (!this.ended || this.tape.empty) { if (then === 'result') this.showResult(); return; }
    this.input.stop();
    this.touch.reset();
    this.map.close();
    this.then = then;
    const show = this.show = new Show(this.tape, this.sim, this.ended);
    this.showSheet = new ReplaySheet(show, replayText(this.sim, this.player, this.ended), {
      skip: () => this.skipShow(),
      turn: () => { show.side = show.side === 'theirs' ? 'mine' : 'theirs'; this.lookBack.reset(); this.camera.snap(); },
    });
    this.wipe();
    this.lookBack.reset();
    this.camera.snap();
    this.menus.replay = this.showSheet.root;
    this.setState('replay');
    this.menus.open('replay');
    this.audio.play('rewind', { bus: 'interface', important: true });
  }

  /** Bodies, scraps and folded pieces start afresh, because time has jumped. */
  private wipe(): void { this.fighters.clear(); this.vfx.clear(); this.folds.clear(); this.flames.clear(); this.field.clear(); }

  /** A press that was still meant for the fight does not count. */
  private skipShow(): void { if (this.show && this.show.age >= BALANCE.replay.deaf) this.endShow(); }

  private endShow(): void {
    this.show = null; this.showSheet = null;
    this.audio.tempo = 1;
    this.wipe();
    if (this.then === 'yard') {
      this.yard!.hurry();
      this.menus.close();
      this.setState('playing');
      this.camera.snap();
      this.input.start();
      this.last = performance.now();
    } else if (this.then === 'back') { this.setState('result'); this.menus.open('result'); this.watched = null; this.follow(); } else this.showResult();
  }

  /** The player's part is over: the outcome, while the camera follows whoever is left. */
  private showResult(): void {
    const match = this.match!;
    this.input.stop();
    this.touch.reset();
    this.map.close();
    this.menus.result = resultOf(match, this.sim, this.records, this.ended && this.player.report ? tally(this.tape.hits(this.player.id), this.player.report.by) : null);
    this.menus.result.replay = this.ended !== null && !this.tape.empty;
    this.stamps();
    this.menus.result.stamps = this.earned;
    this.menus.result.next = nearest(this.records.album, this.records, 2);
    saveRecords(this.records);
    this.setState('result');
    this.menus.open('result');
    this.follow();
  }

  /** Enters what has been earned since last time and tells of it when there is a quiet moment. */
  private stamps(): void {
    const fresh = collect(this.records.album, this.records);
    if (!fresh.length) return;
    this.earned.push(...fresh);
    saveRecords(this.records);
    if (this.state === 'playing') for (const i of fresh) this.hud.stamp(i);
  }

  private follow(): void {
    const match = this.match!, by = this.player.report ? this.sim.fighters[this.player.report.by] : undefined;
    const next = this.player.alive ? this.player : by && by.alive && by !== this.player ? by : match.field.find((f) => f.alive) ?? this.player;
    if (next === this.watched) return;
    this.watched = next;
    if (this.match) this.match.watching = next?.id ?? -1;
    this.camera.snap();
    this.camera.sweepFrom(this.view.camera, this.calm ? 0.05 : 1.2);
  }

  pause(): void {
    if (this.state !== 'playing') return;
    this.setState('paused');
    this.input.stop();
    this.touch.reset();
    this.map.close();
    this.menus.open('pause');
    if (this.match && this.input.device === 'pad') this.lessons.did('map');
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
    const cmd = this.state !== 'playing' || this.since >= 0 ? emptyCommand() : this.autopilot ? this.autopilot(this.sim.tick) : this.input.take();
    this.commands.set(this.player.id, cmd);
    this.sim.step(this.commands);
    const events = this.sim.drain();
    if (this.state === 'playing' && (!this.ended || this.sim.tick - this.endedAt < (BALANCE.replay.after + 0.1) / DT)) this.tape.record(this.sim, events);
    for (const ev of events) { if (this.state === 'playing' && this.match) this.diary.handle(ev, this.sim, this.player); this.present(ev); }
    if (this.state === 'playing') { if (this.match) this.diary.tick(this.sim, this.match); if (this.sim.tick % 30 === 0) this.stamps(); }
    if (this.ending > 0 && this.yard) { this.ending -= DT; if (this.ending <= 0) this.startShow('yard'); }
    const { match } = this;
    if (!match) return;
    // Before the ink can reach the title screen, the match behind it starts afresh.
    if (this.state === 'title' && (match.over || match.flood.stage !== 'calm')) { this.toTitle(); return; }
    if (this.state === 'result' && this.watched && !this.watched.alive && match.left > 0) this.follow();
    if (this.ending > 0) { this.ending -= DT; if (this.ending <= 0) { if (this.ended && !this.player.alive && this.settings.replay) this.startShow('result'); else this.showResult(); } }
  }

  private present(ev: SimEvent): void {
    const { sim, player } = this;
    this.fighters.handle(ev, sim);
    this.vfx.handle(ev, sim, this.fighters, this.view.camera.position);
    this.folds.handle(ev, sim, this.player);
    if (this.state === 'title') return;
    soundFor(ev, sim, this.audio, this.watched?.id ?? player.id, this.yard?.drill.streak ?? 0);
    if (this.state === 'result') return;
    this.lessons.handle(ev, player);
    // Records change after the slip has compared the new result with the old one.
    this.hud.handle(ev, sim, player.id);
    switch (ev.type) {
      case 'shot': if (ev.fighter === player.id) this.camera.kick(ev.weapon === 'punch' ? 1.7 : ev.weapon === 'wax' ? 1.4 : ev.weapon === 'compass' ? 1.2 : 0.24); break;
      case 'explosion': this.camera.shake(clamp01(1.05 - Math.hypot(ev.point.x - player.pos.x, ev.point.y - player.pos.y, ev.point.z - player.pos.z) / 22) * 0.85); break;
      case 'damage':
        if (ev.target === player.id && ev.cause !== 'ink') this.camera.shake(ev.cause === 'fire' ? 0.08 : 0.22 + ev.amount / 160);
        if (ev.target === player.id && ev.defeated && this.yard && this.settings.replay) { this.finish({ target: player.id, by: ev.source, cause: ev.cause }); this.ending = BALANCE.replay.wait; }
        break;
      case 'land': if (ev.fighter === player.id && ev.speed > 11) this.camera.shake(clamp01((ev.speed - 9) / 22) * 0.6); break;
      case 'launch': if (ev.fighter === player.id) { this.camera.snap(); this.camera.sweepFrom(this.view.camera, this.calm ? 0.05 : 0.5); this.camera.shake(0.25); } break;
      case 'spring': if (ev.fighter === player.id) this.camera.kick(2.4); break;
      case 'out':
        if (ev.left === 2 && player.alive) this.audio.sting('last');
        if (ev.fighter === player.id) { this.audio.sting('lose'); this.finish({ target: player.id, by: ev.by, cause: ev.cause }); this.ending = this.settings.replay ? BALANCE.replay.wait : BALANCE.match.defeat; } else if (ev.by === player.id && ev.left <= 1) this.finish({ target: ev.fighter, by: ev.by, cause: ev.cause });
        break;
      case 'over': if (ev.winner === player.id) { this.ending = BALANCE.match.victory; this.since = 0; this.podium.begin(player.yaw); this.fighters.anim(player.id).cheer = 0; this.audio.sting('win'); this.root.classList.add('triumph'); this.map.close(); this.input.stop(); } else if (this.ending < 0 && player.alive) this.ending = BALANCE.match.defeat; break;
      case 'refold': if (ev.fighter === player.id) { this.ended = null; this.ending = -1; this.tape.clear(); this.camera.snap(); this.input.pendingYaw = this.input.pendingPitch = 0; } break;
      case 'drill': if (ev.phase === 'end' && ev.score > this.records.drill) { this.records.drill = ev.score; saveRecords(this.records); } break;
      case 'course': if (ev.phase === 'end' && (this.records.course === 0 || ev.time < this.records.course)) { this.records.course = ev.time; saveRecords(this.records); } break;
      case 'fold': if (ev.fighter === this.player.id) this.foldedAt = this.sim.tick; break;
      case 'climb': if (ev.phase === 'end' && (this.records.climb === 0 || ev.time < this.records.climb)) { this.records.climb = ev.time; saveRecords(this.records); } break;
    }
  }

  /** The tape runs on for a moment and is then kept as it is. */
  private finish(e: Ending): void { this.ended = e; this.endedAt = this.sim.tick; }

  /** What happened on tape is drawn and heard like anything else. News about the match is not news any more. */
  private presentAgain(ev: SimEvent): void {
    const { show } = this, { sim } = show!.stage, ear = show!.side === 'theirs' && show!.by ? show!.by : show!.target;
    this.fighters.handle(ev, sim);
    this.vfx.handle(ev, sim, this.fighters, this.view.camera.position);
    this.folds.handle(ev, sim, ear);
    if (ev.type === 'out' || ev.type === 'over' || ev.type === 'flood' || ev.type === 'wind' || ev.type === 'tide' || ev.type === 'pickup') return;
    soundFor(ev, sim, this.audio, ear.id, 0);
    if (ev.type === 'shot' && ev.fighter === ear.id && show!.side === 'theirs') this.camera.kick(ev.weapon === 'band' || ev.weapon === 'stapler' ? 0.24 : 1.3);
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
    let pace = 1;
    if (this.state === 'replay') {
      const show = this.show!;
      pace = show.speed;
      this.audio.tempo = lerp(0.62, 1, pace);
      show.advance(dt, (ev) => this.presentAgain(ev));
      if (show.done) this.endShow();
      this.acc = 0;
    } else if (this.fitting) this.acc = DT;
    else if (this.state !== 'paused') {
      this.acc += dt;
      const t0 = performance.now();
      while (this.acc >= DT) { this.tick(); this.acc -= DT; ticks++; }
      // A press never waits for the clock: its tick runs now and the clock catches up after.
      if (this.input.urgent && this.state === 'playing' && this.acc >= 0) { this.tick(); this.acc -= DT; ticks++; }
      simMs = performance.now() - t0;
    }
    const alpha = this.show ? this.show.alpha : clamp(this.acc / DT, -1, 1);
    this.draw(alpha, this.state === 'paused' ? 0 : dt * (this.show ? pace : 1), show);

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
  private aside = 0;

  private draw(alpha: number, dt: number, show: boolean): void {
    const { view, input, show: again } = this, sim = again?.stage.sim ?? this.fitting?.sim ?? this.sim, f = again?.target ?? this.player;
    const cam = view.camera;
    // Look movement shows at once. Only the recoil part of the last tick is eased in.
    const still = 1 - clamp01(alpha);
    const kickYaw = f.yaw - f.prevYaw - f.command.lookYaw, kickPitch = f.pitch - f.prevPitch - f.command.lookPitch;
    const live = this.state === 'playing' && f.alive;
    const yaw = f.yaw - (Math.abs(kickYaw) < 0.3 ? kickYaw * still : 0) + (live ? input.pendingYaw : 0);
    const pitch = clamp(f.pitch - (Math.abs(kickPitch) < 0.3 ? kickPitch * still : 0) + (live ? input.pendingPitch : 0), -PITCH_LIMIT, PITCH_LIMIT);

    const { fitting } = this, title = this.state === 'title' ? this.world.title : null, seen = fitting ? fitting.figure : again ? (again.side === 'theirs' && again.by ? again.by : f) : this.state === 'result' && this.watched ? this.watched : f;
    if (fitting) { fitting.update(dt, this.calm); view.setFov(fitting.view(cam)); } else if (title) {
      const t = performance.now() / 1000;
      cam.position.copy(title.camera);
      if (!this.calm) { cam.position.y += Math.sin(t * 0.31) * 0.35; cam.position.x += Math.sin(t * 0.23) * 0.9; }
      // On a wide, low screen the word moves up, clear of the menu.
      cam.lookAt(title.look.x, title.look.y - clamp((cam.aspect - 1.78) * 13, 0, 7), title.look.z);
      // The word fits the width of the window, whatever its shape.
      view.setFov(clamp((2 * Math.atan(0.86 / cam.aspect)) / DEG, 30, 80));
    } else if (again && again.side === 'mine') view.setFov(this.lookBack.place(cam, sim.physics, sim.level, again, dt, this.settings.fov));
    else if (this.since >= 0 && seen === f && !again) {
      this.since += dt;
      this.podium.place(cam, sim.physics, sim.level, f, alpha, this.since, dt, this.calm);
      view.setFov(lerp(this.settings.fov, 48, smoothstep(0, 2, this.since)));
      this.vfx.celebrate(f.pos, this.since, dt, sim.level.heightAt(f.pos.x, f.pos.z), this.calm);
    } else {
      const mine = seen === f && !again;
      this.camera.update(cam, sim.physics, seen, alpha, dt, mine ? yaw : lerpAngle(seen.prevYaw, seen.yaw, clamp01(alpha)), mine ? pitch : lerp(seen.prevPitch, seen.pitch, clamp01(alpha)), { fov: this.settings.fov, shake: this.settings.shake, calm: this.calm });
      view.setFov(again ? this.camera.fov / this.lookBack.closer(cam, again, dt) : this.camera.fov);
      // On the way up from the title the camera goes round the tower and not through it.
      const from = Math.hypot(cam.position.x, cam.position.z), clear = 15 * (1 - smoothstep(97, 111, cam.position.y));
      if (this.match && f.away && from < clear) { const k = clear / Math.max(from, 0.01); cam.position.x *= k; cam.position.z *= k; }
    }
    // Beside the result sheet, whoever is being watched stands clear of it.
    // Whatever a sheet lies over is moved into the middle of what it leaves free.
    const taken = fitting || this.state === 'result' ? this.menus.taken() : 0;
    this.aside = lerp(this.aside, -Math.min(taken / 2, fitting ? 0.34 : 0.2) * 70 * Math.tan((cam.fov * DEG) / 2) * cam.aspect, this.calm ? 1 : 1 - Math.exp(-dt * 4));
    view.setAside(Math.abs(this.aside) < 0.02 ? 0 : this.aside);
    view.setHeight(cam.position.y - Math.max(0, sim.level.heightAt(cam.position.x, cam.position.z)));
    cam.updateMatrixWorld();

    this.fighters.update(sim, alpha, dt, cam, again ? { id: seen.id, yaw: lerpAngle(seen.prevYaw, seen.yaw, alpha), pitch: lerp(seen.prevPitch, seen.pitch, alpha), hidden: again.side === 'theirs' && this.camera.scope > 0.35 ? 1 : 0 } : fitting ? { id: 0, yaw: lerpAngle(seen.prevYaw, seen.yaw, alpha), pitch: 0, hidden: 0 } : { id: title ? -1 : f.id, yaw, pitch, hidden: this.camera.scope > 0.35 && seen === f ? 1 : 0 }, this.field.weapons);
    const ready = (this.state === 'playing' || this.state === 'paused') && f.here && f.motion !== 'glide' && f.motion !== 'mantle';
    this.ghost = ready && f.folding >= 0 ? sim.folds.target(f, f.folding as PieceKind) : null;
    // On the move with a sheet in hand the outline would only be in the way. The key works all the same.
    const busy = f.folding >= 0 && (sim.tick - this.foldedAt < 24 || Math.hypot(f.vel.x, f.vel.z) > 2.5);
    this.opening = ready && f.ads < 0.3 && (!busy || f.refoldPiece >= 0) ? refoldTarget(sim, f) : null;
    this.vfx.update(sim, alpha, dt, this.fighters, seen, cam.position, (streaks) => {
      if (this.opening) this.folds.outline(this.opening.piece, this.opening.cut, cam.position, streaks, f.folding >= 0 || f.refoldPiece >= 0 ? 0.95 : 0.6);
    });
    this.folds.update(sim, alpha, dt, this.ghost);
    this.touch.show(f.folding >= 0, this.opening !== null, f.tool, f.gadgets.length > 1);
    if (this.yard) this.props.update(this.sim, this.yard, f, dt);
    this.world.letters?.update(dt);
    this.world.scorch.update(this.sim, dt);
    this.world.grass?.update(cam.position.x, cam.position.z);
    this.world.undergrowth?.update(cam.position.x, cam.position.z);
    this.flames.update(sim, alpha, dt, this.vfx.puffs, cam.position);
    this.ink(sim, alpha);
    this.field.update(sim, seen, cam.position, alpha, dt);
    this.light(dt);
    view.paper.wind.value.set(sim.wind.x, sim.wind.z);
    view.paper.breeze.value = (view.paper.breeze.value + dt * Math.hypot(sim.wind.x, sim.wind.z) * 0.9) % (Math.PI * 2);
    view.paper.eye.value.copy(cam.position);
    if (title && !fitting) view.paper.focus.value.set(0, -999, 0);
    else view.paper.focus.value.set(lerp(seen.prevPos.x, seen.pos.x, alpha), lerp(seen.prevPos.y, seen.pos.y, alpha) + seen.height * 0.55, lerp(seen.prevPos.z, seen.pos.z, alpha));
    this.world.backdrop.update(dt, sim.wind);

    if (this.state === 'playing' || this.state === 'paused') {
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
      input.onTarget = f.folding < 0 && hit.fighter !== null && f.here && (spec !== null && hit.distance < spec.falloff.end);
      this.hud.update({
        sim, match: this.match, yard: this.yard, f, alpha, dt, camera: cam, yaw, pitch, fov: cam.fov, scope: this.camera.scope,
        width: innerWidth, height: innerHeight, device: input.device, range: this.range, opening: this.opening,
      });
      if (this.state === 'playing') this.lessons.update(sim, f, dt);
      this.unlockedFor = this.state === 'playing' && input.device === 'keys' && !input.locked && !this.autopilot ? this.unlockedFor + dt : 0;
      this.lookHint.hidden = this.unlockedFor < 0.6;
    } else this.lookHint.hidden = true;

    if (again) { cam.updateMatrixWorld(); this.showSheet!.update(cam, innerWidth, innerHeight); }
    cam.getWorldDirection(this.facing);
    this.listen(sim, seen, cam.position, dt);
    if (show) view.render();
  }

  private readonly places = new PlaceSounds();
  private readonly podium = new VictoryCamera();
  /** Seconds since this one won, or -1. The match is over: the camera goes round and nothing is steered any more. */
  private since = -1;
  private hour = -1;
  /** The sun goes down while the ink comes up. The title has an evening of its own, and the yard an afternoon that never ends. */
  private light(dt: number): void {
    const { match } = this, goal = this.fitting ? 0.3 : this.state === 'title' ? 0.5 : !match ? 0.06 : hourOf(match.flood.phase, match.flood.stage === 'rise' ? 1 - match.flood.left / BALANCE.flood.phases[match.flood.phase]!.rise : 0, BALANCE.flood.phases.length);
    this.hour = this.hour < 0 ? goal : lerp(this.hour, goal, 1 - Math.exp(-dt * 1.6));
    if (Math.abs(this.hour - goal) < 0.0006) this.hour = goal;
    this.view.setHour(this.hour);
  }

  /** Where the ink stands, how it leans, what it has just left, and the circles held dry. */
  private ink(sim: Sim, alpha: number): void {
    const { ink, tick } = sim, { paper } = this.view, eye = this.view.camera.position;
    const level = lerp(ink.prev, ink.level, alpha);
    paper.inkLevel.value = level;
    paper.inkLean.value = lerp(ink.prevLean, ink.lean, alpha);
    paper.inkCentre.value.set(ink.centre.x, ink.centre.z);
    paper.tideMark.value.set(ink.peak, ink.peak > level + 0.03 ? clamp01(1.25 * (1 - ((tick - ink.peakTick) * DT) / BALANCE.wet.grassDry)) : 0);
    // The nearest of everything that drinks ink: laid blotters first, then the great pads in the marsh.
    const dry = this.field.dry;
    dry.length = 0;
    for (const b of ink.blots) if (level + ink.lift(b.x, b.z) < b.y + BALANCE.blotter.height) dry.push({ x: b.x, z: b.z, r: blotSize(b.left) * BALANCE.blotter.radius, floor: b.y - 1.6, d: Math.hypot(b.x - eye.x, b.z - eye.z) - 30 });
    for (const p of ink.pads) {
      const at = level + ink.lift(p.x, p.z);
      if (at > sim.level.heightAt(p.x, p.z) - 0.4 && at < p.y + BALANCE.ink.padHolds) dry.push({ x: p.x, z: p.z, r: p.r, floor: p.y - 2.4, d: Math.hypot(p.x - eye.x, p.z - eye.z) });
    }
    if (dry.length > paper.blots.length) { dry.sort((a, b) => a.d - b.d); dry.length = paper.blots.length; }
    paper.blots.forEach((u, i) => { const b = dry[i]; if (b) u.value.set(b.x, b.z, b.r); else u.value.z = -9; });
  }

  private readonly facing = new Vector3();

  private listen(sim: Sim, f: Fighter, at: Vector3, dt: number): void {
    const { match, yard } = this;
    this.audio.listen(at, this.facing);
    if (match && at.y - Math.max(0, sim.level.heightAt(at.x, at.z)) < 26) this.places.update(dt, placeAt(at.x, at.z), at, this.audio);
    // Music leans in while something is happening, and as the ink closes.
    const fight = f.sinceHurt < 6 ? 0.55 : f.sinceShot < 5 ? 0.36 : 0;
    const busy = match ? Math.max(match.heat(sim), fight + match.heat(sim) * 0.3) : Math.max(yard?.drill.running ? 0.62 : yard?.course.running || yard?.climb.running ? 0.72 : 0.2, fight);
    this.intensity = lerp(this.intensity, this.state === 'playing' ? busy : 0.1, 1 - Math.exp(-dt * 0.8));
    const over = at.y - sim.ink.level - sim.ink.lift(at.x, at.z);
    this.audio.update({
      wind: Math.hypot(sim.wind.x, sim.wind.z) + (match ? clamp01((at.y - 20) / 60) * 4 : 0),
      shore: match ? clamp01(1 - over / 16) : Math.max(clamp01(Math.hypot(f.pos.x / 60, (f.pos.z + 19) / 80)), clamp01(1 - (f.pos.y - sim.ink.level) / 1.6)),
      speed: Math.hypot(f.vel.x, f.vel.y, f.vel.z), gliding: f.motion === 'glide' && f.here, intensity: this.intensity, hour: match ? this.hour : 0, playing: this.state === 'playing', fire: this.flames.heard(at),
    });
  }

  /** Numbers for the automated play-through. */
  report(): Record<string, unknown> {
    return { ...this.times, ...this.view.stats(), state: this.state, quality: this.governor.quality, latency: [...this.overlay.latency], readyAt: this.readyAt, audio: this.audio.state };
  }
}
