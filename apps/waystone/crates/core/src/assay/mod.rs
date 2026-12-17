//! Assay: checking answers instead of trusting them.
//!
//! A small model's answer is a draft until something independent has checked it. Assay holds
//! the checks Waystone can run locally: exact arithmetic ([`calc`]), executing code against
//! tests in the sandbox ([`code`]), and the declarative graders used for on-device calibration
//! ([`grade`]). The router uses their verdicts to decide whether to accept a draft, repair it,
//! or hand the task to a stronger model.

pub mod audit;
pub mod calc;
pub mod code;
pub mod grade;
pub mod instruct;
pub mod probe;
pub mod program;

use serde::{Deserialize, Serialize};

/// The outcome of one check, shown on the route card under an answer.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Check {
    /// Short machine name, e.g. "python_tests", "calculator", "json", "confidence".
    pub name: String,
    pub passed: bool,
    /// One sentence a person can read.
    pub detail: String,
}

impl Check {
    pub fn new(name: &str, passed: bool, detail: impl Into<String>) -> Self {
        Check { name: name.to_string(), passed, detail: detail.into() }
    }
}
