//! Local storage: one SQLite database in the user's data directory.
//!
//! Everything Waystone remembers lives here and nowhere else: projects, conversations, memory,
//! documents and their search index, installed models, calibration results, authorised
//! workspaces, and two ledgers the user can read (network egress and tool approvals).
//! Full-text search uses SQLite FTS5; there is no external search service.

use crate::engine::ToolCall;
use crate::error::{Error, Result};
use crate::util::{new_id, now_ms};
use rusqlite::{Connection, OptionalExtension, params};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;

const SCHEMA: &str = r#"
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA secure_delete = ON;

CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS projects(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, instructions TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS conversations(
  id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL, studio TEXT NOT NULL DEFAULT 'chat', mode TEXT, pinned_model TEXT,
  workspace_id TEXT, summary TEXT NOT NULL DEFAULT '', summary_upto INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS messages(
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, reasoning TEXT NOT NULL DEFAULT '',
  tool_calls TEXT, tool_call_id TEXT, attachments TEXT, route TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS messages_conv ON messages(conversation_id, seq);
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(content, content='messages', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content); END;
CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content); END;
CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF content ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
  INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content); END;

CREATE TABLE IF NOT EXISTS memory(
  id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  text TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'user', enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS documents(
  id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE,
  name TEXT NOT NULL, kind TEXT NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
  chars INTEGER NOT NULL, chunk_count INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS chunks(
  id INTEGER PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL, text TEXT NOT NULL, start INTEGER NOT NULL,
  embedding BLOB, embed_model TEXT);
CREATE INDEX IF NOT EXISTS chunks_doc ON chunks(document_id, ord);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(text, content='chunks', content_rowid='id', tokenize='porter unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts(rowid, text) VALUES (new.id, new.text); END;
CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES ('delete', old.id, old.text); END;

CREATE TABLE IF NOT EXISTS models(
  id TEXT PRIMARY KEY, path TEXT NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
  source TEXT NOT NULL, verified INTEGER NOT NULL, meta TEXT NOT NULL DEFAULT '{}', installed_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS calibration(
  model_id TEXT NOT NULL, kind TEXT NOT NULL, strategy TEXT NOT NULL, n INTEGER NOT NULL, passed INTEGER NOT NULL,
  mean_ms REAL NOT NULL DEFAULT 0, measured_at INTEGER NOT NULL, PRIMARY KEY(model_id, kind, strategy));
CREATE TABLE IF NOT EXISTS model_speed(
  model_id TEXT PRIMARY KEY, gen_tps REAL NOT NULL, prompt_tps REAL NOT NULL, load_ms INTEGER NOT NULL,
  rss_mb INTEGER, ctx INTEGER NOT NULL, threads INTEGER NOT NULL, measured_at INTEGER NOT NULL, held_mb INTEGER);
CREATE TABLE IF NOT EXISTS speed_samples(
  id INTEGER PRIMARY KEY, model_id TEXT NOT NULL, at INTEGER NOT NULL,
  gen_tps REAL NOT NULL DEFAULT 0, prompt_tps REAL NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS speed_samples_model ON speed_samples(model_id, id);

CREATE TABLE IF NOT EXISTS workspaces(
  id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  auto_edit INTEGER NOT NULL DEFAULT 0, allowed_commands TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS egress_log(
  id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, purpose TEXT NOT NULL, host TEXT NOT NULL, path TEXT NOT NULL,
  allowed INTEGER NOT NULL, status INTEGER, bytes_received INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS audit_log(
  id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, kind TEXT NOT NULL, summary TEXT NOT NULL, decision TEXT NOT NULL);
"#;

/// Speed samples kept per model, and how many of the latest ones make up the typical speed.
const SPEED_SAMPLES_KEPT: i64 = 12;
const SPEED_SAMPLES_USED: i64 = 5;

/// Median; for an even count, the geometric mean of the middle two (speeds are ratios).
fn median(mut values: Vec<f64>) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    values.sort_by(|a, b| a.total_cmp(b));
    let mid = values.len() / 2;
    Some(if values.len() % 2 == 1 { values[mid] } else { (values[mid - 1] * values[mid]).sqrt() })
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub instructions: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Conversation {
    pub id: String,
    pub project_id: Option<String>,
    pub title: String,
    /// Which part of the app owns it: chat, code, research or create.
    pub studio: String,
    /// Per-conversation override of the global mode (speed, balanced, max).
    pub mode: Option<String>,
    /// When set, routing is bypassed and this model answers.
    pub pinned_model: Option<String>,
    pub workspace_id: Option<String>,
    /// Rolling summary of turns older than `summary_upto`, part of the Waypoint capsule.
    pub summary: String,
    pub summary_upto: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Message {
    pub id: String,
    pub conversation_id: String,
    pub seq: i64,
    pub role: String,
    pub content: String,
    pub reasoning: String,
    pub tool_calls: Vec<ToolCall>,
    pub tool_call_id: Option<String>,
    /// Ids of documents attached to this message.
    pub attachments: Vec<String>,
    /// The route card: which models and checks produced this message.
    pub route: Option<serde_json::Value>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Default)]
pub struct NewMessage {
    pub role: String,
    pub content: String,
    pub reasoning: String,
    pub tool_calls: Vec<ToolCall>,
    pub tool_call_id: Option<String>,
    pub attachments: Vec<String>,
    pub route: Option<serde_json::Value>,
}

impl NewMessage {
    pub fn new(role: &str, content: impl Into<String>) -> Self {
        NewMessage { role: role.to_string(), content: content.into(), ..Default::default() }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MemoryItem {
    pub id: String,
    pub project_id: Option<String>,
    pub text: String,
    /// "user" when typed by the user, "suggested" when proposed by the assistant and accepted.
    pub source: String,
    pub enabled: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Document {
    pub id: String,
    pub project_id: Option<String>,
    pub conversation_id: Option<String>,
    pub name: String,
    pub kind: String,
    pub bytes: i64,
    pub sha256: String,
    pub chars: i64,
    pub chunk_count: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Chunk {
    pub id: i64,
    pub document_id: String,
    pub document_name: String,
    pub ord: i64,
    pub text: String,
    pub start: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstalledModel {
    pub id: String,
    pub path: String,
    pub bytes: i64,
    pub sha256: String,
    /// "catalog" (downloaded and verified against the manifest) or "import" (a file the user added).
    pub source: String,
    pub verified: bool,
    pub meta: serde_json::Value,
    pub installed_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CalibrationRow {
    pub model_id: String,
    pub kind: String,
    pub strategy: String,
    pub n: i64,
    pub passed: i64,
    pub mean_ms: f64,
    pub measured_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ModelSpeed {
    pub model_id: String,
    pub gen_tps: f64,
    pub prompt_tps: f64,
    pub load_ms: i64,
    /// Resident memory after the benchmark, including cached pages of the model file.
    pub rss_mb: Option<i64>,
    /// Memory the model holds while loaded (see `Engine::held_mb`).
    #[serde(default)]
    pub held_mb: Option<i64>,
    pub ctx: i64,
    pub threads: i64,
    pub measured_at: i64,
    /// How many recent answers the generation speed is the median of (0: a single benchmark).
    #[serde(default)]
    pub samples: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Workspace {
    pub id: String,
    pub path: String,
    pub name: String,
    /// Apply file edits inside the workspace without asking each time (diffs are still shown).
    pub auto_edit: bool,
    /// Command prefixes the user has approved to run without asking, e.g. "pytest".
    pub allowed_commands: Vec<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct EgressEntry {
    pub id: i64,
    pub ts: i64,
    pub purpose: String,
    pub host: String,
    pub path: String,
    pub allowed: bool,
    pub status: Option<i64>,
    pub bytes_received: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AuditEntry {
    pub id: i64,
    pub ts: i64,
    pub kind: String,
    pub summary: String,
    pub decision: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MessageHit {
    pub message_id: String,
    pub conversation_id: String,
    pub conversation_title: String,
    pub role: String,
    pub snippet: String,
    pub created_at: i64,
}

pub struct Store {
    conn: Mutex<Connection>,
}

/// Turn free text into a safe FTS5 query: quoted terms joined by OR (`any`) or AND.
pub fn fts_query(text: &str, any: bool) -> Option<String> {
    let terms: Vec<String> = text
        .split(|c: char| !(c.is_alphanumeric() || c == '_'))
        .filter(|t| t.chars().count() >= 2 || t.chars().all(|c| c.is_ascii_digit()) && !t.is_empty())
        .take(48)
        .map(|t| format!("\"{}\"", t.to_lowercase()))
        .collect();
    if terms.is_empty() {
        return None;
    }
    Some(terms.join(if any { " OR " } else { " AND " }))
}

fn json_vec<T: DeserializeOwned>(s: Option<String>) -> Vec<T> {
    s.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn conv_from_row(r: &rusqlite::Row) -> rusqlite::Result<Conversation> {
    Ok(Conversation {
        id: r.get(0)?,
        project_id: r.get(1)?,
        title: r.get(2)?,
        studio: r.get(3)?,
        mode: r.get(4)?,
        pinned_model: r.get(5)?,
        workspace_id: r.get(6)?,
        summary: r.get(7)?,
        summary_upto: r.get(8)?,
        created_at: r.get(9)?,
        updated_at: r.get(10)?,
    })
}
const CONV_COLS: &str = "id, project_id, title, studio, mode, pinned_model, workspace_id, summary, summary_upto, created_at, updated_at";

fn msg_from_row(r: &rusqlite::Row) -> rusqlite::Result<Message> {
    let route: Option<String> = r.get(9)?;
    Ok(Message {
        id: r.get(0)?,
        conversation_id: r.get(1)?,
        seq: r.get(2)?,
        role: r.get(3)?,
        content: r.get(4)?,
        reasoning: r.get(5)?,
        tool_calls: json_vec(r.get(6)?),
        tool_call_id: r.get(7)?,
        attachments: json_vec(r.get(8)?),
        route: route.and_then(|s| serde_json::from_str(&s).ok()),
        created_at: r.get(10)?,
    })
}
const MSG_COLS: &str = "id, conversation_id, seq, role, content, reasoning, tool_calls, tool_call_id, attachments, route, created_at";

fn doc_from_row(r: &rusqlite::Row) -> rusqlite::Result<Document> {
    Ok(Document {
        id: r.get(0)?,
        project_id: r.get(1)?,
        conversation_id: r.get(2)?,
        name: r.get(3)?,
        kind: r.get(4)?,
        bytes: r.get(5)?,
        sha256: r.get(6)?,
        chars: r.get(7)?,
        chunk_count: r.get(8)?,
        created_at: r.get(9)?,
    })
}
const DOC_COLS: &str = "id, project_id, conversation_id, name, kind, bytes, sha256, chars, chunk_count, created_at";

pub fn embedding_to_blob(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|f| f.to_le_bytes()).collect()
}

pub fn blob_to_embedding(b: &[u8]) -> Vec<f32> {
    b.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect()
}

impl Store {
    pub fn open(path: &Path) -> Result<Store> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let conn = Connection::open(path)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
        }
        Self::init(conn)
    }

    pub fn in_memory() -> Result<Store> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Store> {
        conn.execute_batch(SCHEMA)?;
        // Columns added after the first release. CREATE TABLE IF NOT EXISTS leaves an older
        // table as it was, so they are added here when missing.
        for (table, column, kind) in [("model_speed", "held_mb", "INTEGER")] {
            let present: bool = conn.query_row(&format!("SELECT COUNT(*) FROM pragma_table_info('{table}') WHERE name = ?1"), [column], |r| r.get::<_, i64>(0))? > 0;
            if !present {
                conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} {kind}"))?;
            }
        }
        Ok(Store { conn: Mutex::new(conn) })
    }

    fn db(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Finish a deletion the user asked for, so the deleted text is no longer anywhere in the
    /// database files. `secure_delete` (set when the database is opened) has already overwritten
    /// the freed rows with zeros; this merges the full-text indexes named in `fts`, which keep a
    /// deleted row's words until their segments are merged, and checkpoints the write-ahead log,
    /// which still holds older copies of the changed pages, truncating it to nothing.
    fn scrub(db: &Connection, fts: &[&str]) -> Result<()> {
        for table in fts {
            db.execute_batch(&format!("INSERT INTO {table}({table}) VALUES ('optimize');"))?;
        }
        // Busy only while another connection reads, which Waystone does not do; then the next
        // automatic checkpoint finishes the job.
        let _ = db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
        Ok(())
    }

    // ---- settings ----

    pub fn get_setting<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        let v: Option<String> = self.db().query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0)).optional()?;
        Ok(v.and_then(|s| serde_json::from_str(&s).ok()))
    }

    pub fn set_setting<T: Serialize>(&self, key: &str, value: &T) -> Result<()> {
        self.db().execute(
            "INSERT INTO settings(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, serde_json::to_string(value)?],
        )?;
        Ok(())
    }

    // ---- projects ----

    pub fn create_project(&self, name: &str, instructions: &str) -> Result<Project> {
        let name = name.trim();
        if name.is_empty() {
            return Err(Error::Invalid("A project needs a name.".into()));
        }
        let p = Project { id: new_id("prj"), name: name.to_string(), instructions: instructions.to_string(), created_at: now_ms(), updated_at: now_ms() };
        self.db().execute("INSERT INTO projects(id, name, instructions, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)", params![p.id, p.name, p.instructions, p.created_at, p.updated_at])?;
        Ok(p)
    }

    pub fn list_projects(&self) -> Result<Vec<Project>> {
        let db = self.db();
        let mut st = db.prepare("SELECT id, name, instructions, created_at, updated_at FROM projects ORDER BY updated_at DESC")?;
        let rows = st.query_map([], |r| Ok(Project { id: r.get(0)?, name: r.get(1)?, instructions: r.get(2)?, created_at: r.get(3)?, updated_at: r.get(4)? }))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn get_project(&self, id: &str) -> Result<Project> {
        self.db()
            .query_row("SELECT id, name, instructions, created_at, updated_at FROM projects WHERE id = ?1", [id], |r| {
                Ok(Project { id: r.get(0)?, name: r.get(1)?, instructions: r.get(2)?, created_at: r.get(3)?, updated_at: r.get(4)? })
            })
            .optional()?
            .ok_or_else(|| Error::NotFound("That project no longer exists.".into()))
    }

    pub fn update_project(&self, id: &str, name: Option<&str>, instructions: Option<&str>) -> Result<Project> {
        let mut p = self.get_project(id)?;
        if let Some(n) = name.map(str::trim).filter(|n| !n.is_empty()) {
            p.name = n.to_string();
        }
        if let Some(i) = instructions {
            p.instructions = i.to_string();
        }
        p.updated_at = now_ms();
        self.db().execute("UPDATE projects SET name = ?2, instructions = ?3, updated_at = ?4 WHERE id = ?1", params![id, p.name, p.instructions, p.updated_at])?;
        Ok(p)
    }

    pub fn delete_project(&self, id: &str) -> Result<()> {
        let db = self.db();
        // Its memory and documents go with it (cascade); its conversations stay.
        db.execute("DELETE FROM projects WHERE id = ?1", [id])?;
        Self::scrub(&db, &["chunks_fts"])
    }

    // ---- conversations ----

    pub fn create_conversation(&self, project_id: Option<&str>, studio: &str, title: &str) -> Result<Conversation> {
        let c = Conversation {
            id: new_id("cnv"),
            project_id: project_id.map(str::to_string),
            title: if title.trim().is_empty() { "New conversation".to_string() } else { title.trim().to_string() },
            studio: studio.to_string(),
            mode: None,
            pinned_model: None,
            workspace_id: None,
            summary: String::new(),
            summary_upto: 0,
            created_at: now_ms(),
            updated_at: now_ms(),
        };
        self.db().execute(
            "INSERT INTO conversations(id, project_id, title, studio, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![c.id, c.project_id, c.title, c.studio, c.created_at, c.updated_at],
        )?;
        Ok(c)
    }

    pub fn get_conversation(&self, id: &str) -> Result<Conversation> {
        self.db()
            .query_row(&format!("SELECT {CONV_COLS} FROM conversations WHERE id = ?1"), [id], conv_from_row)
            .optional()?
            .ok_or_else(|| Error::NotFound("That conversation no longer exists.".into()))
    }

    /// Conversations, most recently used first. `project` filters to one project; `studio` to one area.
    pub fn list_conversations(&self, project: Option<&str>, studio: Option<&str>, limit: usize) -> Result<Vec<Conversation>> {
        let db = self.db();
        let mut st = db.prepare(&format!(
            "SELECT {CONV_COLS} FROM conversations WHERE (?1 IS NULL OR project_id = ?1) AND (?2 IS NULL OR studio = ?2) ORDER BY updated_at DESC LIMIT ?3"
        ))?;
        let rows = st.query_map(params![project, studio, limit as i64], conv_from_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn save_conversation(&self, c: &Conversation) -> Result<()> {
        let n = self.db().execute(
            "UPDATE conversations SET project_id = ?2, title = ?3, studio = ?4, mode = ?5, pinned_model = ?6, workspace_id = ?7, summary = ?8, summary_upto = ?9, updated_at = ?10 WHERE id = ?1",
            params![c.id, c.project_id, c.title, c.studio, c.mode, c.pinned_model, c.workspace_id, c.summary, c.summary_upto, now_ms()],
        )?;
        if n == 0 {
            return Err(Error::NotFound("That conversation no longer exists.".into()));
        }
        Ok(())
    }

    pub fn delete_conversation(&self, id: &str) -> Result<()> {
        let db = self.db();
        // Its messages and the documents attached to it go with it (cascade).
        db.execute("DELETE FROM conversations WHERE id = ?1", [id])?;
        Self::scrub(&db, &["messages_fts", "chunks_fts"])
    }

    // ---- messages ----

    pub fn append_message(&self, conversation_id: &str, m: NewMessage) -> Result<Message> {
        let db = self.db();
        let seq: i64 = db.query_row("SELECT COALESCE(MAX(seq), 0) + 1 FROM messages WHERE conversation_id = ?1", [conversation_id], |r| r.get(0))?;
        let msg = Message {
            id: new_id("msg"),
            conversation_id: conversation_id.to_string(),
            seq,
            role: m.role,
            content: m.content,
            reasoning: m.reasoning,
            tool_calls: m.tool_calls,
            tool_call_id: m.tool_call_id,
            attachments: m.attachments,
            route: m.route,
            created_at: now_ms(),
        };
        db.execute(
            &format!("INSERT INTO messages({MSG_COLS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)"),
            params![
                msg.id,
                msg.conversation_id,
                msg.seq,
                msg.role,
                msg.content,
                msg.reasoning,
                if msg.tool_calls.is_empty() { None } else { Some(serde_json::to_string(&msg.tool_calls)?) },
                msg.tool_call_id,
                if msg.attachments.is_empty() { None } else { Some(serde_json::to_string(&msg.attachments)?) },
                msg.route.as_ref().map(|r| r.to_string()),
                msg.created_at
            ],
        )?;
        db.execute("UPDATE conversations SET updated_at = ?2 WHERE id = ?1", params![conversation_id, msg.created_at])?;
        Ok(msg)
    }

    pub fn list_messages(&self, conversation_id: &str) -> Result<Vec<Message>> {
        let db = self.db();
        let mut st = db.prepare(&format!("SELECT {MSG_COLS} FROM messages WHERE conversation_id = ?1 ORDER BY seq"))?;
        let rows = st.query_map([conversation_id], msg_from_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Delete this message and everything after it (used by "edit" and "regenerate").
    pub fn truncate_messages(&self, conversation_id: &str, from_seq: i64) -> Result<usize> {
        let db = self.db();
        let n = db.execute("DELETE FROM messages WHERE conversation_id = ?1 AND seq >= ?2", params![conversation_id, from_seq])?;
        db.execute("UPDATE conversations SET summary = '', summary_upto = 0 WHERE id = ?1 AND summary_upto >= ?2", params![conversation_id, from_seq])?;
        Ok(n)
    }

    pub fn search_messages(&self, query: &str, limit: usize) -> Result<Vec<MessageHit>> {
        let Some(q) = fts_query(query, false) else { return Ok(Vec::new()) };
        let db = self.db();
        let mut st = db.prepare(
            "SELECT m.id, m.conversation_id, c.title, m.role, snippet(messages_fts, 0, '[', ']', ' … ', 14), m.created_at
             FROM messages_fts JOIN messages m ON m.rowid = messages_fts.rowid JOIN conversations c ON c.id = m.conversation_id
             WHERE messages_fts MATCH ?1 AND m.role IN ('user', 'assistant') ORDER BY bm25(messages_fts), m.created_at DESC LIMIT ?2",
        )?;
        let rows = st.query_map(params![q, limit as i64], |r| {
            Ok(MessageHit { message_id: r.get(0)?, conversation_id: r.get(1)?, conversation_title: r.get(2)?, role: r.get(3)?, snippet: r.get(4)?, created_at: r.get(5)? })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    // ---- memory ----

    pub fn add_memory(&self, project_id: Option<&str>, text: &str, source: &str) -> Result<MemoryItem> {
        let text = text.trim();
        if text.is_empty() {
            return Err(Error::Invalid("A memory cannot be empty.".into()));
        }
        let m = MemoryItem { id: new_id("mem"), project_id: project_id.map(str::to_string), text: text.to_string(), source: source.to_string(), enabled: true, created_at: now_ms(), updated_at: now_ms() };
        self.db().execute(
            "INSERT INTO memory(id, project_id, text, source, enabled, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6)",
            params![m.id, m.project_id, m.text, m.source, m.created_at, m.updated_at],
        )?;
        Ok(m)
    }

    /// All memories, or only those that apply to a conversation in `project` (global + that project).
    pub fn list_memory(&self, scope: Option<Option<&str>>) -> Result<Vec<MemoryItem>> {
        let db = self.db();
        let map = |r: &rusqlite::Row| -> rusqlite::Result<MemoryItem> {
            Ok(MemoryItem { id: r.get(0)?, project_id: r.get(1)?, text: r.get(2)?, source: r.get(3)?, enabled: r.get::<_, i64>(4)? != 0, created_at: r.get(5)?, updated_at: r.get(6)? })
        };
        const COLS: &str = "id, project_id, text, source, enabled, created_at, updated_at";
        let rows: Vec<MemoryItem> = match scope {
            None => db.prepare(&format!("SELECT {COLS} FROM memory ORDER BY created_at"))?.query_map([], map)?.collect::<rusqlite::Result<_>>()?,
            Some(project) => db
                .prepare(&format!("SELECT {COLS} FROM memory WHERE enabled = 1 AND (project_id IS NULL OR project_id = ?1) ORDER BY created_at"))?
                .query_map(params![project], map)?
                .collect::<rusqlite::Result<_>>()?,
        };
        Ok(rows)
    }

    pub fn update_memory(&self, id: &str, text: Option<&str>, enabled: Option<bool>) -> Result<()> {
        let db = self.db();
        let n = db.execute(
            "UPDATE memory SET text = COALESCE(?2, text), enabled = COALESCE(?3, enabled), updated_at = ?4 WHERE id = ?1",
            params![id, text.map(str::trim).filter(|t| !t.is_empty()), enabled.map(|b| b as i64), now_ms()],
        )?;
        if n == 0 {
            return Err(Error::NotFound("That memory no longer exists.".into()));
        }
        Ok(())
    }

    pub fn delete_memory(&self, id: &str) -> Result<()> {
        let db = self.db();
        db.execute("DELETE FROM memory WHERE id = ?1", [id])?;
        Self::scrub(&db, &[])
    }

    pub fn clear_memory(&self) -> Result<usize> {
        let db = self.db();
        let n = db.execute("DELETE FROM memory", [])?;
        Self::scrub(&db, &[])?;
        Ok(n)
    }

    // ---- documents and chunks ----

    #[allow(clippy::too_many_arguments)]
    pub fn add_document(&self, project_id: Option<&str>, conversation_id: Option<&str>, name: &str, kind: &str, bytes: usize, sha256: &str, chars: usize, chunks: &[(usize, String)]) -> Result<Document> {
        let mut db = self.db();
        let tx = db.transaction()?;
        let d = Document {
            id: new_id("doc"),
            project_id: project_id.map(str::to_string),
            conversation_id: conversation_id.map(str::to_string),
            name: name.to_string(),
            kind: kind.to_string(),
            bytes: bytes as i64,
            sha256: sha256.to_string(),
            chars: chars as i64,
            chunk_count: chunks.len() as i64,
            created_at: now_ms(),
        };
        tx.execute(
            &format!("INSERT INTO documents({DOC_COLS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)"),
            params![d.id, d.project_id, d.conversation_id, d.name, d.kind, d.bytes, d.sha256, d.chars, d.chunk_count, d.created_at],
        )?;
        {
            let mut st = tx.prepare("INSERT INTO chunks(document_id, ord, text, start) VALUES (?1, ?2, ?3, ?4)")?;
            for (i, (start, text)) in chunks.iter().enumerate() {
                st.execute(params![d.id, i as i64, text, *start as i64])?;
            }
        }
        tx.commit()?;
        Ok(d)
    }

    pub fn get_document(&self, id: &str) -> Result<Document> {
        self.db()
            .query_row(&format!("SELECT {DOC_COLS} FROM documents WHERE id = ?1"), [id], doc_from_row)
            .optional()?
            .ok_or_else(|| Error::NotFound("That document no longer exists.".into()))
    }

    /// Library documents (not chat attachments) for a project, or all when `project` is `None`.
    pub fn list_documents(&self, project: Option<&str>) -> Result<Vec<Document>> {
        let db = self.db();
        let mut st = db.prepare(&format!("SELECT {DOC_COLS} FROM documents WHERE conversation_id IS NULL AND (?1 IS NULL OR project_id = ?1) ORDER BY created_at DESC"))?;
        let rows = st.query_map(params![project], doc_from_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Documents attached to one conversation, oldest first.
    pub fn list_attachments(&self, conversation_id: &str) -> Result<Vec<Document>> {
        let db = self.db();
        let mut st = db.prepare(&format!("SELECT {DOC_COLS} FROM documents WHERE conversation_id = ?1 ORDER BY created_at"))?;
        let rows = st.query_map(params![conversation_id], doc_from_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Number of library documents in scope for a project (its own plus global ones).
    pub fn count_library(&self, project: Option<&str>) -> Result<usize> {
        let n: i64 = self.db().query_row("SELECT COUNT(*) FROM documents WHERE conversation_id IS NULL AND (project_id IS NULL OR project_id = ?1)", params![project], |r| r.get(0))?;
        Ok(n as usize)
    }

    pub fn delete_document(&self, id: &str) -> Result<()> {
        let db = self.db();
        db.execute("DELETE FROM documents WHERE id = ?1", [id])?;
        Self::scrub(&db, &["chunks_fts"])
    }

    pub fn document_chunks(&self, document_id: &str) -> Result<Vec<Chunk>> {
        let db = self.db();
        let mut st = db.prepare("SELECT c.id, c.document_id, d.name, c.ord, c.text, c.start FROM chunks c JOIN documents d ON d.id = c.document_id WHERE c.document_id = ?1 ORDER BY c.ord")?;
        let rows = st.query_map([document_id], |r| Ok(Chunk { id: r.get(0)?, document_id: r.get(1)?, document_name: r.get(2)?, ord: r.get(3)?, text: r.get(4)?, start: r.get(5)? }))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// BM25 search over chunks. `docs` restricts to specific documents; otherwise `project`
    /// restricts to a project's library (plus global documents). Returns (chunk, bm25 score), best first.
    pub fn search_chunks(&self, query: &str, docs: &[String], project: Option<&str>, limit: usize) -> Result<Vec<(Chunk, f64)>> {
        let Some(q) = fts_query(query, true) else { return Ok(Vec::new()) };
        let db = self.db();
        let doc_filter = serde_json::to_string(docs)?;
        let mut st = db.prepare(
            "SELECT c.id, c.document_id, d.name, c.ord, c.text, c.start, bm25(chunks_fts) AS score
             FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid JOIN documents d ON d.id = c.document_id
             WHERE chunks_fts MATCH ?1
               AND ((?2 = '[]' AND d.conversation_id IS NULL AND (d.project_id IS NULL OR d.project_id = ?3))
                    OR c.document_id IN (SELECT value FROM json_each(?2)))
             ORDER BY score LIMIT ?4",
        )?;
        let rows = st.query_map(params![q, doc_filter, project, limit as i64], |r| {
            Ok((Chunk { id: r.get(0)?, document_id: r.get(1)?, document_name: r.get(2)?, ord: r.get(3)?, text: r.get(4)?, start: r.get(5)? }, r.get::<_, f64>(6)?))
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn set_chunk_embedding(&self, chunk_id: i64, model: &str, embedding: &[f32]) -> Result<()> {
        self.db().execute("UPDATE chunks SET embedding = ?2, embed_model = ?3 WHERE id = ?1", params![chunk_id, embedding_to_blob(embedding), model])?;
        Ok(())
    }

    /// Chunks without an embedding from `model`, oldest first.
    pub fn chunks_missing_embedding(&self, model: &str, limit: usize) -> Result<Vec<(i64, String)>> {
        let db = self.db();
        let mut st = db.prepare("SELECT id, text FROM chunks WHERE embedding IS NULL OR embed_model IS NOT ?1 ORDER BY id LIMIT ?2")?;
        let rows = st.query_map(params![model, limit as i64], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Embedded chunks in scope, for vector search: (chunk, embedding).
    pub fn embedded_chunks(&self, model: &str, docs: &[String], project: Option<&str>) -> Result<Vec<(Chunk, Vec<f32>)>> {
        let db = self.db();
        let doc_filter = serde_json::to_string(docs)?;
        let mut st = db.prepare(
            "SELECT c.id, c.document_id, d.name, c.ord, c.text, c.start, c.embedding
             FROM chunks c JOIN documents d ON d.id = c.document_id
             WHERE c.embed_model = ?1 AND c.embedding IS NOT NULL
               AND ((?2 = '[]' AND d.conversation_id IS NULL AND (d.project_id IS NULL OR d.project_id = ?3))
                    OR c.document_id IN (SELECT value FROM json_each(?2)))",
        )?;
        let rows = st.query_map(params![model, doc_filter, project], |r| {
            let blob: Vec<u8> = r.get(6)?;
            Ok((Chunk { id: r.get(0)?, document_id: r.get(1)?, document_name: r.get(2)?, ord: r.get(3)?, text: r.get(4)?, start: r.get(5)? }, blob_to_embedding(&blob)))
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    // ---- models ----

    pub fn upsert_model(&self, m: &InstalledModel) -> Result<()> {
        self.db().execute(
            "INSERT INTO models(id, path, bytes, sha256, source, verified, meta, installed_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET path = excluded.path, bytes = excluded.bytes, sha256 = excluded.sha256, source = excluded.source, verified = excluded.verified, meta = excluded.meta",
            params![m.id, m.path, m.bytes, m.sha256, m.source, m.verified as i64, m.meta.to_string(), m.installed_at],
        )?;
        Ok(())
    }

    pub fn list_models(&self) -> Result<Vec<InstalledModel>> {
        let db = self.db();
        let mut st = db.prepare("SELECT id, path, bytes, sha256, source, verified, meta, installed_at FROM models ORDER BY installed_at")?;
        let rows = st.query_map([], |r| {
            let meta: String = r.get(6)?;
            Ok(InstalledModel {
                id: r.get(0)?,
                path: r.get(1)?,
                bytes: r.get(2)?,
                sha256: r.get(3)?,
                source: r.get(4)?,
                verified: r.get::<_, i64>(5)? != 0,
                meta: serde_json::from_str(&meta).unwrap_or(serde_json::Value::Null),
                installed_at: r.get(7)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn get_model(&self, id: &str) -> Result<Option<InstalledModel>> {
        Ok(self.list_models()?.into_iter().find(|m| m.id == id))
    }

    pub fn remove_model(&self, id: &str) -> Result<()> {
        let db = self.db();
        db.execute("DELETE FROM models WHERE id = ?1", [id])?;
        db.execute("DELETE FROM calibration WHERE model_id = ?1", [id])?;
        db.execute("DELETE FROM model_speed WHERE model_id = ?1", [id])?;
        db.execute("DELETE FROM speed_samples WHERE model_id = ?1", [id])?;
        Ok(())
    }

    // ---- calibration ----

    pub fn put_calibration(&self, row: &CalibrationRow) -> Result<()> {
        self.db().execute(
            "INSERT INTO calibration(model_id, kind, strategy, n, passed, mean_ms, measured_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(model_id, kind, strategy) DO UPDATE SET n = excluded.n, passed = excluded.passed, mean_ms = excluded.mean_ms, measured_at = excluded.measured_at",
            params![row.model_id, row.kind, row.strategy, row.n, row.passed, row.mean_ms, row.measured_at],
        )?;
        Ok(())
    }

    /// Add one observation to a counter row (used for check results seen in real use).
    pub fn bump_calibration(&self, model_id: &str, kind: &str, strategy: &str, passed: bool, ms: f64) -> Result<()> {
        self.db().execute(
            "INSERT INTO calibration(model_id, kind, strategy, n, passed, mean_ms, measured_at) VALUES (?1, ?2, ?3, 1, ?4, ?5, ?6)
             ON CONFLICT(model_id, kind, strategy) DO UPDATE SET mean_ms = (mean_ms * n + excluded.mean_ms) / (n + 1), n = n + 1, passed = passed + excluded.passed, measured_at = excluded.measured_at",
            params![model_id, kind, strategy, passed as i64, ms, now_ms()],
        )?;
        Ok(())
    }

    /// Forget measured results for a model (before measuring again), keeping usage counters.
    pub fn clear_calibration(&self, model_id: &str) -> Result<()> {
        self.db().execute("DELETE FROM calibration WHERE model_id = ?1 AND strategy NOT LIKE 'usage%'", [model_id])?;
        Ok(())
    }

    /// Replace a model's measured results (everything but its usage counters) in one step.
    /// Store what a calibration run measured for a model, replacing what an earlier run
    /// measured. With `kinds`, only those kinds of task were re-measured and only their rows
    /// are replaced. What everyday use has added (`usage` rows) is kept either way.
    pub fn replace_calibration(&self, model_id: &str, kinds: &[String], rows: &[CalibrationRow]) -> Result<()> {
        let mut db = self.db();
        let tx = db.transaction()?;
        if kinds.is_empty() {
            tx.execute("DELETE FROM calibration WHERE model_id = ?1 AND strategy NOT LIKE 'usage%'", [model_id])?;
        } else {
            for kind in kinds {
                tx.execute("DELETE FROM calibration WHERE model_id = ?1 AND kind = ?2 AND strategy NOT LIKE 'usage%'", params![model_id, kind])?;
            }
        }
        for r in rows {
            tx.execute(
                "INSERT INTO calibration(model_id, kind, strategy, n, passed, mean_ms, measured_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![model_id, r.kind, r.strategy, r.n, r.passed, r.mean_ms, r.measured_at],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn list_calibration(&self) -> Result<Vec<CalibrationRow>> {
        let db = self.db();
        let mut st = db.prepare("SELECT model_id, kind, strategy, n, passed, mean_ms, measured_at FROM calibration ORDER BY model_id, kind, strategy")?;
        let rows = st.query_map([], |r| Ok(CalibrationRow { model_id: r.get(0)?, kind: r.get(1)?, strategy: r.get(2)?, n: r.get(3)?, passed: r.get(4)?, mean_ms: r.get(5)?, measured_at: r.get(6)? }))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn put_speed(&self, s: &ModelSpeed) -> Result<()> {
        self.db().execute(
            "INSERT INTO model_speed(model_id, gen_tps, prompt_tps, load_ms, rss_mb, ctx, threads, measured_at, held_mb) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(model_id) DO UPDATE SET gen_tps = excluded.gen_tps, prompt_tps = excluded.prompt_tps, load_ms = excluded.load_ms, rss_mb = excluded.rss_mb, ctx = excluded.ctx, threads = excluded.threads, measured_at = excluded.measured_at, held_mb = excluded.held_mb",
            params![s.model_id, s.gen_tps, s.prompt_tps, s.load_ms, s.rss_mb, s.ctx, s.threads, s.measured_at, s.held_mb],
        )?;
        Ok(())
    }

    /// Record how fast one answer was. Zero means "not measured in this answer". Only the most
    /// recent samples are kept.
    pub fn add_speed_sample(&self, model_id: &str, gen_tps: f64, prompt_tps: f64, at: i64) -> Result<()> {
        let db = self.db();
        db.execute("INSERT INTO speed_samples(model_id, at, gen_tps, prompt_tps) VALUES (?1, ?2, ?3, ?4)", params![model_id, at, gen_tps, prompt_tps])?;
        db.execute(
            "DELETE FROM speed_samples WHERE model_id = ?1 AND id NOT IN (SELECT id FROM speed_samples WHERE model_id = ?1 ORDER BY id DESC LIMIT ?2)",
            params![model_id, SPEED_SAMPLES_KEPT],
        )?;
        Ok(())
    }

    pub fn clear_speed_samples(&self, model_id: &str) -> Result<()> {
        self.db().execute("DELETE FROM speed_samples WHERE model_id = ?1", params![model_id])?;
        Ok(())
    }

    /// Typical recent speed of a model: the median of its latest generation samples and of its
    /// latest prompt samples (each `None` when there are none). A median, because one answer
    /// given while the device was busy must not colour every plan after it.
    pub fn typical_speed(&self, model_id: &str) -> Result<(Option<f64>, Option<f64>)> {
        let db = self.db();
        let column = |name: &str| -> Result<Option<f64>> {
            let mut st = db.prepare(&format!("SELECT {name} FROM speed_samples WHERE model_id = ?1 AND {name} > 0 ORDER BY id DESC LIMIT ?2"))?;
            let values: Vec<f64> = st.query_map(params![model_id, SPEED_SAMPLES_USED], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
            Ok(median(values))
        };
        Ok((column("gen_tps")?, column("prompt_tps")?))
    }

    pub fn list_speed(&self) -> Result<Vec<ModelSpeed>> {
        let db = self.db();
        let mut st = db.prepare(
            "SELECT model_id, gen_tps, prompt_tps, load_ms, rss_mb, ctx, threads, measured_at,
                    (SELECT COUNT(*) FROM speed_samples s WHERE s.model_id = model_speed.model_id AND s.gen_tps > 0), held_mb
             FROM model_speed",
        )?;
        let rows = st.query_map([], |r| {
            Ok(ModelSpeed { model_id: r.get(0)?, gen_tps: r.get(1)?, prompt_tps: r.get(2)?, load_ms: r.get(3)?, rss_mb: r.get(4)?, held_mb: r.get(9)?, ctx: r.get(5)?, threads: r.get(6)?, measured_at: r.get(7)?, samples: r.get(8)? })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    // ---- workspaces ----

    pub fn add_workspace(&self, path: &str, name: &str) -> Result<Workspace> {
        let db = self.db();
        if let Some(existing) = Self::workspace_by(&db, "path", path)? {
            return Ok(existing);
        }
        let w = Workspace { id: new_id("wsp"), path: path.to_string(), name: name.to_string(), auto_edit: false, allowed_commands: Vec::new(), created_at: now_ms() };
        db.execute("INSERT INTO workspaces(id, path, name, created_at) VALUES (?1, ?2, ?3, ?4)", params![w.id, w.path, w.name, w.created_at])?;
        Ok(w)
    }

    fn workspace_by(db: &Connection, col: &str, val: &str) -> Result<Option<Workspace>> {
        Ok(db
            .query_row(&format!("SELECT id, path, name, auto_edit, allowed_commands, created_at FROM workspaces WHERE {col} = ?1"), [val], |r| {
                Ok(Workspace { id: r.get(0)?, path: r.get(1)?, name: r.get(2)?, auto_edit: r.get::<_, i64>(3)? != 0, allowed_commands: json_vec(Some(r.get::<_, String>(4)?)), created_at: r.get(5)? })
            })
            .optional()?)
    }

    pub fn get_workspace(&self, id: &str) -> Result<Workspace> {
        Self::workspace_by(&self.db(), "id", id)?.ok_or_else(|| Error::NotFound("That workspace is no longer authorised.".into()))
    }

    pub fn list_workspaces(&self) -> Result<Vec<Workspace>> {
        let db = self.db();
        let mut st = db.prepare("SELECT id, path, name, auto_edit, allowed_commands, created_at FROM workspaces ORDER BY created_at DESC")?;
        let rows = st.query_map([], |r| {
            Ok(Workspace { id: r.get(0)?, path: r.get(1)?, name: r.get(2)?, auto_edit: r.get::<_, i64>(3)? != 0, allowed_commands: json_vec(Some(r.get::<_, String>(4)?)), created_at: r.get(5)? })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn save_workspace(&self, w: &Workspace) -> Result<()> {
        self.db().execute("UPDATE workspaces SET name = ?2, auto_edit = ?3, allowed_commands = ?4 WHERE id = ?1", params![w.id, w.name, w.auto_edit as i64, serde_json::to_string(&w.allowed_commands)?])?;
        Ok(())
    }

    pub fn remove_workspace(&self, id: &str) -> Result<()> {
        self.db().execute("DELETE FROM workspaces WHERE id = ?1", [id])?;
        Ok(())
    }

    // ---- ledgers ----

    pub fn log_egress(&self, purpose: &str, host: &str, path: &str, allowed: bool) -> Result<i64> {
        let db = self.db();
        db.execute("INSERT INTO egress_log(ts, purpose, host, path, allowed) VALUES (?1, ?2, ?3, ?4, ?5)", params![now_ms(), purpose, host, path, allowed as i64])?;
        Ok(db.last_insert_rowid())
    }

    pub fn finish_egress(&self, id: i64, status: Option<u16>, bytes_received: u64) -> Result<()> {
        self.db().execute("UPDATE egress_log SET status = ?2, bytes_received = ?3 WHERE id = ?1", params![id, status.map(|s| s as i64), bytes_received as i64])?;
        Ok(())
    }

    pub fn list_egress(&self, limit: usize) -> Result<Vec<EgressEntry>> {
        let db = self.db();
        let mut st = db.prepare("SELECT id, ts, purpose, host, path, allowed, status, bytes_received FROM egress_log ORDER BY id DESC LIMIT ?1")?;
        let rows = st.query_map([limit as i64], |r| {
            Ok(EgressEntry { id: r.get(0)?, ts: r.get(1)?, purpose: r.get(2)?, host: r.get(3)?, path: r.get(4)?, allowed: r.get::<_, i64>(5)? != 0, status: r.get(6)?, bytes_received: r.get(7)? })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn log_audit(&self, kind: &str, summary: &str, decision: &str) -> Result<()> {
        self.db().execute("INSERT INTO audit_log(ts, kind, summary, decision) VALUES (?1, ?2, ?3, ?4)", params![now_ms(), kind, summary, decision])?;
        Ok(())
    }

    pub fn list_audit(&self, limit: usize) -> Result<Vec<AuditEntry>> {
        let db = self.db();
        let mut st = db.prepare("SELECT id, ts, kind, summary, decision FROM audit_log ORDER BY id DESC LIMIT ?1")?;
        let rows = st.query_map([limit as i64], |r| Ok(AuditEntry { id: r.get(0)?, ts: r.get(1)?, kind: r.get(2)?, summary: r.get(3)?, decision: r.get(4)? }))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Erase everything the user created: conversations, memory, documents, projects, ledgers.
    /// Installed models and settings are kept.
    pub fn erase_user_data(&self) -> Result<()> {
        self.db().execute_batch(
            "DELETE FROM messages; DELETE FROM conversations; DELETE FROM memory; DELETE FROM chunks; DELETE FROM documents;
             DELETE FROM projects; DELETE FROM workspaces; DELETE FROM egress_log; DELETE FROM audit_log;
             INSERT INTO messages_fts(messages_fts) VALUES ('rebuild'); INSERT INTO chunks_fts(chunks_fts) VALUES ('rebuild'); VACUUM;",
        )?;
        // VACUUM writes the new pages through the write-ahead log, which still holds the old ones.
        Self::scrub(&self.db(), &[])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_round_trip() {
        let s = Store::in_memory().unwrap();
        assert_eq!(s.get_setting::<String>("mode").unwrap(), None);
        s.set_setting("mode", &"balanced").unwrap();
        s.set_setting("mode", &"max").unwrap();
        assert_eq!(s.get_setting::<String>("mode").unwrap().as_deref(), Some("max"));
    }

    #[test]
    fn conversations_messages_and_search() {
        let s = Store::in_memory().unwrap();
        let p = s.create_project("Garden", "Be brief.").unwrap();
        let c = s.create_conversation(Some(&p.id), "chat", "Tomatoes").unwrap();
        let m1 = s.append_message(&c.id, NewMessage::new("user", "How do I prune tomato plants?")).unwrap();
        let mut reply = NewMessage::new("assistant", "Pinch out the side shoots weekly.");
        reply.route = Some(serde_json::json!({"model": "pebble"}));
        reply.tool_calls = vec![ToolCall { id: "1".into(), name: "calc".into(), arguments: "{}".into() }];
        let m2 = s.append_message(&c.id, reply).unwrap();
        assert_eq!((m1.seq, m2.seq), (1, 2));
        let msgs = s.list_messages(&c.id).unwrap();
        assert_eq!(msgs.len(), 2);
        assert_eq!(msgs[1].route.as_ref().unwrap()["model"], "pebble");
        assert_eq!(msgs[1].tool_calls[0].name, "calc");

        let hits = s.search_messages("tomato prune", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].conversation_title, "Tomatoes");
        assert!(hits[0].snippet.contains("[prune]"), "{}", hits[0].snippet);
        assert!(s.search_messages("\"); DROP TABLE messages; --", 10).unwrap().is_empty());
        assert!(s.search_messages("", 10).unwrap().is_empty());

        assert_eq!(s.truncate_messages(&c.id, 2).unwrap(), 1);
        assert!(s.search_messages("shoots", 10).unwrap().is_empty(), "search index must follow deletes");
        assert_eq!(s.list_conversations(Some(&p.id), None, 10).unwrap().len(), 1);
        s.delete_project(&p.id).unwrap();
        assert_eq!(s.get_conversation(&c.id).unwrap().project_id, None, "deleting a project keeps its conversations");
        s.delete_conversation(&c.id).unwrap();
        assert!(matches!(s.get_conversation(&c.id), Err(Error::NotFound(_))));
        assert!(s.list_messages(&c.id).unwrap().is_empty());
    }

    /// Every file of the database (main, write-ahead log, shared memory), concatenated.
    fn database_bytes(path: &Path) -> Vec<u8> {
        let mut all = Vec::new();
        for suffix in ["", "-wal", "-shm"] {
            let mut name = path.as_os_str().to_owned();
            name.push(suffix);
            if let Ok(b) = std::fs::read(std::path::PathBuf::from(name)) {
                all.extend_from_slice(&b);
            }
        }
        all
    }

    fn contains(haystack: &[u8], needle: &str) -> bool {
        haystack.windows(needle.len()).any(|w| w == needle.as_bytes())
    }

    #[test]
    fn deleted_content_is_scrubbed_from_the_database_files() {
        let dir = std::env::temp_dir().join(format!("waystone-scrub-{}", new_id("t")));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("waystone.db");
        let s = Store::open(&path).unwrap();
        // Kept content around the deleted content, so the pages stay in use.
        let keep = s.create_conversation(None, "chat", "Kept").unwrap();
        for i in 0..40 {
            s.append_message(&keep.id, NewMessage::new("user", &format!("ordinary kept message number {i} about the garden"))).unwrap();
        }
        s.add_memory(None, "kept memory: prefers metric units", "user").unwrap();

        let mem = s.add_memory(None, "secret memory quokkazebra4417 lives here", "user").unwrap();
        let c = s.create_conversation(None, "chat", "Private").unwrap();
        s.append_message(&c.id, NewMessage::new("user", "my private note narwhalfjord8812 for later")).unwrap();
        let doc = s.add_document(None, None, "notes.txt", "text", 40, "0", 40, &[(0, "document text pangolinmesa3307 inside".to_string())]).unwrap();
        let p = s.create_project("Side project", "").unwrap();
        s.add_memory(Some(&p.id), "project memory axolotlridge5523", "user").unwrap();
        s.add_document(Some(&p.id), None, "plan.txt", "text", 40, "1", 40, &[(0, "project document okapidelta9046 text".to_string())]).unwrap();
        let markers = ["quokkazebra4417", "narwhalfjord8812", "pangolinmesa3307", "axolotlridge5523", "okapidelta9046"];
        let before = database_bytes(&path);
        assert!(markers.iter().all(|m| contains(&before, m)), "the test must first see every marker in the files");

        s.delete_memory(&mem.id).unwrap();
        s.delete_conversation(&c.id).unwrap();
        s.delete_document(&doc.id).unwrap();
        s.delete_project(&p.id).unwrap();
        let after = database_bytes(&path);
        for m in markers {
            assert!(!contains(&after, m), "{m} is still in the database files after it was deleted");
        }
        assert!(contains(&after, "ordinary kept message number 39"), "kept content must survive");
        assert!(s.search_messages("garden", 50).unwrap().len() == 40);
        assert!(s.search_messages("narwhalfjord8812", 5).unwrap().is_empty());
        drop(s);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn memory_is_scoped_inspectable_and_deletable() {
        let s = Store::in_memory().unwrap();
        let p = s.create_project("Work", "").unwrap();
        let g = s.add_memory(None, "Prefers metric units", "user").unwrap();
        let w = s.add_memory(Some(&p.id), "The API is written in Go", "suggested").unwrap();
        assert_eq!(s.list_memory(None).unwrap().len(), 2);
        assert_eq!(s.list_memory(Some(None)).unwrap().len(), 1, "a chat outside the project must not see project memory");
        assert_eq!(s.list_memory(Some(Some(&p.id))).unwrap().len(), 2);
        s.update_memory(&g.id, Some("Prefers imperial units"), Some(false)).unwrap();
        assert_eq!(s.list_memory(Some(None)).unwrap().len(), 0, "disabled memories are not used");
        assert_eq!(s.list_memory(None).unwrap()[0].text, "Prefers imperial units");
        s.delete_memory(&w.id).unwrap();
        assert_eq!(s.clear_memory().unwrap(), 1);
        assert!(s.list_memory(None).unwrap().is_empty());
        assert!(s.add_memory(None, "   ", "user").is_err());
    }

    #[test]
    fn documents_chunks_and_scoped_search() {
        let s = Store::in_memory().unwrap();
        let p = s.create_project("Research", "").unwrap();
        let c = s.create_conversation(None, "chat", "t").unwrap();
        let lib = s.add_document(Some(&p.id), None, "bees.md", "markdown", 100, "aa", 90, &[(0, "Honey bees communicate with a waggle dance.".into()), (45, "Bumblebees nest underground.".into())]).unwrap();
        let att = s.add_document(None, Some(&c.id), "invoice.txt", "text", 50, "bb", 40, &[(0, "Invoice total: 420 euros for honey jars.".into())]).unwrap();
        let global = s.add_document(None, None, "notes.txt", "text", 10, "cc", 10, &[(0, "Wasps are not bees.".into())]).unwrap();

        // Library search inside the project sees project + global documents, never chat attachments.
        let hits = s.search_chunks("how do bees dance", &[], Some(&p.id), 5).unwrap();
        let names: Vec<&str> = hits.iter().map(|(c, _)| c.document_name.as_str()).collect();
        assert_eq!(names[0], "bees.md");
        assert!(names.contains(&"notes.txt") && !names.contains(&"invoice.txt"), "{names:?}");
        // Outside the project only global documents are visible.
        let hits = s.search_chunks("bees", &[], None, 5).unwrap();
        assert!(hits.iter().all(|(c, _)| c.document_id == global.id));
        // An explicit attachment list searches exactly those documents.
        let hits = s.search_chunks("honey", &[att.id.clone()], None, 5).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].0.document_id, att.id);

        s.set_chunk_embedding(hits[0].0.id, "embed-a", &[0.5, -1.0, 2.0]).unwrap();
        let emb = s.embedded_chunks("embed-a", &[att.id.clone()], None).unwrap();
        assert_eq!(emb[0].1, vec![0.5, -1.0, 2.0]);
        assert_eq!(s.chunks_missing_embedding("embed-a", 10).unwrap().len(), 3);

        assert_eq!(s.document_chunks(&lib.id).unwrap().len(), 2);
        s.delete_document(&lib.id).unwrap();
        assert!(s.search_chunks("waggle", &[], Some(&p.id), 5).unwrap().is_empty(), "deleted documents must leave the index");
        s.delete_conversation(&c.id).unwrap();
        assert!(matches!(s.get_document(&att.id), Err(Error::NotFound(_))), "attachments are deleted with their conversation");
    }

    #[test]
    fn models_workspaces_and_ledgers() {
        let s = Store::in_memory().unwrap();
        let m = InstalledModel { id: "m1".into(), path: "/x/m1.gguf".into(), bytes: 10, sha256: "ab".into(), source: "catalog".into(), verified: true, meta: serde_json::json!({}), installed_at: 1 };
        s.upsert_model(&m).unwrap();
        s.upsert_model(&InstalledModel { bytes: 11, ..m.clone() }).unwrap();
        assert_eq!(s.list_models().unwrap()[0].bytes, 11);
        s.put_calibration(&CalibrationRow { model_id: "m1".into(), kind: "math".into(), strategy: "direct".into(), n: 4, passed: 3, mean_ms: 10.0, measured_at: 1 }).unwrap();
        s.put_speed(&ModelSpeed { model_id: "m1".into(), gen_tps: 20.0, prompt_tps: 200.0, load_ms: 900, rss_mb: Some(600), held_mb: Some(350), ctx: 4096, threads: 4, measured_at: 1, samples: 0 }).unwrap();
        assert_eq!(s.list_calibration().unwrap().len(), 1);
        s.remove_model("m1").unwrap();
        assert!(s.list_calibration().unwrap().is_empty() && s.list_speed().unwrap().is_empty());

        let w = s.add_workspace("/home/me/proj", "proj").unwrap();
        assert_eq!(s.add_workspace("/home/me/proj", "again").unwrap().id, w.id, "a folder is authorised once");
        let mut w2 = s.get_workspace(&w.id).unwrap();
        w2.allowed_commands.push("pytest".into());
        w2.auto_edit = true;
        s.save_workspace(&w2).unwrap();
        assert_eq!(s.list_workspaces().unwrap()[0], w2);

        let id = s.log_egress("model download", "huggingface.co", "/a/b.gguf", true).unwrap();
        s.finish_egress(id, Some(200), 1234).unwrap();
        s.log_egress("blocked", "example.com", "/", false).unwrap();
        let log = s.list_egress(10).unwrap();
        assert_eq!(log.len(), 2);
        assert_eq!(log[1].bytes_received, 1234);
        assert!(!log[0].allowed);
        s.log_audit("run_command", "pytest -q", "allowed once").unwrap();
        assert_eq!(s.list_audit(5).unwrap()[0].decision, "allowed once");

        s.erase_user_data().unwrap();
        assert!(s.list_egress(10).unwrap().is_empty() && s.list_workspaces().unwrap().is_empty());
    }

    #[test]
    fn fts_query_is_safe() {
        assert_eq!(fts_query("hello, World!", false).unwrap(), "\"hello\" AND \"world\"");
        assert_eq!(fts_query("a 7 b", true).unwrap(), "\"7\"");
        assert_eq!(fts_query("\"*^ -", true), None);
    }

    #[test]
    fn typical_speed_is_a_median_of_recent_answers() {
        let s = Store::in_memory().unwrap();
        assert_eq!(s.typical_speed("m1").unwrap(), (None, None));
        // One answer given while the device was busy, then normal ones.
        s.add_speed_sample("m1", 0.3, 0.0, 1).unwrap();
        assert_eq!(s.typical_speed("m1").unwrap().0, Some(0.3));
        s.add_speed_sample("m1", 12.0, 150.0, 2).unwrap();
        let (two, reading) = s.typical_speed("m1").unwrap();
        assert!((two.unwrap() - (0.3f64 * 12.0).sqrt()).abs() < 1e-9, "even counts use the geometric mean of the middle two");
        assert_eq!(reading, Some(150.0), "answers without a prompt figure are left out of the prompt median");
        s.add_speed_sample("m1", 11.0, 0.0, 3).unwrap();
        assert_eq!(s.typical_speed("m1").unwrap().0, Some(11.0), "the odd one out no longer matters");
        // Only the latest samples count, and old ones are dropped.
        for i in 0..20 {
            s.add_speed_sample("m1", 20.0, 0.0, 10 + i).unwrap();
        }
        assert_eq!(s.typical_speed("m1").unwrap().0, Some(20.0));
        let kept: i64 = s.db().query_row("SELECT COUNT(*) FROM speed_samples WHERE model_id = 'm1'", [], |r| r.get(0)).unwrap();
        assert_eq!(kept, SPEED_SAMPLES_KEPT);
        s.clear_speed_samples("m1").unwrap();
        assert_eq!(s.typical_speed("m1").unwrap(), (None, None));
    }

    #[test]
    fn opens_on_disk_and_persists() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sub").join("waystone.db");
        {
            let s = Store::open(&path).unwrap();
            s.set_setting("k", &42).unwrap();
        }
        let s = Store::open(&path).unwrap();
        assert_eq!(s.get_setting::<i64>("k").unwrap(), Some(42));
    }
}
