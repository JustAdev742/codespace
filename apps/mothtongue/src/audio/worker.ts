import { chorus } from './chorus.ts';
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
  const x = m.kind === 'bake' ? bake(m.name, m.n) : m.kind === 'sing' ? chorus(m.line) : speak(voiceOf(m.who), m.text, m.how, m.who + 3);
  scope.postMessage(m.kind === 'bake' ? { ...m, x } : { kind: 'speak', id: m.id, x }, [x.buffer]);
};
