//! Working a quantitative problem out a second way: the model writes a short program that
//! computes the answer from the facts in the request, the sandbox runs it, and the program's
//! printed answer is compared with the one the written answer arrives at.
//!
//! Small models slip in long arithmetic, day-by-day simulations and calendar counting, the
//! very steps a program does exactly. Agreement between the two routes is strong evidence;
//! disagreement sends the answer back to be worked through again. The program can be wrong as
//! well, so disagreement is never resolved in the program's favour by itself: the model is
//! asked to re-check, and the cascade moves on to a larger model if the two still differ.

use regex::Regex;
use std::sync::OnceLock;

/// Tokens a program is allowed; programs for word problems are short.
pub const MAX_TOKENS: u32 = 600;

/// The prompt for the program: the request, quoted, and what to print.
pub fn writer_prompt(request: &str) -> (String, String) {
    let system = "You solve problems by writing short Python programs. A program computes the answer from the facts \
                  in the problem, step by step, and prints it."
        .to_string();
    let user = format!(
        "<problem>\n{}\n</problem>\n\nWrite a Python 3 program (standard library only) that works out the answer to this \
         problem from the facts it gives and prints only the final answer on its last line: a number, or a single word \
         or name when the answer is not a number. Print nothing else and read no input. Reply with one ```python code block.",
        request.trim()
    );
    (system, user)
}

fn re(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pattern).expect("program pattern"))
}

fn answer_line() -> &'static Regex {
    static CELL: OnceLock<Regex> = OnceLock::new();
    re(&CELL, r"(?im)^[\s>*_#-]*(?:the\s+)?(?:final\s+)?answer(?:\s+is)?\s*[:=]\s*(.+?)\s*$")
}

fn answer_is() -> &'static Regex {
    static CELL: OnceLock<Regex> = OnceLock::new();
    re(&CELL, r"(?i)\b(?:the\s+)?(?:final\s+)?answer\s+is\s*:?\s*([^\n]+)")
}

fn number() -> &'static Regex {
    static CELL: OnceLock<Regex> = OnceLock::new();
    re(&CELL, r"-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][-+]?\d+)?")
}

fn bold() -> &'static Regex {
    static CELL: OnceLock<Regex> = OnceLock::new();
    re(&CELL, r"\*\*([^*\n]{1,60})\*\*")
}

/// Strip markdown and punctuation around a short answer.
fn clean(s: &str) -> String {
    let s = s.replace("**", "").replace('`', "").replace("$$", "");
    let s = s.trim_matches(|c: char| c.is_whitespace() || matches!(c, '.' | ',' | ';' | ':' | '!' | '"' | '\'' | '*' | '_' | '(' | ')' | '\\'));
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The answer a worked answer arrives at, as written: the value of an `Answer:` line when there
/// is one, else what follows "the answer is", else a bold value or the last number in the
/// closing lines. `None` when no single value can be told.
pub fn stated_answer(text: &str) -> Option<String> {
    // Reasoning shown in <think> blocks is working, not the answer.
    let text = match text.rfind("</think>") {
        Some(i) => &text[i + "</think>".len()..],
        None => text,
    };
    if let Some(c) = answer_line().captures_iter(text).last() {
        let v = clean(&c[1]);
        if !v.is_empty() {
            return Some(v);
        }
    }
    if let Some(c) = answer_is().captures_iter(text).last() {
        let v = clean(&c[1]);
        if !v.is_empty() && v.split_whitespace().count() <= 8 {
            return Some(v);
        }
    }
    let tail: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).rev().take(2).collect();
    for line in &tail {
        if let Some(c) = bold().captures_iter(line).last() {
            return Some(clean(&c[1]));
        }
    }
    for line in &tail {
        if let Some(m) = number().find_iter(line).last() {
            return Some(m.as_str().to_string());
        }
    }
    None
}

/// What the program printed as its answer: its last line of output.
pub fn printed_answer(stdout: &str) -> Option<String> {
    stdout.lines().map(str::trim).filter(|l| !l.is_empty()).last().map(|l| clean(&l.chars().take(120).collect::<String>())).filter(|v| !v.is_empty())
}

/// A value as a number, when it is one: commas, currency signs, percent signs and a trailing
/// unit word are ignored. "1,250 metres" is 1250.
fn as_number(s: &str) -> Option<(f64, usize, bool)> {
    let m = number().find(s)?;
    // The number must be the value: "$12", "day 15" and "15 days" are, "7 of 9" is not.
    let before = s[..m.start()].trim();
    let sign_or_currency = before.chars().all(|c| matches!(c, '$' | '£' | '€' | '¥' | '≈' | '~' | '=' | '-' | '+'));
    let one_word = before.len() <= 12 && before.chars().all(char::is_alphabetic);
    if !before.is_empty() && !sign_or_currency && !one_word {
        return None;
    }
    let after = s[m.end()..].trim();
    if number().is_match(after) {
        return None;
    }
    let digits = m.as_str().replace(',', "");
    let value: f64 = digits.parse().ok()?;
    let decimals = digits.split_once('.').map(|(_, d)| d.trim_end_matches(|c: char| !c.is_ascii_digit()).len()).unwrap_or(0);
    Some((value, decimals, after.starts_with('%')))
}

