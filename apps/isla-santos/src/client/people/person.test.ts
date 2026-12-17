/**
 * Random residents drawn from the real kit (public/models/humans/kit.json, built by
 * tools/humans/build-kit.ts): every person is dressed from items the kit has, the same seed
 * gives the same person, and a crowd does not repeat its clothes.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { snapWeights } from './bake';
import type { KitItemInfo, KitJson } from './kit';
import { clothingKey, looksOf, morphWeights, randomPerson, type PersonSpec } from './person';

const KIT_FILE = fileURLToPath(new URL('../../../public/models/humans/kit.json', import.meta.url));
const kit: KitJson | null = existsSync(KIT_FILE) ? (JSON.parse(readFileSync(KIT_FILE, 'utf8')) as KitJson) : null;

function itemsOf(k: KitJson, p: PersonSpec): KitItemInfo[] {
  const items = k.sexes[p.sex]!.items;
  return p.wear.map((w) => {
    const info = items.find((i) => i.id === w.id);
    if (!info) throw new Error(`${p.sex} kit has no ${w.id}`);
    return info;
  });
}

describe.skipIf(!kit)('randomPerson (real kit)', () => {
  const k = kit!;

  it('gives the same person for the same seed', () => {
    for (let s = 1; s <= 50; s++) expect(randomPerson(k, s)).toEqual(randomPerson(k, s));
  });

  it('gives different people for different seeds', () => {
    const seen = new Set<string>();
    for (let s = 1; s <= 300; s++) seen.add(JSON.stringify(randomPerson(k, s)));
    expect(seen.size).toBe(300);
  });

  it('dresses everyone from the kit, once per slot', () => {
    for (let s = 1; s <= 600; s++) {
      const p = randomPerson(k, s * 7919);
      const items = itemsOf(k, p);
      const count = (slot: string) => items.filter((i) => i.slot === slot).length;
      expect(k.skins.some((x) => x.id === p.skin && x.sex === p.sex)).toBe(true);
      expect(k.eyes.some((x) => x.id === p.eyes)).toBe(true);
      expect(count('eyes')).toBe(1);
      expect(count('brows')).toBe(1);
      expect(count('lashes')).toBe(1);
      expect(count('shoes')).toBe(1);
      expect(count('hair')).toBeLessThanOrEqual(1);
      expect(count('hat')).toBeLessThanOrEqual(1);
      const form = [count('outfit'), count('dress'), count('top'), count('bottom')].join('');
      expect(['1000', '0100', '0011']).toContain(form);
      p.wear.forEach((w, i) => {
        if (items[i]!.colour === 'tint') expect(w.colour).toMatch(/^#[0-9a-f]{6}$/);
        else expect(w.colour).toBeUndefined();
        expect(p.age).toBeLessThanOrEqual(items[i]!.maxAge ?? Infinity);
      });
      expect(p.shape.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
      p.shape.forEach((v) => expect(v).toBeGreaterThanOrEqual(0));
      expect(p.age).toBeGreaterThanOrEqual(18);
      expect(p.age).toBeLessThanOrEqual(82);
      expect(p.height).toBeGreaterThan(0.9);
      expect(p.height).toBeLessThan(1.1);
    }
  });

  it('keeps a crowd from repeating its clothes or a printed garment', () => {
    let repeats = 0;
    for (let crowd = 1; crowd <= 40; crowd++) {
      const inView = new Set<string>();
      const keys = new Set<string>();
      for (let i = 0; i < 16; i++) {
        const p = randomPerson(k, crowd * 7919 + i * 104729, { avoid: inView });
        const key = clothingKey(k, p);
        expect(keys.has(key)).toBe(false);
        keys.add(key);
        const looks = looksOf(k, p);
        if (looks.some((l) => inView.has(l))) repeats++;
        for (const l of looks) inView.add(l);
      }
    }
    // A printed garment may come back only when twelve draws found nothing new.
    expect(repeats).toBeLessThanOrEqual(8);
  });

  it('picks items by their kit weight', () => {
    const outfits = k.sexes.m!.items.filter((i) => i.slot === 'outfit');
    const rare = outfits.find((i) => (i.weight ?? 1) < 0.5);
    const common = outfits.filter((i) => (i.weight ?? 1) === 1).map((i) => i.id);
    if (!rare || common.length === 0) return;
    const counts = new Map<string, number>();
    for (let s = 1; s <= 8000; s++) {
      for (const w of randomPerson(k, s, { sex: 'm' }).wear) counts.set(w.id, (counts.get(w.id) ?? 0) + 1);
    }
    const commonMean = common.reduce((a, id) => a + (counts.get(id) ?? 0), 0) / common.length;
    const ratio = (counts.get(rare.id) ?? 0) / commonMean;
    expect(ratio).toBeGreaterThan((rare.weight ?? 1) * 0.6);
    expect(ratio).toBeLessThan((rare.weight ?? 1) * 1.5);
  });

  it('gives a crowd different bodies, from a bounded set of presets', () => {
    const presets = (n: number) => {
      const set = new Set<string>();
      for (let s = 1; s <= n; s++) {
        const p = randomPerson(k, s * 7919);
        set.add(`${p.sex}:${Array.from(snapWeights(k.morphs, morphWeights(k, p)), (v) => v.toFixed(3)).join(',')}`);
      }
      return set.size;
    };
    // A street's worth of people rarely share a body; a whole population reuses the grid.
    expect(presets(24)).toBeGreaterThanOrEqual(20);
    expect(presets(5000)).toBeLessThan(1200);
  });
});

describe.skipIf(!kit)('morphWeights and clothingKey (real kit)', () => {
  const k = kit!;
  const base = randomPerson(k, 1, { sex: 'm' });

  it('maps age, build and shape onto the kit morphs', () => {
    const w = (p: Partial<PersonSpec>) => {
      const out = morphWeights(k, { ...base, ...p });
      return Object.fromEntries(k.morphs.map((m, i) => [m, out[i]!]));
    };
    expect(w({ age: 25 }).old).toBe(0);
    expect(w({ age: k.morphAges.old }).old).toBeCloseTo(1, 6);
    expect(w({ weight: -0.5 })).toMatchObject({ thin: 0.5, heavy: 0 });
    expect(w({ weight: 0.4 }).heavy).toBeCloseTo(0.4, 6);
    expect(w({ shape: [0.25, 0.25, 0.5] })).toMatchObject({ african: 0.25, asian: 0.25, caucasian: 0.5 });
  });

  it('keys clothes and their colours only, in any order', () => {
    const p: PersonSpec = { ...base, wear: [] };
    const items = k.sexes.m!.items;
    const top = items.find((i) => i.slot === 'top')!;
    const bottom = items.find((i) => i.slot === 'bottom')!;
    const hair = items.find((i) => i.slot === 'hair')!;
    const shoes = items.find((i) => i.slot === 'shoes')!;
    const a = clothingKey(k, { ...p, wear: [{ id: hair.id, colour: '#111111' }, { id: top.id, colour: '#aa0000' }, { id: bottom.id }, { id: shoes.id }] });
    const b = clothingKey(k, { ...p, wear: [{ id: bottom.id }, { id: top.id, colour: '#aa0000' }, { id: hair.id, colour: '#222222' }] });
    const c = clothingKey(k, { ...p, wear: [{ id: top.id, colour: '#0000aa' }, { id: bottom.id }] });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toContain(hair.id);
    expect(a).not.toContain(shoes.id);
  });
});
