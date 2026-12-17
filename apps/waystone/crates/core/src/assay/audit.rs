//! Arithmetic audit: re-compute every equation a model wrote.
//!
//! Small models reason about quantities better than they multiply. When an answer contains
//! statements such as `18 / 3 × 4 = 26`, the left side can be evaluated exactly and compared
//! with what the model claimed. A mismatch is hard evidence that the answer needs repair; no
//! second model is needed to notice it.
//!
//! The audit is deliberately conservative. Only plain arithmetic over literal numbers is
//! checked; anything with words or variables in it is skipped, and when the text before an
//! equation is ambiguous ("Step 2. 3 + 4 = 7") every reading is tried before an error is
//! reported.

use super::calc;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Mistake {
    /// The expression as the model wrote it.
    pub expression: String,
    /// What the model said it equals.
    pub claimed: String,
    /// What it actually equals.
    pub actual: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Audit {
    /// Equations that could be evaluated.
    pub checked: usize,
    pub mistakes: Vec<Mistake>,
}

impl Audit {
    pub fn clean(&self) -> bool {
        self.mistakes.is_empty()
    }
}

fn equation_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    // Left side: digits, brackets, operators and spaces. Right side: one number.
    RE.get_or_init(|| Regex::new(r"(?P<lhs>[\d(][\d\s.,+\-*/^()%]*?)\s*(?P<op>=|≈|≃|~=)\s*(?P<cur>[$€£]?)\s*(?P<rhs>-?\d[\d,]*(?:\.\d+)?)(?P<pct>\s?%)?").unwrap())
}

fn times_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(\d|\))\s*[x×·⋅]\s*(\d|\()").unwrap())
}

fn latex_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\\(times|cdot|div)\b").unwrap())
}

fn frac_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\\[dt]?frac\{([^{}]+)\}\{([^{}]+)\}").unwrap())
}

/// Rewrite the notations models use into plain operators and drop markup.
fn normalise(text: &str) -> String {
    let mut s = text.replace('−', "-").replace('–', "-").replace('÷', "/").replace("\\%", "%").replace("\\$", " ").replace("\\,", "").replace("\\left", "").replace("\\right", "");
    s = frac_re().replace_all(&s, "($1)/($2)").into_owned();
    s = latex_re().replace_all(&s, |c: &regex::Captures| if &c[1] == "div" { "/" } else { "*" }).into_owned();
    // "3 x 4" and "3 × 4" (twice: matches overlap in "2 x 3 x 4").
    for _ in 0..2 {
        s = times_re().replace_all(&s, "$1 * $2").into_owned();
    }
    s = s.replace("% of ", "% * ");
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '*' && chars.get(i + 1) == Some(&'*') {
            // `**` is a power between numbers and bold markup anywhere else.
            let prev = if i > 0 { chars[i - 1] } else { ' ' };
            let next = chars.get(i + 2).copied().unwrap_or(' ');
            let power = (prev.is_ascii_digit() || prev == ')') && (next.is_ascii_digit() || next == '(' || next == '-');
            out.push(if power { '^' } else { ' ' });
            i += 2;
            continue;
        }
        out.push(if matches!(c, '$' | '€' | '£' | '_' | '`') { ' ' } else { c });
        i += 1;
    }
    out.replace("\\(", " ").replace("\\)", " ").replace("\\[", " ").replace("\\]", " ")
}

fn colloquial_percent_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    // "40 + 25%" usually means "40 plus 25% of 40", which is not what the symbols say.
    RE.get_or_init(|| Regex::new(r"[+-]\s*\d+(?:\.\d+)?\s?%").unwrap())
}

fn decimals(number: &str) -> usize {
    number.split_once('.').map(|(_, frac)| frac.len()).unwrap_or(0)
}

fn has_operator(expr: &str) -> bool {
    // A leading sign is not an operation.
    expr.trim_start_matches(['-', '+', ' ', '(']).chars().any(|c| matches!(c, '+' | '-' | '*' | '/' | '^' | '%'))
}

fn balanced(expr: &str) -> bool {
    let mut depth = 0i32;
    for c in expr.chars() {
        match c {
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth < 0 {
                    return false;
                }
            }
            _ => {}
        }
    }
    depth == 0
}

fn agrees(actual: f64, claimed: f64, places: usize, approximate: bool) -> bool {
    let diff = (actual - claimed).abs();
    let exact = 1e-9 * actual.abs().max(1.0);
    if diff <= exact {
        return true;
    }
    // A whole-number result leaves nothing to round; anything else may be rounded or
    // truncated to the precision the model wrote.
    let whole = (actual - actual.round()).abs() <= exact;
    if !whole && diff < 10f64.powi(-(places as i32)) {
        return true;
    }
    approximate && diff <= 0.02 * actual.abs().max(claimed.abs())
}

