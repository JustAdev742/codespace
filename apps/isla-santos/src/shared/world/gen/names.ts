/**
 * Original street names for generated roads. Names are deterministic (seeded by district and
 * line index), unique within a district where the pools allow, and themed by the kind of street:
 * downtown numbered streets crossed by named avenues, leafy names in the suburbs, ridge/canyon
 * names in the hills, ranch and farm names in the country, dock names in the port, aviation
 * names at the airport.
 *
 * All roots are invented or generic words chosen for this project (docs/CONVENTIONS.md: original
 * IP only — no street names from other games).
 */
import { hashString, Rng } from '../../math/rng';

const ROOTS_CITY = [
  'Ambrose', 'Balfour', 'Bellamy', 'Brandeis', 'Calloway', 'Camden', 'Castellan', 'Cordero', 'Corwin', 'Dalton',
  'Dorrance', 'Elmira', 'Fairbanks', 'Fennimore', 'Garrison', 'Gilmore', 'Halverson', 'Harwood', 'Hollis', 'Iverson',
  'Kendrick', 'Kingsley', 'Laramie', 'Lowell', 'Merced', 'Monroe', 'Nolan', 'Ocampo', 'Pemberton', 'Prescott',
  'Quentin', 'Redfern', 'Rosalind', 'Saltillo', 'Sterling', 'Talbot', 'Thornton', 'Ulloa', 'Valencia', 'Wardell',
  'Whitlock', 'Wilder', 'Yardley', 'Abernathy', 'Bancroft', 'Cheval', 'Desmond', 'Eckhart', 'Fulton', 'Grafton',
  'Hennessey', 'Irving', 'Jessup', 'Kilbride', 'Lennox', 'Mercer', 'Newcombe', 'Osgood', 'Pryor', 'Ridley',
  'Sheridan', 'Tolliver', 'Underhill', 'Vance', 'Winslow', 'Alcott', 'Barrington', 'Cortland', 'Dunmore', 'Ellison',
];
const ROOTS_LEAFY = [
  'Alder', 'Arbutus', 'Azalea', 'Birchmont', 'Bluebell', 'Briar', 'Buttonwood', 'Camellia', 'Cedarbrook', 'Clover',
  'Dogwood', 'Elderberry', 'Fernleaf', 'Foxglove', 'Hawthorn', 'Heather', 'Hollyhock', 'Jacaranda', 'Juniper', 'Larkspur',
  'Laurel', 'Linden', 'Magnolia', 'Marigold', 'Meadowlark', 'Mockingbird', 'Myrtle', 'Oakhurst', 'Orchard', 'Peppertree',
  'Primrose', 'Quail', 'Redbud', 'Rosemary', 'Sagebrush', 'Sparrow', 'Sumac', 'Sycamore', 'Tamarind', 'Thistle',
  'Verbena', 'Walnut', 'Willowbend', 'Wren', 'Yarrow', 'Acacia', 'Bayberry', 'Chickadee', 'Daisy', 'Goldfinch',
  'Hazel', 'Ivy', 'Kingfisher', 'Lilac', 'Mulberry', 'Nightingale', 'Olive', 'Poppy', 'Robin', 'Saffron',
];
const ROOTS_HILL = [
  'Cresthaven', 'Skyridge', 'Halcyon', 'Overlook', 'Summit View', 'Ridgecrest', 'Canyon Oak', 'Eagle Rock', 'Starlight', 'Cloudview',
  'High Meadow', 'Stone Pine', 'Vista Grande', 'Lookout', 'Hawk Hill', 'Silver Sage', 'Bellavista', 'Monte Alto', 'Sunset Crest', 'Coyote Ridge',
  'Laurel Pass', 'Mirador', 'Pinecrest', 'Shadow Oak', 'Granite Crest', 'Windward', 'Crown Point', 'Amber Ridge', 'Cielo', 'Serrano',
  'Altamira', 'Paseo Alto', 'Quail Ridge', 'Red Bluff', 'Topaz', 'Falcon Crest', 'Glen Echo', 'Heron Ridge', 'Mesa Verde', 'Rim',
];
const ROOTS_RURAL = [
  'Old Mill', 'Haybarn', 'Cattle Run', 'Dry Creek', 'Saddle', 'Fence Line', 'Windmill', 'Orchard Gap', 'Pecan', 'Stagecoach',
  'Rancho Seco', 'Bitterbrush', 'Cottonwood', 'Barley', 'Corral', 'Quarry', 'Spring Hollow', 'Lone Oak', 'Granary', 'Trailhead',
];
const ROOTS_PORT = ['Dockside', 'Bollard', 'Hawser', 'Gantry', 'Pier', 'Berth', 'Capstan', 'Cargo', 'Keel', 'Ballast', 'Wharf', 'Drydock', 'Mooring', 'Tidewater'];
const ROOTS_AIRPORT = ['Hangar', 'Apron', 'Runway View', 'Airfreight', 'Skyway', 'Jetstream', 'Beacon', 'Windsock', 'Tailwind', 'Concourse', 'Glidepath', 'Propeller', 'Radar', 'Airmail'];

