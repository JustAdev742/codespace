/**
 * MakeHuman's macro body settings (sex, age, muscle, weight, height, proportions and the three
 * ethnic shape sets) turned into the weighted list of compiled targets that produce that body.
 *
 * Every setting runs 0..1 with 0.5 the neutral middle:
 *   - sex 0 female .. 1 male;
 *   - age 0 one year .. 0.1875 eleven .. 0.5 twenty-five .. 1 ninety, blended between the four
 *     age targets (baby, child, young, old) piecewise-linearly across those points;
 *   - muscle and weight blend min / average / max with the middle at 0.5;
 *   - height and proportions add one target past the middle on either side;
 *   - african, asian and caucasian are shares, normalised to sum to one.
 * A target's weight is the product of the weights of the settings in its name. The universal
 * average-muscle average-weight targets are empty: the ethnic targets carry the sex and age
 * shape.
 */
export interface Macro {
  sex: number;
  age: number;
  muscle: number;
  weight: number;
  height: number;
  proportions: number;
  african: number;
  asian: number;
  caucasian: number;
}

export const NEUTRAL: Macro = {
  sex: 0.5, age: 0.5, muscle: 0.5, weight: 0.5, height: 0.5, proportions: 0.5,
  african: 1 / 3, asian: 1 / 3, caucasian: 1 / 3,
};

/** Age in years for an age setting (MakeHuman's scale). */
export function ageYears(age: number): number {
  if (age < 0.1875) return 1 + (age / 0.1875) * 10;
  if (age < 0.5) return 11 + ((age - 0.1875) / 0.3125) * 14;
  return 25 + ((age - 0.5) / 0.5) * 65;
}

/** The age setting for an age in years (inverse of ageYears). */
export function ageSetting(years: number): number {
  if (years < 11) return ((years - 1) / 10) * 0.1875;
  if (years < 25) return 0.1875 + ((years - 11) / 14) * 0.3125;
  return 0.5 + ((years - 25) / 65) * 0.5;
}

function ageWeights(a: number): [string, number][] {
  if (a < 0.1875) return [['baby', 1 - a / 0.1875], ['child', a / 0.1875]];
  if (a < 0.5) {
    const t = (a - 0.1875) / 0.3125;
    return [['child', 1 - t], ['young', t]];
  }
  const t = (a - 0.5) / 0.5;
  return [['young', 1 - t], ['old', t]];
}

function triple(v: number, names: [string, string, string]): [string, number][] {
  return [
    [names[0], Math.max(0, 1 - 2 * v)],
    [names[1], 1 - Math.abs(2 * v - 1)],
    [names[2], Math.max(0, 2 * v - 1)],
  ];
}

/** The weighted targets (names relative to targets/macrodetails/) for a macro setting. */
export function macroTargets(m: Macro): [string, number][] {
  const out: [string, number][] = [];
  const sexes: [string, number][] = [['female', 1 - m.sex], ['male', m.sex]];
  const races: [string, number][] = [['african', m.african], ['asian', m.asian], ['caucasian', m.caucasian]];
  const raceSum = races.reduce((s, r) => s + r[1], 0);
  if (!(raceSum > 0)) throw new Error('ethnic shares sum to zero');
  const muscles = triple(m.muscle, ['minmuscle', 'averagemuscle', 'maxmuscle']);
  const weights = triple(m.weight, ['minweight', 'averageweight', 'maxweight']);
  const heightName = m.height < 0.5 ? 'minheight' : 'maxheight';
  const heightW = Math.abs(2 * m.height - 1);
  const propName = m.proportions < 0.5 ? 'uncommonproportions' : 'idealproportions';
  const propW = Math.abs(2 * m.proportions - 1);
  for (const [sex, sw] of sexes) {
    if (sw <= 0) continue;
    for (const [age, aw] of ageWeights(m.age)) {
      if (aw <= 0) continue;
      for (const [race, rw] of races) {
        if (rw > 0) out.push([`macrodetails/${race}-${sex}-${age}`, sw * aw * (rw / raceSum)]);
      }
      for (const [mu, mw] of muscles) {
        if (mw <= 0) continue;
        for (const [we, ww] of weights) {
          if (ww <= 0) continue;
          const w = sw * aw * mw * ww;
          const body = `${sex}-${age}-${mu}-${we}`;
          out.push([`macrodetails/universal-${body}`, w]);
          if (heightW > 0) out.push([`macrodetails/height/${body}-${heightName}`, w * heightW]);
          if (propW > 0 && age !== 'baby') out.push([`macrodetails/proportions/${body}-${propName}`, w * propW]);
        }
      }
    }
  }
  return out;
}
