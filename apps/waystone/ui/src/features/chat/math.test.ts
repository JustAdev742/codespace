import { describe, expect, it } from 'vitest';
import { hasMath, prepareMath } from './math';

describe('prepareMath', () => {
  it('leaves text without maths alone', () => {
    const text = 'Plain words, a [link](https://example.org) and `code`.';
    expect(hasMath(text)).toBe(false);
    expect(prepareMath(text)).toBe(text);
  });

  it('keeps well-formed inline and display maths', () => {
    expect(prepareMath('So $2x + 3 = 7$ gives $x = 2$.')).toBe('So $2x + 3 = 7$ gives $x = 2$.');
    expect(prepareMath('$$\na^2 + b^2 = c^2\n$$')).toBe('$$\na^2 + b^2 = c^2\n$$');
  });

  it('escapes prices so that two of them are not read as a formula', () => {
    expect(prepareMath('It costs $5 and $10.')).toBe('It costs \\$5 and \\$10.');
    expect(prepareMath('Either $5/$10 or $20')).toBe('Either \\$5/\\$10 or \\$20');
    expect(prepareMath('A lone $ sign, $x$ and $ spaced $ ones')).toBe('A lone \\$ sign, $x$ and \\$ spaced \\$ ones');
  });

  it('turns bracket forms into dollar forms', () => {
    expect(prepareMath('The root is \\( x = \\frac{1}{2} \\).')).toBe('The root is $x = \\frac{1}{2}$.');
    expect(prepareMath('Then\n\\[\nE = mc^2\n\\]\ndone')).toBe('Then\n\n$$\nE = mc^2\n$$\n\ndone');
  });

  it('does not touch code spans or fenced code', () => {
    const text = 'Run `echo $HOME` then:\n```sh\necho "$5 and $10" \\( x \\)\n```\nand pay $3.';
    expect(prepareMath(text)).toBe('Run `echo $HOME` then:\n```sh\necho "$5 and $10" \\( x \\)\n```\nand pay \\$3.');
  });

  it('respects an already escaped dollar', () => {
    expect(prepareMath('Costs \\$5, and $x$ is unknown')).toBe('Costs \\$5, and $x$ is unknown');
  });
});