export type NameTheme = 'city' | 'leafy' | 'hill' | 'rural' | 'port' | 'airport';
export type NameKind = 'avenue' | 'street' | 'lane' | 'court' | 'drive' | 'road' | 'numbered' | 'service';

const SUFFIX: Record<NameKind, readonly string[]> = {
  avenue: ['Ave', 'Blvd', 'Pkwy'],
  street: ['St', 'St', 'Way', 'Pl'],
  lane: ['Ln', 'Way', 'Dr', 'Pl'],
  court: ['Ct', 'Cir', 'Pl'],
  drive: ['Dr', 'Rd', 'Ter', 'Trl', 'Way'],
  road: ['Rd', 'Ln', 'Rd'],
  numbered: ['St'],
  service: ['Rd', 'Way', 'Ln'],
};

const POOLS: Record<NameTheme, readonly string[]> = {
  city: ROOTS_CITY, leafy: ROOTS_LEAFY, hill: ROOTS_HILL, rural: ROOTS_RURAL, port: ROOTS_PORT, airport: ROOTS_AIRPORT,
};

function ordinal(n: number): string {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  const r = n % 10;
  return `${n}${r === 1 ? 'st' : r === 2 ? 'nd' : r === 3 ? 'rd' : 'th'}`;
}

/** Hands out unique names within one district (and, with a shared `used` set, across districts). */
export class NameAllocator {
  readonly #rng: Rng;
  readonly #used: Set<string>;
  readonly #theme: NameTheme;

  constructor(seed: number, districtId: string, theme: NameTheme, used: Set<string>) {
    this.#rng = new Rng((seed ^ hashString(districtId)) >>> 0);
    this.#used = used;
    this.#theme = theme;
  }

  /** Numbered street ("12th St"); numbers run along the grid axis. */
  numbered(n: number, prefix = ''): string {
    const name = `${prefix}${ordinal(Math.max(1, n))} St`;
    this.#used.add(name);
    return name;
  }

  next(kind: NameKind): string {
    const pool = POOLS[kind === 'service' && this.#theme !== 'port' && this.#theme !== 'airport' ? 'rural' : this.#theme];
    const suffixes = SUFFIX[kind];
    for (let attempt = 0; attempt < 400; attempt++) {
      const root = this.#rng.pick(pool);
      const suffix = this.#rng.pick(suffixes);
      const name = attempt < 200 ? `${root} ${suffix}` : `${this.#rng.pick(['North', 'South', 'East', 'West', 'Upper', 'Lower'])} ${root} ${suffix}`;
      if (!this.#used.has(name)) {
        this.#used.add(name);
        return name;
      }
    }
    const name = `${this.#rng.pick(pool)} ${this.#rng.int(2, 99)} ${suffixes[0]}`;
    this.#used.add(name);
    return name;
  }
}

/** Name theme of a district archetype. */
export function themeOf(archetype: string): NameTheme {
  switch (archetype) {
    case 'suburban': case 'upscale_residential': case 'park_neighbourhood': case 'marina': case 'beachfront':
      return 'leafy';
    case 'hillside_estates': case 'luxury_estates':
      return 'hill';
    case 'mountain': case 'highlands': case 'rural_valley': case 'wetlands':
      return 'rural';
    case 'port':
      return 'port';
    case 'airport':
      return 'airport';
    default:
      return 'city';
  }
}
