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

/// Programs asked for before giving up: a second one is written only when the first gave no
/// evidence (it failed, printed nothing, or printed a value typed in rather than computed).
pub const ATTEMPTS: usize = 2;

/// Runs `program.py` in the sandbox. A program that ends in a bare expression, as people write
/// in a notebook (`sum(range(37, 163))`), has that value printed, unless it is `None` (a
/// `main()` that printed already) or a string.
pub const RUNNER: &str = r#"import ast
src = open("program.py", encoding="utf-8").read()
tree = ast.parse(src, "program.py")
last = tree.body[-1] if tree.body else None
if isinstance(last, ast.Expr) and not (isinstance(last.value, ast.Constant) and isinstance(last.value.value, str)):
    value = last.value
    printing = isinstance(value, ast.Call) and isinstance(value.func, ast.Name) and value.func.id == "print"
    if not printing:
        tree.body[-1] = ast.Assign(targets=[ast.Name("__value__", ast.Store())], value=value)
        tree.body.append(ast.parse("if __value__ is not None:\n    print(__value__)").body[0])
        ast.fix_missing_locations(tree)
exec(compile(tree, "program.py", "exec"), {"__name__": "__main__", "__file__": "program.py"})
"#;

/// How the program is to reach its answer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Approach {
    /// Compute a quantity from the facts: word problems, calendar and unit arithmetic.
    Compute,
    /// Try every possibility and keep those consistent with the facts: orderings, seatings,
    /// schedules, truth-tellers and liars. Small models slip in long chains of deduction; an
    /// exhaustive search over a few hundred arrangements does not.
    Search,
}

/// Printed by a search program when the arrangements consistent with the facts disagree.
pub const AMBIGUOUS: &str = "AMBIGUOUS";

/// The prompt for the program: the request, quoted, and what to print.
pub fn writer_prompt(request: &str, approach: Approach) -> (String, String) {
    let system = "You solve problems by writing short Python programs. A program computes the answer from the facts \
                  in the problem, step by step, and prints it."
        .to_string();
    let user = match approach {
        Approach::Compute => format!(
            "<problem>\n{}\n</problem>\n\nWrite a Python 3 program (standard library only) that works out the answer to this \
             problem from the facts it gives and prints only the final answer on its last line: a number, or a single word \
             or name when the answer is not a number. Let the program do every calculation: put the facts in as variables \
             and compute from them, never type in a result you worked out yourself. Print nothing else and read no input. \
             Reply with one ```python code block.",
            request.trim()
        ),
        Approach::Search => format!(
            "<problem>\n{}\n</problem>\n\nWrite a Python 3 program (standard library only) that solves this by trying every \
             possibility: generate every possible arrangement or assignment (with itertools), keep only those that satisfy \
             every fact stated in the problem, each written as a check in the program, and print the answer to the question \
             from the arrangements that remain. If they do not all give the same answer, print the word {AMBIGUOUS}. Print \
             only the final answer on the last line and read no input. Reply with one ```python code block.",
            request.trim()
        ),
    };
    (system, user)
}

/// A printed value that answers nothing: a search that found no consistent arrangement, or
/// several with different answers.
pub fn inconclusive(printed: &str) -> bool {
    let v = printed.trim().trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
    v.is_empty() || matches!(v.as_str(), "ambiguous" | "none" | "null" | "no solution" | "unknown" | "nan")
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
    // The closing lines, without asides such as "(This assumes 30-day months.)".
    let aside = |l: &str| l.starts_with('(') || l.to_lowercase().starts_with("note") || l.to_lowercase().starts_with("assum");
    let tail: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty() && !aside(l)).rev().take(2).collect();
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

/// What the program printed as its answer: its last line of output, without an "Answer:" or
/// "The answer is" in front.
pub fn printed_answer(stdout: &str) -> Option<String> {
    let line: String = stdout.lines().map(str::trim).filter(|l| !l.is_empty()).next_back()?.chars().take(120).collect();
    let value = if let Some(c) = answer_line().captures(&line) {
        c[1].to_string()
    } else if let Some(c) = answer_is().captures(&line) {
        c[1].to_string()
    } else {
        line
    };
    Some(clean(&value)).filter(|v| !v.is_empty())
}

/// A line of Python without its comment: from the first `#` outside a string literal.
fn strip_comment(line: &str) -> &str {
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for (i, c) in line.char_indices() {
        match quote {
            Some(q) => {
                if escaped {
                    escaped = false;
                } else if c == '\\' {
                    escaped = true;
                } else if c == q {
                    quote = None;
                }
            }
            None if c == '"' || c == '\'' => quote = Some(c),
            None if c == '#' => return &line[..i],
            None => {}
        }
    }
    line
}

fn code_number() -> &'static Regex {
    static CELL: OnceLock<Regex> = OnceLock::new();
    re(&CELL, r"\b\d[\d_]*(?:\.\d+)?(?:[eE][-+]?\d+)?\b")
}

fn whole_assignment() -> &'static Regex {
    static CELL: OnceLock<Regex> = OnceLock::new();
    re(&CELL, r"^[A-Za-z_]\w*\s*=\s*-?(\d[\d_]*(?:\.\d+)?(?:[eE][-+]?\d+)?)\s*$")
}

fn string_literal() -> &'static Regex {
    static CELL: OnceLock<Regex> = OnceLock::new();
    re(&CELL, r#""([^"\n]*)"|'([^'\n]*)'"#)
}

fn same_value(x: f64, y: f64) -> bool {
    (x - y).abs() <= 1e-9 * x.abs().max(y.abs()).max(1.0)
}

