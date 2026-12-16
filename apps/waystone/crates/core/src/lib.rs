//! Waystone core.
//!
//! A local-first AI runtime: hardware probing, a verified model catalog, supervised inference
//! engines, verification-first routing, retrieval, storage and sandboxed tools. The crate has no
//! user interface and no network server; `waystone` (the server crate) and the app shells sit on
//! top of it.

pub mod app;
pub mod assay;
pub mod catalog;
pub mod context;
pub mod download;
pub mod engine;
pub mod error;
pub mod gguf;
pub mod hardware;
pub mod ingest;
pub mod net;
pub mod retrieve;
pub mod route;
pub mod sandbox;
pub mod store;
pub mod turn;
pub mod util;
pub mod workspace;

pub use error::{Error, Result};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
