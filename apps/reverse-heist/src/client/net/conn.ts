// One WebSocket to the match server, with automatic reconnection. The server
// recognises us again from the token it issued, so a dropped connection (a
// phone switching networks, a laptop lid) resumes the same seat.

import { PROTOCOL_VERSION, type ClientMsg, type ServerMsg } from "../../net/protocol";
import type { OpCommand, OpResult } from "../../sim/operator";
import type { CrewCommand, CrewResult } from "../../sim/crewcmd";

/** "replaced": the same player connected from another tab or device, which now has the seat */
export type ConnStatus = "connecting" | "open" | "reconnecting" | "replaced" | "closed";

/** close code the server uses when a newer connection takes over this player's seat */
const REPLACED = 4000;

/** The match server is hosted apart from the page (e.g. the game on a static host). */
export const SEPARATE_SERVER = !!import.meta.env.VITE_HEIST_SERVER;

export function serverUrl(): string {
  const env = import.meta.env.VITE_HEIST_SERVER as string | undefined;
  if (env) return env.replace(/^http/, "ws").replace(/\/$/, "") + "/ws";
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${window.location.host}/ws`;
}

export class Connection {
  status: ConnStatus = "connecting";
  rtt = 0;
  private ws: WebSocket | null = null;
  private listeners = new Set<(m: ServerMsg) => void>();
  private statusListeners = new Set<(s: ConnStatus) => void>();
  private pending = new Map<number, (r: OpResult | CrewResult) => void>();
  private nextId = 1;
  private attempts = 0;
  private closedByUs = false;
  private pingTimer: number | null = null;
  private retryTimer: number | null = null;

  constructor(
    private url: string,
    private token: () => string | null,
  ) {
    this.open();
  }

  private open() {
    this.setStatus(this.attempts ? "reconnecting" : "connecting");
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.retry();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.attempts = 0;
      this.setStatus("open");
      const token = this.token();
      this.raw({ t: "hello", v: PROTOCOL_VERSION, ...(token ? { token } : {}) });
      this.pingTimer = window.setInterval(() => this.raw({ t: "ping", at: performance.now() }), 4000);
    };
    ws.onmessage = (e) => {
      let m: ServerMsg;
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (m.t === "pong") {
        this.rtt = Math.round(performance.now() - m.at);
        return;
      }
      if (m.t === "ack") {
        const done = this.pending.get(m.id);
        this.pending.delete(m.id);
        done?.(m.result);
      }
      this.listeners.forEach((l) => l(m));
    };
    ws.onclose = (e) => {
      if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
      this.pingTimer = null;
      // commands in flight will never be acknowledged
      for (const done of this.pending.values()) done({ ok: false, error: "Connection lost." });
      this.pending.clear();
      if (this.closedByUs) this.setStatus("closed");
      // reconnecting now would just take the seat back from the other tab, forever
      else if (e.code === REPLACED) this.setStatus("replaced");
      else this.retry();
    };
  }

  private retry() {
    this.attempts++;
    this.setStatus("reconnecting");
    const delay = Math.min(8000, 400 * 2 ** Math.min(this.attempts, 5));
    this.retryTimer = window.setTimeout(() => this.open(), delay);
  }

  private setStatus(s: ConnStatus) {
    this.status = s;
    this.statusListeners.forEach((l) => l(s));
  }

  private raw(m: ClientMsg) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  send(m: ClientMsg) {
    this.raw(m);
  }

  /** Take the seat back after another tab or device took it over. */
  resume() {
    if (this.status !== "replaced") return;
    this.attempts = 0;
    this.open();
  }

  command(kind: "op", cmd: OpCommand): Promise<OpResult>;
  command(kind: "crew", cmd: CrewCommand): Promise<CrewResult>;
  command(kind: "op" | "crew", cmd: OpCommand | CrewCommand): Promise<OpResult | CrewResult> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return Promise.resolve({ ok: false, error: "Not connected." });
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      window.setTimeout(() => {
        if (this.pending.delete(id)) resolve({ ok: false, error: "The server did not answer." });
      }, 6000);
      this.raw(kind === "op" ? { t: "op", id, cmd: cmd as OpCommand } : { t: "crew", id, cmd: cmd as CrewCommand });
    });
  }

  on(fn: (m: ServerMsg) => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  onStatus(fn: (s: ConnStatus) => void) {
    this.statusListeners.add(fn);
    return () => {
      this.statusListeners.delete(fn);
    };
  }

  close() {
    this.closedByUs = true;
    if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    this.ws?.close();
    this.listeners.clear();
  }
}
