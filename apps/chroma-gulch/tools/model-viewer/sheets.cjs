// Contact-sheet definitions for shoot.cjs. Each entry is a sheet (or a function returning one):
//   { cols, cw, ch, time, ground, cells: [{ m, s, cam, play, at, t, move, yaw, label, paint, ghost, outfit, spacing, extras }] }
// See viewer.js for the cell fields.
const ROLES = ['tongue', 'tail', 'eyes', 'scales'];
const GANGS = ['magpie', 'vulture', 'heron', 'rooster'];
const KINDS = ['sentry', 'patrol', 'sitter', 'pecker', 'runner', 'spitter', 'vultureEye', 'turncoat'];
const CHAM_STATES = ['idle', 'walk', 'sprint', 'sneak', 'sneakIdle', 'carry1', 'carry1Idle', 'carry2', 'golden', 'goldenIdle', 'painting', 'dazed', 'busy', 'brace',
  'shield', 'seated', 'seatedTalk', 'swim', 'rise', 'fall', 'hurtFlag', 'aimLeft', 'drive', 'ride', 'horse', 'pilot', 'cradle', 'planeRear'];
// [play, opts, time into the clip that shows its key pose]
const CHAM_PLAYS = [
  ['attack', { reach: 7 }, 0.2], ['attack', { reach: 24 }, 0.3], ['ability', {}, 0.3], ['super', {}, 0.8], ['toss', {}, 0.3], ['pickup', {}, 0.35], ['deposit', {}, 0.4],
  ['hurt', {}, 0.08], ['jump', {}, 0.1], ['land', {}, 0.07], ['vote', {}, 0.6], ['whistle', {}, 0.25], ['cheer', {}, 0.32], ['defeat', {}, 1.7],
  ...['howdy', 'point', 'laugh', 'shrug', 'cheer', 'accuse', 'sorry', 'thanks'].map((k) => ['emote', { k }, { howdy: 0.6, point: 0.5, laugh: 0.2, shrug: 0.5, cheer: 0.32, accuse: 0.36, sorry: 1.0, thanks: 0.8 }[k]]),
];

const sheets = {};

// ---------------------------------------------------------------- chameleons
sheets.cham_views = () => ({
  cols: 4, cw: 380, ch: 400,
  cells: ['34', 'front', 'side', 'back', 'top'].flatMap((cam) => ROLES.map((r) => ({ m: `cham:${r}`, s: 'idle', cam, label: `${r} ${cam}` }))),
});
sheets.cham_game = () => ({
  cols: 2, cw: 760, ch: 480,
  cells: [
    { m: ROLES.map((r) => `cham:${r}`), s: 'idle', cam: { yaw: 0.6, pitch: 0.3, dist: 7.5, fov: 58, h: 0.9 }, spacing: 1.7, label: 'posse at stealth-camera distance (7.5 m)' },
    { m: ROLES.map((r) => `cham:${r}`), s: 'walk', move: true, cam: { yaw: 2.6, pitch: 0.3, dist: 7.5, fov: 58, h: 0.9 }, spacing: 1.7, label: 'walking away (7.5 m)' },
    { m: ROLES.map((r) => `cham:${r}`), s: 'idle', cam: 'fight', spacing: 2.2, label: 'fight camera (25 m up)' },
    { m: ROLES.map((r) => `cham:${r}`), s: 'idle', cam: { yaw: 0.6, pitch: 0.3, dist: 7.5, fov: 58, h: 0.9 }, spacing: 1.7, outfit: 'ranger', label: 'ranger outfit' },
  ],
});
for (const r of ROLES) {
  sheets[`cham_states_${r}`] = () => ({
    cols: 7, cw: 260, ch: 300,
    cells: CHAM_STATES.map((s) => ({ m: `cham:${r}`, s, cam: { yaw: 0.75, pitch: 0.22, fov: 32, dist: 4.4, h: 0.7 }, t: 1.6, label: s })),
  });
  sheets[`cham_plays_${r}`] = () => ({
    cols: 6, cw: 300, ch: 300,
    cells: CHAM_PLAYS.map(([p, o, at]) => ({ m: `cham:${r}`, s: 'idle', play: [p, o], at, cam: { yaw: 0.75, pitch: 0.2, fov: 32, dist: p === 'attack' && o.reach > 10 ? 9 : 4.8, h: 0.75 }, label: `${p} ${o.k || (o.reach ? `reach ${o.reach}` : '')} @${at}` })),
  });
}
// gait strips: one role per row, six phases of a stride, seen from the side
const gait = (state, label) => () => ({
  cols: 6, cw: 240, ch: 260,
  cells: ROLES.flatMap((r) => [0, 1, 2, 3, 4, 5].map((i) => ({ m: `cham:${r}`, s: state, move: true, t: 2 + i * 0.045, cam: { yaw: Math.PI / 2, pitch: 0.08, fov: 30, dist: 4.2, h: 0.7 }, label: i ? false : `${r} ${label}` }))),
});
sheets.gait_walk = gait('walk', 'walk 4.6');
sheets.gait_sprint = gait('sprint', 'sprint 7.2');
sheets.gait_sneak = gait('sneak', 'sneak 2.2');
sheets.gait_carry = gait('carry1', 'carry 3.6');
sheets.cham_paint = () => ({
  cols: 4, cw: 380, ch: 400,
  cells: [
    ...ROLES.map((r) => ({ m: `cham:${r}`, s: 'idle', paint: [0xc9a66e, 1], label: `${r} painted sand` })),
    ...ROLES.map((r) => ({ m: `cham:${r}`, s: 'idle', paint: [0x5d7a3a, 1, true], t: 0.35, label: `${r} fresh paint creeping up (0.35 s)` })),
    ...ROLES.map((r) => ({ m: `cham:${r}`, s: 'sneakIdle', paint: [0xc9a66e, 1], ghost: 0.42, label: `${r} hidden (ghost 0.42)` })),
  ],
});

