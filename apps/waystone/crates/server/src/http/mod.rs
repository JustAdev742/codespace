//! The loopback HTTP server.
//!
//! Three rules protect it from other software on the device and from web pages:
//!
//! 1. It listens on 127.0.0.1 only.
//! 2. Every `/api` and `/v1` request must carry the session token, which is handed to the
//!    interface in the URL fragment (never sent to a server, never logged) and to nobody else.
//! 3. Requests must be addressed to the server by its loopback name and, when they come from
//!    a browser, from the interface's own origin. That stops DNS rebinding and cross-site
//!    requests even if a token were to leak.

pub mod api;
pub mod assets;
pub mod openai;

use axum::extract::{FromRequest, Request, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::{Json, Router};
use serde::de::DeserializeOwned;
use serde_json::json;
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;
use waystone_core::Error;
use waystone_core::app::App;

#[derive(Clone)]
pub struct ServerState {
    pub app: Arc<App>,
    token: Arc<str>,
    port: u16,
    /// Cancelled when the server is told to stop: endless streams end on it.
    pub stop: CancellationToken,
}

impl ServerState {
    fn is_own_host(&self, host: &str) -> bool {
        let port = self.port;
        host == format!("127.0.0.1:{port}") || host == format!("localhost:{port}") || host == format!("[::1]:{port}")
    }

    fn is_own_origin(&self, origin: &str) -> bool {
        let port = self.port;
        origin == format!("http://127.0.0.1:{port}") || origin == format!("http://localhost:{port}") || origin == format!("http://[::1]:{port}")
    }
}

/// An error from the core, rendered as `{"error": {"code", "message"}}` with a fitting status.
pub struct ApiError(pub Error);

impl From<Error> for ApiError {
    fn from(e: Error) -> Self {
        ApiError(e)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = match &self.0 {
            Error::NotFound(_) => StatusCode::NOT_FOUND,
            Error::Invalid(_) => StatusCode::BAD_REQUEST,
            Error::Denied(_) => StatusCode::FORBIDDEN,
            Error::Offline(_) | Error::Cancelled => StatusCode::CONFLICT,
            Error::Integrity(_) => StatusCode::UNPROCESSABLE_ENTITY,
            Error::Memory(_) => StatusCode::SERVICE_UNAVAILABLE,
            Error::Engine(_) | Error::Net(_) => StatusCode::BAD_GATEWAY,
            Error::Db(_) | Error::Io(_) | Error::Json(_) | Error::Other(_) => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (status, Json(json!({"error": {"code": self.0.code(), "message": self.0.to_string()}}))).into_response()
    }
}

pub type ApiResult<T> = Result<T, ApiError>;

/// JSON body extractor whose failures use the same error shape as everything else.
pub struct ApiJson<T>(pub T);

impl<S, T> FromRequest<S> for ApiJson<T>
where
    T: DeserializeOwned,
    S: Send + Sync,
{
    type Rejection = ApiError;

    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        match Json::<T>::from_request(req, state).await {
            Ok(Json(value)) => Ok(ApiJson(value)),
            Err(e) => Err(ApiError(Error::Invalid(format!("The request could not be read: {}", e.body_text())))),
        }
    }
}

fn reject(status: StatusCode, code: &str, message: &str) -> Response {
    (status, Json(json!({"error": {"code": code, "message": message}}))).into_response()
}

/// Compare without leaking, through timing, how much of the token matched.
fn same_token(given: &[u8], expected: &[u8]) -> bool {
    if given.len() != expected.len() {
        return false;
    }
    given.iter().zip(expected).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
}

async fn guard(State(state): State<ServerState>, req: Request, next: Next) -> Response {
    let headers = req.headers();
    let host_ok = headers.get(header::HOST).and_then(|h| h.to_str().ok()).is_some_and(|h| state.is_own_host(h));
    if !host_ok {
        return reject(StatusCode::FORBIDDEN, "denied", "This server only answers requests addressed to it on this device.");
    }
    if let Some(origin) = headers.get(header::ORIGIN) {
        if !origin.to_str().is_ok_and(|o| state.is_own_origin(o)) {
            return reject(StatusCode::FORBIDDEN, "denied", "Requests from other sites are not accepted.");
        }
    }
    if headers.get("sec-fetch-site").and_then(|v| v.to_str().ok()).is_some_and(|v| v == "cross-site") {
        return reject(StatusCode::FORBIDDEN, "denied", "Requests from other sites are not accepted.");
    }
    let path = req.uri().path();
    let protected = path.starts_with("/api/") || path.starts_with("/v1/") || path == "/api" || path == "/v1";
    if protected {
        let given = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer "));
        if !given.is_some_and(|g| same_token(g.as_bytes(), state.token.as_bytes())) {
            return reject(StatusCode::UNAUTHORIZED, "unauthorized", "The session token is missing or wrong. Open Waystone from the link it printed at start-up.");
        }
    }
    let mut response = next.run(req).await;
    let headers = response.headers_mut();
    headers.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    headers.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    headers.insert("x-frame-options", HeaderValue::from_static("DENY"));
    if protected {
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    response
}

pub fn router(app: Arc<App>, token: &str, port: u16, stop: CancellationToken) -> Router {
    let state = ServerState { app, token: Arc::from(token), port, stop };
    Router::new().nest("/api", api::routes()).nest("/v1", openai::routes()).fallback(assets::serve).layer(middleware::from_fn_with_state(state.clone(), guard)).with_state(state)
}

/// Bind the loopback address. Port 0 picks a free port.
pub async fn bind(port: u16) -> std::io::Result<(TcpListener, u16)> {
    let listener = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port))).await?;
    let port = listener.local_addr()?.port();
    Ok((listener, port))
}

