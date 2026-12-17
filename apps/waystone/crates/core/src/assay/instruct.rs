//! Verifiable formatting instructions: does the answer do what the request literally asked?
//!
//! Requests often carry instructions that can be measured without judging content, in the
//! spirit of IFEval's verifiable instructions: "in at most 50 words", "exactly three bullet
//! points", "do not use the word 'very'", "end your answer with 'Any questions?'". This module
//! reads such instructions from a request ([`constraints`]), measures an answer against them
//! ([`check`]) and turns what it finds into a repair request ([`feedback`]).
//!
//! A clean check proves that the answer meets every instruction that was recognised, measured
//! by the counting rules below. It does not prove that the answer is right, that it meets
//! instructions worded in ways not recognised here, or that a person would count an unusual
//! answer (a heading, a nested list, a code block) the same way.
//!
//! # Precision over recall
//!
//! A constraint the user did not state makes a correct answer look wrong and triggers a
//! needless repair, so a phrase becomes a constraint only when its wording is unambiguous:
//!
//! - Text inside quotes, backticks and code fences is material, never an instruction. Quotes
//!   only supply values, as in "do not use the word 'very'".
//! - The phrase must sit in an instruction: a clause that starts with an imperative ("Answer",
//!   "Keep it", "Do not"), a polite request ("Can you ..."), names the answer as its subject
//!   ("Your response should ...", or "It should ..." right after "Write me a bio."), or
//!   consists of the phrase itself ("No commas."). Questions ("How do I write it in lowercase
//!   letters?"), statements ("My essay is at least 500 words long") and conditions ("If it has
//!   more than 3 paragraphs, ...") are skipped, and so are counts and formats in requests for
//!   code, which describe the program. A question after a colon keeps the instruction before
//!   it ("Answer in one word: is Paris in France?"), and after a verb that works on material
//!   and a colon the rest is material ("Explain the rule: never use the word 'ain't'").
//! - A verb must open its instruction: "write 3 paragraphs", "... and end it with 'lol'", not
//!   "explain how to write 3 paragraphs". Phrases inside an embedded question ("explain why
//!   some people type in all caps") are skipped.
//! - A count needs its unit and an attachment to the answer: "in 3 sentences", "at most 50
//!   words", "write 3 paragraphs", "reply with a one-word answer". "List the 3 largest cities"
//!   asks for three items, not for a format; "summarise the 3 paragraphs below" counts the
//!   input, "a story with a two-word title" a part, "an article which has 900 words" the input.
//! - Counts that apply to parts ("describe each planet in one sentence", "two sentences per
//!   item") and approximate ones ("about 100 words") are skipped.
//! - A word count without a qualifier is read only up to ten ("in three words"): "in 100 words"
//!   and "a 500-word essay" are rough lengths, not exact ones.
//! - Case rules must describe the answer, not words in it: "find a word with no capital
//!   letters" and "highlight all lowercase words" are content.
//! - Values for words and phrases come from quotes, or from single words after "the word" or
//!   "the keyword". Start and end phrases need quotes or a marker ("the word", "the exact
//!   phrase"). Alternatives ("begin with 'Yes' or 'No'", "include 'cat' or 'dog'") and limits
//!   ("don't use 'like' too much") are not read as requirements or bans.
//! - Numbers are digits or words up to twenty ("three", "a single").
//!
//! # Counting rules
//!
//! - Words: whitespace-separated tokens that contain at least one letter or digit, so markdown
//!   markers on their own (`-`, `*`, `#`, `>`) are not words. Code inside fences counts; the
//!   lines that open and close a fence do not.
//! - Sentences: text is split after `.`, `!` or `?` (and any closing quotes, brackets or
//!   emphasis) followed by whitespace or the end. A dot inside a number never splits (3.5),
//!   nor one that ends an abbreviation: Mr., Mrs., Ms., Dr., Prof., vs., cf., approx., dotted
//!   initialisms (e.g., i.e., U.S., a.m., Ph.D.) and single capital initials (J. K. Rowling).
//!   List markers and heading marks at line starts are removed first, code fences are skipped,
//!   and a piece with no letter or digit is not a sentence.
//! - Paragraphs: blocks separated by blank lines and horizontal rules or, when the request
//!   names a separator, only by lines that hold it (spaces ignored, so `* * *` matches `***`).
//!   A block of headings alone (`#` lines, `<<title>>` lines, bold lines without a final stop)
//!   is not a paragraph, and blank lines inside a code fence do not split.
//! - Bullets: lines that start with `- `, `* ` or `• ` after any indentation. `**bold**` and
//!   horizontal rules such as `* * *` are not bullets. Lines inside code fences are ignored.
//!   With nested bullets, lower bounds use the total count, upper bounds the top-level count,
//!   and an exact count is met by either.
//! - Numbered items: lines that start with a number of up to three digits followed by `.` or
//!   `)` and a space (`1.`, `2)`, also `**1.**`), counted like bullets.
//! - Words and phrases (forbidden, required, start, end) match case-insensitively on word
//!   boundaries, with curly quotes read as straight ones and the markdown emphasis markers
//!   `*` and `_` ignored. Start and end are compared after trimming whitespace and quotes (and
//!   a leading `#` or `>` mark); a trailing period in the answer is ignored only when the
//!   required phrase has none. A forbidden letter matches in either case.
//! - Case: "lowercase" means no capital letter anywhere, "capital letters" no lowercase letter;
//!   digits and punctuation are free.
//! - Highlights: `*text*` or `**text**` outside code fences, after list markers. Placeholders:
//!   `[text]` not followed by `(`, so markdown links do not count. Title: `<<text>>` anywhere.
//!   Postscript: a line outside code fences that starts with the marker, compared letter by
//!   letter ("P.S.", "PS" and "P. S." are the same marker; "Postscript" also counts as P.S.).
//! - Quotes: the trimmed answer starts and ends with a double quotation mark, straight or curly.
//! - JSON: the trimmed answer, or the inside of one code fence around all of it, parses as JSON.

use regex::Regex;
use serde::Serialize;
use std::sync::OnceLock;

/// How many of something the request allows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Bound {
    Exactly(usize),
    AtMost(usize),
    /// "fewer than", "under".
    LessThan(usize),
    AtLeast(usize),
    MoreThan(usize),
    /// Inclusive at both ends.
    Between(usize, usize),
}

impl Bound {
    /// Does a count of `n` meet the bound?
    pub fn admits(self, n: usize) -> bool {
        match self {
            Bound::Exactly(k) => n == k,
            Bound::AtMost(k) => n <= k,
            Bound::LessThan(k) => n < k,
            Bound::AtLeast(k) => n >= k,
            Bound::MoreThan(k) => n > k,
            Bound::Between(lo, hi) => lo <= n && n <= hi,
        }
    }

    /// "at most 50", "between 2 and 3".
    pub fn phrase(self) -> String {
        match self {
            Bound::Exactly(k) => format!("exactly {k}"),
            Bound::AtMost(k) => format!("at most {k}"),
            Bound::LessThan(k) => format!("fewer than {k}"),
            Bound::AtLeast(k) => format!("at least {k}"),
            Bound::MoreThan(k) => format!("more than {k}"),
            Bound::Between(lo, hi) => format!("between {lo} and {hi}"),
        }
    }

    /// The bound with its unit: "at most 50 words", "exactly 1 sentence".
    fn with_unit(self, unit: &str) -> String {
        let one = matches!(self, Bound::Exactly(1) | Bound::AtMost(1) | Bound::AtLeast(1));
        format!("{} {}", self.phrase(), noun(unit, if one { 1 } else { 2 }))
    }

    /// "at least 3 times", "exactly once", "at least twice".
    fn times(self) -> String {
        match self {
            Bound::Exactly(k) => format!("exactly {}", times(k)),
            Bound::AtMost(k) => format!("at most {}", times(k)),
            Bound::LessThan(k) => format!("fewer than {}", times(k)),
            Bound::AtLeast(k) => format!("at least {}", times(k)),
            Bound::MoreThan(k) => format!("more than {}", times(k)),
            Bound::Between(lo, hi) => format!("between {lo} and {hi} times"),
        }
    }
}

/// What kind of instruction a constraint is, with its parameters.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ConstraintKind {
    /// Length in words.
    Words(Bound),
    /// Length in sentences.
    Sentences(Bound),
    /// Paragraphs, separated by blank lines or by the separator the request named.
    Paragraphs { bound: Bound, separator: Option<String> },
    Bullets(Bound),
    NumberedItems(Bound),
    /// No capital letters anywhere.
    Lowercase,
    /// No lowercase letters anywhere.
    Uppercase,
    /// A word or phrase that must not appear.
    ForbiddenWord(String),
    /// A letter that must not appear, in either case.
    ForbiddenLetter(char),
    NoCommas,
    /// A word or phrase that must appear; "include the word X" is `AtLeast(1)`.
    Keyword { word: String, bound: Bound },
    StartsWith(String),
    EndsWith(String),
    /// The whole answer inside double quotation marks.
    Quoted,
    /// A title in double angular brackets, `<<title>>`.
    Title,
    /// A line that starts with the marker: "P.S." unless the request named another.
    Postscript(String),
    /// Sections highlighted with markdown emphasis, `*like this*` or `**this**`.
    Highlights(Bound),
    /// Placeholders in square brackets, `[address]`.
    Placeholders(Bound),
    /// The whole answer is valid JSON; one surrounding code fence is allowed.
    JsonOnly,
}

/// One instruction found in the request that can be checked mechanically.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Constraint {
    pub kind: ConstraintKind,
    /// What the request asked for, in plain English: "at most 50 words".
    pub text: String,
}

impl Constraint {
    pub fn new(kind: ConstraintKind) -> Self {
        let text = describe(&kind);
        Constraint { kind, text }
    }
}

/// A constraint the answer breaks.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Violation {
    /// The broken constraint's description, as in [`Constraint::text`].
    pub constraint: String,
    /// One sentence a person can read: "the answer has 62 words; the request asked for at most 50".
    pub detail: String,
}

fn noun(word: &str, n: usize) -> String {
    if n == 1 { word.to_string() } else { format!("{word}s") }
}

fn describe(kind: &ConstraintKind) -> String {
    use ConstraintKind as K;
    match kind {
        K::Words(b) => b.with_unit("word"),
        K::Sentences(b) => b.with_unit("sentence"),
        K::Paragraphs { bound, separator: None } => bound.with_unit("paragraph"),
        K::Paragraphs { bound, separator: Some(s) } => format!("{} separated by {s}", bound.with_unit("paragraph")),
        K::Bullets(b) => b.with_unit("bullet point"),
        K::NumberedItems(b) => b.with_unit("numbered item"),
        K::Lowercase => "only lowercase letters".into(),
        K::Uppercase => "only capital letters".into(),
        K::ForbiddenWord(w) => format!("without the word \"{w}\""),
        K::ForbiddenLetter(c) => format!("without the letter {c}"),
        K::NoCommas => "no commas".into(),
        K::Keyword { word, bound: Bound::AtLeast(1) } => format!("includes \"{word}\""),
        K::Keyword { word, bound } => format!("uses \"{word}\" {}", bound.times()),
        K::StartsWith(s) => format!("starts with \"{s}\""),
        K::EndsWith(s) => format!("ends with \"{s}\""),
        K::Quoted => "wrapped in double quotation marks".into(),
        K::Title => "a title in double angular brackets, like <<title>>".into(),
        K::Postscript(m) => format!("a postscript starting with {m}"),
        K::Highlights(b) => format!("{} highlighted with markdown, like *this*", b.with_unit("section")),
        K::Placeholders(b) => format!("{} in square brackets, like [address]", b.with_unit("placeholder")),
        K::JsonOnly => "only valid JSON".into(),
    }
}

// ---------------------------------------------------------------- patterns

/// A count: digits, or a number word up to twenty. Longer words come first so that
/// "seventeen" is not read as "seven".
const NUM: &str = r"(?:\d{1,3}(?:,\d{3})+|\d{1,6}|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|zero|one|two|three|four|five|six|seven|eight|nine|ten|a\s+single|single)";

/// Words that bound a count, before it.
const QUAL: &str = r"(?:exactly|precisely|only|just|at\s+most|at\s+the\s+most|no\s+more\s+than|not\s+more\s+than|no\s+longer\s+than|not\s+longer\s+than|a\s+maximum\s+of|maximum\s+of|maximum|max\.?|up\s+to|not\s+exceeding|not\s+to\s+exceed|within|fewer\s+than|less\s+than|under|below|at\s+least|no\s+fewer\s+than|no\s+less\s+than|not\s+fewer\s+than|not\s+less\s+than|a\s+minimum\s+of|minimum\s+of|minimum|min\.?|at\s+minimum|more\s+than|between|from)";

/// The units a length or list count can be in.
const UNIT: &str = r"(?P<unit>words?|sentences?|paragraphs?|bullet(?:ed)?[\s-]+points?|bullet(?:ed)?\s+(?:list\s+)?items?|bullets?|numbered\s+(?:list\s+)?(?:items?|steps?|points?|entries|lines?))";

/// Words that bound a count, after its unit.
const POST: &str = r"(?:or\s+(?:less|fewer|under|shorter|more|longer|so)|max(?:imum)?\b|at\s+(?:the\s+)?(?:most|least)|minimum|tops|each|apiece|per\b|a\s+piece|at\s+a\s+time)";

/// "at least 3 times", "twice".
const TIMES: &str = r"(?:(?P<tq>at\s+least|at\s+most|exactly|no\s+more\s+than|not\s+more\s+than|no\s+less\s+than|no\s+fewer\s+than|fewer\s+than|less\s+than|more\s+than|a\s+minimum\s+of|a\s+maximum\s+of|up\s+to)\s+)?(?:(?P<tn>{NUM})\s+(?:separate\s+|different\s+)?times\b|(?P<tw>once|twice|thrice)\b)";

/// A response the request names as the thing being written.
const RESPONSE: &str = r"(?:answer|response|reply|output|message|essay|story|poem|letter|email|text|summary|paragraph|post|note|speech|review|description|explanation)";

fn expand(pattern: &str) -> String {
    pattern.replace("{TIMES}", TIMES).replace("{NUM}", NUM).replace("{QUAL}", QUAL).replace("{UNIT}", UNIT).replace("{POST}", POST).replace("{RESPONSE}", RESPONSE)
}

macro_rules! pattern {
    ($name:ident, $pattern:expr) => {
        fn $name() -> &'static Regex {
            static CELL: OnceLock<Regex> = OnceLock::new();
            CELL.get_or_init(|| Regex::new(&expand($pattern)).expect("instruction pattern"))
        }
    };
}

const NUMBER_WORDS: [&str; 21] = [
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen",
    "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty",
];

/// A count written as digits, as a word up to twenty, or as "once", "twice", "thrice".
fn parse_count(s: &str) -> Option<usize> {
    let w = squash(s);
    match w.as_str() {
        "a single" | "single" | "once" => return Some(1),
        "twice" => return Some(2),
        "thrice" => return Some(3),
        _ => {}
    }
    if let Ok(n) = w.replace(',', "").parse::<usize>() {
        return Some(n);
    }
    NUMBER_WORDS.iter().position(|x| *x == w)
}

/// Collapse whitespace and lower-case: "at  Most" -> "at most".
fn squash(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ").to_ascii_lowercase()
}

// ---------------------------------------------------------------- reading the request

/// Quoted material: the whole span with its marks, and the text inside.
#[derive(Debug, Clone, Copy)]
struct Quote {
    start: usize,
    end: usize,
    inner: (usize, usize),
}

/// Quoted spans, inline code and code fences, in order. A straight single quote opens a span
/// only after a space or a bracket, and a single closing mark followed by a letter is an
/// apostrophe ("don't"), so contractions neither open nor close one. A span stops at a blank
/// line and after 400 bytes.
fn find_quotes(text: &str) -> Vec<Quote> {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let (pos, c) = chars[i];
        if c == '`' && text[pos..].starts_with("```") {
            let close = text[pos + 3..].find("```").map_or(text.len(), |k| pos + 3 + k + 3);
            out.push(Quote { start: pos, end: close, inner: (pos, close) });
            while i < chars.len() && chars[i].0 < close {
                i += 1;
            }
            continue;
        }
        let prev = i.checked_sub(1).map(|k| chars[k].1);
        let next = chars.get(i + 1).map(|x| x.1);
        let closers: &[char] = match c {
            '"' => &['"', '”'],
            '“' => &['”', '"'],
            '‘' => &['’'],
            '«' => &['»'],
            '`' => &['`'],
            '\'' if prev.is_none_or(|p| p.is_whitespace() || "([{:/—–-".contains(p)) && next.is_some_and(|n| !n.is_whitespace()) => &['\''],
            _ => {
                i += 1;
                continue;
            }
        };
        let mut found = None;
        for (j, &(p, d)) in chars.iter().enumerate().skip(i + 1) {
            if p - pos > 400 || (d == '\n' && text[p + 1..].trim_start_matches([' ', '\t']).starts_with('\n')) {
                break;
            }
            let apostrophe = matches!(d, '\'' | '’') && chars.get(j + 1).is_some_and(|x| x.1.is_alphanumeric());
            if closers.contains(&d) && !apostrophe {
                found = Some(j);
                break;
            }
        }
        match found {
            Some(j) => {
                let (p, d) = chars[j];
                out.push(Quote { start: pos, end: p + d.len_utf8(), inner: (pos + c.len_utf8(), p) });
                i = j + 1;
            }
            None => i += 1,
        }
    }
    out
}