// ---------------------------------------------------------------- birds
for (const g of GANGS) {
  sheets[`birds_${g}`] = () => ({
    cols: 4, cw: 380, ch: 380,
    cells: KINDS.map((k) => ({ m: `bird:${k}:${g}`, s: k === 'vultureEye' ? 'flying' : 'idle', label: `${g} ${k}` })),
  });
}
sheets.birds_lineup = () => ({
  cols: 2, cw: 760, ch: 480,
  cells: [
    ...GANGS.map((g) => ({ m: KINDS.filter((k) => k !== 'vultureEye').map((k) => `bird:${k}:${g}`), s: 'idle', spacing: 1.9, cam: { yaw: 0.5, pitch: 0.25, fov: 40 }, label: `${g}: sentry patrol sitter pecker runner spitter turncoat` })),
  ],
});
sheets.birds_fight = () => ({
  cols: 2, cw: 760, ch: 480,
  cells: GANGS.map((g) => ({ m: KINDS.filter((k) => k !== 'vultureEye').map((k) => `bird:${k}:${g}`), s: 'idle', spacing: 2.4, cam: 'fight', label: `${g} from the fight camera` })),
});
const BIRD_STATE_LIST = ['idle', 'patrol', 'suspicious', 'investigate', 'alert', 'chase', 'attack', 'return', 'stunned', 'sleep', 'carry', 'distracted', 'down', 'flying'];
for (const g of GANGS) {
  sheets[`bird_states_${g}`] = () => ({
    cols: 7, cw: 260, ch: 280,
    cells: BIRD_STATE_LIST.map((s) => ({ m: `bird:patrol:${g}`, s, t: 1.5, cam: { yaw: 0.8, pitch: 0.22, fov: 34 }, label: s })),
  });
}
sheets.bird_plays = () => ({
  cols: 6, cw: 300, ch: 300,
  cells: GANGS.flatMap((g) => [['attack', 0.18], ['squawk', 0.3], ['hurt', 0.08], ['down', 0.9], ['getup', 0.4], ['pickup', 0.28]].map(([p, at]) => ({ m: `bird:pecker:${g}`, s: 'idle', play: p, at, cam: { yaw: 0.8, pitch: 0.2, fov: 34 }, label: `${g} ${p}` }))),
});
sheets.bird_specials = () => ({
  cols: 4, cw: 380, ch: 380,
  cells: [
    { m: 'bird:megaGull:magpie', s: 'idle', label: 'megaGull' },
    { m: 'bird:megaGull:magpie', s: 'chase', move: true, label: 'megaGull chase' },
    { m: ['bird:miniEmu:magpie', 'bird:miniEmu:magpie', 'bird:miniEmu:magpie', 'bird:miniEmu:magpie', 'bird:miniEmu:magpie'], s: ['idle', 'patrol', 'chase', 'alert', 'distracted'], spacing: 0.8, label: 'miniEmu swarm' },
    { m: ['cham:tongue', 'bird:megaGull:magpie', 'bird:miniEmu:magpie', 'bird:boss:rooster'], s: 'idle', spacing: 2.8, cam: { yaw: 0.3, pitch: 0.15, fov: 40 }, label: 'scale check' },
    { m: 'bird:turncoat:magpie', s: 'idle', label: 'turncoat (unmasked cuckoo)' },
    { m: 'bird:turncoat:magpie', s: { speed: 4.6 }, move: true, label: 'turncoat run' },
    { m: 'bird:vultureEye:vulture', s: 'flying', cam: { yaw: 0.7, pitch: 0.5, fov: 40 }, label: 'vultureEye circling' },
    { m: 'bird:sitter:rooster', s: 'sleep', label: 'sitter asleep' },
  ],
});
sheets.bird_tune = () => ({
  cols: 6, cw: 280, ch: 280,
  cells: [
    ...[1.0, 1.8, 2.6].map((t) => ({ m: 'bird:patrol:magpie', s: 'distracted', t, cam: { yaw: 1.2, pitch: 0.15, fov: 34 }, label: `distracted t=${t}` })),
    ...['vulture', 'heron', 'rooster'].map((g) => ({ m: `bird:patrol:${g}`, s: 'distracted', t: 1.0, cam: { yaw: 1.2, pitch: 0.15, fov: 34 }, label: `${g} distracted` })),
    ...GANGS.map((g) => ({ m: `bird:patrol:${g}`, s: 'flying', cam: { yaw: 1.0, pitch: 0.55, fov: 34 }, label: `${g} flying` })),
    { m: 'bird:vultureEye:vulture', s: 'flying', cam: { yaw: 1.0, pitch: 0.55, fov: 34 }, label: 'vultureEye' },
    { m: 'bird:megaGull:magpie', s: 'flying', cam: { yaw: 1.0, pitch: 0.55, fov: 34 }, label: 'megaGull flying' },
    ...GANGS.map((g) => ({ m: `bird:runner:${g}`, s: 'carry', move: true, cam: { yaw: 0.9, pitch: 0.2, fov: 34 }, label: `${g} runner carry` })),
    { m: 'bird:turncoat:magpie', s: 'idle', cam: 'front', label: 'turncoat front' },
    { m: 'bird:sentry:vulture', s: 'idle', cam: { yaw: 1.4, pitch: 0.15, fov: 34 }, label: 'vulture side' },
  ],
});
sheets.boss_glare = () => ({
  cols: 3, cw: 400, ch: 400,
  cells: [
    { m: 'bird:boss:rooster', s: 'idle', play: 'glare', at: 2.2, cam: { yaw: 0.3, pitch: 0.1, fov: 30, dist: 3.2, h: 3.0 }, label: 'glare head' },
    { m: 'bird:boss:rooster', s: 'idle', play: 'glare', at: 2.2, cam: { yaw: 0.3, pitch: 0.1, fov: 30, dist: 9, h: 2.0 }, label: 'glare 9 m' },
    { m: 'bird:boss:rooster', s: 'idle', play: 'glare', at: 2.2, time: 'dusk', cam: { yaw: 0.3, pitch: 0.1, fov: 30, dist: 9, h: 2.0 }, label: 'glare dusk' },
  ],
});
sheets.boss = () => ({
  cols: 4, cw: 380, ch: 420,
  cells: [
    { m: 'bird:boss:rooster', s: 'idle', label: 'Don Gallo' },
    { m: 'bird:boss:rooster', s: 'idle', cam: 'front', label: 'front' },
    { m: 'bird:boss:rooster', s: 'idle', cam: 'back', label: 'back' },
    { m: 'bird:boss:rooster', s: 'idle', cam: 'top', label: 'top' },
    ...[['charge', 0.5], ['crow', 1.1], ['crow', 1.5], ['storm', 1.2], ['glare', 2.2], ['slam', 0.45], ['slam', 1.0], ['stagger', 0.8], ['roar', 0.5], ['hurt', 0.08]].map(([p, at]) => ({ m: 'bird:boss:rooster', s: 'idle', play: p, at, label: `${p} @${at}` })),
  ],
});

