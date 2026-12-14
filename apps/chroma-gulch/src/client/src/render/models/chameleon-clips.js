// Additive one-shot clips for the chameleon rig. Each key is [time, { channel: [x, y, z] }, ease]
// where the ease applies to the segment arriving at the key ('cr' Catmull-Rom by default, 's'
// smoothstep, 'in', 'out', 'lin'). Every clip starts and ends at the zero pose, so it can be laid
// over any state. Channels:
//   bones (rotation offsets, rad): hips spine chest neck head jaw hat shL/R armL/R foreL/R handL/R
//     arm x- swings forward/up, arm z+ lifts out to the side, arm y- turns a bent forearm inward,
//     fore x- bends the elbow, head/neck/spine x+ bends forward/down, jaw x+ opens, sh z+ shrugs.
//     Right-side channels are mirrored (same numbers = symmetric pose).
//   rig [x, y, z]     hips offset (m)          sq [stretch]           ftL/ftR [out, up, fwd] foot target (m)
//   tongue [ext 0..1, wobble]    tailC [uncurl 0..1, sway, lift]    eyes [converge, up, diverge]
//   hatT [-, lift, fwd] (m)      prop [drawn 0/1]                     look [-, yaw, -]

const Z = {};

// ---- arm shorthands -------------------------------------------------------------
const armsUp = (x = -2.7, z = 0.45, f = -0.25) => ({ armL: [x, 0, z], armR: [x, 0, z], foreL: [f, 0, 0], foreR: [f, 0, 0] });