/// The request with quoted text and code blanked out byte for byte, so that offsets still
/// match the original and nothing inside reads as an instruction.
fn mask(text: &str, quotes: &[Quote]) -> String {
    let mut bytes = text.as_bytes().to_vec();
    for q in quotes {
        bytes[q.inner.0..q.inner.1].fill(0x01);
    }
    String::from_utf8(bytes).expect("masking whole characters keeps the text valid")
}

/// The token without whitespace that ends at byte `end`.
fn token_before(s: &str, end: usize) -> &str {
    let start = s[..end].char_indices().rev().find(|(_, c)| c.is_whitespace()).map_or(0, |(k, c)| k + c.len_utf8());
    &s[start..end]
}

/// A word ending in a dot that ends no sentence: a title, "vs." and similar, a dotted
/// initialism ("e.g.", "U.S.", "Ph.D.") or a single capital initial ("J."). Words that often
/// do end one ("etc.", "No.") are not in the set.
fn is_abbreviation(word: &str) -> bool {
    let w = word.trim_start_matches(|c: char| !c.is_alphanumeric());
    if matches!(w.to_ascii_lowercase().as_str(), "mr." | "mrs." | "ms." | "dr." | "prof." | "vs." | "cf." | "approx." | "viz.") {
        return true;
    }
    let Some(stem) = w.strip_suffix('.') else { return false };
    let parts: Vec<&str> = stem.split('.').collect();
    if parts.len() == 1 {
        let mut cs = stem.chars();
        return matches!((cs.next(), cs.next()), (Some(c), None) if c.is_uppercase());
    }
    parts.iter().all(|p| (1..=2).contains(&p.chars().count()) && p.chars().all(char::is_alphabetic))
}

/// Closing marks that may sit between a sentence's final stop and the space after it.
fn is_closer(c: char) -> bool {
    matches!(c, '"' | '\'' | '”' | '’' | ')' | ']' | '*' | '_' | '»')
}

/// Spans of `s` between sentence ends, line breaks and semicolons, with the last stop each
/// ends with.
fn split_clauses(s: &str) -> Vec<(usize, usize, Option<char>)> {
    let chars: Vec<(usize, char)> = s.char_indices().collect();
    let mut out = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i < chars.len() {
        let (pos, c) = chars[i];
        if c == '\n' || c == ';' {
            if !s[start..pos].trim().is_empty() {
                out.push((start, pos, None));
            }
            start = pos + 1;
            i += 1;
            continue;
        }
        if matches!(c, '.' | '!' | '?') {
            let mut j = i + 1;
            while j < chars.len() && (matches!(chars[j].1, '.' | '!' | '?') || is_closer(chars[j].1)) {
                j += 1;
            }
            let end = chars.get(j).map_or(s.len(), |x| x.0);
            let boundary = j == chars.len() || chars[j].1.is_whitespace();
            let abbreviation = c == '.' && j == i + 1 && is_abbreviation(token_before(s, pos + 1));
            if boundary && !abbreviation {
                if !s[start..end].trim().is_empty() {
                    out.push((start, end, s[pos..end].chars().rev().find(|d| matches!(d, '.' | '!' | '?'))));
                }
                start = end;
            }
            i = j;
            continue;
        }
        i += 1;
    }
    if !s[start..].trim().is_empty() {
        out.push((start, s.len(), None));
    }
    out
}

/// One clause of the request and what its opening words say about it.
#[derive(Debug, Clone, Copy, Default)]
struct Clause {
    start: usize,
    end: usize,
    /// Where the instruction proper begins, after openers such as "please", "also," or "can you".
    body: usize,
    /// Opens with an imperative verb or a negation ("do not", "never").
    imperative: bool,
    /// Where the clause becomes a question, if it ends with a question mark and is not a polite
    /// request: its start, or, after an instruction, the text after a colon or dash ("Answer
    /// in one word: is Paris in France?").
    ask: Option<usize>,
    /// A polite request: "Can you ...?"
    polite: bool,
    /// Opens with "if", "when", "unless" or similar.
    conditional: bool,
    /// Where the answer is first named as a subject: "your response should", "there must be".
    subject: Option<usize>,
    /// Where "each", "every" or "per" first appears.
    per_item: Option<usize>,
    /// Where a code noun appears in a request to write code.
    code: Option<usize>,
}

pattern!(lead_marks_re, r"^(?:[\s\-*•+>#]+|\d{1,2}[.)]\s+|\([a-z0-9]\)\s+)");
pattern!(label_re, r"^[a-z]+(?:[ -][a-z]+){0,2}\s*:\s+");
pattern!(filler_re, r"^(?:please|kindly|and|also|then|now|but|so|plus|just|simply|explicitly|clearly|always|carefully|strictly|finally|lastly|additionally|next|first(?:ly)?|second(?:ly)?|third(?:ly)?|afterwards|after\s+that|in\s+addition|moreover|furthermore|however|importantly|briefly|ok(?:ay)?|oh|hey|hi|hello|thanks|thank\s+you|at\s+the\s+(?:end|start|beginning)\s+of\s+(?:your|the)\s+(?:answer|response|reply|output))\b[\s,:;]*");
pattern!(polite_re, r"^(?:can|could|would|will)\s+you\s+(?:(?:please|kindly|also|just)\s+)*");
pattern!(request_re, r"^(?:remember\s+to|be\s+sure\s+to|make\s+sure(?:\s+to\b|(?:\s+that)?(?:\s+you)?)|ensure(?:\s+that)?(?:\s+you)?|don['’]t\s+forget\s+to|do\s+not\s+forget\s+to|try\s+to|try\s+and|aim\s+to|go\s+ahead\s+and|you\s+(?:must|should|need\s+to|have\s+to|may|can|will|are\s+to|shall)(?:\s+(?:only|also|always))?|(?:i|we)(?:\s+(?:want|need|would\s+like)|['’]d\s+like)(?:\s+you\s+to)?|let['’]s|let\s+us)\b\s*");
pattern!(fine_condition_re, r"^(?:if\s+possible|if\s+you\s+can|where\s+possible|when\s+possible|when\s+(?:you\s+)?(?:answer|respond|reply|writ)(?:e|ing)?(?:\s+(?:this|the\s+question|me))?)\s*[,:]\s*");
pattern!(in_your_re, r"^in\s+(?:your|the)\s+(?:(?:entire|whole|full|final|complete)\s+)?(?:answer|response|reply|output)\s*[,:]?\s*");
pattern!(conditional_re, r"^(?:if|when|whenever|unless|in\s+case|once|while|whereas|although|though|because|since|until|as\s+long\s+as)\b");
pattern!(verb_re, r"^(?:write|rewrite|reword|answer|respond|reply|explain|describe|summari[sz]e|sum|tell|give|provide|list|name|define|discuss|compare|contrast|outline|state|say|express|compose|draft|create|generate|produce|craft|pen|make|put|rephrase|paraphrase|translate|convert|turn|format|present|share|suggest|recommend|offer|propose|brainstorm|introduce|argue|justify|evaluate|analy[sz]e|review|critique|plan|design|teach|show|use|keep|limit|include|mention|add|start|begin|end|finish|conclude|close|wrap|enclose|surround|highlight|return|output|print|imagine|pretend|act|continue|complete|condense|shorten|simplify|expand|elaborate|clarify|illustrate|restate|retell|recount|narrate|report|detail|cover|address|break|organi[sz]e|structure|separate|number|type|edit|revise|correct|improve|polish|proofread|invent|come|think|reflect|predict|choose|pick|select|advise|help|walk|guide|label|title|do|try|aim|stay|stick|be)\b");
pattern!(neg_re, r"^(?:do\s+not|don['’]t|dont|never|not|avoid|refrain|no\s+need)\b");
pattern!(response_subject_re, r"^(?:your|the)\s+(?:(?:entire|whole|full|complete|final)\s+)?{RESPONSE}s?\b");
pattern!(subject_re, r"\b(?:(?:your|the)\s+(?:(?:entire|whole|full|complete|final|overall)\s+)?(?:answer|response|reply|output)s?|(?:your|the)\s+(?:(?:entire|whole|full|complete|final|overall)\s+)?(?:{RESPONSE}|list|bio|tweet|haiku|limerick|song|article|introduction|conclusion|title|caption|headline|slogan|report|proposal|outline|recipe|joke|translation)s?|there)\s+(?:[a-z']+\s+){0,3}?(?:should|must|needs?\s+to|has\s+to|have\s+to|is\s+to|are\s+to|ought\s+to|shall|will|may|can(?:not)?|can't|mustn't|shouldn't|is\s+limited|are\s+limited)\b");
pattern!(it_subject_re, r"^(?:it|this)\s+(?:should|must|needs?\s+to|has\s+to|is\s+to|shall|cannot|can['’]t|mustn['’]t|shouldn['’]t)\b");
pattern!(material_verb_re, r"^(?:explain|describe|discuss|analy[sz]e|summari[sz]e|translate|define|interpret|paraphrase|evaluate|critique|review|proofread|correct|fix|check|rewrite|rephrase|reword|edit|improve|grade|classify|identify|parse|simplify|answer|respond|reply|solve|complete|continue)\b");
pattern!(per_item_re, r"\b(?:each|every|per|apiece)\b");
pattern!(code_verb_re, r"^(?:write|create|implement|build|generate|make|code|develop|design|produce|give|provide|complete|fix|refactor|modify|update|extend|port|program)\b");
pattern!(code_noun_re, r"\b(?:functions?|programs?|scripts?|class(?:es)?|methods?|code|regex(?:es|p)?|regular\s+expressions?|quer(?:y|ies)|algorithms?|snippets?|implementations?|apps?|applications?|bots?|macros?|formulas?|components?|modules?|apis?|endpoints?|parsers?|cli|tools?|librar(?:y|ies)|packages?|unit\s+tests?|sql|html|css|commands?|shell)\b");

/// Read a clause's opening: skip list marks, labels and openers, then note what kind of
/// clause it is.
fn analyse(masked: &str, start: usize, end: usize, term: Option<char>) -> Clause {
    let low = masked[start..end].to_ascii_lowercase();
    let mut c = Clause { start, end, ..Clause::default() };
    let mut at = 0;
    let mut requested = false;
    loop {
        let rest = &low[at..];
        if let Some(m) = lead_marks_re().find(rest) {
            at += m.end();
        } else if let Some(m) = in_your_re().find(rest) {
            c.subject.get_or_insert(start + at);
            at += m.end();
        } else if let Some(m) = fine_condition_re().find(rest) {
            at += m.end();
        } else if let Some(m) = filler_re().find(rest) {
            at += m.end();
        } else if let Some(m) = polite_re().find(rest) {
            c.polite = true;
            at += m.end();
        } else if let Some(m) = request_re().find(rest) {
            requested = true;
            at += m.end();
        } else if let Some(m) = label_re().find(rest)
            && !verb_re().is_match(rest)
        {
            at += m.end();
        } else {
            break;
        }
    }
    let rest = &low[at..];
    c.body = start + at;
    c.conditional = conditional_re().is_match(rest);
    c.imperative = !c.conditional && (verb_re().is_match(rest) || neg_re().is_match(rest));
    if term == Some('?') && !c.polite {
        let after = if c.imperative { [": ", " - ", " – ", " — "].iter().filter_map(|m| low.rfind(m).map(|k| k + m.len())).max() } else { None };
        c.ask = Some(start + after.unwrap_or(0));
    }
    if requested && response_subject_re().is_match(rest) {
        c.subject.get_or_insert(c.body);
    }
    if c.subject.is_none() {
        c.subject = subject_re().find(&low).map(|m| start + m.start());
    }
    c.per_item = per_item_re().find(&low).map(|m| start + m.start());
    if code_verb_re().is_match(rest) {
        c.code = code_noun_re().find(rest).map(|m| c.body + m.start());
    }
    c
}

/// How firmly a phrase must sit in an instruction to count.
#[derive(Debug, Clone, Copy)]
struct Rule {
    /// Not after "each", "every" or "per", where it would apply to parts of the answer.
    whole: bool,
    /// Not after a code noun in a request for code, where it would describe the program.
    prose: bool,
    /// No "why", "how", "what" and the like between the clause opening and the phrase: an
    /// embedded question is about the content ("explain why some people type in all caps").
    plain: bool,
}

const COUNT: Rule = Rule { whole: true, prose: true, plain: false };
const SHAPE: Rule = Rule { whole: true, prose: true, plain: true };
const KEYWORD: Rule = Rule { whole: false, prose: true, plain: true };

const WH: [&str; 11] = ["why", "how", "what", "whether", "when", "where", "who", "whom", "whose", "which", "if"];

/// Does `lead` (a clause up to a verb) end where a new instruction can begin?
fn joined(lead: &str) -> bool {
    let mut words: Vec<&str> = lead.split_whitespace().collect();
    while words.last().is_some_and(|w| matches!(*w, "please" | "also" | "always" | "just" | "simply" | "then" | "kindly" | "now" | "only" | "finally" | "explicitly" | "clearly" | "strictly" | "carefully")) {
        words.pop();
    }
    match words.last() {
        None => true,
        Some(w) => matches!(*w, "and" | "but" | "or" | "so" | "plus" | "-" | "—" | "–") || w.ends_with([',', ':', ';', '(']),
    }
}

/// A request prepared for matching: quotes and code masked, cut into clauses.
struct Request<'a> {
    text: &'a str,
    masked: String,
    quotes: Vec<Quote>,
    clauses: Vec<Clause>,
}

impl<'a> Request<'a> {
    fn new(text: &'a str) -> Self {
        let quotes = find_quotes(text);
        let masked = mask(text, &quotes);
        let mut clauses: Vec<Clause> = split_clauses(&masked).into_iter().map(|(s, e, t)| analyse(&masked, s, e, t)).collect();
        // "Write me a bio. It should be under 100 words.": "it" is the answer when the clause
        // before asked for it with a verb of writing.
        for k in 1..clauses.len() {
            let (prev, cur) = (clauses[k - 1], clauses[k]);
            let verb = masked[prev.body..prev.end].split_whitespace().next().unwrap_or("").to_ascii_lowercase();
            if cur.subject.is_none() && prev.imperative && CREATE.contains(&verb.as_str()) && it_subject_re().is_match(&masked[cur.body..cur.end].to_ascii_lowercase()) {
                clauses[k].subject = Some(cur.body);
            }
        }
        Request { text, masked, quotes, clauses }
    }

    fn clause_at(&self, pos: usize) -> Option<&Clause> {
        self.clauses.iter().find(|c| c.start <= pos && pos < c.end)
    }

    fn quoted(&self, pos: usize) -> bool {
        self.quotes.iter().any(|q| q.start <= pos && pos < q.end)
    }

    /// The clause from its opening to `pos`, lower-cased.
    fn lead(&self, c: &Clause, pos: usize) -> String {
        if pos <= c.body { String::new() } else { self.masked[c.body..pos].to_ascii_lowercase() }
    }

    /// The phrase opens its clause, alone or after a preposition: "No commas.", "In one
    /// sentence, what is DNA?", "Using at most 50 words, ...".
    fn fronted(&self, c: &Clause, pos: usize) -> bool {
        matches!(self.lead(c, pos).trim(), "" | "in" | "with" | "using" | "within" | "into" | "use" | "as")
    }

    fn allowed(&self, c: &Clause, pos: usize, rule: Rule) -> bool {
        if c.conditional || self.quoted(pos) {
            return false;
        }
        // "Explain the rule: never use the word 'ain't'": after a verb that works on material
        // and a colon comes the material, not an instruction.
        if pos > c.body
            && let Some(k) = self.masked[c.body..pos].find(':')
            && material_verb_re().is_match(&self.masked[c.body..c.body + k].to_ascii_lowercase())
        {
            return false;
        }
        if (rule.whole && c.per_item.is_some_and(|p| p < pos)) || (rule.prose && c.code.is_some_and(|p| p < pos)) {
            return false;
        }
        if rule.plain && !self.fronted(c, pos) && c.subject.is_none_or(|s| s > pos) {
            // A new instruction joined with ", and" starts a fresh scope: "Explain why the sky
            // is blue, and answer with at most 20 words".
            let lead = self.lead(c, pos);
            let scope = [", and ", ", but ", ", then ", ", so ", " and then "].iter().filter_map(|j| lead.rfind(j).map(|k| k + j.len())).max().map_or(lead.as_str(), |k| &lead[k..]);
            if scope.split(|ch: char| !ch.is_alphanumeric()).any(|w| WH.contains(&w)) {
                return false;
            }
        }
        true
    }