/// How long requests still open when the stop signal comes may take to finish.
const STOP_GRACE: Duration = Duration::from_secs(5);

/// Serve until `shutdown` resolves. Event streams end at once; any other request still open
/// gets `STOP_GRACE` to finish. A graceful shutdown alone would wait for every connection, and
/// an open browser tab's event stream never ends by itself.
pub async fn serve(app: Arc<App>, listener: TcpListener, token: &str, shutdown: impl Future<Output = ()> + Send + 'static) -> std::io::Result<()> {
    let port = listener.local_addr()?.port();
    let stop = CancellationToken::new();
    let signal = {
        let stop = stop.clone();
        async move {
            shutdown.await;
            stop.cancel();
        }
    };
    let server = axum::serve(listener, router(app, token, port, stop.clone())).with_graceful_shutdown(signal);
    let deadline = async move {
        stop.cancelled().await;
        tokio::time::sleep(STOP_GRACE).await;
    };
    tokio::select! {
        result = async move { server.await } => result,
        () = deadline => {
            tracing::warn!("requests were still open {} s after the stop signal; stopping anyway", STOP_GRACE.as_secs());
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn stopping_does_not_wait_for_an_open_event_stream() {
        use waystone_core::app::AppConfig;
        let dir = tempfile::tempdir().unwrap();
        let app = App::open(AppConfig::new(dir.path())).await.unwrap();
        let (listener, port) = bind(0).await.unwrap();
        let token = "stop-test-token-0123456789";
        let (tx, rx) = tokio::sync::oneshot::channel::<()>();
        let server = tokio::spawn(serve(app, listener, token, async move {
            let _ = rx.await;
        }));
        // A browser tab keeps this stream open for as long as it is open.
        let events = reqwest::Client::new().get(format!("http://127.0.0.1:{port}/api/events")).bearer_auth(token).send().await.unwrap();
        assert!(events.status().is_success(), "{}", events.status());
        tx.send(()).unwrap();
        let stopped = tokio::time::timeout(Duration::from_secs(3), server).await;
        assert!(stopped.is_ok(), "the server was still waiting for the event stream 3 s after the stop signal");
        drop(events);
    }

    #[test]
    fn tokens_are_compared_in_full() {
        assert!(same_token(b"abc123", b"abc123"));
        assert!(!same_token(b"abc124", b"abc123"));
        assert!(!same_token(b"abc12", b"abc123"));
        assert!(!same_token(b"", b"abc123"));
    }
}
