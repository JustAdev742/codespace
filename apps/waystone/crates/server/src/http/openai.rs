//! An OpenAI-compatible chat endpoint on the loopback server.
//!
//! Local tools that speak the Chat Completions protocol (editors, scripts, the evaluation
//! suite) can use Waystone as their model. Requests run the whole Wayfinder pipeline —
//! classification, planning, checks, repair and escalation — and the route card comes back
//! in a `waystone` extension field.
//!
//! Streaming is honest but not incremental: a draft may be withdrawn and corrected before
//! the final answer is chosen, and this protocol has no way to retract text, so the answer is
//! sent once it is final.

use super::{ApiJson, ApiResult, ServerState};
use axum::extract::State;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::StreamExt;
use serde::Deserialize;
use serde_json::{Value, json};
use std::convert::Infallible;
use std::time::Duration;
use tokio::sync::mpsc::unbounded_channel;
use tokio_stream::wrappers::UnboundedReceiverStream;
use tokio_util::sync::CancellationToken;
use waystone_core::Error;
use waystone_core::app::complete::{Completion, CompletionRequest};
use waystone_core::engine::{ChatMessage, Finish, ToolCall, ToolSpec};
use waystone_core::route::Mode;
use waystone_core::util::{new_id, now_ms};

pub fn routes() -> Router<ServerState> {
    Router::new().route("/chat/completions", post(chat_completions)).route("/models", get(list_models))
}

#[derive(Deserialize)]
struct WireFunction {
    name: String,
    #[serde(default)]
    arguments: Value,
}

#[derive(Deserialize)]
struct WireCall {
    id: Option<String>,
    function: WireFunction,
}

#[derive(Deserialize)]
struct WireMessage {
    role: String,
    #[serde(default)]
    content: Value,
    #[serde(default)]
    tool_calls: Vec<WireCall>,
    tool_call_id: Option<String>,
}

#[derive(Deserialize)]
struct WireToolFunction {
    name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    parameters: Value,
}

#[derive(Deserialize)]
struct WireTool {
    function: WireToolFunction,
}

#[derive(Deserialize, Default)]
struct Extension {
    mode: Option<String>,
}

#[derive(Deserialize)]
struct ChatBody {
    model: Option<String>,
    messages: Vec<WireMessage>,
    #[serde(default)]
    tools: Vec<WireTool>,
    response_format: Option<Value>,
    max_tokens: Option<u32>,
    max_completion_tokens: Option<u32>,
    seed: Option<u64>,
    #[serde(default)]
    stream: bool,
    #[serde(default)]
    waystone: Extension,
}

/// Message content is a string, or a list of typed parts of which only text is supported.
fn text_of(content: &Value) -> Result<String, Error> {
    match content {
        Value::Null => Ok(String::new()),
        Value::String(s) => Ok(s.clone()),
        Value::Array(parts) => {
            let mut out = String::new();
            for part in parts {
                match part.get("type").and_then(Value::as_str) {
                    Some("text") => out.push_str(part.get("text").and_then(Value::as_str).unwrap_or_default()),
                    Some(other) => return Err(Error::Invalid(format!("Message parts of type \"{other}\" are not supported: Waystone reads text only for now."))),
                    None => return Err(Error::Invalid("A message part has no type.".into())),
                }
            }
            Ok(out)
        }
        _ => Err(Error::Invalid("Message content must be text.".into())),
    }
}