// ---------------------------------------------------------------- vehicles, eggs
const BUGGY_Y = 0.97; // the buggy root is the physics body centre: lift it onto the ground in the viewer
const RIDERS = ['cham:tongue', 'cham:tail', 'cham:eyes', 'cham:scales'];
sheets.buggy = () => ({
  cols: 3, cw: 480, ch: 400,
  cells: [
    { m: 'buggy', lift: BUGGY_Y, crate: 12, label: 'buggy 3/4, 12 eggs' },
    { m: 'buggy', lift: BUGGY_Y, crate: 16, cam: 'back', label: 'back: crate open to the camera' },
    { m: 'buggy', lift: BUGGY_Y, crate: 16, cam: 'top', label: 'top' },
    { m: 'buggy', lift: BUGGY_Y, cam: 'side', label: 'side (empty)' },
    { m: 'buggy', lift: BUGGY_Y, s: { steer: 0.55, comp: [0.05, 0.22, 0.12, 0.12], speed: 8, engine: true }, t: 1.5, label: 'steer + suspension + engine puffs' },
    { m: 'buggy', lift: BUGGY_Y, crate: 10, riders: RIDERS, s: { engine: true, speed: 6, steer: 0.2 }, t: 1.5, cam: { yaw: Math.PI + 0.25, pitch: 0.3, dist: 8.2, fov: 58, h: 1.0 }, label: 'chase camera 8.2 m, full posse' },
    { m: 'buggy', lift: BUGGY_Y, crate: 6, riders: RIDERS, s: { engine: true, steer: 0.3 }, label: 'posse aboard 3/4' },
    { m: 'buggy', lift: BUGGY_Y, crate: 6, riders: RIDERS, cam: 'side', label: 'posse aboard, side' },
    { m: 'buggy', lift: BUGGY_Y, crate: 6, riders: RIDERS, cam: { yaw: 0.9, pitch: 0.95, fov: 30 }, label: 'posse aboard, high' },
    { m: 'buggy', lift: BUGGY_Y, riders: ['cham:tongue'], s: { steer: 0.5, engine: true }, cam: { yaw: 1.2, pitch: 0.25, fov: 22, h: 1.45, dist: 5 }, label: 'driver hands on the wheel (steer 0.5)' },
    { m: 'buggy', lift: BUGGY_Y, crate: 8, cam: 'front', label: 'front' },
    { m: 'buggy', lift: BUGGY_Y, crate: 16, riders: RIDERS, cam: 'fight', label: 'fight camera (25 m)' },
  ],
});
sheets.eggs = () => ({
  cols: 4, cw: 340, ch: 300,
  cells: [
    { m: ['egg:0:0', 'egg:0:1', 'egg:0:2', 'egg:0:3', 'egg:0:4', 'egg:1:4'], spacing: 0.55, cam: { yaw: 0.25, pitch: 0.25, fov: 30, zoom: 0.75 }, label: 'posse magpie vulture heron rooster GOLDEN' },
    { m: ['egg:0:1', 'egg:0:2'], spacing: 0.5, cam: { yaw: 0.3, pitch: 0.2, fov: 24, zoom: 0.8 }, label: 'magpie, vulture close' },
    { m: ['egg:1:4'], cam: { yaw: 0.3, pitch: 0.2, fov: 24, zoom: 0.9 }, label: 'Golden Egg close' },
    { m: ['egg:1:4'], t: 0.15, cam: { yaw: 0.3, pitch: 0.2, fov: 24, zoom: 0.9 }, label: 'Golden Egg (sparkle off-beat)' },
    { m: ['egg:0:0:cracked', 'egg:0:1:cracked', 'egg:0:3:cracked', 'egg:1:4:cracked'], spacing: 0.6, cam: { yaw: 0.25, pitch: 0.25, fov: 30, zoom: 0.8 }, label: 'cracked' },
    { m: ['egg:0:0', 'egg:0:0:cracked', 'egg:1:4', 'egg:1:4:cracked'], spacing: 0.9, cam: { yaw: 0.5, pitch: 0.3, fov: 58, dist: 8 }, label: 'at 8 m (game fov): whole vs cracked' },
    { m: ['egg:0:2', 'egg:0:2:cracked', 'egg:0:3', 'egg:0:3:cracked'], spacing: 0.9, cam: { yaw: 0.5, pitch: 0.3, fov: 58, dist: 8 }, label: 'at 8 m: vulture, heron' },
    { m: ['cham:tongue', 'egg:0:0', 'egg:1:4'], spacing: 0.8, cam: { yaw: 0.4, pitch: 0.2, fov: 34 }, label: 'scale vs a chameleon' },
  ],
});
sheets.horse = () => ({
  cols: 4, cw: 400, ch: 360,
  cells: [
    { m: 'horse:bay', t: 2, label: 'bay, idle' },
    { m: 'horse:bay', s: { speed: 1.8 }, move: true, t: 2, cam: 'side', label: 'walk 1.8 m/s' },
    { m: 'horse:bay', s: { speed: 5 }, move: true, t: 2, cam: 'side', label: 'trot 5 m/s' },
    { m: 'horse:bay', s: { speed: 13 }, move: true, t: 2, cam: 'side', label: 'gallop 13 m/s' },
    ...[0, 0.1, 0.2, 0.3].map((d) => ({ m: 'horse:chestnut', s: { speed: 13 }, move: true, t: 2 + d, cam: 'side', label: `gallop cycle +${d}s` })),
    ...[0, 0.16, 0.32, 0.48].map((d) => ({ m: 'horse:palomino', s: { speed: 1.8 }, move: true, t: 2 + d, cam: 'side', label: `walk cycle +${d}s` })),
    { m: ['horse:bay', 'horse:chestnut', 'horse:palomino', 'horse:black', 'horse:paint'], spacing: 2.0, t: 1, cam: { yaw: 0.35, pitch: 0.22, fov: 40 }, label: 'five coats' },
    { m: 'horse:black', riders: ['cham:tongue'], t: 1.5, label: 'saddled up (tongue)' },
    { m: 'horse:paint', riders: ['cham:tail'], s: { speed: 13 }, move: true, t: 2, cam: 'side', label: 'rider at a gallop (tail)' },
    { m: 'horse:bay', t: 10, label: 'left standing 10 s (rests a hoof, grazes)' },
    { m: 'horse:bay', cam: 'top', label: 'top' },
    { m: 'horse:bay', cam: 'back', label: 'back' },
    { m: 'horse:chestnut', cam: 'front', label: 'front' },
    { m: 'horse:bay', riders: ['cham:eyes'], cam: { yaw: Math.PI + 0.3, pitch: 0.32, dist: 6.2, fov: 58, h: 1.5 }, label: 'riding camera 6.2 m' },
  ],
});
const PLANE_RIDERS = ['cham:tongue', 'cham:scales', 'cham:tail'];
sheets.plane = () => ({
  cols: 4, cw: 480, ch: 380,
  cells: [
    { m: 'plane', t: 2, label: 'parked (tail down, 0.1 rad)' },
    { m: 'plane', t: 2, cam: 'side', label: 'side' },
    { m: 'plane', t: 2, cam: 'front', label: 'front' },
    { m: 'plane', t: 2, cam: 'top', label: 'top' },
    { m: 'plane', t: 2, cam: 'back', riders: PLANE_RIDERS, cargo: true, label: 'back: 3 riders + Golden Egg' },
    { m: 'plane', t: 2, riders: PLANE_RIDERS, cargo: true, cam: { yaw: 0.9, pitch: 0.42, fov: 34, zoom: 0.5, h: 0.9 }, label: 'cockpits close' },
    { m: 'plane', t: 2, riders: ['cham:eyes', 'cham:tongue'], cam: { yaw: -0.7, pitch: 0.55, fov: 34, zoom: 0.48, h: 0.8 }, label: 'empty basket / rear rider cradling' },
    { m: 'plane', s: { throttle: 0.05 }, t: 2.3, cam: { yaw: 0.45, pitch: 0.12, fov: 30, zoom: 0.5, h: 0.5 }, label: 'idling: slow chugging prop, puffs' },
    { m: 'plane', s: { throttle: 1, speed: 12 }, t: 3, riders: PLANE_RIDERS, cargo: true, cam: 'side', label: 'take-off run: tail up, prop disc' },
    { m: 'plane', s: { throttle: 1, speed: 32, air: true, pitch: 0.15, roll: 0.6 }, riders: PLANE_RIDERS, cargo: true, t: 1.5, label: 'flying, banked left' },
    { m: 'plane', s: { throttle: 0.8, speed: 30, air: true, pitch: 0.05, roll: 0 }, rates: [0.6, 0, -1.2], t: 0.5, riders: PLANE_RIDERS, cargo: true, cam: { yaw: Math.PI + 0.6, pitch: 0.35, fov: 40 }, label: 'pulling up + rolling right: controls' },
    { m: 'plane', s: { throttle: 0.6, speed: 30, air: true, pitch: 0.1, roll: 0.3 }, rates: [0, 0.4, 0], t: 1, riders: PLANE_RIDERS, cargo: true, cam: { yaw: Math.PI + 0.25, pitch: 0.3, dist: 13, fov: 58, h: 1.2 }, label: 'chase camera 13 m' },
    { m: 'plane', s: { wrecked: true }, t: 3, label: 'wrecked: smoke, prop stopped' },
    { m: 'plane', riders: PLANE_RIDERS, cargo: true, t: 2, cam: 'fight', label: 'top-down 25 m' },
    { m: 'plane', riders: ['cham:tongue'], t: 2, cam: 'game', label: 'stealth camera 6.2 m' },
    { m: 'plane', t: 2, cam: { yaw: 2.3, pitch: 0.12, fov: 30, zoom: 0.62, h: -0.3 }, label: 'gear, tail wheel, spray bar' },
  ],
});

