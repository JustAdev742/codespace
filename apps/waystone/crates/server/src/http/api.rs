//! The application API used by the interface. See docs/API.md.

use super::{ApiError, ApiJson, ApiResult, ServerState};
use axum::extract::{DefaultBodyLimit, Multipart, Path, Query, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post};
use axum::{Json, Router};
use futures_util::{Stream, StreamExt};
use serde::{Deserialize, Deserializer};
use serde_json::{Value, json};
use std::convert::Infallible;
use std::time::Duration;
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::mpsc::unbounded_channel;
use tokio_stream::wrappers::UnboundedReceiverStream;
use waystone_core::Error;
use waystone_core::app::chat::{ChatEvent, TurnRequest};
use waystone_core::app::code::WorkspacePatch;
use waystone_core::context::Capsule;
use waystone_core::ingest::MAX_FILE_BYTES;
use waystone_core::route::Mode;
use waystone_core::workspace::Decision;

pub fn routes() -> Router<ServerState> {
    Router::new()
        .route("/status", get(status))
        .route("/settings", get(get_settings).patch(patch_settings))
        .route("/events", get(events))
        .route("/models", get(models))
        .route("/models/import", post(import_model))
        .route("/models/{id}", delete(remove_model))
        .route("/models/{id}/install", post(install_model))
        .route("/models/{id}/cancel", post(cancel_install))
        .route("/models/{id}/load", post(load_model))
        .route("/models/{id}/unload", post(unload_model))
        .route("/models/{id}/measure", post(measure_model))
        .route("/models/{id}/calibrate", post(calibrate_model).delete(stop_calibration))
        .route("/calibration", get(calibration))
        .route("/plan", post(plan_preview))
        .route("/projects", get(list_projects).post(create_project))
        .route("/projects/{id}", patch(update_project).delete(delete_project))
        .route("/conversations", get(list_conversations).post(create_conversation))
        .route("/conversations/import", post(import_conversation))
        .route("/conversations/{id}", get(get_conversation).patch(update_conversation).delete(delete_conversation))
        .route("/conversations/{id}/turn", post(turn))
        .route("/conversations/{id}/stop", post(stop))
        .route("/conversations/{id}/export", get(export))
        .route("/search", get(search))
        .route("/memory", get(list_memory).post(add_memory).delete(clear_memory))
        .route("/memory/{id}", patch(update_memory).delete(delete_memory))
        .route("/documents", get(list_documents).post(upload_document).layer(DefaultBodyLimit::max(MAX_FILE_BYTES + (1 << 20))))
        .route("/documents/{id}", get(get_document).delete(delete_document))
        .route("/retrieve", post(retrieve))
        .route("/workspaces", get(list_workspaces).post(add_workspace))
        .route("/workspaces/{id}", patch(update_workspace).delete(remove_workspace))
        .route("/workspaces/{id}/tree", get(workspace_tree))
        .route("/workspaces/{id}/file", get(workspace_file).put(workspace_save).layer(DefaultBodyLimit::max(waystone_core::workspace::MAX_FILE_BYTES * 2)))
        .route("/workspaces/{id}/run", post(workspace_run))
        .route("/workspaces/{id}/git", get(workspace_git))
        .route("/approvals", get(list_approvals))
        .route("/approvals/{id}", post(decide_approval))
        .route("/privacy", get(privacy))
        .route("/privacy/erase", post(erase))
}

/// Distinguish a field that is absent from one that is explicitly `null`.
fn nullable<'de, T: Deserialize<'de>, D: Deserializer<'de>>(d: D) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

fn ok() -> Json<Value> {
    Json(json!({"ok": true}))
}

fn sse_json<T: serde::Serialize>(value: &T) -> Event {
    Event::default().json_data(value).unwrap_or_else(|_| Event::default().data("{}"))
}

// ---- status, settings, events ----

async fn status(State(s): State<ServerState>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.status().await?))
}

async fn get_settings(State(s): State<ServerState>) -> impl IntoResponse {
    Json(s.app.settings())
}