fn to_request(body: ChatBody) -> Result<CompletionRequest, Error> {
    let mut messages = Vec::with_capacity(body.messages.len());
    for m in &body.messages {
        let content = text_of(&m.content)?;
        let message = match m.role.as_str() {
            "system" | "developer" => ChatMessage::system(content),
            "user" => ChatMessage::user(content),
            "assistant" => {
                let calls = m
                    .tool_calls
                    .iter()
                    .enumerate()
                    .map(|(i, c)| ToolCall {
                        id: c.id.clone().unwrap_or_else(|| format!("call_{i}")),
                        name: c.function.name.clone(),
                        arguments: match &c.function.arguments {
                            Value::String(s) => s.clone(),
                            Value::Null => "{}".to_string(),
                            other => other.to_string(),
                        },
                    })
                    .collect();
                ChatMessage::assistant_calls(content, calls)
            }
            "tool" => ChatMessage::tool(m.tool_call_id.clone().unwrap_or_default(), content),
            other => return Err(Error::Invalid(format!("Unknown message role \"{other}\"."))),
        };
        messages.push(message);
    }
    let tools = body
        .tools
        .into_iter()
        .map(|t| ToolSpec { name: t.function.name, description: t.function.description, parameters: if t.function.parameters.is_null() { json!({"type": "object", "properties": {}}) } else { t.function.parameters } })
        .collect();
    let json_schema = match &body.response_format {
        None => None,
        Some(format) => match format.get("type").and_then(Value::as_str) {
            Some("json_schema") => Some(format.pointer("/json_schema/schema").cloned().ok_or_else(|| Error::Invalid("response_format.json_schema.schema is missing.".into()))?),
            Some("json_object") => Some(json!({"type": "object"})),
            Some("text") | None => None,
            Some(other) => return Err(Error::Invalid(format!("Unknown response_format type \"{other}\"."))),
        },
    };
    // `waystone` routes; a `waystone-<mode>` name fixes the mode; anything else is a model id.
    let (mut mode, model) = match body.model.as_deref().unwrap_or("waystone") {
        "" | "waystone" | "auto" => (None, None),
        "waystone-speed" => (Some(Mode::Speed), None),
        "waystone-balanced" => (Some(Mode::Balanced), None),
        "waystone-max" => (Some(Mode::Max), None),
        id => (None, Some(id.to_string())),
    };
    if let Some(m) = &body.waystone.mode {
        mode = Some(Mode::parse(m).ok_or_else(|| Error::Invalid("waystone.mode must be speed, balanced or max.".into()))?);
    }
    Ok(CompletionRequest { messages, tools, json_schema, max_tokens: body.max_completion_tokens.or(body.max_tokens), seed: body.seed, mode, model })
}

fn finish_reason(finish: Finish) -> &'static str {
    match finish {
        Finish::Stop | Finish::Cancelled => "stop",
        Finish::Length => "length",
        Finish::ToolCalls => "tool_calls",
    }
}

fn wire_calls(calls: &[ToolCall]) -> Vec<Value> {
    calls.iter().enumerate().map(|(i, c)| json!({"index": i, "id": c.id, "type": "function", "function": {"name": c.name, "arguments": c.arguments}})).collect()
}

fn usage(c: &Completion) -> Value {
    json!({"prompt_tokens": c.card.prompt_tokens, "completion_tokens": c.card.completion_tokens, "total_tokens": c.card.prompt_tokens + c.card.completion_tokens})
}

fn answering_model(c: &Completion) -> String {
    c.card.answered_by.as_ref().map(|a| a.model_id.clone()).unwrap_or_else(|| "waystone".to_string())
}

fn completion_json(id: &str, c: &Completion) -> Value {
    let mut message = json!({"role": "assistant", "content": c.content});
    if !c.reasoning.is_empty() {
        message["reasoning_content"] = json!(c.reasoning);
    }
    if !c.tool_calls.is_empty() {
        message["tool_calls"] = json!(wire_calls(&c.tool_calls));
    }
    json!({
        "id": id,
        "object": "chat.completion",
        "created": now_ms() / 1000,
        "model": answering_model(c),
        "choices": [{"index": 0, "message": message, "finish_reason": finish_reason(c.finish)}],
        "usage": usage(c),
        "waystone": {"route": c.card},
    })
}