    /// May a phrase at `pos` be read as an instruction? Its clause must open with an
    /// imperative, name the answer as its subject before it, or open with the phrase itself.
    fn instruction_at(&self, pos: usize, rule: Rule) -> bool {
        let Some(c) = self.clause_at(pos) else { return false };
        if !self.allowed(c, pos, rule) {
            return false;
        }
        let asks = c.ask.is_some_and(|a| a <= pos);
        self.fronted(c, pos) || (!asks && (c.imperative || c.subject.is_some_and(|s| s <= pos)))
    }

    /// May an imperative verb at `pos` be read as an instruction? It must open its clause or
    /// follow "and", "then", a comma or similar, not "how to". With `takes_value`, a clause
    /// that opens with the verb may end in a question mark, which can belong to the phrase
    /// asked for ("end with the exact phrase Any questions?").
    fn command_at(&self, pos: usize, rule: Rule, takes_value: bool) -> bool {
        let Some(c) = self.clause_at(pos) else { return false };
        if !self.allowed(c, pos, rule) {
            return false;
        }
        let opens = pos <= c.body;
        if c.ask.is_some_and(|a| a <= pos) && !(takes_value && opens) {
            return false;
        }
        opens || joined(&self.lead(c, pos))
    }

    /// Up to three lower-cased words before `pos` in its clause, nearest first. Punctuation
    /// stops the list: it separates a count from anything it could attach to.
    fn words_before(&self, pos: usize) -> Vec<String> {
        let Some(c) = self.clause_at(pos) else { return Vec::new() };
        let mut out = Vec::new();
        for token in self.masked[c.start..pos].split_whitespace().rev() {
            if token.ends_with(|ch: char| !ch.is_alphanumeric() && ch != '\'') {
                break;
            }
            out.push(token.trim_start_matches(|ch: char| !ch.is_alphanumeric()).to_ascii_lowercase());
            if out.len() == 3 || token.starts_with(|ch: char| !ch.is_alphanumeric()) {
                break;
            }
        }
        out
    }
}

impl Request<'_> {
    /// Words or phrases named at `pos`: quoted spans, or single bare words when `bare` allows
    /// them, separated by commas, "and", "or" or "nor". After a quoted value only quoted values
    /// follow, and a later bare word must end the list ("cats and dogs in", not "love and write
    /// a poem"). Returns them, whether "or" joined any (alternatives, not requirements), and
    /// where the last one ends.
    fn values(&self, pos: usize, bare: bool) -> (Vec<String>, bool, usize) {
        let mut out = Vec::new();
        let mut alternatives = false;
        let mut quoted = false;
        let (mut at, mut end) = (pos, pos);
        loop {
            let rest = &self.text[at..];
            at += rest.len() - rest.trim_start_matches(|c: char| c.is_whitespace() || c == ':').len();
            if let Some(q) = self.quotes.iter().find(|q| q.start == at) {
                let v = self.text[q.inner.0..q.inner.1].trim();
                if v.is_empty() || v.split_whitespace().count() > 12 {
                    break;
                }
                out.push(v.to_string());
                quoted = true;
                at = q.end;
            } else if bare && !quoted {
                let rest = &self.text[at..];
                let len = rest.find(|c: char| !(c.is_alphanumeric() || matches!(c, '\'' | '’' | '-'))).unwrap_or(rest.len());
                let word = rest[..len].trim_end_matches(['\'', '’', '-']);
                if word.is_empty() || STOP.contains(&word.to_lowercase().as_str()) || (!out.is_empty() && !list_end_re().is_match(&self.masked[at + word.len()..])) {
                    break;
                }
                out.push(word.to_string());
                at += word.len();
            } else {
                break;
            }
            end = at;
            let Some(cap) = list_sep_re().captures(&self.masked[at..]) else { break };
            if cap.name("conj").or_else(|| cap.name("conj2")).is_some_and(|m| m.as_str().eq_ignore_ascii_case("or")) {
                alternatives = true;
            }
            at += cap.get(0).map_or(0, |m| m.end());
        }
        (out, alternatives, end)
    }

    /// A start or end phrase at `pos`: quoted, or after "the word" a single word, or after "the
    /// exact phrase" the rest of the clause. None when the request offers alternatives ("begin
    /// with 'Yes' or 'No'").
    fn edge_value(&self, pos: usize, marker: Option<&str>) -> Option<String> {
        let rest = &self.text[pos..];
        let at = pos + rest.len() - rest.trim_start_matches(|c: char| c.is_whitespace() || c == ':').len();
        if let Some(q) = self.quotes.iter().find(|q| q.start == at) {
            if or_next_re().is_match(&self.masked[q.end..]) {
                return None;
            }
            let v = self.text[q.inner.0..q.inner.1].trim();
            return (!v.is_empty()).then(|| v.to_string());
        }
        match marker {
            Some("word") => {
                let (values, alternatives, _) = self.values(at, true);
                if alternatives { None } else { values.into_iter().next() }
            }
            Some(_) => {
                let c = self.clause_at(at)?;
                let phrase = &self.text[at..c.end];
                let cut = phrase_stop_re().find(phrase).map_or(phrase.len(), |m| m.start());
                let v = phrase[..cut].trim().trim_end_matches(['"', '\'', '”', '’']).trim_end();
                let v = v.strip_suffix('.').unwrap_or(v).trim();
                (!v.is_empty() && v.split_whitespace().count() <= 15).then(|| v.to_string())
            }
            None => None,
        }
    }
}

/// Bare words that are never the value of "the word X": "use the word count", "the words below".
const STOP: [&str; 65] = [
    "the", "a", "an", "in", "on", "at", "of", "to", "for", "and", "or", "nor", "but", "with", "as", "by", "from", "that", "this", "these", "those", "it",
    "its", "is", "are", "was", "were", "be", "your", "my", "our", "their", "his", "her", "each", "every", "any", "some", "all", "response", "answer",
    "reply", "count", "counts", "limit", "limits", "order", "choice", "processor", "length", "list", "form", "problem", "problems", "family",
    "below", "above", "following", "listed", "given", "provided", "here", "there", "more", "less",
];

pattern!(list_sep_re, r"(?i)^\s*(?:,\s*(?:(?P<conj>and|or|nor)\s+)?|(?P<conj2>and|or|nor)\s+)");
pattern!(list_end_re, r"(?i)^\s*(?:$|[.,;:!?)]|(?:and|or|nor|in|at|throughout|somewhere|anywhere|each|both|exactly|once|twice|\d+)\b)");
pattern!(or_next_re, r"(?i)^\s*(?:,\s*)?or\s");
pattern!(phrase_stop_re, r"(?i),\s*(?:and|then|but|with|without|followed|so|nothing)\b|\s(?:and\s+nothing|followed\s+by|with\s+no\s+)");

/// What a count counts.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Unit {
    Word,
    Sentence,
    Paragraph,
    Bullet,
    Numbered,
}

impl Unit {
    fn of(text: &str) -> Unit {
        let t = text.to_ascii_lowercase();
        if t.starts_with("word") {
            Unit::Word
        } else if t.starts_with("sentence") {
            Unit::Sentence
        } else if t.starts_with("paragraph") {
            Unit::Paragraph
        } else if t.starts_with("numbered") {
            Unit::Numbered
        } else {
            Unit::Bullet
        }
    }

    fn kind(self, bound: Bound) -> ConstraintKind {
        match self {
            Unit::Word => ConstraintKind::Words(bound),
            Unit::Sentence => ConstraintKind::Sentences(bound),
            Unit::Paragraph => ConstraintKind::Paragraphs { bound, separator: None },
            Unit::Bullet => ConstraintKind::Bullets(bound),
            Unit::Numbered => ConstraintKind::NumberedItems(bound),
        }
    }
}

/// Verbs after which a bare count names the answer's format: "write 3 paragraphs", "give me 5
/// bullet points". Never words: "give me 3 words that rhyme" asks for items.
const PRODUCE: [&str; 30] = [
    "write", "give", "provide", "use", "list", "compose", "draft", "create", "generate", "produce", "craft", "offer", "share", "send", "add", "answer",
    "respond", "reply", "summarize", "summarise", "explain", "describe", "make", "present", "return", "output", "type", "pen", "need", "want",
];

/// Verbs that attach a count to what they follow: "your response should contain 3 paragraphs",
/// "there should be 2 paragraphs", "include 3 bullet points"; not "an article that has 900 words".
const POSSESS: [&str; 22] = [
    "contain", "contains", "containing", "have", "has", "having", "be", "is", "are", "was", "were", "include", "includes", "including", "comprise",
    "comprises", "span", "spans", "use", "uses", "run", "runs",
];

/// Verbs that create the answer, rather than work on text the request supplies.
const CREATE: [&str; 20] = [
    "write", "compose", "draft", "create", "generate", "produce", "craft", "give", "provide", "make", "pen", "type", "output", "return", "send", "share",
    "offer", "answer", "respond", "reply",
];

/// Nouns for an answer: "reply with a one-word answer", "write a poem with 3 paragraphs".
const ANSWER_NOUNS: [&str; 30] = [
    "answer", "response", "reply", "output", "essay", "story", "poem", "letter", "email", "summary", "paragraph", "sentence", "post", "note", "speech",
    "review", "description", "explanation", "message", "list", "question", "haiku", "limerick", "tweet", "bio", "report", "blog", "total", "piece", "version",
];

pattern!(produced_re, r"^(?:write|compose|draft|create|generate|produce|craft|give|provide|make|pen|type|output|return|send|share|offer|answer|respond|reply)\s+(?:(?:me|us)\s+)?(?:(?:a|an|one|a\s+single|exactly\s+one|just\s+one|your|the|my)\s+)?(?:[a-z-]+\s+){0,2}?(?:answers?|responses?|repl(?:y|ies)|outputs?|essays?|stor(?:y|ies)|poems?|letters?|emails?|summar(?:y|ies)|paragraphs?|sentences?|posts?|notes?|speech(?:es)?|reviews?|descriptions?|explanations?|messages?|lists?|questions?|haikus?|limericks?|tweets?|bios?|reports?|blogs?|total|pieces?|versions?)\s+(?:of|with|containing|having|that\s+(?:has|have|is|are|contains?|includes?|uses?|spans?|runs?))\s+$");

const APPROX: [&str; 9] = ["about", "around", "approximately", "roughly", "nearly", "almost", "circa", "some", "like"];

pattern!(count_re, r"(?i)\b(?:(?P<qual>{QUAL})\s+)?(?P<a>{NUM})(?P<plus>\+)?(?:\s*(?P<conn>-|–|—|\bto\b|\bor\b|\band\b)\s*(?P<b>{NUM}))?(?P<sep>[\s-]+){UNIT}\b(?:\s+(?P<post>{POST}))?");
pattern!(after_each_re, r"(?i)^\s+(?:(?:for|in|of|on|from)\s+)?(?:each|every)\b|^\s+(?:per|apiece|a\s+piece)\b");
pattern!(limit_re, r"(?i)\b(?:limit|keep|cut|shorten|trim|reduce|condense|restrict|cap|boil)\b");
pattern!(word_limit_re, r"(?i)\bword\s+(?:limit|cap|maximum|max)\s*(?:of|is|:|=)?\s*(?P<a>{NUM})\b|\b(?P<b>{NUM})[\s-]word\s+(?:limit|maximum|max|cap)\b");
pattern!(list_of_re, r"(?i)\b(?P<kind>bullet(?:ed)?(?:[\s-]+point)?|numbered|markdown)\s+list\s+(?:of|with|containing)\s+(?:(?P<qual>{QUAL})\s+)?(?P<a>{NUM})(?:\s*(?P<conn>-|–|\bto\b|\bor\b|\band\b)\s*(?P<b>{NUM}))?\s+[a-z]");
pattern!(item_list_re, r"(?i)\b(?P<a>{NUM})[\s-](?:items?|points?|entries|steps?)\s+(?P<kind>bullet(?:ed)?(?:[\s-]+point)?|numbered|markdown)\s+list\b");

/// The bound a qualifier and one or two counts state, if they state one: "between 2 and 3",
/// "two or three", "at most 50". Compound numbers ("twenty-five") are not ranges.
fn bound_of(qual: Option<&str>, a: usize, conn: Option<&str>, b: Option<usize>) -> Option<Bound> {
    if let Some(b) = b {
        let conn = conn.unwrap_or("");
        let ok = match qual {
            Some("between") => conn == "and",
            Some("from") => conn == "to",
            None => matches!(conn, "-" | "–" | "—" | "to") || (conn == "or" && b == a + 1),
            _ => false,
        };
        return (ok && a < b).then_some(Bound::Between(a, b));
    }
    let q = qual.unwrap_or("");
    Some(match q {
        "" | "exactly" | "precisely" | "only" | "just" => Bound::Exactly(a),
        "between" | "from" => return None,
        "more than" => Bound::MoreThan(a),
        "fewer than" | "less than" | "under" | "below" => Bound::LessThan(a),
        _ if q.starts_with("at least") || q.starts_with("no fewer") || q.starts_with("no less") || q.starts_with("not fewer") || q.starts_with("not less") || q.starts_with("min") || q.contains("minimum") => Bound::AtLeast(a),
        _ => Bound::AtMost(a),
    })
}

/// "at least 50 words that rhyme with cat" counts items, not the answer's length. A singular
/// verb after "that" belongs to something else: "one sentence of nine words that contains ...".
fn item_reading(after: &str) -> bool {
    let mut words = after.split_whitespace().map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()).to_ascii_lowercase());
    let next = words.next().unwrap_or_default();
    if matches!(next.as_str(), "that" | "which") {
        let verb = words.next().unwrap_or_default();
        let singular = matches!(verb.as_str(), "is" | "has" | "does" | "was") || (verb.len() > 3 && verb.ends_with('s') && !verb.ends_with("ss"));
        return !singular;
    }
    matches!(next.as_str(), "who" | "whose" | "from" | "starting" | "beginning" | "ending" | "containing" | "related" | "rhyming" | "like" | "such" | "describing" | "meaning" | "to" | "you" | "i" | "we" | "of")
}

/// Does a count directly follow a number glued to it ("twenty-five", "3.5", "$5")?
fn continues_number(text: &str, at: usize) -> bool {
    text[..at].chars().next_back().is_some_and(|c| c.is_alphanumeric() || matches!(c, '-' | '–' | '.' | ',' | '$' | '/'))
}

/// The words of a clause's lead, nearest first, up to four and up to one that ends with
/// punctuation: a comma separates a count from what could attach it.
fn last_words(lead: &str) -> Vec<String> {
    let mut out = Vec::new();
    for token in lead.split_whitespace().rev() {
        if token.ends_with(|ch: char| !ch.is_alphanumeric() && ch != '\'') {
            break;
        }
        out.push(token.trim_start_matches(|ch: char| !ch.is_alphanumeric()).to_string());
        if out.len() == 4 || token.starts_with(|ch: char| !ch.is_alphanumeric()) {
            break;
        }
    }
    out
}

