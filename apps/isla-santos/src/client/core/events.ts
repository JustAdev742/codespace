/**
 * Typed event bus. Modules add their own events by module augmentation, so this file
 * never needs editing by feature teams:
 *
 *   declare module '../core/events' {
 *     interface GameEvents { 'vehicle:entered': { vehicleId: number } }
 *   }
 *
 * Events are for cross-system notifications (crime committed, mission completed).
 * Per-frame data flows through services, not events.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface GameEvents {
  'engine:started': undefined;
  'engine:paused': { paused: boolean };
  'settings:changed': { key: string };
  /**
   * A debug or cinematic camera took over (active) or released (inactive) the main camera.
   * Gameplay cameras stop writing the camera and the player ignores movement input meanwhile.
   */
  'camera:override': { owner: string; active: boolean };
}

export type EventName = keyof GameEvents;
type Handler<T> = (payload: T) => void;
type EmitArgs<K extends EventName> = GameEvents[K] extends undefined ? [] : [GameEvents[K]];

export class EventBus {
  readonly #handlers = new Map<EventName, Set<Handler<unknown>>>();

  on<K extends EventName>(type: K, fn: Handler<GameEvents[K]>): () => void {
    let set = this.#handlers.get(type);
    if (!set) {
      set = new Set();
      this.#handlers.set(type, set);
    }
    set.add(fn as Handler<unknown>);
    return () => set.delete(fn as Handler<unknown>);
  }

  once<K extends EventName>(type: K, fn: Handler<GameEvents[K]>): () => void {
    const off = this.on(type, (p) => {
      off();
      fn(p);
    });
    return off;
  }

  emit<K extends EventName>(type: K, ...args: EmitArgs<K>): void {
    const set = this.#handlers.get(type);
    if (!set || set.size === 0) return;
    const payload = args[0];
    // Copy so handlers may unsubscribe while being dispatched.
    for (const fn of [...set]) {
      try {
        fn(payload);
      } catch (err) {
        console.error(`[events] handler for "${String(type)}" threw`, err);
      }
    }
  }

  clear(): void {
    this.#handlers.clear();
  }
}
