//! What kind of request is this?
//!
//! Classification is done with transparent rules rather than a model call: it costs
//! microseconds, works identically on every device, and every decision can be explained on
//! the route card ("has code", "asks for a fix"). The kind decides which checks apply and
//! which measured competence figures the planner looks up.

use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskKind {
    /// Everyday conversation and follow-ups.
    Chat,
    /// Multi-step reasoning and logic.
    Reason,
    /// Calculation and quantitative word problems.
    Math,
    /// Writing or explaining code.
    Code,
    /// Finding and fixing a defect in given code.
    Debug,
    /// Output with strict formatting rules.
    Instruct,
    /// Structured data out of text (JSON).
    Extract,
    /// Questions answered from supplied documents.
    Grounded,
    /// Condensing supplied text.
    Summarize,
    /// Open-ended writing and ideation.
    Create,
    /// Recall of facts about the world, with nothing supplied to check against.
    Factual,
    /// The caller supplied its own tools; the model decides which to call.
    Tools,
}

impl TaskKind {
    pub const ALL: [TaskKind; 12] = [
        TaskKind::Chat,
        TaskKind::Reason,
        TaskKind::Math,
        TaskKind::Code,
        TaskKind::Debug,
        TaskKind::Instruct,
        TaskKind::Extract,
        TaskKind::Grounded,
        TaskKind::Summarize,
        TaskKind::Create,
        TaskKind::Factual,
        TaskKind::Tools,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            TaskKind::Chat => "chat",
            TaskKind::Reason => "reason",
            TaskKind::Math => "math",
            TaskKind::Code => "code",
            TaskKind::Debug => "debug",
            TaskKind::Instruct => "instruct",
            TaskKind::Extract => "extract",
            TaskKind::Grounded => "grounded",
            TaskKind::Summarize => "summarize",
            TaskKind::Create => "create",
            TaskKind::Factual => "factual",
            TaskKind::Tools => "tools",
        }
    }

    pub fn parse(s: &str) -> Option<TaskKind> {
        TaskKind::ALL.into_iter().find(|k| k.as_str() == s)
    }

    /// Words for the route card.
    pub fn label(self) -> &'static str {
        match self {
            TaskKind::Chat => "conversation",
            TaskKind::Reason => "reasoning",
            TaskKind::Math => "calculation",
            TaskKind::Code => "writing code",
            TaskKind::Debug => "fixing code",
            TaskKind::Instruct => "strict formatting",
            TaskKind::Extract => "structured extraction",
            TaskKind::Grounded => "question about your documents",
            TaskKind::Summarize => "summary",
            TaskKind::Create => "creative writing",
            TaskKind::Factual => "factual recall",
            TaskKind::Tools => "tool use",
        }
    }

    /// Typical answer length in tokens, used for time estimates before anything is measured.
    pub fn typical_output_tokens(self) -> u32 {
        match self {
            TaskKind::Chat => 160,
            TaskKind::Reason => 260,
            TaskKind::Math => 220,
            TaskKind::Code => 420,
            TaskKind::Debug => 320,
            TaskKind::Instruct => 80,
            TaskKind::Extract => 120,
            TaskKind::Grounded => 140,
            TaskKind::Summarize => 220,
            TaskKind::Create => 420,
            TaskKind::Factual => 110,
            TaskKind::Tools => 60,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Difficulty {
    Low,
    Medium,
    High,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Classification {
    pub kind: TaskKind,
    pub difficulty: Difficulty,
    /// Human-readable reasons, in the order they were noticed.
    pub signals: Vec<String>,
    /// The request asks for JSON output.
    pub wants_json: bool,
    /// The reply should be nothing but the JSON.
    pub only_json: bool,
    /// Programming language involved, when one can be told.
    pub language: Option<String>,
    /// A coding request that states tests or examples its answer must satisfy, so the answer
    /// can be checked exactly by running them.
    #[serde(default)]
    pub has_tests: bool,
}

#[derive(Debug, Clone, Default)]
pub struct ClassifyInput<'a> {
    /// The latest user message.
    pub text: &'a str,
    /// Documents are attached or in scope for retrieval.
    pub has_documents: bool,
    /// The caller passed tool definitions of its own.
    pub has_tools: bool,
    /// The caller passed a JSON schema for the reply.
    pub has_schema: bool,
    /// chat, code, research or create.
    pub studio: &'a str,
    /// Kind of the previous turn, for short follow-ups ("and in Rust?").
    pub previous: Option<TaskKind>,
    /// Earlier user messages of the conversation, oldest first (see [`earlier_user_text`]):
    /// a short question can rest on facts stated in them.
    pub earlier: &'a str,
}

/// The earlier user messages worth reading for classification: the last three, at most
/// 3,000 characters, oldest first.
pub fn earlier_user_text<'m>(messages: impl DoubleEndedIterator<Item = &'m str>) -> String {
    let mut picked: Vec<&str> = Vec::new();
    let mut size = 0;
    for m in messages.rev().take(3) {
        if size + m.len() > 3000 {
            break;
        }
        size += m.len();
        picked.push(m);
    }
    picked.reverse();
    picked.join("\n")
}

fn re(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pattern).expect("classifier pattern"))
}

