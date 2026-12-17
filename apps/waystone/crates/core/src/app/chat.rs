//! Conversations: one turn, from the user's message to the stored answer and its route card.

use super::agent::AgentInput;
use super::{App, AppEvent};
use crate::context::{self, CAPSULE_FORMAT, Capsule, CapsuleTurn, Parts, Passage};
use crate::engine::{ChatMessage, ChatRequest, Sampling, Thinking};
use crate::error::{Error, Result};
use crate::retrieve;
use crate::route::{self, Candidate, Classification, ClassifyInput, Mode, PlanInput, TaskKind};
use crate::store::{Conversation, Message, NewMessage};
use crate::turn::{FLOORS_SETTING, Floors, TurnEvent, TurnInput};
use crate::util::{clip, estimate_tokens, now_ms};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};
use tokio_util::sync::CancellationToken;

/// What the interface sends to ask for an answer.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct TurnRequest {
    pub text: String,
    /// Documents uploaded to this conversation and attached to this message.
    pub attachments: Vec<String>,
    /// Speed, balanced or max for this turn only.
    pub mode: Option<Mode>,
    /// Answer with this model, without routing, for this turn only.
    pub model: Option<String>,
    /// Answer the last user message again instead of sending a new one.
    pub regenerate: bool,
    /// Replace the user message with this sequence number, and everything after it.
    pub edit_seq: Option<i64>,
    /// Search the project's library. Defaults to on in Research and off elsewhere.
    pub use_library: Option<bool>,
    /// Code Studio conversations with a workspace: let the assistant work on the project with
    /// tools (read, search, edit, run) instead of only answering.
    pub agent: bool,
}