fn find_counts(req: &Request, found: &mut Vec<(usize, ConstraintKind)>) {
    for cap in count_re().captures_iter(&req.masked) {
        let (Some(whole), Some(a_match)) = (cap.get(0), cap.name("a")) else { continue };
        let Some(a) = parse_count(a_match.as_str()) else { continue };
        if continues_number(&req.masked, a_match.start()) {
            continue;
        }
        let unit_text = &cap["unit"];
        let unit = Unit::of(unit_text);
        let qual = cap.name("qual").map(|m| squash(m.as_str()));
        let b = cap.name("b").and_then(|m| parse_count(m.as_str()));
        let conn = cap.name("conn").map(|m| squash(m.as_str()));
        let Some(mut bound) = bound_of(qual.as_deref(), a, conn.as_deref(), b) else { continue };
        let mut qualified = qual.is_some() || b.is_some();
        match cap.name("post").map(|m| squash(m.as_str())).as_deref() {
            Some("or so" | "each" | "apiece" | "per" | "a piece" | "at a time") => continue,
            Some(p) if b.is_none() => {
                let more = p.ends_with("more") || p.ends_with("longer") || p.ends_with("least") || p == "minimum";
                bound = if more { Bound::AtLeast(a) } else { Bound::AtMost(a) };
                qualified = true;
            }
            _ => {}
        }
        if cap.name("plus").is_some() && b.is_none() {
            bound = Bound::AtLeast(a);
            qualified = true;
        }
        let after = &req.masked[whole.end()..];
        let words = unit == Unit::Word;
        if after_each_re().is_match(after) || (words && item_reading(after)) {
            continue;
        }
        let Some(c) = req.clause_at(whole.start()) else { continue };
        let lead = req.lead(c, whole.start());
        let before = last_words(&lead);
        let w = |k: usize| before.get(k).map_or("", String::as_str);
        if !qualified && APPROX.contains(&w(0)) {
            continue;
        }
        let plural = unit_text.ends_with(['s', 'S']);
        let adjective = cap["sep"].contains('-') || (!plural && a != 1);
        let small = !words || a <= 10;
        let head: String = after.trim_start().chars().take_while(|ch| ch.is_alphanumeric()).collect::<String>().to_ascii_lowercase();
        let subject = c.subject.is_some_and(|s| s < whole.start());
        // The noun the count describes is what a verb of writing asks for: "write one sentence
        // of exactly nine words", "give me a list of 5 bullet points".
        let object = produced_re().is_match(&lead);
        // The k-th word before the count is a verb that opens an instruction: "write 3
        // paragraphs", not "explain how to write 3 paragraphs".
        let opens = |k: usize| {
            let words: Vec<&str> = lead.split_whitespace().collect();
            words.len() > k && joined(&words[..words.len() - k - 1].join(" "))
        };
        // Counts that describe a noun, rather than the answer's length, must not sit in an
        // embedded question: "explain what a 5-paragraph essay is".
        let mut rule = COUNT;
        let attached = if adjective {
            // "a 3-paragraph essay", "reply with a one-word answer".
            rule = SHAPE;
            (small || qualified)
                && matches!(w(0), "a" | "an")
                && ((CREATE.contains(&w(1)) && opens(1)) || (matches!(w(1), "me" | "us") && CREATE.contains(&w(2)) && opens(2)) || (matches!(w(1), "in" | "with" | "as" | "into") && ANSWER_NOUNS.contains(&head.as_str())))
        } else {
            match w(0) {
                "" | "in" | "into" | "within" | "using" | "as" => small || qualified,
                "with" | "of" => {
                    rule = SHAPE;
                    (small || qualified) && (matches!(w(1), "answer" | "respond" | "reply" | "me" | "us" | "it") || object)
                }
                "to" => {
                    // "Limit your answer to 3 sentences."
                    if !qualified {
                        bound = Bound::AtMost(a);
                    }
                    limit_re().is_match(&req.masked[c.start..whole.start()])
                }
                "me" | "us" => (qualified || !words) && PRODUCE.contains(&w(1)) && opens(1),
                v if POSSESS.contains(&v) => {
                    rule = SHAPE;
                    (small || qualified) && (subject || object || opens(0))
                }
                v if PRODUCE.contains(&v) && !matches!(w(1), "your" | "the" | "a" | "an" | "my" | "this" | "that" | "our") => (qualified || !words) && opens(0),
                _ => qualified,
            }
        };
        if attached && req.instruction_at(whole.start(), rule) {
            found.push((whole.start(), unit.kind(bound)));
        }
    }
    for cap in word_limit_re().captures_iter(&req.masked) {
        let (Some(whole), Some(n)) = (cap.get(0), cap.name("a").or_else(|| cap.name("b"))) else { continue };
        if let Some(n) = parse_count(n.as_str())
            && req.instruction_at(whole.start(), COUNT)
        {
            found.push((whole.start(), ConstraintKind::Words(Bound::AtMost(n))));
        }
    }
}

/// "a bulleted list of 5 tips", "a 4-item numbered list".
fn find_lists(req: &Request, found: &mut Vec<(usize, ConstraintKind)>) {
    for re in [list_of_re(), item_list_re()] {
        for cap in re.captures_iter(&req.masked) {
            let (Some(whole), Some(a)) = (cap.get(0), cap.name("a").and_then(|m| parse_count(m.as_str()))) else { continue };
            let qual = cap.name("qual").map(|m| squash(m.as_str()));
            let b = cap.name("b").and_then(|m| parse_count(m.as_str()));
            let conn = cap.name("conn").map(|m| squash(m.as_str()));
            let Some(bound) = bound_of(qual.as_deref(), a, conn.as_deref(), b) else { continue };
            if !req.instruction_at(whole.start(), COUNT) {
                continue;
            }
            let unit = if cap["kind"].to_ascii_lowercase().starts_with("numbered") { Unit::Numbered } else { Unit::Bullet };
            found.push((whole.start(), unit.kind(bound)));
        }
    }
}

pattern!(case_verb_re, r"(?i)\b(?:write|answer|respond|reply|type|output|return|give|put|format|render|keep|present|rewrite|convert|translate|turn)\s+(?P<obj>(?:it|everything|your\s+(?:(?:entire|whole|full|complete)\s+)?(?:answer|response|reply|output|text|message)|the\s+(?:(?:entire|whole|full|complete)\s+)?(?:answer|response|reply|output|result|text))\s+)?(?:(?:entirely|only|all|completely|fully|strictly|solely|exclusively)\s+)?(?:in|using|with|to|into)\s+(?:(?:all|only)\s+)?(?:(?P<lower>lower[\s-]?case|small\s+letters)|(?P<upper>upper[\s-]?case|capital\s+letters|capitals|all\s+caps|caps|block\s+(?:capitals|letters)))\b");
pattern!(case_adj_re, r"(?i)\b(?:all|only|entirely|strictly|completely|fully|solely|exclusively)\s+(?:in\s+)?(?:(?P<lower>lower[\s-]?case)|(?P<upper>upper[\s-]?case|caps|capital\s+letters|capitals))\b|\b(?:(?P<lower2>lower[\s-]?case)|(?P<upper2>upper[\s-]?case|capital\s+letters|caps|capitals))\s+(?:(?:letters|characters)\s+)?only\b|\b(?:use|using)\s+(?:only\s+)?(?:(?P<lower3>lower[\s-]?case)|(?P<upper3>upper[\s-]?case|capital))\s+(?:letters|characters)\b");
pattern!(case_none_re, r"(?i)\bno\s+(?P<nocap>capital|capitalized|upper[\s-]?case)\s+letters\b|\bno\s+(?P<nocap2>capitals)\b|\b(?:do\s+not|don['’]t|never|without|avoid)\s+(?:using\s+|use\s+)?(?:any\s+)?(?P<nocap3>capital|capitalized|upper[\s-]?case)\s+letters\b|\b(?:do\s+not|don['’]t|never)\s+capitali[sz]e\s+(?P<nocap4>anything|any\s+(?:words?|letters))\b|\bno\s+(?P<nolow>lower[\s-]?case)\s+letters\b|\b(?:do\s+not|don['’]t|never|without|avoid)\s+(?:using\s+|use\s+)?(?:any\s+)?(?P<nolow2>lower[\s-]?case)\s+letters\b");

/// Words that name the answer or the act of writing it: "write it in all caps", "a poem with
/// no capital letters".
const ANSWER_WORDS: [&str; 30] = [
    "it", "everything", "answer", "answers", "response", "reply", "output", "text", "message", "essay", "story", "poem", "letter", "email", "summary",
    "paragraph", "post", "note", "speech", "review", "description", "explanation", "write", "respond", "type", "rewrite", "all", "entirely", "only", "me",
];

/// Things an answer may talk about rather than be: "find a word with no capital letters".
const ITEM_NOUNS: [&str; 24] = [
    "word", "words", "name", "names", "string", "strings", "character", "characters", "term", "terms", "example", "examples", "item", "items", "entry",
    "entries", "username", "usernames", "password", "passwords", "variable", "variables", "file", "files",
];

/// Does the case phrase at `pos` describe the answer rather than words in it? It must open its
/// clause, follow "in", "be" or "and", follow the answer or a verb of writing, follow "have"
/// or "contain" with the answer as subject, or, after "with" or "without", not follow an item
/// ("list words with no capital letters") or a relative pronoun ("words that have none").
fn case_of_answer(req: &Request, pos: usize, without: bool) -> bool {
    let Some(c) = req.clause_at(pos) else { return false };
    // Words after the clause's openers, nearest first, up to a comma or similar.
    let lead = req.lead(c, pos);
    let before: Vec<&str> = lead.split_whitespace().rev().take_while(|t| !t.ends_with([',', ':', ';', '(', '-'])).collect();
    let w = |k: usize| before.get(k).copied().unwrap_or("");
    let (prep, noun) = if without { ("without", w(0)) } else { (w(0), w(1)) };
    if matches!(noun, "that" | "which" | "who" | "whose") {
        return false;
    }
    match prep {
        "" | "in" | "be" | "is" | "are" | "remain" | "stay" | "and" | "but" => true,
        "with" | "without" | "using" | "use" => !ITEM_NOUNS.contains(&noun),
        "contain" | "contains" | "have" | "has" | "include" | "includes" => c.subject.is_some_and(|s| s < pos),
        other => ANSWER_WORDS.contains(&other),
    }
}

/// "Respond in all lowercase", "capital letters only", "no capital letters".
fn find_case(req: &Request, found: &mut Vec<(usize, ConstraintKind)>) {
    for cap in case_verb_re().captures_iter(&req.masked) {
        let Some(whole) = cap.get(0) else { continue };
        // "Can you write it in lowercase letters?" asks about "it", not about the answer.
        let polite_it = cap.name("obj").is_some_and(|m| m.as_str().trim().eq_ignore_ascii_case("it")) && req.clause_at(whole.start()).is_some_and(|c| c.polite);
        if polite_it || !req.command_at(whole.start(), SHAPE, false) {
            continue;
        }
        found.push((whole.start(), if cap.name("lower").is_some() { ConstraintKind::Lowercase } else { ConstraintKind::Uppercase }));
    }
    for cap in case_adj_re().captures_iter(&req.masked) {
        let Some(whole) = cap.get(0) else { continue };
        if req.instruction_at(whole.start(), SHAPE) && case_of_answer(req, whole.start(), false) {
            let lower = ["lower", "lower2", "lower3"].iter().any(|n| cap.name(n).is_some());
            found.push((whole.start(), if lower { ConstraintKind::Lowercase } else { ConstraintKind::Uppercase }));
        }
    }
    for cap in case_none_re().captures_iter(&req.masked) {
        let Some(whole) = cap.get(0) else { continue };
        let opening = squash(whole.as_str());
        let ok = if ["do not", "don't", "don’t", "never", "avoid"].iter().any(|n| opening.starts_with(n)) {
            req.command_at(whole.start(), SHAPE, false)
        } else {
            req.instruction_at(whole.start(), SHAPE) && case_of_answer(req, whole.start(), opening.starts_with("without"))
        };
        if ok {
            let no_lower = cap.name("nolow").is_some() || cap.name("nolow2").is_some();
            found.push((whole.start(), if no_lower { ConstraintKind::Uppercase } else { ConstraintKind::Lowercase }));
        }
    }
}

pattern!(commas_re, r"(?i)\bno\s+commas?\b|\b(?:do\s+not|don['’]t|never|avoid|without|refrain\s+from|must\s+not|should\s+not|shouldn['’]t)\s+(?:(?:use|using|include|including|the\s+use\s+of|put|putting|any|a\s+single|type|typing|add|adding)\s+)*commas?\b|\bcomma[\s-]free\b");
pattern!(forbid_re, r"(?i)\b(?P<neg>do\s+not|don['’]t|dont|never|not|must\s+not|mustn['’]t|should\s+not|shouldn['’]t|cannot|can['’]t|may\s+not|without|avoid|refrain\s+from)\s+(?:(?:use|using|include|including|mention|mentioning|say|saying|write|writing|the\s+use\s+of|any\s+of|any)\s+)*(?:the\s+|these\s+)?(?:key\s*)?(?:words?|terms?|phrases?)\b\s*:?");
pattern!(forbid_quoted_re, r"(?i)\b(?P<neg>do\s+not|don['’]t|never|not|avoid|without)\s+(?:(?:use|using|say|saying|write|writing|include|including)\s+)?");
pattern!(letter_re, r"(?i)\b(?P<neg>do\s+not|don['’]t|dont|never|not|must\s+not|should\s+not|cannot|can['’]t|without|avoid|refrain\s+from|no)\s+(?:(?:use|using|include|including|write|writing|type|typing|the\s+use\s+of|any|words?\s+(?:that\s+)?(?:contain|containing|with))\s+)*(?:the\s+|a\s+|any\s+)?letters?\s+");
pattern!(scoped_re, r"(?i)^\s*(?:in|from)\s+(?:the\s+|your\s+)?(?:first|second|third|last|final|opening|closing|title|headings?|introduction|conclusion|subject|greeting)\b");
pattern!(excess_re, r"(?i)^\s*(?:(?:too|so)\s+(?:much|often|many\s+times|frequently)|excessively|repeatedly|more\s+than|over\s+and\s+over)\b");
pattern!(word_marker_re, r"(?i)\b(?:the\s+)?(?:key\s*)?(?:words?|terms?|phrases?)\s+");
pattern!(disallow_re, r"(?i)^\s*(?:(?:should|must|may|can)\s*(?:not|n['’]t|never)|cannot|can['’]t)\s+(?:appear|occur|be\s+used|be\s+mentioned|be\s+included|show\s+up)\b|^\s*(?:is|are)\s+(?:forbidden|banned|not\s+allowed|prohibited|off[\s-]limits)\b");

/// Negations that follow a subject ("the answer must not") rather than opening an instruction.
fn modal_negation(neg: &str) -> bool {
    let n = squash(neg).replace('’', "'");
    matches!(n.as_str(), "without" | "no" | "must not" | "mustn't" | "should not" | "shouldn't" | "cannot" | "can't" | "may not")
}

/// Strip what surrounds a quoted word: "banana." -> "banana".
fn clean_value(v: &str) -> String {
    v.trim().trim_end_matches(['.', ',', ';', ':', '!', '?']).trim().to_string()
}

/// Letters named at `pos` ("the letter e", "the letters 'q' or 'z'"): one letter each,
/// optionally quoted, separated like other values.
fn letters_at(req: &Request, pos: usize) -> Vec<char> {
    let mut out = Vec::new();
    let mut at = pos;
    loop {
        let rest = &req.text[at..];
        let mut chars = rest.char_indices().peekable();
        let quoted = chars.peek().is_some_and(|&(_, c)| matches!(c, '\'' | '"' | '‘' | '“' | '`'));
        if quoted {
            chars.next();
        }
        let Some((_, letter)) = chars.next().filter(|&(_, c)| c.is_ascii_alphabetic()) else { break };
        if quoted && chars.peek().is_some_and(|&(_, c)| matches!(c, '\'' | '"' | '’' | '”' | '`')) {
            chars.next();
        }
        let used = chars.peek().map_or(rest.len(), |&(k, _)| k);
        if rest[used..].starts_with(char::is_alphanumeric) {
            break;
        }
        out.push(letter.to_ascii_lowercase());
        at += used;
        match list_sep_re().find(&req.masked[at..]) {
            Some(m) => at += m.end(),
            None => break,
        }
    }
    out
}

/// "Do not use the word X", "without the letter e", "no commas", "X is forbidden".
fn find_forbidden(req: &Request, found: &mut Vec<(usize, ConstraintKind)>) {
    let opens = |start: usize, neg: &str| if modal_negation(neg) { req.instruction_at(start, SHAPE) } else { req.command_at(start, SHAPE, false) };
    for cap in commas_re().captures_iter(&req.masked) {
        if let Some(whole) = cap.get(0)
            && req.instruction_at(whole.start(), SHAPE)
        {
            found.push((whole.start(), ConstraintKind::NoCommas));
        }
    }
    for cap in forbid_re().captures_iter(&req.masked) {
        let Some(whole) = cap.get(0) else { continue };
        if !opens(whole.start(), &cap["neg"]) {
            continue;
        }
        let (values, _, end) = req.values(whole.end(), true);
        if scoped_re().is_match(&req.masked[end..]) || excess_re().is_match(&req.masked[end..]) {
            continue;
        }
        for v in values.iter().map(|v| clean_value(v)).filter(|v| !v.is_empty()) {
            found.push((whole.start(), ConstraintKind::ForbiddenWord(v)));
        }
    }
    for cap in forbid_quoted_re().captures_iter(&req.masked) {
        let Some(whole) = cap.get(0) else { continue };
        if !req.quotes.iter().any(|q| q.start == whole.end()) || !opens(whole.start(), &cap["neg"]) {
            continue;
        }
        let (values, _, end) = req.values(whole.end(), false);
        if scoped_re().is_match(&req.masked[end..]) || excess_re().is_match(&req.masked[end..]) {
            continue;
        }
        for v in values.iter().map(|v| clean_value(v)).filter(|v| !v.is_empty() && v.split_whitespace().count() <= 4) {
            found.push((whole.start(), ConstraintKind::ForbiddenWord(v)));
        }
    }
    for cap in letter_re().captures_iter(&req.masked) {
        let Some(whole) = cap.get(0) else { continue };
        if opens(whole.start(), &cap["neg"]) {
            for letter in letters_at(req, whole.end()) {
                found.push((whole.start(), ConstraintKind::ForbiddenLetter(letter)));
            }
        }
    }
    // "The word 'very' should not appear", "the word X is forbidden".
    for m in word_marker_re().find_iter(&req.masked) {
        let (values, _, end) = req.values(m.end(), true);
        if !values.is_empty() && disallow_re().is_match(&req.masked[end..]) && req.instruction_at(m.start(), SHAPE) {
            for v in values.iter().map(|v| clean_value(v)).filter(|v| !v.is_empty()) {
                found.push((m.start(), ConstraintKind::ForbiddenWord(v)));
            }
        }
    }
}