macro_rules! pattern {
    ($name:ident, $pattern:expr) => {
        fn $name() -> &'static Regex {
            static CELL: OnceLock<Regex> = OnceLock::new();
            re(&CELL, $pattern)
        }
    };
}

pattern!(code_line, r"(?m)^\s*(def \w+\(|class \w+|import \w+|from [\w.]+ import|function \w*\(|const \w+ =|let \w+ =|var \w+ =|#include|public |private |fn \w+\(|func \w+\(|if \(|for \(|while \(|return\b|print\(|console\.log|println!|System\.out|SELECT .+ FROM|\}\s*$|\w+\(.*\);\s*$)");
pattern!(write_code, r"\b(write|implement|create|build|make|code|generate|complete|finish|give me|provide|add|design)\b[^.?!\n]{0,80}\b(functions?|programs?|scripts?|class(?:es)?|methods?|modules?|endpoints?|components?|quer(?:y|ies)|regex(?:es)?|regular expressions?|algorithms?|unit tests?|tests?|parsers?|cli|decorators?|generators?|iterators?|structs?|macros?|snippets?|implementations?)\b");
pattern!(language_named, r"\b(?:in|using|with) (python|javascript|typescript|rust|java|kotlin|swift|c\+\+|c#|go|golang|ruby|php|sql|bash|shell|html|css|react|flutter|dart|lua)\b");
pattern!(error_words, r"\b(traceback|exception|stack trace|segfault|panicked|typeerror|valueerror|keyerror|indexerror|nameerror|attributeerror|syntaxerror|nullpointer|undefined is not|is not defined|off-by-one|infinite loop|wrong (output|result|answer)|incorrect (output|result)|returns? the wrong|doesn't work|does not work|not working|isn't working|fails?|failing|failed|bug|buggy|crash(es|ed|ing)?|broken)\b");
pattern!(fix_words, r"\b(fix|debug|repair|correct|patch|find the (bug|error|mistake|problem)|what('s| is) wrong|why (does|is|do|doesn't|isn't)|spot the)\b");
pattern!(json_words, r"\b(json|yaml)\b");
pattern!(only_json, r"\b(only|just|nothing but|no other text|no explanation|no prose|and nothing else|valid json)\b");
pattern!(extract_words, r"\b(extract|parse|pull out|structured|fields?|keys?|schema|object with)\b");
pattern!(summary_words, r"\b(summari[sz]e|summary|tl;?dr|key points|main points|condense|recap|shorten|brief overview|gist)\b");
pattern!(math_expr, r"\d\s*[+*×÷^]\s*\(?\d|\d\s+[-/]\s+\(?\d|\d\s*%|\d\s*(percent|per cent)\b|\b[a-z]\(\s*[a-z0-9]{1,3}\s*\)\s*=|\b\d*[a-z]\s*[-+*/^]\s*\d+\s*=\s*-?\d|\b\d+(?:st|nd|rd|th) (?:term|prime|fibonacci|triangular|square|cube|digit|power)");
pattern!(math_words, r"\b(calculate|compute|evaluate|how much|how many|how long|how far|how fast|percentage|average|mean|median|sum|total|product|difference|interest|probability|ratio|proportion|square root|cube|squared|solve|equation|derivative|integral|remainder|divisible|prime|factorial|area|volume|perimeter|speed|per hour|km/h|mph|discount|profit|cost|price|costs?|convert|digits?|multiply|divide|plus|minus|times|gcd|lcm|greatest common|least common|divisors?|prime factors?|factori[sz]\w*|multiples? of|fibonacci|sequence|arithmetic|geometric|modulo|logarithm|sqrt|triangle|angle|radius|diameter|circumference|hypotenuse|number of ways|permutations?|combinations?|binomial|day of the week|weekday|leap year)\b");
pattern!(number, r"\d[\d,]*(?:\.\d+)?");
pattern!(reason_words, r"\b(therefore|deduce|deduction|logic|logical|puzzle|riddle|must be|cannot be|can't be|exactly one|at least|at most|neither|either|taller|shorter|older|younger|heavier|lighter|faster|slower|left of|right of|next to|between|before|after|first|last|truth|lies?|liar|always|never|if and only if|implies|assume|contradiction|which of|who is|who was|who owns|whose|in what order|arrange|schedule|seating|sits|ranking|step by step|explain why|prove|conclude|valid|invalid|syllogism|necessarily|possible|impossible)\b");
pattern!(instruct_words, r"\b(exactly \w+ (words?|lines?|sentences?|bullets?|bullet points?|items?|paragraphs?|characters?|letters?)|(no|not) more than \w+ (words?|lines?|sentences?)|at most \w+ (words?|lines?|sentences?)|in \w+ (words?|sentences?) or (less|fewer)|do not use|don't use|without using|avoid the (word|letter)|each line|every line|one per line|per line|must (start|begin|end)|(start|begin|end)s? with|in (uppercase|lowercase|all caps|capital letters)|as a (markdown )?table|markdown table|numbered list|bulleted list|nothing else|one word|single word|alphabetical(ly)? order|alphabetically|reverse order|separated by|comma-separated|no punctuation|respond with only|reply with only|answer with only|output only)\b");
pattern!(create_words, r"\b(story|stories|poem|haiku|limerick|sonnet|lyrics|essay|blog post|brainstorm|ideas?|slogan|tagline|names? for|pitch|outline|speech|toast|email|letter|tweet|caption|dialogue|scene|character|plot|metaphor|joke|pun|rewrite|rephrase|paraphrase|draft|compose|product description|cover letter|press release)\b");
pattern!(factual_lead, r"^(who|what|when|where|which|whose|why (did|does|do|is|was|were|are|has|have)|how (old|tall|big|many people|long ago|did|does|do)|in (what|which) year|name the|is it true|did|does|was|were|is|are)\b");
pattern!(personal, r"\b(my|our|me|mine|i|i'm|i've|we|we're|us|ours)\b");
pattern!(passage_ref, r"\b(?:(?:using|based|relying)(?: only)? (?:on )?|only (?:using|from) |according to |from |in )(?:this|the|that) (?:passage|text|article|report|document|excerpt|paragraph|notes|memo|email|story|table|transcript)\b|\b(?:passage|text|article|excerpt|paragraph|table) (?:above|below)\b");
pattern!(proper_noun, r"\b[A-Z][a-z]{2,}(?: [A-Z][a-z]+)*\b");
pattern!(year, r"\b(1[5-9]\d{2}|20\d{2})\b");
pattern!(summary_heading, r"(?m)^[ \t]*(?:#+[ \t]*)?(?:\*\*)?(?:executive |brief |short |one-line )?(?:summary|key points|main points|recap|tl;?dr|overview)(?:\*\*)?[ \t]*:?[ \t]*$");
pattern!(open_tag, r"<([A-Za-z][\w-]*)(?:\s[^<>]*)?>");
pattern!(definite_question, r"\b(?:(?:on|in|at|by|from|after|until|for) (?:which|what) \w+|which (?:single |one )?(?:day|date|time|hour|minute|week|month|year|number|amount|order|position|place|seat|floor|room|house|box|jar|bag|door|person|one|colou?r|pet|team|player|label|city|car|switch|card|coin|step)s?\b|how (?:many|much|long|far|old|often|fast|tall|heavy|high|deep)|who (?:is|was|sits|lives|owns|has|wins|won|must|could|can|did|will|ends|finishes|comes|gets|lied|lies)|whose|what (?:day|date|time|year|number|age|order|colou?r|position|place|percentage|fraction|share|(?:is|was|are|were) (?:the|my|our|your|their|his|her) (?:total|sum|difference|product|number|probability|chance|minimum|maximum|smallest|largest|least|most|value|remainder|answer|bill|balance|change|cost|price|score|count))|what (?:does|do|did|must|will|should) .{1,60}(?:contain|hold|cost|weigh|be|say|ask|get|earn|pay|own|have)\b|in what order|is it possible|can (?:all|both|every))");
pattern!(rule_words, r"\b(each|every|only|exactly|all|none|no one|nobody|both|neither|either|wrong|wrongly|true|false|truth|lies|lying|always|never|must|cannot|can't|at least|at most|more than|less than|fewer than|twice|half|same|different|directly|immediately|single)\b");
pattern!(material_words, r"\b(according to|based on|using the|from the|in the (?:report|text|passage|document|notes|article|memo|email|letter|transcript|log|table|minutes)|(?:report|text|passage|document|notes|article|memo|transcript) (?:above|below)|list (?:every|all|each)|identify|which of the)\b");
pattern!(number_word, r"\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|hundred|thousand|dozen|half|twice|double|triple|quarter)\b");
pattern!(rate_words, r"\b(each|every|per|a|an) (day|night|hour|minute|second|week|month|year|turn|round|step|lap|page|mile|km|kilometre|kilometer|metre|meter)s?\b");

