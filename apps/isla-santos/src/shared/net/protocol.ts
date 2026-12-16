import { z } from 'zod';
import type { CharacterAppearance } from '../../client/core/contracts';
import { PLAYER_MODES } from './snapshot';

/**
 * Isla Santos network protocol, version PROTOCOL_VERSION. Every WebSocket message is one
 * binary frame: [u8 message type][payload]. Two payload encodings:
 *
 * - Binary codecs for the high-rate messages: Move (client -> server, src/shared/net/move.ts)
 *   and Snapshot (server -> client, src/shared/net/snapshot.ts).
 * - MessagePack (msgpackr) for every control message, validated against the zod schemas
 *   below after a strict structural pre-scan (src/shared/net/messages.ts).
 *
 * Any change to a schema or codec that an older peer cannot read bumps PROTOCOL_VERSION;
 * the server rejects a Hello with a different version (error "protocol_mismatch").
 */
export const PROTOCOL_VERSION = 2;

/** WebSocket path on the game server. */
export const WS_PATH = '/ws';

export const MsgType = {
  // client -> server
  Hello: 1,
  Join: 2,
  Leave: 3,
  Move: 4,
  Rpc: 5,
  Chat: 6,
  Ping: 7,
  Fire: 8,
  EnvDamage: 9,
  // server -> client
  Welcome: 64,
  Joined: 65,
  Left: 66,
  Snapshot: 67,
  Correction: 68,
  RpcResult: 69,
  ChatMsg: 70,
  Pong: 71,
  PlayerJoined: 72,
  PlayerLeft: 73,
  Event: 74,
  Error: 75,
  Redirect: 76,
  Blips: 77,
} as const;
export type MsgTypeId = (typeof MsgType)[keyof typeof MsgType];

export const LIMITS = {
  /** Largest client -> server frame the server accepts (ws maxPayload). */
  maxClientMessageBytes: 8 * 1024,
  /** Largest server -> client frame a client should accept. */
  maxServerMessageBytes: 512 * 1024,
  maxChatChars: 200,
  maxNameChars: 24,
  maxTokenChars: 4096,
} as const;

export const SESSION_TYPES = ['public', 'private', 'friends', 'invite', 'solo'] as const;
export type SessionType = (typeof SESSION_TYPES)[number];

// --- shared building blocks ------------------------------------------------------------------

/** Database ids travel as decimal strings (PostgreSQL BIGINT). */
export const DbId = z.string().regex(/^[1-9][0-9]{0,18}$/, 'id');
export const Finite = z.number();
export const Vec3T = z.tuple([Finite, Finite, Finite]);
const Unit = z.number().min(0).max(1);
const HexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const SmallInt = (max: number) => z.number().int().min(0).max(max);
export const U32 = z.number().int().min(0).max(2 ** 32 - 1);
export const Username = z.string().regex(/^[A-Za-z0-9_]{3,20}$/, 'username: 3-20 letters, digits or _');
export const CharacterName = z
  .string()
  .min(2)
  .max(LIMITS.maxNameChars)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} .'_-]*$/u, 'character name: letters, digits, space . \' _ -');

export const AppearanceSchema = z.strictObject({
  bodyType: z.enum(['masculine', 'feminine']),
  height: Unit,
  build: Unit,
  skinTone: Unit,
  hairStyle: SmallInt(63),
  hairColor: Unit,
  facialHair: SmallInt(31),
  outfit: z.strictObject({
    top: SmallInt(63),
    topColor: HexColor,
    legs: SmallInt(63),
    legsColor: HexColor,
    shoes: SmallInt(63),
    shoesColor: HexColor,
    hat: SmallInt(63),
    glasses: SmallInt(31),
  }),
});
// The schema must produce exactly the contract type.
const _appearanceMatches: z.infer<typeof AppearanceSchema> extends CharacterAppearance ? (CharacterAppearance extends z.infer<typeof AppearanceSchema> ? true : never) : never = true;
void _appearanceMatches;

export const PlayerModeSchema = z.enum(PLAYER_MODES);

export const CharacterInfoSchema = z.strictObject({
  id: DbId,
  name: CharacterName,
  appearance: AppearanceSchema,
  repXp: z.number().int().min(0),
  repLevel: z.number().int().min(1),
  cash: z.number().int().min(0),
  bank: z.number().int().min(0),
});
export type CharacterInfo = z.infer<typeof CharacterInfoSchema>;

export const PlayerInfoSchema = z.strictObject({
  /** Session-local entity id used in snapshots. */
  id: U32,
  accountId: DbId,
  name: z.string().max(LIMITS.maxNameChars),
  appearance: AppearanceSchema,
  repLevel: z.number().int().min(1),
});
export type PlayerInfo = z.infer<typeof PlayerInfoSchema>;

