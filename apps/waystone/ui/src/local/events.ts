// Application events (GET /api/events): what the desktop server broadcasts, delivered to every
// open stream in this tab.

import type { AppEvent } from '../api/types';

export class EventBus {
  private readonly listeners = new Set<(event: AppEvent) => void>();

  subscribe(listener: (event: AppEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: AppEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // One broken listener must not stop the others.
      }
    }
  }

  get size(): number {
    return this.listeners.size;
  }
}
