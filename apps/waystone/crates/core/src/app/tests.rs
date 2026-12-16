//! Tests of the application layer against scripted engines: no model files, no network.

use super::chat::{ChatEvent, Frame, TurnRequest};
use super::complete::CompletionRequest;
use super::*;
use crate::catalog::Catalog;
use crate::engine::pool::LoadSpec;
use crate::engine::scripted::{Scripted, ScriptedEngine};
use crate::engine::{ChatMessage, ChatRequest, Engine, Finish, ToolCall, ToolSpec};
use crate::store::{InstalledModel, Message};
use crate::turn::TurnEvent;
use async_trait::async_trait;
use std::sync::atomic::AtomicU64;
use tokio::sync::mpsc::unbounded_channel;

mod agent;

const LITE: &str = "qwen3.5-0.8b-q4km";
const PEBBLE: &str = "qwen3.5-2b-q4km";
const COBBLE: &str = "qwen3.5-4b-q4km";

type Script = Arc<dyn Fn(&ChatRequest) -> Scripted + Send + Sync>;

struct TestLauncher {
    scripts: HashMap<String, Script>,
    engines: Mutex<HashMap<String, Arc<ScriptedEngine>>>,
    launched: Mutex<Vec<(String, u32)>>,
    delay: Duration,
}

#[async_trait]
impl Launcher for TestLauncher {
    async fn launch(&self, spec: &LoadSpec) -> Result<Arc<dyn Engine>> {
        self.launched.lock().unwrap().push((spec.model_id.clone(), spec.ctx));
        let script = self.scripts.get(&spec.model_id).cloned().unwrap_or_else(|| Arc::new(|_| Scripted::text("ok")));
        let mut engine = ScriptedEngine::new(&spec.model_id, move |r| script(r)).with_ctx(spec.ctx);
        engine.delay_per_chunk = self.delay;
        let engine = Arc::new(engine);
        self.engines.lock().unwrap().insert(spec.model_id.clone(), engine.clone());
        Ok(engine)
    }
}

struct FixedMemory(AtomicU64);

impl MemoryProbe for FixedMemory {
    fn available_mb(&self) -> u64 {
        self.0.load(Ordering::SeqCst)
    }
    fn total_mb(&self) -> u64 {
        8192
    }
}

struct Rig {
    app: Arc<App>,
    launcher: Arc<TestLauncher>,
    _dir: tempfile::TempDir,
}

impl Rig {
    /// The last request a model received.
    fn last_request(&self, model: &str) -> ChatRequest {
        self.launcher.engines.lock().unwrap().get(model).expect("model was never loaded").requests.lock().unwrap().last().cloned().expect("model was never asked")
    }

    fn system_prompt(&self, model: &str) -> String {
        self.last_request(model).messages.first().map(|m| m.content.clone()).unwrap_or_default()
    }

    async fn ask(&self, conversation: &str, req: TurnRequest) -> (Result<Option<Message>>, Vec<ChatEvent>) {
        let (tx, mut rx) = unbounded_channel();
        let result = self.app.turn(conversation, req, tx).await;
        let mut events = Vec::new();
        while let Ok(e) = rx.try_recv() {
            events.push(e);
        }
        (result, events)
    }

    async fn say(&self, conversation: &str, text: &str) -> Message {
        let (result, _) = self.ask(conversation, TurnRequest { text: text.into(), ..Default::default() }).await;
        result.expect("turn failed").expect("no answer was stored")
    }
}

async fn rig(models: &[(&str, Script)], available_mb: u64) -> Rig {
    rig_with(models, available_mb, Duration::ZERO).await
}