// --- client -> server ------------------------------------------------------------------------

/** One-time admission ticket handed out with a Redirect (join a session on another server). */
export const TicketSchema = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

export const HelloSchema = z.strictObject({
  v: z.number().int(),
  token: z.string().min(1).max(LIMITS.maxTokenChars),
  /** Reconnect token from a previous Welcome, to resume a session within the grace period. */
  reconnect: z.string().min(16).max(128).optional(),
  /** Character to play (one of the account's); default: the most recently played one. */
  character: DbId.optional(),
  client: z.string().max(64).optional(),
});

export const JoinSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('matchmake') }),
  z.strictObject({ mode: z.literal('create'), type: z.enum(SESSION_TYPES), capacity: z.number().int().min(1).max(128).optional() }),
  z.strictObject({ mode: z.literal('code'), code: z.string().regex(/^[A-Z0-9]{6}$/) }),
  z.strictObject({ mode: z.literal('invite'), inviteId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/) }),
  z.strictObject({ mode: z.literal('session'), sessionId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/), ticket: TicketSchema.optional() }),
  z.strictObject({ mode: z.literal('friend'), accountId: DbId }),
]);
export type JoinRequest = z.infer<typeof JoinSchema>;

export const LeaveSchema = z.strictObject({});

export const RpcRequestSchema = z.strictObject({
  id: U32,
  m: z.string().min(1).max(48),
  /** Idempotency key; required by every method that moves money or ownership. */
  idem: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
  p: z.record(z.string(), z.unknown()).optional(),
});
export type RpcRequest = z.infer<typeof RpcRequestSchema>;

export const ChatSchema = z.strictObject({ text: z.string().min(1).max(LIMITS.maxChatChars) });
export const PingSchema = z.strictObject({ t: Finite });

export const FireSchema = z.strictObject({
  /** Weapon catalogue id; must be the equipped, owned weapon. */
  w: z.string().min(1).max(48),
  /** Muzzle/eye origin and unit direction of the shot. */
  o: Vec3T,
  d: Vec3T,
  /** Claimed hit: target player entity id, hit point, headshot. */
  tp: U32.optional(),
  hp: Vec3T.optional(),
  hs: z.boolean().optional(),
  /** Client clock (ms) when fired. */
  t: U32,
});
export type FireRequest = z.infer<typeof FireSchema>;

export const ENV_DAMAGE_CAUSES = ['fall', 'crash', 'drown', 'fire', 'explosion', 'other'] as const;
export const EnvDamageSchema = z.strictObject({ a: z.number().min(0).max(1000), c: z.enum(ENV_DAMAGE_CAUSES) });

// --- server -> client ------------------------------------------------------------------------

export const WelcomeSchema = z.strictObject({
  v: z.number().int(),
  serverId: z.string(),
  accountId: DbId,
  username: Username,
  character: CharacterInfoSchema.nullable(),
  /** Give this back in Hello.reconnect after a dropped connection (valid RECONNECT_GRACE_S). */
  reconnect: z.string(),
  /** True when this connection resumes a player still held in a session: a Joined (resumed) follows. */
  resuming: z.boolean(),
  tickHz: z.number(),
  snapshotHz: z.number(),
  /** Server clock (ms since epoch) when sent. */
  serverTime: Finite,
});
export type Welcome = z.infer<typeof WelcomeSchema>;

export const SpawnSchema = z.strictObject({
  p: Vec3T,
  h: Finite,
  /** The y value is a hint: the client should settle onto the ground. */
  snap: z.boolean(),
});

export const JoinedSchema = z.strictObject({
  sessionId: z.string(),
  type: z.enum(SESSION_TYPES),
  code: z.string().nullable(),
  capacity: z.number().int(),
  you: U32,
  resumed: z.boolean(),
  players: z.array(PlayerInfoSchema).max(512),
  spawn: SpawnSchema,
  health: Finite,
  armor: Finite,
});
export type Joined = z.infer<typeof JoinedSchema>;

export const LeftSchema = z.strictObject({ reason: z.string().max(64) });

export const CorrectionSchema = z.strictObject({
  /** Correction id; the client echoes the newest one it applied in Move.correctionAck. */
  id: U32,
  /** Client Move seq that was rejected (0 for server-initiated teleports). */
  seq: U32,
  p: Vec3T,
  v: Vec3T,
  h: Finite,
  mode: PlayerModeSchema,
  /** Vehicle netId the player is in (server truth), or null. */
  vehicle: z.string().nullable(),
  seat: z.number().int().min(0).max(15),
  /**
   * A movement verdict that rejected Move `seq` (speed, accel, teleport, rise, fall, bounds,
   * under_world, collision, clock, mode), or a state change the server made: respawn, seat
   * (seated in `vehicle`: drive or ride from here), exit (taken out of the vehicle).
   */
  reason: z.string().max(48),
  snap: z.boolean(),
});
export type Correction = z.infer<typeof CorrectionSchema>;

