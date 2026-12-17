//! Models as the application sees them: what the catalog offers, what is installed, what fits
//! this device, what is loaded and how fast each one has turned out to be here.

use super::{App, AppEvent, Settings};
use crate::catalog::{self, Assessment, Catalog, CatalogFile, CatalogModel, Fit, Role, SpeedRef, Tier};
use crate::context::Identity;
use crate::download::DownloadProgress;
use crate::engine::pool::{EnginePool, Launcher, LlamaLauncher, LoadSpec, LoadedInfo, kv_bytes_per_token};
use crate::engine::{ChatMessage, ChatRequest, Engine, Sampling, Thinking};
use crate::error::{Error, Result};
use crate::gguf::GgufInfo;
use crate::hardware::Hardware;
use crate::route::card::{RouteCard, StageOutcome};
use crate::route::{Candidate, Competence, TaskKind};
use crate::store::{InstalledModel, ModelSpeed, Store};
use crate::turn::Models;
use crate::util::now_ms;
use async_trait::async_trait;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use tokio_util::sync::CancellationToken;

/// Starts engine processes with the user's current engine settings.
pub struct AppLauncher {
    pub binary: Option<PathBuf>,
    pub settings: Arc<RwLock<Settings>>,
    pub hardware: Arc<RwLock<Hardware>>,
    pub extra_args: Vec<String>,
}

impl AppLauncher {
    /// Host memory for an engine's prompt cache (lets a conversation resume without re-reading
    /// its history): a sixteenth of RAM, from 64 MiB to 1 GiB.
    fn cache_ram_mb(&self) -> u32 {
        let ram_total_mb = self.hardware.read().unwrap_or_else(|e| e.into_inner()).ram_total_mb;
        (ram_total_mb / 16).clamp(64, 1024) as u32
    }
}

#[async_trait]
impl Launcher for AppLauncher {
    fn cache_mb(&self, spec: &LoadSpec) -> u64 {
        if spec.embedding { 0 } else { self.cache_ram_mb() as u64 }
    }

    async fn launch(&self, spec: &LoadSpec) -> Result<Arc<dyn Engine>> {
        let Some(binary) = &self.binary else {
            return Err(Error::Engine("the inference engine (llama-server) was not found. Reinstall Waystone, or set WAYSTONE_LLAMA_SERVER to the engine's path.".into()));
        };
        let threads = {
            let hw = self.hardware.read().unwrap_or_else(|e| e.into_inner());
            let settings = self.settings.read().unwrap_or_else(|e| e.into_inner());
            settings.threads.unwrap_or_else(|| hw.engine_threads())
        };
        let inner = LlamaLauncher { binary: binary.clone(), threads, cache_ram_mb: self.cache_ram_mb(), memory_limit_mb: None, extra_args: self.extra_args.clone(), repack: false };
        inner.launch(spec).await
    }
}

fn file_type_name(file_type: Option<u32>) -> String {
    // llama.cpp `llama_ftype` values for the common quantisations.
    match file_type {
        Some(0) => "F32",
        Some(1) => "F16",
        Some(2) => "Q4_0",
        Some(3) => "Q4_1",
        Some(7) => "Q8_0",
        Some(8) => "Q5_0",
        Some(9) => "Q5_1",
        Some(10) => "Q2_K",
        Some(11) => "Q3_K_S",
        Some(12) => "Q3_K_M",
        Some(13) => "Q3_K_L",
        Some(14) => "Q4_K_S",
        Some(15) => "Q4_K_M",
        Some(16) => "Q5_K_S",
        Some(17) => "Q5_K_M",
        Some(18) => "Q6_K",
        _ => "unknown quantisation",
    }
    .to_string()
}

/// Parse a GGUF size label such as "4B", "0.8B" or "350M" into billions of parameters.
fn size_label_billions(label: &str) -> Option<f64> {
    let label = label.trim();
    let (number, per_billion) = match label.chars().last()? {
        'B' | 'b' => (&label[..label.len() - 1], 1.0),
        'M' | 'm' => (&label[..label.len() - 1], 1000.0),
        _ => return None,
    };
    number.parse::<f64>().ok().map(|n| n / per_billion).filter(|n| *n > 0.0)
}

fn tier_for(params_b: f64) -> Tier {
    if params_b < 3.0 {
        Tier::Pebble
    } else if params_b < 6.0 {
        Tier::Cobble
    } else if params_b < 20.0 {
        Tier::Boulder
    } else {
        Tier::Summit
    }
}

