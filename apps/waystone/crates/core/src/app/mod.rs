//! The application service. Everything an interface can ask for goes through [`App`]: models,
//! conversations, the library, memory, settings and the privacy ledger.
//!
//! `App` owns the parts built elsewhere in this crate and wires them together. It has no
//! network listener of its own; `waystone` (the server crate) and the desktop shell call it.

pub mod agent;
pub mod calibrate;
pub mod chat;
pub mod code;
pub mod complete;
pub mod library;
pub mod models;
#[cfg(test)]
mod tests;

use crate::assay::code::CodeRunner;
use crate::catalog::{self, Tier};
use crate::download::{DownloadProgress, DownloadState, Downloader};
use crate::engine::pool::{EnginePool, Launcher, LoadedInfo, MemoryProbe, PoolEvent, SystemMemory};
use crate::error::{Error, Result};
use crate::hardware::{self, Hardware};
use crate::net::{Egress, HostPolicy};
use crate::route::Mode;
use crate::sandbox::{Isolation, Sandbox};
use crate::store::{AuditEntry, EgressEntry, Store};
use crate::turn::TurnRunner;
use models::{AppLauncher, ModelHub};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;
use tokio::sync::broadcast;
use tokio_util::sync::CancellationToken;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone)]
pub struct AppConfig {
    /// Where conversations, settings and models are kept.
    pub data_dir: PathBuf,
    /// Path to the inference engine binary; searched for when `None`.
    pub engine_bin: Option<PathBuf>,
    /// Measure memory bandwidth at start-up (about 120 ms) to estimate model speeds.
    pub measure_hardware: bool,
    /// Hosts model downloads may contact.
    pub host_policy: HostPolicy,
    /// Extra flags passed to the engine (advanced use and tests).
    pub engine_args: Vec<String>,
}

impl AppConfig {
    pub fn new(data_dir: impl Into<PathBuf>) -> AppConfig {
        AppConfig { data_dir: data_dir.into(), engine_bin: None, measure_hardware: true, host_policy: HostPolicy::production(), engine_args: Vec::new() }
    }

    /// `WAYSTONE_DATA` when set, otherwise the platform's per-user data folder.
    pub fn default_data_dir() -> PathBuf {
        match std::env::var_os("WAYSTONE_DATA") {
            Some(d) if !d.is_empty() => PathBuf::from(d),
            _ => dirs::data_dir().unwrap_or_else(|| PathBuf::from(".")).join("Waystone"),
        }
    }
}

/// Find the inference engine: an explicit path, `WAYSTONE_LLAMA_SERVER`, next to this
/// program, in the data folder, or on `PATH`, in that order.
pub fn find_engine(explicit: Option<&Path>, data_dir: &Path) -> Option<PathBuf> {
    let exe = if cfg!(windows) { "llama-server.exe" } else { "llama-server" };
    let mut tries: Vec<PathBuf> = Vec::new();
    if let Some(p) = explicit {
        tries.push(p.to_path_buf());
    }
    if let Some(p) = std::env::var_os("WAYSTONE_LLAMA_SERVER") {
        tries.push(PathBuf::from(p));
    }
    if let Ok(me) = std::env::current_exe() {
        if let Some(dir) = me.parent() {
            tries.push(dir.join(exe));
            tries.push(dir.join("engine").join(exe));
            tries.push(dir.join("../Resources/engine").join(exe)); // macOS app bundle
            tries.push(dir.join("../lib/waystone/engine").join(exe)); // Linux package
        }
    }
    tries.push(data_dir.join("engine").join(exe));
    if let Some(found) = tries.into_iter().find(|p| p.is_file()) {
        return Some(found);
    }
    let paths = std::env::var_os("PATH")?;
    std::env::split_paths(&paths).map(|d| d.join(exe)).find(|p| p.is_file())
}