async fn patch_settings(State(s): State<ServerState>, ApiJson(patch): ApiJson<Value>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.update_settings(&patch).await?))
}

async fn events(State(s): State<ServerState>) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let stream = futures_util::stream::unfold(s.app.subscribe(), |mut rx| async move {
        loop {
            match rx.recv().await {
                Ok(event) => return Some((Ok(sse_json(&event)), rx)),
                Err(RecvError::Lagged(_)) => continue,
                Err(RecvError::Closed) => return None,
            }
        }
    })
    // The stream never ends by itself; it must not hold the server open when told to stop.
    .take_until(s.stop.clone().cancelled_owned());
    Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(20)))
}

// ---- models ----

async fn models(State(s): State<ServerState>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.models().await?))
}

async fn install_model(State(s): State<ServerState>, Path(id): Path<String>) -> ApiResult<impl IntoResponse> {
    s.app.install(&id)?;
    Ok((StatusCode::ACCEPTED, ok()))
}

async fn cancel_install(State(s): State<ServerState>, Path(id): Path<String>) -> impl IntoResponse {
    s.app.cancel_install(&id);
    ok()
}

#[derive(Deserialize)]
struct ImportModel {
    path: String,
}

async fn import_model(State(s): State<ServerState>, ApiJson(body): ApiJson<ImportModel>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.import_model(std::path::Path::new(body.path.trim())).await?))
}

async fn remove_model(State(s): State<ServerState>, Path(id): Path<String>) -> ApiResult<impl IntoResponse> {
    s.app.remove_model(&id).await?;
    Ok(ok())
}

async fn load_model(State(s): State<ServerState>, Path(id): Path<String>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.load_model(&id).await?))
}

async fn unload_model(State(s): State<ServerState>, Path(id): Path<String>) -> impl IntoResponse {
    Json(json!({"ok": true, "unloaded": s.app.unload_model(&id).await}))
}

async fn measure_model(State(s): State<ServerState>, Path(id): Path<String>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.measure_speed(&id).await?))
}

/// Start measuring a model on the calibration tasks. Progress arrives as `calibration` events.
async fn calibrate_model(State(s): State<ServerState>, Path(id): Path<String>) -> ApiResult<impl IntoResponse> {
    let total = s.app.start_calibration(&id)?;
    Ok((StatusCode::ACCEPTED, Json(json!({ "ok": true, "total": total }))))
}

async fn stop_calibration(State(s): State<ServerState>, Path(id): Path<String>) -> ApiResult<impl IntoResponse> {
    Ok(Json(json!({ "ok": true, "stopped": s.app.stop_calibration(&id) })))
}

async fn calibration(State(s): State<ServerState>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.store.list_calibration()?))
}

// ---- projects ----

async fn list_projects(State(s): State<ServerState>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.store.list_projects()?))
}

#[derive(Deserialize)]
struct ProjectBody {
    name: Option<String>,
    instructions: Option<String>,
}

async fn create_project(State(s): State<ServerState>, ApiJson(body): ApiJson<ProjectBody>) -> ApiResult<impl IntoResponse> {
    let name = body.name.as_deref().map(str::trim).filter(|n| !n.is_empty()).ok_or_else(|| Error::Invalid("A project needs a name.".into()))?;
    Ok((StatusCode::CREATED, Json(s.app.store.create_project(name, body.instructions.as_deref().unwrap_or(""))?)))
}

async fn update_project(State(s): State<ServerState>, Path(id): Path<String>, ApiJson(body): ApiJson<ProjectBody>) -> ApiResult<impl IntoResponse> {
    if body.name.as_deref().is_some_and(|n| n.trim().is_empty()) {
        return Err(Error::Invalid("A project needs a name.".into()).into());
    }
    Ok(Json(s.app.store.update_project(&id, body.name.as_deref().map(str::trim), body.instructions.as_deref())?))
}

async fn delete_project(State(s): State<ServerState>, Path(id): Path<String>) -> ApiResult<impl IntoResponse> {
    s.app.store.delete_project(&id)?;
    Ok(ok())
}

