// What a game event looks and sounds like. The server says what happened; this turns it
// into particles, sound, camera shake and one-shot animations. Nothing here changes the game.
import { PHASE, EGG, MOUNT } from '../../shared/constants.js';
import { ROLE_DEFS } from '../../shared/roles.js';
import { GANGS } from '../../shared/nests.js';
import { clamp } from '../../shared/math.js';
import { rgbToHexNum as rgbToInt } from '../../shared/colors.js';

const WARN = 0xffc23a, PINK = 0xe8476a, TEAL = 0x58d6b4, GREEN = 0x8be0a0, GOLD = 0xffd65a, RED = 0xff5a3a;
const CAW = { magpie: 'bird.caw.magpie', vulture: 'bird.caw.vulture', heron: 'bird.caw.heron', rooster: 'bird.caw.rooster' };

export function presentEvent(dir, ev) {
  const { fx, audio, camera, entities, state, world, projectiles } = dir.ctx, hud = dir.ui.hud;
  const pv = (id) => entities.players.get(id) || null;
  const at = (id) => { const v = pv(id); return v ? v.pos : null; };
  const bv = (id) => entities.birds.get(id) || null;
  const play = (name, pos, opts) => audio.play(name, pos ? { x: pos.x, y: pos.y, z: pos.z, ...opts } : opts);
  const ground = (x, z) => world.heightAt(x, z);
  const mine = ev.id === state.myId;
  const onBuggy = state.mounted === MOUNT.BUGGY;
  const nest = state.g.nest ? world.nests.find((n) => n.id === state.g.nest) : null;
  const gang = nest ? nest.gang : 'magpie';
  const feather = GANGS[gang] ? rgbToInt(GANGS[gang].feather) : 0x23262e;
  const buggyPos = () => entities.vehicles.get(1)?.pos || null;

  switch (ev.e) {
    // --- the shape of the session ---
    case 'phase': {
      dir._snap = true;
      projectiles.clear();
      const p = ev.phase;
      if (p === PHASE.SHOWDOWN) { play('showdown.start'); camera.shake(0.5); }
      else if (p === PHASE.TRAIL) play('sting.day');
      else if (p === PHASE.CAMPFIRE) play('camp.sit');
      else if (p === PHASE.GETAWAY) play('sting.golden');
      else if (p === PHASE.ENDING) dir._endSting = true; // played once the result is in hand (see Director._sound)
      else if (p !== PHASE.LOBBY) play('ui.phase');
      break;
    }
    case 'sub': if (ev.sub !== 'fight' && ev.sub !== 'busted') play('ui.objective'); break;
    case 'role': if (ev.cuckoo) play('ui.reveal'); break;
    case 'destVote': play('ui.vote'); break;
    case 'destination': play('ui.phase'); break;
    case 'ready': play('ui.ready'); break;
    case 'nope': play('ui.error'); break;
    case 'chat': play('ui.chat'); break;
    case 'ping': play('ui.tick'); break;
    case 'emote': { const r = state.roster.get(ev.id); play(`emote.${ev.k}`, at(ev.id), { role: r ? r.role : 'tongue' }); entities.playPlayer(ev.id, 'emote', { k: ev.k }); break; }

    // --- eggs and the crate ---
    case 'eggCrack':
      fx.burst('shell', ev.x, ev.y, ev.z, { n: 7 });
      play(ev.gold ? 'egg.golden_crack' : 'egg.crack', ev);
      if (ev.st === EGG.CRATE && onBuggy) camera.shake(0.3);
      if (ev.gold) camera.shake(0.5);
      break;
    case 'eggSmash':
      fx.burst('shell', ev.x, ev.y, ev.z, { n: 14 }); fx.burst('yolk', ev.x, ev.y, ev.z);
      fx.splat(ev.x, ev.z, ev.gold ? 0xf2c230 : 0xf0b93a, ev.gold ? 0.9 : 0.55);
      play('egg.smash', ev);
      if (ev.gold) { camera.shake(0.9); play('sting.cuckoo_wins'); }
      break;
    case 'crateHit': play('crate.rattle', buggyPos(), { amount: clamp((ev.mag || 0) / 4, 0.3, 1) }); if (onBuggy) camera.shake(clamp(0.25 + (ev.mag || 0) * 0.05, 0.25, 0.75)); break;
    case 'strawSaved': play('crate.straw', buggyPos()); break;
    case 'spill': play('crate.rattle', buggyPos(), { amount: 1 }); break;
    case 'crateInfo': play('crate.count'); break;
    case 'inspect': play('crate.open', at(ev.id)); entities.playPlayer(ev.id, 'deposit'); break;
    case 'swapped': play('crate.swap'); break;
    case 'pickup': play(ev.gold ? 'egg.golden' : 'egg.pickup', at(ev.id)); entities.playPlayer(ev.id, 'pickup'); break;
    case 'deposit': { const p = at(ev.id); play('egg.deposit', p); entities.playPlayer(ev.id, 'deposit'); const b = buggyPos(); if (b) fx.burst('gold', b.x, b.y + 1.1, b.z, { n: 5 }); break; }
    case 'setdown': play('egg.setdown', at(ev.id)); entities.playPlayer(ev.id, 'deposit'); break;
    case 'handoff': play('egg.handoff', at(ev.to)); entities.playPlayer(ev.from, 'toss'); entities.playPlayer(ev.to, 'pickup'); break;
    case 'toss': play('egg.toss', at(ev.id)); entities.playPlayer(ev.id, 'toss'); break;
    case 'catch': play('egg.catch', at(ev.id)); entities.playPlayer(ev.id, 'pickup'); break;
    case 'fumble': play('egg.toss', at(ev.id), { pitch: 0.8 }); entities.playPlayer(ev.id, 'hurt'); break;
    case 'loaded': play('egg.golden', at(ev.id)); break;
    case 'unloaded': play('egg.pickup', at(ev.id)); break;
    case 'reperched': play('bird.caw.rooster', at(ev.id)); break;

    // --- getting about ---
    case 'mount': {
      const p = at(ev.id), v = entities.vehicles.get(ev.v);
      play('mount', p);
      if (v && ev.seat === 0) play(v.kind === MOUNT.BUGGY ? 'buggy.start' : v.kind === MOUNT.PLANE ? 'plane.start' : 'horse.snort', p);
      break;
    }
    case 'dismount': play('dismount', at(ev.id)); break;
    case 'hauled': play('dismount', at(ev.id)); entities.playPlayer(ev.id, 'hurt'); break;
    case 'thrown': play('horse.neigh', at(ev.id)); break;
    case 'overturn': play('buggy.overturn', buggyPos()); camera.shake(onBuggy ? 0.8 : 0.3); break;
    case 'horn': play('buggy.horn', buggyPos() || { x: ev.x, y: ground(ev.x, ev.z) + 1, z: ev.z }); break;
    case 'flipped': play('buggy.flip', buggyPos()); break;
    case 'rescued': play('buggy.splash', ev); break;
    case 'touchdown': {
      const pl = [...entities.vehicles.values()].find((v) => v.kind === MOUNT.PLANE);
      if (pl) { play('plane.touchdown', pl.pos, { amount: clamp(ev.sink / 6, 0.2, 1) }); for (let i = 0; i < 6; i++) fx.dust(pl.pos.x + (Math.random() - 0.5) * 3, pl.pos.y - 0.8, pl.pos.z + (Math.random() - 0.5) * 3, 1.2); }
      if (state.mounted === MOUNT.PLANE) camera.shake(ev.hard ? 0.7 : 0.25);
      break;
    }
    case 'planeCrash':
      play('plane.crash', ev);
      fx.burst('poof', ev.x, ev.y, ev.z, { n: 30, scale: 2.2 }); fx.burst('spark', ev.x, ev.y, ev.z, { n: 30, scale: 1.8 });
      camera.shake(1);
      break;

    // --- paint ---
    case 'painted': {
      const p = at(ev.id);
      if (p) { fx.burst('paint', p.x, p.y + 0.7, p.z, { color: ev.c }); play(ev.by ? 'paint.touchup' : 'paint.done', p); }
      break;
    }
    case 'paintOff': play('paint.off'); break;
    case 'touchup': {
      const a = at(ev.id), b = at(ev.to);
      if (a && b) { fx.tracer(a.x, a.y + 1, a.z, b.x, b.y + 0.8, b.z, 0xf2e24b, 0.25); entities.playPlayer(ev.id, 'ability', { reach: Math.hypot(b.x - a.x, b.z - a.z) }); }
      break;
    }

    // --- stealth ---
    case 'birdNotice': { const b = bv(ev.b); if (b) play('bird.curious', b.pos); break; }
    case 'lostTrack': case 'birdCalm': { const b = bv(ev.b); if (b) play('bird.lost', b.pos); break; }
    case 'spotted': {
      const b = bv(ev.b);
      play('bird.spot', b ? b.pos : null);
      if (b) { entities.playBird(ev.b, 'squawk'); fx.ring(b.pos.x, b.pos.y, b.pos.z, 0.6, 5, RED, 0.5); }
      if (mine) camera.shake(0.3);
      break;
    }
    case 'alarm': play('bird.alarm', ev.x !== undefined ? { x: ev.x, y: ground(ev.x, ev.z) + 1, z: ev.z } : null); play('sting.spotted'); camera.shake(0.45); break;
    case 'whistle': play('whistle', { x: ev.x, y: ground(ev.x, ev.z) + 1.5, z: ev.z }); break;
    case 'pebble': {
      const p = at(ev.id);
      play('pebble.throw', p); entities.playPlayer(ev.id, 'toss');
      setTimeout(() => { const y = ground(ev.x, ev.z); fx.dust(ev.x, y + 0.1, ev.z, 0.5); fx.ring(ev.x, y, ev.z, 0.2, 2.4, 0xf1e0b4, 0.5); play('pebble.land', { x: ev.x, y, z: ev.z }); }, 550);
      break;
    }
    case 'squawk': { const p = at(ev.id); play('bird.alarm', p); fx.ring(ev.x, ground(ev.x, ev.z), ev.z, 1, 11, RED, 0.6); break; }
    case 'rideOut': play(ev.how === 'sweep' ? 'sting.smooth_ride' : 'ui.phase'); break;

    // --- the brawl: the posse ---
    case 'attack': {
      const v = pv(ev.id);
      if (!v) break;
      const p = v.pos, sx = Math.sin(ev.yaw), sz = Math.cos(ev.yaw), r = ev.r || 3;
      entities.playPlayer(ev.id, 'attack', { reach: r });
      if (ev.k === 'lash') { fx.tracer(p.x + sx * 0.5, p.y + 1.05, p.z + sz * 0.5, p.x + sx * r, p.y + 0.9, p.z + sz * r, PINK, 0.16); play('hit.lash', p); }
      else if (ev.k === 'sweep') { fx.arc(p.x, p.y, p.z, ev.yaw, 1.2, r + 0.3, 0xf2a93b, 0.24); for (let i = -2; i <= 2; i++) { const a = ev.yaw + i * 0.45; fx.dust(p.x + Math.sin(a) * r * 0.8, p.y + 0.1, p.z + Math.cos(a) * r * 0.8, 0.6); } play('hit.sweep', p); }
      else if (ev.k === 'shot') play('hit.shot', p);
      else if (ev.k === 'splash') { fx.arc(p.x, p.y, p.z, ev.yaw, 0.65, r, 0xf2e24b, 0.2); fx.burst('paint', p.x + sx * r * 0.55, p.y + 0.8, p.z + sz * r * 0.55, { n: 12, color: 0xf2e24b, dx: sx * 3, dz: sz * 3 }); play('hit.splash', p); }
      else if (ev.k === 'peck') { fx.arc(p.x, p.y, p.z, ev.yaw, 0.9, r + 0.2, 0xff8a5a, 0.16); play('bird.peck', p); }
      if (ev.n > 0 && ev.k !== 'shot') play('hit.land', p, { amount: clamp(0.4 + ev.n * 0.2, 0.4, 1) });
      break;
    }
    case 'tongue': {
      const p = at(ev.id);
      if (p) { fx.tracer(p.x, p.y + 1.05, p.z, ev.x, ground(ev.x, ev.z) + 0.6, ev.z, PINK, 0.3); play('ability.yank', p); entities.playPlayer(ev.id, 'ability', { reach: Math.hypot(ev.x - p.x, ev.z - p.z) }); }
      break;
    }
    case 'mark': { const b = bv(ev.b); play('ability.mark', at(ev.id)); entities.playPlayer(ev.id, 'ability', { reach: 20 }); if (b) fx.ring(b.pos.x, b.pos.y, b.pos.z, 3, 0.9, GOLD, 0.4); break; }
    case 'mend': fx.ring(ev.x, ground(ev.x, ev.z), ev.z, 0.6, ev.r, GREEN, 0.5); play('ability.mend', ev.x !== undefined ? { x: ev.x, y: ground(ev.x, ev.z) + 1, z: ev.z } : null); entities.playPlayer(ev.id, 'ability', { reach: 3 }); break;
    case 'healed': { const p = at(ev.id); if (p) fx.burst('heal', p.x, p.y + 0.8, p.z); play('heal', p); break; }
    case 'super': {
      const y = ground(ev.x, ev.z), pos = { x: ev.x, y: y + 1, z: ev.z };
      entities.playPlayer(ev.id, 'super');
      if (ev.k === 'reel') { fx.ring(ev.x, y, ev.z, ev.r, 0.8, PINK, 0.55); play('super.reel', pos); for (const id of ev.eggs || []) { const e = entities.eggs.get(id); if (e) fx.tracer(ev.x, y + 1, ev.z, e.pos.x, e.pos.y, e.pos.z, PINK, 0.4); } }
      else if (ev.k === 'slam') { fx.ring(ev.x, y, ev.z, 0.8, ev.r, TEAL, 0.45); fx.ring(ev.x, y, ev.z, 0.4, ev.r * 0.7, 0xffffff, 0.3); for (let i = 0; i < 14; i++) { const a = (i / 14) * 6.283; fx.dust(ev.x + Math.sin(a) * ev.r * 0.7, y + 0.1, ev.z + Math.cos(a) * ev.r * 0.7, 1.4); } play('super.slam', pos); camera.shake(0.7); }
      else if (ev.k === 'quick') { play('super.quickdraw.start'); for (const id of ev.marks || []) { const b = bv(id); if (b) { fx.ring(b.pos.x, b.pos.y, b.pos.z, 3.2, 0.8, GOLD, 0.4); play('super.quickdraw.mark'); } } }
      else if (ev.k === 'bomb') { const d = ROLE_DEFS.scales; fx.burst('bomb', ev.x, y + 1, ev.z, { color: rgbToInt(d.accent) }); fx.burst('bomb', ev.x, y + 1, ev.z, { color: rgbToInt(d.skin), n: 24 }); fx.ring(ev.x, y, ev.z, 0.8, ev.r, 0xf2e24b, 0.55); play('super.bomb', pos); play('paint.bomb', pos); camera.shake(0.3); }
      if (mine) hud.flash();
      break;
    }
    case 'quickShot': {
      const p = at(ev.id);
      play('super.quickdraw.fire');
      if (p) for (const id of ev.marks || []) { const b = bv(id); if (b) { fx.tracer(p.x, p.y + 1.05, p.z, b.pos.x, b.pos.y + 0.9, b.pos.z, 0xfff1a8, 0.3); fx.burst('hit', b.pos.x, b.pos.y + 0.9, b.pos.z, { n: 12 }); } }
      camera.shake(0.35);
      break;
    }
    case 'superReady': play('ui.super_ready'); break;
    case 'hurt': {
      const p = at(ev.id);
      fx.burst('hit', ev.x, ground(ev.x, ev.z) + 1, ev.z);
      play('hurt', p); entities.playPlayer(ev.id, 'hurt');
      if (mine) camera.shake(0.35);
      if (p) hud.damage(ev.x, ground(ev.x, ev.z) + 1.7, ev.z, ev.d, mine ? 'me' : 'ally');
      break;
    }
    case 'dazed': { const p = at(ev.id); if (p) fx.burst('star', p.x, p.y + 1.6, p.z); play('daze', p); if (mine) camera.shake(0.5); break; }

    // --- the brawl: the gang ---
    case 'shot': {
      projectiles.spawn(ev);
      const pos = { x: ev.x, y: ground(ev.x, ev.z) + 1, z: ev.z };
      if (ev.k === 'spit') { play('bird.spit', pos); entities.playBird(ev.by, 'attack'); }
      else if (ev.k === 'feather') { const now = performance.now(); if (now - (dir._featherT || 0) > 240) { dir._featherT = now; play('boss.feather', pos); } }
      break;
    }
    case 'shotHit': projectiles.hit(ev); break;
    case 'birdWind': {
      const b = bv(ev.b);
      entities.windBird(ev.b, ev.t);
      // the two big-rule guards have voices of their own
      if (b && (b.kind === 'megaGull' || b.kind === 'miniEmu')) { const now = performance.now(); if (now - (dir._callT || 0) > (b.kind === 'megaGull' ? 900 : 500)) { dir._callT = now; play(b.kind === 'megaGull' ? 'bird.gull' : 'bird.emu', b.pos); } }
      if (b && ev.k !== 'spit') { fx.ring(b.pos.x, b.pos.y, b.pos.z, ev.k === 'grab' ? 2.2 : 1.9, 0.5, ev.k === 'grab' ? GOLD : WARN, Math.max(0.15, ev.t)); entities.playBird(ev.b, ev.k === 'grab' ? 'pickup' : 'attack'); }
      break;
    }
    case 'birdPeck': { const b = bv(ev.b); if (b) { fx.arc(b.pos.x, b.pos.y, b.pos.z, b.yaw ?? 0, 0.8, b.kind === 'boss' ? 5 : 2.2, RED, 0.16); play('bird.peck', b.pos); } break; }
    case 'birdHurt': {
      const b = bv(ev.b), y = ground(ev.x, ev.z) + 0.9;
      fx.burst('hit', ev.x, y, ev.z, { n: 6 }); fx.burst('feather', ev.x, y, ev.z, { n: 3, color: feather });
      entities.flashBird(ev.b); entities.playBird(ev.b, 'hurt');
      const boss = b && b.kind === 'boss';
      play(boss ? 'boss.hurt' : 'bird.hurt', b ? b.pos : null);
      hud.damage(ev.x, y + (boss ? 3 : 0.9), ev.z, ev.d, ev.by === state.myId ? 'mine' : 'bird');
      break;
    }
    case 'birdDown': { const b = bv(ev.b); if (b) { fx.burst('poof', b.pos.x, b.pos.y + 0.6, b.pos.z); fx.burst('feather', b.pos.x, b.pos.y + 0.8, b.pos.z, { n: 12, color: feather }); play('bird.poof', b.pos); } entities.playBird(ev.b, 'down'); break; }
    case 'birdUp': { const b = bv(ev.b); if (b) { fx.burst('poof', b.pos.x, b.pos.y + 0.4, b.pos.z, { n: 5 }); play(CAW[gang] || 'bird.caw.magpie', b.pos); } entities.playBird(ev.b, 'getup'); break; }
    case 'birdStun': { const b = bv(ev.b); if (b) { fx.burst('star', b.pos.x, b.pos.y + 1.4, b.pos.z); play('bird.stun', b.pos); } break; }
    case 'birdGrab': { const b = bv(ev.b); if (b) play(CAW[gang] || 'bird.caw.magpie', b.pos); break; }
    case 'crateRaid': { const b = buggyPos(); play('bird.alarm', b); if (b) fx.ring(b.x, b.y - 0.5, b.z, 4, 1.2, RED, 0.7); break; }
    case 'crateStolen': { const b = buggyPos(); play('crate.missing', b); if (b) fx.burst('feather', b.x, b.y + 1, b.z, { n: 8, color: feather }); camera.shake(0.3); break; }
    case 'hoarded': play('crate.missing'); break;
    case 'showdownWon': play('showdown.win'); break;
    case 'showdownLost': play('showdown.lose'); camera.shake(0.4); break;
    case 'pursuit': play('bird.alarm', nest ? { x: nest.x, y: ground(nest.x, nest.z) + 2, z: nest.z } : null); break;

    // --- Don Gallo ---
    case 'bossWake': play('boss.crow'); camera.shake(ev.ambush ? 0.4 : 0.8); break;
    case 'bossAct': {
      const b = [...entities.birds.values()].find((v) => v.kind === 'boss');
      const pos = b ? b.pos : null;
      if (b) entities.playBird(b.id, ev.k === 'peck' ? 'attack' : ev.k);
      if (ev.k === 'charge') play('boss.charge', pos);
      else if (ev.k === 'roar') { play('boss.shriek', pos); camera.shake(0.5); }
      else if (ev.k === 'crow') play('boss.crow', pos);
      else if (ev.k === 'storm' || ev.k === 'slam') play('boss.wind', pos);
      else if (ev.k === 'glare') play('boss.shriek', pos, { pitch: 1.25 });
      break;
    }
    case 'bossPhase': play('boss.phase'); camera.shake(0.7); hud.flash(); break;
    case 'bossSlam': { const y = ground(ev.x, ev.z); fx.ring(ev.x, y, ev.z, 0.8, ev.r, RED, 0.5); for (let i = 0; i < 18; i++) { const a = (i / 18) * 6.283; fx.dust(ev.x + Math.sin(a) * ev.r * 0.8, y + 0.1, ev.z + Math.cos(a) * ev.r * 0.8, 1.8); } play('boss.stomp', { x: ev.x, y, z: ev.z }); camera.shake(0.9); break; }
    case 'bossCrash': { const y = ground(ev.x, ev.z); fx.burst('spark', ev.x, y + 2, ev.z, { n: 26, scale: 1.6 }); fx.burst('poof', ev.x, y + 1, ev.z, { n: 16, scale: 1.6 }); fx.burst('star', ev.x, y + 4.5, ev.z, { n: 10, scale: 1.8 }); play('boss.stomp', { x: ev.x, y, z: ev.z }); play('bird.stun', { x: ev.x, y, z: ev.z }); camera.shake(0.9); break; }
    case 'bossSummon': play('bird.alarm', nest ? { x: nest.x, y: ground(nest.x, nest.z) + 2, z: nest.z } : null); break;
    case 'bossEnrage': play('boss.shriek'); camera.shake(0.6); break;
    case 'bossDown': { const y = ground(ev.x, ev.z); fx.burst('feather', ev.x, y + 2, ev.z, { n: 40, color: 0x8a1c1c, scale: 2 }); fx.burst('poof', ev.x, y + 1.5, ev.z, { n: 24, scale: 2.4 }); play('boss.down', { x: ev.x, y, z: ev.z }); camera.shake(1); break; }
    case 'bossUp': play('boss.crow'); camera.shake(0.6); break;

    // --- the fire ---
    case 'accuse': play('camp.accuse'); entities.playPlayer(ev.by, 'emote', { k: 'accuse' }); break;
    case 'voteCast': play('camp.vote_cast'); entities.playPlayer(ev.id, 'vote'); break;
    case 'verdict': {
      play(!ev.out ? 'camp.verdict_safe' : ev.was === 'cuckoo' ? 'camp.reveal_cuckoo' : 'camp.verdict_out');
      if (ev.out && ev.was === 'loyal') setTimeout(() => play('camp.reveal_ranger'), 2300);
      // the Cuckoo sheds the suit: a burst of black and white feathers as the bird steps out of it
      const p = ev.out && ev.was === 'cuckoo' ? at(ev.target) : null;
      if (p) {
        fx.burst('poof', p.x, p.y + 0.9, p.z, { n: 18, scale: 1.5 });
        fx.burst('feather', p.x, p.y + 1.1, p.z, { n: 22, scale: 1.4 });
        fx.burst('feather', p.x, p.y + 1.1, p.z, { n: 10, scale: 1.2, color: 0xf2efe6 });
        camera.shake(0.45);
      }
      break;
    }
    case 'pollVote': play('ui.vote'); entities.playPlayer(ev.id, 'vote'); break;
    case 'pollResult': play('camp.poll_result'); break;
    case 'card': play(ev.won ? 'ui.reveal' : 'ui.error'); break;

    // --- the day ---
    case 'photo': if (ev.gain) play('sting.photo_bonus'); break;
    case 'smoothRide': play('sting.smooth_ride'); break;
    case 'dusk': play('sting.dusk'); break;
    case 'nightfall': play('sting.nightfall'); break;
    default: break;
  }
}