/// User settings. Unknown keys are rejected on update so that typos do not silently do nothing.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Settings {
    /// How Wayfinder trades waiting against answer quality.
    pub mode: Mode,
    /// Block every network request, including model downloads.
    pub offline: bool,
    /// Use saved memories in conversations.
    pub memory_enabled: bool,
    /// Context window in tokens; each model's own default applies when unset.
    pub ctx_tokens: Option<u32>,
    /// Cap on the memory loaded models may use, in MiB. Unset: whatever the device can spare.
    pub model_memory_mb: Option<u64>,
    /// Engine threads; the number of performance cores when unset.
    pub threads: Option<usize>,
    pub use_gpu: bool,
    /// Unload a model after this many idle minutes (0 keeps models loaded).
    pub idle_unload_minutes: u32,
    /// Prefer smaller models when the device runs on battery.
    pub battery_aware: bool,
    /// Let Assay run code written by a model in the sandbox to check it before showing it.
    pub run_checks: bool,
    /// Show the model's reasoning when it thinks before answering.
    pub show_reasoning: bool,
    /// "system", "light" or "dark".
    pub theme: String,
    /// The first-run guide has been completed.
    pub onboarded: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            mode: Mode::Balanced,
            offline: false,
            memory_enabled: true,
            ctx_tokens: None,
            model_memory_mb: None,
            threads: None,
            use_gpu: true,
            idle_unload_minutes: 10,
            battery_aware: true,
            run_checks: true,
            show_reasoning: false,
            theme: "system".into(),
            onboarded: false,
        }
    }
}

impl Settings {
    fn validate(&self) -> Result<()> {
        if let Some(c) = self.ctx_tokens {
            if !(1024..=262_144).contains(&c) {
                return Err(Error::Invalid("The context window must be between 1,024 and 262,144 tokens.".into()));
            }
        }
        if let Some(b) = self.model_memory_mb {
            if b < 512 {
                return Err(Error::Invalid("The model memory limit must be at least 512 MB.".into()));
            }
        }
        if let Some(t) = self.threads {
            if !(1..=128).contains(&t) {
                return Err(Error::Invalid("Threads must be between 1 and 128.".into()));
            }
        }
        if self.idle_unload_minutes > 24 * 60 {
            return Err(Error::Invalid("Idle unloading can be at most 24 hours.".into()));
        }
        if !["system", "light", "dark"].contains(&self.theme.as_str()) {
            return Err(Error::Invalid("The theme must be system, light or dark.".into()));
        }
        Ok(())
    }
}

/// Things the interface is told about as they happen.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AppEvent {
    Download {
        progress: DownloadProgress,
    },
    /// A model started loading, finished, failed or was unloaded.
    Model {
        #[serde(flatten)]
        event: PoolEvent,
    },
    /// The set of installed models changed.
    ModelsChanged,
    SettingsChanged,
    /// Documents finished indexing for semantic search.
    Indexed {
        embedded: usize,
    },
    /// A conversation was renamed or summarised in the background.
    ConversationChanged {
        id: String,
    },
    /// The coding assistant is waiting for the user to allow or refuse an action.
    Approval {
        request: crate::workspace::Approval,
    },
    /// A pending request was answered (allow, deny, allow_always) or withdrawn.
    ApprovalResolved {
        id: String,
        decision: String,
    },
    /// Progress of a calibration run: state is running, done, stopped or failed.
    Calibration {
        model_id: String,
        done: u32,
        total: u32,
        state: String,
        message: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize)]