// ---- conversations ----

#[derive(Deserialize)]
struct ConversationQuery {
    project: Option<String>,
    studio: Option<String>,
    limit: Option<usize>,
}

async fn list_conversations(State(s): State<ServerState>, Query(q): Query<ConversationQuery>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.store.list_conversations(q.project.as_deref(), q.studio.as_deref(), q.limit.unwrap_or(200).min(1000))?))
}

const STUDIOS: [&str; 4] = ["chat", "code", "research", "create"];

#[derive(Deserialize)]
struct NewConversation {
    project_id: Option<String>,
    studio: Option<String>,
    title: Option<String>,
    workspace_id: Option<String>,
}

async fn create_conversation(State(s): State<ServerState>, ApiJson(body): ApiJson<NewConversation>) -> ApiResult<impl IntoResponse> {
    let studio = body.studio.as_deref().unwrap_or("chat");
    if !STUDIOS.contains(&studio) {
        return Err(Error::Invalid("The studio must be chat, code, research or create.".into()).into());
    }
    if let Some(p) = &body.project_id {
        s.app.store.get_project(p)?;
    }
    if let Some(w) = &body.workspace_id {
        if studio != "code" {
            return Err(Error::Invalid("Only Code Studio conversations work in a folder.".into()).into());
        }
        s.app.workspace(w)?;
    }
    let mut conversation = s.app.store.create_conversation(body.project_id.as_deref(), studio, body.title.as_deref().unwrap_or(""))?;
    if body.workspace_id.is_some() {
        conversation.workspace_id = body.workspace_id;
        s.app.store.save_conversation(&conversation)?;
    }
    Ok((StatusCode::CREATED, Json(conversation)))
}

async fn get_conversation(State(s): State<ServerState>, Path(id): Path<String>) -> ApiResult<impl IntoResponse> {
    let conversation = s.app.store.get_conversation(&id)?;
    let messages = s.app.store.list_messages(&id)?;
    let attachments = s.app.store.list_attachments(&id)?;
    Ok(Json(json!({"conversation": conversation, "messages": messages, "attachments": attachments, "busy": s.app.busy().contains(&id)})))
}

#[derive(Deserialize)]
struct ConversationPatch {
    title: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    mode: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    pinned_model: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    project_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    workspace_id: Option<Option<String>>,
}

async fn update_conversation(State(s): State<ServerState>, Path(id): Path<String>, ApiJson(body): ApiJson<ConversationPatch>) -> ApiResult<impl IntoResponse> {
    let mut conversation = s.app.store.get_conversation(&id)?;
    if let Some(title) = body.title {
        let title = title.trim();
        if title.is_empty() {
            return Err(Error::Invalid("A conversation needs a title.".into()).into());
        }
        conversation.title = title.chars().take(200).collect();
    }
    if let Some(mode) = body.mode {
        if let Some(m) = &mode {
            Mode::parse(m).ok_or_else(|| Error::Invalid("The mode must be speed, balanced or max.".into()))?;
        }
        conversation.mode = mode;
    }
    if let Some(model) = body.pinned_model {
        if let Some(m) = &model {
            if s.app.store.get_model(m)?.is_none() {
                return Err(Error::NotFound(format!("The model \"{m}\" is not installed.")).into());
            }
        }
        conversation.pinned_model = model;
    }
    if let Some(project) = body.project_id {
        if let Some(p) = &project {
            s.app.store.get_project(p)?;
        }
        conversation.project_id = project;
    }
    if let Some(workspace) = body.workspace_id {
        if let Some(w) = &workspace {
            if conversation.studio != "code" {
                return Err(Error::Invalid("Only Code Studio conversations work in a folder.".into()).into());
            }
            s.app.workspace(w)?;
        }
        conversation.workspace_id = workspace;
    }
    s.app.store.save_conversation(&conversation)?;
    Ok(Json(s.app.store.get_conversation(&id)?))
}

