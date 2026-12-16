//! One error type for the core. Every variant carries a message that is safe to show to the user.

use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    NotFound(String),
    #[error("{0}")]
    Invalid(String),
    #[error("Offline mode is on, so Waystone did not contact the network ({0}).")]
    Offline(String),
    #[error("Not allowed: {0}")]
    Denied(String),
    #[error("Model engine: {0}")]
    Engine(String),
    #[error("Not enough memory: {0}")]
    Memory(String),
    #[error("Integrity check failed: {0}")]
    Integrity(String),
    #[error("Network: {0}")]
    Net(String),
    #[error("Cancelled")]
    Cancelled,
    #[error("Storage: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("File system: {0}")]
    Io(#[from] std::io::Error),
    #[error("Data format: {0}")]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Other(String),
}

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    /// Stable machine-readable code used by the HTTP API and the UI.
    pub fn code(&self) -> &'static str {
        match self {
            Error::NotFound(_) => "not_found",
            Error::Invalid(_) => "invalid",
            Error::Offline(_) => "offline",
            Error::Denied(_) => "denied",
            Error::Engine(_) => "engine",
            Error::Memory(_) => "memory",
            Error::Integrity(_) => "integrity",
            Error::Net(_) => "network",
            Error::Cancelled => "cancelled",
            Error::Db(_) => "storage",
            Error::Io(_) => "io",
            Error::Json(_) => "format",
            Error::Other(_) => "error",
        }
    }

    pub fn other(msg: impl std::fmt::Display) -> Self {
        Error::Other(msg.to_string())
    }
}

#[derive(Serialize)]
pub struct ErrorBody {
    pub code: &'static str,
    pub message: String,
}

impl From<&Error> for ErrorBody {
    fn from(e: &Error) -> Self {
        ErrorBody { code: e.code(), message: e.to_string() }
    }
}
