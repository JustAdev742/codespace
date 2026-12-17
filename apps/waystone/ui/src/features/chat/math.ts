// Getting model-written maths ready for the Markdown parser.
//
// Models write maths as \( … \) and \[ … \] at least as often as with dollar signs, and
// they also write prices ("$5 and $10"). The parser only understands dollars, and would
// read two prices as one formula. This pass, outside code, turns the bracket forms into
// dollar forms and escapes dollar signs that are not opening a formula.

const FENCE = /^(\s{0,3})(`{3,}|~{3,})/;

/** True when the text may contain maths, so the maths renderer is worth loading. */
export function hasMath(text: string): boolean {
  return /\$[^\s$]|\\\(|\\\[/.test(text);
}

/**
 * A `$` opens inline maths only if it is not followed by a space and a closing `$` exists on
 * the same line that is not preceded by a space and not followed by a digit (the rule
 * Pandoc uses). Anything else is a literal dollar sign.
 */
function escapeLooseDollars(segment: string): string {
  let out = '';
  let i = 0;
  while (i < segment.length) {
    const ch = segment[i]!;
    if (ch === '\\' && i + 1 < segment.length) {
      out += ch + segment[i + 1]!;
      i += 2;
      continue;
    }
    if (ch !== '$') {
      out += ch;
      i++;
      continue;
    }
    // Display maths: leave `$$` pairs to the parser.
    if (segment[i + 1] === '$') {
      const close = segment.indexOf('$$', i + 2);
      if (close === -1) {
        out += '$$';
        i += 2;
      } else {
        out += segment.slice(i, close + 2);
        i = close + 2;
      }
      continue;
    }
    const next = segment[i + 1];
    let close = -1;
    if (next !== undefined && !/\s/.test(next)) {
      for (let j = i + 1; j < segment.length; j++) {
        const c = segment[j]!;
        if (c === '\n') break;
        if (c === '\\') {
          j++;
          continue;
        }
        if (c === '$') {
          const before = segment[j - 1]!;
          const after = segment[j + 1];
          if (!/\s/.test(before) && !(after !== undefined && /\d/.test(after))) close = j;
          break;
        }
      }
    }
    if (close === -1) {
      out += '\\$';
      i++;
    } else {
      out += segment.slice(i, close + 1);
      i = close + 1;
    }
  }
  return out;
}

function convertBrackets(segment: string): string {
  return segment
    .replace(/\\\[([\s\S]+?)\\\]/g, (_match, body: string) => `\n$$\n${body.trim()}\n$$\n`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_match, body: string) => `$${body.trim()}$`);
}

/** Apply `change` to the parts of a line that are not inside `inline code`. */
function outsideInlineCode(text: string, change: (segment: string) => string): string {
  let out = '';
  let i = 0;
  let plainStart = 0;
  while (i < text.length) {
    if (text[i] !== '`') {
      i++;
      continue;
    }
    let ticks = 0;
    while (text[i + ticks] === '`') ticks++;
    const fence = '`'.repeat(ticks);
    const close = text.indexOf(fence, i + ticks);
    if (close === -1) break;
    out += change(text.slice(plainStart, i)) + text.slice(i, close + ticks);
    i = close + ticks;
    plainStart = i;
  }
  return out + change(text.slice(plainStart));
}

export function prepareMath(text: string): string {
  if (!hasMath(text)) return text;
  const lines = text.split('\n');
  const out: string[] = [];
  let prose: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    if (prose.length === 0) return;
    out.push(outsideInlineCode(prose.join('\n'), (segment) => escapeLooseDollars(convertBrackets(segment))));
    prose = [];
  };
  for (const line of lines) {
    const match = FENCE.exec(line);
    if (fence === null) {
      if (match) {
        flush();
        fence = match[2]!;
        out.push(line);
      } else {
        prose.push(line);
      }
    } else {
      out.push(line);
      if (match && match[2]![0] === fence[0] && match[2]!.length >= fence.length && line.trim() === match[2]) fence = null;
    }
  }
  flush();
  return out.join('\n');
}