async fn delete_conversation(State(s): State<ServerState>, Path(id): Path<String>) -> ApiResult<impl IntoResponse> {
    s.app.stop(&id);
    s.app.store.delete_conversation(&id)?;
    Ok(ok())
}

/// Answer a message. The response is a stream of server-sent events, one JSON object each,
/// ending with a `done` or `error` event. The answer is generated and stored even if the
/// client goes away; `POST …/stop` is how a turn is stopped.
async fn turn(State(s): State<ServerState>, Path(id): Path<String>, ApiJson(req): ApiJson<TurnRequest>) -> ApiResult<Sse<impl Stream<Item = Result<Event, Infallible>>>> {
    s.app.store.get_conversation(&id)?;
    let (tx, rx) = unbounded_channel::<ChatEvent>();
    let app = s.app.clone();
    tokio::spawn(async move {
        let _ = app.turn(&id, req, tx).await;
    });
    let stream = UnboundedReceiverStream::new(rx).map(|event| Ok(sse_json(&event))).take_until(s.stop.clone().cancelled_owned());
    Ok(Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(15))))
}

async fn stop(State(s): State<ServerState>, Path(id): Path<String>) -> impl IntoResponse {
    Json(json!({"ok": true, "stopped": s.app.stop(&id)}))
}

#[derive(Deserialize)]
struct ExportQuery {
    format: Option<String>,
    #[serde(default)]
    memory: bool,
}

fn attachment(name: &str, content_type: &'static str, body: String) -> Response {
    let safe: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).collect::<String>().trim_matches('-').chars().take(60).collect();
    let file = if safe.is_empty() { "conversation".to_string() } else { safe };
    let ext = if content_type.starts_with("text/markdown") { "md" } else { "waypoint.json" };
    let mut response = (StatusCode::OK, body).into_response();
    response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
    if let Ok(v) = HeaderValue::from_str(&format!("attachment; filename=\"{file}.{ext}\"")) {
        response.headers_mut().insert(header::CONTENT_DISPOSITION, v);
    }
    response
}

async fn export(State(s): State<ServerState>, Path(id): Path<String>, Query(q): Query<ExportQuery>) -> ApiResult<Response> {
    let title = s.app.store.get_conversation(&id)?.title;
    match q.format.as_deref().unwrap_or("markdown") {
        "markdown" => Ok(attachment(&title, "text/markdown; charset=utf-8", s.app.export_markdown(&id)?)),
        "capsule" => {
            let capsule = s.app.export_capsule(&id, q.memory)?;
            Ok(attachment(&title, "application/json", serde_json::to_string_pretty(&capsule).map_err(Error::from)?))
        }
        _ => Err(Error::Invalid("The format must be markdown or capsule.".into()).into()),
    }
}

#[derive(Deserialize)]
struct ImportConversation {
    capsule: Capsule,
    project_id: Option<String>,
    #[serde(default)]
    import_memory: bool,
}

async fn import_conversation(State(s): State<ServerState>, ApiJson(body): ApiJson<ImportConversation>) -> ApiResult<impl IntoResponse> {
    if let Some(p) = &body.project_id {
        s.app.store.get_project(p)?;
    }
    Ok((StatusCode::CREATED, Json(s.app.import_capsule(&body.capsule, body.project_id.as_deref(), body.import_memory)?)))
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
    limit: Option<usize>,
}

async fn search(State(s): State<ServerState>, Query(q): Query<SearchQuery>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.store.search_messages(&q.q, q.limit.unwrap_or(40).min(200))?))
}

// ---- memory ----

async fn list_memory(State(s): State<ServerState>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.store.list_memory(None)?))
}

#[derive(Deserialize)]
struct MemoryBody {
    text: Option<String>,
    project_id: Option<String>,
    enabled: Option<bool>,
}

