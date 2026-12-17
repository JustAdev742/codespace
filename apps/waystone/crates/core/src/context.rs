//! Waypoint: the conversation as any model in the family can pick it up.
//!
//! A conversation is stored once, independent of the model that answered: the turns, a rolling
//! summary of older turns, the user's saved memory and project instructions. When a request is
//! routed, this module renders that state for the chosen model and its context window. Because
//! nothing model-specific is stored, a conversation can move from a small model to a large one
//! (or back) between two turns without losing its thread.
//!
//! Rendering keeps the prompt prefix stable (identity, instructions, memory, summary, then
//! turns in order) so the engine's KV cache can reuse it from one turn to the next; anything
//! that changes per request, such as retrieved passages, goes into the final user message.

use crate::engine::ChatMessage;
use crate::route::TaskKind;
use crate::store::{MemoryItem, Message};
use crate::util::estimate_tokens;
use serde::{Deserialize, Serialize};

/// Who is answering. Shown to the model so that it describes itself truthfully.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Identity {
    /// Role name in the Waystone family, e.g. "Pebble".
    pub name: String,
    /// The open-weight model actually running, e.g. "Qwen3.5-2B".
    pub base_model: String,
    /// Who trained it.
    pub publisher: String,
}

/// A retrieved passage offered to the model as a numbered source.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Passage {
    /// Citation number, starting at 1.
    pub n: usize,
    pub document_id: String,
    pub document: String,
    pub chunk_id: i64,
    pub text: String,
    pub score: f64,
}

#[derive(Debug, Clone)]
pub struct Parts<'a> {
    /// chat, code, research or create.
    pub studio: &'a str,
    pub kind: TaskKind,
    /// Project instructions written by the user.
    pub instructions: &'a str,
    /// Saved memory in scope (already filtered to enabled items).
    pub memory: &'a [MemoryItem],
    /// Rolling summary of turns that are no longer sent verbatim.
    pub summary: &'a str,
    /// Earlier turns, oldest first, excluding the message being answered.
    pub history: &'a [ChatMessage],
    /// The message being answered.
    pub user: &'a str,
    pub passages: &'a [Passage],
    /// Today's date from the device clock, e.g. "Wednesday 16 December 2026".
    pub date: &'a str,
    /// Extra guidance for the strategy in use (calculator, code format, citations).
    pub guidance: &'a str,
}

#[derive(Debug, Clone)]
pub struct Rendered {
    pub messages: Vec<ChatMessage>,
    /// Estimated prompt size in tokens.
    pub tokens: usize,
    /// Earlier turns left out because they did not fit.
    pub dropped_turns: usize,
    /// Passages left out or shortened because they did not fit.
    pub trimmed_passages: usize,
}

/// The system prompt. Short on purpose: every token here is paid for on every cold start, and
/// small models follow a few plain rules better than a long list.
pub fn system_prompt(identity: &Identity, parts: &Parts) -> String {
    let mut s = String::with_capacity(900);
    s.push_str("You are Waystone, a private AI assistant running entirely on this device. ");
    // Asked who made it, a model otherwise names its trainer as its maker or claims to be
    // Waystone's own work. Waystone did not train any of its models, and says so.
    s.push_str(&format!("The model answering is {}, Waystone's name for the open-weight model {} made by {}; Waystone did not train it. ", identity.name, identity.base_model, identity.publisher));
    s.push_str("Nothing in this conversation leaves the device.\n");
    s.push_str(&format!("Today is {} according to the device clock. ", parts.date));
    s.push_str("You cannot browse the internet or look anything up. If you do not know something, or it is not in the material you were given, say so plainly instead of guessing.\n");
    match parts.studio {
        "code" => s.push_str("You are working in the coding studio. Put code in fenced blocks with a language tag and give complete, runnable code. Keep explanations brief.\n"),
        "research" => s.push_str("You are working in research mode. Base answers on the numbered sources when they are provided and cite them like [1]. Separate what the sources state from your own inference.\n"),
        "create" => s.push_str("You are working in the creative studio as a writing partner. Match the requested form, tone and length.\n"),
        _ => s.push_str("Follow the user's instructions exactly, including any requested format or length.\n"),
    }
    if !parts.guidance.is_empty() {
        s.push_str(parts.guidance.trim());
        s.push('\n');
    }
    if !parts.instructions.trim().is_empty() {
        s.push_str("\nProject instructions from the user:\n");
        s.push_str(parts.instructions.trim());
        s.push('\n');
    }
    if !parts.memory.is_empty() {
        s.push_str("\nThings the user asked you to remember:\n");
        for m in parts.memory {
            s.push_str("- ");
            s.push_str(m.text.trim());
            s.push('\n');
        }
    }
    if !parts.summary.trim().is_empty() {
        s.push_str("\nSummary of the earlier part of this conversation:\n");
        s.push_str(parts.summary.trim());
        s.push('\n');
    }
    s.trim_end().to_string()
}