pattern!(keyword_re, r"(?i)\b(?:include|includes|including|use|uses|using|mention|mentions|mentioning|contain|contains|containing|feature|features|featuring|incorporate|incorporates|incorporating|with|have|has|insert|work\s+in|weave\s+in)\s+(?:(?:the|these|both|all|of|each|following|exact)\s+)*(?:key\s*)?(?:words?|terms?|phrases?)\b\s*:?");
pattern!(times_re, r"(?i)^\s*,?\s*(?:(?:in|throughout)\s+(?:your|the)\s+(?:\w+\s+)?(?:answer|response|reply|text|output|essay|story|poem)\s*,?\s*)?{TIMES}");
pattern!(appear_re, r"(?i)^\s*(?:(?:should|must|needs?\s+to|has\s+to|is\s+to|ought\s+to|shall)\s+(?:appear|occur|be\s+used|be\s+mentioned|be\s+included|show\s+up|feature)|appears|occurs|is\s+used|is\s+mentioned|shows\s+up)\s+(?:(?:in|throughout)\s+(?:your|the)\s+(?:\w+\s+)?(?:answer|response|reply|text|output)\s+)?{TIMES}");
pattern!(mention_re, r"(?i)\bmention\s+");

/// The bound a `{TIMES}` match states: "at least 3 times", "twice".
fn times_bound(cap: &regex::Captures) -> Option<Bound> {
    let n = parse_count(cap.name("tn").or_else(|| cap.name("tw"))?.as_str())?;
    let qual = cap.name("tq").map(|m| squash(m.as_str()));
    bound_of(qual.as_deref(), n, None, None)
}

/// "Include the words X and Y", "use the keyword X", "mention X at least 3 times", "the word X
/// should appear at least twice".
fn find_keywords(req: &Request, found: &mut Vec<(usize, ConstraintKind)>) {
    for cap in keyword_re().captures_iter(&req.masked) {
        let Some(whole) = cap.get(0) else { continue };
        let before = req.words_before(whole.start());
        let negated = before.iter().take(2).any(|w| matches!(w.as_str(), "not" | "never" | "no" | "without" | "avoid" | "refrain" | "from") || w.ends_with("n't") || w.ends_with("n’t"));
        let edge = whole.as_str().to_ascii_lowercase().starts_with("with")
            && before.iter().any(|w| matches!(w.as_str(), "start" | "starts" | "begin" | "begins" | "open" | "opens" | "end" | "ends" | "finish" | "finishes" | "conclude" | "concludes" | "close" | "closes"));
        if negated || edge || !req.instruction_at(whole.start(), KEYWORD) {
            continue;
        }
        let (values, alternatives, end) = req.values(whole.end(), true);
        if alternatives {
            continue;
        }
        let bound = times_re().captures(&req.masked[end..]).and_then(|c| times_bound(&c)).unwrap_or(Bound::AtLeast(1));
        for v in values.iter().map(|v| clean_value(v)).filter(|v| !v.is_empty()) {
            found.push((whole.start(), ConstraintKind::Keyword { word: v, bound }));
        }
    }
    for m in word_marker_re().find_iter(&req.masked) {
        let (values, alternatives, end) = req.values(m.end(), true);
        if values.is_empty() || alternatives {
            continue;
        }
        if let Some(bound) = appear_re().captures(&req.masked[end..]).and_then(|c| times_bound(&c))
            && req.instruction_at(m.start(), KEYWORD)
        {
            for v in values.iter().map(|v| clean_value(v)).filter(|v| !v.is_empty()) {
                found.push((m.start(), ConstraintKind::Keyword { word: v, bound }));
            }
        }
    }
    for m in mention_re().find_iter(&req.masked) {
        let (values, alternatives, end) = req.values(m.end(), true);
        let Some(word) = values.first().map(|v| clean_value(v)).filter(|v| !v.is_empty()) else { continue };
        let quoted = req.quotes.iter().any(|q| q.start >= m.end() && q.start < end);
        let bound = times_re().captures(&req.masked[end..]).and_then(|c| times_bound(&c));
        // A bare word needs a count to be a keyword: "mention cats" is about the topic.
        let bound = match bound {
            Some(b) => b,
            None if quoted => Bound::AtLeast(1),
            None => continue,
        };
        if values.len() == 1 && !alternatives && req.command_at(m.start(), KEYWORD, false) {
            found.push((m.start(), ConstraintKind::Keyword { word, bound }));
        }
    }
}

pattern!(start_verb_re, r"(?i)\b(?:start|begin|open)\s+(?:your\s+(?:(?:entire|whole|full)\s+)?{RESPONSE}|the\s+(?:answer|response|reply))\s+(?:with|by\s+(?:saying|writing))\s+(?:(?:the|this|these)\s+(?:exact\s+)?(?P<marker>words?|phrase|sentence)\s*:?\s*)?");
pattern!(start_subject_re, r"(?i)\b(?:answer|response|reply|output)\s+(?:(?:should|must|needs?\s+to|has\s+to|is\s+to|shall)\s+(?:start|begin|open)|starts|begins|opens)\s+with\s+(?:(?:the|this|these)\s+(?:exact\s+)?(?P<marker>words?|phrase|sentence)\s*:?\s*)?");
pattern!(start_with_re, r"(?i)\b(?:start|begin)\s+with\s+(?:(?:the|this|these)\s+(?:exact\s+)?(?P<marker>words?|phrase|sentence)\s*:?\s*)?");
pattern!(end_verb_re, r"(?i)\b(?:end|finish|conclude|close|wrap\s+up)\s+(?:your\s+(?:(?:entire|whole|full)\s+)?{RESPONSE}|the\s+(?:answer|response|reply))\s+(?:with|by\s+(?:saying|writing))\s+(?:(?:the|this|these)\s+(?:exact\s+)?(?P<marker>words?|phrase|sentence)\s*:?\s*)?");
pattern!(end_subject_re, r"(?i)\b(?:answer|response|reply|output)\s+(?:(?:should|must|needs?\s+to|has\s+to|is\s+to|shall)\s+(?:end|finish|conclude|close)|ends|finishes|concludes|closes)\s+with\s+(?:(?:the|this|these)\s+(?:exact\s+)?(?P<marker>words?|phrase|sentence)\s*:?\s*)?");
pattern!(end_with_re, r"(?i)\b(?:end|finish|conclude)\s+with\s+(?:(?:the|this|these)\s+(?:exact\s+)?(?P<marker>words?|phrase|sentence)\s*:?\s*)?");
pattern!(edge_it_re, r"(?i)\b(?P<verb>start|begin|open|end|finish|conclude|close)\s+it\s+(?:with|by\s+(?:saying|writing))\s+(?:(?:the|this|these)\s+(?:exact\s+)?(?P<marker>words?|phrase|sentence)\s*:?\s*)?");
pattern!(edge_rel_re, r"(?i)\b(?:that|which|and)\s+(?P<verb>starts|begins|opens|ends|finishes|concludes|closes)\s+with\s+(?:(?:the|this|these)\s+(?:exact\s+)?(?P<marker>words?|phrase|sentence)\s*:?\s*)?");
pattern!(end_punct_re, r"(?i)\b(?:ends?|finish(?:es)?)\s+with\s+(?:an?\s+)?(?P<p>exclamation\s+(?:mark|point)|question\s+mark|period|full\s+stop)\b");
pattern!(punct_name_re, r"(?i)^\s*(?:an?\s+)?(?P<p>exclamation\s+(?:mark|point)|question\s+mark|period|full\s+stop)\b");

/// "!" for "exclamation mark", and so on.
fn punctuation(name: &str) -> String {
    let n = squash(name);
    if n.starts_with("exclamation") {
        "!".into()
    } else if n.starts_with("question") {
        "?".into()
    } else {
        ".".into()
    }
}

/// Record the start or end phrase named at `at`, for an instruction at `pos`. An end with no
/// phrase may name a punctuation mark instead: "end with a question mark".
fn push_edge(req: &Request, found: &mut Vec<(usize, ConstraintKind)>, pos: usize, at: usize, start: bool, marker: Option<&str>) {
    match req.edge_value(at, marker) {
        Some(v) => found.push((pos, if start { ConstraintKind::StartsWith(v) } else { ConstraintKind::EndsWith(v) })),
        None if !start && marker.is_none() => {
            if let Some(p) = punct_name_re().captures(&req.masked[at..]) {
                found.push((pos, ConstraintKind::EndsWith(punctuation(&p["p"]))));
            }
        }
        None => {}
    }
}

/// "Start your answer with 'Dear Sam'", "end with the exact phrase X", "end with a question mark".
fn find_edges(req: &Request, found: &mut Vec<(usize, ConstraintKind)>) {
    let forms = [(start_verb_re(), true, true), (start_subject_re(), true, false), (start_with_re(), true, true), (end_verb_re(), false, true), (end_subject_re(), false, false), (end_with_re(), false, true)];
    for (re, start, verb) in forms {
        for cap in re.captures_iter(&req.masked) {
            let Some(whole) = cap.get(0) else { continue };
            let ok = if verb { req.command_at(whole.start(), SHAPE, true) } else { req.instruction_at(whole.start(), SHAPE) };
            if !ok {
                continue;
            }
            let marker = cap.name("marker").map(|m| m.as_str().to_ascii_lowercase());
            push_edge(req, found, whole.start(), whole.end(), start, marker.as_deref());
        }
    }
    // "Write a tweet about tea and end it with 'lol'."
    for cap in edge_it_re().captures_iter(&req.masked) {
        let Some(whole) = cap.get(0) else { continue };
        let Some(c) = req.clause_at(whole.start()) else { continue };
        let verb = req.masked[c.body..c.end].split_whitespace().next().unwrap_or("").to_ascii_lowercase();
        if !CREATE.contains(&verb.as_str()) || !req.command_at(whole.start(), SHAPE, true) {
            continue;
        }
        let start = matches!(cap["verb"].to_ascii_lowercase().as_str(), "start" | "begin" | "open");
        let marker = cap.name("marker").map(|m| m.as_str().to_ascii_lowercase());
        push_edge(req, found, whole.start(), whole.end(), start, marker.as_deref());
    }
    // "Write a story that begins with 'Once upon a time'."
    for cap in edge_rel_re().captures_iter(&req.masked) {
        let Some(whole) = cap.get(0) else { continue };
        if !req.instruction_at(whole.start(), SHAPE) || !ends_answer(req, whole.start()) {
            continue;
        }
        let start = matches!(cap["verb"].to_ascii_lowercase().as_str(), "starts" | "begins" | "opens");
        let marker = cap.name("marker").map(|m| m.as_str().to_ascii_lowercase());
        push_edge(req, found, whole.start(), whole.end(), start, marker.as_deref());
    }
    // "Write one sentence that ends with an exclamation mark."
    for cap in end_punct_re().captures_iter(&req.masked) {
        if let Some(whole) = cap.get(0)
            && req.instruction_at(whole.start(), SHAPE)
            && ends_answer(req, whole.start())
        {
            found.push((whole.start(), ConstraintKind::EndsWith(punctuation(&cap["p"]))));
        }
    }
}

pattern!(single_re, r"^(?:write|compose|give|create|produce|craft|generate|make|answer|respond|reply|ask)\s+(?:me\s+)?(?:with\s+)?(?:a|an|one|a\s+single|exactly\s+one|just\s+one|only\s+one)\s+(?:[a-z-]+\s+){0,2}?(?:sentence|line|reply|response|answer|slogan|tagline|headline|motto|title|question|greeting|message|story|poem|letter|email|essay|paragraph|summary|speech|note|post|tweet|haiku|limerick|toast|joke|riddle)\b");

/// Is the thing that "starts with" or "ends with" something the whole answer? Either the answer
/// is the clause's subject, or the clause asks for one sentence, line, story or the like: "Write
/// one sentence that ends with an exclamation mark", not "a story in which one sentence ends
/// with a question mark".
fn ends_answer(req: &Request, pos: usize) -> bool {
    let Some(c) = req.clause_at(pos) else { return false };
    let lead = req.lead(c, pos);
    let parts = ["first", "second", "third", "last", "final", "middle", "other", "another", "sentences", "lines", "paragraphs", "which", "where", "each", "every"];
    if lead.split(|ch: char| !ch.is_alphanumeric()).any(|w| parts.contains(&w)) {
        return false;
    }
    c.subject.is_some_and(|s| s < pos) || single_re().is_match(&lead)
}

pattern!(quoted_re, r"(?i)\b(?:wrap|enclose|surround|put|place|write)\s+(?:your\s+(?:(?:entire|whole|full|complete)\s+)?(?:answer|response|reply|output)|the\s+(?:(?:entire|whole|full|complete)\s+)?(?:answer|response|reply|output)|everything|it\s+all|the\s+whole\s+thing)\s+(?:in|with|within|inside|between)\s+(?:a\s+pair\s+of\s+)?(?:double\s+)?(?:quotation\s+marks|quotes|quote\s+marks|inverted\s+commas)|\b(?:answer|response|reply|output)\s+(?:should|must|needs?\s+to|has\s+to)\s+be\s+(?:wrapped|enclosed|surrounded|placed|put)\s+(?:in|with|within|inside|between)\s+(?:double\s+)?(?:quotation\s+marks|quotes)");
pattern!(quoted_tail_re, r"(?i)^\s*(?:$|[.,;:!)\n]|and\b|please\b|so\b|like\b|such\b|as\b|e\.g\.|i\.e\.)");
pattern!(title_re, r"(?i)\btitles?\b[^\n.]{0,80}?(?:double\s+angul?ar\s+brackets|double\s+angle\s+brackets|<<)|(?:double\s+angul?ar|double\s+angle)\s+brackets[^\n.]{0,40}?\btitles?\b");
pattern!(postscript_re, r"(?i)\b(?:(?:add|include|append|attach|write|put|sign\s+off\s+with|(?:end|finish|close)\s+(?:it\s+|(?:your|the)\s+\w+\s+)?with|with)\s+(?:a\s+|an\s+)?(?:short\s+|brief\s+)?(?:postscript|post[\s-]script|p\.\s?(?:p\.\s?)*s\b\.?)|(?:add|include|append|write)\s+an?\s+(?:short\s+|brief\s+)?p(?:p)*s\b)");
pattern!(marker_re, r"(?i)^\s*,?\s*(?:that\s+)?(?:starting|beginning|starts|begins|marked|labell?ed|introduced)\s+(?:with|by|as)\s+");
pattern!(ps_token_re, r"(?i)\bp\.?\s?(?:p\.?\s?)*s\b\.?");
pattern!(highlight_re, r"(?i)\bhighlight(?:s|ed|ing)?\s+(?:(?P<qual>{QUAL})\s+)?(?P<a>{NUM})\s+(?:[a-z]+\s+)?(?:sections?|parts?|phrases?|words?|points?|passages?|sentences?|ideas?|terms?|items?|portions?|areas?|places?|spans?|segments?|bits?|lines?|things?)\b");
pattern!(placeholder_re, r"(?i)\b(?:(?P<qual>{QUAL})\s+)?(?P<a>{NUM})\s+placeholders?\b");
pattern!(json_re, r"(?i)\b(?:output|return|respond|reply|answer|give|provide|print|produce)\s+(?:with\s+)?(?:only|just|nothing\s+but|exclusively|solely)\s+(?:(?:the|a|an|valid|raw|plain|pure|correct)\s+)*json\b|\bonly\s+(?:output|return|respond\s+with|reply\s+with|give|provide|print|produce)\s+(?:(?:the|a|an|valid|raw)\s+)*json\b|\b(?:respond|reply|answer)\s+(?:only\s+)?(?:in|with|using)\s+(?:(?:a|an|valid|raw|pure)\s+)*json\b|\bjson\s+only\s*(?:[.,;!)]|$)|\b(?:entire|whole|full)\s+(?:output|response|answer|reply)\s+(?:should|must|needs?\s+to|has\s+to)\s+be\s+(?:(?:wrapped|formatted|written)\s+(?:in|as)\s+)?(?:(?:valid|in)\s+)?json\b|\bformat\s+(?:your|the)\s+(?:(?:entire|whole)\s+)?(?:answer|response|reply|output)\s+as\s+(?:(?:valid|a)\s+)?json\b|\b(?:output|return|reply\s+with|respond\s+with|give)\s+(?:(?:the|a|an|valid)\s+)*json(?:\s+(?:object|array|format))?\s+(?:and\s+nothing\s+else|with\s+no\s+other\s+text|without\s+(?:any\s+)?(?:other\s+text|explanation|comments?|prose))\b|\bno\s+(?:other\s+)?(?:text|prose|explanation)\s+(?:outside|besides|other\s+than|apart\s+from)\s+(?:the\s+)?json\b|\b(?:as|in)\s+(?:(?:valid|raw|pure|plain|strict)\s+)?json\s+(?:only\b|and\s+nothing\s+else\b|with\s+no\s+other\s+text\b|without\s+(?:any\s+)?(?:other\s+text|explanation|commentary|prose|markdown)\b)");
pattern!(separator_re, r"\*[ \t]?\*[ \t]?\*(?:[ \t]?\*)*|-{3,}|_{3,}|={3,}|~{3,}|#{3,}|\+{3,}");

