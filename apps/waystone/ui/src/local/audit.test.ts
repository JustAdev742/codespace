import { describe as group, expect, it } from 'vitest';
import { audit, describe, repairFeedback, statesNumber } from './audit';

// The desktop's tests (crates/core/src/assay/audit.rs and turn.rs), case for case.
const clean = (text: string): boolean => audit(text).mistakes.length === 0;

group('arithmetic audit', () => {
  it('passes correct working', () => {
    const a = audit('18 pens is 18 / 3 = 6 groups.\n6 × 4 = $24\nAnswer: 24');
    expect(a.checked).toBe(2);
    expect(a.mistakes).toEqual([]);
    expect(clean('Total: 3 * 18 + 2 * 45 + 30 = 174')).toBe(true);
    expect(clean('1/3 = 0.33 and 2/3 ≈ 0.67')).toBe(true);
    expect(clean('15% of 80 = 12')).toBe(true);
    expect(clean('5/20 = 25%')).toBe(true);
    expect(clean('**Step 2.** 3 + 4 = 7')).toBe(true);
    expect(clean('In 2024, 12 - 5 = 7 remained')).toBe(true);
    expect(clean('$\\frac{3}{4} \\times 100 = 75$')).toBe(true);
    expect(clean('1,200 x 3 = 3,600')).toBe(true);
    expect(clean('(2 + 3) * 4 = 20')).toBe(true);
    expect(clean('2^10 = 1024')).toBe(true);
    expect(clean('17 mod 5 is fine, and 7 - 10 = -3')).toBe(true);
  });

  it('catches wrong arithmetic', () => {
    const a = audit('First, 18 / 3 = 6.\nThen 6 × 4 = 26.\nAnswer: 26');
    expect(a.mistakes).toEqual([{ expression: '6 * 4', claimed: '26', actual: '24' }]);
    expect(describe(a)).toContain('6 * 4 is 24, not 26');
    expect(repairFeedback(a)).toBe('Some of the arithmetic in your answer is wrong: 6 * 4 is 24, not 26. Redo the working with the corrected values and give the complete corrected answer in the same format.');
    expect(clean('17 * 23 = 381')).toBe(false);
    expect(clean('Step 3. 462462 / 42 = 11010')).toBe(false);
    expect(clean('0.185 * 2340 = 423.9')).toBe(false);
    expect(clean('2/3 = 0.7 and 100 - 37 = 67')).toBe(false);
  });

  it('ignores what is not arithmetic', () => {
    for (const text of ['x = 5', 'Let n = 12 be the count', 'The date 2024-05-03 = launch day', 'a + b = 10', 'Score: 3 = good', 'version 1.2.3 = stable', 'f(2) = 4', 'items 1, 2 + 3 = odd']) {
      expect(audit(text).mistakes, text).toEqual([]);
    }
    expect(audit('No numbers here.').checked).toBe(0);
    expect(describe(audit('nothing'))).toBe('no arithmetic to check');
  });
});

group('statesNumber', () => {
  it('finds a calculator result in an answer, rounded or not', () => {
    expect(statesNumber('The total is 1,560.', '1560')).toBe(true);
    expect(statesNumber('It is 156.', '156')).toBe(true);
    expect(statesNumber('It is 156.00 exactly.', '156')).toBe(true);
    expect(statesNumber('About 33.33 each.', '33.333333333333336')).toBe(true);
    expect(statesNumber('The change is -4 degrees.', '-4')).toBe(true);
    expect(statesNumber('About 33 each.', '33.333333333333336')).toBe(false); // a bare integer is not a rounding of a fraction
    expect(statesNumber('It is 158.', '156')).toBe(false);
    expect(statesNumber('It is 1156.', '156')).toBe(false);
    expect(statesNumber('No numbers here.', '156')).toBe(false);
  });
});
