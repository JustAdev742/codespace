//! The engine pool: which models are loaded right now, and what may be loaded next.
//!
//! Memory is the scarce resource on every device Waystone targets, so loading is an admission
//! decision. Before a model is started the pool estimates what it needs, compares that with
//! what the operating system says is available, and unloads idle models (least recently used
//! first) until it fits. If it cannot fit, the caller gets a memory error and the router falls
//! back to a smaller model instead of letting the machine swap or the OS kill the app.

use super::Engine;
use super::llama_server::{LlamaServer, LlamaServerConfig};
use crate::error::{Error, Result};
use async_trait::async_trait;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{Mutex, broadcast};

#[derive(Debug, Clone, PartialEq)]
pub struct LoadSpec {
    pub model_id: String,
    pub path: PathBuf,
    pub bytes: u64,
    pub ctx: u32,
    pub embedding: bool,
    /// Bytes of KV cache per context token, from the model's architecture (0 = unknown).
    pub kv_bytes_per_token: u64,
    pub use_gpu: Option<bool>,
    /// How the model is told how much to reason (from its catalog entry).
    pub reasoning: crate::engine::ReasoningControl,
    /// The publisher's recommended sampling, when the catalog says the model needs it.
    pub sampling: Option<crate::engine::Sampling>,
}

impl LoadSpec {
    /// Estimated memory in MiB the model holds while loaded: its weights, the KV cache, which
    /// grows linearly with the context window, and roughly 250 MiB of fixed overhead.
    ///
    /// Measured on this project's test machine (docs/MEASUREMENTS.md). Waystone runs the
    /// engine with the weights read from the memory-mapped file, so they sit in the system's
    /// file cache and only the KV cache and scratch space are private to the engine. With
    /// llama.cpp's default repacking the weights are copied into private buffers instead and
    /// the file's pages become a leftover of loading; the total held is the same either way.
    pub fn estimate_mb(&self) -> u64 {
        let weights = self.bytes >> 20;
        let per_token = if self.kv_bytes_per_token > 0 { self.kv_bytes_per_token } else { 48 << 10 };
        let kv = (self.ctx as u64 * per_token) >> 20;
        weights + kv + 250
    }
}

/// KV-cache bytes per context token from GGUF metadata, for f16 keys and values (0 = unknown).
///
/// Only layers with full attention grow with the context:
/// - hybrid models (Qwen3.5, Qwen3.6 and others) mark the rest recurrent, by a fixed interval
///   or a per-layer list. Next-token-prediction layers are counted as attention layers, which
///   errs on the high side;
/// - gpt-oss alternates full and sliding-window attention, and a sliding window's cache is
///   bounded by the window, not the context;
/// - any other sliding-window pattern is counted in full, which overstates it.
///
/// Head widths come from the file's key and value lengths when it gives them; Qwen3.5's
/// 256-wide heads are not embedding_length / head_count.
pub fn kv_bytes_per_token(info: &crate::gguf::GgufInfo) -> u64 {
    let (Some(blocks), Some(heads), Some(kv_heads)) = (info.block_count, info.head_count, info.head_count_kv) else {
        return 0;
    };
    if heads == 0 {
        return 0;
    }
    let width = info.embedding_length.map(|e| e / heads);
    let (Some(k), Some(v)) = (info.key_length.or(width), info.value_length.or(width)) else {
        return 0;
    };
    let nextn = info.nextn_predict_layers.unwrap_or(0).min(blocks);
    let attention_layers = match (info.attention_layers, info.full_attention_interval) {
        (Some(n), _) => n.min(blocks),
        (None, Some(every)) if every > 0 => (blocks - nextn) / every + nextn,
        _ if info.architecture.as_deref() == Some("gpt-oss") && info.sliding_window.is_some() => blocks.div_ceil(2),
        _ => blocks,
    };
    attention_layers * kv_heads * (k + v) * 2
}

#[async_trait]
pub trait Launcher: Send + Sync {
    async fn launch(&self, spec: &LoadSpec) -> Result<Arc<dyn Engine>>;
    /// Memory in MiB a model launched for `spec` may take beyond `LoadSpec::estimate_mb` while
    /// it runs: the prompt cache the engine fills as it answers. The pool reserves it.
    fn cache_mb(&self, _spec: &LoadSpec) -> u64 {
        0
    }
}