/// Did the program print a value typed into it rather than one it computed? A model short of
/// a method writes its own mental arithmetic into `print("Answer: 12557")`, which is no second
/// opinion. A number counts as typed in when a `print` line or a bare assignment
/// (`answer = 12557`) holds it and the problem does not state it; 0 and 1 are let through as
/// starting values. A word counts when a `print` line holds it in a string.
pub fn typed_in(source: &str, printed: &str, problem: &str) -> bool {
    let lines: Vec<&str> = source.lines().map(|l| strip_comment(l).trim()).filter(|l| !l.is_empty()).collect();
    let printing = |l: &str| l.starts_with("print(") || l.starts_with("print (");
    match as_number(printed) {
        Some((value, _, _)) => {
            let given = number().find_iter(problem).any(|m| m.as_str().replace(',', "").parse::<f64>().is_ok_and(|v| same_value(v, value)));
            if given {
                return false;
            }
            let holds = |l: &str| code_number().find_iter(l).any(|m| m.as_str().replace('_', "").parse::<f64>().is_ok_and(|v| same_value(v, value)));
            let printed_literal = lines.iter().any(|l| printing(l) && holds(l));
            let assigned_literal = !same_value(value, 0.0) && !same_value(value, 1.0) && lines.iter().any(|l| whole_assignment().is_match(l) && holds(l));
            printed_literal || assigned_literal
        }
        None => {
            let word = printed.to_lowercase();
            lines.iter().filter(|l| printing(l)).any(|l| {
                string_literal().captures_iter(l).any(|c| {
                    let text = c.get(1).or_else(|| c.get(2)).map(|m| m.as_str().to_lowercase()).unwrap_or_default();
                    // An f-string's text outside its {fields}: "Answer: {day}" holds no answer.
                    text.split_whitespace().map(|w| w.trim_matches(|c: char| !c.is_alphanumeric())).any(|w| w == word)
                })
            })
        }
    }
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
            // A program prints Python's True and False where the answer says yes or no.
            let truth = |s: String| match s.as_str() {
                "true" => "yes".to_string(),
                "false" => "no".to_string(),
                _ => s,
            };
            let (a, b) = (truth(norm(stated)), truth(norm(computed)));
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
        assert_eq!(stated_answer("She pays 1,240 in total.\n(This assumes 30-day months.)").as_deref(), Some("1,240"));
    }

    #[test]
    fn printed_answers_are_the_last_line() {
        assert_eq!(printed_answer("debug 1\n\n42\n").as_deref(), Some("42"));
        assert_eq!(printed_answer("Friday.\n").as_deref(), Some("Friday"));
        assert_eq!(printed_answer("  \n"), None);
        // Seen from the 0.8B: the program prints the answer the way the reply would.
        assert_eq!(printed_answer("Answer: 12537\n").as_deref(), Some("12537"));
        assert_eq!(printed_answer("The answer is 42.\n").as_deref(), Some("42"));
        assert_eq!(agree("12437.5", &printed_answer("Answer: 12537").unwrap()), Some(false));
    }

    #[test]
    fn a_typed_in_answer_is_no_evidence() {
        let problem = "What is the sum of all whole numbers from 37 to 162 inclusive?";
        // Seen from the 0.8B: the working is in comments and the result typed into print().
        let typed = "# Number of terms = 162 - 37 + 1 = 126\n# Sum = 126 * 199 / 2 = 12557\n\nprint(\"Answer: 12557\")\n";
        assert!(typed_in(typed, "12557", problem));
        assert!(typed_in("answer = 12557  # by the formula\nprint(answer)\n", "12557", problem));
        let computed = "def total(a, b):\n    t = 0\n    for n in range(a, b + 1):\n        t += n\n    return t\n\nprint(f\"Answer: {total(37, 162)}\")\n";
        assert!(!typed_in(computed, "12537", problem));
        assert!(!typed_in("print(126 * 199 // 2)\n", "12537", problem));
        // A value the problem states may be printed as it is.
        assert!(!typed_in("speed = 60\nprint(speed)\n", "60", "A train goes 60 km in an hour. How fast is it?"));
        // A counter that starts at 0 and stays there was still computed.
        assert!(!typed_in("count = 0\nfor x in []:\n    count += 1\nprint(count)\n", "0", problem));
        // A '#' inside a string is not a comment.
        assert!(typed_in("print(\"#1 is 12557\")\n", "12557", problem));
        // Words: a name looked up is computed, a name printed in a string is typed in.
        assert!(!typed_in("days = ['Monday', 'Friday']\nprint(days[1])\n", "Friday", "Which day?"));
        assert!(typed_in("print('Friday')\n", "Friday", "Which day?"));
        assert!(!typed_in("print(f'Answer: {day}')\n", "Friday", "Which day?"));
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
        let (system, user) = writer_prompt("A snail climbs 3 m a day. When does it get out?", Approach::Compute);
        assert!(system.contains("Python"));
        assert!(user.contains("<problem>\nA snail climbs 3 m a day. When does it get out?\n</problem>"));
        assert!(user.contains("prints only the final answer"));
        assert!(user.contains("never type in a result"));
        let (_, search) = writer_prompt("Who sits on the left?", Approach::Search);
        assert!(search.contains("trying every possibility") && search.contains(AMBIGUOUS));
    }

    #[test]
    fn searches_that_settle_nothing_are_no_evidence() {
        assert!(inconclusive("AMBIGUOUS"));
        assert!(inconclusive("None"));
        assert!(inconclusive("[]"));
        assert!(!inconclusive("Wren"));
        assert!(!inconclusive("0"));
        // Python's booleans answer yes-or-no questions.
        assert_eq!(agree("No", "False"), Some(true));
        assert_eq!(agree("Yes", "False"), Some(false));
        assert_eq!(agree("Box B", "B"), Some(true));
        assert_eq!(agree("Wednesday", "['Wednesday']"), Some(true));
    }
}
