//! The egress gate: the only place in Waystone that talks to the outside world.
//!
//! Chatting, routing, retrieval and tools never touch the network. The one feature that does is
//! model download, and it goes through this gate, which enforces three rules:
//!
//!   1. Offline mode blocks everything.
//!   2. Only allow-listed hosts are contacted, over HTTPS, including after redirects.
//!   3. Every attempt, allowed or blocked, is written to a ledger the user can read.
//!
//! Requests carry no cookies, account or device identifier; the User-Agent is just "Waystone".
//! (Traffic to the local model engine is loopback-only and uses its own client; see `engine`.)

use crate::error::{Error, Result};
use crate::store::Store;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

#[derive(Debug, Clone)]
pub struct HostPolicy {
    exact: Vec<String>,
    suffixes: Vec<String>,
    /// Tests only: also allow plain HTTP to 127.0.0.1.
    allow_loopback_http: bool,
}

impl HostPolicy {
    /// Hugging Face and the CDN hosts its downloads redirect to.
    pub fn production() -> Self {
        HostPolicy { exact: vec!["huggingface.co".into()], suffixes: vec![".huggingface.co".into(), ".hf.co".into()], allow_loopback_http: false }
    }

    #[cfg(any(test, feature = "test-util"))]
    pub fn loopback_for_tests() -> Self {
        HostPolicy { exact: Vec::new(), suffixes: Vec::new(), allow_loopback_http: true }
    }

    pub fn allows(&self, url: &reqwest::Url) -> bool {
        let Some(host) = url.host_str() else { return false };
        let host = host.to_ascii_lowercase();
        if self.allow_loopback_http && host == "127.0.0.1" {
            return true;
        }
        if url.scheme() != "https" {
            return false;
        }
        self.exact.iter().any(|h| *h == host) || self.suffixes.iter().any(|s| host.ends_with(s.as_str()))
    }
}

pub struct Egress {
    store: Arc<Store>,
    offline: Arc<AtomicBool>,
    policy: HostPolicy,
    client: reqwest::Client,
}

impl Egress {
    pub fn new(store: Arc<Store>, offline: Arc<AtomicBool>, policy: HostPolicy) -> Result<Egress> {
        crate::util::init_tls();
        let redirect_policy = policy.clone();
        let client = reqwest::Client::builder()
            .user_agent("Waystone")
            .connect_timeout(Duration::from_secs(20))
            .read_timeout(Duration::from_secs(60))
            .redirect(reqwest::redirect::Policy::custom(move |attempt| {
                if attempt.previous().len() >= 5 {
                    attempt.error("too many redirects")
                } else if redirect_policy.allows(attempt.url()) {
                    attempt.follow()
                } else {
                    attempt.error("redirect to a host outside Waystone's allow-list")
                }
            }))
            .build()
            .map_err(|e| Error::Net(e.to_string()))?;
        Ok(Egress { store, offline, policy, client })
    }

    pub fn is_offline(&self) -> bool {
        self.offline.load(Ordering::SeqCst)
    }

    /// GET `url`, optionally resuming from a byte offset. Returns the response and the ledger
    /// entry id; call [`Egress::finish`] with what was received.
    pub async fn get(&self, purpose: &str, url: &str, range_from: Option<u64>) -> Result<(reqwest::Response, i64)> {
        let parsed = reqwest::Url::parse(url).map_err(|_| Error::Invalid("The download address is not valid.".into()))?;
        let host = parsed.host_str().unwrap_or("").to_string();
        if self.is_offline() {
            self.store.log_egress(purpose, &host, parsed.path(), false)?;
            return Err(Error::Offline(purpose.to_string()));
        }
        if !self.policy.allows(&parsed) {
            self.store.log_egress(purpose, &host, parsed.path(), false)?;
            return Err(Error::Denied(format!("{host} is not on Waystone's list of download hosts")));
        }
        let id = self.store.log_egress(purpose, &host, parsed.path(), true)?;
        let mut req = self.client.get(parsed);
        if let Some(from) = range_from.filter(|f| *f > 0) {
            req = req.header(reqwest::header::RANGE, format!("bytes={from}-"));
        }
        match req.send().await {
            Ok(resp) => Ok((resp, id)),
            Err(e) => {
                let _ = self.store.finish_egress(id, None, 0);
                Err(Error::Net(describe(e)))
            }
        }
    }

    pub fn finish(&self, id: i64, status: u16, bytes_received: u64) {
        let _ = self.store.finish_egress(id, Some(status), bytes_received);
    }
}

fn describe(e: reqwest::Error) -> String {
    if e.is_timeout() {
        "the connection timed out".into()
    } else if e.is_connect() {
        "could not connect (are you online?)".into()
    } else if e.is_redirect() {
        "the server redirected to a host that is not allowed".into()
    } else {
        // Strip the URL: error text is shown to the user and written to logs.
        e.without_url().to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> reqwest::Url {
        reqwest::Url::parse(s).unwrap()
    }

    #[test]
    fn production_policy_allows_only_hugging_face_over_https() {
        let p = HostPolicy::production();
        assert!(p.allows(&url("https://huggingface.co/a/b/resolve/main/x.gguf")));
        assert!(p.allows(&url("https://us.aws.cdn.hf.co/blob")));
        assert!(p.allows(&url("https://cas-bridge.xethub.hf.co/x")));
        assert!(!p.allows(&url("http://huggingface.co/x")), "plain HTTP is refused");
        assert!(!p.allows(&url("https://huggingface.co.evil.example/x")));
        assert!(!p.allows(&url("https://evilhf.co/x")));
        assert!(!p.allows(&url("https://example.com/x")));
        assert!(!p.allows(&url("http://127.0.0.1:8080/x")));
        assert!(!p.allows(&url("file:///etc/passwd")));
    }

    #[tokio::test]
    async fn offline_mode_blocks_and_records_the_attempt() {
        let store = Arc::new(Store::in_memory().unwrap());
        let offline = Arc::new(AtomicBool::new(true));
        let egress = Egress::new(store.clone(), offline.clone(), HostPolicy::production()).unwrap();
        let err = egress.get("model download", "https://huggingface.co/x/y.gguf", None).await.err().unwrap();
        assert!(matches!(err, Error::Offline(_)));
        offline.store(false, Ordering::SeqCst);
        let err = egress.get("model download", "https://example.com/y.gguf", None).await.err().unwrap();
        assert!(matches!(err, Error::Denied(_)));
        let log = store.list_egress(10).unwrap();
        assert_eq!(log.len(), 2);
        assert!(log.iter().all(|e| !e.allowed), "blocked attempts are logged as blocked");
        assert_eq!(log[1].host, "huggingface.co");
    }
}
