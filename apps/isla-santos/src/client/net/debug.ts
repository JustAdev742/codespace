import { registerDebug } from '../core/debug';
import type { JoinRequest, SessionType } from '../../shared/net/protocol';
import { isServiceError, type PaySource } from '../../shared/services/api';
import type { OnlineClient } from './client';
import type { NetReplication } from './replication';
import type { OnlineServices } from './services/online';

/**
 * Debug/automation commands for online play (window.__ISLA__, used by tests/e2e/online.spec.ts
 * and tools/screenshot.ts). Async commands resolve to JSON; failures resolve to
 * { error: code, message } instead of throwing, so a test can assert on refusals.
 *
 *   netState()                         connection, session, players with positions, RTT, traffic,
 *                                      wallet, the last chat lines
 *   onlineLogin(user, pass)            sign in and connect
 *   onlineRegister(user, pass)         create an account and connect
 *   onlineGuest()                      guest account
 *   netCharacter(name)                 create the account's character (first sign-in)
 *   quickJoin()                        matchmake into a public session
 *   netCreate(type, capacity?)         public | private | friends | invite | solo
 *   netJoinCode(code) / netJoinSession(id) / netLeave()
 *   netChat(text)                      send a chat line
 *   netWalk(dx, dz, speed?)            walk the local player by an offset (m)
 *   netFace(cameraOffset?)             turn the stand-in player and camera to the nearest remote
 *   netDrop()                          drop the socket like a network failure (resume test)
 *   netBuyProperty(propertyId, pay?)   property purchase through PropertyService (server-validated)
 *   netFriend(username)                send/accept a friend request
 *   netFriends()                       friends, incoming and outgoing requests
 *   netInvite(username)                invite a friend to the current session
 *   netInvites()                       pending invites
 *   netJoinFriend(username)            join the session a friend is in
 */

