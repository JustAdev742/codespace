import { describe, expect, it } from 'vitest';
import { evaluateToString } from './calc';

// The desktop's tests (crates/core/src/assay/calc.rs), case for case.
function ev(s: string): string {
  const r = evaluateToString(s);
  return r.ok ? r.value : `ERR ${r.error}`;
}

describe('calculator', () => {
  it('does integer arithmetic exactly', () => {
    expect(ev('4321 * 4043')).toBe('17469803');
    expect(ev('123456789 * 987654321')).toBe('121932631112635269');
    expect(ev('2^100')).toBe('1267650600228229401496703205376');
    expect(ev('2**10 - 24')).toBe('1000');
    expect(ev('17 // 5')).toBe('3');
    expect(ev('17 % 5')).toBe('2');
    expect(ev('17 mod 5')).toBe('2');
    expect(ev('-7 // 2')).toBe('-4');
    expect(ev('100 / 4')).toBe('25');
    expect(ev('20!')).toBe('2432902008176640000');
    expect(ev('comb(11, 4)')).toBe('330');
    expect(ev('C(6,1)')).toBe("ERR unknown function 'c'");
    expect(ev('perm(5, 2) + gcd(84, 36) + lcm(4, 6)')).toBe('44');
  });

  it('follows precedence and grouping', () => {
    expect(ev('2 + 3 * 4')).toBe('14');
    expect(ev('(2 + 3) * 4')).toBe('20');
    expect(ev('2 ^ 3 ^ 2')).toBe('512');
    expect(ev('-2 ^ 2')).toBe('-4');
    expect(ev('2(3 + 4)')).toBe('14');
    expect(ev('10 - 4 - 3')).toBe('3');
    expect(ev('3 × 4 ÷ 6')).toBe('2');
  });

  it('reads decimals, percentages and thousands separators', () => {
    expect(ev('0.1 + 0.2')).toBe('0.3');
    expect(ev('18.5% of 2,340')).toBe('432.9');
    expect(ev('15% * 80')).toBe('12');
    expect(ev('1,234,567 + 1')).toBe('1234568');
    expect(ev('$1,250.50 * 3')).toBe('3751.5');
    expect(ev('max(1,234)')).toBe('234'); // inside a call a comma separates arguments
    expect(ev('7 / 2')).toBe('3.5');
    expect(ev('1 / 3')).toBe('0.333333333333');
    expect(ev('round(2/3, 2)')).toBe('0.67');
    expect(ev('1e3 + 1')).toBe('1001');
    expect(ev('sqrt(144) + cbrt(27)')).toBe('15');
    expect(ev('mean(2, 4, 9)')).toBe('5');
    expect(ev('2+2=')).toBe('4');
  });

  it('explains errors instead of failing', () => {
    expect(ev('1 / 0')).toMatch(/^ERR division by zero/);
    expect(ev('')).toMatch(/^ERR/);
    expect(ev('2 +')).toMatch(/^ERR/);
    expect(ev('x + 1')).toContain('unknown name');
    expect(ev('import os')).toMatch(/^ERR/);
    expect(ev('sqrt(-1)')).toMatch(/^ERR/);
    expect(ev('('.repeat(500))).toMatch(/^ERR/);
    expect(ev('9^9^9^9')).toMatch(/^ERR/); // overflow to infinity is an error, not a wrong number
    expect(ev('200!')).toMatch(/^ERR/);
  });

  it('keeps the 128-bit range of the desktop and falls back to a float beyond it', () => {
    expect(ev('2^126 - 1 + 2^126')).toBe('170141183460469231731687303715884105727');
    expect(ev('2^127 * 4')).toMatch(/e\+38$/);
    expect(ev('100!')).toBe('9.33262154439e+157');
    expect(ev('round(-2.5)')).toBe('-3'); // half away from zero, as the desktop rounds
  });
});