/// Something that can say how much memory is available right now (replaceable in tests).
pub trait MemoryProbe: Send + Sync {
    fn available_mb(&self) -> u64;
    fn total_mb(&self) -> u64;
}

pub struct SystemMemory;

impl MemoryProbe for SystemMemory {
    fn available_mb(&self) -> u64 {
        sysinfo::System::new_all().map(|s| s.available_memory() >> 20).unwrap_or(0)
    }
    fn total_mb(&self) -> u64 {
        sysinfo::System::new_all().map(|s| s.total_memory() >> 20).unwrap_or(0)
    }
}

/// Launches real `llama-server` workers.
pub struct LlamaLauncher {
    pub binary: PathBuf,
    pub threads: usize,
    pub cache_ram_mb: u32,
    pub memory_limit_mb: Option<u64>,
    pub extra_args: Vec<String>,
    /// See `LlamaServerConfig::repack`.
    pub repack: bool,
}

#[async_trait]
impl Launcher for LlamaLauncher {
    fn cache_mb(&self, spec: &LoadSpec) -> u64 {
        if spec.embedding { 0 } else { self.cache_ram_mb as u64 }
    }

    async fn launch(&self, spec: &LoadSpec) -> Result<Arc<dyn Engine>> {
        let mut cfg = LlamaServerConfig::new(&self.binary, &spec.path, &spec.model_id);
        cfg.ctx = spec.ctx;
        cfg.threads = self.threads;
        cfg.cache_ram_mb = self.cache_mb(spec) as u32;
        cfg.embedding = spec.embedding;
        cfg.use_gpu = spec.use_gpu;
        cfg.memory_limit_mb = self.memory_limit_mb;
        cfg.extra_args = self.extra_args.clone();
        cfg.repack = self.repack;
        cfg.reasoning = spec.reasoning;
        cfg.sampling = spec.sampling;
        // Large models take longer to map and warm; allow 20 s per GiB on top of a base.
        cfg.startup_timeout = Duration::from_secs(60 + 20 * (spec.bytes >> 30));
        let engine: Arc<dyn Engine> = LlamaServer::spawn(cfg).await?;
        Ok(engine)
    }
}

struct Slot {
    engine: Arc<dyn Engine>,
    spec: LoadSpec,
    last_used: Instant,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum PoolEvent {
    Loading { model_id: String },
    Loaded { model_id: String, load_ms: u64 },
    Unloaded { model_id: String, reason: String },
    Failed { model_id: String, message: String },
}

#[derive(Debug, Clone, Serialize)]
pub struct LoadedInfo {
    pub model_id: String,
    pub ctx: u32,
    /// Resident memory, including cached pages of the model file the system can reclaim.
    pub rss_mb: Option<u64>,
    /// Memory the model holds while loaded (see `Engine::held_mb`).
    pub held_mb: Option<u64>,
    pub estimate_mb: u64,
    pub idle_s: u64,
    pub busy: bool,
    pub load_ms: u64,
    pub embedding: bool,
}

pub struct EnginePool {
    launcher: Arc<dyn Launcher>,
    memory: Arc<dyn MemoryProbe>,
    slots: Mutex<Vec<Slot>>,
    events: broadcast::Sender<PoolEvent>,
    /// User-set ceiling on memory used by loaded models, in MiB (0 = no ceiling).
    budget_mb: std::sync::atomic::AtomicU64,
    /// What was loaded when the slots were last free to inspect. Loading a model holds the
    /// slots for seconds; status queries answer from this instead of waiting.
    snapshot: std::sync::Mutex<Vec<LoadedInfo>>,
}

fn describe(slots: &[Slot]) -> Vec<LoadedInfo> {
    slots
        .iter()
        .filter(|s| s.engine.is_alive())
        .map(|s| LoadedInfo {
            model_id: s.spec.model_id.clone(),
            ctx: s.spec.ctx,
            rss_mb: s.engine.rss_mb(),
            held_mb: s.engine.held_mb(),
            estimate_mb: s.spec.estimate_mb(),
            idle_s: s.last_used.elapsed().as_secs(),
            busy: Arc::strong_count(&s.engine) > 1,
            load_ms: s.engine.load_ms(),
            embedding: s.spec.embedding,
        })
        .collect()
}

impl EnginePool {
    pub fn new(launcher: Arc<dyn Launcher>, memory: Arc<dyn MemoryProbe>) -> Self {
        let (events, _) = broadcast::channel(64);
        EnginePool { launcher, memory, slots: Mutex::new(Vec::new()), events, budget_mb: std::sync::atomic::AtomicU64::new(0), snapshot: std::sync::Mutex::new(Vec::new()) }
    }