export function registerNetDebug(client: OnlineClient, rep: NetReplication, services: OnlineServices): void {
  const safe = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (...a: A): Promise<R | { error: string; message: string }> => {
    try {
      return await fn(...a);
    } catch (e) {
      if (isServiceError(e)) return { error: e.code, message: e.message };
      return { error: 'exception', message: e instanceof Error ? e.message : String(e) };
    }
  };

  const traffic = { at: performance.now(), bytesIn: 0, bytesOut: 0, kbpsIn: 0, kbpsOut: 0 };
  const rates = () => {
    const now = performance.now();
    const s = client.conn.stats;
    const dt = (now - traffic.at) / 1000;
    if (dt >= 1) {
      traffic.kbpsIn = Math.round(((s.bytesIn - traffic.bytesIn) * 8) / dt / 10) / 100;
      traffic.kbpsOut = Math.round(((s.bytesOut - traffic.bytesOut) * 8) / dt / 10) / 100;
      traffic.bytesIn = s.bytesIn;
      traffic.bytesOut = s.bytesOut;
      traffic.at = now;
    }
    return traffic;
  };

  const state = () => {
    const conn = client.conn;
    const session = client.session.value;
    const local = rep.localSnapshot();
    const t = rates();
    return {
      connection: client.status.value,
      reason: client.statusReason.value,
      attempt: conn.attempt,
      url: conn.url,
      serverId: conn.welcome?.serverId ?? null,
      account: client.account.value,
      character: client.character.value ? { id: client.character.value.id, name: client.character.value.name } : null,
      needsCharacter: client.needsCharacter.value,
      sessionId: session?.sessionId ?? null,
      sessionType: session?.type ?? null,
      code: session?.code ?? null,
      capacity: session?.capacity ?? null,
      you: session?.you ?? null,
      roster: [...client.players.value.values()].map((p) => ({ id: p.id, name: p.name, accountId: p.accountId })),
      players: rep.remoteViews(),
      remoteCount: rep.remotes.size,
      local: local
        ? { x: round2(local.position.x), y: round2(local.position.y), z: round2(local.position.z), heading: round2(local.heading), source: rep.localPlayer ? 'gameplay' : 'fallback' }
        : null,
      self: rep.selfSeen ? { health: rep.self.health, armor: rep.self.armor, mode: rep.self.mode, x: round2(rep.self.position.x), z: round2(rep.self.position.z) } : null,
      rttMs: Math.round(conn.clock.rttMs * 10) / 10,
      jitterMs: Math.round(conn.clock.jitterMs * 10) / 10,
      clockOffsetMs: Math.round(conn.clock.offsetMs),
      renderDelayMs: rep.timeline.delayMs,
      loss: Math.round(rep.stats.loss * 1000) / 1000,
      stats: { ...conn.stats, ...rep.stats, kbpsIn: t.kbpsIn, kbpsOut: t.kbpsOut },
      wallet: services.economy.balances(),
      invites: client.invites.value.length,
      joining: client.joining.value,
      chat: client.chat.value.slice(-8).map((l) => ({ from: l.name, text: l.text, system: l.system })),
    };
  };

  const joined = () => {
    const j = client.session.value;
    return j ? { sessionId: j.sessionId, type: j.type, code: j.code, you: j.you, players: j.players.length, resumed: j.resumed } : null;
  };

  registerDebug('netState', state);
  registerDebug('onlineLogin', safe(async (username: string, password: string) => {
    await client.login(username, password);
    return state();
  }));
  registerDebug('onlineRegister', safe(async (username: string, password: string) => {
    await client.register(username, password);
    return state();
  }));
  registerDebug('onlineGuest', safe(async () => {
    await client.guest();
    return state();
  }));
  registerDebug('netCharacter', safe(async (name: string) => {
    const c = await client.createCharacter(name);
    return { id: c.id, name: c.name };
  }));
  registerDebug('quickJoin', safe(async () => {
    await client.quickJoin();
    return joined();
  }));
  registerDebug('netCreate', safe(async (type: SessionType, capacity?: number) => {
    await client.create(type, capacity);
    return joined();
  }));
  registerDebug('netJoinCode', safe(async (code: string) => {
    await client.joinCode(code);
    return joined();
  }));
  registerDebug('netJoinSession', safe(async (sessionId: string) => {
    await client.join({ mode: 'session', sessionId } satisfies JoinRequest);
    return joined();
  }));
  registerDebug('netLeave', safe(async () => {
    await client.leave();
    return { left: client.session.value === null };
  }));
  registerDebug('netChat', (text: string) => client.sendChat(text));
  registerDebug('netWalk', (dx: number, dz: number, speed?: number) => rep.walk(Number(dx), Number(dz), speed === undefined ? undefined : Number(speed)));
  // vehicles: take the first garage vehicle out, get in (the server seats us with a correction)
  registerDebug('netVehicle', safe(async () => {
    const f = rep.fallback;
    const vehicles = await services.garage.refresh();
    const pick = vehicles.find((v) => v.state === 'out') ?? vehicles.find((v) => v.state === 'stored');
    if (!pick) return { error: 'not_found', message: 'no vehicle in the garage' };
    const r = await services.garage.retrieve(pick.id);
    if (!r.netId) return { error: 'invalid_state', message: 'the vehicle was not spawned' };
    f?.noteVehicle(r.netId, pick.catalogueId);
    await client.rpc('vehicle.enter', { netId: Number(r.netId), seat: 0 });
    const t0 = performance.now();
    while (!(f?.driving && f.snap.vehicle?.netId === r.netId) && performance.now() - t0 < 5_000) await new Promise((res) => setTimeout(res, 50));
    return { netId: r.netId, model: pick.catalogueId, driving: f?.driving ?? false };
  }));
  registerDebug('netDrive', (dx: number, dz: number, speed?: number) => rep.drive(Number(dx), Number(dz), speed === undefined ? undefined : Number(speed)));
  registerDebug('netExitVehicle', safe(async () => {
    await client.rpc('vehicle.exit');
    return { exited: true };
  }));
  registerDebug('netFace', (cameraOffset?: number) => rep.faceNearest(cameraOffset === undefined ? undefined : Number(cameraOffset)));
  registerDebug('netDrop', () => {
    client.conn.simulateDrop();
    return true;
  });
  registerDebug('netBuyProperty', safe(async (propertyId: string, pay?: PaySource) => {
    const r = await services.property.buy(propertyId, pay);
    return { price: r.price, balances: r.balances, replayed: r.replayed, ownedPropertyId: r.property?.id ?? null };
  }));
  registerDebug('netFriend', safe(async (username: string) => {
    const r = await client.http.friendRequest(username);
    await client.refreshFriends();
    return r;
  }));
  registerDebug('netFriends', safe(async () => client.refreshFriends()));
  registerDebug('netInvite', safe(async (username: string) => {
    const list = await client.refreshFriends();
    const f = list.friends.find((x) => x.username.toLowerCase() === String(username).toLowerCase());
    if (!f) return { error: 'not_friends', message: `${username} is not a friend` };
    await client.invite(f.accountId);
    return { invited: f.accountId };
  }));
  registerDebug('netInvites', () => client.invites.value.map((i) => ({ inviteId: i.inviteId, from: i.fromName, sessionId: i.sessionId })));
  registerDebug('netJoinFriend', safe(async (username: string) => {
    const list = await client.refreshFriends();
    const f = list.friends.find((x) => x.username.toLowerCase() === String(username).toLowerCase());
    if (!f) return { error: 'not_friends', message: `${username} is not a friend` };
    await client.joinFriend(f.accountId);
    return joined();
  }));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
