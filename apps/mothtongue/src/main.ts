const q = new URLSearchParams(location.search);
const scene = q.get('scene') ?? 'title';

if (scene === 'puppets') void import('./scenes/puppets.ts').then((m) => m.puppets(q));
if (scene === 'field') void import('./scenes/field.ts').then((m) => m.field(q));
if (scene === 'bonfire') void import('./scenes/bonfire.ts').then((m) => m.bonfireScene(q));