    /// Limit the memory loaded models may use. `None` removes the limit.
    pub fn set_budget_mb(&self, budget: Option<u64>) {
        self.budget_mb.store(budget.unwrap_or(0), std::sync::atomic::Ordering::Relaxed);
    }

    pub fn budget_mb(&self) -> Option<u64> {
        match self.budget_mb.load(std::sync::atomic::Ordering::Relaxed) {
            0 => None,
            b => Some(b),
        }
    }

    fn remember(&self, slots: &[Slot]) {
        *self.snapshot.lock().unwrap_or_else(|e| e.into_inner()) = describe(slots);
    }

    /// What the system reports as available, less the model-file pages that loaded models read
    /// for every token (the system counts those as reclaimable cache) and less what their prompt
    /// caches may still take. With `skip_idle`, idle models are treated as already unloaded.
    fn system_available_mb(&self, slots: &[Slot], skip_idle: bool) -> u64 {
        let kept = || slots.iter().filter(|s| !(skip_idle && Arc::strong_count(&s.engine) == 1));
        let in_use: u64 = kept().filter_map(|s| s.engine.mapped_mb()).sum();
        let growth: u64 = kept()
            .map(|s| match s.engine.held_mb() {
                Some(held) => self.footprint_mb(&s.spec).saturating_sub(held),
                None => self.launcher.cache_mb(&s.spec),
            })
            .sum();
        self.memory.available_mb().saturating_sub(in_use).saturating_sub(growth)
    }

    /// Memory in MiB a model holds once its prompt cache has filled.
    fn footprint_mb(&self, spec: &LoadSpec) -> u64 {
        spec.estimate_mb() + self.launcher.cache_mb(spec)
    }

