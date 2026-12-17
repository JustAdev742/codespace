//! Verified, resumable model downloads and local imports.
//!
//! A download is written to `<file>.part`, resumed with an HTTP Range request if interrupted,
//! and only becomes an installed model after its size and SHA-256 match the catalog. A file
//! that fails the check is deleted, never loaded.

use crate::catalog::{Catalog, CatalogModel};
use crate::error::{Error, Result};
use crate::net::Egress;
use crate::store::{InstalledModel, Store};
use crate::util::now_ms;
use futures_util::StreamExt;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tokio::io::AsyncWriteExt;
use tokio::sync::broadcast;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DownloadState {
    Downloading,
    Verifying,
    Done,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct DownloadProgress {
    pub model_id: String,
    pub state: DownloadState,
    pub received: u64,
    pub total: u64,
    pub bytes_per_sec: u64,
    pub message: Option<String>,
}

struct Job {
    cancel: CancellationToken,
    progress: DownloadProgress,
}

pub struct Downloader {
    egress: Arc<Egress>,
    store: Arc<Store>,
    models_dir: PathBuf,
    jobs: Mutex<HashMap<String, Job>>,
    events: broadcast::Sender<DownloadProgress>,
}

impl Downloader {
    pub fn new(egress: Arc<Egress>, store: Arc<Store>, models_dir: PathBuf) -> Arc<Downloader> {
        let (events, _) = broadcast::channel(256);
        Arc::new(Downloader { egress, store, models_dir, jobs: Mutex::new(HashMap::new()), events })
    }

    pub fn subscribe(&self) -> broadcast::Receiver<DownloadProgress> {
        self.events.subscribe()
    }

    pub fn models_dir(&self) -> &Path {
        &self.models_dir
    }

    /// Current state of every download started in this session.
    pub fn progress(&self) -> Vec<DownloadProgress> {
        self.jobs.lock().unwrap().values().map(|j| j.progress.clone()).collect()
    }

    fn publish(&self, p: DownloadProgress) {
        if let Some(j) = self.jobs.lock().unwrap().get_mut(&p.model_id) {
            j.progress = p.clone();
        }
        let _ = self.events.send(p);
    }

    fn final_path(&self, m: &CatalogModel) -> PathBuf {
        // The file name comes from the built-in catalog, but never trust a path component.
        let name = Path::new(&m.file.name).file_name().map(|n| n.to_owned()).unwrap_or_default();
        self.models_dir.join(&m.id).join(name)
    }

    /// Start downloading a catalog model in the background. Returns immediately.
    pub fn start(self: &Arc<Self>, model: &CatalogModel, url: String) -> Result<()> {
        if self.egress.is_offline() {
            return Err(Error::Offline("model download".into()));
        }
        let cancel = CancellationToken::new();
        {
            let mut jobs = self.jobs.lock().unwrap();
            if let Some(j) = jobs.get(&model.id) {
                if matches!(j.progress.state, DownloadState::Downloading | DownloadState::Verifying) {
                    return Ok(()); // already running
                }
            }
            let progress = DownloadProgress { model_id: model.id.clone(), state: DownloadState::Downloading, received: 0, total: model.file.bytes, bytes_per_sec: 0, message: None };
            jobs.insert(model.id.clone(), Job { cancel: cancel.clone(), progress });
        }
        let this = self.clone();
        let model = model.clone();
        tokio::spawn(async move {
            let result = this.run(&model, &url, &cancel).await;
            let (state, message) = match &result {
                Ok(_) => (DownloadState::Done, None),
                Err(Error::Cancelled) => (DownloadState::Cancelled, None),
                Err(e) => (DownloadState::Failed, Some(e.to_string())),
            };
            let received = if result.is_ok() { model.file.bytes } else { this.jobs.lock().unwrap().get(&model.id).map(|j| j.progress.received).unwrap_or(0) };
            this.publish(DownloadProgress { model_id: model.id.clone(), state, received, total: model.file.bytes, bytes_per_sec: 0, message });
        });
        Ok(())
    }

    pub fn cancel(&self, model_id: &str) {
        if let Some(j) = self.jobs.lock().unwrap().get(model_id) {
            j.cancel.cancel();
        }
    }

    /// Download, verify and register `model`. Resumes a partial file when one exists.
    pub async fn run(&self, model: &CatalogModel, url: &str, cancel: &CancellationToken) -> Result<InstalledModel> {
        let final_path = self.final_path(model);
        let dir = final_path.parent().unwrap().to_path_buf();
        tokio::fs::create_dir_all(&dir).await?;
        let part = final_path.with_extension("gguf.part");
        let total = model.file.bytes;

        if !tokio::fs::try_exists(&final_path).await.unwrap_or(false) {
            let mut have = tokio::fs::metadata(&part).await.map(|m| m.len()).unwrap_or(0);
            if have > total {
                tokio::fs::remove_file(&part).await?;
                have = 0;
            }
            if have < total {
                let free = crate::hardware::probe(&self.models_dir, None, false).disk_free_mb;
                if let Some(free) = free {
                    let need = ((total - have) >> 20) + 256;
                    if free < need {
                        return Err(Error::Invalid(format!("Not enough disk space: this download needs {:.1} GB and {:.1} GB is free.", need as f64 / 1024.0, free as f64 / 1024.0)));
                    }
                }
                let (resp, log_id) = self.egress.get("model download", url, Some(have)).await?;
                let status = resp.status();
                if status.as_u16() == 200 && have > 0 {
                    have = 0; // the server ignored the range; start again
                } else if !(status.as_u16() == 200 || status.as_u16() == 206) {
                    self.egress.finish(log_id, status.as_u16(), 0);
                    return Err(Error::Net(format!("the download server answered {status}")));
                }
                let mut file = if have > 0 {
                    tokio::fs::OpenOptions::new().append(true).open(&part).await?
                } else {
                    tokio::fs::File::create(&part).await?
                };
                let mut stream = resp.bytes_stream();
                let mut received = have;
                let started = Instant::now();
                let start_bytes = have;
                let mut last_event = Instant::now();
                let outcome: Result<()> = loop {
                    let chunk = tokio::select! {
                        c = stream.next() => c,
                        _ = cancel.cancelled() => break Err(Error::Cancelled),
                    };
                    let Some(chunk) = chunk else { break Ok(()) };
                    let chunk = match chunk {
                        Ok(c) => c,
                        Err(e) => break Err(Error::Net(format!("the download was interrupted ({}); it will resume where it stopped", e.without_url()))),
                    };
                    received += chunk.len() as u64;
                    if received > total {
                        break Err(Error::Integrity("the server sent more data than the catalog lists for this file".into()));
                    }
                    if let Err(e) = file.write_all(&chunk).await {
                        break Err(e.into());
                    }
                    if last_event.elapsed().as_millis() >= 250 {
                        last_event = Instant::now();
                        let bps = ((received - start_bytes) as f64 / started.elapsed().as_secs_f64().max(0.001)) as u64;
                        self.publish(DownloadProgress { model_id: model.id.clone(), state: DownloadState::Downloading, received, total, bytes_per_sec: bps, message: None });
                    }
                };
                let _ = file.flush().await;
                drop(file);
                self.egress.finish(log_id, status.as_u16(), received - start_bytes);
                if let Err(e) = outcome {
                    if matches!(e, Error::Integrity(_)) {
                        let _ = tokio::fs::remove_file(&part).await;
                    }
                    return Err(e);
                }
                if received != total {
                    return Err(Error::Net(format!("the download ended early ({received} of {total} bytes); it will resume where it stopped")));
                }
            }
            self.publish(DownloadProgress { model_id: model.id.clone(), state: DownloadState::Verifying, received: total, total, bytes_per_sec: 0, message: None });
            let p = part.clone();
            let digest = tokio::task::spawn_blocking(move || crate::util::sha256_file(&p)).await.map_err(Error::other)??;
            if !digest.eq_ignore_ascii_case(&model.file.sha256) {
                let _ = tokio::fs::remove_file(&part).await;
                return Err(Error::Integrity(format!("{} does not match the catalog's SHA-256 and was deleted", model.file.name)));
            }
            tokio::fs::rename(&part, &final_path).await?;
        } else {
            // A finished file is already here (for example after reinstalling): verify it again.
            let p = final_path.clone();
            let digest = tokio::task::spawn_blocking(move || crate::util::sha256_file(&p)).await.map_err(Error::other)??;
            if !digest.eq_ignore_ascii_case(&model.file.sha256) {
                let _ = tokio::fs::remove_file(&final_path).await;
                return Err(Error::Integrity(format!("{} on disk did not match the catalog and was deleted; start the download again", model.file.name)));
            }
        }
        let installed = InstalledModel {
            id: model.id.clone(),
            path: final_path.to_string_lossy().into_owned(),
            bytes: total as i64,
            sha256: model.file.sha256.clone(),
            source: "catalog".into(),
            verified: true,
            meta: serde_json::json!({}),
            installed_at: now_ms(),
        };
        self.store.upsert_model(&installed)?;
        Ok(installed)
    }

    /// Register a GGUF file the user already has. The file is used in place, not copied.
    ///
    /// If its SHA-256 matches a catalog entry it is installed as that verified model (this is
    /// how a model can be side-loaded on a machine that is never online). Otherwise it becomes
    /// an "imported" model, described by its own metadata and marked as not verified.
    pub async fn import(&self, path: &Path) -> Result<InstalledModel> {
        let path = path.canonicalize().map_err(|_| Error::NotFound(format!("{} does not exist", path.display())))?;
        let p = path.clone();
        let (info, digest, bytes) = tokio::task::spawn_blocking(move || -> Result<_> {
            let info = crate::gguf::read_info(&p)?;
            let bytes = std::fs::metadata(&p)?.len();
            Ok((info, crate::util::sha256_file(&p)?, bytes))
        })
        .await
        .map_err(Error::other)??;
        let installed = match Catalog::builtin().by_sha256(&digest) {
            Some(m) => InstalledModel { id: m.id.clone(), path: path.to_string_lossy().into_owned(), bytes: bytes as i64, sha256: digest, source: "catalog".into(), verified: true, meta: serde_json::json!({}), installed_at: now_ms() },
            None => {
                if !info.has_chat_template {
                    return Err(Error::Invalid("This GGUF has no chat template, so it cannot be used as a chat model.".into()));
                }
                InstalledModel {
                    id: format!("import-{}", &digest[..12]),
                    path: path.to_string_lossy().into_owned(),
                    bytes: bytes as i64,
                    sha256: digest,
                    source: "import".into(),
                    verified: false,
                    meta: serde_json::to_value(&info)?,
                    installed_at: now_ms(),
                }
            }
        };
        self.store.upsert_model(&installed)?;
        Ok(installed)
    }

    /// Uninstall a model. Files inside Waystone's own models folder are deleted; an imported
    /// file that lives elsewhere is only forgotten, never deleted.
    pub async fn remove(&self, model_id: &str) -> Result<()> {
        self.cancel(model_id);
        if let Some(m) = self.store.get_model(model_id)? {
            let path = PathBuf::from(&m.path);
            if path.starts_with(&self.models_dir) {
                let _ = tokio::fs::remove_file(&path).await;
                if let Some(dir) = path.parent() {
                    let _ = tokio::fs::remove_dir(dir).await;
                }
            }
        }
        let part_dir = self.models_dir.join(model_id);
        if part_dir.starts_with(&self.models_dir) && tokio::fs::try_exists(&part_dir).await.unwrap_or(false) {
            let _ = tokio::fs::remove_dir_all(&part_dir).await;
        }
        self.store.remove_model(model_id)?;
        self.jobs.lock().unwrap().remove(model_id);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::{CatalogFile, Role, Tier};
    use crate::net::HostPolicy;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// A tiny HTTP/1.1 file server with Range support, for exercising real transfers.
    struct TestServer {
        port: u16,
        requests: Arc<AtomicUsize>,
        ranges: Arc<Mutex<Vec<Option<u64>>>>,
    }

    async fn serve(body: Vec<u8>, cut_after: Option<usize>) -> TestServer {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let requests = Arc::new(AtomicUsize::new(0));
        let ranges = Arc::new(Mutex::new(Vec::new()));
        let (rq, rg) = (requests.clone(), ranges.clone());
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else { break };
                let n = rq.fetch_add(1, Ordering::SeqCst);
                let body = body.clone();
                let rg = rg.clone();
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 4096];
                    let read = sock.read(&mut buf).await.unwrap_or(0);
                    let head = String::from_utf8_lossy(&buf[..read]).to_lowercase();
                    let from = head.lines().find_map(|l| l.strip_prefix("range: bytes=")).and_then(|r| r.trim_end_matches('-').trim().parse::<u64>().ok());
                    rg.lock().unwrap().push(from);
                    let start = from.unwrap_or(0) as usize;
                    let slice = &body[start.min(body.len())..];
                    let status = if from.is_some() { "206 Partial Content" } else { "200 OK" };
                    let header = format!("HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", slice.len());
                    let _ = sock.write_all(header.as_bytes()).await;
                    // The first connection can be cut short to simulate a dropped download.
                    let send = match cut_after {
                        Some(k) if n == 0 => &slice[..k.min(slice.len())],
                        _ => slice,
                    };
                    let _ = sock.write_all(send).await;
                    let _ = sock.shutdown().await;
                });
            }
        });
        TestServer { port, requests, ranges }
    }

    fn model(id: &str, body: &[u8]) -> CatalogModel {
        CatalogModel {
            id: id.into(),
            tier: Tier::Pebble,
            role: Role::Chat,
            name: "Test".into(),
            base: "t/t".into(),
            publisher: "t".into(),
            packager: "t".into(),
            license: "Apache-2.0".into(),
            params_b: 0.1,
            active_params_b: None,
            quant: "Q4".into(),
            architecture: "t".into(),
            context_max: 4096,
            default_ctx: 2048,
            kv_bytes_per_token: 0,
            capabilities: vec![],
            file: CatalogFile { repo: "t/t".into(), revision: "0".repeat(40), name: "model.gguf".into(), bytes: body.len() as u64, sha256: crate::util::sha256_hex(body) },
            speed_factor: 1.0,
            measured_here: false,
            summary: String::new(),
            reasoning: Default::default(),
            sampling: None,
            variant: None,
        }
    }

    fn setup(dir: &Path) -> (Arc<Downloader>, Arc<Store>, Arc<AtomicBool>) {
        let store = Arc::new(Store::in_memory().unwrap());
        let offline = Arc::new(AtomicBool::new(false));
        let egress = Arc::new(Egress::new(store.clone(), offline.clone(), HostPolicy::loopback_for_tests()).unwrap());
        (Downloader::new(egress, store.clone(), dir.to_path_buf()), store, offline)
    }

    fn body(n: usize) -> Vec<u8> {
        (0..n).map(|i| (i * 31 % 251) as u8).collect()
    }

    #[tokio::test]
    async fn downloads_verifies_and_registers() {
        let dir = tempfile::tempdir().unwrap();
        let data = body(300_000);
        let srv = serve(data.clone(), None).await;
        let (dl, store, _) = setup(dir.path());
        let m = model("t1", &data);
        let installed = dl.run(&m, &format!("http://127.0.0.1:{}/model.gguf", srv.port), &CancellationToken::new()).await.unwrap();
        assert!(installed.verified);
        assert_eq!(std::fs::read(&installed.path).unwrap(), data);
        assert!(!Path::new(&installed.path).with_extension("gguf.part").exists());
        assert_eq!(store.list_models().unwrap().len(), 1);
        let log = store.list_egress(5).unwrap();
        assert_eq!((log[0].allowed, log[0].status, log[0].bytes_received), (true, Some(200), 300_000));
        // Running again re-verifies the file on disk without another request.
        dl.run(&m, &format!("http://127.0.0.1:{}/model.gguf", srv.port), &CancellationToken::new()).await.unwrap();
        assert_eq!(srv.requests.load(Ordering::SeqCst), 1);
        dl.remove("t1").await.unwrap();
        assert!(!Path::new(&installed.path).exists());
        assert!(store.list_models().unwrap().is_empty());
    }

    #[tokio::test]
    async fn resumes_an_interrupted_download_with_a_range_request() {
        let dir = tempfile::tempdir().unwrap();
        let data = body(400_000);
        let srv = serve(data.clone(), Some(150_000)).await;
        let (dl, _, _) = setup(dir.path());
        let m = model("t2", &data);
        let url = format!("http://127.0.0.1:{}/model.gguf", srv.port);
        let first = dl.run(&m, &url, &CancellationToken::new()).await;
        assert!(matches!(first, Err(Error::Net(_))), "{first:?}");
        let part = dir.path().join("t2").join("model.gguf.part");
        let kept = std::fs::metadata(&part).unwrap().len();
        assert!(kept > 0 && kept < 400_000, "the partial file is kept for resuming ({kept})");
        let installed = dl.run(&m, &url, &CancellationToken::new()).await.unwrap();
        assert_eq!(std::fs::read(&installed.path).unwrap(), data);
        assert_eq!(*srv.ranges.lock().unwrap(), vec![None, Some(kept)], "the second request must resume, not restart");
    }

    #[tokio::test]
    async fn rejects_and_deletes_a_file_with_the_wrong_hash() {
        let dir = tempfile::tempdir().unwrap();
        let data = body(100_000);
        let mut tampered = data.clone();
        tampered[5000] ^= 0xff;
        let srv = serve(tampered, None).await;
        let (dl, store, _) = setup(dir.path());
        let m = model("t3", &data);
        let err = dl.run(&m, &format!("http://127.0.0.1:{}/model.gguf", srv.port), &CancellationToken::new()).await.err().unwrap();
        assert!(matches!(err, Error::Integrity(_)), "{err}");
        assert!(std::fs::read_dir(dir.path().join("t3")).unwrap().next().is_none(), "nothing may be left on disk");
        assert!(store.list_models().unwrap().is_empty());

        // A server that sends more than the catalog size is cut off.
        let srv = serve(body(200_000), None).await;
        let err = dl.run(&m, &format!("http://127.0.0.1:{}/model.gguf", srv.port), &CancellationToken::new()).await.err().unwrap();
        assert!(matches!(err, Error::Integrity(_)), "{err}");
    }

    #[tokio::test]
    async fn background_download_reports_progress_and_can_be_cancelled_or_blocked() {
        let dir = tempfile::tempdir().unwrap();
        let data = body(200_000);
        let srv = serve(data.clone(), None).await;
        let (dl, _, offline) = setup(dir.path());
        let m = model("t4", &data);
        let mut events = dl.subscribe();
        dl.start(&m, format!("http://127.0.0.1:{}/model.gguf", srv.port)).unwrap();
        let mut states = Vec::new();
        while let Ok(Ok(p)) = tokio::time::timeout(std::time::Duration::from_secs(10), events.recv()).await {
            states.push(p.state);
            if matches!(p.state, DownloadState::Done | DownloadState::Failed) {
                break;
            }
        }
        assert_eq!(states.last(), Some(&DownloadState::Done), "{states:?}");
        assert!(states.contains(&DownloadState::Verifying));
        assert_eq!(dl.progress()[0].state, DownloadState::Done);

        offline.store(true, Ordering::SeqCst);
        assert!(matches!(dl.start(&model("t5", &data), "http://127.0.0.1:1/x".into()), Err(Error::Offline(_))));
    }

    #[tokio::test]
    async fn import_rejects_non_models_and_never_deletes_user_files() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let (dl, store, _) = setup(dir.path());
        let junk = outside.path().join("notes.gguf");
        std::fs::write(&junk, b"definitely not a model").unwrap();
        assert!(matches!(dl.import(&junk).await, Err(Error::Invalid(_))));
        assert!(matches!(dl.import(Path::new("/nonexistent.gguf")).await, Err(Error::NotFound(_))));
        // Register a fake imported model that lives outside the models folder, then remove it.
        store.upsert_model(&InstalledModel { id: "import-abc".into(), path: junk.to_string_lossy().into_owned(), bytes: 1, sha256: "x".into(), source: "import".into(), verified: false, meta: serde_json::json!({}), installed_at: 0 }).unwrap();
        dl.remove("import-abc").await.unwrap();
        assert!(junk.exists(), "an imported file outside Waystone's folder must not be deleted");
        assert!(store.list_models().unwrap().is_empty());
    }
}