fn detect_language(low: &str, text: &str) -> Option<String> {
    if let Some(lang) = crate::assay::code::guess_language(text) {
        return Some(lang.to_string());
    }
    language_named().captures(low).map(|c| match &c[1] {
        "golang" => "go".to_string(),
        "shell" => "bash".to_string(),
        other => other.to_string(),
    })
}

/// The part of a request that is the asker's own instruction, without the material it supplies:
/// tagged blocks (`<report>…</report>`), fenced blocks and, for a long text, everything between
/// its opening and closing stretch. A "Summary" heading inside a pasted report is part of the
/// report, not a request for one.
fn instruction_part(text: &str) -> String {
    let mut out = String::with_capacity(text.len().min(4096));
    let mut rest = text;
    loop {
        let fence = rest.find("```");
        let tag = open_tag().captures(rest).and_then(|c| {
            let whole = c.get(0)?;
            let close = format!("</{}>", &c[1]);
            let end = rest[whole.end()..].find(&close)? + whole.end() + close.len();
            // Only blocks of real material are cut: a stray <b>word</b> is part of the sentence.
            (end - whole.start() > 200).then_some((whole.start(), end))
        });
        let fence = fence.and_then(|start| rest[start + 3..].find("```").map(|len| (start, start + 3 + len + 3)));
        let next = match (fence, tag) {
            (Some(f), Some(t)) => Some(if f.0 <= t.0 { f } else { t }),
            (f, t) => f.or(t),
        };
        match next {
            Some((start, end)) => {
                out.push_str(&rest[..start]);
                out.push('\n');
                rest = &rest[end..];
            }
            None => {
                out.push_str(rest);
                break;
            }
        }
    }
    let chars: Vec<char> = out.chars().collect();
    if chars.len() > 1500 {
        let head: String = chars[..500].iter().collect();
        let tail: String = chars[chars.len() - 700..].iter().collect();
        format!("{head}\n{tail}")
    } else {
        out
    }
}