async fn add_memory(State(s): State<ServerState>, ApiJson(body): ApiJson<MemoryBody>) -> ApiResult<impl IntoResponse> {
    if let Some(p) = &body.project_id {
        s.app.store.get_project(p)?;
    }
    let text = body.text.unwrap_or_default();
    if text.chars().count() > 2000 {
        return Err(Error::Invalid("A memory can be at most 2,000 characters.".into()).into());
    }
    Ok((StatusCode::CREATED, Json(s.app.store.add_memory(body.project_id.as_deref(), &text, "user")?)))
}

async fn update_memory(State(s): State<ServerState>, Path(id): Path<String>, ApiJson(body): ApiJson<MemoryBody>) -> ApiResult<impl IntoResponse> {
    if body.text.as_deref().is_some_and(|t| t.chars().count() > 2000) {
        return Err(Error::Invalid("A memory can be at most 2,000 characters.".into()).into());
    }
    s.app.store.update_memory(&id, body.text.as_deref(), body.enabled)?;
    Ok(ok())
}

async fn delete_memory(State(s): State<ServerState>, Path(id): Path<String>) -> ApiResult<impl IntoResponse> {
    s.app.store.delete_memory(&id)?;
    Ok(ok())
}

async fn clear_memory(State(s): State<ServerState>) -> ApiResult<impl IntoResponse> {
    let deleted = s.app.store.clear_memory()?;
    s.app.store.log_audit("memory", &format!("All {deleted} saved memories were deleted."), "user")?;
    Ok(Json(json!({"ok": true, "deleted": deleted})))
}

// ---- documents ----

#[derive(Deserialize)]
struct DocumentQuery {
    project: Option<String>,
}

async fn list_documents(State(s): State<ServerState>, Query(q): Query<DocumentQuery>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.store.list_documents(q.project.as_deref())?))
}

/// Multipart upload: a `file` part, and optionally `project_id` or `conversation_id`.
async fn upload_document(State(s): State<ServerState>, mut form: Multipart) -> ApiResult<impl IntoResponse> {
    let bad = |e: axum::extract::multipart::MultipartError| ApiError(Error::Invalid(format!("The upload could not be read: {}", e.body_text())));
    let (mut project, mut conversation, mut file): (Option<String>, Option<String>, Option<(String, Vec<u8>)>) = (None, None, None);
    while let Some(field) = form.next_field().await.map_err(bad)? {
        match field.name().unwrap_or_default() {
            "project_id" => project = Some(field.text().await.map_err(bad)?).filter(|t| !t.is_empty()),
            "conversation_id" => conversation = Some(field.text().await.map_err(bad)?).filter(|t| !t.is_empty()),
            "file" => {
                let name = field.file_name().unwrap_or("document").to_string();
                file = Some((name, field.bytes().await.map_err(bad)?.to_vec()));
            }
            _ => {}
        }
    }
    let Some((name, bytes)) = file else {
        return Err(Error::Invalid("The upload has no file.".into()).into());
    };
    let added = s.app.add_document(project.as_deref(), conversation.as_deref(), &name, bytes).await?;
    Ok((StatusCode::CREATED, Json(added)))
}

async fn get_document(State(s): State<ServerState>, Path(id): Path<String>) -> ApiResult<impl IntoResponse> {
    let document = s.app.store.get_document(&id)?;
    let chunks: Vec<Value> = s.app.store.document_chunks(&id)?.into_iter().take(400).map(|c| json!({"id": c.id, "ord": c.ord, "text": c.text})).collect();
    Ok(Json(json!({"document": document, "chunks": chunks})))
}

async fn delete_document(State(s): State<ServerState>, Path(id): Path<String>) -> ApiResult<impl IntoResponse> {
    s.app.store.delete_document(&id)?;
    Ok(ok())
}

#[derive(Deserialize)]
struct RetrieveBody {
    query: String,
    project_id: Option<String>,
    #[serde(default)]
    documents: Vec<String>,
    limit: Option<usize>,
}

async fn retrieve(State(s): State<ServerState>, ApiJson(body): ApiJson<RetrieveBody>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.search_library(&body.query, &body.documents, body.project_id.as_deref(), body.limit.unwrap_or(8)).await?))
}