/// Describe a model file the user added, from the metadata stored inside the file. Nothing
/// here is checked by Waystone, and the interface says so.
pub fn imported_facts(m: &InstalledModel) -> CatalogModel {
    let info: GgufInfo = serde_json::from_value(m.meta.clone()).unwrap_or_default();
    let file_name = Path::new(&m.path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let name = info.name.clone().or_else(|| info.basename.clone()).filter(|n| !n.trim().is_empty()).unwrap_or_else(|| file_name.trim_end_matches(".gguf").to_string());
    let bytes = m.bytes.max(0) as u64;
    // The parameter count is not stored in the file: use its size label, else assume about
    // five bits per weight.
    let params_b = info.size_label.as_deref().and_then(size_label_billions).unwrap_or_else(|| ((bytes as f64 * 8.0 / 4.9) / 1e9 * 10.0).round() / 10.0);
    let context_max = info.context_length.unwrap_or(4096).clamp(1024, 1 << 20) as u32;
    CatalogModel {
        id: m.id.clone(),
        tier: tier_for(params_b),
        role: Role::Chat,
        name: name.clone(),
        base: name,
        publisher: "not stated (file added by you)".into(),
        packager: info.quantized_by.clone().unwrap_or_else(|| "not stated".into()),
        license: info.license.clone().unwrap_or_else(|| "not stated in the file".into()),
        params_b,
        active_params_b: None,
        quant: file_type_name(info.file_type),
        architecture: info.architecture.clone().unwrap_or_default(),
        context_max,
        default_ctx: context_max.min(8192),
        kv_bytes_per_token: kv_bytes_per_token(&info),
        // Tool calls and JSON go through the engine's generic handling; whether this model
        // has a thinking mode is unknown, so it is not used.
        capabilities: vec!["tools".into(), "json".into()],
        file: CatalogFile { repo: String::new(), revision: String::new(), name: file_name, bytes, sha256: m.sha256.clone() },
        speed_factor: 1.0,
        measured_here: false,
        summary: "A model file you added. Waystone has not tested it; its description comes from the file itself.".into(),
        // gpt-oss files always reason and take an effort level; every other file is treated as
        // having no reasoning switch at all (thinking is not listed in its capabilities).
        reasoning: if info.architecture.as_deref() == Some("gpt-oss") { crate::engine::ReasoningControl::Effort } else { Default::default() },
        sampling: None,
    }
}

/// The model registry the rest of the application talks to: catalog facts, installed files
/// and the pool of loaded engines.
pub struct ModelHub {
    store: Arc<Store>,
    pool: Arc<EnginePool>,
    settings: Arc<RwLock<Settings>>,
    hardware: Arc<RwLock<Hardware>>,
}

impl ModelHub {
    pub fn new(store: Arc<Store>, pool: Arc<EnginePool>, settings: Arc<RwLock<Settings>>, hardware: Arc<RwLock<Hardware>>) -> ModelHub {
        ModelHub { store, pool, settings, hardware }
    }

    fn settings(&self) -> Settings {
        self.settings.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Facts about a model (from the catalog, or read from an imported file) and its
    /// installation record, when it is installed.
    pub fn facts(&self, id: &str) -> Result<(CatalogModel, Option<InstalledModel>)> {
        let installed = self.store.get_model(id)?;
        if let Ok(m) = Catalog::builtin().get(id) {
            return Ok((m.clone(), installed));
        }
        match installed {
            Some(i) => Ok((imported_facts(&i), Some(i))),
            None => Err(Error::NotFound(format!("There is no model called \"{id}\"."))),
        }
    }

    pub fn is_embedding(&self, id: &str) -> bool {
        Catalog::builtin().get(id).map(|m| m.role == Role::Embed).unwrap_or(false)
    }

    /// The context window to load a model with: the user's setting, else the model's default.
    pub fn wanted_ctx(&self, m: &CatalogModel) -> u32 {
        if m.role == Role::Embed {
            return m.default_ctx;
        }
        self.settings().ctx_tokens.unwrap_or(m.default_ctx).min(m.context_max).max(1024)
    }

    pub fn spec(&self, m: &CatalogModel, installed: &InstalledModel, ctx: u32) -> LoadSpec {
        LoadSpec {
            model_id: m.id.clone(),
            path: PathBuf::from(&installed.path),
            bytes: installed.bytes.max(0) as u64,
            ctx,
            embedding: m.role == Role::Embed,
            kv_bytes_per_token: m.kv_bytes_per_token,
            use_gpu: if self.settings().use_gpu { None } else { Some(false) },
            reasoning: m.reasoning,
            sampling: m.sampling,
        }
    }

    /// Context sizes to try, largest first. When memory is short a model is still useful with
    /// a smaller window: older turns are summarised sooner and fewer passages are retrieved.
    fn ctx_ladder(wanted: u32) -> Vec<u32> {
        let mut ladder = vec![wanted];
        for smaller in [4096, 2048] {
            if smaller < wanted {
                ladder.push(smaller);
            }
        }
        ladder
    }

    /// Whether a model could be loaded now, and with which context window.
    pub async fn fit(&self, m: &CatalogModel, installed: &InstalledModel) -> Option<u32> {
        if let Some(l) = self.pool.loaded().await.iter().find(|l| l.model_id == m.id) {
            return Some(l.ctx);
        }
        for ctx in Self::ctx_ladder(self.wanted_ctx(m)) {
            if self.pool.could_fit(&self.spec(m, installed, ctx)).await {
                return Some(ctx);
            }
        }
        None
    }

    /// Load a model, or reuse it if it is loaded. Shrinks the context window when memory is
    /// short, and says plainly when even the smallest window does not fit.
    pub async fn acquire(&self, id: &str) -> Result<Arc<dyn Engine>> {
        let (facts, installed) = self.facts(id)?;
        let Some(installed) = installed else {
            return Err(Error::NotFound(format!("{} is not installed.", facts.name)));
        };
        if !Path::new(&installed.path).is_file() {
            return Err(Error::NotFound(format!("The file for {} is missing ({}). Remove the model and install it again.", facts.name, installed.path)));
        }
        // A model that is already loaded is used as it is: asking for a larger window than it
        // was given would reload it on every turn when memory is tight.
        let loaded_ctx = self.pool.loaded().await.iter().find(|l| l.model_id == id).map(|l| l.ctx);
        let ladder = match loaded_ctx {
            Some(ctx) => vec![ctx],
            None => Self::ctx_ladder(self.wanted_ctx(&facts)),
        };
        let mut shortage = None;
        for ctx in ladder {
            match self.pool.acquire(&self.spec(&facts, &installed, ctx)).await {
                Ok(engine) => return Ok(engine),
                Err(Error::Memory(m)) => shortage = Some(m),
                Err(e) => return Err(e),
            }
        }
        Err(Error::Memory(format!(
            "{} cannot be loaded right now ({}). Close other apps, pick a smaller model, or raise the model memory limit in Settings.",
            facts.name,
            shortage.unwrap_or_else(|| "not enough free memory".into())
        )))
    }

    /// Installed chat models, with their catalog facts.
    pub fn installed_chat(&self) -> Result<Vec<(CatalogModel, InstalledModel)>> {
        let mut out = Vec::new();
        for i in self.store.list_models()? {
            let facts = match Catalog::builtin().get(&i.id) {
                Ok(m) => m.clone(),
                Err(_) => imported_facts(&i),
            };
            if facts.role == Role::Chat {
                out.push((facts, i));
            }
        }
        out.sort_by(|a, b| a.0.params_b.total_cmp(&b.0.params_b).then(a.0.id.cmp(&b.0.id)));
        Ok(out)
    }

    fn facts_of(&self, id: &str, installed: &[InstalledModel]) -> Option<CatalogModel> {
        Catalog::builtin().get(id).ok().cloned().or_else(|| installed.iter().find(|i| i.id == id).map(imported_facts))
    }

    /// The measured speed closest in model size to `bytes`, as a reference for estimating.
    fn speed_reference(&self, speeds: &[ModelSpeed], installed: &[InstalledModel], bytes: u64) -> Option<SpeedRef> {
        speeds
            .iter()
            .filter(|s| s.gen_tps > 0.0)
            .filter_map(|s| self.facts_of(&s.model_id, installed).map(|m| (m, s)))
            .filter(|(m, _)| m.role == Role::Chat)
            .min_by_key(|(m, _)| m.bytes_per_token().abs_diff(bytes))
            .map(|(m, s)| SpeedRef { bytes_per_token: m.bytes_per_token(), speed_factor: m.speed_factor, gen_tps: s.gen_tps })
    }

    /// Installed chat models as planning candidates: do they fit, are they loaded, how fast.
    pub async fn candidates(&self) -> Result<Vec<Candidate>> {
        let hw = self.hardware.read().unwrap_or_else(|e| e.into_inner()).clone();
        let speeds = self.store.list_speed()?;
        let all_installed = self.store.list_models()?;
        let loaded = self.pool.loaded().await;
        let mut out = Vec::new();
        for (m, installed) in self.installed_chat()? {
            let is_loaded = loaded.iter().any(|l| l.model_id == m.id);
            let wanted = self.wanted_ctx(&m);
            let fit = self.fit(&m, &installed).await;
            let measured = speeds.iter().find(|s| s.model_id == m.id);
            let reference = self.speed_reference(&speeds, &all_installed, m.bytes_per_token());
            let gen_tps = measured
                .map(|s| s.gen_tps)
                .filter(|t| *t > 0.0)
                .or_else(|| catalog::estimate_tps(m.bytes_per_token(), m.speed_factor, &hw, reference))
                // Nothing measured and no bandwidth probe: a cautious guess from size alone.
                .unwrap_or(24.0 / m.params_b.max(0.5));
            // Reading the prompt is several times faster than writing; six is typical of the
            // CPUs measured for docs/MEASUREMENTS.md and is replaced by the real figure after use.
            let prompt_tps = measured.map(|s| s.prompt_tps).filter(|t| *t > 0.0).unwrap_or(gen_tps * 6.0);
            let load_s = measured.map(|s| s.load_ms as f64 / 1000.0).filter(|t| *t > 0.0).unwrap_or(1.0 + (installed.bytes as f64 / (1u64 << 30) as f64) * 1.5);
            let fit_note = match fit {
                Some(ctx) if ctx < wanted && !is_loaded => Some(format!("fits with a shorter context window ({ctx} tokens)")),
                Some(_) => None,
                None => Some(format!("needs about {:.1} GB of free memory", catalog::need_mb(installed.bytes as u64, 2048.min(wanted), m.kv_bytes_per_token) as f64 / 1024.0)),
            };
            out.push(Candidate {
                model_id: m.id.clone(),
                name: m.name.clone(),
                rank: m.effective_params_b(),
                fits: fit.is_some(),
                fit_note,
                loaded: is_loaded,
                gen_tps,
                prompt_tps,
                load_s,
                tools: m.can("tools"),
                thinking: m.can("thinking"),
                ctx: fit.unwrap_or(wanted),
                reasoning_floor: if m.reasoning == crate::engine::ReasoningControl::Effort { crate::engine::EFFORT_TYPICAL_TOKENS } else { 0 },
            });
        }
        Ok(out)
    }

    pub fn competence(&self) -> Result<Competence> {
        Ok(Competence::from_rows(&self.store.list_calibration()?))
    }
}

#[async_trait]
impl Models for ModelHub {
    async fn engine(&self, model_id: &str) -> Result<Arc<dyn Engine>> {
        self.acquire(model_id).await
    }

    async fn is_loaded(&self, model_id: &str) -> bool {
        self.pool.is_loaded(model_id).await
    }

    fn identity(&self, model_id: &str) -> Identity {
        match self.facts(model_id) {
            Ok((m, _)) => Identity { name: m.name, base_model: m.base.rsplit('/').next().unwrap_or(&m.base).to_string(), publisher: m.publisher },
            Err(_) => Identity { name: model_id.to_string(), base_model: model_id.to_string(), publisher: "unknown".into() },
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct KindScore {
    pub kind: String,
    pub label: String,
    /// How the answers were produced: direct, calc, code_check and so on.
    pub strategy: String,
    pub n: i64,
    pub passed: i64,
    pub mean_ms: f64,
}

/// One model as shown in the interface.
#[derive(Debug, Clone, Serialize)]
pub struct ModelView {
    #[serde(flatten)]
    pub model: CatalogModel,
    /// Listed in Waystone's catalog, as opposed to a file the user added.
    pub in_catalog: bool,
    pub installed: bool,
    /// The file's SHA-256 matched the catalog.
    pub verified: bool,
    pub path: Option<String>,
    pub loaded: Option<LoadedInfo>,
    pub download: Option<DownloadProgress>,
    pub assessment: Assessment,
    pub speed: Option<ModelSpeed>,
    /// Part of the set suggested for this device.
    pub recommended: bool,
    /// Where the file is downloaded from.
    pub source_url: String,
    /// Results measured on this device: calibration and checks seen in use.
    pub scores: Vec<KindScore>,
}

/// The set suggested for a device: the largest regular model that fits comfortably, plus the
/// regular model one tier below it so that easy requests have somewhere fast to go.
fn recommended_set(views: &[ModelView], tier: Tier) -> Vec<String> {
    let regular = |v: &&ModelView| v.in_catalog && v.model.role == Role::Chat && v.model.quant.starts_with("Q4") && v.model.active_params_b.is_none() && !v.model.name.contains(' ');
    let mut fitting: Vec<&ModelView> = views.iter().filter(regular).filter(|v| v.assessment.fit == Fit::Good && v.model.tier <= tier).collect();
    fitting.sort_by(|a, b| b.model.params_b.total_cmp(&a.model.params_b));
    let mut out: Vec<String> = fitting.iter().take(2).map(|v| v.model.id.clone()).collect();
    if out.is_empty() {
        // Nothing fits comfortably: suggest the smallest model that fits at all.
        let mut tight: Vec<&ModelView> = views.iter().filter(|v| v.in_catalog && v.model.role == Role::Chat && v.assessment.fit != Fit::TooBig).collect();
        tight.sort_by(|a, b| a.model.file.bytes.cmp(&b.model.file.bytes));
        out.extend(tight.first().map(|v| v.model.id.clone()));
    }
    out
}

impl App {
    /// Every catalog model and every imported file, with how each relates to this device.
    pub async fn models(&self) -> Result<Vec<ModelView>> {
        let hw = self.hardware();
        let installed = self.store.list_models()?;
        let speeds = self.store.list_speed()?;
        let calibration = self.store.list_calibration()?;
        let loaded = self.pool.loaded().await;
        let downloads = self.downloader.progress();
        let catalog = Catalog::builtin();

        let mut facts: Vec<(CatalogModel, bool)> = catalog.models.iter().cloned().map(|m| (m, true)).collect();
        for i in &installed {
            if catalog.get(&i.id).is_err() {
                facts.push((imported_facts(i), false));
            }
        }
        let mut views = Vec::with_capacity(facts.len());
        for (m, in_catalog) in facts {
            let record = installed.iter().find(|i| i.id == m.id);
            let speed = speeds.iter().find(|s| s.model_id == m.id).cloned();
            let reference = self.hub.speed_reference(&speeds, &installed, m.bytes_per_token());
            let assessment = catalog::assess(&m, &hw, speed.as_ref().map(|s| s.gen_tps).filter(|t| *t > 0.0), reference);
            let scores = calibration
                .iter()
                .filter(|r| r.model_id == m.id)
                .map(|r| KindScore {
                    kind: r.kind.clone(),
                    label: TaskKind::parse(&r.kind).map(|k| k.label().to_string()).unwrap_or_else(|| r.kind.clone()),
                    strategy: r.strategy.clone(),
                    n: r.n,
                    passed: r.passed,
                    mean_ms: r.mean_ms,
                })
                .collect();
            views.push(ModelView {
                source_url: if in_catalog { catalog.url(&m) } else { String::new() },
                in_catalog,
                installed: record.is_some(),
                verified: record.is_some_and(|r| r.verified),
                path: record.map(|r| r.path.clone()),
                loaded: loaded.iter().find(|l| l.model_id == m.id).cloned(),
                download: downloads.iter().find(|d| d.model_id == m.id).cloned(),
                assessment,
                speed,
                recommended: false,
                scores,
                model: m,
            });
        }
        let recommended = recommended_set(&views, catalog::recommended_tier(&hw));
        for v in &mut views {
            v.recommended = recommended.contains(&v.model.id);
        }
        Ok(views)
    }

    pub async fn model(&self, id: &str) -> Result<ModelView> {
        self.models().await?.into_iter().find(|m| m.model.id == id).ok_or_else(|| Error::NotFound(format!("There is no model called \"{id}\".")))
    }

    /// Start downloading a catalog model. Progress arrives as [`AppEvent::Download`].
    pub fn install(&self, id: &str) -> Result<()> {
        let catalog = Catalog::builtin();
        let model = catalog.get(id)?;
        if self.store.get_model(id)?.is_some_and(|m| Path::new(&m.path).is_file()) {
            return Ok(());
        }
        let hw = self.hardware();
        if let Some(free) = hw.disk_free_mb {
            let need = (model.file.bytes >> 20) + 512;
            if free < need {
                return Err(Error::Invalid(format!("{} needs {:.1} GB of free storage; {:.1} GB is available.", model.name, need as f64 / 1024.0, free as f64 / 1024.0)));
            }
        }
        let url = catalog.url(model);
        self.downloader.start(model, url.clone())?;
        self.store.log_audit("download", &format!("Download of {} ({}) started from {}.", model.name, model.base, catalog.host), "user")?;
        Ok(())
    }

    pub fn cancel_install(&self, id: &str) {
        self.downloader.cancel(id);
    }

    /// Register a GGUF file that is already on this device. The file is used where it is.
    pub async fn import_model(&self, path: &Path) -> Result<ModelView> {
        let installed = self.downloader.import(path).await?;
        self.store.log_audit("import", &format!("Model file added: {}", installed.path), "user")?;
        self.emit(AppEvent::ModelsChanged);
        self.model(&installed.id).await
    }

    pub async fn remove_model(&self, id: &str) -> Result<()> {
        self.pool.unload(id).await;
        self.downloader.remove(id).await?;
        self.emit(AppEvent::ModelsChanged);
        Ok(())
    }

    /// Load a model ahead of use, so the first answer does not wait for it.
    pub async fn load_model(&self, id: &str) -> Result<LoadedInfo> {
        self.hub.acquire(id).await?;
        self.pool.loaded().await.into_iter().find(|l| l.model_id == id).ok_or_else(|| Error::Engine("the model stopped right after loading".into()))
    }

    pub async fn unload_model(&self, id: &str) -> bool {
        self.pool.unload(id).await
    }

    /// Measure a model on this device: load time, prompt and generation speed, memory.
    pub async fn measure_speed(&self, id: &str) -> Result<ModelSpeed> {
        let (facts, _) = self.hub.facts(id)?;
        if facts.role != Role::Chat {
            return Err(Error::Invalid("Speed is measured for chat models only.".into()));
        }
        let engine = self.hub.acquire(id).await?;
        // A fixed prompt long enough to time prompt processing, and a fixed amount of output.
        let passage = "A waystone is a stone set beside a path to show travellers where they are and how far they have to go. ".repeat(12);
        let mut req = ChatRequest::new(vec![
            ChatMessage::system("You are a careful assistant."),
            ChatMessage::user(format!("{passage}\n\nDescribe, in about one hundred words, how people found their way before maps were common.")),
        ]);
        req.max_tokens = 96;
        req.thinking = Thinking::Off;
        req.sampling = Sampling::PRECISE;
        req.seed = Some(7);
        let outcome = engine.chat(req, None, CancellationToken::new()).await?;
        if outcome.usage.completion_tokens < 16 || outcome.timings.gen_tps <= 0.0 {
            return Err(Error::Engine("the model produced too little text to measure".into()));
        }
        let threads = self.settings().threads.unwrap_or_else(|| self.hardware().engine_threads());
        let speed = ModelSpeed {
            model_id: id.to_string(),
            gen_tps: outcome.timings.gen_tps,
            prompt_tps: outcome.timings.prompt_tps,
            load_ms: engine.load_ms() as i64,
            rss_mb: engine.rss_mb().map(|m| m as i64),
            held_mb: engine.held_mb().map(|m| m as i64),
            ctx: engine.context_tokens() as i64,
            threads: threads as i64,
            measured_at: now_ms(),
            samples: 1,
        };
        // A deliberate benchmark replaces what everyday use had gathered.
        self.store.clear_speed_samples(id)?;
        self.store.add_speed_sample(id, speed.gen_tps, speed.prompt_tps, speed.measured_at)?;
        self.store.put_speed(&speed)?;
        Ok(speed)
    }

    /// Learn from a finished answer: how fast each model really was, and how often its
    /// answers passed their checks. Both feed the next plan.
    pub(crate) fn record_stats(&self, card: &RouteCard) {
        let speeds: HashMap<String, ModelSpeed> = self.store.list_speed().unwrap_or_default().into_iter().map(|s| (s.model_id.clone(), s)).collect();
        let threads = self.settings().threads.unwrap_or_else(|| self.hardware().engine_threads()) as i64;
        let mut updated: HashMap<String, ModelSpeed> = HashMap::new();
        for stage in &card.stages {
            if stage.outcome == StageOutcome::Skipped {
                continue;
            }
            let entry = updated.entry(stage.model_id.clone()).or_insert_with(|| {
                speeds.get(&stage.model_id).cloned().unwrap_or(ModelSpeed { model_id: stage.model_id.clone(), gen_tps: 0.0, prompt_tps: 0.0, load_ms: 0, rss_mb: None, held_mb: None, ctx: 0, threads, measured_at: 0, samples: 0 })
            });
            // Enough tokens to time, or the figure is noise.
            let writing = if stage.completion_tokens >= 24 && stage.gen_tps > 0.0 { stage.gen_tps } else { 0.0 };
            let reading = if stage.prompt_tokens.saturating_sub(stage.cached_tokens) >= 64 && stage.prompt_tps > 0.0 { stage.prompt_tps } else { 0.0 };
            if writing > 0.0 || reading > 0.0 {
                let _ = self.store.add_speed_sample(&stage.model_id, writing, reading, now_ms());
                entry.measured_at = now_ms();
            }
            if stage.load_ms > 0 {
                entry.load_ms = stage.load_ms as i64;
                entry.measured_at = now_ms();
            }
            // Checks that are specific to the kind of task say something about the answer;
            // "complete" alone does not.
            let specific = stage.checks.iter().any(|c| c.name != "complete");
            if specific && matches!(stage.outcome, StageOutcome::Accepted | StageOutcome::Repair | StageOutcome::Escalate | StageOutcome::BestAvailable) {
                let passed = stage.outcome == StageOutcome::Accepted;
                let _ = self.store.bump_calibration(&stage.model_id, card.kind.as_str(), &format!("usage:{}", stage.strategy), passed, stage.ms as f64);
            }
        }
        for mut speed in updated.into_values() {
            // The figures the planner uses are medians of the latest answers: recent behaviour
            // counts, and one answer given while the device was busy does not colour the rest.
            if let Ok((writing, reading)) = self.store.typical_speed(&speed.model_id) {
                speed.gen_tps = writing.unwrap_or(speed.gen_tps);
                speed.prompt_tps = reading.unwrap_or(speed.prompt_tps);
            }
            if speed.measured_at > 0 && speed.gen_tps > 0.0 {
                let _ = self.store.put_speed(&speed);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imported_files_are_described_from_their_own_metadata() {
        let info = GgufInfo { name: Some("Tiny Test".into()), size_label: Some("350M".into()), file_type: Some(15), context_length: Some(32768), license: Some("mit".into()), has_chat_template: true, ..Default::default() };
        let m = InstalledModel { id: "import-abc".into(), path: "/models/tiny-test.Q4_K_M.gguf".into(), bytes: 230 << 20, sha256: "00".into(), source: "import".into(), verified: false, meta: serde_json::to_value(&info).unwrap(), installed_at: 0 };
        let facts = imported_facts(&m);
        assert_eq!(facts.name, "Tiny Test");
        assert_eq!(facts.quant, "Q4_K_M");
        assert_eq!(facts.license, "mit");
        assert!((facts.params_b - 0.35).abs() < 1e-9);
        assert_eq!(facts.tier, Tier::Pebble);
        assert_eq!(facts.default_ctx, 8192);
        assert!(!facts.measured_here && !facts.can("thinking"));

        // No metadata at all: the size is estimated from the file and nothing is invented.
        let bare = InstalledModel { meta: serde_json::json!({}), bytes: 5 << 30, ..m };
        let facts = imported_facts(&bare);
        assert_eq!(facts.name, "tiny-test.Q4_K_M");
        assert!(facts.params_b > 7.0 && facts.params_b < 10.0);
        assert_eq!(facts.license, "not stated in the file");
    }

    #[test]
    fn size_labels() {
        assert_eq!(size_label_billions("4B"), Some(4.0));
        assert_eq!(size_label_billions("0.8B"), Some(0.8));
        assert_eq!(size_label_billions("350M"), Some(0.35));
        assert_eq!(size_label_billions("large"), None);
    }

    #[test]
    fn context_ladder_only_goes_down() {
        assert_eq!(ModelHub::ctx_ladder(8192), vec![8192, 4096, 2048]);
        assert_eq!(ModelHub::ctx_ladder(4096), vec![4096, 2048]);
        assert_eq!(ModelHub::ctx_ladder(2048), vec![2048]);
    }
}
