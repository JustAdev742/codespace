// The four chameleons. Stats and ability numbers live here so the simulation, the bots and
// the UI all read the same thing.
import { hexToRgb } from './colors.js';

export const ROLE_DEFS = {
  tongue: {
    name: 'Tongue', title: 'The Snatcher',
    skin: hexToRgb('#7FC64A'), accent: hexToRgb('#E8476A'),
    hp: 100, carry: 1,
    raid: { name: 'Long Reach', text: 'Snatch an egg from a distance without stepping into view.' },
    fight: { name: 'Yank', text: 'Pull a bird out of position.' },
    super: { name: 'Reel In', text: 'Haul in every loose egg nearby.' },
    attack: { kind: 'lash', range: 6.5, width: 1.1, dmg: 22, cd: 0.5 },
    ability: { cd: 7, range: 13, stun: 1.4 },
    superRadius: 15,
  },
  tail: {
    name: 'Tail', title: 'The Mule',
    skin: hexToRgb('#3FA98C'), accent: hexToRgb('#F2A93B'),
    hp: 160, carry: 2,
    raid: { name: 'Double Load', text: 'Carry two eggs instead of one.' },
    fight: { name: 'Brace', text: 'Hold to soak up damage and draw the birds to you.' },
    super: { name: 'Tail Slam', text: 'Knock back every bird around you.' },
    attack: { kind: 'sweep', range: 3.0, arc: 2.4, dmg: 26, cd: 0.6 },
    ability: { cd: 0, reduce: 0.65, taunt: 12 },
    superRadius: 9,
  },
  eyes: {
    name: 'Eyes', title: 'The Lookout',
    skin: hexToRgb('#C8B63C'), accent: hexToRgb('#4A7FD9'),
    hp: 85, carry: 1,
    raid: { name: 'Bird Sense', text: 'See exactly where every bird is looking.' },
    fight: { name: 'Mark', text: 'Tag a bird: the posse sees its gaze and hits it harder.' },
    super: { name: 'Quick Draw', text: 'Slow time, mark up to five birds, and drop them in one burst.' },
    attack: { kind: 'shot', range: 26, dmg: 19, cd: 0.42, speed: 48 },
    ability: { cd: 5, range: 30, time: 9, bonus: 1.35 },
    superMarks: 5,
  },
  scales: {
    name: 'Scales', title: 'The Painter',
    skin: hexToRgb('#B56FD0'), accent: hexToRgb('#F2E24B'),
    hp: 110, carry: 1,
    raid: { name: 'Touch Up', text: 'Repaint a teammate from a distance.' },
    fight: { name: 'Mend', text: 'Heal and shield nearby allies.' },
    super: { name: 'Colour Bomb', text: 'Instantly paint every nearby ally, hiding them.' },
    attack: { kind: 'splash', range: 5, arc: 1.3, dmg: 15, cd: 0.45 },
    ability: { cd: 8, range: 28, heal: 35, shield: 30, radius: 8 },
    superRadius: 12, superTime: 7,
  },
};

export const SUPER_PER_HIT = 0.085; // charge gained per landed hit
export const SUPER_PER_DMG = 0.0022;