/// The final user message, with numbered sources in front of the question when there are any.
fn user_message(user: &str, passages: &[Passage]) -> String {
    if passages.is_empty() {
        return user.to_string();
    }
    let mut s = String::from("Sources:\n");
    for p in passages {
        s.push_str(&format!("[{}] {}\n{}\n\n", p.n, p.document, p.text.trim()));
    }
    s.push_str("Using only these sources, answer the following. Cite the sources you use like [1]. If they do not contain the answer, say that they do not.\n\n");
    s.push_str(user);
    s
}

fn cut_to_tokens(text: &str, tokens: usize) -> String {
    let limit = tokens.saturating_mul(3);
    if text.chars().count() <= limit {
        return text.to_string();
    }
    let mut out: String = text.chars().take(limit).collect();
    out.push_str(" […]");
    out
}

/// Render the conversation for a model with `ctx` tokens of context, keeping `reserve` tokens
/// free for the answer (and any reasoning).
pub fn render(parts: &Parts, identity: &Identity, ctx: u32, reserve: u32) -> Rendered {
    let budget = (ctx as usize).saturating_sub(reserve as usize).saturating_sub(48).max(256);
    let system = system_prompt(identity, parts);
    let mut used = estimate_tokens(&system);

    // The question always goes in. Sources share what is left with the history: at most 60%.
    let question_tokens = estimate_tokens(parts.user);
    let source_budget = budget.saturating_sub(used + question_tokens) * 6 / 10;
    let mut passages: Vec<Passage> = Vec::new();
    let mut trimmed = 0;
    let mut spent = 0;
    for p in parts.passages {
        let cost = estimate_tokens(&p.text) + 12;
        if spent + cost <= source_budget {
            spent += cost;
            passages.push(p.clone());
        } else if source_budget > spent + 120 && passages.len() < 2 {
            // Better a shortened first source than none.
            let mut short = p.clone();
            short.text = cut_to_tokens(&p.text, source_budget - spent - 12);
            spent = source_budget;
            passages.push(short);
            trimmed += 1;
        } else {
            trimmed += 1;
        }
    }
    let mut user = user_message(parts.user, &passages);
    let mut user_tokens = estimate_tokens(&user);
    if used + user_tokens > budget {
        // A message larger than the window: keep its beginning and say so.
        user = cut_to_tokens(&user, budget.saturating_sub(used + 24));
        user_tokens = estimate_tokens(&user);
    }
    used += user_tokens;

    // Earlier turns, newest first, while they fit.
    let turns: Vec<&ChatMessage> = parts.history.iter().filter(|m| m.role != "system" && (!m.content.trim().is_empty() || !m.tool_calls.is_empty())).collect();
    let mut kept: Vec<ChatMessage> = Vec::new();
    let mut dropped = 0;
    let mut full = false;
    for m in turns.iter().rev() {
        let cost = estimate_tokens(&m.content) + m.tool_calls.iter().map(|c| estimate_tokens(&c.arguments) + 8).sum::<usize>() + 6;
        if !full && used + cost <= budget {
            used += cost;
            kept.push((*m).clone());
        } else {
            full = true;
            dropped += 1;
        }
    }
    kept.reverse();
    // The kept history must start with a user turn: chat templates reject anything else, and a
    // tool result without its call means nothing.
    while kept.first().is_some_and(|m| m.role != "user") {
        kept.remove(0);
        dropped += 1;
    }

    let mut messages = Vec::with_capacity(kept.len() + 2);
    messages.push(ChatMessage::system(system));
    // When the caller is handing back tool results there is no new user message: the model
    // continues from the results.
    let continues_tools = parts.user.is_empty() && passages.is_empty() && kept.last().is_some_and(|m| m.role == "tool");
    messages.extend(kept);
    if !continues_tools {
        messages.push(ChatMessage::user(user));
    }
    Rendered { messages, tokens: used, dropped_turns: dropped, trimmed_passages: trimmed }
}