async fn rig_with(models: &[(&str, Script)], available_mb: u64, delay: Duration) -> Rig {
    let dir = tempfile::tempdir().unwrap();
    let mut config = AppConfig::new(dir.path().join("data"));
    config.measure_hardware = false;
    let launcher = Arc::new(TestLauncher { scripts: models.iter().map(|(id, s)| (id.to_string(), s.clone())).collect(), engines: Mutex::new(HashMap::new()), launched: Mutex::new(Vec::new()), delay });
    let app = App::open_with(config, launcher.clone(), Arc::new(FixedMemory(AtomicU64::new(available_mb)))).await.unwrap();
    for (id, _) in models {
        let facts = Catalog::builtin().get(id).unwrap();
        let path = dir.path().join(format!("{id}.gguf"));
        std::fs::write(&path, b"not a real model").unwrap();
        app.store.upsert_model(&InstalledModel { id: id.to_string(), path: path.to_string_lossy().into_owned(), bytes: facts.file.bytes as i64, sha256: facts.file.sha256.clone(), source: "catalog".into(), verified: true, meta: serde_json::json!({}), installed_at: 0 }).unwrap();
    }
    Rig { app, launcher, _dir: dir }
}

fn says(text: &'static str) -> Script {
    Arc::new(move |_| Scripted::text(text))
}

fn frames(events: &[ChatEvent]) -> Vec<&'static str> {
    events
        .iter()
        .map(|e| match e {
            ChatEvent::Frame(Frame::User { .. }) => "user",
            ChatEvent::Frame(Frame::Retrieved { .. }) => "retrieved",
            ChatEvent::Frame(Frame::Done { .. }) => "done",
            ChatEvent::Frame(Frame::Error { .. }) => "error",
            ChatEvent::Turn(TurnEvent::Plan { .. }) => "plan",
            ChatEvent::Turn(TurnEvent::Text { .. }) => "text",
            ChatEvent::Turn(_) => "turn",
        })
        .collect()
}

#[tokio::test]
async fn a_turn_is_planned_answered_and_stored_with_its_route() {
    let r = rig(&[(PEBBLE, says("Tides are caused mostly by the Moon's gravity."))], 6000).await;
    let conv = r.app.store.create_conversation(None, "chat", "").unwrap();
    let (result, events) = r.ask(&conv.id, TurnRequest { text: "Why are there tides?".into(), ..Default::default() }).await;
    let answer = result.unwrap().unwrap();

    let order = frames(&events);
    assert_eq!(order.first(), Some(&"user"));
    assert_eq!(order.last(), Some(&"done"));
    assert!(order.contains(&"plan") && order.contains(&"text"), "{order:?}");
    // Events serialise with a flat `type` tag, whichever layer they come from.
    let json: Vec<serde_json::Value> = events.iter().map(|e| serde_json::to_value(e).unwrap()).collect();
    assert!(json.iter().all(|e| e.get("type").is_some_and(|t| t.is_string())), "{json:?}");

    assert!(answer.content.contains("Moon"));
    let route = answer.route.as_ref().expect("the answer carries its route card");
    assert_eq!(route["answered_by"]["name"], "Pebble");
    assert_eq!(route["answered_by"]["base_model"], "Qwen3.5-2B");
    assert_eq!(route["local"], true);

    let stored = r.app.store.list_messages(&conv.id).unwrap();
    assert_eq!(stored.iter().map(|m| m.role.as_str()).collect::<Vec<_>>(), ["user", "assistant"]);
    assert_eq!(r.app.store.get_conversation(&conv.id).unwrap().title, "Why are there tides?");
    assert!(r.app.busy().is_empty());

    // The model is told truthfully what it is, and that it cannot browse.
    let system = r.system_prompt(PEBBLE);
    assert!(system.contains("Qwen3.5-2B") && system.contains("Alibaba"), "{system}");
    assert!(system.contains("cannot browse"));
}

