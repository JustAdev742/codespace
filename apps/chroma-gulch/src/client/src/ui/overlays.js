// Modal cards: your role, how to play, settings, the pause menu.
import { h } from './dom.js';
import { ROLE_DEFS } from '../../../shared/roles.js';
import { CUCKOO_MIN_PLAYERS } from '../../../shared/constants.js';
import { rgbToCss } from '../../../shared/colors.js';

/** The card you are dealt in Dusty Fork. Only you ever receive yours. */
export function roleCard(ui, ev) {
  const d = ROLE_DEFS[ev.role];
  const cuckoo = !!ev.cuckoo;
  ui.ctx.state.introRead = false;
  const done = h('button.btn.primary', { text: 'Saddle up', onclick: () => ui.closeOverlay() });
  const part = h('div',
    h('h3', 'Your part in this'),
    h('h2', h('span.rolechip', { style: { background: rgbToCss(d.skin) } }), `${d.name} — ${d.title}`),
    h('dl.roledl',
      h('dt', `On a raid: ${d.raid.name}`), h('dd', d.raid.text),
      h('dt', `In a showdown: ${d.fight.name}`), h('dd', d.fight.text),
      h('dt', `Super: ${d.super.name}`), h('dd', d.super.text)));
  let side;
  // on a touch screen the buttons carry these names; a keyboard has the letters
  const key = (k, name) => (ui.touch ? [h('b', name)] : [h('kbd', k), ` ${name}`]);
  if (cuckoo) {
    side = h('div',
      h('h3', 'Your secret'),
      h('h2', 'You are the Cuckoo'),
      h('p', 'A bird in chameleon paint. Nobody else knows. Make sure the posse loses its eggs: an empty crate at any campfire, or a broken Golden Egg, and you win.'),
      h('dl.roledl',
        h('dt', key('X', 'Swap')), h('dd', 'Alone where you would lift the crate lid, trade a real egg for a fake. To anyone watching it is exactly a look in the crate. Fakes only show at the campfire.'),
        h('dt', key('Z', 'Whistle')), h('dd', 'Once a raid, tip off the gang. Nobody hears where it came from.'),
        h('dt', 'Clumsy hands'), h('dd', 'Take the reins and find every rock. The road can take the blame.'),
        h('dt', key('V', 'Flinch'), ' · ', key('N', 'Play dead')), h('dd', 'Birds will not hurt you. In a fight, wince and fall over now and then so nobody notices.')),
      h('p.hint', 'Your paint is a shade off, and your votes are public. Be careful who is standing close.'));
  } else if (ev.posse >= CUCKOO_MIN_PLAYERS) {
    side = h('div', h('h3', 'Watch your back'), h('h2', 'One of you is a Cuckoo'),
      h('p', 'A bird in chameleon paint, out to empty the crate. It can swap a real egg for a painted stone whenever it is alone with the crate, and nobody finds out until the campfire count.'),
      h('p', 'Watch who lingers at the eggs, whose paint looks a shade off up close, and who the birds never seem to peck. Then talk it over at the fire, and vote.'));
  } else {
    side = h('div', h('h3', 'The ride'), h('h2', 'No traitor today'),
      h('p', 'Four riders: no Cuckoo on this ride. It is just you, the birds, and a crate of eggs that hates bumps.'),
      h('p', 'Three days, three nests. Get the eggs to the campfire each night, then take the Golden Egg from the Roost and fly it out of the valley.'));
  }
  // closed by the button or by Esc, the card has been read: the posse rides when everybody's has
  const read = () => { ui.ctx.state.introRead = true; ui.ctx.net.act('skipIntro'); };
  ui.overlay(h('div.panel.rolecard', { class: cuckoo ? 'secret-card' : '' }, h('div.cols', part, side), h('div.row', done)), { focus: done, onClose: read });
}