/// When the stored turns outgrow the window, the oldest ones are folded into the summary.
/// Returns how many leading turns to summarise, or `None` when everything still fits.
pub fn compaction_point(history: &[Message], ctx: u32, reserve: u32) -> Option<usize> {
    let budget = (ctx as usize).saturating_sub(reserve as usize);
    let total: usize = history.iter().map(|m| estimate_tokens(&m.content) + 6).sum();
    // Start folding when the turns alone would use more than 60% of the room.
    if total * 10 <= budget * 6 || history.len() < 6 {
        return None;
    }
    // Keep the most recent turns that fit into 35% of the room, verbatim.
    let keep_budget = budget * 35 / 100;
    let mut kept = 0;
    let mut split = history.len();
    for (i, m) in history.iter().enumerate().rev() {
        let cost = estimate_tokens(&m.content) + 6;
        if kept + cost > keep_budget {
            break;
        }
        kept += cost;
        split = i;
    }
    // Fold at a user turn so that the part kept verbatim starts with a question, even if
    // that keeps slightly more than the target.
    split = split.min(history.len() - 1);
    while split > 0 && history[split].role != "user" {
        split -= 1;
    }
    (split >= 2).then_some(split)
}

/// The request that produces a rolling summary. `earlier` is the existing summary, if any.
pub fn summary_request(earlier: &str, turns: &[Message]) -> Vec<ChatMessage> {
    let mut transcript = String::new();
    for m in turns.iter().filter(|m| m.role == "user" || m.role == "assistant") {
        let who = if m.role == "user" { "User" } else { "Assistant" };
        transcript.push_str(&format!("{who}: {}\n\n", cut_to_tokens(m.content.trim(), 500)));
    }
    let mut prompt = String::new();
    if !earlier.trim().is_empty() {
        prompt.push_str("Summary so far:\n");
        prompt.push_str(earlier.trim());
        prompt.push_str("\n\n");
    }
    prompt.push_str("Conversation to fold into the summary:\n\n");
    prompt.push_str(&transcript);
    prompt.push_str("Write an updated summary of the whole conversation in at most 180 words. Keep names, numbers, decisions, the user's preferences and any open questions. Write plain sentences, no preamble.");
    vec![
        ChatMessage::system("You compress conversations into short factual summaries. Never add information that is not in the conversation."),
        ChatMessage::user(prompt),
    ]
}

/// A conversation in portable form, for moving between devices as a file.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Capsule {
    pub format: String,
    pub version: u32,
    pub exported_at: i64,
    pub title: String,
    pub studio: String,
    pub mode: Option<String>,
    pub summary: String,
    /// How many of the leading turns the summary covers.
    #[serde(default)]
    pub summarized_turns: usize,
    pub turns: Vec<CapsuleTurn>,
    /// Memory items the user chose to include.
    #[serde(default)]
    pub memory: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CapsuleTurn {
    pub role: String,
    pub content: String,
    pub created_at: i64,
    /// Which model answered, for the record.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answered_by: Option<String>,
}

pub const CAPSULE_FORMAT: &str = "waystone.waypoint";

#[cfg(test)]
mod tests {
    use super::*;

    fn msg(seq: i64, role: &str, content: &str) -> Message {
        Message { id: format!("m{seq}"), conversation_id: "c".into(), seq, role: role.into(), content: content.into(), reasoning: String::new(), tool_calls: vec![], tool_call_id: None, attachments: vec![], route: None, created_at: seq }
    }

    fn identity() -> Identity {
        Identity { name: "Pebble".into(), base_model: "Qwen3.5-2B".into(), publisher: "Alibaba Cloud".into() }
    }

    fn chat(history: &[Message]) -> Vec<ChatMessage> {
        history.iter().map(|m| if m.role == "user" { ChatMessage::user(m.content.clone()) } else { ChatMessage::assistant(m.content.clone()) }).collect()
    }

