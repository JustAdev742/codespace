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
pattern!(write_code, r"\b(write|implement|create|build|make|code|generate|complete|finish|give me|provide|add|design)\b[^.?!\n]{0,80}\b(function|program|script|class|method|module|endpoint|component|query|regex|regular expression|algorithm|unit tests?|tests?|parser|cli|decorator|generator|iterator|struct|macro|snippet|implementation)\b");
pattern!(language_named, r"\b(?:in|using|with) (python|javascript|typescript|rust|java|kotlin|swift|c\+\+|c#|go|golang|ruby|php|sql|bash|shell|html|css|react|flutter|dart|lua)\b");
pattern!(error_words, r"\b(traceback|exception|stack trace|segfault|panicked|typeerror|valueerror|keyerror|indexerror|nameerror|attributeerror|syntaxerror|nullpointer|undefined is not|is not defined|off-by-one|infinite loop|wrong (output|result|answer)|incorrect (output|result)|returns? the wrong|doesn't work|does not work|not working|isn't working|fails?|failing|failed|bug|buggy|crash(es|ed|ing)?|broken)\b");
pattern!(fix_words, r"\b(fix|debug|repair|correct|patch|find the (bug|error|mistake|problem)|what('s| is) wrong|why (does|is|do|doesn't|isn't)|spot the)\b");
pattern!(json_words, r"\b(json|yaml)\b");
pattern!(only_json, r"\b(only|just|nothing but|no other text|no explanation|no prose|and nothing else|valid json)\b");
pattern!(extract_words, r"\b(extract|parse|pull out|structured|fields?|keys?|schema|object with)\b");
pattern!(summary_words, r"\b(summari[sz]e|summary|tl;?dr|key points|main points|condense|recap|shorten|brief overview|gist)\b");
pattern!(math_expr, r"\d\s*[+*×÷^]\s*\(?\d|\d\s+[-/]\s+\(?\d|\d\s*%|\d\s*(percent|per cent)\b");
pattern!(math_words, r"\b(calculate|compute|evaluate|how much|how many|how long|how far|how fast|percentage|average|mean|median|sum|total|product|difference|interest|probability|ratio|proportion|square root|cube|squared|solve|equation|derivative|integral|remainder|divisible|prime|factorial|area|volume|perimeter|speed|per hour|km/h|mph|discount|profit|cost|price|costs?|convert|digits?|multiply|divide|plus|minus|times)\b");
pattern!(number, r"\d[\d,]*(?:\.\d+)?");
pattern!(reason_words, r"\b(therefore|deduce|deduction|logic|logical|puzzle|riddle|must be|cannot be|can't be|exactly one|at least|at most|neither|either|taller|shorter|older|younger|heavier|lighter|faster|slower|left of|right of|next to|between|before|after|first|last|truth|lies?|liar|always|never|if and only if|implies|assume|contradiction|which of|who is|who was|who owns|whose|in what order|arrange|schedule|seating|sits|ranking|step by step|explain why|prove|conclude|valid|invalid|syllogism|necessarily|possible|impossible)\b");
pattern!(instruct_words, r"\b(exactly \w+ (words?|lines?|sentences?|bullets?|bullet points?|items?|paragraphs?|characters?|letters?)|(no|not) more than \w+ (words?|lines?|sentences?)|at most \w+ (words?|lines?|sentences?)|in \w+ (words?|sentences?) or (less|fewer)|do not use|don't use|without using|avoid the (word|letter)|each line|every line|one per line|per line|must (start|begin|end)|(start|begin|end)s? with|in (uppercase|lowercase|all caps|capital letters)|as a (markdown )?table|markdown table|numbered list|bulleted list|nothing else|one word|single word|alphabetical(ly)? order|alphabetically|reverse order|separated by|comma-separated|no punctuation|respond with only|reply with only|answer with only|output only)\b");
pattern!(create_words, r"\b(story|stories|poem|haiku|limerick|sonnet|lyrics|essay|blog post|brainstorm|ideas?|slogan|tagline|names? for|pitch|outline|speech|toast|email|letter|tweet|caption|dialogue|scene|character|plot|metaphor|joke|pun|rewrite|rephrase|paraphrase|draft|compose|product description|cover letter|press release)\b");
pattern!(factual_lead, r"^(who|what|when|where|which|whose|how (old|tall|big|many people|long ago)|in (what|which) year|name the|is it true|did|does|was|were|is|are)\b");
pattern!(proper_noun, r"\b[A-Z][a-z]{2,}(?: [A-Z][a-z]+)*\b");
pattern!(year, r"\b(1[5-9]\d{2}|20\d{2})\b");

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
    } else if summary_words().is_match(&low) && (long_text || input.has_documents) {
        note("asks for a summary of supplied text");
        TaskKind::Summarize
    } else if input.has_documents {
        note("documents are in scope");
        TaskKind::Grounded
    } else if long_text && question {
        note("long passage with a question");
        TaskKind::Grounded
    } else if instruct_score >= 1 && math_score < 3 {
        note("strict formatting rules");
        TaskKind::Instruct
    } else if math_score >= 3 || (math_score >= 2 && numbers >= 2) {
        note("numbers to work out");
        TaskKind::Math
    } else if reason_score >= 3 || (reason_score >= 2 && chars > 160) {
        note("multi-step reasoning");
        TaskKind::Reason
    } else if summary_words().is_match(&low) {
        note("asks for a summary");
        TaskKind::Summarize
    } else if create_words().is_match(&low) {
        note("open-ended writing");
        TaskKind::Create
    } else if chars < 220 && question && factual_lead().is_match(low.trim_start()) && (proper_noun().find_iter(text).count() >= 2 || year().is_match(text) || proper_noun().find_iter(text).skip(1).next().is_some()) {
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
        let c = classify(&ClassifyInput { text: "Extract the name and date from this note and return only JSON: Met Dana on 3 May.", studio: "chat", ..Default::default() });
        assert_eq!(c.kind, TaskKind::Extract);
        assert!(c.wants_json && c.only_json);
        assert_eq!(classify(&ClassifyInput { text: "What does the contract say about termination?", has_documents: true, studio: "research", ..Default::default() }).kind, TaskKind::Grounded);
        assert_eq!(classify(&ClassifyInput { text: "Summarise the attached report", has_documents: true, studio: "research", ..Default::default() }).kind, TaskKind::Summarize);
        assert_eq!(classify(&ClassifyInput { text: "What's the weather in Oslo?", has_tools: true, studio: "chat", ..Default::default() }).kind, TaskKind::Tools);
        let long = format!("{}\n\nAccording to the passage, what year did the harbour open?", "The harbour town grew slowly over the decades. ".repeat(40));
        assert_eq!(kind(&long), TaskKind::Grounded);
    }

    #[test]
    fn follow_ups_inherit_the_task() {
        let c = classify(&ClassifyInput { text: "and in Rust?", studio: "chat", previous: Some(TaskKind::Code), ..Default::default() });
        assert_eq!(c.kind, TaskKind::Code);
        let c = classify(&ClassifyInput { text: "ok thanks", studio: "chat", previous: None, ..Default::default() });
        assert_eq!(c.kind, TaskKind::Chat);
    }
}