/// Re-compute the equations in `text`.
pub fn audit(text: &str) -> Audit {
    let text = normalise(text);
    let mut out = Audit::default();
    for line in text.lines() {
        // Markdown tables and long digit strings (dates, phone numbers) are not equations.
        for cap in equation_re().captures_iter(line) {
            let lhs_full = cap["lhs"].trim();
            // "2 + 3 = 4 + 1" and "= 3 600": the right side is more than the one number matched.
            let rest = line[cap.get(0).map(|m| m.end()).unwrap_or(0)..].trim_start();
            let continues = rest.starts_with(['+', '-', '*', '/', '^']) || rest.chars().next().is_some_and(|c| c.is_ascii_digit());
            if continues || colloquial_percent_re().is_match(lhs_full) {
                continue;
            }
            let rhs_text = cap["rhs"].replace(',', "");
            let Ok(claimed) = rhs_text.parse::<f64>() else { continue };
            let percent = cap.name("pct").is_some();
            let approximate = &cap["op"] != "=";
            let places = decimals(&rhs_text);

            // Candidate readings: the full left side, then each suffix starting at a later word.
            let tokens: Vec<&str> = lhs_full.split_whitespace().collect();
            let mut readings: Vec<String> = Vec::new();
            for start in 0..tokens.len() {
                if !tokens[start].starts_with(|c: char| c.is_ascii_digit() || c == '(' || c == '-') {
                    continue;
                }
                let reading = tokens[start..].join(" ");
                if has_operator(&reading) && balanced(&reading) {
                    readings.push(reading);
                }
            }
            let mut evaluated: Vec<(String, f64)> = Vec::new();
            for reading in readings {
                // A trailing list separator ("1, 2 + 3") makes the reading meaningless.
                if reading.contains(", ") || reading.contains(". ") {
                    continue;
                }
                if let Ok(value) = calc::evaluate(&reading) {
                    let value = value.as_f64();
                    if value.is_finite() {
                        evaluated.push((reading, value));
                    }
                }
            }
            if evaluated.is_empty() {
                continue;
            }
            out.checked += 1;
            let ok = evaluated.iter().any(|(_, v)| agrees(*v, claimed, places, approximate) || (percent && agrees(*v * 100.0, claimed, places, approximate)) || (percent && agrees(*v, claimed / 100.0, places + 2, approximate)));
            if !ok {
                // Report the tightest reading: the shortest expression that still parses.
                let (expr, value) = evaluated.last().cloned().unwrap_or_default();
                let actual = if percent && value.abs() <= 1.0 { format_number(value * 100.0) + "%" } else { format_number(value) };
                let mistake = Mistake { expression: expr, claimed: format!("{}{}", rhs_text, if percent { "%" } else { "" }), actual };
                if !out.mistakes.contains(&mistake) {
                    out.mistakes.push(mistake);
                }
            }
        }
    }
    out
}

fn format_number(v: f64) -> String {
    if v.fract() == 0.0 && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else {
        let s = format!("{v:.6}");
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

/// One sentence describing the mistakes, for a repair prompt or the route card.
pub fn describe(audit: &Audit) -> String {
    if audit.mistakes.is_empty() {
        return match audit.checked {
            0 => "no arithmetic to check".to_string(),
            1 => "1 calculation re-computed, correct".to_string(),
            n => format!("{n} calculations re-computed, all correct"),
        };
    }
    audit.mistakes.iter().map(|m| format!("{} is {}, not {}", m.expression, m.actual, m.claimed)).collect::<Vec<_>>().join("; ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn correct_working_passes() {
        let a = audit("18 pens is 18 / 3 = 6 groups.\n6 × 4 = $24\nAnswer: 24");
        assert_eq!(a.checked, 2);
        assert!(a.clean(), "{a:?}");
        assert!(audit("Total: 3 * 18 + 2 * 45 + 30 = 174").clean());
        assert!(audit("1/3 = 0.33 and 2/3 ≈ 0.67").clean());
        assert!(audit("15% of 80 = 12").clean());
        assert!(audit("5/20 = 25%").clean());
        assert!(audit("**Step 2.** 3 + 4 = 7").clean());
        assert!(audit("In 2024, 12 - 5 = 7 remained").clean());
        assert!(audit("$\\frac{3}{4} \\times 100 = 75$").clean());
        assert!(audit("1,200 x 3 = 3,600").clean());
        assert!(audit("(2 + 3) * 4 = 20").clean());
        assert!(audit("2^10 = 1024").clean());
        assert!(audit("17 mod 5 is fine, and 7 - 10 = -3").clean());
    }

    #[test]
    fn wrong_arithmetic_is_caught() {
        let a = audit("First, 18 / 3 = 6.\nThen 6 × 4 = 26.\nAnswer: 26");
        assert_eq!(a.mistakes.len(), 1, "{a:?}");
        assert_eq!(a.mistakes[0], Mistake { expression: "6 * 4".into(), claimed: "26".into(), actual: "24".into() });
        assert!(describe(&a).contains("6 * 4 is 24, not 26"));
        assert!(!audit("17 * 23 = 381").clean());
        assert!(!audit("Step 3. 462462 / 42 = 11010").clean());
        assert!(!audit("0.185 * 2340 = 423.9").clean());
        assert!(!audit("2/3 = 0.7 and 100 - 37 = 67").clean());
    }

    #[test]
    fn non_arithmetic_is_ignored() {
        for text in ["x = 5", "Let n = 12 be the count", "The date 2024-05-03 = launch day", "a + b = 10", "Score: 3 = good", "version 1.2.3 = stable", "f(2) = 4", "items 1, 2 + 3 = odd"] {
            let a = audit(text);
            assert!(a.clean(), "{text}: {a:?}");
        }
        assert_eq!(audit("No numbers here.").checked, 0);
        assert_eq!(describe(&audit("nothing")), "no arithmetic to check");
    }
}
