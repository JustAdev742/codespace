//! Quarry: finding the passages that matter.
//!
//! Documents are split into chunks at ingestion (see [`crate::ingest`]) and indexed in SQLite
//! FTS5, so keyword search works on every device with no extra download. When the optional
//! embedding model is installed, chunks also get vectors and the two rankings are fused with
//! reciprocal rank fusion. Either way only the best few passages go into the model's context,
//! instead of whole files.

use crate::context::Passage;
use crate::engine::Engine;
use crate::error::Result;
use crate::store::{Chunk, Store};
use crate::util::estimate_tokens;
use std::collections::HashMap;
use std::sync::Arc;

/// The embedding model and how to address it.
#[derive(Clone)]
pub struct Embedder {
    pub engine: Arc<dyn Engine>,
    pub model_id: String,
}

/// Prompt formats documented for the embedding model in the catalog (EmbeddingGemma 2).
fn query_prompt(query: &str) -> String {
    format!("task: search result | query: {query}")
}

fn document_prompt(title: &str, text: &str) -> String {
    format!("title: {} | text: {}", if title.is_empty() { "none" } else { title }, text)
}

fn cosine(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let (mut dot, mut na, mut nb) = (0f32, 0f32, 0f32);
    for (x, y) in a.iter().zip(b) {
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    if na == 0.0 || nb == 0.0 { 0.0 } else { dot / (na.sqrt() * nb.sqrt()) }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Method {
    /// Every chunk of the attached documents fits, so all of it is supplied in order.
    WholeDocument,
    Keyword,
    /// Keyword and vector rankings fused.
    Hybrid,
}

impl Method {
    pub fn as_str(self) -> &'static str {
        match self {
            Method::WholeDocument => "whole_document",
            Method::Keyword => "keyword",
            Method::Hybrid => "hybrid",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Retrieved {
    pub passages: Vec<Passage>,
    pub method: Method,
}

const RRF_K: f64 = 60.0;

fn to_passages(chunks: Vec<(Chunk, f64)>) -> Vec<Passage> {
    chunks
        .into_iter()
        .enumerate()
        .map(|(i, (c, score))| Passage { n: i + 1, document_id: c.document_id, document: c.document_name, chunk_id: c.id, text: c.text, score })
        .collect()
}

/// Find passages for `query`.
///
/// `docs` are documents explicitly in play (attached to the conversation); when empty, the
/// project's library is searched. `token_budget` is roughly how much context the passages may
/// use: if the attached documents fit entirely, they are supplied whole and in order, which
/// beats any retrieval for short documents.
pub async fn retrieve(store: &Store, embedder: Option<&Embedder>, query: &str, docs: &[String], project: Option<&str>, limit: usize, token_budget: usize) -> Result<Retrieved> {
    if !docs.is_empty() {
        let mut all: Vec<Chunk> = Vec::new();
        let mut total = 0usize;
        for d in docs {
            for c in store.document_chunks(d)? {
                total += estimate_tokens(&c.text) + 12;
                all.push(c);
            }
            if total > token_budget {
                break;
            }
        }
        if total <= token_budget && !all.is_empty() {
            return Ok(Retrieved { passages: to_passages(all.into_iter().map(|c| (c, 1.0)).collect()), method: Method::WholeDocument });
        }
    }

    let keyword = store.search_chunks(query, docs, project, 24)?;
    let mut fused: HashMap<i64, (Chunk, f64)> = HashMap::new();
    for (rank, (c, _)) in keyword.into_iter().enumerate() {
        fused.insert(c.id, (c, 1.0 / (RRF_K + rank as f64 + 1.0)));
    }
    let mut method = Method::Keyword;
    if let Some(e) = embedder {
        let candidates = store.embedded_chunks(&e.model_id, docs, project)?;
        if !candidates.is_empty() {
            let q = e.engine.embed(&[query_prompt(query)]).await?;
            if let Some(q) = q.first() {
                let mut scored: Vec<(f32, Chunk)> = candidates.into_iter().map(|(c, v)| (cosine(q, &v), c)).collect();
                scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
                for (rank, (_, c)) in scored.into_iter().take(24).enumerate() {
                    let bonus = 1.0 / (RRF_K + rank as f64 + 1.0);
                    fused.entry(c.id).and_modify(|e| e.1 += bonus).or_insert((c, bonus));
                }
                method = Method::Hybrid;
            }
        }
    }
    let mut ranked: Vec<(Chunk, f64)> = fused.into_values().collect();
    ranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal).then(a.0.id.cmp(&b.0.id)));
    // Keep the best passages that fit the budget.
    let mut kept = Vec::new();
    let mut spent = 0usize;
    for (c, score) in ranked.into_iter().take(limit.max(1) * 2) {
        let cost = estimate_tokens(&c.text) + 12;
        if kept.len() >= limit || (spent + cost > token_budget && !kept.is_empty()) {
            break;
        }
        spent += cost;
        kept.push((c, score));
    }
    Ok(Retrieved { passages: to_passages(kept), method })
}

/// Embed chunks that have no vector yet. Returns how many were embedded; call until it is 0.
pub async fn embed_pending(store: &Store, embedder: &Embedder, batch: usize) -> Result<usize> {
    let pending = store.chunks_missing_embedding(&embedder.model_id, batch)?;
    if pending.is_empty() {
        return Ok(0);
    }
    let inputs: Vec<String> = pending.iter().map(|(_, text)| document_prompt("", text)).collect();
    let vectors = embedder.engine.embed(&inputs).await?;
    let mut done = 0;
    for ((id, _), v) in pending.iter().zip(vectors.iter()) {
        store.set_chunk_embedding(*id, &embedder.model_id, v)?;
        done += 1;
    }
    Ok(done)
}

/// The search text for a turn: a very short follow-up borrows the previous question.
pub fn search_text(current: &str, previous_user: Option<&str>) -> String {
    match previous_user {
        Some(prev) if current.chars().count() < 40 => format!("{prev} {current}"),
        _ => current.to_string(),
    }
}

/// Do the citations in an answer point at passages that were supplied?
/// Returns (cited numbers, numbers that do not exist).
pub fn check_citations(answer: &str, passages: usize) -> (Vec<usize>, Vec<usize>) {
    let mut cited = Vec::new();
    let mut invalid = Vec::new();
    let bytes = answer.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'[' {
            if let Some(end) = answer[i + 1..].find(']') {
                let inner = &answer[i + 1..i + 1 + end];
                if !inner.is_empty() && inner.len() <= 24 && inner.chars().all(|c| c.is_ascii_digit() || matches!(c, ',' | ' ' | '-' | '–')) {
                    for part in inner.split(|c: char| !c.is_ascii_digit()).filter(|p| !p.is_empty()) {
                        if let Ok(n) = part.parse::<usize>() {
                            let list = if n >= 1 && n <= passages { &mut cited } else { &mut invalid };
                            if !list.contains(&n) {
                                list.push(n);
                            }
                        }
                    }
                    i += end + 2;
                    continue;
                }
            }
        }
        i += 1;
    }
    (cited, invalid)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::scripted::{Scripted, ScriptedEngine};
    use crate::ingest;

    /// A store holding `docs`, either in the library or attached to a conversation.
    fn store_with(docs: &[(&str, String)], attached: bool) -> (Store, Vec<String>) {
        let store = Store::in_memory().unwrap();
        let conversation = attached.then(|| store.create_conversation(None, "chat", "test").unwrap().id);
        let mut ids = Vec::new();
        for (name, text) in docs {
            let chunks = ingest::chunk(text, "markdown");
            let d = store.add_document(None, conversation.as_deref(), name, "markdown", text.len(), "0", text.chars().count(), &chunks).unwrap();
            ids.push(d.id);
        }
        (store, ids)
    }

    fn report() -> String {
        let mut s = String::from("# Harbourline Freight: Q3 review\n\n");
        for (title, body) in [
            ("Volumes", "Aldermere handled 41,200 parcels in August, the most of any depot. Tresco handled 12,900."),
            ("Fleet", "Fourteen electric vans entered service. Diesel use fell by nine percent."),
            ("Staffing", "Headcount rose to 312. Overtime was highest at the Wexcombe depot."),
            ("Outlook", "The board will receive a revised fleet plan in November."),
        ] {
            s.push_str(&format!("## {title}\n\n{body}\n\n"));
            for i in 0..14 {
                s.push_str(&format!("Background note {i} for the {title} section, with routine detail about schedules and paperwork.\n\n"));
            }
        }
        s
    }

    #[tokio::test]
    async fn keyword_retrieval_finds_the_right_passage() {
        let (store, _) = store_with(&[("q3.md", report())], false);
        let r = retrieve(&store, None, "Which depot handled the most parcels in August?", &[], None, 3, 900).await.unwrap();
        assert_eq!(r.method, Method::Keyword);
        assert!(!r.passages.is_empty() && r.passages.len() <= 3);
        assert!(r.passages[0].text.contains("Aldermere handled 41,200 parcels"), "{}", r.passages[0].text);
        assert_eq!(r.passages[0].n, 1);
        assert_eq!(r.passages[0].document, "q3.md");
        let none = retrieve(&store, None, "zebra quantum marmalade", &[], None, 3, 900).await.unwrap();
        assert!(none.passages.is_empty());
    }

    #[tokio::test]
    async fn short_attachments_are_supplied_whole_and_private() {
        let (store, ids) = store_with(&[("note.md", "The door code is 4417.\n\nThe alarm resets at noon.".to_string())], true);
        // A chat attachment is supplied whole when asked for by id...
        let r = retrieve(&store, None, "what is the code?", &ids, None, 4, 2000).await.unwrap();
        assert_eq!(r.method, Method::WholeDocument);
        assert!(r.passages[0].text.contains("4417"));
        // ...and never leaks into a library search from another conversation.
        let other = retrieve(&store, None, "door code", &[], None, 4, 2000).await.unwrap();
        assert!(other.passages.is_empty());
        // A large attachment falls back to search within it.
        let (store, ids) = store_with(&[("q3.md", report())], true);
        let r = retrieve(&store, None, "How many electric vans entered service?", &ids, None, 3, 600).await.unwrap();
        assert_eq!(r.method, Method::Keyword);
        assert!(r.passages.iter().any(|p| p.text.contains("Fourteen electric vans")));
    }

    #[tokio::test]
    async fn vectors_are_fused_with_keywords() {
        let (store, _) = store_with(&[("q3.md", report())], false);
        // A toy embedder: 2-d vectors keyed on whether the text is about vehicles.
        let engine = ScriptedEngine::new("embed", |_| Scripted::text("")).with_embedder(|text| if text.contains("vans") || text.contains("lorries") { vec![1.0, 0.0] } else { vec![0.0, 1.0] });
        let embedder = Embedder { engine: Arc::new(engine), model_id: "embed".into() };
        let mut total = 0;
        loop {
            let n = embed_pending(&store, &embedder, 8).await.unwrap();
            if n == 0 {
                break;
            }
            total += n;
        }
        assert!(total > 4);
        // No keyword overlap with the passage ("lorries" is not in the report), but the
        // vector ranking still surfaces the vans paragraph.
        let r = retrieve(&store, Some(&embedder), "lorries", &[], None, 2, 900).await.unwrap();
        assert_eq!(r.method, Method::Hybrid);
        assert!(r.passages[0].text.contains("electric vans"), "{}", r.passages[0].text);
    }

    #[test]
    fn citations_and_follow_ups() {
        assert_eq!(check_citations("Aldermere led [1]. Vans grew [2, 3] and [7].", 3), (vec![1, 2, 3], vec![7]));
        assert_eq!(check_citations("No citations, but a list [a] and code x[0] = 1.", 3), (vec![], vec![0]));
        assert_eq!(check_citations("See [1][2].", 2), (vec![1, 2], vec![]));
        assert_eq!(search_text("and in July?", Some("How many parcels in August?")), "How many parcels in August? and in July?");
        assert_eq!(search_text("What does the contract say about termination clauses?", Some("x")), "What does the contract say about termination clauses?");
        assert!((cosine(&[1.0, 0.0], &[1.0, 0.0]) - 1.0).abs() < 1e-6 && cosine(&[1.0, 0.0], &[0.0, 1.0]).abs() < 1e-6);
    }
}