const KEYS = [
  ['W A S D', 'Move · steer'], ['Mouse', 'Look'], ['Shift', 'Run (not while carrying an egg)'], ['Ctrl / C', 'Sneak'],
  ['Space', 'Jump · handbrake'], ['E (hold)', 'Use: drive, pick up, stow, hand over — or take an egg out of the arms of a rider who will not'], ['Right mouse (hold)', 'Paint yourself the colour of the ground'],
  ['Left mouse', 'Attack in a showdown'], ['Q', "Your chameleon's ability"], ['R', 'Super, when charged'], ['F', 'Toss an egg to a friend'], ['G', 'Throw a pebble to distract'],
  ['T', 'Camera: photograph a landmark'], ['M / Tab', 'Valley map'], ['L', 'Ready to ride out (at the buggy, on a raid)'], ['H', 'Haul the driver out of a stopped buggy or plane'], ['Q at the wheel', 'Horn. Near a nest, the birds will look'],
  ['Shift / Ctrl', 'Plane throttle · horse gallop and walk'], ['Enter', 'Chat'], ['B', 'Tip your hat (emotes)'], ['F1', 'This card'], ['Esc', 'Pause'],
];
/** The same, for thumbs: the buttons change with what you are doing, so they are listed by what they say. */
const THUMBS = [
  ['Left side', 'Your stick, wherever the thumb lands: move, steer, fly. Push past its ring to run or gallop. On a raid, a gentle push creeps'],
  ['Right side', 'Drag to look around · pinch to zoom'],
  ['Use (hold)', 'Drive, pick up, stow, hand over, lift the crate lid. It says what it will do'],
  ['Paint (hold)', 'Coat yourself in the colour of the ground'],
  ['Attack', 'Hold to go for the nearest bird. In a fight seen from above, drag from it to aim; abilities that aim work the same way'],
  ['Ability · Super', "Your chameleon's own: their buttons carry their names"],
  ['Pebble · Toss', 'Throw a pebble where the dot in the middle points · toss your egg to a friend'],
  ['Ride out', 'At the buggy on a raid: ready to leave'],
  ['Brake · Horn · Throttle', 'At the wheel and the stick. Stick down lifts the plane’s nose'],
  ['Map · Chat · Emote · ☰', 'Top right. ☰ pauses'],
];

export function helpPanel(ui, back = null) {
  const tap = !!ui.ctx.settings.holdToggle;
  const close = h('button.btn.primary', { text: 'Got it', onclick: () => ui.closeOverlay() });
  ui.overlay(h('div.panel.help',
    h('h2', 'How to play'),
    h('div.howto',
      h('div',
        h('h3', 'The job'),
        h('p', 'Three days. Each day: ride the trail to a bird gang’s nest, sneak in, steal eggs, and count them at the campfire. On the third day, take the Golden Egg from the Roost and fly it out of the valley.'),
        h('h3', 'Eggs are fragile'),
        h('p', 'They crack when the buggy is driven hard, when they are dropped, when a carrier lands badly or gets pecked. Watch the crate gauge: past the mark, something breaks.'),
        h('h3', 'Paint'),
        h('p', `${ui.hold} ${ui.touch ? 'Paint' : 'right mouse'} to coat yourself in the colour under your feet. Matched, the birds look right through you. Step onto different ground and you stand out. Nobody can paint an egg: whoever carries one is in plain sight.`),
        h('h3', 'The Cuckoo'),
        h('p', `With ${CUCKOO_MIN_PLAYERS} or more riders, one of you is secretly a bird, swapping real eggs for fakes. Talk it over at the campfire and vote.`)),
      h('div', h('h3', 'Controls'), h('div.keys', (ui.touch ? THUMBS : KEYS).map(([k, t]) => [h('span', h(ui.touch ? 'b' : 'kbd', tap ? k.replace('(hold)', '(tap)') : k)), h('span', t)]))),
    ),
    h('div.row', close)), { focus: close, back });
}

