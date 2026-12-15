/**
 * Typed service registry. Every subsystem publishes its service under a Token declared
 * next to the service itself, so no shared "god context" file has to be edited when a
 * team adds a system. Consumers resolve with ctx.get(Token) inside System.init().
 */
export interface Token<T> {
  readonly id: symbol;
  readonly name: string;
  /** Phantom field carrying the service type; never set at runtime. */
  readonly _type?: T;
}

export function token<T>(name: string): Token<T> {
  return { id: Symbol(name), name };
}

export class Context {
  readonly #services = new Map<symbol, unknown>();

  provide<T>(t: Token<T>, value: T): T {
    if (this.#services.has(t.id)) throw new Error(`Service already provided: ${t.name}`);
    this.#services.set(t.id, value);
    return value;
  }

  /** Swap an existing service (e.g. single-player economy -> online economy). */
  replace<T>(t: Token<T>, value: T): T {
    this.#services.set(t.id, value);
    return value;
  }

  get<T>(t: Token<T>): T {
    if (!this.#services.has(t.id)) throw new Error(`Service not provided: ${t.name}`);
    return this.#services.get(t.id) as T;
  }

  tryGet<T>(t: Token<T>): T | undefined {
    return this.#services.get(t.id) as T | undefined;
  }

  has(t: Token<unknown>): boolean {
    return this.#services.has(t.id);
  }
}