/// Double quotes around the answer, a `<<title>>`, a P.S., highlighted sections, placeholders
/// and JSON only.
fn find_format(req: &Request, found: &mut Vec<(usize, ConstraintKind)>) {
    for m in quoted_re().find_iter(&req.masked) {
        if req.instruction_at(m.start(), SHAPE) && quoted_tail_re().is_match(&req.masked[m.end()..]) {
            found.push((m.start(), ConstraintKind::Quoted));
        }
    }
    for m in title_re().find_iter(&req.masked) {
        if req.instruction_at(m.start(), SHAPE) {
            found.push((m.start(), ConstraintKind::Title));
        }
    }
    for m in postscript_re().find_iter(&req.masked) {
        if !req.instruction_at(m.start(), SHAPE) {
            continue;
        }
        // The marker: named after "starting with", else the one in the phrase ("add a P.P.S."),
        // else "P.S.".
        let named = ps_token_re().find(m.as_str()).map(|t| t.as_str().trim().to_string());
        let mut marker = named.unwrap_or_else(|| "P.S.".to_string());
        if let Some(lead) = marker_re().find(&req.masked[m.end()..]) {
            let at = m.end() + lead.end();
            if let Some(q) = req.quotes.iter().find(|q| q.start == at) {
                marker = req.text[q.inner.0..q.inner.1].trim().to_string();
            } else if let Some(token) = ps_token_re().find(&req.text[at..]).filter(|t| t.start() == 0) {
                marker = token.as_str().trim().to_string();
            }
        }
        found.push((m.start(), ConstraintKind::Postscript(marker)));
    }
    for cap in highlight_re().captures_iter(&req.masked) {
        let (Some(whole), Some(a)) = (cap.get(0), cap.name("a").and_then(|m| parse_count(m.as_str()))) else { continue };
        let Some(c) = req.clause_at(whole.start()) else { continue };
        let clause = req.text[c.start..c.end].to_lowercase();
        let markdown = ["markdown", "*", "bold", "italic", "asterisk", "emphasis"].iter().any(|k| clause.contains(k));
        let to_use = req.words_before(whole.start()).first().is_some_and(|w| w == "to") && req.masked[c.body..].to_ascii_lowercase().starts_with("us");
        let subject = c.subject.is_some_and(|s| s < whole.start());
        if markdown && (req.command_at(whole.start(), SHAPE, false) || ((to_use || subject) && req.instruction_at(whole.start(), SHAPE))) {
            let qual = cap.name("qual").map(|m| squash(m.as_str()));
            // "Highlight 3 sections" sets a floor; more highlighting does not break it.
            let bound = match bound_of(qual.as_deref(), a, None, None) {
                Some(Bound::Exactly(n)) if qual.is_none() => Bound::AtLeast(n),
                Some(b) => b,
                None => continue,
            };
            found.push((whole.start(), ConstraintKind::Highlights(bound)));
        }
    }
    for cap in placeholder_re().captures_iter(&req.masked) {
        let (Some(whole), Some(a)) = (cap.get(0), cap.name("a").and_then(|m| parse_count(m.as_str()))) else { continue };
        let qual = cap.name("qual").map(|m| squash(m.as_str()));
        let before = req.words_before(whole.start());
        let attached = qual.is_some() || before.first().is_some_and(|w| matches!(w.as_str(), "include" | "includes" | "contain" | "contains" | "have" | "has" | "use" | "with" | "add" | "insert" | "be" | "need"));
        let brackets = req.clause_at(whole.start()).is_some_and(|c| {
            let clause = &req.text[c.start..c.end];
            clause.to_ascii_lowercase().contains("bracket") || clause.contains('[')
        });
        if !attached || !brackets || !req.instruction_at(whole.start(), SHAPE) {
            continue;
        }
        let bound = match bound_of(qual.as_deref(), a, None, None) {
            Some(Bound::Exactly(n)) if qual.is_none() => Bound::AtLeast(n),
            Some(b) => b,
            None => continue,
        };
        found.push((whole.start(), ConstraintKind::Placeholders(bound)));
    }
    for m in json_re().find_iter(&req.masked) {
        if req.instruction_at(m.start(), SHAPE) {
            found.push((m.start(), ConstraintKind::JsonOnly));
        }
    }
}

/// The separator the request names for paragraphs, in a clause about paragraphs or right after
/// one: "separate paragraphs with ***", "write two paragraphs; separate them with ---".
fn paragraph_separator(req: &Request) -> Option<String> {
    req.clauses.iter().enumerate().find_map(|(k, c)| {
        let original = &req.text[c.start..c.end];
        let low = original.to_lowercase();
        let earlier = k.checked_sub(1).is_some_and(|j| req.text[req.clauses[j].start..req.clauses[j].end].to_lowercase().contains("paragraph"));
        let named = (low.contains("paragraph") || earlier) && ["separat", "divider", "between", "split"].iter().any(|w| low.contains(w));
        if named { separator_re().find(original).map(|m| m.as_str().trim().to_string()) } else { None }
    })
}

/// The verifiable formatting instructions a request states, in the order they appear.
/// Precision over recall: a constraint is returned only when its wording is unambiguous; the
/// module notes say what is deliberately not read.
pub fn constraints(request: &str) -> Vec<Constraint> {
    let req = Request::new(request);
    let mut found: Vec<(usize, ConstraintKind)> = Vec::new();
    find_counts(&req, &mut found);
    find_lists(&req, &mut found);
    find_case(&req, &mut found);
    find_forbidden(&req, &mut found);
    find_keywords(&req, &mut found);
    find_edges(&req, &mut found);
    find_format(&req, &mut found);
    let separator = paragraph_separator(&req);
    // A request that dictates the shape of a closing answer line ("Finish with one line of the
    // form `Answer: <value>`") has an answer in two parts, working and value. "In one word" or
    // "in two sentences" then describes one part, and counting the whole would fail answers
    // that do exactly what was asked.
    if answer_template(request) {
        found.retain(|(_, k)| !matches!(k, ConstraintKind::Words(_) | ConstraintKind::Sentences(_) | ConstraintKind::Paragraphs { .. }));
    }
    found.sort_by_key(|(pos, _)| *pos);
    let mut out: Vec<Constraint> = Vec::new();
    for (_, mut kind) in found {
        if let ConstraintKind::Paragraphs { separator: s, .. } = &mut kind {
            *s = separator.clone();
        }
        if !out.iter().any(|c| c.kind == kind) {
            out.push(Constraint::new(kind));
        }
    }
    out
}

/// Does the request dictate a template for a closing answer line?
fn answer_template(request: &str) -> bool {
    static CELL: OnceLock<Regex> = OnceLock::new();
    CELL.get_or_init(|| Regex::new(r"(?i)\b(?:of|in) the (?:form|format)\s*:?\s*[`\x22']\s*(?:final\s+)?answer\s*:").expect("template pattern"))
        .is_match(request)
}

// ---------------------------------------------------------------- measuring the answer

/// A line that opens or closes a code fence.
fn is_fence(line: &str) -> bool {
    let t = line.trim_start();
    t.starts_with("```") || t.starts_with("~~~")
}

/// The answer's lines outside code fences. An unclosed fence runs to the end.
fn prose_lines(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut fence = false;
    for line in text.lines() {
        if is_fence(line) {
            fence = !fence;
        } else if !fence {
            out.push(line);
        }
    }
    out
}

/// A horizontal rule: three or more `*`, `-` or `_` and nothing else but spaces.
fn is_rule(line: &str) -> bool {
    let t: String = line.chars().filter(|c| !c.is_whitespace()).collect();
    t.len() >= 3 && (t.chars().all(|c| c == '*') || t.chars().all(|c| c == '-') || t.chars().all(|c| c == '_'))
}

/// Words: whitespace-separated tokens with a letter or digit, outside the lines that open and
/// close code fences.
fn word_count(text: &str) -> usize {
    text.lines().filter(|l| !is_fence(l)).flat_map(str::split_whitespace).filter(|t| t.chars().any(char::is_alphanumeric)).count()
}

pattern!(line_marker_re, r"^\s*(?:[-*•+]\s+|\d{1,3}[.)]\s+|#{1,6}\s+|>\s*)+");

/// Sentences, by the rules in the module notes: list markers and heading marks removed, code
/// fences skipped, split after `.`, `!` or `?` and any closing marks, but not inside numbers or
/// after abbreviations.
fn sentence_count(text: &str) -> usize {
    let prose: String = prose_lines(text).iter().map(|l| line_marker_re().replace(l, "")).collect::<Vec<_>>().join("\n");
    let chars: Vec<(usize, char)> = prose.char_indices().collect();
    let (mut count, mut start, mut i) = (0, 0, 0);
    while i < chars.len() {
        let (pos, c) = chars[i];
        if !matches!(c, '.' | '!' | '?') {
            i += 1;
            continue;
        }
        let mut j = i + 1;
        while j < chars.len() && (matches!(chars[j].1, '.' | '!' | '?') || is_closer(chars[j].1)) {
            j += 1;
        }
        let end = chars.get(j).map_or(prose.len(), |x| x.0);
        let boundary = j == chars.len() || chars[j].1.is_whitespace();
        let abbreviation = c == '.' && j == i + 1 && is_abbreviation(token_before(&prose, pos + 1));
        if boundary && !abbreviation {
            if prose[start..end].chars().any(char::is_alphanumeric) {
                count += 1;
            }
            start = end;
        }
        i = j;
    }
    if prose[start..].chars().any(char::is_alphanumeric) {
        count += 1;
    }
    count
}

/// A line that only names what follows: a `#` heading, a `<<title>>` or a bold line without a
/// final stop.
fn is_heading(line: &str) -> bool {
    let t = line.trim();
    if t.starts_with('#') || (t.starts_with("<<") && t.ends_with(">>")) {
        return true;
    }
    let bold = (t.starts_with("**") && t.ends_with("**") && t.len() > 4) || (t.starts_with("__") && t.ends_with("__") && t.len() > 4);
    bold && !t.trim_end_matches(['*', '_']).ends_with(['.', '!', '?'])
}

/// Paragraphs: blocks split by blank lines and horizontal rules, or only by lines that hold the
/// named separator. Blocks of headings and rules alone do not count, and code fences do not split.
fn paragraph_count(text: &str, separator: Option<&str>) -> usize {
    let sep: Option<String> = separator.map(|s| s.chars().filter(|c| !c.is_whitespace()).collect());
    let mut count = 0;
    let mut content = false;
    let mut fence = false;
    for line in text.lines() {
        if is_fence(line) {
            fence = !fence;
            content = true;
            continue;
        }
        if fence {
            continue;
        }
        let squeezed: String = line.chars().filter(|c| !c.is_whitespace()).collect();
        let split = match &sep {
            Some(s) => squeezed == *s,
            None => squeezed.is_empty() || is_rule(line),
        };
        if split {
            count += usize::from(content);
            content = false;
        } else if !squeezed.is_empty() && !is_heading(line) && !is_rule(line) {
            content = true;
        }
    }
    count + usize::from(content)
}

/// List items of one kind outside code fences: (all, top level). An item is nested when it is
/// indented by two or more spaces or a tab.
fn list_counts(text: &str, item: impl Fn(&str) -> bool) -> (usize, usize) {
    let (mut all, mut top) = (0, 0);
    for line in prose_lines(text) {
        let t = line.trim_start();
        if !item(t) {
            continue;
        }
        all += 1;
        let indent = &line[..line.len() - t.len()];
        if !indent.contains('\t') && indent.chars().count() < 2 {
            top += 1;
        }
    }
    (all, top)
}

/// `- `, `* ` or `• ` and then some text, but not `**bold**` or a rule such as `* * *`.
fn is_bullet(t: &str) -> bool {
    ["- ", "* ", "• "].iter().any(|m| t.strip_prefix(m).is_some_and(|rest| !rest.trim().is_empty())) && !is_rule(t)
}

pattern!(numbered_re, r"^(?:\*\*|__)?\d{1,3}[.)](?:\*\*|__)?[ \t]+\S");

fn is_numbered(t: &str) -> bool {
    numbered_re().is_match(t)
}

/// Lower bounds count every item, upper bounds the top level, and an exact count or a range is
/// met by either.
fn list_admits(bound: Bound, all: usize, top: usize) -> bool {
    match bound {
        Bound::AtLeast(_) | Bound::MoreThan(_) => bound.admits(all),
        Bound::AtMost(_) | Bound::LessThan(_) => bound.admits(top),
        Bound::Exactly(_) | Bound::Between(..) => bound.admits(all) || bound.admits(top),
    }
}

pattern!(highlight_mark_re, r"\*\*[^*\n]*[^*\s][^*\n]*\*\*|\*[^*\s][^*\n]*\*");
pattern!(placeholder_mark_re, r"\[[^\[\]\n]*[^\[\]\s][^\[\]\n]*\]");
pattern!(title_mark_re, r"<<[^<>\n]*[^<>\s][^<>\n]*>>");

/// Highlighted sections: `*text*` or `**text**` outside code fences, after list markers.
fn highlight_count(text: &str) -> usize {
    prose_lines(text)
        .iter()
        .map(|l| {
            let t = l.trim_start();
            let t = ["- ", "* ", "• "].iter().find_map(|m| t.strip_prefix(m)).unwrap_or(t);
            highlight_mark_re().find_iter(t).count()
        })
        .sum()
}

/// Placeholders: `[text]` not followed by `(`, which would make it a markdown link.
fn placeholder_count(text: &str) -> usize {
    placeholder_mark_re().find_iter(text).filter(|m| !text[m.end()..].starts_with('(')).count()
}

/// Does a line start with the postscript marker? Compared letter by letter, so "P.S.", "PS"
/// and "P. S." all match "P.S.", but "PSA" does not. "Postscript" also matches "P.S.".
fn starts_with_marker(line: &str, marker: &str) -> bool {
    let t = line.trim_start_matches(|c: char| c.is_whitespace() || matches!(c, '>' | '*' | '_' | '#'));
    let letters: Vec<char> = marker.chars().filter(|c| c.is_alphabetic()).flat_map(char::to_lowercase).collect();
    if letters.is_empty() {
        return t.starts_with(marker.trim());
    }
    let low = t.to_lowercase();
    if letters == ['p', 's'] && (low.starts_with("postscript") || low.starts_with("post-script")) {
        return true;
    }
    let mut chars = low.chars().peekable();
    for (k, &l) in letters.iter().enumerate() {
        if chars.next() != Some(l) {
            return false;
        }
        if k + 1 < letters.len() {
            chars.next_if_eq(&'.');
            chars.next_if_eq(&' ');
        }
    }
    chars.next().is_none_or(|c| !c.is_alphanumeric())
}

/// The answer as JSON: the text, or the inside of one code fence around all of it.
fn json_body(answer: &str) -> &str {
    let t = answer.trim();
    if let Some(inner) = t.strip_prefix("```").and_then(|r| r.strip_suffix("```")) {
        let inner = match inner.find('\n') {
            Some(k) if inner[..k].trim().chars().all(|c| c.is_ascii_alphanumeric()) => &inner[k + 1..],
            _ => inner,
        };
        return inner.trim();
    }
    t
}

/// Text for matching words and phrases: lower-cased, curly quotes made straight, markdown
/// emphasis markers (`*`, `_`) dropped and whitespace collapsed.
fn plain(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut space = false;
    for c in s.chars() {
        let c = match c {
            '“' | '”' | '„' | '«' | '»' => '"',
            '‘' | '’' | '‚' => '\'',
            '*' | '_' => continue,
            c => c,
        };
        if c.is_whitespace() {
            if !space {
                out.push(' ');
            }
            space = true;
            continue;
        }
        space = false;
        out.extend(c.to_lowercase());
    }
    out
}

/// How often `needle` occurs in `haystack` on word boundaries; both already [`plain`].
fn occurrences(haystack: &str, needle: &str) -> usize {
    let needle = needle.trim();
    if needle.is_empty() {
        return 0;
    }
    let edge_before = needle.starts_with(char::is_alphanumeric);
    let edge_after = needle.ends_with(char::is_alphanumeric);
    let mut n = 0;
    let mut from = 0;
    while let Some(k) = haystack[from..].find(needle) {
        let s = from + k;
        let e = s + needle.len();
        let before = !edge_before || haystack[..s].chars().next_back().is_none_or(|c| !c.is_alphanumeric());
        let after = !edge_after || haystack[e..].chars().next().is_none_or(|c| !c.is_alphanumeric());
        if before && after {
            n += 1;
            from = e;
        } else {
            from = s + haystack[s..].chars().next().map_or(1, char::len_utf8);
        }
    }
    n
}