/// Whether the instruction asks for a summary, as opposed to a document that has a summary in it.
fn asks_for_summary(instruction_low: &str) -> bool {
    let without_headings = summary_heading().replace_all(instruction_low, "");
    summary_words().is_match(&without_headings)
}

/// Sentences, split at `.`, `!` or `?` followed by a space or the end, and at line breaks; a
/// decimal point is not a boundary.
fn sentences(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0;
    let mut chars = text.char_indices().peekable();
    while let Some((i, c)) = chars.next() {
        let next = chars.peek().map(|&(_, n)| n);
        let boundary = c == '\n' || (matches!(c, '.' | '!' | '?') && next.is_none_or(char::is_whitespace));
        if boundary {
            let end = i + c.len_utf8();
            let piece = text[start..end].trim();
            if piece.chars().any(char::is_alphanumeric) {
                out.push(piece);
            }
            start = end;
        }
    }
    let piece = text[start..].trim();
    if piece.chars().any(char::is_alphanumeric) {
        out.push(piece);
    }
    out
}

/// Capitalised words that are not the first word of a sentence: names, places, days.
fn names_inside(sentence: &str) -> usize {
    proper_noun().find_iter(sentence).filter(|m| m.start() > 0 && !sentence[..m.start()].trim_end().ends_with(['`', '"', '\'', '(', ':'])).count()
}

/// Distinct names in a text: capitalised words, wherever they stand, other than the words that
/// start sentences in ordinary English.
fn distinct_names(text: &str) -> usize {
    const STARTERS: &[&str] = &[
        "The", "This", "That", "These", "Those", "There", "Then", "Thanks", "Thank", "What", "Which", "Who", "Whom", "Whose", "When", "Where",
        "Why", "How", "If", "In", "On", "At", "For", "From", "After", "Before", "Each", "Every", "All", "Both", "One", "Two", "Three", "Four",
        "Five", "Six", "Can", "Could", "Should", "Would", "Will", "Does", "Did", "Are", "Was", "Were", "Has", "Have", "You", "Your", "Our",
        "They", "She", "His", "Her", "Its", "And", "But", "Any", "Some", "Please", "Also", "Only", "Now", "Today", "Yes", "Not", "With",
        "Without", "Starting", "Assume", "Suppose", "Given", "Let", "Find", "Answer", "Question", "Note", "Use",
    ];
    let mut seen: Vec<&str> = proper_noun().find_iter(text).map(|m| m.as_str().split(' ').next().unwrap_or("")).filter(|w| !STARTERS.contains(w)).collect();
    seen.sort_unstable();
    seen.dedup();
    seen.len()
}