#[tokio::test]
async fn context_carries_over_and_memory_is_used_only_when_enabled() {
    let r = rig(&[(PEBBLE, says("Noted."))], 6000).await;
    let project = r.app.store.create_project("Garden", "Answer in British English.").unwrap();
    let conv = r.app.store.create_conversation(Some(&project.id), "chat", "").unwrap();
    r.app.store.add_memory(None, "My name is Asha.", "user").unwrap();
    r.app.store.add_memory(Some(&project.id), "The plot faces north.", "user").unwrap();
    let other = r.app.store.create_project("Other", "").unwrap();
    r.app.store.add_memory(Some(&other.id), "Secret of another project.", "user").unwrap();

    r.say(&conv.id, "I planted three apple trees.").await;
    r.say(&conv.id, "How many did I plant?").await;
    let req = r.last_request(PEBBLE);
    let roles: Vec<&str> = req.messages.iter().map(|m| m.role.as_str()).collect();
    assert_eq!(roles, ["system", "user", "assistant", "user"]);
    assert!(req.messages[1].content.contains("three apple trees"));
    let system = &req.messages[0].content;
    assert!(system.contains("British English") && system.contains("Asha") && system.contains("faces north"), "{system}");
    assert!(!system.contains("another project"));

    r.app.update_settings(&serde_json::json!({"memory_enabled": false})).await.unwrap();
    r.say(&conv.id, "And now?").await;
    let system = r.system_prompt(PEBBLE);
    assert!(!system.contains("Asha") && system.contains("British English"));
}

#[tokio::test]
async fn documents_are_used_for_questions_about_them_and_not_otherwise() {
    let r = rig(&[(PEBBLE, Arc::new(|req: &ChatRequest| if req.messages.last().is_some_and(|m| m.content.contains("Sources:")) { Scripted::text("The budget is 4,200 euros [1].").confident(-0.05) } else { Scripted::text("A heron stood still by the weir.") }))], 6000).await;
    let conv = r.app.store.create_conversation(None, "chat", "").unwrap();
    let report = "Minutes of the allotment committee.\n\nThe budget for the new shed was set at 4,200 euros and approved unanimously.\n\nThe next meeting is on the first Tuesday of March.";
    let added = r.app.add_document(None, Some(&conv.id), "/home/asha/private/minutes.txt", report.as_bytes().to_vec()).await.unwrap();
    assert_eq!(added.document.name, "minutes.txt", "only the file name is kept");

    let (result, events) = r.ask(&conv.id, TurnRequest { text: "What budget was set for the shed?".into(), attachments: vec![added.document.id.clone()], ..Default::default() }).await;
    let answer = result.unwrap().unwrap();
    assert!(frames(&events).contains(&"retrieved"));
    let route = answer.route.unwrap();
    assert_eq!(route["retrieval"], "whole_document");
    assert_eq!(route["sources"][0]["document"], "minutes.txt");
    assert_eq!(route["sources"][0]["cited"], true);
    assert!(r.last_request(PEBBLE).messages.last().unwrap().content.contains("4,200 euros"));

    // A follow-up about the document still sees it; an unrelated request does not.
    r.say(&conv.id, "When is the next meeting according to the minutes?").await;
    assert!(r.last_request(PEBBLE).messages.last().unwrap().content.contains("Sources:"));
    let (result, events) = r.ask(&conv.id, TurnRequest { text: "Write a limerick about a heron.".into(), ..Default::default() }).await;
    result.unwrap();
    assert!(!frames(&events).contains(&"retrieved"));
    assert!(!r.last_request(PEBBLE).messages.last().unwrap().content.contains("Sources:"));

    // An attachment cannot be used from another conversation.
    let elsewhere = r.app.store.create_conversation(None, "chat", "").unwrap();
    let (result, _) = r.ask(&elsewhere.id, TurnRequest { text: "Summarise it.".into(), attachments: vec![added.document.id], ..Default::default() }).await;
    assert!(matches!(result, Err(Error::Invalid(_))));
}

