import { buffersOf, run, type Job } from './jobs.ts';

interface Scope {
  onmessage: ((e: MessageEvent<{ n: number; job: Job }>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
}
const scope = globalThis as unknown as Scope;

scope.onmessage = (e) => {
  const made = run(e.data.job);
  scope.postMessage({ n: e.data.n, made }, buffersOf(made));
};