pub struct EngineInfo {
    pub found: bool,
    pub path: Option<String>,
    pub runtime: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct SandboxInfo {
    pub isolation: Isolation,
    pub description: &'static str,
    /// Model-written code can be run for checking (needs a sandbox that confines files).
    pub runs_code: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Status {
    pub version: &'static str,
    pub hardware: Hardware,
    pub engine: EngineInfo,
    pub sandbox: SandboxInfo,
    pub offline: bool,
    pub loaded: Vec<LoadedInfo>,
    /// Chat models installed.
    pub installed: usize,
    /// The embedding model for semantic search is installed.
    pub embeddings: bool,
    pub recommended_tier: Tier,
    pub data_dir: String,
    pub models_dir: String,
    /// Conversations with an answer in progress.
    pub busy: Vec<String>,
    pub settings: Settings,
}

/// What has left the device and what was asked of the user, for the privacy page.
#[derive(Debug, Clone, Serialize)]
pub struct PrivacyReport {
    pub offline: bool,
    /// Every network request Waystone made, newest first. Only model downloads exist.
    pub egress: Vec<EgressEntry>,
    /// Permission decisions and other security-relevant actions, newest first.
    pub audit: Vec<AuditEntry>,
    pub statement: Vec<&'static str>,
}

pub struct App {
    pub store: Arc<Store>,
    data_dir: PathBuf,
    engine_bin: Option<PathBuf>,
    hardware: Arc<RwLock<Hardware>>,
    settings: Arc<RwLock<Settings>>,
    offline: Arc<AtomicBool>,
    pub(crate) pool: Arc<EnginePool>,
    pub(crate) hub: Arc<ModelHub>,
    pub(crate) downloader: Arc<Downloader>,
    sandbox: Sandbox,
    pub(crate) runner: TurnRunner,
    events: broadcast::Sender<AppEvent>,
    /// Answers in progress, by conversation.
    turns: Mutex<HashMap<String, CancellationToken>>,
    /// One turn (or background summary) at a time per conversation.
    locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// Embedding work is done by one task at a time.
    pub(crate) indexing: tokio::sync::Mutex<()>,
    /// Requests from the coding assistant that are waiting for the user's decision.
    pub(crate) approvals: Mutex<HashMap<String, code::Pending>>,
    /// The model being calibrated, with the handle that stops it.
    pub(crate) calibrating: Mutex<Option<(String, CancellationToken)>>,
}

fn make_private(dir: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
    }
    #[cfg(not(unix))]
    let _ = dir;
}

impl App {
    /// Open the application: storage, hardware probe, engine discovery and the model pool.
    /// Must be called inside a Tokio runtime.
    pub async fn open(config: AppConfig) -> Result<Arc<App>> {
        Self::build(config, None).await
    }

    /// Open with a replacement engine launcher and memory probe (tests only).
    #[cfg(any(test, feature = "test-util"))]
    pub async fn open_with(config: AppConfig, launcher: Arc<dyn Launcher>, memory: Arc<dyn MemoryProbe>) -> Result<Arc<App>> {
        Self::build(config, Some((launcher, memory))).await
    }

    async fn build(config: AppConfig, injected: Option<(Arc<dyn Launcher>, Arc<dyn MemoryProbe>)>) -> Result<Arc<App>> {
        crate::util::init_tls();
        let data_dir = config.data_dir.clone();
        std::fs::create_dir_all(&data_dir)?;
        make_private(&data_dir);
        let models_dir = data_dir.join("models");
        std::fs::create_dir_all(&models_dir)?;
        let store = Arc::new(Store::open(&data_dir.join("waystone.db"))?);
        let settings: Settings = store.get_setting("settings")?.unwrap_or_default();
        let engine_bin = find_engine(config.engine_bin.as_deref(), &data_dir);

        let (bin, dir, measure) = (engine_bin.clone(), data_dir.clone(), config.measure_hardware);
        let hw = tokio::task::spawn_blocking(move || hardware::probe(&dir, bin.as_deref(), measure)).await.map_err(Error::other)?;
        let hidden = data_dir.clone();
        let sandbox = tokio::task::spawn_blocking(move || Sandbox::detect(&[hidden])).await.map_err(Error::other)?;

        let hardware = Arc::new(RwLock::new(hw));
        let offline = Arc::new(AtomicBool::new(settings.offline));
        let budget = settings.model_memory_mb;
        let settings = Arc::new(RwLock::new(settings));
        let (launcher, memory): (Arc<dyn Launcher>, Arc<dyn MemoryProbe>) = match injected {
            Some(pair) => pair,
            None => (Arc::new(AppLauncher { binary: engine_bin.clone(), settings: settings.clone(), hardware: hardware.clone(), extra_args: config.engine_args.clone() }), Arc::new(SystemMemory)),
        };
        let pool = Arc::new(EnginePool::new(launcher, memory));
        pool.set_budget_mb(budget);
        let egress = Arc::new(Egress::new(store.clone(), offline.clone(), config.host_policy.clone())?);
        let downloader = Downloader::new(egress, store.clone(), models_dir);
        let hub = Arc::new(ModelHub::new(store.clone(), pool.clone(), settings.clone(), hardware.clone()));
        let runner = TurnRunner::new(hub.clone(), CodeRunner::new(sandbox.clone()));
        let (events, _) = broadcast::channel(512);
        let app = Arc::new(App {
            store,
            data_dir,
            engine_bin,
            hardware,
            settings,
            offline,
            pool,
            hub,
            downloader,
            sandbox,
            runner,
            events,
            turns: Mutex::new(HashMap::new()),
            locks: Mutex::new(HashMap::new()),
            indexing: tokio::sync::Mutex::new(()),
            approvals: Mutex::new(HashMap::new()),
            calibrating: Mutex::new(None),
        });
        app.spawn_background();
        Ok(app)
    }