#[tokio::test]
async fn answering_again_and_editing_replace_what_came_after() {
    let n = Arc::new(std::sync::atomic::AtomicU32::new(0));
    let counter = n.clone();
    let r = rig(&[(PEBBLE, Arc::new(move |_: &ChatRequest| Scripted::text(format!("answer {}", counter.fetch_add(1, Ordering::SeqCst) + 1))))], 6000).await;
    let conv = r.app.store.create_conversation(None, "chat", "").unwrap();
    r.say(&conv.id, "first question").await;
    r.say(&conv.id, "second question").await;

    let (result, _) = r.ask(&conv.id, TurnRequest { regenerate: true, ..Default::default() }).await;
    assert_eq!(result.unwrap().unwrap().content, "answer 3");
    let contents = |r: &Rig| r.app.store.list_messages(&conv.id).unwrap().into_iter().map(|m| m.content).collect::<Vec<_>>();
    assert_eq!(contents(&r), ["first question", "answer 1", "second question", "answer 3"]);

    let first_seq = r.app.store.list_messages(&conv.id).unwrap()[0].seq;
    let (result, _) = r.ask(&conv.id, TurnRequest { text: "first question, reworded".into(), edit_seq: Some(first_seq), ..Default::default() }).await;
    result.unwrap();
    assert_eq!(contents(&r), ["first question, reworded", "answer 4"]);

    // Only the user's own messages can be edited, and an empty message is refused.
    let answer_seq = r.app.store.list_messages(&conv.id).unwrap()[1].seq;
    let (result, _) = r.ask(&conv.id, TurnRequest { text: "x".into(), edit_seq: Some(answer_seq), ..Default::default() }).await;
    assert!(matches!(result, Err(Error::Invalid(_))));
    let (result, events) = r.ask(&conv.id, TurnRequest { text: "   ".into(), ..Default::default() }).await;
    assert!(matches!(result, Err(Error::Invalid(_))));
    assert_eq!(frames(&events), ["error"]);
}

#[tokio::test]
async fn memory_pressure_shrinks_the_context_window_before_giving_up() {
    // Cobble needs about 3.1 GB at 8,192 tokens of context and 2.9 GB at 2,048, plus the
    // 1 GB kept free for the system: with 3,980 MB available only the smallest window fits.
    let r = rig(&[(COBBLE, says("ok"))], 3980).await;
    let conv = r.app.store.create_conversation(None, "chat", "").unwrap();
    let answer = r.say(&conv.id, "hello").await;
    assert_eq!(r.launcher.launched.lock().unwrap().as_slice(), [(COBBLE.to_string(), 2048)]);
    let route = answer.route.unwrap();
    assert!(route["considered"][0]["note"].as_str().unwrap().contains("shorter context"), "{route}");
    // The loaded model is reused as it is: no reload on the next turn.
    r.say(&conv.id, "hello again").await;
    assert_eq!(r.launcher.launched.lock().unwrap().len(), 1);

    // With less memory still, the turn fails with a message that says what to do.
    let r = rig(&[(COBBLE, says("ok"))], 3000).await;
    let conv = r.app.store.create_conversation(None, "chat", "").unwrap();
    let (result, events) = r.ask(&conv.id, TurnRequest { text: "hello".into(), ..Default::default() }).await;
    let err = result.unwrap_err();
    assert!(matches!(err, Error::Memory(_)), "{err:?}");
    assert!(err.to_string().contains("Close other apps"), "{err}");
    assert_eq!(frames(&events), ["user", "error"]);
    assert!(r.launcher.launched.lock().unwrap().is_empty());
    // The question is kept, so it can be answered again once memory is free.
    assert_eq!(r.app.store.list_messages(&conv.id).unwrap().len(), 1);
}

#[tokio::test]
async fn a_user_memory_limit_keeps_large_models_out() {
    let r = rig(&[(PEBBLE, says("small")), (COBBLE, says("large"))], 12000).await;
    r.app.update_settings(&serde_json::json!({"model_memory_mb": 2048, "mode": "max"})).await.unwrap();
    let conv = r.app.store.create_conversation(None, "chat", "").unwrap();
    let answer = r.say(&conv.id, "Prove that the square root of 2 is irrational, step by step.").await;
    assert_eq!(answer.content, "small");
    let models = r.app.models().await.unwrap();
    let cobble = models.iter().find(|m| m.model.id == COBBLE).unwrap();
    assert!(cobble.installed && cobble.loaded.is_none());
    assert!(models.iter().find(|m| m.model.id == PEBBLE).unwrap().loaded.is_some());
}

