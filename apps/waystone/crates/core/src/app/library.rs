//! The library: documents, their indexing for semantic search, and the embedding model.

use super::{App, AppEvent};
use crate::catalog::{Catalog, Role};
use crate::context::Passage;
use crate::error::{Error, Result};
use crate::ingest;
use crate::retrieve::{self, Embedder};
use crate::store::Document;
use crate::util::sha256_hex;
use serde::Serialize;
use std::path::Path;
use std::sync::Arc;

/// A stored document, with anything worth telling the user about how it was read.
#[derive(Debug, Clone, Serialize)]
pub struct AddedDocument {
    pub document: Document,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LibrarySearch {
    /// whole_document, keyword or hybrid.
    pub method: String,
    pub passages: Vec<Passage>,
}

impl App {
    /// The installed embedding model, if there is one.
    pub(crate) fn embedding_model(&self) -> Option<String> {
        let installed = self.store.list_models().ok()?;
        Catalog::builtin().models.iter().find(|m| m.role == Role::Embed && installed.iter().any(|i| i.id == m.id)).map(|m| m.id.clone())
    }

    /// The embedding model, loaded, when it is installed and fits next to what is already in
    /// memory. It is a helper: it never pushes a chat model out, and without it search falls
    /// back to keywords.
    pub(crate) async fn embedder(&self) -> Option<Embedder> {
        let id = self.embedding_model()?;
        let (facts, installed) = self.hub.facts(&id).ok()?;
        let installed = installed?;
        let spec = self.hub.spec(&facts, &installed, facts.default_ctx);
        if !self.pool.fits_alongside(&spec).await {
            return None;
        }
        let engine = self.hub.acquire(&id).await.ok()?;
        Some(Embedder { engine, model_id: id })
    }

    /// Read a file, split it into passages and store it: in a project's library, or attached
    /// to one conversation. The file's bytes are not kept, only its text.
    pub async fn add_document(self: &Arc<Self>, project_id: Option<&str>, conversation_id: Option<&str>, name: &str, bytes: Vec<u8>) -> Result<AddedDocument> {
        if bytes.len() > ingest::MAX_FILE_BYTES {
            return Err(Error::Invalid(format!("That file is larger than {} MB.", ingest::MAX_FILE_BYTES >> 20)));
        }
        // Keep only the file name: a path says where the file was, which is nobody's business.
        let name = Path::new(name).file_name().map(|n| n.to_string_lossy().into_owned()).filter(|n| !n.trim().is_empty()).unwrap_or_else(|| "document".to_string());
        if let Some(c) = conversation_id {
            self.store.get_conversation(c)?;
        }
        if let Some(p) = project_id {
            self.store.get_project(p)?;
        }
        let size = bytes.len();
        let file_name = name.clone();
        let (extracted, digest, chunks) = tokio::task::spawn_blocking(move || -> Result<_> {
            let digest = sha256_hex(&bytes);
            let extracted = ingest::extract(&file_name, &bytes)?;
            let chunks = ingest::chunk(&extracted.text, &extracted.kind);
            Ok((extracted, digest, chunks))
        })
        .await
        .map_err(Error::other)??;
        if chunks.is_empty() {
            return Err(Error::Invalid("No text could be read from that file.".into()));
        }
        let document = self.store.add_document(project_id, conversation_id, &name, &extracted.kind, size, &digest, extracted.text.chars().count(), &chunks)?;
        self.index_in_background();
        Ok(AddedDocument { document, note: extracted.note })
    }

    /// Embed passages that have no vector yet. Does nothing without the embedding model.
    pub fn index_in_background(self: &Arc<Self>) {
        let app = self.clone();
        tokio::spawn(async move {
            let Ok(_one_at_a_time) = app.indexing.try_lock() else { return };
            let mut total = 0;
            loop {
                let Some(embedder) = app.embedder().await else { break };
                match retrieve::embed_pending(&app.store, &embedder, 16).await {
                    Ok(0) => break,
                    Ok(n) => total += n,
                    Err(e) => {
                        tracing::warn!("indexing documents failed: {e}");
                        break;
                    }
                }
            }
            if total > 0 {
                app.emit(AppEvent::Indexed { embedded: total });
            }
        });
    }

    /// Search a project's library (or the given documents) and return the best passages.
    pub async fn search_library(&self, query: &str, documents: &[String], project_id: Option<&str>, limit: usize) -> Result<LibrarySearch> {
        if query.trim().is_empty() {
            return Ok(LibrarySearch { method: "keyword".into(), passages: Vec::new() });
        }
        let embedder = self.embedder().await;
        let limit = limit.clamp(1, 24);
        let found = retrieve::retrieve(&self.store, embedder.as_ref(), query, documents, project_id, limit, limit * 450).await?;
        Ok(LibrarySearch { method: found.method.as_str().to_string(), passages: found.passages })
    }
}