    /// Memory a new model may take right now, given what is loaded: the smaller of what the
    /// system can give and what is left of the user's budget.
    fn headroom_mb(&self, slots: &[Slot], skip_idle: bool) -> u64 {
        let system = self.system_available_mb(slots, skip_idle);
        match self.budget_mb() {
            None => system,
            Some(budget) => {
                let held: u64 = slots.iter().filter(|s| !(skip_idle && Arc::strong_count(&s.engine) == 1)).map(|s| self.footprint_mb(&s.spec)).sum();
                system.min(budget.saturating_sub(held) + self.reserve_mb())
            }
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<PoolEvent> {
        self.events.subscribe()
    }

    fn reserve_mb(&self) -> u64 {
        (self.memory.total_mb() * 12 / 100).max(1024)
    }

    /// Would this model fit right now if every idle model were unloaded?
    pub async fn could_fit(&self, spec: &LoadSpec) -> bool {
        let Ok(slots) = self.slots.try_lock() else {
            // A model is being loaded. Answer from the last snapshot, without eviction maths.
            let snap = self.snapshot.lock().unwrap_or_else(|e| e.into_inner()).clone();
            if snap.iter().any(|l| l.model_id == spec.model_id && l.ctx >= spec.ctx) {
                return true;
            }
            let ceiling = self.budget_mb().map(|b| b + self.reserve_mb()).unwrap_or(u64::MAX);
            return self.footprint_mb(spec) + self.reserve_mb() <= self.memory.available_mb().min(ceiling);
        };
        if slots.iter().any(|s| s.spec.model_id == spec.model_id && s.spec.ctx >= spec.ctx && s.engine.is_alive()) {
            return true;
        }
        // Unloading an idle model gives back its private memory. The cached pages of its file
        // are already part of what the system reports as available, so they are not added again.
        let reclaimable: u64 = slots.iter().filter(|s| Arc::strong_count(&s.engine) == 1).map(|s| s.engine.private_mb().unwrap_or_else(|| s.spec.estimate_mb())).sum();
        let system = self.system_available_mb(&slots, true) + reclaimable;
        let allowed = match self.budget_mb() {
            None => system,
            Some(_) => system.min(self.headroom_mb(&slots, true)),
        };
        self.footprint_mb(spec) + self.reserve_mb() <= allowed
    }

    /// Would this model fit right now without unloading anything? Used for helpers (the
    /// embedding model) that should never push a chat model out of memory.
    pub async fn fits_alongside(&self, spec: &LoadSpec) -> bool {
        let Ok(slots) = self.slots.try_lock() else { return false };
        if slots.iter().any(|s| s.spec.model_id == spec.model_id && s.engine.is_alive()) {
            return true;
        }
        self.footprint_mb(spec) + self.reserve_mb() <= self.headroom_mb(&slots, false)
    }

    /// Get a ready engine for `spec`, loading it (and unloading idle models) if needed.
    pub async fn acquire(&self, spec: &LoadSpec) -> Result<Arc<dyn Engine>> {
        let mut slots = self.slots.lock().await;
        // Forget workers that died (crash or OS kill) so they are relaunched on demand.
        let mut i = 0;
        while i < slots.len() {
            if slots[i].engine.is_alive() {
                i += 1;
            } else {
                let dead = slots.remove(i);
                let _ = self.events.send(PoolEvent::Unloaded { model_id: dead.spec.model_id, reason: "stopped unexpectedly".into() });
            }
        }
        if let Some(pos) = slots.iter().position(|s| s.spec.model_id == spec.model_id && s.spec.embedding == spec.embedding) {
            if slots[pos].spec.ctx >= spec.ctx {
                slots[pos].last_used = Instant::now();
                return Ok(slots[pos].engine.clone());
            }
            // Loaded with a smaller context than this request needs: reload, unless it is busy.
            if Arc::strong_count(&slots[pos].engine) > 1 {
                return Err(Error::Engine("the model is busy with a smaller context window; try again when it finishes".into()));
            }
            let old = slots.remove(pos);
            old.engine.shutdown().await;
            let _ = self.events.send(PoolEvent::Unloaded { model_id: old.spec.model_id, reason: "reloading with a larger context".into() });
        }

        let need = self.footprint_mb(spec);
        let reserve = self.reserve_mb();
        loop {
            let available = self.headroom_mb(&slots, false);
            if need + reserve <= available {
                break;
            }
            // Evict the least recently used model that nobody is using.
            let victim = slots.iter().enumerate().filter(|(_, s)| Arc::strong_count(&s.engine) == 1).min_by_key(|(_, s)| s.last_used).map(|(i, _)| i);
            match victim {
                Some(i) => {
                    let v = slots.remove(i);
                    v.engine.shutdown().await;
                    let _ = self.events.send(PoolEvent::Unloaded { model_id: v.spec.model_id, reason: "making room".into() });
                }
                None => {
                    self.remember(&slots);
                    let msg = format!(
                        "{} needs about {:.1} GB but only {:.1} GB can be used right now",
                        spec.model_id,
                        need as f64 / 1024.0,
                        available.saturating_sub(reserve) as f64 / 1024.0
                    );
                    let _ = self.events.send(PoolEvent::Failed { model_id: spec.model_id.clone(), message: msg.clone() });
                    return Err(Error::Memory(msg));
                }
            }
        }

        self.remember(&slots);
        let _ = self.events.send(PoolEvent::Loading { model_id: spec.model_id.clone() });
        match self.launcher.launch(spec).await {
            Ok(engine) => {
                let _ = self.events.send(PoolEvent::Loaded { model_id: spec.model_id.clone(), load_ms: engine.load_ms() });
                slots.push(Slot { engine: engine.clone(), spec: spec.clone(), last_used: Instant::now() });
                self.remember(&slots);
                Ok(engine)
            }
            Err(e) => {
                let _ = self.events.send(PoolEvent::Failed { model_id: spec.model_id.clone(), message: e.to_string() });
                Err(e)
            }
        }
    }

    pub async fn unload(&self, model_id: &str) -> bool {
        let mut slots = self.slots.lock().await;
        let mut any = false;
        while let Some(pos) = slots.iter().position(|s| s.spec.model_id == model_id) {
            let s = slots.remove(pos);
            s.engine.shutdown().await;
            let _ = self.events.send(PoolEvent::Unloaded { model_id: s.spec.model_id, reason: "unloaded".into() });
            any = true;
        }
        self.remember(&slots);
        any
    }

    pub async fn unload_all(&self) {
        let mut slots = self.slots.lock().await;
        for s in slots.drain(..) {
            s.engine.shutdown().await;
        }
        self.remember(&slots);
    }

    /// Unload models that have not been used for `max_idle`. Returns the ids unloaded.
    pub async fn reap_idle(&self, max_idle: Duration) -> Vec<String> {
        let mut slots = self.slots.lock().await;
        let mut out = Vec::new();
        let mut i = 0;
        while i < slots.len() {
            if slots[i].last_used.elapsed() >= max_idle && Arc::strong_count(&slots[i].engine) == 1 {
                let s = slots.remove(i);
                s.engine.shutdown().await;
                let _ = self.events.send(PoolEvent::Unloaded { model_id: s.spec.model_id.clone(), reason: "idle".into() });
                out.push(s.spec.model_id);
            } else {
                i += 1;
            }
        }
        self.remember(&slots);
        out
    }

    /// What is loaded. Never waits for a load in progress.
    pub async fn loaded(&self) -> Vec<LoadedInfo> {
        match self.slots.try_lock() {
            Ok(slots) => {
                self.remember(&slots);
                describe(&slots)
            }
            Err(_) => self.snapshot.lock().unwrap_or_else(|e| e.into_inner()).clone(),
        }
    }

    pub async fn is_loaded(&self, model_id: &str) -> bool {
        self.loaded().await.iter().any(|l| l.model_id == model_id)
    }
}

#[cfg(test)]
mod tests {
    use super::super::scripted::{Scripted, ScriptedEngine};
    use super::super::{CancellationToken, ChatOutcome, ChatRequest, Delta};
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    /// Layouts copied from the headers of the real files (December 2026).
    #[test]
    fn kv_size_counts_only_the_layers_that_grow_with_the_context() {
        use crate::gguf::GgufInfo;
        let qwen35 = |blocks, embd, heads, kv, every, nextn| GgufInfo {
            architecture: Some("qwen35".into()),
            block_count: Some(blocks),
            embedding_length: Some(embd),
            head_count: Some(heads),
            head_count_kv: Some(kv),
            key_length: Some(256),
            value_length: Some(256),
            full_attention_interval: Some(every),
            nextn_predict_layers: nextn,
            ..Default::default()
        };
        // Qwen3.5-4B: 8 of 32 layers have attention, 4 KV heads 256 wide. Matches the catalog.
        assert_eq!(kv_bytes_per_token(&qwen35(32, 2560, 16, 4, 4, None)), 32 << 10);
        // Qwen3.6-35B-A3B (qwen35moe): 10 of 40 layers, 2 KV heads.
        assert_eq!(kv_bytes_per_token(&qwen35(40, 2048, 16, 2, 4, None)), 20 << 10);
        // Qwen3.8-27B: 16 of its 64 main layers plus the prediction layer, counted in full.
        assert_eq!(kv_bytes_per_token(&qwen35(65, 5120, 24, 4, 4, Some(1))), 17 * 4096);
        // A per-layer list of recurrent layers wins over the interval: 11 attention layers.
        let listed = GgufInfo { attention_layers: Some(11), ..qwen35(41, 2048, 16, 2, 4, Some(1)) };
        assert_eq!(kv_bytes_per_token(&listed), 11 * 2048);
        // gpt-oss-20b: half its 24 layers use a 128-token window. Matches the catalog.
        let gpt_oss = GgufInfo {
            architecture: Some("gpt-oss".into()),
            block_count: Some(24),
            embedding_length: Some(2880),
            head_count: Some(64),
            head_count_kv: Some(8),
            key_length: Some(64),
            value_length: Some(64),
            sliding_window: Some(128),
            ..Default::default()
        };
        assert_eq!(kv_bytes_per_token(&gpt_oss), 24 << 10);
        // A plain transformer that states no head width: every layer, width embedding / heads.
        let plain = GgufInfo { block_count: Some(32), embedding_length: Some(4096), head_count: Some(32), head_count_kv: Some(8), ..Default::default() };
        assert_eq!(kv_bytes_per_token(&plain), 32 * 8 * 256 * 2);
        assert_eq!(kv_bytes_per_token(&GgufInfo::default()), 0);
    }

    struct FakeMemory {
        available: AtomicU64,
    }
    impl MemoryProbe for FakeMemory {
        fn available_mb(&self) -> u64 {
            self.available.load(Ordering::SeqCst)
        }
        fn total_mb(&self) -> u64 {
            8192
        }
    }

    /// Launches scripted engines and charges their estimated size against the fake memory.
    /// With `mapped`, engines read their weights from the mapped model file the way the real
    /// engine does by default: the system goes on counting those pages as available cache, so
    /// only the rest is charged, and the engine reports the file as mapped.
    struct FakeLauncher {
        memory: Arc<FakeMemory>,
        launched: std::sync::Mutex<Vec<String>>,
        mapped: bool,
        /// Prompt-cache allowance per engine (filled lazily in reality; never filled here).
        cache: u64,
    }
    #[async_trait]
    impl Launcher for FakeLauncher {
        fn cache_mb(&self, _spec: &LoadSpec) -> u64 {
            self.cache
        }

        async fn launch(&self, spec: &LoadSpec) -> Result<Arc<dyn Engine>> {
            self.launched.lock().unwrap().push(spec.model_id.clone());
            let file = spec.bytes >> 20;
            let private = if self.mapped { spec.estimate_mb() - file } else { spec.estimate_mb() };
            self.memory.available.fetch_sub(private, Ordering::SeqCst);
            let mut e = ScriptedEngine::new(&spec.model_id, |_| Scripted::text("ok")).with_ctx(spec.ctx);
            e.rss = Some(spec.estimate_mb());
            Ok(Arc::new(Refund { inner: e, memory: self.memory.clone(), mb: private, mapped: self.mapped.then_some(file) }))
        }
    }

    /// Gives the memory back when the engine is shut down.
    struct Refund {
        inner: ScriptedEngine,
        memory: Arc<FakeMemory>,
        /// Private memory: what shutting the engine down gives back.
        mb: u64,
        mapped: Option<u64>,
    }
    #[async_trait]
    impl Engine for Refund {
        fn model_id(&self) -> &str {
            self.inner.model_id()
        }
        fn context_tokens(&self) -> u32 {
            self.inner.context_tokens()
        }
        async fn chat(&self, r: ChatRequest, s: Option<tokio::sync::mpsc::UnboundedSender<Delta>>, c: CancellationToken) -> Result<ChatOutcome> {
            self.inner.chat(r, s, c).await
        }
        async fn count_tokens(&self, t: &str) -> Result<usize> {
            self.inner.count_tokens(t).await
        }
        async fn embed(&self, i: &[String]) -> Result<Vec<Vec<f32>>> {
            self.inner.embed(i).await
        }
        fn rss_mb(&self) -> Option<u64> {
            self.inner.rss_mb()
        }
        fn private_mb(&self) -> Option<u64> {
            Some(self.mb)
        }
        fn mapped_mb(&self) -> Option<u64> {
            self.mapped
        }
        fn is_alive(&self) -> bool {
            self.inner.is_alive()
        }
        fn load_ms(&self) -> u64 {
            1
        }
        async fn shutdown(&self) {
            if self.inner.is_alive() {
                self.memory.available.fetch_add(self.mb, Ordering::SeqCst);
            }
            self.inner.shutdown().await;
        }
    }

    fn spec(id: &str, gib: u64) -> LoadSpec {
        LoadSpec { model_id: id.into(), path: PathBuf::from(id), bytes: gib << 30, ctx: 4096, embedding: false, kv_bytes_per_token: 16 << 10, use_gpu: None, reasoning: Default::default(), sampling: None }
    }

    fn pool(available_mb: u64) -> (EnginePool, Arc<FakeLauncher>, Arc<FakeMemory>) {
        pool_with(available_mb, false)
    }

    fn pool_with(available_mb: u64, mapped: bool) -> (EnginePool, Arc<FakeLauncher>, Arc<FakeMemory>) {
        pool_full(available_mb, mapped, 0)
    }

    fn pool_full(available_mb: u64, mapped: bool, cache: u64) -> (EnginePool, Arc<FakeLauncher>, Arc<FakeMemory>) {
        let memory = Arc::new(FakeMemory { available: AtomicU64::new(available_mb) });
        let launcher = Arc::new(FakeLauncher { memory: memory.clone(), launched: Default::default(), mapped, cache });
        (EnginePool::new(launcher.clone(), memory.clone()), launcher, memory)
    }

    #[tokio::test]
    async fn reserves_room_for_prompt_caches_to_fill() {
        // A holds 3386 MiB once loaded; B needs 2362 MiB; 1024 MiB stay in reserve. Right after
        // A has loaded, the system reports 4614 MiB free: enough for B, unless each engine's
        // prompt cache (1000 MiB here) is expected to fill, A's and B's alike.
        let (a, b) = (spec("a", 3), spec("b", 2));
        let (pool, _, _) = pool_full(8000, false, 0);
        drop(pool.acquire(&a).await.unwrap());
        assert!(pool.fits_alongside(&b).await, "without prompt caches B fits next to A");

        let (pool, launcher, memory) = pool_full(8000, false, 1000);
        drop(pool.acquire(&a).await.unwrap());
        assert_eq!(memory.available.load(Ordering::SeqCst), 8000 - a.estimate_mb());
        assert!(!pool.fits_alongside(&b).await, "A's cache may still grow by 1000 MiB and B's by as much");
        assert!(pool.could_fit(&b).await, "B fits once A is unloaded");
        drop(pool.acquire(&b).await.unwrap());
        let ids: Vec<String> = pool.loaded().await.into_iter().map(|l| l.model_id).collect();
        assert_eq!(ids, ["b"], "A was unloaded to make room");
        assert_eq!(launcher.launched.lock().unwrap().as_slice(), ["a", "b"]);
    }

    #[tokio::test]
    async fn mapped_weights_in_use_are_not_counted_as_free() {
        // 8000 MiB available, 1024 kept in reserve. A's weights stay in the system's file cache,
        // which the system still reports as available memory.
        let (pool, launcher, memory) = pool_with(8000, true);
        let a = spec("a", 3);
        drop(pool.acquire(&a).await.unwrap());
        assert_eq!(memory.available.load(Ordering::SeqCst), 8000 - (a.estimate_mb() - 3072));
        let loaded = pool.loaded().await;
        assert_eq!(loaded[0].held_mb, Some(a.estimate_mb()), "held = private + mapped weights");
        // B needs 4410 MiB + reserve. The system reports 7686 MiB free, but 3072 of that is A's
        // weights: B fits only if A goes.
        let b = spec("b", 4);
        assert!(!pool.fits_alongside(&b).await);
        assert!(pool.could_fit(&b).await, "fits once the idle model is unloaded");
        drop(pool.acquire(&b).await.unwrap());
        let ids: Vec<String> = pool.loaded().await.into_iter().map(|l| l.model_id).collect();
        assert_eq!(ids, ["b"], "A was unloaded to make room");
        assert_eq!(launcher.launched.lock().unwrap().as_slice(), ["a", "b"]);
    }

    #[tokio::test]
    async fn reuses_a_loaded_model() {
        let (pool, launcher, _) = pool(8000);
        let a = pool.acquire(&spec("small", 1)).await.unwrap();
        let b = pool.acquire(&spec("small", 1)).await.unwrap();
        assert!(Arc::ptr_eq(&a, &b));
        assert_eq!(launcher.launched.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn evicts_least_recently_used_idle_model_to_make_room() {
        let (pool, _, _) = pool(6500);
        drop(pool.acquire(&spec("a", 1)).await.unwrap());
        tokio::time::sleep(Duration::from_millis(5)).await;
        drop(pool.acquire(&spec("b", 1)).await.unwrap());
        // A 3 GiB model needs ~3.5 GB plus the reserve; a and b together hold ~2.7 GB.
        drop(pool.acquire(&spec("big", 3)).await.unwrap());
        let loaded: Vec<String> = pool.loaded().await.into_iter().map(|l| l.model_id).collect();
        assert!(loaded.contains(&"big".to_string()));
        assert!(!loaded.contains(&"a".to_string()), "least recently used model should go first: {loaded:?}");
    }

    #[tokio::test]
    async fn refuses_a_model_that_cannot_fit_and_keeps_busy_models() {
        let (pool, _, _) = pool(4000);
        let held = pool.acquire(&spec("a", 1)).await.unwrap();
        let err = pool.acquire(&spec("huge", 6)).await.err().expect("must not fit");
        assert!(matches!(err, Error::Memory(_)), "{err}");
        assert!(held.is_alive(), "a model in use must never be evicted");
        assert!(pool.is_loaded("a").await);
        assert!(!pool.could_fit(&spec("huge", 6)).await);
        assert!(pool.could_fit(&spec("a", 1)).await);
    }

    #[tokio::test]
    async fn relaunches_a_dead_model_and_reloads_for_larger_context() {
        let (pool, launcher, _) = pool(8000);
        let e = pool.acquire(&spec("a", 1)).await.unwrap();
        e.shutdown().await;
        drop(e);
        drop(pool.acquire(&spec("a", 1)).await.unwrap());
        assert_eq!(launcher.launched.lock().unwrap().len(), 2);
        let mut bigger = spec("a", 1);
        bigger.ctx = 16384;
        let e2 = pool.acquire(&bigger).await.unwrap();
        assert_eq!(e2.context_tokens(), 16384);
        assert_eq!(launcher.launched.lock().unwrap().len(), 3);
        assert_eq!(pool.loaded().await.len(), 1);
    }

    #[tokio::test]
    async fn reaps_idle_models() {
        let (pool, _, _) = pool(8000);
        drop(pool.acquire(&spec("a", 1)).await.unwrap());
        assert!(pool.reap_idle(Duration::from_secs(60)).await.is_empty());
        assert_eq!(pool.reap_idle(Duration::ZERO).await, vec!["a".to_string()]);
        assert!(pool.loaded().await.is_empty());
    }
    #[tokio::test]
    async fn a_memory_budget_caps_what_is_loaded() {
        // Plenty of system memory, but the user allows models 3 GiB.
        let (pool, launcher, _) = pool(14_000);
        pool.set_budget_mb(Some(3072));
        assert_eq!(pool.budget_mb(), Some(3072));
        assert!(pool.could_fit(&spec("small", 1)).await);
        assert!(!pool.could_fit(&spec("large", 4)).await, "4 GiB of weights cannot fit a 3 GiB budget");
        let small = pool.acquire(&spec("small", 1)).await.unwrap();
        let err = pool.acquire(&spec("large", 4)).await.err().expect("over budget");
        assert!(matches!(err, Error::Memory(_)), "{err}");
        // A second small model fits only by evicting the first once it is idle.
        drop(small);
        assert!(pool.could_fit(&spec("medium", 2)).await);
        pool.acquire(&spec("medium", 2)).await.unwrap();
        let loaded: Vec<String> = pool.loaded().await.into_iter().map(|l| l.model_id).collect();
        assert_eq!(loaded, ["medium"], "the idle model was unloaded to stay within the budget");
        assert_eq!(*launcher.launched.lock().unwrap(), ["small", "medium"]);
        pool.set_budget_mb(None);
        assert!(pool.could_fit(&spec("large", 4)).await);
    }
}