sheets.plane_detail = () => ({
  cols: 3, cw: 520, ch: 420,
  cells: [
    { m: 'plane', t: 2, cam: { yaw: 0, pitch: 1.45, fov: 30, zoom: 0.42, h: 0.6, target: [0, 1.2, 0.6] }, label: 'centre section from above' },
    { m: 'plane', t: 2, cam: { yaw: -0.5, pitch: 0.6, fov: 24, dist: 4.2, target: [0, 0.95, -2.15] }, label: 'basket (empty)' },
    { m: 'plane', t: 2, cargo: true, cam: { yaw: -0.5, pitch: 0.45, fov: 24, dist: 4.2, target: [0, 1.0, -2.15] }, label: 'basket with the egg (straps)' },
    { m: 'plane', t: 2.2, s: { throttle: 0.05 }, cam: { yaw: 0.35, pitch: 0.1, fov: 26, dist: 5.2, target: [0, 0.4, 2.0] }, label: 'engine' },
    { m: 'plane', t: 2, cam: { yaw: 1.2, pitch: 0.55, fov: 26, dist: 5.5, target: [0, 0.9, 0.0] }, label: 'cockpits (empty)' },
    { m: 'plane', t: 2, riders: ['cham:tongue', 'cham:eyes', 'cham:scales'], cargo: true, cam: { yaw: 1.2, pitch: 0.4, fov: 30, dist: 6.5, target: [0, 1.1, -0.4] }, label: 'cockpits (riders)' },
  ],
});
// ---------------------------------------------------------------- the real world (world.js)
sheets.world = () => ({
  cols: 3, cw: 640, ch: 400, warm: 2,
  views: [
    { at: 'town', eye: [70, 34, -52], look: [0, 0, 6], fov: 50, label: 'town from the trail (high)' },
    { at: 'camp', eye: [-2.5, 3.0, -9], look: [0, 0.7, 0], fov: 50, label: 'posse round the town campfire' },
    { at: 'camp', eye: [-2.5, 3.0, -9], look: [0, 0.7, 0], fov: 50, time: 'campfire', label: 'same, at night (fire lit)' },
    { at: 'buggy', orbit: [Math.PI + 0.6, 7, 3.2], look: [0, 0.8, 0], label: 'buggy where it starts (stealth cam)' },
    { at: 'horses', eye: [5, 3.2, 9], look: [-6, 1, -1], label: 'horses at the rail' },
    { at: 'plane', orbit: [Math.PI + 0.8, 12, 4], look: [0, 1, 0], label: 'plane on the strip' },
    { at: 'nest:magpie', orbit: [0, 34, 9], look: [0, 1, 0], label: 'magpie nest from its entry (~34 m)' },
    { at: 'nest:vulture', orbit: [0, 34, 9], look: [0, 1, 0], label: 'vulture nest from its entry' },
    { at: 'nest:heron', orbit: [0, 34, 9], look: [0, 1, 0], label: 'heron nest from its entry' },
    { at: 'nest:roost', orbit: [0, 16, 6], look: [0, 2, 0], label: 'the Roost: Don Gallo and the Golden Egg' },
    { at: 'nest:magpie', eye: [0, 25, 13.5], look: [0, 0, 0], fov: 46, label: 'fight camera over the magpie hoard' },
    { at: 'nest:magpie', orbit: [0.4, 8, 3], look: [0, 1, 0], label: 'magpie hoard at stealth distance (8 m)' },
    { at: 'landmark:windmill', orbit: [2.2, 30, 7], look: [0, 4, 0], label: 'windmill in its setting' },
    { at: 'landmark:steamboat', orbit: [0.8, 36, 8], look: [0, 2, 0], label: 'steamboat in its setting' },
    { at: 'landmark:sisters', orbit: [1.0, 60, 14], look: [0, 8, 0], label: 'the sisters in their setting' },
    { at: 'pine', orbit: [0.5, 24, 5], look: [0, 2, 0], label: 'scatter: woods' },
    { at: 'cactus', orbit: [0.5, 22, 4], look: [0, 1.5, 0], label: 'scatter: desert' },
    { at: 'reeds', orbit: [0.5, 18, 3], look: [0, 1, 0], label: 'scatter: marsh' },
  ],
});