/// A stated problem: facts set out in sentences of their own, then a question that asks for one
/// definite answer (a day, a number, a person, an order). Puzzles and word problems are written
/// like this and conversation seldom is; read as chat, they would go to the smallest model.
/// Returns whether the problem is quantitative, or None when the text is not a stated problem.
fn stated_problem(text: &str) -> Option<bool> {
    let parts = sentences(text);
    let q = parts.iter().rposition(|s| s.ends_with('?'))?;
    let question = parts[q].to_lowercase();
    if !definite_question().is_match(&question) {
        return None;
    }
    let setup: Vec<&str> = parts[..q].iter().copied().filter(|s| s.split_whitespace().count() >= 3).collect();
    if setup.is_empty() {
        return None;
    }
    let setup_low = setup.join(" ").to_lowercase();
    let digits = number().find_iter(&setup.join(" ")).count() + number().find_iter(&question).count();
    // "Delayed by one day" and "twice as many" state quantities too.
    let numbers = digits + number_word().find_iter(&setup_low).count();
    let rules = rule_words().find_iter(&setup_low).count();
    let rates = rate_words().is_match(&setup_low) || rate_words().is_match(&question);
    let names = setup.iter().map(|s| names_inside(s)).sum::<usize>().max(distinct_names(&setup.join(" ")));
    let evidence = usize::from(setup.len() >= 2) + usize::from(numbers >= 2) + usize::from(rules >= 2) + usize::from(names >= 3) + usize::from(rates);
    (evidence >= 2).then_some(digits >= 2)
}

