/**
 * Where the people kit's source assets come from. Every file is CC0 1.0 (MakeHuman and MPFB
 * release their assets, including the base mesh, targets, proxies, rigs, weights, skins, clothes
 * and hair, under CC0; their program code, which is not used, is AGPL/GPL). Each download is
 * checked against the SHA-256 it had when the kit was built, so a changed upstream file stops
 * the build instead of silently changing the people.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Source {
  file: string;
  url: string;
  sha256: string;
  what: string;
}

const MPFB = 'https://raw.githubusercontent.com/makehumancommunity/mpfb2/master/src/mpfb/data';
const PACKS = 'https://files.makehumancommunity.org/asset_packs';

export const SOURCES = {
  wheel: {
    file: 'makehuman-1.3.2-py3-none-any.whl',
    url: 'https://files.pythonhosted.org/packages/52/7b/d3d997e4b8ee3b16af4d5e9ff5994af82c6467db18fa50e535bb057ff077/makehuman-1.3.2-py3-none-any.whl',
    sha256: '384f0553a66659be95ff05b7c2d2d837376062f1d525dbd8920b029c4c6fa85e',
    what: 'MakeHuman 1.3.2 (PyPI): the compiled body targets, makehuman/data/targets.npz',
  },
  base: {
    file: 'base.obj', url: `${MPFB}/3dobjs/base.obj`,
    sha256: '8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c',
    what: 'MakeHuman base mesh hm08 with its joint helper groups (MPFB copy)',
  },
  rig: {
    file: 'rig.mixamo.json', url: `${MPFB}/rigs/standard/rig.mixamo.json`,
    sha256: 'a4fac2c92abc0876e811d259c8bf1c26a49040bbbcf2155cfadbcac443c6a044',
    what: 'MPFB Mixamo-named skeleton: where each bone sits on the base mesh',
  },
  weights: {
    file: 'weights.mixamo.json', url: `${MPFB}/rigs/standard/weights.mixamo.json`,
    sha256: '4561be4d7c0093d70e3dba4fbacbbbb6d66781573779fb12a0509cefa181b8ae',
    what: 'MPFB skin weights of the base mesh for that skeleton',
  },
  system: {
    file: 'makehuman_system_assets_cc0.zip', url: `${PACKS}/makehuman_system_assets/makehuman_system_assets_cc0.zip`,
    sha256: 'b542127a8e25547c7c29c19f2d1d2adb9a664c80396ecd694095dbc8028a0107',
    what: 'MakeHuman system assets: body proxies, skins, eyes, brows, lashes, clothes, shoes, hair',
  },
  shirts01: { file: 'shirts01_cc0.zip', url: `${PACKS}/shirts01/shirts01_cc0.zip`, sha256: 'a5a723b0e84a109bb190fcfeac7f1de4138d875da3e30fe5b3340eac9f38bcd3', what: 'community pack: tops' },
  pants01: { file: 'pants01_cc0.zip', url: `${PACKS}/pants01/pants01_cc0.zip`, sha256: 'e4e0ec60db34f279be291a83cfd7b342a7c5cf09bb7676682a5f39f4f6ac4ad9', what: 'community pack: trousers and shorts' },
  skirts01: { file: 'skirts01_cc0.zip', url: `${PACKS}/skirts01/skirts01_cc0.zip`, sha256: '293fa0c15e28e8dcea8dfff20cae31aa4b0d1268a6e6ba0a53a92ebb0f36c882', what: 'community pack: skirts' },
  dress01: { file: 'dress01_cc0.zip', url: `${PACKS}/dress01/dress01_cc0.zip`, sha256: 'f49ba54a3c93acd3c3307cc5a96cfc65daf8abfed9212a7e580791d821c9e93a', what: 'community pack: dresses' },
  suits01: { file: 'suits01_cc0.zip', url: `${PACKS}/suits01/suits01_cc0.zip`, sha256: '2b1d8676f3863b188e9eea98c1d8f234543d54c440e791d92b819f8ee1861f19', what: 'community pack: suits' },
  shoes01: { file: 'shoes01_cc0.zip', url: `${PACKS}/shoes01/shoes01_cc0.zip`, sha256: 'ded3f70428505eabbf1f6d7b5f61196a7366ef20757103d276ad0ed336c35ada', what: 'community pack: shoes and boots' },
  hair01: { file: 'hair01_cc0.zip', url: `${PACKS}/hair01/hair01_cc0.zip`, sha256: '49445d69848a313ec41a9970f6a0fe4bcf925c9f1c6ef40a76f119c2e07940c9', what: 'community pack: hair' },
} satisfies Record<string, Source>;

export type SourceId = keyof typeof SOURCES;

function sha256(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * The bytes of a source: from the cache folder, else from `seed` (a folder searched for a file
 * of the same name), else downloaded. Whatever the origin, the hash must match.
 */
export async function loadSource(id: SourceId, cache: string, seed: string[] = []): Promise<Uint8Array> {
  const s: Source = SOURCES[id];
  mkdirSync(cache, { recursive: true });
  const cached = join(cache, s.file);
  if (!existsSync(cached)) {
    const found = seed.map((d) => join(d, s.file)).find((p) => existsSync(p));
    let bytes: Uint8Array;
    if (found) bytes = readFileSync(found);
    else {
      console.log(`downloading ${s.url}`);
      const res = await fetch(s.url);
      if (!res.ok) throw new Error(`${s.url}: HTTP ${res.status}`);
      bytes = new Uint8Array(await res.arrayBuffer());
    }
    const got = sha256(bytes);
    if (got !== s.sha256) throw new Error(`${s.file}: SHA-256 ${got}, expected ${s.sha256} (upstream changed?)`);
    writeFileSync(`${cached}.part`, bytes);
    renameSync(`${cached}.part`, cached);
    return bytes;
  }
  const bytes = readFileSync(cached);
  const got = sha256(bytes);
  if (got !== s.sha256) throw new Error(`${cached}: SHA-256 ${got}, expected ${s.sha256}; delete it to download again`);
  return bytes;
}