// ---- workspaces and approvals ----

async fn list_workspaces(State(s): State<ServerState>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.workspaces()?))
}

#[derive(Deserialize)]
struct NewWorkspace {
    path: String,
    name: Option<String>,
}

async fn add_workspace(State(s): State<ServerState>, ApiJson(body): ApiJson<NewWorkspace>) -> ApiResult<impl IntoResponse> {
    Ok((StatusCode::CREATED, Json(s.app.add_workspace(&body.path, body.name.as_deref())?)))
}

async fn update_workspace(State(s): State<ServerState>, Path(id): Path<String>, ApiJson(body): ApiJson<WorkspacePatch>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.update_workspace(&id, body)?))
}

async fn remove_workspace(State(s): State<ServerState>, Path(id): Path<String>) -> ApiResult<impl IntoResponse> {
    s.app.remove_workspace(&id)?;
    Ok(ok())
}

#[derive(Deserialize)]
struct TreeQuery {
    #[serde(default)]
    path: String,
    depth: Option<usize>,
}

async fn workspace_tree(State(s): State<ServerState>, Path(id): Path<String>, Query(q): Query<TreeQuery>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.workspace_tree(&id, &q.path, q.depth.unwrap_or(4)).await?))
}

#[derive(Deserialize)]
struct FileQuery {
    path: String,
}

async fn workspace_file(State(s): State<ServerState>, Path(id): Path<String>, Query(q): Query<FileQuery>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.workspace_file(&id, &q.path).await?))
}

#[derive(Deserialize)]
struct SaveFile {
    path: String,
    text: String,
}

async fn workspace_save(State(s): State<ServerState>, Path(id): Path<String>, ApiJson(body): ApiJson<SaveFile>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.workspace_save(&id, &body.path, body.text).await?))
}

#[derive(Deserialize)]
struct RunCommand {
    command: String,
    timeout_seconds: Option<u64>,
}

async fn workspace_run(State(s): State<ServerState>, Path(id): Path<String>, ApiJson(body): ApiJson<RunCommand>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.workspace_run(&id, &body.command, body.timeout_seconds).await?))
}

async fn workspace_git(State(s): State<ServerState>, Path(id): Path<String>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.workspace_git(&id).await?))
}

async fn list_approvals(State(s): State<ServerState>) -> impl IntoResponse {
    Json(s.app.pending_approvals())
}

#[derive(Deserialize)]
struct DecisionBody {
    decision: Decision,
}

async fn decide_approval(State(s): State<ServerState>, Path(id): Path<String>, ApiJson(body): ApiJson<DecisionBody>) -> ApiResult<impl IntoResponse> {
    // What was applied: "allow always" on something that cannot be remembered comes back as "allow".
    Ok(Json(json!({"ok": true, "decision": s.app.decide(&id, body.decision)?})))
}

// ---- privacy ----

#[derive(Deserialize)]
struct PlanBody {
    text: String,
    mode: Option<Mode>,
    model: Option<String>,
    #[serde(default)]
    has_tools: bool,
}

/// What Wayfinder would do with a request, without running a model.
async fn plan_preview(State(s): State<ServerState>, ApiJson(body): ApiJson<PlanBody>) -> ApiResult<impl IntoResponse> {
    if body.text.trim().is_empty() {
        return Err(Error::Invalid("Send the request text as \"text\".".into()).into());
    }
    Ok(Json(s.app.preview(&body.text, body.mode, body.model.as_deref(), body.has_tools).await?))
}

async fn privacy(State(s): State<ServerState>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.app.privacy()?))
}

#[derive(Deserialize)]
struct EraseBody {
    confirm: String,
}

async fn erase(State(s): State<ServerState>, ApiJson(body): ApiJson<EraseBody>) -> ApiResult<impl IntoResponse> {
    if body.confirm != "erase" {
        return Err(Error::Invalid("To delete everything, send {\"confirm\": \"erase\"}.".into()).into());
    }
    s.app.erase_user_data().await?;
    Ok(ok())
}
