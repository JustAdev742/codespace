// An exact calculator: the desktop's (crates/core/src/assay/calc.rs), ported line for line so
// that a phone checks arithmetic the same way a workstation does.
//
// Small language models are unreliable at arithmetic, and no amount of prompting fixes that. This
// evaluator does whole-number arithmetic exactly (128-bit range, like the desktop's i128) and
// needs no interpreter: nothing a model writes is ever run as code. It is offered to models as
// the `calculator` tool and re-computes the equations they write (audit.ts).

export type Num = { int: bigint } | { float: number };

const I128_MAX = (1n << 127n) - 1n;
const I128_MIN = -(1n << 127n);

function checked(v: bigint): bigint | null {
  return v > I128_MAX || v < I128_MIN ? null : v;
}

const int = (v: bigint): Num => ({ int: v });
const float = (v: number): Num => ({ float: v });

export function asNumber(n: Num): number {
  return 'int' in n ? Number(n.int) : n.float;
}

/** Integers that came out of float maths (e.g. 0.5 * 4) are shown and treated as integers. */
function normalised(n: Num): Num {
  if ('float' in n && Number.isFinite(n.float) && Number.isInteger(n.float) && Math.abs(n.float) < 9.0e15) return int(BigInt(n.float));
  return n;
}

/** Twelve significant digits, without trailing zeros or binary noise. */
export function formatNum(value: Num): string {
  const n = normalised(value);
  if ('int' in n) return n.int.toString();
  const f = n.float;
  if (!Number.isFinite(f)) return String(f);
  if (Math.abs(f) >= 1e21) {
    // Too large for fixed notation in JavaScript: twelve significant digits in e-notation.
    const [mantissa, exponent] = f.toPrecision(12).split('e');
    return `${trimZeros(mantissa!)}e${exponent}`;
  }
  const mag = Math.floor(Math.log10(Math.abs(f)));
  const decimals = Math.min(15, Math.max(0, 11 - mag));
  return trimZeros(f.toFixed(decimals));
}