export function settingsPanel(ui, back = null) {
  const { settings } = ui.ctx;
  const changed = () => { ui.ctx.saveSettings(); ui.applySettings(); };
  const slider = (key, label, min, max, step, fmt = (v) => `${Math.round(v * 100)}%`) => {
    const out = h('output', fmt(settings[key]));
    const input = h('input', { type: 'range', min, max, step, value: settings[key], 'aria-label': label, 'aria-valuetext': fmt(settings[key]),
      oninput: () => { settings[key] = Number(input.value); out.textContent = fmt(settings[key]); input.setAttribute('aria-valuetext', out.textContent); changed(); } });
    return h('label.set', h('span', label), input, out);
  };
  const check = (key, label, hint) => {
    const input = h('input', { type: 'checkbox', checked: !!settings[key], onchange: () => { settings[key] = input.checked; changed(); } });
    return h('label.set.chk', input, h('span', label, hint ? h('small', hint) : null));
  };
  const quality = h('select', { 'aria-label': 'Graphics quality', onchange: () => { settings.quality = quality.value; settings.qualityChosen = true; changed(); note.hidden = false; } },
    ['low', 'medium', 'high'].map((q) => h('option', { value: q, selected: settings.quality === q, text: q[0].toUpperCase() + q.slice(1) })));
  const note = h('p.hint', { hidden: true, text: 'Graphics quality applies the next time the game loads.' });
  const touchSize = h('select', { 'aria-label': 'Touch button size', onchange: () => { settings.touchSize = touchSize.value; changed(); ui.ctx.touch?.layout(); } },
    ['small', 'medium', 'large'].map((q) => h('option', { value: q, selected: (settings.touchSize || 'medium') === q, text: q[0].toUpperCase() + q.slice(1) })));
  const close = h('button.btn.primary', { text: 'Done', onclick: () => ui.closeOverlay() });
  ui.overlay(h('div.panel.settings',
    h('h2', 'Settings'),
    h('div.setgrid',
      h('div',
        h('h3', 'Picture'),
        h('label.set', h('span', 'Graphics quality'), quality, h('output', '')), note,
        check('dynamicRes', 'Adaptive resolution', 'Trade sharpness for a steady frame rate'),
        slider('fov', 'Field of view', 45, 80, 1, (v) => `${v}°`),
        check('showFps', 'Show performance figures'),
        h('h3', 'Controls'),
        slider('sensitivity', 'Look sensitivity', 0.3, 2.5, 0.05, (v) => `${v.toFixed(2)}×`),
        touchable() ? h('label.set', h('span', 'Touch buttons'), touchSize, h('output', '')) : null,
        check('invertY', 'Invert vertical look'),
        check('holdToggle', 'Tap instead of hold', 'One tap paints, stows an egg or lifts the lid; no key to keep down')),
      h('div',
        h('h3', 'Sound'),
        slider('master', 'Everything', 0, 1, 0.01), slider('music', 'Music', 0, 1, 0.01), slider('sfx', 'Effects', 0, 1, 0.01), slider('ambience', 'The valley', 0, 1, 0.01),
        h('h3', 'Comfort'),
        check('shake', 'Camera shake'),
        check('reduceMotion', 'Reduce motion', 'Calmer camera and fewer flashes'),
        check('bigText', 'Larger text'),
        check('camoAssist', 'Camouflage read-out', 'Spell out in words whether your paint matches'),
        check('tips', 'Show hints while playing'))),
    h('div.row', close)), { focus: close, back });
}

/** Whether this device has a touch screen at all (the touch settings are no use without one). */
const touchable = () => (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
/** Full screen, and on a phone the long way round. Browsers allow both only from a tap or a click. */
export async function fullScreen(on = !document.fullscreenElement) {
  try {
    if (on) {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      try { await screen.orientation.lock('landscape'); } catch { /* a desktop, or a phone that will not */ }
    } else await document.exitFullscreen();
  } catch { /* refused: the page carries on as it is */ }
}

export function pausePanel(ui) {
  const again = () => pausePanel(ui); // the cards opened from here come back here
  const resume = h('button.btn.primary', { text: 'Back to the valley', onclick: () => ui.closeOverlay() });
  const full = document.fullscreenEnabled ? h('button.btn', { text: document.fullscreenElement ? 'Leave full screen' : 'Full screen', onclick: () => { ui.closeOverlay(true); fullScreen(); } }) : null;
  ui.overlay(h('div.panel.pause',
    h('h2', 'Hold your horses'),
    h('p.hint', 'The valley keeps moving while you are here.'),
    h('div.stack',
      resume,
      full,
      h('button.btn', { text: 'How to play', onclick: () => helpPanel(ui, again) }),
      h('button.btn', { text: 'Settings', onclick: () => settingsPanel(ui, again) }),
      h('button.btn.ghost', { text: 'Leave the posse', onclick: () => leavePanel(ui, again) }))), { focus: resume });
}

/** Leaving cannot be taken back, so it is asked twice. The safe answer has the focus. */
function leavePanel(ui, back) {
  const solo = !!ui.ctx.net.local;
  const stay = h('button.btn.primary', { text: 'Stay', onclick: () => ui.closeOverlay() });
  ui.overlay(h('div.panel.pause',
    h('h2', solo ? 'Call it a day?' : 'Leave the posse?'),
    h('p.hint', solo ? 'This ride ends here. Nothing of it is kept.' : 'Your chameleon rides on without you and the posse plays on. You will not get your saddle back.'),
    h('div.stack',
      stay,
      h('button.btn.ghost', { text: solo ? 'End the ride' : 'Leave the posse', onclick: () => { ui.closeOverlay(true); ui.ctx.actions.leave(); } }))), { focus: stay, back });
}
