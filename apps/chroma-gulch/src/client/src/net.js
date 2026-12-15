// Connection to a room. Wraps a WebSocket with reconnection (the seat is held by a token)
// and latency measurement. `LocalLink` runs a room in this page for solo play.
import { PROTOCOL } from '../../shared/constants.js';

// A first call is tried again for about a minute before it is given up: long enough for a server
// that was asleep to wake (a free host sleeps when nobody has played for a while). A rider with a
// seat to come back to is tried for longer.
const FIRST_TRIES = 20, SEAT_TRIES = 40;
// A line that has said nothing at all for this long after a ping went out is dead, whether or not
// anybody says so: a proxy can lose the close, and a phone that changes networks leaves a line that
// simply stops. An open page hears a pong every 2 s, and a snapshot twenty times a second in play;
// a page in a background tab pings rarely, but the server asks it "still there?" at least every 15 s.
const DEAD_MS = 5000;

export class Net {
  constructor() {
    this.ws = null;
    this.status = 'idle'; // idle | connecting | open | reconnecting | closed
    this.onMessage = () => {};
    this.onStatus = () => {};
    this.hello = null;
    this.token = null;
    this.room = null;
    this.rtt = 0;
    this.bytesIn = 0;
    this._pingTimer = null;
    this._retry = 0;
    this._retryTimer = 0;
    this._wantOpen = false;
    this.hungUp = ''; // why the server closed the line on purpose, if it did
    this._pingId = 0;
    this._pings = new Map();
    this._heardAt = 0; // when the line last said anything
    this._waitingSince = 0; // the first ping sent since then
    this.local = null;
  }
  get url() {
    const p = new URLSearchParams(location.search).get('server');
    if (p) return p;
    return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  }
  /** @param hello { name, room?, create? } */
  connect(hello) {
    this._stopRetry();
    this.hello = hello;
    this._wantOpen = true;
    this.hungUp = '';
    this._retry = 0;
    this._open();
  }
  /** Solo play: the room lives in this page. `room` is a Room instance. */
  connectLocal(room, hello) {
    // nothing left over from a call to the server may open a line now: that would hang up on this room
    this._stopRetry();
    this._wantOpen = false;
    this.local = room;
    const client = { send: (obj) => { queueMicrotask(() => this._handle(obj)); return 0; }, close: () => {} };
    this._localClient = client;
    this._setStatus('open');
    room.join(client, hello);
    room.start();
  }
  _open() {
    if (this.local) return;
    this._setStatus(this._retry ? 'reconnecting' : 'connecting');
    let ws;
    try { ws = new WebSocket(this.url); } catch { this._scheduleRetry(); return; }
    this.ws = ws;
    ws.onopen = () => {
      this._heardAt = performance.now(); this._waitingSince = 0;
      ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL, ...this.hello, room: this.room || this.hello.room, token: this.token, create: this.token ? false : this.hello.create }));
      clearInterval(this._pingTimer);
      this._pingTimer = setInterval(() => this._ping(), 2000);
    };
    ws.onmessage = (ev) => {
      this._heardAt = performance.now();
      this.bytesIn += ev.data.length;
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      this._handle(m);
    };
    // 4000 is the server hanging up on purpose (the seat was taken up in another window, say):
    // coming straight back would only start a tug of war over the saddle
    ws.onclose = (ev) => this._lost(ws, ev && ev.code === 4000 ? ev.reason || 'closed' : '');
    ws.onerror = () => {};
  }
  _handle(m) {
    // the server asking whether this page is still here: answered from here, which a browser runs
    // even for a tab in the background, whose timers (and so its pings) it slows to a crawl
    if (m.t === 'hb') { this.send({ t: 'hb' }); return; }
    if (m.t === 'welcome') { this.token = m.token; this.room = m.room; this._retry = 0; this._setStatus('open'); }
    else if (m.t === 'pong') { const t = this._pings.get(m.c); if (t) { this._pings.delete(m.c); const r = performance.now() - t; this.rtt = this.rtt ? this.rtt * 0.8 + r * 0.2 : r; } return; }
    else if (m.t === 'error') { this._wantOpen = false; }
    this.onMessage(m);
  }
  _scheduleRetry() {
    this._retry++;
    this._setStatus('reconnecting');
    clearTimeout(this._retryTimer);
    this._retryTimer = setTimeout(() => { this._retryTimer = 0; if (this._wantOpen && !this.ws && !this.local) this._open(); }, Math.min(4000, 600 + this._retry * 300));
  }
  _stopRetry() { clearTimeout(this._retryTimer); this._retryTimer = 0; }
  /** The line is gone, said or not: ride back if we may (the saddle is held by its token). */
  _lost(ws, hungUp = '') {
    if (this.ws !== ws) return; // a line already let go: the one open now is not its business
    clearInterval(this._pingTimer);
    this.ws = null;
    this.hungUp = hungUp;
    if (this._wantOpen && !this.hungUp && this._retry < (this.token ? SEAT_TRIES : FIRST_TRIES)) this._scheduleRetry();
    else { this._wantOpen = false; this._setStatus('closed'); }
  }
  _ping() {
    const now = performance.now(), ws = this.ws;
    if (!this._waitingSince || this._heardAt > this._waitingSince) this._waitingSince = now;
    else if (ws && ws.readyState === 1 && now - this._waitingSince > DEAD_MS) {
      // nothing since the ping that went out this long ago: let the line go, and anything it still says with it
      ws.onmessage = null; ws.onclose = null;
      try { ws.close(); } catch { /* it was going anyway */ }
      this._lost(ws);
      return;
    }
    const c = ++this._pingId;
    this._pings.set(c, performance.now());
    if (this._pings.size > 8) this._pings.delete(this._pings.keys().next().value);
    this.send({ t: 'ping', c });
  }
  _setStatus(s) { if (s !== this.status) { this.status = s; this.onStatus(s); } }
  send(obj) {
    if (this.local) { this.local.onMessage(this._localClient, obj); return; }
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }
  act(a, data = {}) { this.send({ t: 'act', a, ...data }); }
  lobby(a, data = {}) { this.send({ t: 'lobby', a, ...data }); }
  close() {
    this._wantOpen = false;
    this._stopRetry();
    clearInterval(this._pingTimer);
    if (this.local) { this.local.leave(this._localClient); this.local.stop(); this.local = null; }
    if (this.ws) { const w = this.ws; this.ws = null; w.close(); }
    this.token = null; this.room = null;
    this._setStatus('closed');
  }
}
