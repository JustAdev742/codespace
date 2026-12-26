import { chorus } from './chorus.ts';
import { folded } from './dsp.ts';
import type { Ask, Reply } from './kit.ts';
import { bake } from './sounds.ts';
import { speak, voiceOf } from './voice.ts';

interface Scope {
  onmessage: ((e: MessageEvent<Ask>) => void) | null;
  postMessage(message: Reply, transfer: Transferable[]): void;
}
const scope = globalThis as unknown as Scope;

scope.onmessage = (e) => {
  const m = e.data;
  if (m.kind === 'bake') {
    const it = folded(bake(m.name, m.n));
    return scope.postMessage({ ...m, ...it }, [it.x.buffer]);
  }
  const x = m.kind === 'sing' ? chorus(m.line) : speak(voiceOf(m.who), m.text, m.how, m.who + 3);
  scope.postMessage({ kind: 'speak', id: m.id, x }, [x.buffer]);
};