/// Classify one request.
pub fn classify(input: &ClassifyInput) -> Classification {
    let text = input.text;
    let low = text.to_lowercase();
    let chars = text.chars().count();
    let mut signals: Vec<String> = Vec::new();
    let mut note = |s: &str| signals.push(s.to_string());

    // A fenced block needs an opening and a closing fence; "reply in a ```python block" is not code.
    let fenced = text.matches("```").count() >= 2;
    let code_lines = code_line().find_iter(text).count();
    let has_code = fenced || code_lines >= 2;
    let asks_code = write_code().is_match(&low) || (language_named().is_match(&low) && !has_code && chars < 600);
    let errors = error_words().is_match(&low);
    let fixes = fix_words().is_match(&low);
    let json = json_words().is_match(&low);
    let numbers = number().find_iter(text).count();
    let math_score = usize::from(numbers >= 2) + math_words().find_iter(&low).count().min(3) + if math_expr().is_match(&low) { 2 } else { 0 };
    let reason_score = reason_words().find_iter(&low).count();
    let instruct_score = instruct_words().find_iter(&low).count();
    let long_text = chars > 1500;
    let question = text.contains('?');
    let instruction = instruction_part(text).to_lowercase();
    let summary_asked = asks_for_summary(&instruction);
    let problem = if long_text || input.has_documents {
        None
    } else {
        // A short question can rest on facts the asker gave in earlier messages.
        stated_problem(text).or_else(|| (chars < 400 && !input.earlier.trim().is_empty()).then(|| stated_problem(&format!("{}\n{text}", input.earlier))).flatten())
    };
    // A question about supplied text; "rewrite the text below" is an instruction, not a question.
    let about_a_passage = chars > 120 && instruction.contains('?') && passage_ref().is_match(&instruction);

    let wants_json = json || input.has_schema;
    let only = input.has_schema || (json && only_json().is_match(&low));
    let language = if has_code || asks_code || input.studio == "code" { detect_language(&low, text) } else { None };

    let kind = if input.has_tools {
        note("the caller supplied tools");
        TaskKind::Tools
    } else if input.has_schema {
        note("a reply schema was supplied");
        TaskKind::Extract
    } else if has_code && (errors || fixes) {
        note("contains code");
        note(if errors { "mentions an error" } else { "asks for a fix" });
        TaskKind::Debug
    } else if asks_code || (has_code && !json) || (input.studio == "code" && chars > 24 && !question) {
        note(if has_code { "contains code" } else { "asks for code" });
        TaskKind::Code
    } else if json && (extract_words().is_match(&low) || only || chars > 200) {
        note("asks for JSON");
        TaskKind::Extract
    } else if summary_asked && (long_text || input.has_documents) {
        note("asks for a summary of supplied text");
        TaskKind::Summarize
    } else if input.has_documents {
        note("documents are in scope");
        TaskKind::Grounded
    } else if long_text && (question || material_words().is_match(&instruction)) {
        note("long passage with a question");
        TaskKind::Grounded
    } else if about_a_passage && !summary_asked {
        note("a question about the passage supplied");
        TaskKind::Grounded
    } else if (instruct_score >= 1 && math_score < 3) || instruct_score >= 2 {
        note("strict formatting rules");
        TaskKind::Instruct
    } else if math_score >= 3 || (math_score >= 2 && numbers >= 2) {
        note("numbers to work out");
        TaskKind::Math
    } else if reason_score >= 3 || (reason_score >= 2 && chars > 160) {
        note("multi-step reasoning");
        TaskKind::Reason
    } else if let Some(quantitative) = problem {
        note("a stated problem with one definite answer");
        if quantitative { TaskKind::Math } else { TaskKind::Reason }
    } else if summary_asked {
        note("asks for a summary");
        TaskKind::Summarize
    } else if create_words().is_match(&low) {
        note("open-ended writing");
        TaskKind::Create
    } else if chars < 220 && question && !personal().is_match(&low) && factual_lead().is_match(low.trim_start()) && (proper_noun().find_iter(text).count() >= 2 || year().is_match(text) || proper_noun().find_iter(text).skip(1).next().is_some()) {
        note("a factual question with nothing to check against");
        TaskKind::Factual
    } else if chars < 60 && input.previous.is_some_and(|p| matches!(p, TaskKind::Code | TaskKind::Debug | TaskKind::Math | TaskKind::Reason | TaskKind::Grounded)) {
        note("short follow-up to the previous task");
        input.previous.unwrap_or(TaskKind::Chat)
    } else if math_score >= 2 {
        note("numbers to work out");
        TaskKind::Math
    } else if reason_score >= 2 {
        note("multi-step reasoning");
        TaskKind::Reason
    } else {
        note("everyday conversation");
        TaskKind::Chat
    };

    let hard_words = ["optimi", "efficient", "prove", "thread-safe", "concurren", "edge case", "complex", "rigorous", "formal", "time complexity", "o(n", "refactor", "architecture", "trade-off", "tradeoff"];
    let hard_hits = hard_words.iter().filter(|w| low.contains(*w)).count();
    let difficulty = if chars > 2400 || hard_hits >= 2 || code_lines > 40 {
        Difficulty::High
    } else if chars < 140 && hard_hits == 0 && !has_code && matches!(kind, TaskKind::Chat | TaskKind::Factual | TaskKind::Instruct | TaskKind::Create) {
        Difficulty::Low
    } else {
        Difficulty::Medium
    };

    let has_tests = matches!(kind, TaskKind::Code | TaskKind::Debug) && !crate::assay::code::test_material(text, kind == TaskKind::Code).is_empty();
    if has_tests {
        signals.push("the request states tests or examples the code must satisfy".into());
    }
    Classification { kind, difficulty, signals, wants_json, only_json: only, language, has_tests }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kind(text: &str) -> TaskKind {
        classify(&ClassifyInput { text, studio: "chat", ..Default::default() }).kind
    }

    #[test]
    fn everyday_requests() {
        assert_eq!(kind("hi there, how are you today?"), TaskKind::Chat);
        assert_eq!(kind("Thanks, that helps a lot."), TaskKind::Chat);
        assert_eq!(kind("Write a short poem about autumn rain."), TaskKind::Create);
        assert_eq!(kind("Who wrote the novel Middlemarch?"), TaskKind::Factual);
        assert_eq!(kind("When did the Berlin Wall fall?"), TaskKind::Factual);
    }

    #[test]
    fn quantitative_and_logical() {
        assert_eq!(kind("A shop sells pens at 3 for $4. How many dollars do 18 pens cost?"), TaskKind::Math);
        assert_eq!(kind("What is 18.5% of 2,340?"), TaskKind::Math);
        assert_eq!(kind("Calculate 17 * 23 + 4"), TaskKind::Math);
        assert_eq!(
            kind("Ann is taller than Ben. Ben is taller than Cy. Dee is shorter than Cy. Who is the shortest, and who is exactly one place above them?"),
            TaskKind::Reason
        );
    }

    #[test]
    fn code_requests() {
        assert_eq!(kind("Write a Python function that merges two sorted lists."), TaskKind::Code);
        assert_eq!(kind("Implement an LRU cache class in TypeScript"), TaskKind::Code);
        assert_eq!(kind("Write two functions that encode and decode base32, and reply with nothing else."), TaskKind::Code);
        let buggy = "This function returns the wrong result for empty lists, please fix it:\n```python\ndef mean(xs):\n    return sum(xs) / len(xs)\n```";
        let c = classify(&ClassifyInput { text: buggy, studio: "chat", ..Default::default() });
        assert_eq!(c.kind, TaskKind::Debug);
        assert_eq!(c.language.as_deref(), Some("python"));
        assert_eq!(kind("What does this do?\n```js\nconst f = (a) => a.map(x => x * 2);\nconsole.log(f([1,2]));\n```"), TaskKind::Code);
        assert_eq!(classify(&ClassifyInput { text: "add retries to the fetch helper", studio: "code", ..Default::default() }).kind, TaskKind::Code);
    }

    #[test]
    fn formats_documents_and_tools() {
        assert_eq!(kind("List three primary colours, one per line, in alphabetical order."), TaskKind::Instruct);
        assert_eq!(kind("Describe the ocean in exactly 12 words."), TaskKind::Instruct);
        // Two or more formatting rules decide it even when the content is numbers.
        assert_eq!(kind("Count from 1 to 12, one per line, writing every multiple of 3 as the word fizz. Output only the 12 lines."), TaskKind::Instruct);
        let c = classify(&ClassifyInput { text: "Extract the name and date from this note and return only JSON: Met Dana on 3 May.", studio: "chat", ..Default::default() });
        assert_eq!(c.kind, TaskKind::Extract);
        assert!(c.wants_json && c.only_json);
        assert_eq!(classify(&ClassifyInput { text: "What does the contract say about termination?", has_documents: true, studio: "research", ..Default::default() }).kind, TaskKind::Grounded);
        assert_eq!(classify(&ClassifyInput { text: "Summarise the attached report", has_documents: true, studio: "research", ..Default::default() }).kind, TaskKind::Summarize);
        assert_eq!(classify(&ClassifyInput { text: "What's the weather in Oslo?", has_tools: true, studio: "chat", ..Default::default() }).kind, TaskKind::Tools);
        let long = format!("{}\n\nAccording to the passage, what year did the harbour open?", "The harbour town grew slowly over the decades. ".repeat(40));
        assert_eq!(kind(&long), TaskKind::Grounded);
    }

    /// Puzzles and word problems written as a few sentences of facts and one question. None of
    /// these may be taken for conversation, which would send them to the smallest model.
    #[test]
    fn stated_problems_are_not_conversation() {
        let quantitative = [
            "A train leaves at 09:40 and the trip takes 2 hours 35 minutes. It runs 12 minutes late. At what time does it arrive?",
            "A tank holds 300 litres. A pump adds 25 litres a minute while a leak drains 5 litres a minute. How many minutes until it is full?",
            "Mia saves 15 dollars every week but spends 20 dollars every fourth week. Starting from zero, in which week does she first have 100 dollars?",
            "A frog is at the bottom of a 12 metre ditch. Every hour it jumps up 3 metres and slides back 1 metre. In which hour does it get out?",
            "Raj types 60 words a minute and has a 1,500 word essay to copy. He stops for 5 minutes after every 20 minutes of typing. How long does the whole job take?",
            "My son is 7 and my daughter is 4. In how many years will she be three quarters of his age?",
            "3 March 2024 was a Sunday. What day of the week was 1 June 2024?",
            "With a(1) = 2 and a(n) = 3a(n-1) - 1, what is a(6)?",
            "What is the least common multiple of 84 and 90?",
            "What is the 25th prime number?",
            "Solve 3x + 4 = 19 for x.",
        ];
        for text in quantitative {
            assert_eq!(kind(text), TaskKind::Math, "{text}");
        }
        let logical = [
            "Four friends sit in a row. Ana is not at either end. Bo sits directly left of Cal. Dee sits at the right end. Who sits second from the left?",
            "Each of three jars is labelled wrongly: 'tea', 'coffee' and 'both'. You draw one bean from the jar labelled 'both' and it is coffee. What does the jar labelled 'tea' hold?",
            "Tom, Uma and Vik each own one pet: a cat, a dog or a fish. Tom is allergic to fur. Uma's pet barks. Which pet does Vik own?",
            "Nina is free on Tuesday and Friday. Omar is free on Monday, Tuesday and Thursday. Pia is free on Tuesday and Thursday. Which day suits all three?",
            "One of two guards always lies and the other always tells the truth. One door leads out and the other does not. You may ask one guard one question. What should you ask?",
        ];
        for text in logical {
            assert_eq!(kind(text), TaskKind::Reason, "{text}");
        }
    }

    /// Everyday messages that also have a few sentences and a question must stay conversation.
    #[test]
    fn everyday_messages_with_some_setup_stay_conversation() {
        for text in [
            "I just moved to Leeds. The flat has two bedrooms. What should I buy first?",
            "My laptop is 4 years old and has 8 GB of RAM. Should I upgrade it or buy a new one?",
            "We have 3 kids aged 5, 8 and 11. Which board game would they all enjoy?",
            "I'm meeting Sam and Jo in London on Friday. Any tips for a relaxed evening?",
            "Thanks! That worked. What else can I try?",
            "Can you recommend a good book for a long flight?",
        ] {
            assert_eq!(kind(text), TaskKind::Chat, "{text}");
        }
        assert_eq!(kind("Who painted the Mona Lisa?"), TaskKind::Factual);
        assert_eq!(kind("Write a story about a lighthouse keeper who finds a message in a bottle."), TaskKind::Create);
    }

    fn memo(heading: &str) -> String {
        let body = "The Harlow site shipped 4,210 orders in May, up from 3,980 in April, while returns held at two per cent. \
                    Staffing stayed at 31 people after two departures were replaced in the second week. ";
        format!("{heading}\n{}", body.repeat(14))
    }

    /// A question about a long text is answered from it, even when the text has a summary of
    /// its own; only a request for a summary is a summary.
    #[test]
    fn questions_about_a_long_text_are_grounded_even_when_it_has_a_summary() {
        let tagged = format!("Read the memo and answer the question.\n\n<memo>\n{}\n</memo>\n\nQuestion: How many people worked at the Harlow site?", memo("Summary"));
        assert_eq!(kind(&tagged), TaskKind::Grounded);
        let untagged = format!("{}\n\nWhich month had more orders?", memo("Executive summary"));
        assert_eq!(kind(&untagged), TaskKind::Grounded);
        let markdown = format!("{}\n\nBased on the notes above, list every figure that went up.", memo("## Key points"));
        assert_eq!(kind(&markdown), TaskKind::Grounded);
        assert_eq!(kind(&format!("{}\n\nSummarise the memo above in three bullet points.", memo("Notes"))), TaskKind::Summarize);
        assert_eq!(kind(&format!("Can you give me the gist of this?\n\n{}", memo("Notes"))), TaskKind::Summarize);
        assert_eq!(kind(&format!("TL;DR please:\n<memo>{}</memo>", memo("Summary"))), TaskKind::Summarize);
    }

    fn with_earlier(text: &str, earlier: &[&str]) -> TaskKind {
        let earlier = earlier_user_text(earlier.iter().copied());
        classify(&ClassifyInput { text, studio: "chat", earlier: &earlier, ..Default::default() }).kind
    }

    /// A short question can rest on facts given earlier in the conversation.
    #[test]
    fn questions_that_rest_on_earlier_messages() {
        let shop = ["I bought 3 notebooks at $4 each for the kids.", "Then I picked up a pen for $2 and a ruler for $1.50."];
        assert_eq!(with_earlier("What is my total so far?", &shop), TaskKind::Math);
        let flight = ["My flight leaves on Tuesday at 9am from Leeds.", "The airline just told me it is delayed by one day, same time."];
        assert!(matches!(with_earlier("Which day do I fly now?", &flight), TaskKind::Reason | TaskKind::Math));
        assert_eq!(with_earlier("What should I pack?", &["I'm planning a trip to Japan in April."]), TaskKind::Chat);
        assert_eq!(with_earlier("Thanks, that's helpful!", &shop), TaskKind::Chat);
    }

    /// Questions about the asker's own life cannot be world knowledge; "why did" questions
    /// about named things can be.
    #[test]
    fn factual_means_about_the_world() {
        assert_ne!(kind("When is my mother's birthday?"), TaskKind::Factual);
        assert_ne!(kind("Which day is my interview with Harlow Ltd?"), TaskKind::Factual);
        assert_eq!(kind("Why did Marie Curie win the Nobel Prize in Literature?"), TaskKind::Factual);
        assert_eq!(kind("How did the Roman Empire fall?"), TaskKind::Factual);
    }

    /// A question about a short passage the request supplies is answered from the passage.
    #[test]
    fn questions_about_a_supplied_passage() {
        let library = "Using only this passage, who founded the library? The Halden library opened in 1902 with 4,000 books. \
                       It moved to the old corn exchange in 1931 and was extended in 1988, when the reading room was added.";
        assert_eq!(kind(library), TaskKind::Grounded);
        let club = "According to the text below, how many members does the club have?\n\nThe Riverside Chess Club meets on \
                    Tuesdays and Thursdays. It was founded in 1974 and has 48 members, 12 of them juniors.";
        assert_eq!(kind(club), TaskKind::Grounded);
        assert_eq!(kind("Is the moon a planet? Answer in exactly two sentences, and do not use the letter q anywhere in either of them, please."), TaskKind::Instruct);
        assert_eq!(kind("Rewrite the text below in uppercase and replace every space with an underscore. Output only the result.\n\nthe quick brown fox jumps"), TaskKind::Instruct);
        // Without a reference to supplied text, the same numbers make a problem to work out.
        assert_eq!(kind("A club has 48 members and 12 of them are juniors. How many members are not juniors?"), TaskKind::Math);
    }

    #[test]
    fn sentences_split_at_full_stops_but_not_decimals() {
        assert_eq!(sentences("Flour is sold in 1.5 kg bags. How many bags?"), vec!["Flour is sold in 1.5 kg bags.", "How many bags?"]);
        assert_eq!(sentences("One!\nTwo? three"), vec!["One!", "Two?", "three"]);
        assert_eq!(names_inside("Nina is free on Tuesday and Friday."), 2);
        assert_eq!(distinct_names("Tom, Uma and Vik each own one pet. Tom is allergic to fur. The dog barks."), 3);
    }

    #[test]
    fn follow_ups_inherit_the_task() {
        let c = classify(&ClassifyInput { text: "and in Rust?", studio: "chat", previous: Some(TaskKind::Code), ..Default::default() });
        assert_eq!(c.kind, TaskKind::Code);
        let c = classify(&ClassifyInput { text: "ok thanks", studio: "chat", previous: None, ..Default::default() });
        assert_eq!(c.kind, TaskKind::Chat);
    }
}