/// Do the written answer and the program's answer agree? `None` when they cannot be compared
/// (one is a number, the other is not).
pub fn agree(stated: &str, computed: &str) -> Option<bool> {
    match (as_number(stated), as_number(computed)) {
        (Some((a, a_dec, a_pct)), Some((b, _, b_pct))) => {
            let close = |x: f64, y: f64| (x - y).abs() <= 1e-9 * x.abs().max(y.abs()).max(1.0);
            // The written answer may round the exact value to the decimals it shows.
            let rounded = |x: f64| {
                let f = 10f64.powi(a_dec.min(12) as i32);
                (x * f).round() / f
            };
            // Rounding is only allowed when the answer shows decimals: a whole-number answer of 3
            // does not agree with a program that computed 3.4.
            let same = close(a, b) || (a_dec > 0 && close(a, rounded(b)));
            // 12.5% against 0.125.
            let scaled = (a_pct && !b_pct && (close(a / 100.0, b) || close(a, rounded(b * 100.0)))) || (b_pct && !a_pct && close(a * 100.0, b));
            Some(same || scaled)
        }
        (None, None) => {
            let norm = |s: &str| s.to_lowercase().chars().filter(|c| c.is_alphanumeric() || c.is_whitespace()).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
            let (a, b) = (norm(stated), norm(computed));
            if a.is_empty() || b.is_empty() {
                return None;
            }
            // "Friday" against "It is Friday": the program's one word appears in the answer.
            Some(a == b || (b.split_whitespace().count() == 1 && a.split_whitespace().any(|w| w == b)))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_stated_answer_is_found_where_people_put_it() {
        assert_eq!(stated_answer("Working...\n6 bags hold 9 kg.\n\nAnswer: 6").as_deref(), Some("6"));
        assert_eq!(stated_answer("So she finishes on day 15.\n**Answer: Day 15**").as_deref(), Some("Day 15"));
        assert_eq!(stated_answer("The answer is **Friday**.").as_deref(), Some("Friday"));
        assert_eq!(stated_answer("Adding it up gives a total of **1,250** parcels.").as_deref(), Some("1,250"));
        assert_eq!(stated_answer("First 3 + 4 = 7, then 7 × 6 = 42.").as_deref(), Some("42"));
        assert_eq!(stated_answer("<think>maybe 41</think>\nIt is 42.").as_deref(), Some("42"));
        assert_eq!(stated_answer("I am not sure how to approach this."), None);
    }

    #[test]
    fn printed_answers_are_the_last_line() {
        assert_eq!(printed_answer("debug 1\n\n42\n").as_deref(), Some("42"));
        assert_eq!(printed_answer("Friday.\n").as_deref(), Some("Friday"));
        assert_eq!(printed_answer("  \n"), None);
    }

    #[test]
    fn numbers_agree_within_rounding_and_units() {
        assert_eq!(agree("6", "6"), Some(true));
        assert_eq!(agree("1,250", "1250"), Some(true));
        assert_eq!(agree("$397.80", "397.8"), Some(true));
        assert_eq!(agree("3.14", "3.14159265"), Some(true));
        assert_eq!(agree("12.5%", "0.125"), Some(true));
        assert_eq!(agree("16 days", "16"), Some(true));
        assert_eq!(agree("7", "8"), Some(false));
        assert_eq!(agree("3", "3.4"), Some(false));
        assert_eq!(agree("1e6", "1000000"), Some(true));
    }

    #[test]
    fn words_agree_when_the_program_names_the_same_thing() {
        assert_eq!(agree("Friday", "friday"), Some(true));
        assert_eq!(agree("It is Friday", "Friday"), Some(true));
        assert_eq!(agree("Thursday", "Friday"), Some(false));
        assert_eq!(agree("Day 15", "15"), Some(true));
        assert_eq!(agree("day 7 of 9", "7"), None);
        assert_eq!(agree("Friday", "5"), None);
    }

    #[test]
    fn the_prompt_quotes_the_request_and_asks_for_one_printed_value() {
        let (system, user) = writer_prompt("A snail climbs 3 m a day. When does it get out?");
        assert!(system.contains("Python"));
        assert!(user.contains("<problem>\nA snail climbs 3 m a day. When does it get out?\n</problem>"));
        assert!(user.contains("prints only the final answer"));
    }
}