#[tokio::test]
async fn settings_are_checked_persisted_and_applied() {
    let dir = tempfile::tempdir().unwrap();
    let open = || async {
        let mut config = AppConfig::new(dir.path());
        config.measure_hardware = false;
        let launcher = Arc::new(TestLauncher { scripts: HashMap::new(), engines: Mutex::new(HashMap::new()), launched: Mutex::new(Vec::new()), delay: Duration::ZERO });
        App::open_with(config, launcher, Arc::new(FixedMemory(AtomicU64::new(8000)))).await.unwrap()
    };
    let app = open().await;
    assert_eq!(app.settings(), Settings::default());
    assert!(matches!(app.update_settings(&serde_json::json!({"modee": "max"})).await, Err(Error::Invalid(m)) if m.contains("modee")));
    assert!(matches!(app.update_settings(&serde_json::json!({"mode": "ludicrous"})).await, Err(Error::Invalid(_))));
    assert!(matches!(app.update_settings(&serde_json::json!({"ctx_tokens": 12})).await, Err(Error::Invalid(_))));
    assert_eq!(app.settings(), Settings::default(), "a rejected update changes nothing");

    let mut events = app.subscribe();
    let next = app.update_settings(&serde_json::json!({"mode": "max", "offline": true, "ctx_tokens": 4096})).await.unwrap();
    assert_eq!((next.mode, next.offline, next.ctx_tokens), (Mode::Max, true, Some(4096)));
    assert!(matches!(events.try_recv(), Ok(AppEvent::SettingsChanged)));
    assert!(app.is_offline());
    // Offline mode blocks downloads before any request is made, and the change is on record.
    assert!(matches!(app.install(PEBBLE), Err(Error::Offline(_))));
    let privacy = app.privacy().unwrap();
    assert!(privacy.egress.is_empty());
    assert!(privacy.audit.iter().any(|a| a.kind == "offline"));
    drop(app);

    let app = open().await;
    assert_eq!(app.settings().mode, Mode::Max);
    assert!(app.is_offline());
    let status = app.status().await.unwrap();
    assert!(status.offline && status.installed == 0 && !status.embeddings);
}

#[tokio::test]
async fn a_conversation_moves_between_devices_as_a_capsule() {
    let r = rig(&[(PEBBLE, says("Use a cold frame."))], 6000).await;
    let conv = r.app.store.create_conversation(None, "create", "").unwrap();
    r.app.store.add_memory(None, "I garden in zone 7.", "user").unwrap();
    r.say(&conv.id, "How do I start seedlings early?").await;
    let capsule = r.app.export_capsule(&conv.id, true).unwrap();
    assert_eq!(capsule.turns.len(), 2);
    assert_eq!(capsule.turns[1].answered_by.as_deref(), Some("Qwen3.5-2B"));
    assert_eq!(capsule.memory, ["I garden in zone 7."]);
    let markdown = r.app.export_markdown(&conv.id).unwrap();
    assert!(markdown.contains("## You") && markdown.contains("## Waystone (Pebble · Qwen3.5-2B)") && markdown.contains("cold frame"), "{markdown}");

    // Another device, with a different model installed, opens the file and carries on.
    let text = serde_json::to_string(&capsule).unwrap();
    let other = rig(&[(LITE, says("Harden them off first."))], 6000).await;
    let opened = other.app.import_capsule(&serde_json::from_str(&text).unwrap(), None, false).unwrap();
    assert_eq!((opened.title.as_str(), opened.studio.as_str()), ("How do I start seedlings early?", "create"));
    assert!(other.app.store.list_memory(None).unwrap().is_empty(), "memories travel only when asked");
    other.say(&opened.id, "And when can they go outside?").await;
    let req = other.last_request(LITE);
    assert!(req.messages.iter().any(|m| m.role == "assistant" && m.content.contains("cold frame")));
    assert!(req.messages[0].content.contains("Qwen3.5-0.8B"), "the new device's model describes itself");

    let mut wrong = capsule.clone();
    wrong.format = "something.else".into();
    assert!(matches!(other.app.import_capsule(&wrong, None, false), Err(Error::Invalid(_))));
}