    fn spawn_background(self: &Arc<Self>) {
        // Forward model and download events to the interface.
        let weak = Arc::downgrade(self);
        let mut pool_rx = self.pool.subscribe();
        let mut download_rx = self.downloader.subscribe();
        tokio::spawn(async move {
            use broadcast::error::RecvError;
            loop {
                tokio::select! {
                    e = pool_rx.recv() => match e {
                        Ok(event) => {
                            let Some(app) = weak.upgrade() else { break };
                            app.emit(AppEvent::Model { event });
                        }
                        Err(RecvError::Lagged(_)) => continue,
                        Err(RecvError::Closed) => break,
                    },
                    e = download_rx.recv() => match e {
                        Ok(progress) => {
                            let Some(app) = weak.upgrade() else { break };
                            let done = progress.state == DownloadState::Done;
                            app.emit(AppEvent::Download { progress });
                            if done {
                                app.emit(AppEvent::ModelsChanged);
                            }
                        }
                        Err(RecvError::Lagged(_)) => continue,
                        Err(RecvError::Closed) => break,
                    },
                }
            }
        });
        // Give memory back: unload models nobody has used for a while.
        let weak = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(30));
            loop {
                tick.tick().await;
                let Some(app) = weak.upgrade() else { break };
                let minutes = app.settings().idle_unload_minutes;
                if minutes > 0 {
                    app.pool.reap_idle(Duration::from_secs(minutes as u64 * 60)).await;
                }
            }
        });
    }

    pub(crate) fn emit(&self, event: AppEvent) {
        let _ = self.events.send(event);
    }

    pub fn subscribe(&self) -> broadcast::Receiver<AppEvent> {
        self.events.subscribe()
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn sandbox(&self) -> &Sandbox {
        &self.sandbox
    }

    pub fn code_runner(&self) -> &CodeRunner {
        self.runner.code_runner()
    }

    pub fn hardware(&self) -> Hardware {
        self.hardware.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn settings(&self) -> Settings {
        self.settings.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn is_offline(&self) -> bool {
        self.offline.load(Ordering::SeqCst)
    }

    /// Apply a partial update, e.g. `{"mode": "max"}`.
    pub async fn update_settings(&self, patch: &serde_json::Value) -> Result<Settings> {
        let before = self.settings();
        let mut current = serde_json::to_value(&before)?;
        let (Some(fields), Some(patch)) = (current.as_object_mut(), patch.as_object()) else {
            return Err(Error::Invalid("Settings must be sent as an object.".into()));
        };
        for (key, value) in patch {
            if !fields.contains_key(key) {
                return Err(Error::Invalid(format!("There is no setting called \"{key}\".")));
            }
            fields.insert(key.clone(), value.clone());
        }
        let next: Settings = serde_json::from_value(current).map_err(|e| Error::Invalid(format!("That value is not valid for the setting: {e}")))?;
        next.validate()?;
        if next == before {
            return Ok(next);
        }
        self.store.set_setting("settings", &next)?;
        *self.settings.write().unwrap_or_else(|e| e.into_inner()) = next.clone();
        self.offline.store(next.offline, Ordering::SeqCst);
        self.pool.set_budget_mb(next.model_memory_mb);
        if before.offline != next.offline {
            self.store.log_audit("offline", if next.offline { "Offline mode turned on: no network requests are made." } else { "Offline mode turned off: model downloads are possible again." }, "user")?;
        }
        // Engine options are fixed when a model is loaded; idle models are reloaded with the
        // new ones on their next use.
        if before.threads != next.threads || before.use_gpu != next.use_gpu || before.ctx_tokens != next.ctx_tokens || next.model_memory_mb.is_some_and(|b| before.model_memory_mb.is_none_or(|a| b < a)) {
            self.pool.reap_idle(Duration::ZERO).await;
        }
        self.emit(AppEvent::SettingsChanged);
        Ok(next)
    }

    pub async fn status(&self) -> Result<Status> {
        {
            let mut hw = self.hardware.write().unwrap_or_else(|e| e.into_inner());
            hardware::refresh(&mut hw, &self.data_dir);
        }
        let hw = self.hardware();
        let installed = self.store.list_models()?;
        let chat_models = installed.iter().filter(|m| !self.hub.is_embedding(&m.id)).count();
        let isolation = self.sandbox.isolation();
        Ok(Status {
            version: VERSION,
            recommended_tier: catalog::recommended_tier(&hw),
            hardware: hw,
            engine: EngineInfo { found: self.engine_bin.is_some(), path: self.engine_bin.as_ref().map(|p| p.to_string_lossy().into_owned()), runtime: "llama.cpp (llama-server)" },
            sandbox: SandboxInfo { isolation, description: isolation.describe(), runs_code: isolation.confines_files() && self.code_runner().python_unavailable().is_none() },
            offline: self.is_offline(),
            loaded: self.pool.loaded().await,
            installed: chat_models,
            embeddings: installed.iter().any(|m| self.hub.is_embedding(&m.id)),
            data_dir: self.data_dir.to_string_lossy().into_owned(),
            models_dir: self.downloader.models_dir().to_string_lossy().into_owned(),
            busy: self.busy(),
            settings: self.settings(),
        })
    }

    // ---- turns in progress ----

    pub(crate) fn conversation_lock(&self, id: &str) -> Arc<tokio::sync::Mutex<()>> {
        self.locks.lock().unwrap_or_else(|e| e.into_inner()).entry(id.to_string()).or_default().clone()
    }

    pub(crate) fn begin_turn(&self, id: &str) -> CancellationToken {
        let token = CancellationToken::new();
        self.turns.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string(), token.clone());
        token
    }

    pub(crate) fn end_turn(&self, id: &str) {
        self.turns.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
    }

    /// Stop the answer in progress for a conversation. What was written so far is kept.
    pub fn stop(&self, conversation_id: &str) -> bool {
        match self.turns.lock().unwrap_or_else(|e| e.into_inner()).get(conversation_id) {
            Some(token) => {
                token.cancel();
                true
            }
            None => false,
        }
    }

    pub fn busy(&self) -> Vec<String> {
        self.turns.lock().unwrap_or_else(|e| e.into_inner()).keys().cloned().collect()
    }

    // ---- privacy ----

    pub fn privacy(&self) -> Result<PrivacyReport> {
        Ok(PrivacyReport {
            offline: self.is_offline(),
            egress: self.store.list_egress(500)?,
            audit: self.store.list_audit(500)?,
            statement: vec![
                "Every answer is generated on this device. Waystone has no remote inference path.",
                "The only network requests Waystone makes are model downloads that you start, from huggingface.co. Each one is listed here.",
                "There is no account, no telemetry and no crash reporting.",
                "Conversations, documents and memories are stored in one local database that only your user account can read.",
            ],
        })
    }

    /// Delete conversations, projects, documents, memories and both ledgers. Installed models
    /// and settings are kept.
    pub async fn erase_user_data(&self) -> Result<()> {
        for token in self.turns.lock().unwrap_or_else(|e| e.into_inner()).values() {
            token.cancel();
        }
        self.store.erase_user_data()?;
        self.store.log_audit("erase", "All conversations, documents, memories and logs were deleted.", "user")?;
        Ok(())
    }

    /// Stop every model process. Called when the application exits.
    pub async fn shutdown(&self) {
        for token in self.turns.lock().unwrap_or_else(|e| e.into_inner()).values() {
            token.cancel();
        }
        self.pool.unload_all().await;
    }
}