/// Events of one turn, as sent to the interface. Routing events come from the turn runner;
/// the others frame them.
#[derive(Debug, Clone, Serialize)]
#[serde(untagged)]
pub enum ChatEvent {
    Turn(TurnEvent),
    Frame(Frame),
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Frame {
    /// The user's message as stored.
    User { message: Message },
    /// Passages were looked up for this question.
    Retrieved { method: String, passages: usize, documents: Vec<String> },
    /// The stored answer. `message` is absent when the user stopped before anything was written.
    Done { message: Option<Message>, conversation: Conversation },
    Error { code: &'static str, message: String },
}

/// Words that point at supplied material ("what does the report say…").
fn mentions_documents(text: &str) -> bool {
    let low = text.to_lowercase();
    ["document", "file", "report", "paper", "pdf", "article", "attached", "attachment", "the text", "the source", "according to", "chapter", "section", "page ", "above", "it say", "they say", "the author", "transcript", "contract", "notes"].iter().any(|w| low.contains(w))
}

/// An assistant message as later turns should see it. The files an agent turn changed are
/// named, because the tool calls themselves are not part of the stored conversation.
fn with_changed_files(m: &Message) -> String {
    let changed: Vec<&str> = m.route.as_ref().and_then(|r| r.get("agent")).and_then(|a| a.get("changed_files")).and_then(|f| f.as_array()).map(|list| list.iter().filter_map(|v| v.as_str()).collect()).unwrap_or_default();
    if changed.is_empty() { m.content.clone() } else { format!("{}

(Files changed in the workspace during that step: {}.)", m.content.trim_end(), changed.join(", ")) }
}

/// A short title from the first message: its first line, trimmed to a readable length.
pub fn title_from(text: &str) -> String {
    let line = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("New conversation");
    let line = line.trim_start_matches(['#', '>', '-', '*', ' ']);
    let mut title = clip(line, 64);
    if title.chars().count() < line.chars().count() {
        // Cut at a word boundary rather than mid-word.
        if let Some(space) = title.rfind(' ') {
            if space > 24 {
                title.truncate(space);
            }
        }
        title.push('…');
    }
    if title.is_empty() { "New conversation".to_string() } else { title }
}

fn no_fit_message(candidates: &[Candidate]) -> String {
    let smallest = candidates.iter().min_by(|a, b| a.rank.total_cmp(&b.rank));
    match smallest.and_then(|c| c.fit_note.clone()) {
        Some(note) => format!("none of the installed models fits in memory right now (the smallest {note}). Close other apps or install a smaller model."),
        None => "none of the installed models can hold this conversation in its context window. Start a new conversation or raise the context window in Settings.".to_string(),
    }
}

/// The plan for a request, shared by conversations and the stateless completion path.
pub(crate) struct Planned {
    pub plan: route::Plan,
    pub candidates: Vec<Candidate>,
}

impl App {
    pub(crate) fn floors(&self) -> Floors {
        Floors(self.store.get_setting::<HashMap<String, Option<f64>>>(FLOORS_SETTING).ok().flatten().unwrap_or_default())
    }

    /// Build the plan for a classified request. `fixed_tokens` is what must be sent whatever
    /// happens (system prompt, the question, sources); `history_tokens` can be trimmed to fit.
    pub(crate) async fn plan_for(&self, classification: &Classification, mode: Mode, pinned: Option<&str>, fixed_tokens: usize, history_tokens: usize) -> Result<Planned> {
        let settings = self.settings();
        let candidates = self.hub.candidates().await?;
        if candidates.is_empty() {
            return Err(Error::NotFound("No model is installed yet. Open Models and install one to get started.".into()));
        }
        if let Some(id) = pinned {
            if !candidates.iter().any(|c| c.model_id == id) {
                return Err(Error::NotFound(format!("The model \"{id}\" is not installed.")));
            }
        }
        let competence = self.hub.competence()?;
        // Turns that do not fit are dropped when the prompt is rendered, and an over-long
        // message is cut, so for planning the prompt is never larger than a window allows.
        let fitting = candidates.iter().filter(|c| c.fits);
        let largest = fitting.clone().map(|c| c.ctx as usize).max().unwrap_or(4096);
        let smallest = fitting.map(|c| c.ctx as usize).min().unwrap_or(4096);
        let fixed = fixed_tokens.min(largest.saturating_sub(1100));
        let prompt_tokens = fixed + history_tokens.min(smallest.saturating_sub(1100).saturating_sub(fixed));
        let hw = self.hardware();
        let on_battery = settings.battery_aware && hw.on_battery();
        let battery_saver = on_battery && hw.battery.as_ref().is_some_and(|b| b.percent <= 20);
        let runner = self.code_runner();
        let can_run_code = settings.run_checks && runner.sandbox().isolation().confines_files();
        let input = PlanInput { classification, mode, candidates: &candidates, competence: &competence, prompt_tokens, on_battery, battery_saver, pinned, can_run_code };
        let plan = route::plan(&input).ok_or_else(|| Error::Memory(no_fit_message(&candidates)))?;
        Ok(Planned { plan, candidates })
    }

    /// Answer a message in a conversation. Events are streamed to `events`; the stored answer
    /// is returned (`None` when the user stopped before anything was written).
    pub async fn turn(self: &Arc<Self>, conversation_id: &str, req: TurnRequest, events: UnboundedSender<ChatEvent>) -> Result<Option<Message>> {
        let guard = self.conversation_lock(conversation_id).lock_owned().await;
        let cancel = self.begin_turn(conversation_id);
        let result = self.turn_locked(conversation_id, req, &events, cancel).await;
        self.end_turn(conversation_id);
        match result {
            Ok((message, conversation, answered_by)) => {
                let _ = events.send(ChatEvent::Frame(Frame::Done { message: message.clone(), conversation }));
                // Fold old turns into the summary while the user reads the answer. The
                // conversation stays locked meanwhile, so the next turn sees the result.
                if let Some(model_id) = answered_by {
                    let app = self.clone();
                    let id = conversation_id.to_string();
                    tokio::spawn(async move {
                        let _guard = guard;
                        if let Err(e) = app.compact(&id, &model_id).await {
                            tracing::warn!(conversation = %id, "summarising earlier turns failed: {e}");
                        }
                    });
                }
                Ok(message)
            }
            Err(e) => {
                let _ = events.send(ChatEvent::Frame(Frame::Error { code: e.code(), message: e.to_string() }));
                Err(e)
            }
        }
    }

    async fn turn_locked(&self, id: &str, req: TurnRequest, events: &UnboundedSender<ChatEvent>, cancel: CancellationToken) -> Result<(Option<Message>, Conversation, Option<String>)> {
        let mut messages = self.store.list_messages(id)?;
        self.store.get_conversation(id)?;

        // Which message is being answered: the last one again, an edited one, or a new one.
        let user_msg: Message = if req.regenerate {
            let Some(pos) = messages.iter().rposition(|m| m.role == "user") else {
                return Err(Error::Invalid("There is no message to answer again.".into()));
            };
            let user = messages[pos].clone();
            self.store.truncate_messages(id, user.seq + 1)?;
            messages.truncate(pos + 1);
            user
        } else {
            let text = req.text.trim();
            if text.is_empty() {
                return Err(Error::Invalid("Write a message first.".into()));
            }
            for doc in &req.attachments {
                if self.store.get_document(doc)?.conversation_id.as_deref() != Some(id) {
                    return Err(Error::Invalid("That attachment belongs to another conversation.".into()));
                }
            }
            if let Some(seq) = req.edit_seq {
                if !messages.iter().any(|m| m.seq == seq && m.role == "user") {
                    return Err(Error::Invalid("Only your own messages can be edited.".into()));
                }
                self.store.truncate_messages(id, seq)?;
                messages.retain(|m| m.seq < seq);
            }
            let mut new = NewMessage::new("user", text);
            new.attachments = req.attachments.clone();
            let saved = self.store.append_message(id, new)?;
            messages.push(saved.clone());
            saved
        };
        let _ = events.send(ChatEvent::Frame(Frame::User { message: user_msg.clone() }));
        // Read again: cutting messages can reset the rolling summary.
        let conv = self.store.get_conversation(id)?;
        let project = match &conv.project_id {
            Some(p) => self.store.get_project(p).ok(),
            None => None,
        };
        let settings = self.settings();
        let text = user_msg.content.clone();

        let earlier: Vec<&Message> = messages.iter().filter(|m| m.seq < user_msg.seq).collect();
        let history: Vec<ChatMessage> = earlier
            .iter()
            .filter(|m| m.seq > conv.summary_upto && !m.content.trim().is_empty())
            .filter_map(|m| match m.role.as_str() {
                "user" => Some(ChatMessage::user(m.content.clone())),
                "assistant" => Some(ChatMessage::assistant(with_changed_files(m))),
                _ => None,
            })
            .collect();
        let previous_user = earlier.iter().rev().find(|m| m.role == "user").map(|m| m.content.as_str());
        let previous_kind = earlier.iter().rev().find(|m| m.role == "assistant").and_then(|m| m.route.as_ref()).and_then(|r| r.get("kind")).and_then(|k| k.as_str()).and_then(TaskKind::parse);
        let earlier_user = route::earlier_user_text(earlier.iter().filter(|m| m.role == "user").map(|m| m.content.as_str()));
        let mode = req.mode.or_else(|| conv.mode.as_deref().and_then(Mode::parse)).unwrap_or(settings.mode);
        let pinned = req.model.clone().or_else(|| conv.pinned_model.clone());
        let history_tokens: usize = history.iter().map(|m| estimate_tokens(&m.content) + 6).sum();
        let memory = if settings.memory_enabled { self.store.list_memory(Some(conv.project_id.as_deref()))? } else { Vec::new() };
        let instructions = project.map(|p| p.instructions).unwrap_or_default();
        let date = chrono::Local::now().format("%A %-d %B %Y").to_string();
        // The folder this conversation works in, when it has one that is still authorised.
        let workspace = match (&conv.workspace_id, conv.studio.as_str()) {
            (Some(w), "code") => self.store.get_workspace(w).ok(),
            _ => None,
        };

        let (tx, mut rx) = unbounded_channel::<TurnEvent>();
        let out = events.clone();
        let forward = tokio::spawn(async move {
            while let Some(event) = rx.recv().await {
                if out.send(ChatEvent::Turn(event)).is_err() {
                    break;
                }
            }
        });

        let (content, reasoning, card) = if req.agent {
            // The assistant works on the project itself: tools, approvals, one model throughout.
            let Some(workspace) = workspace else {
                return Err(Error::Invalid(match (&conv.workspace_id, conv.studio.as_str()) {
                    (_, studio) if studio != "code" => "The coding assistant works in Code Studio conversations.".to_string(),
                    (Some(_), _) => "This conversation's folder is no longer authorised. Choose a folder again.".to_string(),
                    (None, _) => "Choose a project folder for this conversation first.".to_string(),
                }));
            };
            let input = AgentInput { conv: &conv, workspace, text: &text, history: &history, previous_kind, mode, pinned: pinned.as_deref(), instructions: &instructions, memory: &memory, date: &date };
            let output = self.agent_turn(input, &tx, &cancel).await;
            drop(tx);
            let _ = forward.await;
            let output = output?;
            (output.content, output.reasoning, output.card)
        } else {
            // Which documents are in play. Files attached to this message always are. Files
            // attached earlier stay in play for questions that could be about them, so that an
            // unrelated request ("now write a limerick") is not answered from the documents.
            let mut attached: Vec<String> = Vec::new();
            for m in messages.iter().filter(|m| m.role == "user") {
                for doc in &m.attachments {
                    if !attached.contains(doc) {
                        attached.push(doc.clone());
                    }
                }
            }
            let library = req.use_library.unwrap_or(conv.studio == "research") && self.store.count_library(conv.project_id.as_deref())? > 0;
            let classify = |has_documents: bool| route::classify(&ClassifyInput { text: &text, has_documents, has_tools: false, has_schema: false, studio: &conv.studio, previous: previous_kind, earlier: &earlier_user });
            let plain = classify(false);
            let about_documents = matches!(plain.kind, TaskKind::Chat | TaskKind::Factual | TaskKind::Grounded | TaskKind::Summarize | TaskKind::Extract | TaskKind::Reason) || mentions_documents(&text);
            let in_play = !user_msg.attachments.is_empty() || library || (!attached.is_empty() && about_documents);
            let classification = if in_play { classify(true) } else { plain };

            // Plan first (it decides which model's context window the sources must fit), then retrieve.
            let fixed_tokens = 260 + estimate_tokens(&text) + if in_play { 1200 } else { 0 } + if workspace.is_some() { 900 } else { 0 };
            let Planned { plan, candidates } = self.plan_for(&classification, mode, pinned.as_deref(), fixed_tokens, history_tokens).await?;
            let first = plan.rungs.first();
            let ctx = first.and_then(|r| candidates.iter().find(|c| c.model_id == r.model_id)).map(|c| c.ctx as usize).unwrap_or(4096);
            let reserve = first.map(|r| (r.max_tokens + r.think_budget) as usize).unwrap_or(1024);
            let room = ctx.saturating_sub(reserve + 300 + estimate_tokens(&text));

            let mut passages: Vec<Passage> = Vec::new();
            let mut retrieval: Option<String> = None;
            if in_play {
                let budget = (room * 55 / 100).max(400);
                let mut scope = attached.clone();
                if library && !scope.is_empty() {
                    scope.extend(self.store.list_documents(conv.project_id.as_deref())?.into_iter().map(|d| d.id));
                    if conv.project_id.is_some() {
                        scope.extend(self.store.list_documents(None)?.into_iter().filter(|d| d.project_id.is_none()).map(|d| d.id));
                    }
                    scope.dedup();
                }
                let query = retrieve::search_text(&text, previous_user);
                let embedder = self.embedder().await;
                let found = retrieve::retrieve(&self.store, embedder.as_ref(), &query, &scope, conv.project_id.as_deref(), 8, budget).await?;
                let mut documents: Vec<String> = Vec::new();
                for p in &found.passages {
                    if !documents.contains(&p.document) {
                        documents.push(p.document.clone());
                    }
                }
                let _ = events.send(ChatEvent::Frame(Frame::Retrieved { method: found.method.as_str().to_string(), passages: found.passages.len(), documents }));
                retrieval = Some(found.method.as_str().to_string());
                passages = found.passages;
            }

            // Project-aware chat: files of the workspace that the message names are put in
            // front of the question, so "explain src/app.py" needs no copy and paste.
            let mut asked = text.clone();
            let mut guidance = String::new();
            if let Some(ws) = &workspace {
                let chars = (room * if in_play { 20 } else { 50 } / 100).max(300) * 3;
                let (root, message) = (std::path::PathBuf::from(&ws.path), text.clone());
                let brief = tokio::task::spawn_blocking(move || super::code::project_brief(&root, &message, chars)).await.map_err(Error::other)?;
                if !brief.files.is_empty() {
                    let names: Vec<String> = brief.files.iter().map(|(path, _)| path.clone()).collect();
                    let _ = events.send(ChatEvent::Frame(Frame::Retrieved { method: "workspace_files".into(), passages: names.len(), documents: names }));
                    let mut block = format!("Files from the project folder \"{}\":\n\n", ws.name);
                    for (path, body) in &brief.files {
                        block.push_str(&format!("{path}\n```{}\n{}\n```\n\n", crate::workspace::language_of(path), body.trim_end()));
                    }
                    asked = format!("{block}{text}");
                }
                if !brief.listing.is_empty() {
                    guidance = format!("The user's project folder \"{}\" contains:\n{}You can only see files whose contents are included in the conversation.", ws.name, brief.listing);
                }
            }

            let input = TurnInput {
                parts: Parts { studio: &conv.studio, kind: classification.kind, instructions: &instructions, memory: &memory, summary: &conv.summary, history: &history, user: &asked, passages: &passages, date: &date, guidance: &guidance },
                classification: classification.clone(),
                plan,
                tools: Vec::new(),
                json_schema: None,
                seed: None,
                max_tokens: None,
                retrieval,
                floors: self.floors(),
            };
            let output = self.runner.run(input, Some(tx), cancel).await;
            let _ = forward.await;
            let output = output?;
            (output.content, output.reasoning, output.card)
        };

        self.record_stats(&card);
        let answered_by = card.answered_by.as_ref().map(|a| a.model_id.clone());
        // An agent turn that did something is recorded even when the model wrote no closing
        // words: the route card holds the steps taken and the files changed.
        let acted = card.agent.as_ref().is_some_and(|a| !a.steps.is_empty());
        let message = if content.trim().is_empty() && !acted {
            None
        } else {
            let mut new = NewMessage::new("assistant", content);
            new.reasoning = reasoning;
            new.route = Some(serde_json::to_value(&card)?);
            Some(self.store.append_message(id, new)?)
        };
        let mut conv = self.store.get_conversation(id)?;
        if conv.title == "New conversation" {
            conv.title = title_from(&text);
        }
        self.store.save_conversation(&conv)?;
        Ok((message, self.store.get_conversation(id)?, answered_by))
    }

    /// Fold the oldest turns into the rolling summary when the conversation has outgrown the
    /// context window. Uses the model that just answered, and only while it is still loaded.
    pub(crate) async fn compact(&self, id: &str, model_id: &str) -> Result<bool> {
        if !self.pool.is_loaded(model_id).await {
            return Ok(false);
        }
        let mut conv = self.store.get_conversation(id)?;
        let turns: Vec<Message> = self.store.list_messages(id)?.into_iter().filter(|m| m.seq > conv.summary_upto && (m.role == "user" || m.role == "assistant") && !m.content.trim().is_empty()).collect();
        let engine = self.hub.acquire(model_id).await?;
        let ctx = engine.context_tokens();
        let Some(mut fold) = context::compaction_point(&turns, ctx, 1536) else {
            return Ok(false);
        };
        // The summary request itself must fit: fold only as many turns as half a window holds
        // (each is shortened to 500 tokens in the request). The rest is folded next time.
        let mut cost = 0;
        let mut within = 0;
        for m in &turns[..fold] {
            cost += estimate_tokens(&m.content).min(500) + 8;
            if cost > ctx as usize / 2 {
                break;
            }
            within += 1;
        }
        while within > 0 && within < fold && turns[within].role != "user" {
            within -= 1;
        }
        fold = fold.min(within);
        if fold < 2 {
            return Ok(false);
        }
        let mut req = ChatRequest::new(context::summary_request(&conv.summary, &turns[..fold]));
        req.max_tokens = 320;
        req.thinking = Thinking::Off;
        req.sampling = Sampling::PRECISE;
        let out = engine.chat(req, None, CancellationToken::new()).await?;
        let summary = out.content.trim();
        if summary.is_empty() {
            return Ok(false);
        }
        conv.summary = summary.to_string();
        conv.summary_upto = turns[fold - 1].seq;
        self.store.save_conversation(&conv)?;
        self.emit(AppEvent::ConversationChanged { id: id.to_string() });
        Ok(true)
    }

    // ---- export and import ----

    /// The conversation as Markdown, for reading or sharing.
    pub fn export_markdown(&self, id: &str) -> Result<String> {
        let conv = self.store.get_conversation(id)?;
        let messages = self.store.list_messages(id)?;
        let mut out = format!("# {}\n\n", conv.title);
        out.push_str(&format!("*Exported from Waystone on {}. Every answer was generated on the device.*\n", chrono::Local::now().format("%-d %B %Y")));
        for m in messages.iter().filter(|m| (m.role == "user" || m.role == "assistant") && !m.content.trim().is_empty()) {
            if m.role == "user" {
                out.push_str("\n## You\n\n");
            } else {
                let who = m.route.as_ref().and_then(|r| r.get("answered_by")).and_then(|a| Some(format!("{} · {}", a.get("name")?.as_str()?, a.get("base_model")?.as_str()?)));
                match who {
                    Some(who) => out.push_str(&format!("\n## Waystone ({who})\n\n")),
                    None => out.push_str("\n## Waystone\n\n"),
                }
            }
            out.push_str(m.content.trim());
            out.push('\n');
        }
        Ok(out)
    }

    /// The conversation as a Waypoint capsule: a file that another Waystone can open and
    /// continue, whatever models that device runs.
    pub fn export_capsule(&self, id: &str, include_memory: bool) -> Result<Capsule> {
        let conv = self.store.get_conversation(id)?;
        let messages: Vec<Message> = self.store.list_messages(id)?.into_iter().filter(|m| (m.role == "user" || m.role == "assistant") && !m.content.trim().is_empty()).collect();
        let memory = if include_memory { self.store.list_memory(Some(conv.project_id.as_deref()))?.into_iter().map(|m| m.text).collect() } else { Vec::new() };
        Ok(Capsule {
            format: CAPSULE_FORMAT.to_string(),
            version: 1,
            exported_at: now_ms(),
            title: conv.title,
            studio: conv.studio,
            mode: conv.mode,
            summary: conv.summary,
            summarized_turns: messages.iter().filter(|m| m.seq <= conv.summary_upto).count(),
            turns: messages
                .iter()
                .map(|m| CapsuleTurn {
                    role: m.role.clone(),
                    content: m.content.clone(),
                    created_at: m.created_at,
                    answered_by: m.route.as_ref().and_then(|r| r.get("answered_by")).and_then(|a| a.get("base_model")).and_then(|b| b.as_str()).map(str::to_string),
                })
                .collect(),
            memory,
        })
    }

    /// Open a capsule as a new conversation. Memories travel only when `import_memory` is set.
    pub fn import_capsule(&self, capsule: &Capsule, project_id: Option<&str>, import_memory: bool) -> Result<Conversation> {
        if capsule.format != CAPSULE_FORMAT {
            return Err(Error::Invalid("This file is not a Waystone conversation.".into()));
        }
        if capsule.version != 1 {
            return Err(Error::Invalid("This conversation was saved by a newer version of Waystone.".into()));
        }
        if capsule.turns.len() > 20_000 || capsule.turns.iter().any(|t| t.content.len() > 4 << 20) {
            return Err(Error::Invalid("This conversation file is too large to open.".into()));
        }
        let studio = if ["chat", "code", "research", "create"].contains(&capsule.studio.as_str()) { capsule.studio.as_str() } else { "chat" };
        let mut conv = self.store.create_conversation(project_id, studio, &capsule.title)?;
        let mut upto = 0;
        for (i, turn) in capsule.turns.iter().enumerate() {
            if turn.role != "user" && turn.role != "assistant" {
                continue;
            }
            let saved = self.store.append_message(&conv.id, NewMessage::new(&turn.role, turn.content.clone()))?;
            if i < capsule.summarized_turns {
                upto = saved.seq;
            }
        }
        conv.mode = capsule.mode.as_deref().and_then(Mode::parse).map(|m| m.as_str().to_string());
        if !capsule.summary.trim().is_empty() && upto > 0 {
            conv.summary = clip(capsule.summary.trim(), 4000);
            conv.summary_upto = upto;
        }
        self.store.save_conversation(&conv)?;
        if import_memory {
            for text in capsule.memory.iter().take(200) {
                self.store.add_memory(project_id, &clip(text, 2000), "imported")?;
            }
        }
        self.store.get_conversation(&conv.id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_come_from_the_first_line() {
        assert_eq!(title_from("  How do tides work?\nI mean physically."), "How do tides work?");
        assert_eq!(title_from("# Plan\nfor the week"), "Plan");
        let long = title_from("Please explain in detail how a transformer language model turns a prompt into the next token probabilities");
        assert!(long.ends_with('…') && long.chars().count() <= 65, "{long}");
        assert!(!long.contains("probabilities"));
        assert_eq!(title_from("   \n "), "New conversation");
    }

    #[test]
    fn references_to_supplied_material_are_noticed() {
        assert!(mentions_documents("What does the report say about Q3?"));
        assert!(mentions_documents("According to the attached notes, who chaired?"));
        assert!(!mentions_documents("Write a limerick about a heron."));
    }
}