// ---------------------------------------------------------------- structures
const COVERS = ['scrap', 'wagon', 'crates', 'barrels', 'fence', 'boulder', 'ribcage', 'tent', 'cart', 'reedbed', 'boat', 'logs', 'hut', 'pillar'];
const COVER_GANG = { scrap: 'magpie', wagon: 'magpie', crates: 'rooster', barrels: 'magpie', fence: 'magpie', boulder: 'vulture', ribcage: 'vulture', tent: 'vulture', cart: 'vulture', reedbed: 'heron', boat: 'heron', logs: 'heron', hut: 'heron', pillar: 'rooster' };
sheets.cover = () => ({
  cols: 5, cw: 320, ch: 300,
  cells: COVERS.map((c) => ({ m: `struct:cover:${c}:${COVER_GANG[c]}`, footprint: true, label: `${c} (${COVER_GANG[c]})` })),
});
sheets.cover_top = () => ({
  cols: 5, cw: 260, ch: 260,
  cells: COVERS.map((c) => ({ m: `struct:cover:${c}:${COVER_GANG[c]}`, footprint: true, cam: 'top', label: `${c} top` })),
});
// eggs where entities.js puts them: central ring r 1.15 at y+0.55, hoard pile at y+0.62, clutch pair at +-0.45 y+0.4
const ringEggs = (g) => Array.from({ length: 6 }, (_, i) => ({ m: `egg:0:${g}`, p: [Math.sin((i / 6) * Math.PI * 2) * 1.15, 0.55, Math.cos((i / 6) * Math.PI * 2) * 1.15] }));
const pileEggs = (g, n) => Array.from({ length: n }, (_, i) => ({ m: `egg:0:${g}`, p: [Math.sin(i * 2.4) * 0.3 * Math.sqrt(i + 0.5), 0.62 + (i > 9 ? 0.25 : 0), Math.cos(i * 2.4) * 0.3 * Math.sqrt(i + 0.5)] }));
const GI = { magpie: 1, vulture: 2, heron: 3, rooster: 4 };
const SEATED = (roles) => roles.map((r, k) => { const a = k * (Math.PI / 4) * (8 / roles.length) * (roles.length === 8 ? 1 : 1); return { m: `cham:${r}`, s: { seated: true, talking: k === 1 }, p: [Math.sin(a) * 3.4, 0, Math.cos(a) * 3.4], r: a + Math.PI }; });
sheets.nest = () => ({
  cols: 4, cw: 380, ch: 360,
  cells: [
    ...GANGS.map((g) => ({ m: `struct:hoard:${g}`, extras: [...ringEggs(GI[g]), { m: `bird:sitter:${g}`, s: 'idle' }], label: `hoard ${g} + sitter + 6 eggs` })),
    ...GANGS.map((g) => ({ m: `struct:clutch:${g}`, extras: [{ m: `egg:0:${GI[g]}`, p: [0.45, 0.4, 0] }, { m: `egg:0:${GI[g]}`, p: [-0.45, 0.4, 0] }], cam: { yaw: 0.7, pitch: 0.45, fov: 30 }, label: `clutch ${g} + 2 eggs` })),
    ...GANGS.map((g) => ({ m: `struct:perch:${g}`, extras: [{ m: `bird:sentry:${g}`, s: 'idle' }], label: `sentry post ${g} + sentry` })),
    { m: 'struct:hoard:rooster:final', extras: [{ m: 'egg:1:4', p: [0, 1.5, 0] }], label: 'final hoard (Golden Egg pedestal)' },
    { m: 'struct:hoard:magpie', extras: pileEggs(1, 12), cam: { yaw: 0.6, pitch: 0.7, fov: 30 }, label: 'hoard with 12 stolen eggs piled' },
    { m: 'struct:hitch', extras: [{ m: 'buggy', p: [0, 0.97, 0] }], cam: { yaw: 0.9, pitch: 0.3, fov: 40, zoom: 1.6 }, label: 'hitch + parked buggy' },
    { m: 'struct:camp', label: 'camp (lit)', time: 'dusk' },
    { m: 'struct:camp', extras: SEATED(['tongue', 'tail', 'eyes', 'scales', 'tongue', 'tail', 'eyes', 'scales']), cam: { yaw: 0.6, pitch: 0.55, fov: 36 }, label: 'camp, posse of 8 seated', time: 'dusk' },
    { m: 'struct:camp', cam: 'top', label: 'camp top', time: 'dusk' },
    { m: 'struct:camp', extras: SEATED(['tongue', 'tail']).slice(0, 2), cam: { yaw: 0.2, pitch: 0.2, fov: 26, h: 0.6, dist: 7 }, label: 'seat height check', time: 'morning' },
  ],
});
sheets.buildings = () => ({
  cols: 3, cw: 520, ch: 420,
  cells: ['saloon', 'store', 'sheriff', 'bank', 'stable', 'barn', 'hotel', 'smithy', 'hangar'].map((b) => ({ m: `struct:building:${b}`, cam: { yaw: 0.6, pitch: 0.22, fov: 32 }, label: b })),
});
sheets.buildings_back = () => ({
  cols: 3, cw: 520, ch: 420,
  cells: ['saloon', 'store', 'sheriff', 'bank', 'stable', 'barn', 'hotel', 'smithy', 'hangar'].map((b) => ({ m: `struct:building:${b}`, cam: { yaw: Math.PI + 0.6, pitch: 0.22, fov: 32 }, label: `${b} back` })),
});
// the real town layout (world.js _buildTown), centred on the town campfire in the street
const TOWN_C = [6, 2];
const TOWN = [['saloon', -34, -17, 0], ['store', -14, -17, 0], ['sheriff', 6, -17, 0], ['bank', 26, -18, 0], ['stable', -52, 17, Math.PI], ['barn', -28, 18, Math.PI], ['hotel', -4, 17, Math.PI], ['smithy', 18, 17, Math.PI]];
const townExtras = () => [...TOWN.map(([b, x, z, r]) => ({ m: `struct:building:${b}`, p: [x - TOWN_C[0], 0, z - TOWN_C[1]], r })), { m: 'struct:watertower', p: [44 - TOWN_C[0], 0, 14 - TOWN_C[1]], r: 0.4 }];
sheets.street = () => ({
  cols: 2, cw: 780, ch: 480,
  cells: [
    { m: 'struct:camp', extras: townExtras(), shadowR: 70, groundSize: 260, cam: { yaw: -Math.PI / 2, pitch: 0.08, fov: 55, dist: 36, target: [-12, 3, 0] }, label: 'main street looking east' },
    { m: 'struct:camp', extras: townExtras(), shadowR: 70, groundSize: 260, cam: { yaw: Math.PI / 2 - 0.15, pitch: 0.1, fov: 55, dist: 34, target: [-14, 3, 0] }, label: 'main street looking west' },
    { m: 'struct:camp', extras: townExtras(), shadowR: 70, groundSize: 260, cam: { yaw: 0, pitch: 1.1, fov: 50, dist: 75, target: [-8, 0, 0] }, label: 'town from above' },
    { m: 'struct:camp', extras: townExtras(), shadowR: 70, groundSize: 260, cam: { yaw: 0, pitch: Math.atan2(25, 13.5), fov: 46, dist: Math.hypot(25, 13.5), target: [-20, 0, -14] }, label: 'fight camera over the store' },
  ],
});
sheets.buildings_top = () => ({
  cols: 3, cw: 400, ch: 360,
  cells: ['saloon', 'store', 'sheriff', 'bank', 'stable', 'barn', 'hotel', 'smithy', 'hangar'].map((b) => ({ m: `struct:building:${b}`, cam: 'top', label: `${b} top` })),
});
sheets.landmarks = () => ({
  cols: 3, cw: 520, ch: 420,
  cells: [...['windmill', 'arch', 'sisters', 'steamboat', 'prickly', 'mine', 'hollow', 'lookout'].map((l) => ({ m: `struct:landmark:${l}`, label: l })), { m: 'struct:watertower', label: 'water tower' }],
});
sheets.landmarks_alt = () => ({
  cols: 3, cw: 520, ch: 420,
  cells: [
    ...['windmill', 'arch', 'sisters', 'steamboat', 'prickly', 'mine', 'hollow', 'lookout'].map((l) => ({ m: `struct:landmark:${l}`, t: 2.3, cam: { yaw: Math.PI + 0.7, pitch: 0.3, fov: 40 }, label: `${l} from behind (t 2.3)` })),
    { m: 'struct:watertower', cam: { yaw: Math.PI + 0.7, pitch: 0.3, fov: 40 }, label: 'water tower from behind' },
    ...['windmill', 'arch', 'sisters', 'steamboat', 'prickly', 'mine', 'hollow', 'lookout'].map((l) => ({ m: `struct:landmark:${l}`, cam: 'top', label: `${l} top` })),
    { m: 'struct:watertower', cam: 'top', label: 'water tower top' },
  ],
});
const PROPS = ['pine', 'oak', 'cactus', 'rock', 'bush', 'scrub', 'deadtree', 'stump', 'bones', 'reeds'];
// where each prop grows (world.js _scatterProps), so tinted props get their real ground colour
const PROP_GROUND = { pine: 'forest', oak: 'grass', cactus: 'sand', rock: 'sand', bush: 'grass', scrub: 'sand', deadtree: 'sand', stump: 'forest', bones: 'sand', reeds: 'reed' };
const GROUND_HEX = { forest: 0x55703f, grass: 0x8ba353, sand: 0xd7a862, reed: 0x77984a, rock: 0x7e746c, marsh: 0x4c8177 };
sheets.props = () => ({
  cols: 6, cw: 260, ch: 260,
  cells: PROPS.flatMap((p) => [0, 1, 2].map((v) => ({ m: `prop:${p}:${v}:${PROP_GROUND[p]}`, ground: GROUND_HEX[PROP_GROUND[p]], label: `${p} ${v}` }))),
});
// the scatter at game distances: a stand of each family from the stealth camera and from the
// fight camera, on its own ground
const stand = (p, n = 7, gap = 3.2) => Array.from({ length: n }, (_, i) => ({ m: `prop:${p}:${i % 3}:${PROP_GROUND[p]}`, p: [((i % 4) - 1.5) * gap + (i > 3 ? gap / 2 : 0), 0, (i > 3 ? -2 * gap : -gap) + ((i * 37) % 7) * 0.12], r: i * 1.3 }));
sheets.props_far = () => ({
  cols: 4, cw: 390, ch: 300,
  cells: [
    ...['pine', 'oak', 'cactus', 'rock', 'bush', 'scrub', 'deadtree', 'reeds'].map((p) => ({ m: `prop:${p}:0:${PROP_GROUND[p]}`, extras: stand(p, 7, ['pine', 'oak'].includes(p) ? 5 : ['bush', 'scrub', 'reeds'].includes(p) ? 1.8 : 3), ground: GROUND_HEX[PROP_GROUND[p]], cam: { yaw: 0.6, pitch: 0.28, fov: 58, dist: ['pine', 'oak'].includes(p) ? 16 : 8.5, h: ['pine', 'oak'].includes(p) ? 3 : 0.8 }, label: `${p} at stealth distance` })),
    ...['pine', 'oak', 'rock', 'bones'].map((p) => ({ m: `prop:${p}:1:${PROP_GROUND[p]}`, extras: stand(p, 7, 3.5), ground: GROUND_HEX[PROP_GROUND[p]], cam: 'fight', label: `${p} from the fight camera` })),
  ],
});

module.exports = sheets;