#[tokio::test]
async fn stopping_keeps_the_partial_answer() {
    let r = rig_with(&[(PEBBLE, says("one two three four five six seven eight nine ten eleven twelve"))], 6000, Duration::from_millis(25)).await;
    let conv = r.app.store.create_conversation(None, "chat", "").unwrap();
    let app = r.app.clone();
    let id = conv.id.clone();
    let stopper = tokio::spawn(async move {
        for _ in 0..200 {
            tokio::time::sleep(Duration::from_millis(10)).await;
            if app.stop(&id) {
                // Let a few words through first.
                return true;
            }
        }
        false
    });
    tokio::time::sleep(Duration::from_millis(60)).await;
    let (result, events) = r.ask(&conv.id, TurnRequest { text: "Count to twelve in words.".into(), ..Default::default() }).await;
    assert!(stopper.await.unwrap(), "a turn in progress can be stopped");
    assert_eq!(frames(&events).last(), Some(&"done"));
    if let Some(answer) = result.unwrap() {
        assert!(!answer.content.contains("twelve"), "{}", answer.content);
        assert_eq!(answer.route.unwrap()["stopped"], true);
    }
    assert!(!r.app.stop(&conv.id), "nothing left to stop");
}

#[tokio::test]
async fn completion_returns_tool_calls_and_takes_results_back() {
    let r = rig(
        &[(PEBBLE, Arc::new(|req: &ChatRequest| if req.messages.last().is_some_and(|m| m.role == "tool") { Scripted::text("It is 18 degrees in Oslo.") } else { Scripted::call("get_weather", r#"{"city":"Oslo"}"#) }))],
        6000,
    )
    .await;
    let tools = vec![ToolSpec { name: "get_weather".into(), description: "Current weather for a city".into(), parameters: serde_json::json!({"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]}) }];
    let first = r.app.complete(CompletionRequest { messages: vec![ChatMessage::system("Be brief."), ChatMessage::user("What is the weather in Oslo?")], tools: tools.clone(), ..Default::default() }, None, CancellationToken::new()).await.unwrap();
    assert_eq!(first.finish, Finish::ToolCalls);
    assert_eq!(first.tool_calls[0].name, "get_weather");
    assert!(r.system_prompt(PEBBLE).contains("Be brief."));

    // The caller ran the tool and hands the result back: the model continues from it, and no
    // empty user message is invented.
    let call = ToolCall { id: "call_get_weather".into(), name: "get_weather".into(), arguments: r#"{"city":"Oslo"}"#.into() };
    let messages = vec![ChatMessage::user("What is the weather in Oslo?"), ChatMessage::assistant_calls("", vec![call]), ChatMessage::tool("call_get_weather", "18 C, clear")];
    let second = r.app.complete(CompletionRequest { messages, tools, ..Default::default() }, None, CancellationToken::new()).await.unwrap();
    assert_eq!(second.content, "It is 18 degrees in Oslo.");
    let roles: Vec<String> = r.last_request(PEBBLE).messages.iter().map(|m| m.role.clone()).collect();
    assert_eq!(roles, ["system", "user", "assistant", "tool"]);

    let err = r.app.complete(CompletionRequest { messages: vec![ChatMessage::assistant("hello")], ..Default::default() }, None, CancellationToken::new()).await.unwrap_err();
    assert!(matches!(err, Error::Invalid(_)));
    let err = r.app.complete(CompletionRequest { messages: vec![ChatMessage::user("hi")], model: Some("not-installed".into()), ..Default::default() }, None, CancellationToken::new()).await.unwrap_err();
    assert!(matches!(err, Error::NotFound(_)));
}

#[tokio::test]
async fn without_a_model_the_app_says_what_to_do() {
    let r = rig(&[], 6000).await;
    let conv = r.app.store.create_conversation(None, "chat", "").unwrap();
    let (result, _) = r.ask(&conv.id, TurnRequest { text: "hello".into(), ..Default::default() }).await;
    let err = result.unwrap_err();
    assert!(err.to_string().contains("Open Models"), "{err}");
    // The catalog is still browsable, with a suggestion for this device.
    let models = r.app.models().await.unwrap();
    assert!(models.iter().any(|m| m.recommended));
    assert!(models.iter().all(|m| !m.installed));
    assert!(models.iter().all(|m| !m.in_catalog || m.source_url.starts_with("https://huggingface.co/")));
}