export const CHAM_CLIPS = {
  // ---------------------------------------------------------------- generic one-shots
  hurt: {
    dur: 0.55,
    keys: [
      [0, Z],
      [0.07, { hips: [-0.22, 0.1, 0.12], spine: [-0.28, 0, 0], chest: [-0.12, 0, 0], head: [-0.4, 0.2, 0.25], jaw: [0.45], armL: [-0.7, 0, 0.8], armR: [-0.5, 0, 0.65], foreL: [-1.1], foreR: [-1.2], eyes: [0, 0.35, 0.7], rig: [0, -0.03, -0.07], tailC: [0.3, 0.4, 0.4], sq: [-0.06] }, 'out'],
      [0.22, { hips: [-0.12, 0.06, 0.06], spine: [-0.14], head: [-0.15, 0.1, 0.12], jaw: [0.2], armL: [-0.35, 0, 0.4], armR: [-0.25, 0, 0.3], foreL: [-0.6], foreR: [-0.6], eyes: [0, 0.1, 0.3], rig: [0, -0.02, -0.04], tailC: [0.15, 0.2, 0.2] }],
      [0.55, Z, 's'],
    ],
  },
  jump: {
    dur: 0.42,
    keys: [
      [0, Z],
      [0.1, { ...armsUp(-2.2, 0.35, -0.2), sq: [0.12], head: [-0.25], spine: [-0.1], tailC: [0.6, 0, 0.3], jaw: [0.2] }, 'out'],
      [0.42, Z, 's'],
    ],
  },
  land: {
    dur: 0.45,
    keys: [
      [0, Z],
      [0.06, { armL: [0.25, 0, 0.75], armR: [0.25, 0, 0.75], foreL: [-0.6], foreR: [-0.6], spine: [0.25], head: [0.15], rig: [0, -0.06, 0], tailC: [0, 0, -0.3] }, 'out'],
      [0.45, Z, 's'],
    ],
  },
  toss: {
    dur: 0.62,
    keys: [
      [0, Z],
      [0.2, { armR: [0.85, 0, 0.35], foreR: [-1.2], chest: [-0.1, -0.45, 0], spine: [0, -0.2, 0], head: [-0.15, 0.25, 0], armL: [-0.6, 0, 0.3], ftR: [0, 0, -0.06] }, 's'],
      [0.3, { armR: [-2.4, 0, 0.15], foreR: [-0.2], handR: [-0.4], chest: [0.1, 0.4, 0], spine: [0.1, 0.25, 0], head: [-0.2, -0.1, 0], armL: [-0.2, 0, 0.5], ftR: [0, 0, 0.05] }, 'in'],
      [0.42, { armR: [-1.7, 0, 0.1], foreR: [-0.1], chest: [0.15, 0.3, 0], spine: [0.1, 0.15, 0], head: [-0.1], ftR: [0, 0, 0.05] }],
      [0.62, Z, 's'],
    ],
  },
  pickup: {
    dur: 0.75,
    keys: [
      [0, Z],
      [0.28, { rig: [0, -0.2, 0.02], hips: [0.35], spine: [0.45], chest: [0.25], head: [0.3], armL: [-0.9, -0.3, 0.05], armR: [-0.9, -0.3, 0.05], foreL: [-0.35], foreR: [-0.35], tailC: [0, 0, 0.35], ftL: [0.03, 0, 0.06], ftR: [0.03, 0, -0.04] }, 's'],
      [0.4, { rig: [0, -0.21, 0.02], hips: [0.33], spine: [0.42], chest: [0.22], head: [0.25], armL: [-0.85, -0.45, 0], armR: [-0.85, -0.45, 0], foreL: [-0.6], foreR: [-0.6], tailC: [0, 0, 0.35], ftL: [0.03, 0, 0.06], ftR: [0.03, 0, -0.04] }],
      [0.75, Z, 's'],
    ],
  },
  deposit: {
    dur: 0.75,
    keys: [
      [0, Z],
      [0.3, { rig: [0, -0.1, 0.06], hips: [0.25], spine: [0.4], chest: [0.15], head: [0.35], armL: [-0.7, 0, 0], armR: [-0.7, 0, 0], foreL: [0.6], foreR: [0.6], ftL: [0, 0, 0.1] }, 's'],
      [0.42, { rig: [0, -0.12, 0.06], hips: [0.25], spine: [0.42], chest: [0.15], head: [0.4], armL: [-0.75, 0, 0.25], armR: [-0.75, 0, 0.25], foreL: [0.5], foreR: [0.5], handL: [0.4], handR: [0.4], ftL: [0, 0, 0.1] }],
      [0.75, Z, 's'],
    ],
  },
  vote: {
    dur: 1.7,
    keys: [
      [0, Z],
      [0.25, { armR: [-2.95, 0, 0.12], foreR: [-0.15], handR: [-0.2], shR: [0, 0, 0.25], chest: [0, 0, 0.08], head: [-0.15, -0.15, 0], eyes: [0, 0.3, 0] }, 'out'],
      [0.4, { armR: [-2.85, 0, 0.12], foreR: [-0.1], shR: [0, 0, 0.22], chest: [0, 0, 0.06], head: [-0.12, -0.12, 0], eyes: [0, 0.25, 0] }],
      [1.35, { armR: [-2.85, 0, 0.12], foreR: [-0.1], shR: [0, 0, 0.22], chest: [0, 0, 0.06], head: [-0.1, -0.1, 0], eyes: [0, 0.2, 0] }],
      [1.7, Z, 's'],
    ],
  },
  whistle: {
    // subtle on purpose: a sideways glance, pursed lips, a tiny tilt
    dur: 0.5,
    keys: [
      [0, Z],
      [0.12, { jaw: [-0.02], head: [-0.07, 0.08, 0.06], eyes: [0, 0.25, 0.35], neck: [-0.03] }],
      [0.36, { jaw: [-0.02], head: [-0.06, 0.1, 0.05], eyes: [0, 0.2, 0.3], neck: [-0.03] }],
      [0.5, Z, 's'],
    ],
  },
  cheer: {
    dur: 1.05,
    keys: [
      [0, Z],
      [0.12, { rig: [0, -0.07, 0], spine: [0.15], armL: [-0.3, 0, 0.3], armR: [-0.3, 0, 0.3], foreL: [-1.2], foreR: [-1.2] }, 's'],
      [0.3, { rig: [0, 0.16, 0], ...armsUp(-2.75, 0.55, -0.3), head: [-0.35], jaw: [0.55], sq: [0.1], tailC: [0.4, 0, 0.5], ftL: [0, 0.12, 0], ftR: [0, 0.12, 0], eyes: [0, 0.4, 0] }, 'out'],
      [0.5, { rig: [0, 0.02, 0], ...armsUp(-2.6, 0.6, -0.4), head: [-0.3], jaw: [0.5], tailC: [0.3, 0.3, 0.4] }],
      [0.7, { rig: [0, 0.0, 0], ...armsUp(-2.7, 0.5, -0.3), head: [-0.25], jaw: [0.4], tailC: [0.2, -0.3, 0.3] }],
      [1.05, Z, 's'],
    ],
  },
  defeat: {
    hold: true,
    dur: 1.6,
    keys: [
      [0, Z],
      [0.18, { hips: [-0.25, 0.3, 0.1], spine: [-0.2], head: [-0.4, 0.3, 0.2], armL: [-0.4, 0, 0.9], armR: [-0.3, 0, 0.7], foreL: [-0.6], foreR: [-0.5], jaw: [0.5], rig: [0, -0.04, -0.08], eyes: [0, 0.4, 0.9] }, 'out'],
      [0.5, { hips: [0.2, 0.2, 0.2], spine: [0.3, 0, 0.1], head: [0.3, 0.2, 0.3], armL: [0.1, 0, 0.5], armR: [0.1, 0, 0.4], foreL: [-0.2], foreR: [-0.3], jaw: [0.4], rig: [0, -0.28, 0], ftL: [0.05, 0, 0.12], ftR: [0.08, 0, 0.18], tailC: [0.7, 0.3, -0.4], eyes: [0.5, -0.3, 0] }, 's'],
      [0.75, { hips: [-0.1, 0.1, 0.35], spine: [0.45, 0, 0.2], head: [0.6, 0.3, 0.45], armL: [0.15, 0, 0.35], armR: [0.15, 0, 0.3], foreL: [-0.1], foreR: [-0.15], jaw: [0.55], rig: [0, -0.4, 0.02], ftL: [0.06, 0, 0.22], ftR: [0.1, 0, 0.3], tailC: [0.85, 0.4, -0.5], sq: [-0.05], eyes: [0.8, -0.4, 0] }],
      [1.6, { hips: [-0.1, 0.1, 0.38], spine: [0.5, 0, 0.22], head: [0.7, 0.3, 0.5], armL: [0.15, 0, 0.32], armR: [0.15, 0, 0.3], foreL: [-0.1], foreR: [-0.15], jaw: [0.5], rig: [0, -0.42, 0.02], ftL: [0.06, 0, 0.24], ftR: [0.1, 0, 0.32], tailC: [0.9, 0.45, -0.55], sq: [-0.05], eyes: [0.8, -0.4, 0] }, 's'],
    ],
  },

  // ---------------------------------------------------------------- emotes
  emote_howdy: { // a hat tip and a nod
    dur: 1.5,
    keys: [
      [0, Z],
      [0.3, { armR: [-2.25, -0.2, 0.55], foreR: [-1.55], handR: [-0.3], head: [0.0, -0.1, 0.05], chest: [0, -0.1, 0] }, 's'],
      [0.55, { armR: [-2.45, -0.2, 0.6], foreR: [-1.45], handR: [-0.4], hatT: [0, 0.07, 0.01], hat: [-0.45, 0, 0.12], head: [0.28, -0.12, 0.08], chest: [0.08, -0.1, 0], jaw: [0.15], eyes: [0, 0.1, 0] }, 'out'],
      [0.95, { armR: [-2.4, -0.2, 0.6], foreR: [-1.5], handR: [-0.35], hatT: [0, 0.06, 0.01], hat: [-0.4, 0, 0.1], head: [0.18, -0.1, 0.06], chest: [0.05, -0.08, 0], jaw: [0.1] }],
      [1.5, Z, 's'],
    ],
  },
  emote_point: {
    dur: 1.35,
    keys: [
      [0, Z],
      [0.12, { armR: [-0.6, 0, 0.3], foreR: [-1.4], chest: [-0.05, -0.2, 0] }, 's'],
      [0.26, { armR: [-1.65, 0, 0.05], foreR: [-0.05], handR: [-0.25], chest: [0.12, 0.15, 0], spine: [0.08], head: [0.05, 0.12, 0], eyes: [0.7, 0, 0], ftR: [0, 0, 0.08] }, 'out'],
      [1.0, { armR: [-1.6, 0, 0.05], foreR: [-0.08], handR: [-0.2], chest: [0.1, 0.12, 0], spine: [0.06], head: [0.05, 0.1, 0], eyes: [0.7, 0, 0], ftR: [0, 0, 0.08] }],
      [1.35, Z, 's'],
    ],
  },
  emote_laugh: {
    dur: 1.7,
    keys: [
      [0, Z],
      [0.18, { spine: [-0.25], chest: [-0.15], head: [-0.45], jaw: [0.6], armL: [-0.55, -0.6, 0.1], foreL: [-1.35], armR: [0.1, 0, 0.45], foreR: [-0.4], eyes: [0, 0.4, -0.3], rig: [0, 0.03, 0] }, 'out'],
      [0.36, { spine: [-0.2], chest: [-0.1], head: [-0.38], jaw: [0.25], armL: [-0.55, -0.6, 0.1], foreL: [-1.35], armR: [0.0, 0, 0.5], foreR: [-0.5], rig: [0, -0.02, 0], eyes: [0, 0.3, -0.3] }],
      [0.54, { spine: [-0.26], chest: [-0.15], head: [-0.48], jaw: [0.65], armL: [-0.55, -0.6, 0.1], foreL: [-1.35], armR: [0.2, 0, 0.4], foreR: [-0.3], rig: [0, 0.03, 0], eyes: [0, 0.4, -0.3] }],
      [0.72, { spine: [-0.2], chest: [-0.1], head: [-0.38], jaw: [0.25], armL: [-0.55, -0.6, 0.1], foreL: [-1.35], armR: [0.0, 0, 0.5], foreR: [-0.5], rig: [0, -0.02, 0] }],
      [0.92, { spine: [0.35], chest: [0.2], head: [0.25], jaw: [0.55], armL: [-0.55, -0.6, 0.1], foreL: [-1.35], armR: [-0.6, 0, 0.2], foreR: [-0.3], rig: [0, -0.06, 0], tailC: [0.3, 0.5, 0.2] }],
      [1.2, { spine: [0.3], chest: [0.15], head: [0.2], jaw: [0.35], armL: [-0.5, -0.6, 0.1], foreL: [-1.3], armR: [-0.4, 0, 0.25], foreR: [-0.4], rig: [0, -0.04, 0] }],
      [1.7, Z, 's'],
    ],
  },
  emote_shrug: {
    dur: 1.25,
    keys: [
      [0, Z],
      [0.25, { shL: [0, 0, 0.35], shR: [0, 0, 0.35], armL: [-0.2, 0.9, 0.45], armR: [-0.2, 0.9, 0.45], foreL: [-1.35], foreR: [-1.35], handL: [0.3], handR: [0.3], head: [-0.05, 0, 0.3], neck: [0, 0, 0.1], jaw: [0.12], eyes: [0, 0.45, 0.3], rig: [0, 0.02, 0] }, 'out'],
      [0.8, { shL: [0, 0, 0.32], shR: [0, 0, 0.32], armL: [-0.2, 0.9, 0.42], armR: [-0.2, 0.9, 0.42], foreL: [-1.3], foreR: [-1.3], handL: [0.3], handR: [0.3], head: [-0.05, 0, 0.28], neck: [0, 0, 0.1], jaw: [0.1], eyes: [0, 0.4, 0.3] }],
      [1.25, Z, 's'],
    ],
  },
  emote_cheer: {
    dur: 1.05,
    keys: [
      [0, Z],
      [0.12, { rig: [0, -0.07, 0], spine: [0.15], armL: [-0.3, 0, 0.3], armR: [-0.3, 0, 0.3], foreL: [-1.2], foreR: [-1.2] }, 's'],
      [0.3, { rig: [0, 0.16, 0], ...armsUp(-2.75, 0.55, -0.3), head: [-0.35], jaw: [0.55], sq: [0.1], tailC: [0.4, 0, 0.5], ftL: [0, 0.12, 0], ftR: [0, 0.12, 0] }, 'out'],
      [0.55, { rig: [0, 0.01, 0], ...armsUp(-2.6, 0.6, -0.5), head: [-0.3], jaw: [0.5], tailC: [0.3, 0.3, 0.4] }],
      [0.75, { ...armsUp(-2.7, 0.5, -0.3), head: [-0.25], jaw: [0.4], tailC: [0.2, -0.3, 0.3] }],
      [1.05, Z, 's'],
    ],
  },
  emote_accuse: {
    dur: 1.65,
    keys: [
      [0, Z],
      [0.18, { armR: [-0.3, 0, 0.4], foreR: [-1.5], chest: [-0.12, -0.3, 0], head: [-0.15], rig: [0, 0.02, -0.03] }, 's'],
      [0.32, { armR: [-1.6, 0, 0.0], foreR: [0], handR: [-0.3], armL: [-0.2, 0.5, 0.65], foreL: [-1.75], chest: [0.15, 0.25, 0], spine: [0.22], neck: [0.15], head: [-0.15, 0.1, 0], jaw: [0.4], eyes: [0.9, -0.1, 0], ftR: [0, 0, 0.14], rig: [0, -0.04, 0.05] }, 'out'],
      [0.5, { armR: [-1.55, 0, 0.0], foreR: [0], handR: [-0.25], armL: [-0.2, 0.5, 0.65], foreL: [-1.75], chest: [0.14, 0.22, 0], spine: [0.2], neck: [0.15], head: [-0.1, 0.1, 0], jaw: [0.15], eyes: [0.9, -0.1, 0], ftR: [0, 0, 0.14], rig: [0, -0.04, 0.05] }],
      [0.65, { armR: [-1.65, 0, 0.0], foreR: [0], handR: [-0.35], armL: [-0.2, 0.5, 0.65], foreL: [-1.75], chest: [0.16, 0.24, 0], spine: [0.22], neck: [0.16], head: [-0.12, 0.1, 0], jaw: [0.35], eyes: [0.9, -0.1, 0], ftR: [0, 0, 0.14], rig: [0, -0.04, 0.05] }],
      [1.25, { armR: [-1.55, 0, 0.0], foreR: [0], armL: [-0.2, 0.5, 0.65], foreL: [-1.75], chest: [0.12, 0.2, 0], spine: [0.18], neck: [0.12], head: [-0.08, 0.1, 0], jaw: [0.1], eyes: [0.9, -0.1, 0], ftR: [0, 0, 0.14], rig: [0, -0.03, 0.04] }],
      [1.65, Z, 's'],
    ],
  },
  emote_sorry: { // hat off, held to the chest, eyes down
    dur: 1.9,
    keys: [
      [0, Z],
      [0.3, { armR: [-2.35, -0.2, 0.5], foreR: [-1.5], head: [0.05], hatT: [0, 0.02, 0] }, 's'],
      [0.75, { armR: [-0.9, -0.7, 0.1], foreR: [-1.75], hatT: [0, -0.48, 0.2], hat: [-1.25, 0, 0], head: [0.42], neck: [0.2], spine: [0.15], chest: [0.08], eyes: [0, -0.35, 0], armL: [-0.15, 0, 0.05], tailC: [0, 0, -0.3] }, 's'],
      [1.45, { armR: [-0.9, -0.7, 0.1], foreR: [-1.75], hatT: [0, -0.48, 0.2], hat: [-1.25, 0, 0], head: [0.38], neck: [0.18], spine: [0.14], chest: [0.08], eyes: [0, -0.2, 0.2], armL: [-0.15, 0, 0.05], tailC: [0, 0, -0.3], ftL: [0, 0.03, 0.02] }],
      [1.9, Z, 's'],
    ],
  },
  emote_thanks: { // a deep bow with a hand on the heart
    dur: 1.6,
    keys: [
      [0, Z],
      [0.35, { armR: [-0.8, -0.75, 0.1], foreR: [-1.8], armL: [0.1, 0, 0.55], foreL: [-0.3], hips: [0.2], spine: [0.4], chest: [0.22], head: [0.25], tailC: [0, 0, 0.45] }, 's'],
      [1.0, { armR: [-0.8, -0.75, 0.1], foreR: [-1.8], armL: [0.1, 0, 0.6], foreL: [-0.3], hips: [0.22], spine: [0.42], chest: [0.22], head: [0.22], tailC: [0, 0, 0.45], eyes: [0, -0.1, 0] }],
      [1.6, Z, 's'],
    ],
  },

  // ---------------------------------------------------------------- role attacks
  attack_tongue: { // lash: rear back, open wide, fire, stick, reel in
    dur: 0.62,
    keys: [
      [0, Z],
      [0.12, { head: [-0.28], neck: [-0.15], chest: [-0.16], spine: [-0.06], jaw: [0.2], rig: [0, -0.02, -0.05], armL: [0.2, 0, 0.3], armR: [0.2, 0, 0.3], eyes: [0.8, 0, 0] }, 's'],
      [0.2, { head: [0.12], neck: [0.12], chest: [0.18], spine: [0.08], jaw: [0.75], tongue: [1, 0.2], rig: [0, -0.03, 0.06], armL: [0.35, 0, 0.45], armR: [0.35, 0, 0.45], eyes: [0.9, 0, 0], ftL: [0, 0, 0.08] }, 'out'],
      [0.32, { head: [0.1], neck: [0.1], chest: [0.15], spine: [0.06], jaw: [0.7], tongue: [1, 0.8], rig: [0, -0.03, 0.06], armL: [0.3, 0, 0.4], armR: [0.3, 0, 0.4], eyes: [0.9, 0, 0], ftL: [0, 0, 0.08] }, 'lin'],
      [0.5, { head: [-0.08], jaw: [0.35], tongue: [0, 0.3], chest: [0.02], eyes: [0.5, 0, 0], ftL: [0, 0, 0.04] }, 'in'],
      [0.62, Z, 's'],
    ],
  },
  ability_tongue: { // long reach snatch: a longer stick and a satisfied chomp
    dur: 0.9,
    keys: [
      [0, Z],
      [0.14, { head: [-0.3], neck: [-0.15], chest: [-0.18], jaw: [0.25], rig: [0, -0.04, -0.06], eyes: [0.9, 0.05, 0], armL: [-0.4, 0, 0.2], foreL: [-1.2] }, 's'],
      [0.24, { head: [0.1], neck: [0.1], chest: [0.15], jaw: [0.8], tongue: [1, 0.15], rig: [0, -0.04, 0.05], eyes: [0.95, 0, 0], armL: [-0.5, 0, 0.3], foreL: [-1.3], ftL: [0, 0, 0.1] }, 'out'],
      [0.46, { head: [0.08], neck: [0.08], chest: [0.12], jaw: [0.75], tongue: [1, 0.6], rig: [0, -0.04, 0.05], eyes: [0.95, 0, 0], armL: [-0.5, 0, 0.3], foreL: [-1.3], ftL: [0, 0, 0.1] }, 'lin'],
      [0.62, { head: [-0.22], neck: [-0.1], chest: [-0.12], jaw: [0.4], tongue: [0, 0.2], rig: [0, -0.02, -0.04], ftL: [0, 0, 0.05] }, 'in'],
      [0.72, { head: [0.1], jaw: [0.0], chest: [0.05] }],
      [0.9, Z, 's'],
    ],
  },
  super_tongue: { // reel in: lasso the tongue overhead, then a mighty yank
    dur: 1.7,
    keys: [
      [0, Z],
      [0.2, { head: [-0.5], neck: [-0.2], jaw: [0.8], tongue: [0.3, 0.3], ...armsUp(-1.2, 0.9, -0.8), rig: [0, 0.03, 0], eyes: [0, 0.6, 0.5] }, 's'],
      [0.5, { head: [-0.55], neck: [-0.2], jaw: [0.8], tongue: [1, 0.3], ...armsUp(-1.0, 1.0, -0.8), rig: [0, 0.04, 0], eyes: [0, 0.7, 0.5], chest: [0, 0.3, 0] }, 'out'],
      [1.1, { head: [-0.55], neck: [-0.2], jaw: [0.8], tongue: [1, 0.3], ...armsUp(-1.0, 1.0, -0.8), rig: [0, 0.04, 0], eyes: [0, 0.7, 0.5], chest: [0, -0.3, 0] }],
      [1.35, { head: [0.25], neck: [0.2], chest: [0.25], spine: [0.15], jaw: [0.5], tongue: [0, 0.4], armL: [0.6, 0, 0.5], armR: [0.6, 0, 0.5], rig: [0, -0.06, -0.05], ftL: [0, 0, -0.08] }, 'in'],
      [1.7, Z, 's'],
    ],
  },
  attack_tail: { // tail sweep: twist away, then whip around with the tail flung straight
    dur: 0.62,
    keys: [
      [0, Z],
      [0.16, { hips: [0.1, 0.75, 0], spine: [0.05, 0.3, 0], chest: [0, 0.25, 0], head: [0, -0.6, 0], tailC: [0.6, 0.7, 0.15], rig: [0, -0.06, 0], armL: [-0.3, 0, 0.7], armR: [-0.3, 0, 0.7] }, 's'],
      [0.3, { hips: [0.15, -1.6, 0], spine: [0.05, -0.5, 0], chest: [0, -0.3, 0], head: [0, 0.9, 0], tailC: [1, -1.6, 0.25], rig: [0, -0.09, 0], armL: [-0.6, 0, 1.1], armR: [-0.6, 0, 1.1], jaw: [0.3] }, 'out'],
      [0.42, { hips: [0.1, -1.1, 0], spine: [0, -0.3, 0], head: [0, 0.6, 0], tailC: [0.8, -1.0, 0.1], rig: [0, -0.06, 0], armL: [-0.3, 0, 0.8], armR: [-0.3, 0, 0.8] }],
      [0.62, Z, 's'],
    ],
  },
  ability_tail: { // brace stomp
    dur: 0.7,
    keys: [
      [0, Z],
      [0.16, { rig: [0, 0.07, 0], sq: [0.06], armL: [-1.1, -0.9, -0.2], armR: [-1.1, -0.9, -0.2], foreL: [-1.6], foreR: [-1.6], tailC: [0.3, 0, 0.6], ftL: [0.04, 0.1, 0] }, 'out'],
      [0.28, { rig: [0, -0.1, 0], sq: [-0.12], armL: [-1.1, -0.9, -0.2], armR: [-1.1, -0.9, -0.2], foreL: [-1.6], foreR: [-1.6], tailC: [0.3, 0, -0.5], spine: [0.2], head: [0.1], jaw: [0.3], ftL: [0.06, 0, 0] }, 'in'],
      [0.7, Z, 's'],
    ],
  },
  super_tail: { // tail slam: crouch, leap, tail overhead, SLAM
    dur: 1.15,
    keys: [
      [0, Z],
      [0.2, { rig: [0, -0.14, 0], sq: [-0.1], spine: [0.3], armL: [0.4, 0, 0.4], armR: [0.4, 0, 0.4], tailC: [0.2, 0, 0.2] }, 's'],
      [0.48, { rig: [0, 0.5, 0], sq: [0.12], spine: [-0.25], head: [-0.3], ...armsUp(-2.5, 0.7, -0.4), tailC: [0.3, 0, 1.4], ftL: [0, 0.2, 0], ftR: [0, 0.2, 0], jaw: [0.6] }, 'out'],
      [0.64, { rig: [0, -0.12, 0.05], sq: [-0.22], spine: [0.4], head: [0.25], armL: [0.3, 0, 0.9], armR: [0.3, 0, 0.9], tailC: [0.6, 0, -0.7], jaw: [0.4] }, 'in'],
      [0.85, { rig: [0, -0.06, 0.03], sq: [-0.08], spine: [0.25], armL: [0.2, 0, 0.7], armR: [0.2, 0, 0.7], tailC: [0.4, 0, -0.4] }],
      [1.15, Z, 's'],
    ],
  },
  attack_eyes: { // slingshot: raise, draw, release, recoil
    dur: 0.6,
    keys: [
      [0, Z],
      [0.03, { prop: [1] }, 'step'],
      [0.16, { prop: [1], armL: [-1.5, 0.1, 0.05], foreL: [-0.15], handL: [0.2], armR: [-1.35, -0.6, 0.0], foreR: [-1.6], chest: [0, 0.35, 0], head: [-0.05, -0.2, 0.15], eyes: [1.0, 0, 0], jaw: [-0.03] }, 's'],
      [0.27, { prop: [1], armL: [-1.55, 0.1, 0.05], foreL: [-0.1], handL: [0.2], armR: [-1.2, -0.5, 0.25], foreR: [-2.2], chest: [0, 0.45, 0], head: [-0.05, -0.25, 0.18], eyes: [1.0, 0, 0] }],
      [0.31, { prop: [1], armL: [-1.45, 0.1, 0.05], foreL: [-0.2], handL: [0.0], armR: [-1.1, -0.3, 0.6], foreR: [-0.9], chest: [-0.06, 0.4, 0], head: [-0.1, -0.2, 0.15], eyes: [1.0, 0, 0], rig: [0, 0, -0.03] }, 'out'],
      [0.55, { prop: [1], armL: [-0.8, 0, 0.1], foreL: [-0.6], chest: [0, 0.15, 0], eyes: [0.4, 0, 0] }],
      [0.6, { prop: [0] }, 'step'],
    ],
  },
  ability_eyes: { // "I've got my eyes on you"
    dur: 1.15,
    keys: [
      [0, Z],
      [0.25, { armR: [-1.55, 0.6, 0.25], foreR: [-2.45], handR: [-0.2], head: [0.05, -0.1, 0], eyes: [0, 0, 0.4] }, 's'],
      [0.45, { armR: [-1.5, 0.6, 0.25], foreR: [-2.5], handR: [-0.2], head: [0.05, -0.1, 0], eyes: [-0.4, 0, 0.6] }],
      [0.68, { armR: [-1.6, 0, 0.05], foreR: [-0.05], handR: [-0.2], chest: [0.12, 0.15, 0], head: [-0.05, 0.1, 0], eyes: [1.0, 0, 0], ftR: [0, 0, 0.08] }, 'out'],
      [0.9, { armR: [-1.55, 0, 0.05], foreR: [-0.1], chest: [0.1, 0.12, 0], eyes: [1.0, 0, 0], ftR: [0, 0, 0.08] }],
      [1.15, Z, 's'],
    ],
  },
  super_eyes: { // quick draw: fan the slingshot across the field, eyes spinning
    dur: 1.5,
    keys: [
      [0, Z],
      [0.05, { prop: [1] }, 'step'],
      [0.2, { prop: [1], armL: [-1.5, 0, 0.1], foreL: [-0.1], armR: [-1.3, -0.5, 0.1], foreR: [-1.9], chest: [0, 0.8, 0], spine: [0, 0.3, 0], eyes: [0, 0.2, 1.4], rig: [0, -0.06, 0] }, 's'],
      [0.45, { prop: [1], armL: [-1.5, 0, 0.1], foreL: [-0.1], armR: [-1.3, -0.5, 0.4], foreR: [-1.2], chest: [0, 0.3, 0], spine: [0, 0.1, 0], eyes: [0, -0.2, -1.4], rig: [0, -0.06, 0] }],
      [0.7, { prop: [1], armL: [-1.5, 0, 0.1], foreL: [-0.1], armR: [-1.3, -0.5, 0.1], foreR: [-1.9], chest: [0, -0.3, 0], spine: [0, -0.1, 0], eyes: [0, 0.2, 1.4], rig: [0, -0.06, 0] }],
      [0.95, { prop: [1], armL: [-1.5, 0, 0.1], foreL: [-0.1], armR: [-1.3, -0.5, 0.4], foreR: [-1.2], chest: [0, -0.8, 0], spine: [0, -0.3, 0], eyes: [0, -0.2, -1.4], rig: [0, -0.06, 0] }],
      [1.2, { prop: [1], armL: [-0.9, 0, 0.2], foreL: [-0.6], chest: [0, 0, 0], eyes: [0.8, 0, 0], head: [-0.15] }],
      [1.45, { prop: [1] }],
      [1.5, { prop: [0] }, 'step'],
    ],
  },
  attack_scales: { // paint splash: brush back, flick across the body
    dur: 0.58,
    keys: [
      [0, Z],
      [0.03, { prop: [1] }, 'step'],
      [0.16, { prop: [1], armR: [0.6, 0.3, 0.9], foreR: [-0.9], chest: [0, -0.5, 0], spine: [0, -0.2, 0], head: [0, -0.25, 0], armL: [-0.5, 0, 0.4] }, 's'],
      [0.27, { prop: [1], armR: [-1.4, -0.6, -0.35], foreR: [-0.3], handR: [-0.5], chest: [0.1, 0.55, 0], spine: [0.05, 0.25, 0], head: [0, 0.3, 0], armL: [-0.2, 0, 0.5], ftR: [0, 0, 0.06] }, 'out'],
      [0.48, { prop: [1], armR: [-1.0, -0.5, -0.2], foreR: [-0.6], chest: [0.05, 0.3, 0], spine: [0, 0.1, 0] }],
      [0.58, { prop: [0] }, 'step'],
    ],
  },
  ability_scales: { // touch-up / mend: twirl the brush overhead, then point it
    dur: 1.0,
    keys: [
      [0, Z],
      [0.03, { prop: [1] }, 'step'],
      [0.3, { prop: [1], armR: [-2.8, 0, 0.3], foreR: [-0.4], handR: [0.3], head: [-0.3], chest: [-0.05, 0.2, 0], eyes: [0, 0.5, 0] }, 's'],
      [0.5, { prop: [1], armR: [-2.9, 0.8, 0.3], foreR: [-0.6], handR: [-0.3], head: [-0.3], chest: [-0.05, -0.2, 0], eyes: [0, 0.5, 0] }],
      [0.7, { prop: [1], armR: [-1.6, 0, 0.05], foreR: [-0.05], handR: [-0.6], chest: [0.12, 0.15, 0], head: [0, 0.1, 0], eyes: [0.8, 0, 0], ftR: [0, 0, 0.08] }, 'out'],
      [0.94, { prop: [1], armR: [-1.5, 0, 0.05], foreR: [-0.1], chest: [0.1, 0.1, 0] }],
      [1.0, { prop: [0] }, 'step'],
    ],
  },
  super_scales: { // colour bomb: heave a pot overhead and hurl it
    dur: 1.2,
    keys: [
      [0, Z],
      [0.3, { rig: [0, -0.1, 0], spine: [-0.2], chest: [-0.15], ...armsUp(-2.9, 0.15, -0.9), head: [-0.35], jaw: [0.3], sq: [-0.05], eyes: [0, 0.5, 0] }, 's'],
      [0.48, { rig: [0, 0.06, 0.05], spine: [0.3], chest: [0.25], ...armsUp(-1.3, 0.2, -0.2), head: [0.05], jaw: [0.65], ftL: [0, 0, 0.12], eyes: [0.8, 0, 0] }, 'in'],
      [0.7, { rig: [0, -0.03, 0.05], spine: [0.25], chest: [0.15], armL: [-1.0, 0, 0.5], armR: [-1.0, 0, 0.5], foreL: [-0.2], foreR: [-0.2], ftL: [0, 0, 0.12], jaw: [0.4] }],
      [1.2, Z, 's'],
    ],
  },
};