fn chunk(id: &str, model: &str, delta: Value, finish: Option<&str>) -> Value {
    json!({"id": id, "object": "chat.completion.chunk", "created": now_ms() / 1000, "model": model, "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]})
}

async fn chat_completions(State(s): State<ServerState>, ApiJson(body): ApiJson<ChatBody>) -> ApiResult<Response> {
    let stream = body.stream;
    let request = to_request(body)?;
    let id = new_id("chatcmpl");
    if !stream {
        // If the caller disconnects, this future is dropped and generation stops with it.
        let completion = s.app.complete(request, None, CancellationToken::new()).await?;
        return Ok(Json(completion_json(&id, &completion)).into_response());
    }

    let (tx, rx) = unbounded_channel::<Event>();
    let cancel = CancellationToken::new();
    let stop_when_dropped = cancel.clone().drop_guard();
    let app = s.app.clone();
    tokio::spawn(async move {
        let send = |v: Value| tx.send(Event::default().data(v.to_string())).is_ok();
        match app.complete(request, None, cancel).await {
            Ok(c) => {
                let model = answering_model(&c);
                let mut delta = json!({"role": "assistant", "content": c.content});
                if !c.tool_calls.is_empty() {
                    delta["tool_calls"] = json!(wire_calls(&c.tool_calls));
                }
                let mut last = chunk(&id, &model, json!({}), Some(finish_reason(c.finish)));
                last["usage"] = usage(&c);
                last["waystone"] = json!({"route": c.card});
                let _ = send(chunk(&id, &model, delta, None)) && send(last);
            }
            Err(e) => {
                let _ = send(json!({"error": {"code": e.code(), "message": e.to_string()}}));
            }
        }
        let _ = tx.send(Event::default().data("[DONE]"));
    });
    let events = UnboundedReceiverStream::new(rx).map(move |event| {
        let _keep = &stop_when_dropped;
        Ok::<_, Infallible>(event)
    });
    Ok(Sse::new(events).keep_alive(KeepAlive::new().interval(Duration::from_secs(10))).into_response())
}

async fn list_models(State(s): State<ServerState>) -> ApiResult<impl IntoResponse> {
    let mut data: Vec<Value> = ["waystone", "waystone-speed", "waystone-balanced", "waystone-max"].iter().map(|id| json!({"id": id, "object": "model", "owned_by": "waystone", "description": "Routed by Wayfinder across the models installed on this device."})).collect();
    for m in s.app.models().await?.into_iter().filter(|m| m.installed && m.model.can("tools") || m.installed && m.model.can("json")) {
        data.push(json!({"id": m.model.id, "object": "model", "owned_by": m.model.publisher, "description": format!("{} ({})", m.model.name, m.model.base)}));
    }
    Ok(Json(json!({"object": "list", "data": data})))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(v: Value) -> ChatBody {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn requests_are_translated() {
        let req = to_request(body(json!({
            "model": "waystone-max",
            "messages": [
                {"role": "system", "content": "Be brief."},
                {"role": "user", "content": [{"type": "text", "text": "What is "}, {"type": "text", "text": "2+2?"}]},
                {"role": "assistant", "content": null, "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "calc", "arguments": {"e": "2+2"}}}]},
                {"role": "tool", "tool_call_id": "c1", "content": "4"}
            ],
            "tools": [{"type": "function", "function": {"name": "calc", "description": "Evaluate", "parameters": {"type": "object"}}}],
            "response_format": {"type": "json_schema", "json_schema": {"name": "a", "schema": {"type": "object", "required": ["x"]}}},
            "max_completion_tokens": 77,
            "seed": 5
        })))
        .unwrap();
        assert_eq!(req.mode, Some(Mode::Max));
        assert_eq!(req.model, None);
        assert_eq!(req.messages[1].content, "What is 2+2?");
        assert_eq!(req.messages[2].tool_calls[0].arguments, r#"{"e":"2+2"}"#);
        assert_eq!(req.messages[3].tool_call_id.as_deref(), Some("c1"));
        assert_eq!(req.tools[0].name, "calc");
        assert_eq!(req.json_schema.unwrap()["required"][0], "x");
        assert_eq!((req.max_tokens, req.seed), (Some(77), Some(5)));

        let pinned = to_request(body(json!({"model": "qwen3.5-2b-q4km", "messages": [{"role": "user", "content": "hi"}], "waystone": {"mode": "speed"}}))).unwrap();
        assert_eq!((pinned.model.as_deref(), pinned.mode), (Some("qwen3.5-2b-q4km"), Some(Mode::Speed)));
    }

    #[test]
    fn unsupported_input_is_refused_plainly() {
        let image = to_request(body(json!({"messages": [{"role": "user", "content": [{"type": "image_url", "image_url": {"url": "data:"}}]}]}))).unwrap_err();
        assert!(image.to_string().contains("text only"), "{image}");
        assert!(to_request(body(json!({"messages": [{"role": "narrator", "content": "x"}]}))).is_err());
        assert!(to_request(body(json!({"messages": [{"role": "user", "content": "x"}], "response_format": {"type": "json_schema"}}))).is_err());
        assert!(to_request(body(json!({"messages": [{"role": "user", "content": "x"}], "waystone": {"mode": "warp"}}))).is_err());
    }
}