export const RpcResultSchema = z.union([
  z.strictObject({ id: U32, ok: z.literal(true), r: z.unknown() }),
  z.strictObject({ id: U32, ok: z.literal(false), e: z.strictObject({ code: z.string().max(48), msg: z.string().max(300) }) }),
]);
export type RpcResult = z.infer<typeof RpcResultSchema>;

export const ChatMsgSchema = z.strictObject({ from: U32, name: z.string().max(LIMITS.maxNameChars), text: z.string().max(LIMITS.maxChatChars), t: Finite });
export const PongSchema = z.strictObject({ t: Finite, s: Finite });
export const PlayerLeftSchema = z.strictObject({ id: U32, reason: z.string().max(48) });
export const EventSchema = z.strictObject({ k: z.string().max(48), d: z.unknown().optional() });
export const ErrorSchema = z.strictObject({ code: z.string().max(48), msg: z.string().max(300), fatal: z.boolean().optional() });
/**
 * The session lives on another server process: connect to `url`, send Hello, then
 * Join { mode: 'session', sessionId, ticket }. The ticket admits this account to that session
 * once (it carries the invite/code/friend permission that was checked here).
 */
export const RedirectSchema = z.strictObject({ url: z.string().max(300), sessionId: z.string().max(64), ticket: z.string().max(64).nullable(), reason: z.string().max(48) });
/** Map blips: [entity id, x metres, z metres] for every member of the session. */
export const BlipsSchema = z.strictObject({ b: z.array(z.tuple([U32, z.number().int(), z.number().int()])).max(512) });

/** Control-message schemas by type. Move and Snapshot are binary and not listed. */
export const ClientSchemas = {
  [MsgType.Hello]: HelloSchema,
  [MsgType.Join]: JoinSchema,
  [MsgType.Leave]: LeaveSchema,
  [MsgType.Rpc]: RpcRequestSchema,
  [MsgType.Chat]: ChatSchema,
  [MsgType.Ping]: PingSchema,
  [MsgType.Fire]: FireSchema,
  [MsgType.EnvDamage]: EnvDamageSchema,
} as const;

export const ServerSchemas = {
  [MsgType.Welcome]: WelcomeSchema,
  [MsgType.Joined]: JoinedSchema,
  [MsgType.Left]: LeftSchema,
  [MsgType.Correction]: CorrectionSchema,
  [MsgType.RpcResult]: RpcResultSchema,
  [MsgType.ChatMsg]: ChatMsgSchema,
  [MsgType.Pong]: PongSchema,
  [MsgType.PlayerJoined]: PlayerInfoSchema,
  [MsgType.PlayerLeft]: PlayerLeftSchema,
  [MsgType.Event]: EventSchema,
  [MsgType.Error]: ErrorSchema,
  [MsgType.Redirect]: RedirectSchema,
  [MsgType.Blips]: BlipsSchema,
} as const;

export type ClientControlType = keyof typeof ClientSchemas;
export type ServerControlType = keyof typeof ServerSchemas;
export type ClientPayload<T extends ClientControlType> = z.infer<(typeof ClientSchemas)[T]>;
export type ServerPayload<T extends ServerControlType> = z.infer<(typeof ServerSchemas)[T]>;

/**
 * Error codes the server uses in Error messages, RPC failures and HTTP API error bodies
 * (`{ error: { code, msg } }`). Codes are plain strings on the wire: adding one does not
 * change PROTOCOL_VERSION, and clients must treat unknown codes as a generic failure.
 */
export const ErrorCode = {
  BadRequest: 'bad_request',
  ProtocolMismatch: 'protocol_mismatch',
  Unauthorized: 'unauthorized',
  /** Wrong username or password (deliberately not saying which). */
  InvalidCredentials: 'invalid_credentials',
  /** Access token past its expiry: refresh it. */
  TokenExpired: 'token_expired',
  Banned: 'banned',
  /** Unique value already taken (username...). */
  Conflict: 'conflict',
  PayloadTooLarge: 'payload_too_large',
  RateLimited: 'rate_limited',
  NotFound: 'not_found',
  Forbidden: 'forbidden',
  SessionFull: 'session_full',
  NotInSession: 'not_in_session',
  NoCharacter: 'no_character',
  InsufficientFunds: 'insufficient_funds',
  AlreadyOwned: 'already_owned',
  LimitReached: 'limit_reached',
  InvalidState: 'invalid_state',
  IdempotencyRequired: 'idempotency_required',
  IdempotencyMismatch: 'idempotency_mismatch',
  Unavailable: 'unavailable',
  Internal: 'internal',
} as const;