fn is_quote(c: char) -> bool {
    matches!(c, '"' | '\'')
}

pattern!(heading_mark_re, r"^(?:#{1,6}|>)\s+");

/// Does the answer start with the phrase? Leading whitespace, quotes and a heading mark are
/// skipped, and the phrase must end on a word boundary ("Yes" does not start "Yesterday").
fn starts_with_phrase(answer: &str, phrase: &str) -> bool {
    let x = plain(phrase);
    let x = x.trim_matches(|c: char| c.is_whitespace() || is_quote(c));
    if x.is_empty() {
        return true;
    }
    let a = plain(answer);
    let a = a.trim_start_matches(|c: char| c.is_whitespace() || is_quote(c));
    let stripped = heading_mark_re().find(a).map_or(a, |m| a[m.end()..].trim_start_matches(|c: char| c.is_whitespace() || is_quote(c)));
    [a, stripped].iter().any(|a| a.starts_with(x) && (!x.ends_with(char::is_alphanumeric) || a[x.len()..].chars().next().is_none_or(|c| !c.is_alphanumeric())))
}

/// Does the answer end with the phrase? Trailing whitespace and closing quotes are trimmed,
/// and a final period is ignored when the phrase has none.
fn ends_with_phrase(answer: &str, phrase: &str) -> bool {
    let x = plain(phrase);
    let x = x.trim_matches(|c: char| c.is_whitespace() || is_quote(c));
    if x.is_empty() {
        return true;
    }
    let a = plain(answer);
    let trim = |s: &str| s.trim_end_matches(|c: char| c.is_whitespace() || is_quote(c)).len();
    let mut a = &a[..trim(&a)];
    if !x.ends_with('.')
        && let Some(rest) = a.strip_suffix('.')
    {
        a = &rest[..trim(rest)];
    }
    a.ends_with(x) && (!x.starts_with(char::is_alphanumeric) || a[..a.len() - x.len()].chars().next_back().is_none_or(|c| !c.is_alphanumeric()))
}

/// "once", "twice", "5 times".
fn times(n: usize) -> String {
    match n {
        1 => "once".into(),
        2 => "twice".into(),
        n => format!("{n} times"),
    }
}

/// Up to three words of the answer that break a case rule, quoted and joined.
fn examples(answer: &str, bad: impl Fn(char) -> bool) -> String {
    let words: Vec<String> = answer
        .split_whitespace()
        .map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()))
        .filter(|w| w.chars().any(&bad))
        .take(3)
        .map(|w| format!("\"{w}\""))
        .collect();
    words.join(", ")
}

/// The answer's first or last few words, for a detail.
fn edge_words(answer: &str, first: bool) -> String {
    let words: Vec<&str> = answer.split_whitespace().collect();
    let n = words.len().min(6);
    if first {
        let more = if words.len() > n { " ..." } else { "" };
        format!("{}{more}", words[..n].join(" "))
    } else {
        let more = if words.len() > n { "... " } else { "" };
        format!("{more}{}", words[words.len() - n..].join(" "))
    }
}

/// "the answer has 62 words; the request asked for at most 50".
fn count_detail(n: usize, unit: &str, bound: Bound) -> String {
    format!("the answer has {n} {}; the request asked for {}", noun(unit, n), bound.phrase())
}

/// The constraints the answer breaks, each with a sentence that says how. Counts follow the
/// rules in the module notes.
pub fn check(answer: &str, constraints: &[Constraint]) -> Vec<Violation> {
    constraints.iter().filter_map(|c| violation(answer, &c.kind).map(|detail| Violation { constraint: c.text.clone(), detail })).collect()
}

/// How the answer breaks one constraint, if it does.
fn violation(answer: &str, kind: &ConstraintKind) -> Option<String> {
    use ConstraintKind as K;
    let fail = |ok: bool, detail: String| (!ok).then_some(detail);
    match kind {
        K::Words(b) => {
            let n = word_count(answer);
            fail(b.admits(n), count_detail(n, "word", *b))
        }
        K::Sentences(b) => {
            let n = sentence_count(answer);
            fail(b.admits(n), count_detail(n, "sentence", *b))
        }
        K::Paragraphs { bound, separator } => {
            let n = paragraph_count(answer, separator.as_deref());
            let detail = match separator {
                Some(s) => format!("the answer has {n} {} separated by {s}; the request asked for {}", noun("paragraph", n), bound.phrase()),
                None => count_detail(n, "paragraph", *bound),
            };
            fail(bound.admits(n), detail)
        }
        K::Bullets(b) | K::NumberedItems(b) => {
            let (unit, (all, top)) = match kind {
                K::Bullets(_) => ("bullet point", list_counts(answer, is_bullet)),
                _ => ("numbered item", list_counts(answer, is_numbered)),
            };
            let detail = if all == top {
                count_detail(all, unit, *b)
            } else {
                format!("the answer has {all} {}, {top} of them at the top level; the request asked for {}", noun(unit, all), b.phrase())
            };
            fail(list_admits(*b, all, top), detail)
        }
        K::Lowercase => {
            let bad = examples(answer, char::is_uppercase);
            fail(bad.is_empty(), format!("the answer has capital letters, as in {bad}; the request asked for lowercase letters only"))
        }
        K::Uppercase => {
            let bad = examples(answer, char::is_lowercase);
            fail(bad.is_empty(), format!("the answer has lowercase letters, as in {bad}; the request asked for capital letters only"))
        }
        K::ForbiddenWord(w) => {
            let n = occurrences(&plain(answer), &plain(w));
            fail(n == 0, format!("the answer uses \"{w}\" {}; the request asked not to use it", times(n)))
        }
        K::ForbiddenLetter(l) => {
            let n = answer.chars().filter(|c| c.to_lowercase().eq(l.to_lowercase())).count();
            let bad = examples(answer, |c| c.to_lowercase().eq(l.to_lowercase()));
            fail(n == 0, format!("the answer uses the letter {l} {}, as in {bad}; the request asked not to use it", times(n)))
        }
        K::NoCommas => {
            let n = answer.chars().filter(|c| matches!(c, ',' | '，')).count();
            fail(n == 0, format!("the answer has {n} {}; the request asked for none", noun("comma", n)))
        }
        K::Keyword { word, bound } => {
            let n = occurrences(&plain(answer), &plain(word));
            let detail = match (n, bound) {
                (0, Bound::AtLeast(1)) => format!("the answer does not include \"{word}\"; the request asked for it"),
                (0, _) => format!("the answer does not include \"{word}\"; the request asked for it {}", bound.times()),
                _ => format!("the answer uses \"{word}\" {}; the request asked for it {}", times(n), bound.times()),
            };
            fail(bound.admits(n), detail)
        }
        K::StartsWith(x) => fail(starts_with_phrase(answer, x), format!("the answer starts with \"{}\"; the request asked for it to start with \"{x}\"", edge_words(answer, true))),
        K::EndsWith(x) => fail(ends_with_phrase(answer, x), format!("the answer ends with \"{}\"; the request asked for it to end with \"{x}\"", edge_words(answer, false))),
        K::Quoted => {
            let t = answer.trim();
            let ok = t.chars().count() >= 2 && t.starts_with(['"', '“']) && t.ends_with(['"', '”']);
            fail(ok, "the answer is not wrapped in double quotation marks; the request asked for the whole answer inside them".into())
        }
        K::Title => fail(title_mark_re().is_match(answer), "the answer has no title in double angular brackets; the request asked for one, like <<title>>".into()),
        K::Postscript(m) => fail(prose_lines(answer).iter().any(|l| starts_with_marker(l, m)), format!("the answer has no line starting with {m}; the request asked for a postscript")),
        K::Highlights(b) => {
            let n = highlight_count(answer);
            fail(b.admits(n), format!("the answer has {n} {} highlighted with markdown; the request asked for {}", noun("section", n), b.phrase()))
        }
        K::Placeholders(b) => {
            let n = placeholder_count(answer);
            fail(b.admits(n), format!("the answer has {n} {} in square brackets; the request asked for {}", noun("placeholder", n), b.phrase()))
        }
        K::JsonOnly => {
            let body = json_body(answer);
            match serde_json::from_str::<serde_json::Value>(body) {
                Ok(_) => None,
                Err(_) if super::grade::extract_json(answer).is_some() => Some("the answer has text outside the JSON; the request asked for JSON only".into()),
                Err(e) => Some(format!("the answer is not valid JSON ({e}); the request asked for JSON only")),
            }
        }
    }
}