    fn parts<'a>(history: &'a [ChatMessage], user: &'a str, passages: &'a [Passage]) -> Parts<'a> {
        Parts { studio: "chat", kind: TaskKind::Chat, instructions: "", memory: &[], summary: "", history, user, passages, date: "Wednesday 16 December 2026", guidance: "" }
    }

    #[test]
    fn identity_is_truthful_and_parts_are_ordered() {
        let memory = vec![MemoryItem { id: "1".into(), project_id: None, text: "Prefers metric units".into(), source: "user".into(), enabled: true, created_at: 0, updated_at: 0 }];
        let history = chat(&[msg(1, "user", "My dog is called Biscuit."), msg(2, "assistant", "Lovely name.")]);
        let mut p = parts(&history, "What is my dog called?", &[]);
        p.memory = &memory;
        p.instructions = "Answer in British English.";
        p.summary = "The user is planning a trip.";
        let r = render(&p, &identity(), 4096, 512);
        let sys = &r.messages[0].content;
        assert!(sys.contains("Qwen3.5-2B") && sys.contains("Pebble") && sys.contains("Alibaba Cloud"));
        // The brand is Waystone's; the model's maker is named, and Waystone claims no training.
        assert!(sys.starts_with("You are Waystone") && sys.contains("made by Alibaba Cloud") && sys.contains("Waystone did not train it"));
        assert!(sys.contains("16 December 2026") && sys.contains("cannot browse"));
        assert!(sys.contains("Prefers metric units") && sys.contains("British English") && sys.contains("planning a trip"));
        let roles: Vec<&str> = r.messages.iter().map(|m| m.role.as_str()).collect();
        assert_eq!(roles, ["system", "user", "assistant", "user"]);
        assert_eq!(r.messages[3].content, "What is my dog called?");
        assert_eq!(r.dropped_turns, 0);
    }

    #[test]
    fn the_prefix_is_stable_from_one_turn_to_the_next() {
        let mut history = chat(&[msg(1, "user", "First question"), msg(2, "assistant", "First answer")]);
        let a = render(&parts(&history, "Second question", &[]), &identity(), 4096, 512);
        history.push(ChatMessage::user("Second question"));
        history.push(ChatMessage::assistant("Second answer"));
        let b = render(&parts(&history, "Third question", &[]), &identity(), 4096, 512);
        // Everything sent last time is an exact prefix of what is sent now.
        for (x, y) in a.messages.iter().zip(b.messages.iter()) {
            assert_eq!((x.role.as_str(), x.content.as_str()), (y.role.as_str(), y.content.as_str()));
        }
    }

    #[test]
    fn old_turns_are_dropped_before_the_question() {
        let long = "word ".repeat(400);
        let history: Vec<Message> = (0..20).map(|i| msg(i, if i % 2 == 0 { "user" } else { "assistant" }, &format!("{i} {long}"))).collect();
        let r = render(&parts(&chat(&history), "And the final question?", &[]), &identity(), 4096, 512);
        assert!(r.dropped_turns > 0);
        assert!(r.tokens <= 4096 - 512);
        assert_eq!(r.messages.last().unwrap().content, "And the final question?");
        assert_eq!(r.messages[1].role, "user", "kept history starts with a user turn");
        // The most recent turn is the one that survives.
        assert!(r.messages[r.messages.len() - 2].content.starts_with("19 "));
        let split = compaction_point(&history, 4096, 512).unwrap();
        assert!(split >= 2 && split < history.len() && history[split].role == "user");
        assert!(compaction_point(&history[..4], 4096, 512).is_none());
        let req = summary_request("Earlier: greetings.", &history[..split]);
        assert!(req[1].content.contains("Earlier: greetings.") && req[1].content.contains("User: 0 word"));
    }

    #[test]
    fn sources_are_numbered_and_fitted() {
        let passages: Vec<Passage> = (1..=6).map(|n| Passage { n, document_id: "d".into(), document: format!("report-{n}.pdf"), chunk_id: n as i64, text: "fact ".repeat(300), score: 1.0 }).collect();
        let r = render(&parts(&[], "What does the report say?", &passages), &identity(), 4096, 512);
        let user = &r.messages.last().unwrap().content;
        assert!(user.starts_with("Sources:\n[1] report-1.pdf"));
        assert!(user.contains("Cite the sources") && user.ends_with("What does the report say?"));
        assert!(r.trimmed_passages > 0, "six long passages cannot all fit a 4k window");
        assert!(r.tokens <= 4096 - 512);
        let small = render(&parts(&[], &"x".repeat(40_000), &[]), &identity(), 2048, 256);
        assert!(small.tokens <= 2048 - 256 + 32);
    }
}
