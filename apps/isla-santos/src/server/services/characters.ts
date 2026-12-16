import type { CharacterAppearance } from '../../client/core/contracts';
import { AppearanceSchema, CharacterName, type CharacterInfo } from '../../shared/net/protocol';
import { STARTER_VEHICLE } from '../../shared/services/catalog';
import { GameError, ErrorCode } from '../errors';
import type { Db, Queryable } from '../db/db';
import { lockAccount } from '../db/repo/accounts';
import { audit } from '../db/repo/audit';
import { getOwnedCharacter, insertCharacter, listCharacters, MAX_CHARACTERS_PER_ACCOUNT, updateAppearance, type Character } from '../db/repo/characters';
import { createWallets, getBalances, postTransaction, type PostingLine } from '../db/repo/ledger';
import { insertVehicle } from '../db/repo/vehicles';
import type { Log } from '../log';

/**
 * Character lifecycle: list and create. Creating a character is ONE transaction that locks
 * the account row (so two concurrent creations cannot take the same slot or exceed the
 * limit), inserts the character and its two wallets, grants the starting funds through the
 * ledger (reason `starting_funds`, idempotency key `starting_funds:<characterId>`) and the
 * starter vehicle, and writes the audit entry.
 */

export interface CharacterServiceOptions {
  startingCash: number;
  startingBank: number;
}

export class CharacterService {
  constructor(
    private readonly db: Db,
    private readonly opts: CharacterServiceOptions,
    private readonly log: Log,
  ) {}

  async list(accountId: string): Promise<CharacterInfo[]> {
    const chars = await listCharacters(this.db, accountId);
    return Promise.all(chars.map((c) => this.#info(this.db, c)));
  }

  /** The account's character, or not_found (also for other accounts' characters). */
  async get(accountId: string, characterId: string): Promise<Character> {
    const c = await getOwnedCharacter(this.db, accountId, characterId);
    if (!c) throw new GameError(ErrorCode.NotFound, 'character not found');
    return c;
  }

  async info(accountId: string, characterId: string): Promise<CharacterInfo> {
    return this.#info(this.db, await this.get(accountId, characterId));
  }

  async create(accountId: string, input: { name: unknown; appearance: unknown }, ctx: { ip?: string | null } = {}): Promise<CharacterInfo> {
    const name = CharacterName.safeParse(typeof input.name === 'string' ? input.name.trim() : input.name);
    if (!name.success) throw new GameError(ErrorCode.BadRequest, 'invalid character name');
    const appearance = AppearanceSchema.safeParse(input.appearance);
    if (!appearance.success) throw new GameError(ErrorCode.BadRequest, 'invalid appearance');

    const info = await this.db.tx(async (tx) => {
      const account = await lockAccount(tx, accountId);
      if (!account) throw new GameError(ErrorCode.Unauthorized, 'account not found');
      const existing = await listCharacters(tx, accountId);
      if (existing.length >= MAX_CHARACTERS_PER_ACCOUNT) throw new GameError(ErrorCode.LimitReached, `at most ${MAX_CHARACTERS_PER_ACCOUNT} characters per account`);
      const used = new Set(existing.map((c) => c.slot));
      let slot = 0;
      while (used.has(slot)) slot++;

      const character = await insertCharacter(tx, { accountId, slot, name: name.data, appearance: appearance.data as CharacterAppearance });
      await createWallets(tx, character.id);

      const { startingCash, startingBank } = this.opts;
      const lines: PostingLine[] = [];
      if (startingCash > 0) lines.push({ characterId: character.id, kind: 'cash', amount: startingCash });
      if (startingBank > 0) lines.push({ characterId: character.id, kind: 'bank', amount: startingBank });
      if (lines.length) {
        lines.push({ system: 'system:mint', amount: -(startingCash + startingBank) });
        await postTransaction(tx, {
          key: `starting_funds:${character.id}`,
          characterId: character.id,
          reason: 'starting_funds',
          metadata: { cash: startingCash, bank: startingBank },
          lines,
        });
      }
      await insertVehicle(tx, { characterId: character.id, catalogueId: STARTER_VEHICLE, garagePropertyId: null, garageSlot: 0, purchasePrice: 0 });
      await audit(tx, { action: 'character.create', accountId, characterId: character.id, ip: ctx.ip ?? null, details: { slot, name: character.name } });
      return this.#info(tx, character);
    });
    this.log.info({ accountId, characterId: info.id }, '[characters] created');
    return info;
  }

  /** Change a character's appearance (seen by others from the next session join). */
  async setAppearance(accountId: string, characterId: string, input: unknown, ctx: { ip?: string | null } = {}): Promise<CharacterInfo> {
    const appearance = AppearanceSchema.safeParse(input);
    if (!appearance.success) throw new GameError(ErrorCode.BadRequest, 'invalid appearance');
    const c = await this.get(accountId, characterId);
    await updateAppearance(this.db, c.id, appearance.data as CharacterAppearance);
    await audit(this.db, { action: 'character.appearance', accountId, characterId: c.id, ip: ctx.ip ?? null, details: {} });
    return this.#info(this.db, { ...c, appearance: appearance.data as CharacterAppearance });
  }

  async #info(q: Queryable, c: Character): Promise<CharacterInfo> {
    const b = await getBalances(q, c.id);
    return { id: c.id, name: c.name, appearance: c.appearance, repXp: c.repXp, repLevel: c.repLevel, cash: b.cash, bank: b.bank };
  }
}
