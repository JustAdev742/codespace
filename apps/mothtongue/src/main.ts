const q = new URLSearchParams(location.search);
const scene = q.get('scene') ?? 'title';

if (scene === 'title') void import('./scenes/title.ts').then((m) => m.titleScene(q));
if (scene === 'puppets') void import('./scenes/puppets.ts').then((m) => m.puppets(q));
if (scene === 'field') void import('./scenes/field.ts').then((m) => m.field(q));
if (scene === 'hill') void import('./scenes/hill.ts').then((m) => m.hill(q));
if (scene === 'gap') void import('./scenes/gap.ts').then((m) => m.pass(q));
if (scene === 'clay') void import('./scenes/clay.ts').then((m) => m.clayScene(q));
if (scene === 'bonfire') void import('./scenes/bonfire.ts').then((m) => m.bonfireScene(q));
if (scene === 'wear') void import('./scenes/wear.ts').then((m) => m.wear(q));
if (scene === 'stone') void import('./scenes/stone.ts').then((m) => m.stone(q));
if (scene === 'tale') void import('./scenes/tale.ts').then((m) => m.tale(q));
if (scene === 'night') void import('./scenes/night.ts').then((m) => m.nightScene(q));
if (scene === 'samples') void import('./scenes/samples.ts').then((m) => m.samples());
if (scene === 'titleart') void import('./scenes/titleart.ts').then((m) => m.titleArt(q));
if (scene === 'tape') void import('./scenes/tape.ts').then((m) => m.openTape());
