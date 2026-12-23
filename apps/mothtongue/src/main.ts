const q = new URLSearchParams(location.search);
const scene = q.get('scene') ?? 'title';

if (scene === 'puppets') void import('./scenes/puppets.ts').then((m) => m.puppets(q));