/// A repair request for the model: every violation, then a request for the complete corrected
/// answer. Empty when there is nothing to repair.
pub fn feedback(violations: &[Violation]) -> String {
    if violations.is_empty() {
        return String::new();
    }
    let what = if violations.len() == 1 { "an instruction" } else { "some instructions" };
    let mut out = format!("Your answer breaks {what} in the request:\n");
    for v in violations {
        out.push_str(&format!("- {}.\n", v.detail));
    }
    out.push_str("Rewrite it so that it follows every instruction in the request, keeping what was already right, and reply with the complete corrected answer only.");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_give_way_to_an_answer_line_template() {
        // The count describes the value on the answer line, not the whole reply.
        let asked = "In one word, what is the first name of the detective?\n\nFinish with one line of the form `Answer: <value>`.";
        assert!(constraints(asked).is_empty(), "{:?}", constraints(asked));
        // Other requirements still hold.
        let lower = "Reply in all lowercase letters. Finish with one line of the form `Answer: <value>`.";
        assert_eq!(constraints(lower).len(), 1);
        assert!(!answer_template("Write one sentence of exactly nine words."));
    }
    use ConstraintKind as K;

    fn kinds(request: &str) -> Vec<ConstraintKind> {
        constraints(request).into_iter().map(|c| c.kind).collect()
    }

    /// The request states exactly these constraints, in this order.
    #[track_caller]
    fn reads(request: &str, expected: &[ConstraintKind]) {
        assert_eq!(kinds(request), expected, "request: {request}");
    }

    /// The request states no constraint.
    #[track_caller]
    fn reads_none(request: &str) {
        assert_eq!(kinds(request), Vec::<ConstraintKind>::new(), "request: {request}");
    }

    fn passes(answer: &str, kind: ConstraintKind) -> bool {
        check(answer, &[Constraint::new(kind)]).is_empty()
    }

    fn detail(answer: &str, kind: ConstraintKind) -> String {
        check(answer, &[Constraint::new(kind)]).into_iter().map(|v| v.detail).collect::<Vec<_>>().join(" | ")
    }

    fn keyword(word: &str, bound: Bound) -> ConstraintKind {
        K::Keyword { word: word.into(), bound }
    }

    fn paragraphs(n: usize, separator: Option<&str>) -> ConstraintKind {
        K::Paragraphs { bound: Bound::Exactly(n), separator: separator.map(String::from) }
    }


    #[test]
    fn reads_word_limits() {
        reads("Answer in at most 50 words.", &[K::Words(Bound::AtMost(50))]);
        reads("Explain inflation in no more than 80 words.", &[K::Words(Bound::AtMost(80))]);
        reads("Keep your response under 100 words.", &[K::Words(Bound::LessThan(100))]);
        reads("Your answer should be fewer than 30 words.", &[K::Words(Bound::LessThan(30))]);
        reads("Write at least 300 words about the ocean.", &[K::Words(Bound::AtLeast(300))]);
        reads("Write between 100 and 150 words about tea.", &[K::Words(Bound::Between(100, 150))]);
        reads("Describe Paris in exactly three words.", &[K::Words(Bound::Exactly(3))]);
        reads("What is DNA? Answer in 40 words or less.", &[K::Words(Bound::AtMost(40))]);
        reads("Word limit: 200.", &[K::Words(Bound::AtMost(200))]);
    }

    #[test]
    fn reads_sentence_and_paragraph_counts() {
        reads("Explain photosynthesis in one sentence.", &[K::Sentences(Bound::Exactly(1))]);
        reads("Respond in a single sentence.", &[K::Sentences(Bound::Exactly(1))]);
        reads("In two sentences, what is gravity?", &[K::Sentences(Bound::Exactly(2))]);
        reads("Your answer must be at most 3 sentences long.", &[K::Sentences(Bound::AtMost(3))]);
        reads("Limit your reply to 4 sentences.", &[K::Sentences(Bound::AtMost(4))]);
        reads("Write exactly 3 paragraphs about bees.", &[paragraphs(3, None)]);
        reads("Write a 3-paragraph essay on climate change.", &[paragraphs(3, None)]);
        reads("There should be 2 paragraphs.", &[paragraphs(2, None)]);
        reads("Your essay should have 4 paragraphs. Separate paragraphs with the markdown divider: ***", &[paragraphs(4, Some("***"))]);
        reads("In 1969, Apollo 11 landed on the moon. Write 2 paragraphs about it.", &[paragraphs(2, None)]);
    }

    #[test]
    fn reads_bullet_and_numbered_counts() {
        reads("Give me exactly 4 bullet points on fire safety.", &[K::Bullets(Bound::Exactly(4))]);
        reads("Use at least 3 bullet points.", &[K::Bullets(Bound::AtLeast(3))]);
        reads("Your answer must contain exactly 5 bullets.", &[K::Bullets(Bound::Exactly(5))]);
        reads("Provide a bulleted list of 5 tips for sleeping well.", &[K::Bullets(Bound::Exactly(5))]);
        reads("Your answer must contain exactly 3 bullet points. Use the markdown bullet points such as:\n* This is point 1.", &[K::Bullets(Bound::Exactly(3))]);
        reads("Give 4 numbered steps for making tea.", &[K::NumberedItems(Bound::Exactly(4))]);
        reads("Explain the process as exactly 5 numbered items.", &[K::NumberedItems(Bound::Exactly(5))]);
        reads("Write a numbered list of 6 steps to change a tyre.", &[K::NumberedItems(Bound::Exactly(6))]);
    }

    #[test]
    fn reads_case_rules() {
        reads("Respond in all lowercase letters.", &[K::Lowercase]);
        reads("Could you answer in all lowercase letters?", &[K::Lowercase]);
        reads("Your entire response should be in English, and in all capital letters.", &[K::Uppercase]);
        reads("Answer in ALL CAPS.", &[K::Uppercase]);
        reads("Write a short poem. No capital letters are allowed.", &[K::Lowercase]);
        reads("Please use only lowercase letters.", &[K::Lowercase]);
        reads("Do not use any capital letters.", &[K::Lowercase]);
        reads("Write it without using any capital letters.", &[K::Lowercase]);
    }

    #[test]
    fn reads_forbidden_words_letters_and_commas() {
        reads("Do not use the word 'very'.", &[K::ForbiddenWord("very".into())]);
        reads("Avoid the words \"basically\" and \"literally\".", &[K::ForbiddenWord("basically".into()), K::ForbiddenWord("literally".into())]);
        reads("Write a poem without using the word love.", &[K::ForbiddenWord("love".into())]);
        reads("The word 'actually' should not appear in your answer.", &[K::ForbiddenWord("actually".into())]);
        reads("Without using the letter e, describe a cat.", &[K::ForbiddenLetter('e')]);
        reads("Answer in exactly two sentences and do not use the letter q anywhere.", &[K::Sentences(Bound::Exactly(2)), K::ForbiddenLetter('q')]);
        reads("Do not use any commas in your response.", &[K::NoCommas]);
        reads("In your entire response, refrain from the use of any commas.", &[K::NoCommas]);
        reads("No commas.", &[K::NoCommas]);
    }

    #[test]
    fn reads_required_words() {
        reads("Include the keywords 'river' and 'stone'.", &[keyword("river", Bound::AtLeast(1)), keyword("stone", Bound::AtLeast(1))]);
        reads("Use the keyword innovation in your answer.", &[keyword("innovation", Bound::AtLeast(1))]);
        reads("Include the words cat and dog in your story.", &[keyword("cat", Bound::AtLeast(1)), keyword("dog", Bound::AtLeast(1))]);
        reads("Mention 'Paris' at least 3 times.", &[keyword("Paris", Bound::AtLeast(3))]);
        reads("Make sure the word 'moon' appears at least twice.", &[keyword("moon", Bound::AtLeast(2))]);
        reads(
            "Write one sentence of exactly nine words that contains the word \"bicycle\" and ends with an exclamation mark. Output only that sentence.",
            &[K::Sentences(Bound::Exactly(1)), K::Words(Bound::Exactly(9)), keyword("bicycle", Bound::AtLeast(1)), K::EndsWith("!".into())],
        );
    }

    #[test]
    fn reads_start_and_end_phrases() {
        reads("Start your answer with 'Dear Sam'.", &[K::StartsWith("Dear Sam".into())]);
        reads("Begin your response with the word Yes.", &[K::StartsWith("Yes".into())]);
        reads("End your response with the exact phrase \"Any other questions?\"", &[K::EndsWith("Any other questions?".into())]);
        reads(
            "Finish your response with this exact phrase Is there anything else I can help with?. No other words should follow this phrase.",
            &[K::EndsWith("Is there anything else I can help with?".into())],
        );
        reads("Your answer must end with 'Peace.'", &[K::EndsWith("Peace.".into())]);
        reads("Explain tides, and end with a question mark.", &[K::EndsWith("?".into())]);
    }

    #[test]
    fn reads_wrapping_and_format() {
        reads("Wrap your entire response with double quotation marks.", &[K::Quoted]);
        reads("Your answer must contain a title, wrapped in double angular brackets, such as <<poem of joy>>.", &[K::Title]);
        reads("At the end of your response, please explicitly add a postscript starting with P.P.S", &[K::Postscript("P.P.S".into())]);
        reads("Write a note to my neighbour and add a P.S. about the fence.", &[K::Postscript("P.S.".into())]);
        reads("Highlight at least 2 sections in your answer with markdown, i.e. *highlighted section*.", &[K::Highlights(Bound::AtLeast(2))]);
        reads("The response must contain at least 3 placeholders represented by square brackets, such as [address].", &[K::Placeholders(Bound::AtLeast(3))]);
        reads("List three fruits. Output only JSON.", &[K::JsonOnly]);
        reads("Your entire output should be wrapped in JSON format.", &[K::JsonOnly]);
    }

    #[test]
    fn reads_instructions_around_the_request() {
        reads("Answer the following question in under 50 words: what is love?", &[K::Words(Bound::LessThan(50))]);
        reads("Answer in one word: is Paris in France?", &[K::Words(Bound::Exactly(1))]);
        reads("Write me a bio. It should be under 100 words.", &[K::Words(Bound::LessThan(100))]);
        reads("Make your answer at least 10 sentences long.", &[K::Sentences(Bound::AtLeast(10))]);
        reads("Give me a 2-sentence summary of the plot.", &[K::Sentences(Bound::Exactly(2))]);
        reads("Answer in 2-3 sentences.", &[K::Sentences(Bound::Between(2, 3))]);
        reads("Write a tweet in under 20 words, all lowercase, and end it with 'lol'.", &[K::Words(Bound::LessThan(20)), K::Lowercase, K::EndsWith("lol".into())]);
        reads("Write two paragraphs about tea; separate them with ***.", &[paragraphs(2, Some("***"))]);
        reads("Write a short story that begins with 'It was a dark and stormy night'.", &[K::StartsWith("It was a dark and stormy night".into())]);
        reads("Use the word 'very' at most twice.", &[keyword("very", Bound::AtMost(2))]);
        reads("Explain why the sky is blue, and answer with at most 20 words.", &[K::Words(Bound::AtMost(20))]);
        reads("Return the result as valid JSON with no other text.", &[K::JsonOnly]);
        reads(
            "Write a product description for a mug, with a title in double angular brackets like <<Mug>>, and add a P.S. at the end.",
            &[K::Title, K::Postscript("P.S.".into())],
        );
    }

    #[test]
    fn content_is_not_a_constraint() {
        reads_none("Tell me about a man who walked exactly 5 miles.");
        reads_none("List the 3 largest cities in Europe.");
        reads_none("Explain why the word 'set' has many meanings.");
        reads_none("How did the allies end the war?");
        reads_none("Help me end the war between my kids.");
        reads_none("How do I start a business?");
        reads_none("I want to start a business selling candles.");
        reads_none("The letter e is the most common letter in English. Why?");
        reads_none("Write a sentence about cats.");
        reads_none("Summarize the 3 paragraphs below.");
        reads_none("My essay is at least 500 words long. Can you proofread it?");
        reads_none("Translate this 100-word paragraph into French.");
        reads_none("In 1969, Apollo 11 landed on the moon. Who flew it?");
        reads_none("Write a 500-word essay on trust.");
        reads_none("Write about 100 words on tea.");
        reads_none("Summarize this article, which has more than 1000 words.");
        reads_none("Write a story with a two-word title.");
        reads_none("Explain what a 5-paragraph essay is.");
        reads_none("Explain how to write 3 paragraphs.");
        reads_none("Help me write a speech. My teacher said it must be at least 500 words.");
        reads_none("Explain the rule: never use the word 'ain't' in formal writing.");
        reads_none("Don't use the word 'like' too much.");
        reads_none("Answer briefly: should essays have at least 5 paragraphs?");
        reads_none("Make a list of 10 words that start with 'qu'.");
    }

    #[test]
    fn questions_conditions_parts_and_quotes_are_not_constraints() {
        reads_none("How do you write it in lowercase letters?");
        reads_none("What does sigma look like, and can you write it in lowercase letters?");
        reads_none("Explain why some people type in all caps.");
        reads_none("Explain why German nouns are written with capital letters.");
        reads_none("Find a word with no capital letters.");
        reads_none("List words that have no capital letters.");
        reads_none("Highlight all lowercase words in this text.");
        reads_none("Describe each planet in one sentence.");
        reads_none("Give two sentences per item.");
        reads_none("If your answer has more than 3 paragraphs, add headings.");
        reads_none("Translate 'Do not use the word very' into French.");
        reads_none("What does \"in 3 sentences\" mean?");
        reads_none("Explain how to add a P.S. to a letter.");
        reads_none("Should I end my speech with a joke?");
        reads_none("Start with the basics: what is an atom?");
    }

    #[test]
    fn requests_for_code_keep_their_numbers() {
        reads_none("Write a Python function that returns the first 5 words of a string.");
        reads_none("Write a regex that matches strings that start with 'abc'.");
        reads_none("Write an API endpoint that should return only JSON.");
        reads_none("Find all words that start with 'th' in this text.");
    }

    #[test]
    fn counts_by_the_documented_rules() {
        assert_eq!(word_count("- one\n- two **three**\n# Title\n> quote"), 5);
        assert_eq!(word_count("```python\nprint(1)\n```"), 1);
        assert_eq!(word_count("It costs 3.5 dollars — really."), 5);
        assert_eq!(sentence_count("Dr. Smith paid 3.5 million, e.g. for land. It worked! Did it?"), 3);
        assert_eq!(sentence_count("1. First step.\n2. Second step.\n- Third, no stop"), 3);
        assert_eq!(sentence_count("**Done.** \"Next,\" she said. Then: go?!"), 3);
        assert_eq!(sentence_count("Prose.\n```\nNot. Counted. Here.\n```"), 1);
        assert_eq!(paragraph_count("One.\n\nTwo.\n\n\nThree.", None), 3);
        assert_eq!(paragraph_count("# Heading\n\nOne.\n\n**Part two**\n\nTwo.", None), 2);
        assert_eq!(paragraph_count("One.\n\n---\n\nTwo.", None), 2);
        assert_eq!(paragraph_count("One.\n***\nTwo.\n* * *\nThree.", Some("***")), 3);
        assert_eq!(paragraph_count("One.\n\nStill one.\n***\nTwo.", Some("***")), 2);
        assert_eq!(paragraph_count("Intro.\n\n```\nx = 1\n\ny = 2\n```", None), 2);
        assert_eq!(list_counts("- a\n- b\n* c\n• d\n**bold** line\n* * *\n```\n- code\n```", is_bullet), (4, 4));
        assert_eq!(list_counts("- a\n  - a1\n  - a2\n- b", is_bullet), (4, 2));
        assert_eq!(list_counts("1. a\n2) b\n**3.** c\n10. d\n1.5 is a number", is_numbered), (4, 4));
    }

    #[test]
    fn checks_lengths_and_lists() {
        assert!(passes("One two three.", K::Words(Bound::AtMost(3))));
        assert_eq!(detail("one two three four", K::Words(Bound::AtMost(3))), "the answer has 4 words; the request asked for at most 3");
        assert!(passes("Sun rises. Birds sing.  \n", K::Sentences(Bound::Exactly(2))));
        assert_eq!(detail("Sun rises. Birds sing. Day begins.", K::Sentences(Bound::AtMost(2))), "the answer has 3 sentences; the request asked for at most 2");
        assert!(passes("A.\n\nB.\n\nC.", paragraphs(3, None)));
        assert!(!passes("A.\n\nB.", paragraphs(3, None)));
        assert_eq!(detail("A.\n\nB.", paragraphs(2, Some("***"))), "the answer has 1 paragraph separated by ***; the request asked for exactly 2");
        let bullets = "Tips:\n- Sleep\n- Eat\n- Walk\n\n```\n- not a bullet\n- nor this\n```";
        assert!(passes(bullets, K::Bullets(Bound::Exactly(3))));
        assert!(!passes(bullets, K::Bullets(Bound::AtLeast(4))));
        let nested = "- a\n  - a1\n- b";
        assert!(passes(nested, K::Bullets(Bound::AtMost(2))));
        assert!(passes(nested, K::Bullets(Bound::Exactly(3))));
        assert_eq!(detail(nested, K::Bullets(Bound::Exactly(4))), "the answer has 3 bullet points, 2 of them at the top level; the request asked for exactly 4");
        assert!(passes("1. Boil water.\n2. Add tea.\n3) Wait.", K::NumberedItems(Bound::Exactly(3))));
        assert!(!passes("1. Boil water.\n2. Add tea.", K::NumberedItems(Bound::Exactly(3))));
    }

    #[test]
    fn checks_case_and_forbidden_text() {
        assert!(passes("hello world, 42 times", K::Lowercase));
        assert_eq!(detail("Hello from Paris", K::Lowercase), "the answer has capital letters, as in \"Hello\", \"Paris\"; the request asked for lowercase letters only");
        assert!(passes("HELLO, WORLD! 42", K::Uppercase));
        assert!(!passes("HELLO world", K::Uppercase));
        assert!(!passes("It is Very good.", K::ForbiddenWord("very".into())));
        assert!(passes("Everything is fine.", K::ForbiddenWord("very".into())));
        assert_eq!(detail("Very, *very* good.", K::ForbiddenWord("very".into())), "the answer uses \"very\" twice; the request asked not to use it");
        assert!(!passes("At the end of the day, we won.", K::ForbiddenWord("end of the day".into())));
        assert!(passes("A cat sat on a mat.", K::ForbiddenLetter('e')));
        assert_eq!(detail("The cat", K::ForbiddenLetter('e')), "the answer uses the letter e once, as in \"The\"; the request asked not to use it");
        assert_eq!(detail("Red, green, blue", K::NoCommas), "the answer has 2 commas; the request asked for none");
        assert!(passes("Red and green", K::NoCommas));
    }

    #[test]
    fn checks_required_words_and_edges() {
        let bicycle = keyword("bicycle", Bound::AtLeast(1));
        assert!(passes("I rode my **Bicycle** home!", bicycle.clone()));
        assert_eq!(detail("I rode my bike home!", bicycle), "the answer does not include \"bicycle\"; the request asked for it");
        assert_eq!(detail("Paris is big. Paris is old.", keyword("Paris", Bound::AtLeast(3))), "the answer uses \"Paris\" twice; the request asked for it at least 3 times");
        let start = K::StartsWith("Dear Sam".into());
        assert!(passes("  “Dear Sam,” I wrote.", start.clone()));
        assert!(passes("**Dear Sam**, thanks.", start.clone()));
        assert_eq!(detail("Hi Sam, thanks.", start), "the answer starts with \"Hi Sam, thanks.\"; the request asked for it to start with \"Dear Sam\"");
        assert!(!passes("Yesterday was fine.", K::StartsWith("Yes".into())));
        let end = K::EndsWith("Any other questions?".into());
        assert!(passes("That is all.\n\nAny other questions?  \n", end.clone()));
        assert!(passes("That is all. *Any other questions?*", end.clone()));
        assert!(!passes("Any other questions? Just ask.", end));
        assert!(passes("He said “see you soon.”", K::EndsWith("See you soon".into())));
        assert!(!passes("Go in peace", K::EndsWith("Peace.".into())));
        assert!(passes("Go in peace.", K::EndsWith("peace".into())));
        assert!(!passes("Wow.", K::EndsWith("!".into())));
        assert!(passes("What a day!", K::EndsWith("!".into())));
    }

    #[test]
    fn checks_wrapping_and_format() {
        assert!(passes("\"Hello there.\"", K::Quoted));
        assert!(passes("“Hello there.”\n", K::Quoted));
        assert!(!passes("Hello \"there\"", K::Quoted));
        assert!(passes("<<Ode to Rain>>\nDrops fall.", K::Title));
        assert!(!passes("Ode to Rain\nDrops fall.", K::Title));
        let ps = K::Postscript("P.S.".into());
        assert!(passes("See you soon.\n\nP.S. Bring snacks.", ps.clone()));
        assert!(passes("See you soon.\nPS: bring snacks.", ps.clone()));
        assert!(!passes("See you soon.\nPSA: bring snacks.", ps.clone()));
        assert!(!passes("See you soon.\nP.P.S. Bring snacks.", ps));
        assert!(passes("Bye.\nP.P.S. One more thing.", K::Postscript("P.P.S".into())));
        let highlights = K::Highlights(Bound::AtLeast(2));
        assert!(passes("Use *fresh* basil and **good** oil.", highlights.clone()));
        assert!(!passes("* fresh basil\n* good oil", highlights.clone()));
        assert!(!passes("```\n*a* *b*\n```", highlights));
        let placeholders = K::Placeholders(Bound::AtLeast(2));
        assert!(passes("Send it to [name] at [address].", placeholders.clone()));
        assert!(!passes("See [the docs](https://example.com) or [name].", placeholders));
        assert!(passes("{\"fruits\": [\"apple\", \"pear\"]}", K::JsonOnly));
        assert!(passes("```json\n{\"a\": 1}\n```", K::JsonOnly));
        assert_eq!(detail("Here it is: {\"a\": 1}", K::JsonOnly), "the answer has text outside the JSON; the request asked for JSON only");
        assert!(detail("{\"a\": }", K::JsonOnly).starts_with("the answer is not valid JSON"));
    }

    #[test]
    fn round_trip_reports_the_two_broken_instructions() {
        let request = "Write a short poem about autumn in all lowercase letters. Use exactly four sentences and do not use the word 'leaf'.";
        let found = constraints(request);
        let found_kinds: Vec<ConstraintKind> = found.iter().map(|c| c.kind.clone()).collect();
        assert_eq!(found_kinds, vec![K::Lowercase, K::Sentences(Bound::Exactly(4)), K::ForbiddenWord("leaf".into())]);
        let answer = "The trees turn gold. A leaf falls slowly. wind hums low. the year rests.";
        let violations = check(answer, &found);
        assert_eq!(violations.len(), 2);
        assert_eq!(violations[0].constraint, "only lowercase letters");
        assert_eq!(violations[0].detail, "the answer has capital letters, as in \"The\", \"A\"; the request asked for lowercase letters only");
        assert_eq!(violations[1].constraint, "without the word \"leaf\"");
        assert_eq!(violations[1].detail, "the answer uses \"leaf\" once; the request asked not to use it");
        let text = feedback(&violations);
        assert!(text.starts_with("Your answer breaks some instructions in the request:\n- the answer has capital letters"));
        assert!(text.contains("\n- the answer uses \"leaf\" once; the request asked not to use it.\n"));
        assert!(text.ends_with("reply with the complete corrected answer only."));
        assert!(check("the trees turn gold. the wind hums low. the light grows thin. the year rests.", &found).is_empty());
    }

    #[test]
    fn handles_empty_and_non_ascii_text() {
        reads_none("");
        reads_none("¿Qué es «la vida»? — “Écris-le en minuscules”, s’il te plaît… 😀");
        reads("Résume «le texte» en 2 phrases. Answer in at most 30 words, please 😀.", &[K::Words(Bound::AtMost(30))]);
        assert_eq!(detail("", K::Words(Bound::AtLeast(1))), "the answer has 0 words; the request asked for at least 1");
        assert!(passes("Ünïcödé façade — naïve café.", K::Words(Bound::Exactly(4))));
        assert!(!passes("Élan vital", K::Lowercase));
    }

    #[test]
    fn describes_and_serializes_constraints() {
        assert_eq!(feedback(&[]), "");
        let words = Constraint::new(K::Words(Bound::AtMost(50)));
        assert_eq!(words.text, "at most 50 words");
        assert_eq!(serde_json::to_value(&words).unwrap(), serde_json::json!({"kind": {"words": {"at_most": 50}}, "text": "at most 50 words"}));
        assert_eq!(Constraint::new(paragraphs(3, Some("***"))).text, "exactly 3 paragraphs separated by ***");
        assert_eq!(Constraint::new(K::Sentences(Bound::Exactly(1))).text, "exactly 1 sentence");
        assert_eq!(Constraint::new(keyword("moon", Bound::AtLeast(2))).text, "uses \"moon\" at least twice");
    }
}
