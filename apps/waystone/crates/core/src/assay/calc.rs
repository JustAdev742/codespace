//! An exact calculator.
//!
//! Small language models are unreliable at arithmetic, and no amount of prompting fixes that.
//! Waystone gives them this instead: a deterministic evaluator with exact integer arithmetic
//! (128-bit, overflow-checked) that needs no interpreter, so it works on a phone as well as on a
//! workstation. It is exposed to models as the `calculator` tool.

use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Num {
    Int(i128),
    Float(f64),
}

impl Num {
    pub fn as_f64(self) -> f64 {
        match self {
            Num::Int(i) => i as f64,
            Num::Float(f) => f,
        }
    }
    fn from_f64(f: f64) -> Num {
        Num::Float(f)
    }
    /// Integers that came out of float maths (e.g. 0.5 * 4) are shown and treated as integers.
    fn normalised(self) -> Num {
        match self {
            Num::Float(f) if f.is_finite() && f.fract() == 0.0 && f.abs() < 9.0e15 => Num::Int(f as i128),
            other => other,
        }
    }
}

impl fmt::Display for Num {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.normalised() {
            Num::Int(i) => write!(out, "{i}"),
            Num::Float(f) => {
                if !f.is_finite() {
                    return write!(out, "{f}");
                }
                // Twelve significant digits, without trailing zeros or binary noise.
                let mag = f.abs().log10().floor() as i32;
                let decimals = (11 - mag).clamp(0, 15) as usize;
                let s = format!("{f:.decimals$}");
                let s = if s.contains('.') { s.trim_end_matches('0').trim_end_matches('.').to_string() } else { s };
                write!(out, "{s}")
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Num(Num),
    Ident(String),
    Op(&'static str),
    LParen,
    RParen,
    Comma,
}

fn tokenize(src: &str) -> Result<Vec<Tok>, String> {
    let chars: Vec<char> = src.chars().collect();
    let mut toks = Vec::new();
    let mut i = 0;
    // Depth of parentheses opened by function calls: inside them a comma separates arguments,
    // elsewhere "1,234,567" is one number.
    let mut call_depth: Vec<bool> = Vec::new();
    while i < chars.len() {
        let c = chars[i];
        if c.is_whitespace() || c == '$' || c == '€' || c == '£' || c == '_' {
            i += 1;
            continue;
        }
        if c.is_ascii_digit() || (c == '.' && chars.get(i + 1).is_some_and(|d| d.is_ascii_digit())) {
            let mut s = String::new();
            let in_call = call_depth.last().copied().unwrap_or(false);
            let mut seen_dot = false;
            while i < chars.len() {
                let d = chars[i];
                if d.is_ascii_digit() {
                    s.push(d);
                } else if d == '.' && !seen_dot && chars.get(i + 1).is_some_and(|x| x.is_ascii_digit()) {
                    seen_dot = true;
                    s.push('.');
                } else if d == ',' && !in_call && !seen_dot && chars[i + 1..].iter().take(3).filter(|x| x.is_ascii_digit()).count() == 3 && !chars.get(i + 4).is_some_and(|x| x.is_ascii_digit()) {
                    // thousands separator
                } else if (d == 'e' || d == 'E') && chars.get(i + 1).is_some_and(|x| x.is_ascii_digit() || ((*x == '-' || *x == '+') && chars.get(i + 2).is_some_and(|y| y.is_ascii_digit()))) {
                    seen_dot = true; // scientific notation is a float
                    s.push('e');
                    i += 1;
                    s.push(chars[i]);
                } else {
                    break;
                }
                i += 1;
            }
            let n = if seen_dot {
                Num::Float(s.parse::<f64>().map_err(|_| format!("'{s}' is not a number"))?)
            } else {
                match s.parse::<i128>() {
                    Ok(v) => Num::Int(v),
                    Err(_) => Num::Float(s.parse::<f64>().map_err(|_| format!("'{s}' is not a number"))?),
                }
            };
            toks.push(Tok::Num(n));
            continue;
        }
        if c.is_alphabetic() {
            let mut s = String::new();
            while i < chars.len() && (chars[i].is_alphanumeric() || chars[i] == '_') {
                s.push(chars[i].to_ascii_lowercase());
                i += 1;
            }
            toks.push(Tok::Ident(s));
            continue;
        }
        let two: String = chars[i..(i + 2).min(chars.len())].iter().collect();
        let op: Option<(&'static str, usize)> = match two.as_str() {
            "**" => Some(("^", 2)),
            "//" => Some(("//", 2)),
            _ => match c {
                '+' => Some(("+", 1)),
                '-' | '−' | '–' => Some(("-", 1)),
                '*' | '×' | '·' => Some(("*", 1)),
                '/' | '÷' => Some(("/", 1)),
                '^' => Some(("^", 1)),
                '%' => Some(("%", 1)),
                '!' => Some(("!", 1)),
                _ => None,
            },
        };
        if let Some((o, len)) = op {
            toks.push(Tok::Op(o));
            i += len;
            continue;
        }
        match c {
            '(' => {
                call_depth.push(matches!(toks.last(), Some(Tok::Ident(_))));
                toks.push(Tok::LParen);
            }
            ')' => {
                call_depth.pop();
                toks.push(Tok::RParen);
            }
            ',' | ';' => toks.push(Tok::Comma),
            '=' if i + 1 == chars.len() => {} // a trailing "=" as in "2+2="
            _ => return Err(format!("unexpected character '{c}'")),
        }
        i += 1;
    }
    Ok(toks)
}

struct Parser {
    toks: Vec<Tok>,
    pos: usize,
    depth: u32,
}

fn int_pow(base: i128, exp: i128) -> Option<i128> {
    if !(0..=4096).contains(&exp) {
        return None;
    }
    base.checked_pow(exp as u32)
}

fn factorial(n: Num) -> Result<Num, String> {
    match n.normalised() {
        Num::Int(i) if (0..=33).contains(&i) => Ok(Num::Int((1..=i).product())),
        Num::Int(i) if (34..=170).contains(&i) => Ok(Num::Float((1..=i).map(|k| k as f64).product())),
        _ => Err("factorial needs a whole number between 0 and 170".into()),
    }
}

fn comb(n: Num, k: Num) -> Result<Num, String> {
    match (n.normalised(), k.normalised()) {
        (Num::Int(n), Num::Int(k)) if n >= 0 && k >= 0 => {
            if k > n {
                return Ok(Num::Int(0));
            }
            let k = k.min(n - k);
            let mut r: i128 = 1;
            for i in 0..k {
                r = r.checked_mul(n - i).ok_or("result is too large")? / (i + 1);
            }
            Ok(Num::Int(r))
        }
        _ => Err("comb needs two whole numbers, n >= 0 and k >= 0".into()),
    }
}

fn gcd(a: i128, b: i128) -> i128 {
    let (mut a, mut b) = (a.abs(), b.abs());
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

impl Parser {
    fn peek(&self) -> Option<&Tok> {
        self.toks.get(self.pos)
    }
    fn eat_op(&mut self, op: &str) -> bool {
        if matches!(self.peek(), Some(Tok::Op(o)) if *o == op) {
            self.pos += 1;
            true
        } else {
            false
        }
    }

    fn expr(&mut self) -> Result<Num, String> {
        self.depth += 1;
        if self.depth > 200 {
            return Err("expression is nested too deeply".into());
        }
        let mut v = self.term()?;
        loop {
            if self.eat_op("+") {
                let r = self.term()?;
                v = arith(v, r, i128::checked_add, |a, b| a + b);
            } else if self.eat_op("-") {
                let r = self.term()?;
                v = arith(v, r, i128::checked_sub, |a, b| a - b);
            } else {
                break;
            }
        }
        self.depth -= 1;
        Ok(v)
    }

    fn term(&mut self) -> Result<Num, String> {
        let mut v = self.unary()?;
        loop {
            if self.eat_op("*") || matches!(self.peek(), Some(Tok::Ident(w)) if w == "of" || w == "x" || w == "times") && { self.pos += 1; true } {
                let r = self.unary()?;
                v = arith(v, r, i128::checked_mul, |a, b| a * b);
            } else if self.eat_op("/") {
                let r = self.unary()?;
                if r.as_f64() == 0.0 {
                    return Err("division by zero".into());
                }
                v = match (v, r) {
                    (Num::Int(a), Num::Int(b)) if a % b == 0 => Num::Int(a / b),
                    _ => Num::from_f64(v.as_f64() / r.as_f64()),
                };
            } else if self.eat_op("//") {
                let r = self.unary()?;
                if r.as_f64() == 0.0 {
                    return Err("division by zero".into());
                }
                v = match (v, r) {
                    (Num::Int(a), Num::Int(b)) => Num::Int(a.div_euclid(b)),
                    _ => Num::from_f64((v.as_f64() / r.as_f64()).floor()),
                };
            } else if matches!(self.peek(), Some(Tok::Ident(w)) if w == "mod") {
                self.pos += 1;
                let r = self.unary()?;
                v = modulo(v, r)?;
            } else if matches!(self.peek(), Some(Tok::LParen)) {
                // implicit multiplication: 2(3+4)
                let r = self.unary()?;
                v = arith(v, r, i128::checked_mul, |a, b| a * b);
            } else {
                break;
            }
        }
        Ok(v)
    }

    fn unary(&mut self) -> Result<Num, String> {
        if self.eat_op("-") {
            let v = self.unary()?;
            return Ok(match v {
                Num::Int(i) => i.checked_neg().map(Num::Int).unwrap_or(Num::Float(-(i as f64))),
                Num::Float(f) => Num::Float(-f),
            });
        }
        if self.eat_op("+") {
            return self.unary();
        }
        self.power()
    }

    fn power(&mut self) -> Result<Num, String> {
        let base = self.postfix()?;
        if self.eat_op("^") {
            let exp = self.unary()?; // right-associative, and binds tighter than unary minus on the left
            return Ok(match (base, exp.normalised()) {
                (Num::Int(b), Num::Int(e)) if e >= 0 => int_pow(b, e).map(Num::Int).unwrap_or_else(|| Num::Float((b as f64).powf(e as f64))),
                _ => Num::Float(base.as_f64().powf(exp.as_f64())),
            });
        }
        Ok(base)
    }

    fn postfix(&mut self) -> Result<Num, String> {
        let mut v = self.primary()?;
        loop {
            if self.eat_op("!") {
                v = factorial(v)?;
            } else if matches!(self.peek(), Some(Tok::Op("%"))) {
                // "%" is a percent sign unless a value follows it, in which case it is modulo.
                let next_is_value = matches!(self.toks.get(self.pos + 1), Some(Tok::Num(_)) | Some(Tok::LParen)) || matches!(self.toks.get(self.pos + 1), Some(Tok::Ident(w)) if w != "of");
                self.pos += 1;
                if next_is_value {
                    let r = self.unary()?;
                    v = modulo(v, r)?;
                } else {
                    v = Num::from_f64(v.as_f64() / 100.0);
                }
            } else {
                break;
            }
        }
        Ok(v)
    }

    fn args(&mut self) -> Result<Vec<Num>, String> {
        let mut args = Vec::new();
        if matches!(self.peek(), Some(Tok::RParen)) {
            self.pos += 1;
            return Ok(args);
        }
        loop {
            args.push(self.expr()?);
            match self.peek() {
                Some(Tok::Comma) => self.pos += 1,
                Some(Tok::RParen) => {
                    self.pos += 1;
                    return Ok(args);
                }
                _ => return Err("expected ',' or ')' in function arguments".into()),
            }
        }
    }

    fn primary(&mut self) -> Result<Num, String> {
        match self.peek().cloned() {
            Some(Tok::Num(n)) => {
                self.pos += 1;
                Ok(n)
            }
            Some(Tok::LParen) => {
                self.pos += 1;
                let v = self.expr()?;
                match self.peek() {
                    Some(Tok::RParen) => {
                        self.pos += 1;
                        Ok(v)
                    }
                    _ => Err("missing ')'".into()),
                }
            }
            Some(Tok::Ident(name)) => {
                self.pos += 1;
                if matches!(self.peek(), Some(Tok::LParen)) {
                    self.pos += 1;
                    let a = self.args()?;
                    return call(&name, &a);
                }
                match name.as_str() {
                    "pi" => Ok(Num::Float(std::f64::consts::PI)),
                    "e" => Ok(Num::Float(std::f64::consts::E)),
                    _ => Err(format!("unknown name '{name}' (variables are not supported; write the numbers out)")),
                }
            }
            Some(t) => Err(format!("unexpected {t:?}")),
            None => Err("the expression ended unexpectedly".into()),
        }
    }
}

fn arith(a: Num, b: Num, int: fn(i128, i128) -> Option<i128>, float: fn(f64, f64) -> f64) -> Num {
    match (a, b) {
        (Num::Int(x), Num::Int(y)) => int(x, y).map(Num::Int).unwrap_or_else(|| Num::Float(float(x as f64, y as f64))),
        _ => Num::Float(float(a.as_f64(), b.as_f64())),
    }
}

fn modulo(a: Num, b: Num) -> Result<Num, String> {
    if b.as_f64() == 0.0 {
        return Err("modulo by zero".into());
    }
    Ok(match (a, b) {
        (Num::Int(x), Num::Int(y)) => Num::Int(x.rem_euclid(y)),
        _ => Num::Float(a.as_f64().rem_euclid(b.as_f64())),
    })
}

fn call(name: &str, a: &[Num]) -> Result<Num, String> {
    let need = |n: usize| if a.len() == n { Ok(()) } else { Err(format!("{name} takes {n} argument{}", if n == 1 { "" } else { "s" })) };
    let f1 = |f: fn(f64) -> f64| -> Result<Num, String> {
        need(1)?;
        Ok(Num::Float(f(a[0].as_f64())))
    };
    let at_least_one = || if a.is_empty() { Err(format!("{name} needs at least one argument")) } else { Ok(()) };
    match name {
        "sqrt" => {
            need(1)?;
            let x = a[0].as_f64();
            if x < 0.0 {
                return Err("square root of a negative number".into());
            }
            Ok(Num::Float(x.sqrt()))
        }
        "cbrt" => f1(f64::cbrt),
        "abs" => {
            need(1)?;
            Ok(match a[0] {
                Num::Int(i) => Num::Int(i.abs()),
                Num::Float(f) => Num::Float(f.abs()),
            })
        }
        "floor" => f1(f64::floor),
        "ceil" => f1(f64::ceil),
        "exp" => f1(f64::exp),
        "ln" => f1(f64::ln),
        "log2" => f1(f64::log2),
        "log10" => f1(f64::log10),
        "sin" => f1(f64::sin),
        "cos" => f1(f64::cos),
        "tan" => f1(f64::tan),
        "log" => match a.len() {
            1 => Ok(Num::Float(a[0].as_f64().log10())),
            2 => Ok(Num::Float(a[0].as_f64().ln() / a[1].as_f64().ln())),
            _ => Err("log takes 1 or 2 arguments".into()),
        },
        "round" => match a.len() {
            1 => Ok(Num::Float(a[0].as_f64().round())),
            2 => {
                let p = 10f64.powi(a[1].as_f64() as i32);
                Ok(Num::Float((a[0].as_f64() * p).round() / p))
            }
            _ => Err("round takes 1 or 2 arguments".into()),
        },
        "pow" => {
            need(2)?;
            Ok(match (a[0], a[1].normalised()) {
                (Num::Int(b), Num::Int(e)) if e >= 0 => int_pow(b, e).map(Num::Int).unwrap_or_else(|| Num::Float((b as f64).powf(e as f64))),
                _ => Num::Float(a[0].as_f64().powf(a[1].as_f64())),
            })
        }
        "mod" => {
            need(2)?;
            modulo(a[0], a[1])
        }
        "min" | "max" => {
            at_least_one()?;
            let pick = a.iter().copied().reduce(|x, y| if (name == "min") == (y.as_f64() < x.as_f64()) { y } else { x }).unwrap();
            Ok(pick)
        }
        "sum" => Ok(a.iter().copied().fold(Num::Int(0), |x, y| arith(x, y, i128::checked_add, |p, q| p + q))),
        "avg" | "mean" | "average" => {
            at_least_one()?;
            Ok(Num::Float(a.iter().map(|x| x.as_f64()).sum::<f64>() / a.len() as f64))
        }
        "factorial" | "fact" => {
            need(1)?;
            factorial(a[0])
        }
        "comb" | "ncr" | "choose" | "binomial" => {
            need(2)?;
            comb(a[0], a[1])
        }
        "perm" | "npr" => {
            need(2)?;
            match (a[0].normalised(), a[1].normalised()) {
                (Num::Int(n), Num::Int(k)) if n >= 0 && k >= 0 && k <= n => {
                    let mut r: i128 = 1;
                    for i in 0..k {
                        r = r.checked_mul(n - i).ok_or("result is too large")?;
                    }
                    Ok(Num::Int(r))
                }
                (Num::Int(_), Num::Int(_)) => Ok(Num::Int(0)),
                _ => Err("perm needs two whole numbers".into()),
            }
        }
        "gcd" | "lcm" => {
            at_least_one()?;
            let mut acc: i128 = 0;
            for (i, x) in a.iter().enumerate() {
                let Num::Int(v) = x.normalised() else { return Err(format!("{name} needs whole numbers")) };
                acc = if i == 0 {
                    v.abs()
                } else if name == "gcd" {
                    gcd(acc, v)
                } else {
                    let g = gcd(acc, v);
                    if g == 0 { 0 } else { (acc / g).checked_mul(v.abs()).ok_or("result is too large")? }
                };
            }
            Ok(Num::Int(acc))
        }
        _ => Err(format!("unknown function '{name}'")),
    }
}

/// Evaluate an arithmetic expression.
pub fn evaluate(expression: &str) -> Result<Num, String> {
    if expression.len() > 2000 {
        return Err("expression is too long".into());
    }
    let toks = tokenize(expression)?;
    if toks.is_empty() {
        return Err("the expression is empty".into());
    }
    let mut p = Parser { toks, pos: 0, depth: 0 };
    let v = p.expr()?;
    if p.pos != p.toks.len() {
        return Err(format!("could not understand the expression after position {}", p.pos));
    }
    let v = v.normalised();
    if !v.as_f64().is_finite() {
        return Err("the result is not a finite number".into());
    }
    Ok(v)
}

/// Evaluate and format for a model or a person.
pub fn evaluate_to_string(expression: &str) -> Result<String, String> {
    evaluate(expression).map(|v| v.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(s: &str) -> String {
        evaluate_to_string(s).unwrap_or_else(|e| format!("ERR {e}"))
    }

    #[test]
    fn integer_arithmetic_is_exact() {
        assert_eq!(ev("4321 * 4043"), "17469803");
        assert_eq!(ev("123456789 * 987654321"), "121932631112635269");
        assert_eq!(ev("2^100"), "1267650600228229401496703205376");
        assert_eq!(ev("2**10 - 24"), "1000");
        assert_eq!(ev("17 // 5"), "3");
        assert_eq!(ev("17 % 5"), "2");
        assert_eq!(ev("17 mod 5"), "2");
        assert_eq!(ev("-7 // 2"), "-4");
        assert_eq!(ev("100 / 4"), "25");
        assert_eq!(ev("20!"), "2432902008176640000");
        assert_eq!(ev("comb(11, 4)"), "330");
        assert_eq!(ev("C(6,1)"), "ERR unknown function 'c'");
        assert_eq!(ev("perm(5, 2) + gcd(84, 36) + lcm(4, 6)"), "44");
    }

    #[test]
    fn precedence_and_grouping() {
        assert_eq!(ev("2 + 3 * 4"), "14");
        assert_eq!(ev("(2 + 3) * 4"), "20");
        assert_eq!(ev("2 ^ 3 ^ 2"), "512");
        assert_eq!(ev("-2 ^ 2"), "-4");
        assert_eq!(ev("2(3 + 4)"), "14");
        assert_eq!(ev("10 - 4 - 3"), "3");
        assert_eq!(ev("3 × 4 ÷ 6"), "2");
    }

    #[test]
    fn decimals_percentages_and_separators() {
        assert_eq!(ev("0.1 + 0.2"), "0.3");
        assert_eq!(ev("18.5% of 2,340"), "432.9");
        assert_eq!(ev("15% * 80"), "12");
        assert_eq!(ev("1,234,567 + 1"), "1234568");
        assert_eq!(ev("$1,250.50 * 3"), "3751.5");
        assert_eq!(ev("max(1,234)"), "234", "inside a call a comma separates arguments");
        assert_eq!(ev("7 / 2"), "3.5");
        assert_eq!(ev("1 / 3"), "0.333333333333");
        assert_eq!(ev("round(2/3, 2)"), "0.67");
        assert_eq!(ev("1e3 + 1"), "1001");
        assert_eq!(ev("sqrt(144) + cbrt(27)"), "15");
        assert_eq!(ev("mean(2, 4, 9)"), "5");
        assert_eq!(ev("2+2="), "4");
    }

    #[test]
    fn errors_are_explained_not_panics() {
        assert!(ev("1 / 0").starts_with("ERR division by zero"));
        assert!(ev("").starts_with("ERR"));
        assert!(ev("2 +").starts_with("ERR"));
        assert!(ev("x + 1").contains("unknown name"));
        assert!(ev("import os").starts_with("ERR"));
        assert!(ev("sqrt(-1)").starts_with("ERR"));
        assert!(ev(&"(".repeat(500)).starts_with("ERR"));
        assert!(ev("9^9^9^9").starts_with("ERR"), "overflow to infinity is an error, not a wrong number");
        assert!(ev("200!").starts_with("ERR"));
    }
}