function trimZeros(s: string): string {
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

type Tok = { num: Num } | { ident: string } | { op: string } | { lparen: true } | { rparen: true } | { comma: true };

const isDigit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';
const isLetter = (c: string): boolean => /\p{L}/u.test(c);
const isWordChar = (c: string): boolean => /[\p{L}\p{N}_]/u.test(c);

function tokenize(src: string): Tok[] {
  const chars = Array.from(src);
  const toks: Tok[] = [];
  let i = 0;
  // Parentheses opened by function calls: inside them a comma separates arguments, elsewhere
  // "1,234,567" is one number.
  const callDepth: boolean[] = [];
  while (i < chars.length) {
    const c = chars[i]!;
    if (/\s/u.test(c) || c === '$' || c === '€' || c === '£' || c === '_') {
      i++;
      continue;
    }
    if (isDigit(c) || (c === '.' && isDigit(chars[i + 1]))) {
      let s = '';
      const inCall = callDepth.at(-1) ?? false;
      let seenDot = false;
      while (i < chars.length) {
        const d = chars[i]!;
        if (isDigit(d)) {
          s += d;
        } else if (d === '.' && !seenDot && isDigit(chars[i + 1])) {
          seenDot = true;
          s += '.';
        } else if (d === ',' && !inCall && !seenDot && chars.slice(i + 1, i + 4).filter(isDigit).length === 3 && !isDigit(chars[i + 4])) {
          // thousands separator
        } else if ((d === 'e' || d === 'E') && (isDigit(chars[i + 1]) || ((chars[i + 1] === '-' || chars[i + 1] === '+') && isDigit(chars[i + 2])))) {
          seenDot = true; // scientific notation is a float
          s += 'e';
          i++;
          s += chars[i];
        } else {
          break;
        }
        i++;
      }
      let n: Num;
      if (seenDot) {
        const f = Number(s);
        if (Number.isNaN(f)) throw new Error(`'${s}' is not a number`);
        n = float(f);
      } else {
        const v = BigInt(s);
        n = checked(v) === null ? float(Number(s)) : int(v);
      }
      toks.push({ num: n });
      continue;
    }
    if (isLetter(c)) {
      let s = '';
      while (i < chars.length && isWordChar(chars[i]!)) {
        s += chars[i]!.toLowerCase();
        i++;
      }
      toks.push({ ident: s });
      continue;
    }
    const two = chars.slice(i, i + 2).join('');
    let op: [string, number] | null = null;
    if (two === '**') op = ['^', 2];
    else if (two === '//') op = ['//', 2];
    else if (c === '+') op = ['+', 1];
    else if (c === '-' || c === '−' || c === '–') op = ['-', 1];
    else if (c === '*' || c === '×' || c === '·') op = ['*', 1];
    else if (c === '/' || c === '÷') op = ['/', 1];
    else if (c === '^' || c === '%' || c === '!') op = [c, 1];
    if (op) {
      toks.push({ op: op[0] });
      i += op[1];
      continue;
    }
    if (c === '(') {
      const last = toks.at(-1);
      callDepth.push(last !== undefined && 'ident' in last);
      toks.push({ lparen: true });
    } else if (c === ')') {
      callDepth.pop();
      toks.push({ rparen: true });
    } else if (c === ',' || c === ';') {
      toks.push({ comma: true });
    } else if (c === '=' && i + 1 === chars.length) {
      // a trailing "=" as in "2+2="
    } else {
      throw new Error(`unexpected character '${c}'`);
    }
    i++;
  }
  return toks;
}

function intPow(base: bigint, exp: bigint): bigint | null {
  if (exp < 0n || exp > 4096n) return null;
  // Stop as soon as the value leaves the 128-bit range, as checked_pow does.
  let result = 1n;
  for (let k = 0n; k < exp; k++) {
    result *= base;
    if (checked(result) === null) return null;
  }
  return result;
}

function factorial(n: Num): Num {
  const m = normalised(n);
  if ('int' in m && m.int >= 0n && m.int <= 33n) {
    let p = 1n;
    for (let k = 2n; k <= m.int; k++) p *= k;
    return int(p);
  }
  if ('int' in m && m.int >= 34n && m.int <= 170n) {
    let p = 1;
    for (let k = 2; k <= Number(m.int); k++) p *= k;
    return float(p);
  }
  throw new Error('factorial needs a whole number between 0 and 170');
}

function comb(nv: Num, kv: Num): Num {
  const n = normalised(nv);
  const k0 = normalised(kv);
  if ('int' in n && 'int' in k0 && n.int >= 0n && k0.int >= 0n) {
    if (k0.int > n.int) return int(0n);
    const k = k0.int < n.int - k0.int ? k0.int : n.int - k0.int;
    let r = 1n;
    for (let i = 0n; i < k; i++) {
      const next = checked(r * (n.int - i));
      if (next === null) throw new Error('result is too large');
      r = next / (i + 1n);
    }
    return int(r);
  }
  throw new Error('comb needs two whole numbers, n >= 0 and k >= 0');
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

const abs = (v: bigint): bigint => (v < 0n ? -v : v);

/** Euclidean remainder: never negative. */
function remEuclid(a: bigint, b: bigint): bigint {
  const r = a % b;
  return r < 0n ? r + abs(b) : r;
}

function divEuclid(a: bigint, b: bigint): bigint {
  const q = a / b;
  return a % b < 0n ? (b > 0n ? q - 1n : q + 1n) : q;
}

function floatRemEuclid(a: number, b: number): number {
  const r = a % b;
  return r < 0 ? r + Math.abs(b) : r;
}

type IntOp = (a: bigint, b: bigint) => bigint;
type FloatOp = (a: number, b: number) => number;

function arith(a: Num, b: Num, intOp: IntOp, floatOp: FloatOp): Num {
  if ('int' in a && 'int' in b) {
    const v = checked(intOp(a.int, b.int));
    return v === null ? float(floatOp(Number(a.int), Number(b.int))) : int(v);
  }
  return float(floatOp(asNumber(a), asNumber(b)));
}

const add = (a: Num, b: Num): Num => arith(a, b, (x, y) => x + y, (x, y) => x + y);
const sub = (a: Num, b: Num): Num => arith(a, b, (x, y) => x - y, (x, y) => x - y);
const mul = (a: Num, b: Num): Num => arith(a, b, (x, y) => x * y, (x, y) => x * y);

function modulo(a: Num, b: Num): Num {
  if (asNumber(b) === 0) throw new Error('modulo by zero');
  if ('int' in a && 'int' in b) return int(remEuclid(a.int, b.int));
  return float(floatRemEuclid(asNumber(a), asNumber(b)));
}

function power(base: Num, exp: Num): Num {
  const e = normalised(exp);
  if ('int' in base && 'int' in e && e.int >= 0n) {
    const v = intPow(base.int, e.int);
    return v === null ? float(Math.pow(Number(base.int), Number(e.int))) : int(v);
  }
  return float(Math.pow(asNumber(base), asNumber(exp)));
}

/** Rounds half away from zero, as Rust's f64::round does. */
function roundHalfAway(x: number): number {
  return Math.sign(x) * Math.round(Math.abs(x));
}

function call(name: string, a: Num[]): Num {
  const need = (n: number): void => {
    if (a.length !== n) throw new Error(`${name} takes ${n} argument${n === 1 ? '' : 's'}`);
  };
  const f1 = (f: (x: number) => number): Num => {
    need(1);
    return float(f(asNumber(a[0]!)));
  };
  const atLeastOne = (): void => {
    if (a.length === 0) throw new Error(`${name} needs at least one argument`);
  };
  switch (name) {
    case 'sqrt': {
      need(1);
      const x = asNumber(a[0]!);
      if (x < 0) throw new Error('square root of a negative number');
      return float(Math.sqrt(x));
    }
    case 'cbrt':
      return f1(Math.cbrt);
    case 'abs': {
      need(1);
      const x = a[0]!;
      return 'int' in x ? int(abs(x.int)) : float(Math.abs(x.float));
    }
    case 'floor':
      return f1(Math.floor);
    case 'ceil':
      return f1(Math.ceil);
    case 'exp':
      return f1(Math.exp);
    case 'ln':
      return f1(Math.log);
    case 'log2':
      return f1(Math.log2);
    case 'log10':
      return f1(Math.log10);
    case 'sin':
      return f1(Math.sin);
    case 'cos':
      return f1(Math.cos);
    case 'tan':
      return f1(Math.tan);
    case 'log':
      if (a.length === 1) return float(Math.log10(asNumber(a[0]!)));
      if (a.length === 2) return float(Math.log(asNumber(a[0]!)) / Math.log(asNumber(a[1]!)));
      throw new Error('log takes 1 or 2 arguments');
    case 'round':
      if (a.length === 1) return float(roundHalfAway(asNumber(a[0]!)));
      if (a.length === 2) {
        const p = Math.pow(10, Math.trunc(asNumber(a[1]!)));
        return float(roundHalfAway(asNumber(a[0]!) * p) / p);
      }
      throw new Error('round takes 1 or 2 arguments');
    case 'pow':
      need(2);
      return power(a[0]!, a[1]!);
    case 'mod':
      need(2);
      return modulo(a[0]!, a[1]!);
    case 'min':
    case 'max': {
      atLeastOne();
      return a.reduce((x, y) => ((name === 'min') === asNumber(y) < asNumber(x) ? y : x));
    }
    case 'sum':
      return a.reduce(add, int(0n));
    case 'avg':
    case 'mean':
    case 'average':
      atLeastOne();
      return float(a.reduce((s, x) => s + asNumber(x), 0) / a.length);
    case 'factorial':
    case 'fact':
      need(1);
      return factorial(a[0]!);
    case 'comb':
    case 'ncr':
    case 'choose':
    case 'binomial':
      need(2);
      return comb(a[0]!, a[1]!);
    case 'perm':
    case 'npr': {
      need(2);
      const n = normalised(a[0]!);
      const k = normalised(a[1]!);
      if ('int' in n && 'int' in k && n.int >= 0n && k.int >= 0n && k.int <= n.int) {
        let r = 1n;
        for (let i = 0n; i < k.int; i++) {
          const next = checked(r * (n.int - i));
          if (next === null) throw new Error('result is too large');
          r = next;
        }
        return int(r);
      }
      if ('int' in n && 'int' in k) return int(0n);
      throw new Error('perm needs two whole numbers');
    }
    case 'gcd':
    case 'lcm': {
      atLeastOne();
      let acc = 0n;
      a.forEach((x, i) => {
        const m = normalised(x);
        if (!('int' in m)) throw new Error(`${name} needs whole numbers`);
        const v = m.int;
        if (i === 0) {
          acc = abs(v);
        } else if (name === 'gcd') {
          acc = gcd(acc, v);
        } else {
          const g = gcd(acc, v);
          if (g === 0n) {
            acc = 0n;
          } else {
            const next = checked((acc / g) * abs(v));
            if (next === null) throw new Error('result is too large');
            acc = next;
          }
        }
      });
      return int(acc);
    }
    default:
      throw new Error(`unknown function '${name}'`);
  }
}

class Parser {
  pos = 0;
  private depth = 0;
  constructor(readonly toks: Tok[]) {}

  private peek(): Tok | undefined {
    return this.toks[this.pos];
  }

  private isOp(tok: Tok | undefined, op: string): boolean {
    return tok !== undefined && 'op' in tok && tok.op === op;
  }

  private isIdent(tok: Tok | undefined, ...words: string[]): boolean {
    return tok !== undefined && 'ident' in tok && words.includes(tok.ident);
  }

  private eatOp(op: string): boolean {
    if (!this.isOp(this.peek(), op)) return false;
    this.pos++;
    return true;
  }

  expr(): Num {
    this.depth++;
    if (this.depth > 200) throw new Error('expression is nested too deeply');
    let v = this.term();
    for (;;) {
      if (this.eatOp('+')) v = add(v, this.term());
      else if (this.eatOp('-')) v = sub(v, this.term());
      else break;
    }
    this.depth--;
    return v;
  }

  private term(): Num {
    let v = this.unary();
    for (;;) {
      if (this.eatOp('*') || (this.isIdent(this.peek(), 'of', 'x', 'times') && ++this.pos > 0)) {
        v = mul(v, this.unary());
      } else if (this.eatOp('/')) {
        const r = this.unary();
        if (asNumber(r) === 0) throw new Error('division by zero');
        v = 'int' in v && 'int' in r && v.int % r.int === 0n ? int(v.int / r.int) : float(asNumber(v) / asNumber(r));
      } else if (this.eatOp('//')) {
        const r = this.unary();
        if (asNumber(r) === 0) throw new Error('division by zero');
        v = 'int' in v && 'int' in r ? int(divEuclid(v.int, r.int)) : float(Math.floor(asNumber(v) / asNumber(r)));
      } else if (this.isIdent(this.peek(), 'mod')) {
        this.pos++;
        v = modulo(v, this.unary());
      } else if (this.peek() !== undefined && 'lparen' in this.peek()!) {
        // implicit multiplication: 2(3+4)
        v = mul(v, this.unary());
      } else {
        break;
      }
    }
    return v;
  }

  private unary(): Num {
    if (this.eatOp('-')) {
      const v = this.unary();
      if ('int' in v) {
        const negated = checked(-v.int);
        return negated === null ? float(-Number(v.int)) : int(negated);
      }
      return float(-v.float);
    }
    if (this.eatOp('+')) return this.unary();
    return this.power();
  }

  private power(): Num {
    const base = this.postfix();
    // Right-associative, and binds tighter than unary minus on the left.
    if (this.eatOp('^')) return power(base, this.unary());
    return base;
  }

  private postfix(): Num {
    let v = this.primary();
    for (;;) {
      if (this.eatOp('!')) {
        v = factorial(v);
      } else if (this.isOp(this.peek(), '%')) {
        // "%" is a percent sign unless a value follows it, in which case it is modulo.
        const next = this.toks[this.pos + 1];
        const nextIsValue = next !== undefined && ('num' in next || 'lparen' in next || ('ident' in next && next.ident !== 'of'));
        this.pos++;
        v = nextIsValue ? modulo(v, this.unary()) : float(asNumber(v) / 100);
      } else {
        break;
      }
    }
    return v;
  }

  private args(): Num[] {
    const args: Num[] = [];
    const first = this.peek();
    if (first !== undefined && 'rparen' in first) {
      this.pos++;
      return args;
    }
    for (;;) {
      args.push(this.expr());
      const t = this.peek();
      if (t !== undefined && 'comma' in t) {
        this.pos++;
      } else if (t !== undefined && 'rparen' in t) {
        this.pos++;
        return args;
      } else {
        throw new Error("expected ',' or ')' in function arguments");
      }
    }
  }

  private primary(): Num {
    const t = this.peek();
    if (t === undefined) throw new Error('the expression ended unexpectedly');
    if ('num' in t) {
      this.pos++;
      return t.num;
    }
    if ('lparen' in t) {
      this.pos++;
      const v = this.expr();
      const close = this.peek();
      if (close === undefined || !('rparen' in close)) throw new Error("missing ')'");
      this.pos++;
      return v;
    }
    if ('ident' in t) {
      this.pos++;
      const next = this.peek();
      if (next !== undefined && 'lparen' in next) {
        this.pos++;
        return call(t.ident, this.args());
      }
      if (t.ident === 'pi') return float(Math.PI);
      if (t.ident === 'e') return float(Math.E);
      throw new Error(`unknown name '${t.ident}' (variables are not supported; write the numbers out)`);
    }
    throw new Error(`unexpected ${'op' in t ? `'${t.op}'` : 'rparen' in t ? "')'" : "','"}`);
  }
}

/** Evaluate an arithmetic expression. Throws an Error that explains what is wrong. */
export function evaluate(expression: string): Num {
  if (expression.length > 2000) throw new Error('expression is too long');
  const toks = tokenize(expression);
  if (toks.length === 0) throw new Error('the expression is empty');
  const p = new Parser(toks);
  const v = normalised(p.expr());
  if (p.pos !== toks.length) throw new Error(`could not understand the expression after position ${p.pos}`);
  if (!Number.isFinite(asNumber(v))) throw new Error('the result is not a finite number');
  return v;
}

/** Evaluate and format for a model or a person: the value, or `error: …`. */
export function evaluateToString(expression: string): { ok: true; value: string } | { ok: false; error: string } {
  try {
    return { ok: true, value: formatNum(evaluate(expression)) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
