// What kind of request is this? The desktop's classifier (crates/core/src/route/classify.rs),
// ported so that the phone chooses a strategy the way the desktop does: a calculation gets the
// exact calculator, a puzzle gets time to think, a chat gets a quick answer. It reads only the
// text; it is rules, not a model, and costs nothing to run.
//
// Left out, because the web app has no use for them: the programming language of a code request,
// and whether a code request states tests (the web app cannot run code).

export type TaskKind = 'chat' | 'reason' | 'math' | 'code' | 'debug' | 'instruct' | 'extract' | 'grounded' | 'summarize' | 'create' | 'factual' | 'tools';
export type Difficulty = 'low' | 'medium' | 'high';

export const KIND_LABEL: Record<TaskKind, string> = {
  chat: 'conversation',
  reason: 'reasoning',
  math: 'calculation',
  code: 'writing code',
  debug: 'fixing code',
  instruct: 'strict formatting',
  extract: 'structured extraction',
  grounded: 'question about your documents',
  summarize: 'summary',
  create: 'creative writing',
  factual: 'factual recall',
  tools: 'tool use',
};

const KINDS = new Set<string>(Object.keys(KIND_LABEL));

export function parseKind(value: string | null | undefined): TaskKind | null {
  return value && KINDS.has(value) ? (value as TaskKind) : null;
}

export interface Classification {
  kind: TaskKind;
  difficulty: Difficulty;
  /** Human-readable reasons, in the order they were noticed. */
  signals: string[];
  /** The request asks for JSON output. */
  wantsJson: boolean;
  /** The reply should be nothing but the JSON. */
  onlyJson: boolean;
}

export interface ClassifyInput {
  /** The latest user message. */
  text: string;
  /** chat, code, research or create. */
  studio: string;
  /** Documents are attached or in scope for retrieval. */
  hasDocuments?: boolean;
  /** Kind of the previous turn, for short follow-ups ("and in Rust?"). */
  previous?: TaskKind | null;
  /** Earlier user messages of the conversation (see earlierUserText): a short question can rest on facts stated in them. */
  earlier?: string;
}

/** The earlier user messages worth reading for classification: the last three, at most 3,000 characters, oldest first. */
export function earlierUserText(messages: string[]): string {
  const picked: string[] = [];
  let size = 0;
  for (const m of messages.slice(-3).reverse()) {
    if (size + m.length > 3000) break;
    size += m.length;
    picked.push(m);
  }
  return picked.reverse().join('\n');
}

// The desktop's patterns, unchanged but for JavaScript's syntax.
const CODE_LINE = /^\s*(def \w+\(|class \w+|import \w+|from [\w.]+ import|function \w*\(|const \w+ =|let \w+ =|var \w+ =|#include|public |private |fn \w+\(|func \w+\(|if \(|for \(|while \(|return\b|print\(|console\.log|println!|System\.out|SELECT .+ FROM|\}\s*$|\w+\(.*\);\s*$)/m;
const WRITE_CODE =
  /\b(write|implement|create|build|make|code|generate|complete|finish|give me|provide|add|design)\b[^.?!\n]{0,80}\b(functions?|programs?|scripts?|class(?:es)?|methods?|modules?|endpoints?|components?|quer(?:y|ies)|regex(?:es)?|regular expressions?|algorithms?|unit tests?|tests?|parsers?|cli|decorators?|generators?|iterators?|structs?|macros?|snippets?|implementations?)\b/;
const LANGUAGE_NAMED = /\b(?:in|using|with) (python|javascript|typescript|rust|java|kotlin|swift|c\+\+|c#|go|golang|ruby|php|sql|bash|shell|html|css|react|flutter|dart|lua)\b/;
const ERROR_WORDS =
  /\b(traceback|exception|stack trace|segfault|panicked|typeerror|valueerror|keyerror|indexerror|nameerror|attributeerror|syntaxerror|nullpointer|undefined is not|is not defined|off-by-one|infinite loop|wrong (output|result|answer)|incorrect (output|result)|returns? the wrong|doesn't work|does not work|not working|isn't working|fails?|failing|failed|bug|buggy|crash(es|ed|ing)?|broken)\b/;
const FIX_WORDS = /\b(fix|debug|repair|correct|patch|find the (bug|error|mistake|problem)|what('s| is) wrong|why (does|is|do|doesn't|isn't)|spot the)\b/;
const JSON_WORDS = /\b(json|yaml)\b/;
const ONLY_JSON = /\b(only|just|nothing but|no other text|no explanation|no prose|and nothing else|valid json)\b/;
const EXTRACT_WORDS = /\b(extract|parse|pull out|structured|fields?|keys?|schema|object with)\b/;
const SUMMARY_WORDS = /\b(summari[sz]e|summary|tl;?dr|key points|main points|condense|recap|shorten|brief overview|gist)\b/;
const MATH_EXPR =
  /\d\s*[+*×÷^]\s*\(?\d|\d\s+[-/]\s+\(?\d|\d\s*%|\d\s*(percent|per cent)\b|\b[a-z]\(\s*[a-z0-9]{1,3}\s*\)\s*=|\b\d*[a-z]\s*[-+*/^]\s*\d+\s*=\s*-?\d|\b\d+(?:st|nd|rd|th) (?:term|prime|fibonacci|triangular|square|cube|digit|power)/;
const MATH_WORDS =
  /\b(calculate|compute|evaluate|how much|how many|how long|how far|how fast|percentage|average|mean|median|sum|total|product|difference|interest|probability|ratio|proportion|square root|cube|squared|solve|equation|derivative|integral|remainder|divisible|prime|factorial|area|volume|perimeter|speed|per hour|km\/h|mph|discount|profit|cost|price|costs?|convert|digits?|multiply|divide|plus|minus|times|gcd|lcm|greatest common|least common|divisors?|prime factors?|factori[sz]\w*|multiples? of|fibonacci|sequence|arithmetic|geometric|modulo|logarithm|sqrt|triangle|angle|radius|diameter|circumference|hypotenuse|number of ways|permutations?|combinations?|binomial|day of the week|weekday|leap year)\b/;
const NUMBER = /\d[\d,]*(?:\.\d+)?/;
const REASON_WORDS =
  /\b(therefore|deduce|deduction|logic|logical|puzzle|riddle|must be|cannot be|can't be|exactly one|at least|at most|neither|either|taller|shorter|older|younger|heavier|lighter|faster|slower|left of|right of|next to|between|before|after|first|last|truth|lies?|liar|always|never|if and only if|implies|assume|contradiction|which of|who is|who was|who owns|whose|in what order|arrange|schedule|seating|sits|ranking|step by step|explain why|prove|conclude|valid|invalid|syllogism|necessarily|possible|impossible)\b/;
const INSTRUCT_WORDS =
  /\b(exactly \w+ (words?|lines?|sentences?|bullets?|bullet points?|items?|paragraphs?|characters?|letters?)|(no|not) more than \w+ (words?|lines?|sentences?)|at most \w+ (words?|lines?|sentences?)|in \w+ (words?|sentences?) or (less|fewer)|do not use|don't use|without using|avoid the (word|letter)|each line|every line|one per line|per line|must (start|begin|end)|(start|begin|end)s? with|in (uppercase|lowercase|all caps|capital letters)|as a (markdown )?table|markdown table|numbered list|bulleted list|nothing else|one word|single word|alphabetical(ly)? order|alphabetically|reverse order|separated by|comma-separated|no punctuation|respond with only|reply with only|answer with only|output only)\b/;
const CREATE_WORDS =
  /\b(story|stories|poem|haiku|limerick|sonnet|lyrics|essay|blog post|brainstorm|ideas?|slogan|tagline|names? for|pitch|outline|speech|toast|email|letter|tweet|caption|dialogue|scene|character|plot|metaphor|joke|pun|rewrite|rephrase|paraphrase|draft|compose|product description|cover letter|press release)\b/;
const FACTUAL_LEAD = /^(who|what|when|where|which|whose|why (did|does|do|is|was|were|are|has|have)|how (old|tall|big|many people|long ago|did|does|do)|in (what|which) year|name the|is it true|did|does|was|were|is|are)\b/;
const PERSONAL = /\b(my|our|me|mine|i|i'm|i've|we|we're|us|ours)\b/;
const PASSAGE_REF =
  /\b(?:(?:using|based|relying)(?: only)? (?:on )?|only (?:using|from) |according to |from |in )(?:this|the|that) (?:passage|text|article|report|document|excerpt|paragraph|notes|memo|email|story|table|transcript)\b|\b(?:passage|text|article|excerpt|paragraph|table) (?:above|below)\b/;
const PROPER_NOUN = /\b[A-Z][a-z]{2,}(?: [A-Z][a-z]+)*\b/;
const YEAR = /\b(1[5-9]\d{2}|20\d{2})\b/;
const SUMMARY_HEADING = /^[ \t]*(?:#+[ \t]*)?(?:\*\*)?(?:executive |brief |short |one-line )?(?:summary|key points|main points|recap|tl;?dr|overview)(?:\*\*)?[ \t]*:?[ \t]*$/m;
const OPEN_TAG = /<([A-Za-z][\w-]*)(?:\s[^<>]*)?>/;
const DEFINITE_QUESTION =
  /\b(?:(?:on|in|at|by|from|after|until|for) (?:which|what) \w+|which (?:single |one )?(?:day|date|time|hour|minute|week|month|year|number|amount|order|position|place|seat|floor|room|house|box|jar|bag|door|person|one|colou?r|pet|team|player|label|city|car|switch|card|coin|step)s?\b|how (?:many|much|long|far|old|often|fast|tall|heavy|high|deep)|who (?:is|was|sits|lives|owns|has|wins|won|must|could|can|did|will|ends|finishes|comes|gets|lied|lies)|whose|what (?:day|date|time|year|number|age|order|colou?r|position|place|percentage|fraction|share|(?:is|was|are|were) (?:the|my|our|your|their|his|her) (?:total|sum|difference|product|number|probability|chance|minimum|maximum|smallest|largest|least|most|value|remainder|answer|bill|balance|change|cost|price|score|count))|what (?:does|do|did|must|will|should) .{1,60}(?:contain|hold|cost|weigh|be|say|ask|get|earn|pay|own|have)\b|in what order|is it possible|can (?:all|both|every))/;
const RULE_WORDS = /\b(each|every|only|exactly|all|none|no one|nobody|both|neither|either|wrong|wrongly|true|false|truth|lies|lying|always|never|must|cannot|can't|at least|at most|more than|less than|fewer than|twice|half|same|different|directly|immediately|single)\b/;
const MATERIAL_WORDS =
  /\b(according to|based on|using the|from the|in the (?:report|text|passage|document|notes|article|memo|email|letter|transcript|log|table|minutes)|(?:report|text|passage|document|notes|article|memo|transcript) (?:above|below)|list (?:every|all|each)|identify|which of the)\b/;
const NUMBER_WORD = /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|hundred|thousand|dozen|half|twice|double|triple|quarter)\b/;
const RATE_WORDS = /\b(each|every|per|a|an) (day|night|hour|minute|second|week|month|year|turn|round|step|lap|page|mile|km|kilometre|kilometer|metre|meter)s?\b/;

const globals = new Map<RegExp, RegExp>();
function all(re: RegExp): RegExp {
  let g = globals.get(re);
  if (!g) {
    g = new RegExp(re.source, `${re.flags}g`);
    globals.set(re, g);
  }
  return g;
}

function count(re: RegExp, text: string): number {
  return text.match(all(re))?.length ?? 0;
}

const isAlphanumeric = (s: string): boolean => /[\p{L}\p{N}]/u.test(s);

/**
 * The part of a request that is the asker's own instruction, without the material it supplies:
 * tagged blocks (`<report>…</report>`), fenced blocks and, for a long text, everything between
 * its opening and closing stretch. A "Summary" heading inside a pasted report is part of the
 * report, not a request for one.
 */
function instructionPart(text: string): string {
  let out = '';
  let rest = text;
  for (;;) {
    const fenceStart = rest.indexOf('```');
    let fence: [number, number] | null = null;
    if (fenceStart !== -1) {
      const len = rest.indexOf('```', fenceStart + 3);
      if (len !== -1) fence = [fenceStart, len + 3];
    }
    let tag: [number, number] | null = null;
    const open = OPEN_TAG.exec(rest);
    if (open) {
      const close = `</${open[1]}>`;
      const after = open.index + open[0].length;
      const at = rest.indexOf(close, after);
      // Only blocks of real material are cut: a stray <b>word</b> is part of the sentence.
      if (at !== -1 && at + close.length - open.index > 200) tag = [open.index, at + close.length];
    }
    const next = fence && tag ? (fence[0] <= tag[0] ? fence : tag) : (fence ?? tag);
    if (!next) {
      out += rest;
      break;
    }
    out += `${rest.slice(0, next[0])}\n`;
    rest = rest.slice(next[1]);
  }
  const chars = Array.from(out);
  if (chars.length > 1500) return `${chars.slice(0, 500).join('')}\n${chars.slice(-700).join('')}`;
  return out;
}

/** Whether the instruction asks for a summary, as opposed to a document that has a summary in it. */
function asksForSummary(instructionLow: string): boolean {
  return SUMMARY_WORDS.test(instructionLow.replace(all(SUMMARY_HEADING), ''));
}

/** Sentences, split at `.`, `!` or `?` followed by a space or the end, and at line breaks; a decimal point is not a boundary. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  const chars = Array.from(text);
  let piece = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    piece += c;
    const next = chars[i + 1];
    if (c === '\n' || ((c === '.' || c === '!' || c === '?') && (next === undefined || /\s/u.test(next)))) {
      const trimmed = piece.trim();
      if (isAlphanumeric(trimmed)) out.push(trimmed);
      piece = '';
    }
  }
  const trimmed = piece.trim();
  if (isAlphanumeric(trimmed)) out.push(trimmed);
  return out;
}

/** Capitalised words that are not the first word of a sentence: names, places, days. */
export function namesInside(sentence: string): number {
  let n = 0;
  for (const m of sentence.matchAll(all(PROPER_NOUN))) {
    if (m.index! > 0 && !/[`"'(:]$/.test(sentence.slice(0, m.index).trimEnd())) n++;
  }
  return n;
}

const STARTERS = new Set(
  'The This That These Those There Then Thanks Thank What Which Who Whom Whose When Where Why How If In On At For From After Before Each Every All Both One Two Three Four Five Six Can Could Should Would Will Does Did Are Was Were Has Have You Your Our They She His Her Its And But Any Some Please Also Only Now Today Yes Not With Without Starting Assume Suppose Given Let Find Answer Question Note Use'.split(' '),
);

/** Distinct names in a text: capitalised words, wherever they stand, other than the words that start sentences in ordinary English. */
export function distinctNames(text: string): number {
  const seen = new Set<string>();
  for (const m of text.matchAll(all(PROPER_NOUN))) {
    const word = m[0].split(' ')[0]!;
    if (!STARTERS.has(word)) seen.add(word);
  }
  return seen.size;
}

/**
 * A stated problem: facts set out in sentences of their own, then a question that asks for one
 * definite answer (a day, a number, a person, an order). Puzzles and word problems are written like
 * this and conversation seldom is. Returns whether the problem is quantitative, or null when the
 * text is not a stated problem.
 */
function statedProblem(text: string): boolean | null {
  const parts = sentences(text);
  let q = -1;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i]!.endsWith('?')) {
      q = i;
      break;
    }
  }
  if (q === -1) return null;
  const question = parts[q]!.toLowerCase();
  if (!DEFINITE_QUESTION.test(question)) return null;
  const setup = parts.slice(0, q).filter((s) => s.split(/\s+/).filter(Boolean).length >= 3);
  if (setup.length === 0) return null;
  const joined = setup.join(' ');
  const setupLow = joined.toLowerCase();
  const digits = count(NUMBER, joined) + count(NUMBER, question);
  // "Delayed by one day" and "twice as many" state quantities too.
  const numbers = digits + count(NUMBER_WORD, setupLow);
  const rules = count(RULE_WORDS, setupLow);
  const rates = RATE_WORDS.test(setupLow) || RATE_WORDS.test(question);
  const names = Math.max(
    setup.reduce((sum, s) => sum + namesInside(s), 0),
    distinctNames(joined),
  );
  const evidence = Number(setup.length >= 2) + Number(numbers >= 2) + Number(rules >= 2) + Number(names >= 3) + Number(rates);
  return evidence >= 2 ? digits >= 2 : null;
}

/** Classify one request. */
export function classify(input: ClassifyInput): Classification {
  const text = input.text;
  const low = text.toLowerCase();
  const chars = Array.from(text).length;
  const hasDocuments = input.hasDocuments ?? false;
  const earlier = input.earlier ?? '';
  const signals: string[] = [];
  const note = (s: string): void => {
    signals.push(s);
  };

  // A fenced block needs an opening and a closing fence; "reply in a ```python block" is not code.
  const fenced = text.split('```').length - 1 >= 2;
  const codeLines = count(CODE_LINE, text);
  const hasCode = fenced || codeLines >= 2;
  const asksCode = WRITE_CODE.test(low) || (LANGUAGE_NAMED.test(low) && !hasCode && chars < 600);
  const errors = ERROR_WORDS.test(low);
  const fixes = FIX_WORDS.test(low);
  const json = JSON_WORDS.test(low);
  const numbers = count(NUMBER, text);
  const mathScore = Number(numbers >= 2) + Math.min(3, count(MATH_WORDS, low)) + (MATH_EXPR.test(low) ? 2 : 0);
  const reasonScore = count(REASON_WORDS, low);
  const instructScore = count(INSTRUCT_WORDS, low);
  const longText = chars > 1500;
  const question = text.includes('?');
  const instruction = instructionPart(text).toLowerCase();
  const summaryAsked = asksForSummary(instruction);
  let problem: boolean | null = null;
  if (!longText && !hasDocuments) {
    // A short question can rest on facts the asker gave in earlier messages.
    problem = statedProblem(text);
    if (problem === null && chars < 400 && earlier.trim() !== '') problem = statedProblem(`${earlier}\n${text}`);
  }
  // A question about supplied text; "rewrite the text below" is an instruction, not a question.
  const aboutAPassage = chars > 120 && instruction.includes('?') && PASSAGE_REF.test(instruction);
  const wantsJson = json;
  const onlyJson = json && ONLY_JSON.test(low);
  const previous = input.previous ?? null;
  const properNouns = count(PROPER_NOUN, text);

  let kind: TaskKind;
  if (hasCode && (errors || fixes)) {
    note('contains code');
    note(errors ? 'mentions an error' : 'asks for a fix');
    kind = 'debug';
  } else if (asksCode || (hasCode && !json) || (input.studio === 'code' && chars > 24 && !question)) {
    note(hasCode ? 'contains code' : 'asks for code');
    kind = 'code';
  } else if (json && (EXTRACT_WORDS.test(low) || onlyJson || chars > 200)) {
    note('asks for JSON');
    kind = 'extract';
  } else if (summaryAsked && (longText || hasDocuments)) {
    note('asks for a summary of supplied text');
    kind = 'summarize';
  } else if (hasDocuments) {
    note('documents are in scope');
    kind = 'grounded';
  } else if (longText && (question || MATERIAL_WORDS.test(instruction))) {
    note('long passage with a question');
    kind = 'grounded';
  } else if (aboutAPassage && !summaryAsked) {
    note('a question about the passage supplied');
    kind = 'grounded';
  } else if ((instructScore >= 1 && mathScore < 3) || instructScore >= 2) {
    note('strict formatting rules');
    kind = 'instruct';
  } else if (mathScore >= 3 || (mathScore >= 2 && numbers >= 2)) {
    note('numbers to work out');
    kind = 'math';
  } else if (reasonScore >= 3 || (reasonScore >= 2 && chars > 160)) {
    note('multi-step reasoning');
    kind = 'reason';
  } else if (problem !== null) {
    note('a stated problem with one definite answer');
    kind = problem ? 'math' : 'reason';
  } else if (summaryAsked) {
    note('asks for a summary');
    kind = 'summarize';
  } else if (CREATE_WORDS.test(low)) {
    note('open-ended writing');
    kind = 'create';
  } else if (chars < 220 && question && !PERSONAL.test(low) && FACTUAL_LEAD.test(low.trimStart()) && (properNouns >= 2 || YEAR.test(text))) {
    note('a factual question with nothing to check against');
    kind = 'factual';
  } else if (chars < 60 && previous !== null && ['code', 'debug', 'math', 'reason', 'grounded'].includes(previous)) {
    note('short follow-up to the previous task');
    kind = previous;
  } else if (mathScore >= 2) {
    note('numbers to work out');
    kind = 'math';
  } else if (reasonScore >= 2) {
    note('multi-step reasoning');
    kind = 'reason';
  } else {
    note('everyday conversation');
    kind = 'chat';
  }

  const hardWords = ['optimi', 'efficient', 'prove', 'thread-safe', 'concurren', 'edge case', 'complex', 'rigorous', 'formal', 'time complexity', 'o(n', 'refactor', 'architecture', 'trade-off', 'tradeoff'];
  const hardHits = hardWords.filter((w) => low.includes(w)).length;
  let difficulty: Difficulty;
  if (chars > 2400 || hardHits >= 2 || codeLines > 40) difficulty = 'high';
  else if (chars < 140 && hardHits === 0 && !hasCode && ['chat', 'factual', 'instruct', 'create'].includes(kind)) difficulty = 'low';
  else difficulty = 'medium';

  return { kind, difficulty, signals, wantsJson, onlyJson };
}
