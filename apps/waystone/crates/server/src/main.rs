//! The `waystone` program: the local app server plus a few maintenance commands.

use anyhow::{Context, bail};
use clap::{Parser, Subcommand};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::mpsc::unbounded_channel;
use tokio_util::sync::CancellationToken;
use waystone_core::app::complete::CompletionRequest;
use waystone_core::app::{App, AppConfig, AppEvent, VERSION};
use waystone_core::catalog::{Fit, Role};
use waystone_core::download::DownloadState;
use waystone_core::engine::ChatMessage;
use waystone_core::route::{Mode, TaskKind};
use waystone_core::turn::TurnEvent;
use waystone_core::util::random_token;
use waystone_server::http;

#[derive(Parser)]
#[command(name = "waystone", version, about = "Waystone: a private AI workspace that runs on your own device")]
struct Cli {
    /// Folder for conversations, settings and models. Default: the per-user data folder, or WAYSTONE_DATA.
    #[arg(long, global = true)]
    data: Option<PathBuf>,
    /// Path to the llama-server engine binary. Default: found next to this program or on PATH.
    #[arg(long, global = true)]
    engine: Option<PathBuf>,
    #[command(subcommand)]
    command: Option<Command>,
}

#[derive(Subcommand)]
enum Command {
    /// Start Waystone on this device and print the address to open. This is the default.
    Serve {
        /// Port on 127.0.0.1. 0 picks a free one.
        #[arg(long, default_value_t = 0)]
        port: u16,
        /// Open the interface in the default browser.
        #[arg(long)]
        open: bool,
        /// Stop when standard input closes (used by the desktop shell that starts this program).
        #[arg(long)]
        exit_with_stdin: bool,
    },
    /// Show what Waystone found on this device: hardware, engine, sandbox, models.
    Doctor {
        #[arg(long)]
        json: bool,
    },
    /// List, install, import or remove models.
    Models {
        #[command(subcommand)]
        action: ModelAction,
    },
    /// Ask one question from the command line.
    Ask {
        text: String,
        /// speed, balanced or max.
        #[arg(long)]
        mode: Option<String>,
        /// Use this model instead of letting Waystone choose.
        #[arg(long)]
        model: Option<String>,
        /// Print the route card (which models and checks produced the answer) as JSON.
        #[arg(long)]
        route: bool,
    },
    /// Show how Waystone would handle a request, without running a model: what kind of task
    /// it sees, which models it considered, and the route it would take.
    Plan {
        text: String,
        /// speed, balanced or max.
        #[arg(long)]
        mode: Option<String>,
        /// Plan as if this model had been chosen by hand.
        #[arg(long)]
        model: Option<String>,
        #[arg(long)]
        json: bool,
    },
    /// Measure a model's speed and memory use on this device.
    Measure { id: String },
    /// Measure how well installed models do on each kind of task, so routing is based on
    /// evidence from this device. With no model named, every installed chat model is measured.
    Calibrate {
        ids: Vec<String>,
        /// Only these kinds of task, comma-separated (for example: code,debug). What was
        /// measured for the other kinds is kept.
        #[arg(long, value_delimiter = ',')]
        kinds: Vec<String>,
        /// Print the full report as JSON.
        #[arg(long)]
        json: bool,
    },
}

#[derive(Subcommand)]
enum ModelAction {
    /// Show the catalog and what is installed.
    List,
    /// Download a model from the catalog and verify it.
    Install { id: String },
    /// Use a GGUF file that is already on this device.
    Import { path: PathBuf },
    /// Remove an installed model.
    Remove { id: String },
}

/// Memory, in the binary gigabytes operating systems report.
fn gb(bytes: u64) -> String {
    format!("{:.1} GB", bytes as f64 / (1u64 << 30) as f64)
}

/// File and download sizes, in the decimal gigabytes the model hosts list.
fn file_gb(bytes: u64) -> String {
    format!("{:.2} GB", bytes as f64 / 1e9)
}

fn open_browser(url: &str) {
    let result = if cfg!(target_os = "macos") {
        std::process::Command::new("open").arg(url).spawn()
    } else if cfg!(target_os = "windows") {
        // An empty title argument keeps `start` from treating the URL as the window title.
        std::process::Command::new("cmd").args(["/C", "start", "", url]).spawn()
    } else {
        std::process::Command::new("xdg-open").arg(url).spawn()
    };
    if result.is_err() {
        eprintln!("Could not open a browser. Open the address above yourself.");
    }
}

async fn wait_for_stop(exit_with_stdin: bool) {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut s) => {
                s.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    let stdin_closed = async {
        if !exit_with_stdin {
            return std::future::pending::<()>().await;
        }
        use tokio::io::AsyncReadExt;
        let mut stdin = tokio::io::stdin();
        let mut buf = [0u8; 64];
        while matches!(stdin.read(&mut buf).await, Ok(n) if n > 0) {}
    };
    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
        _ = stdin_closed => {}
    }
}

async fn serve(app: Arc<App>, port: u16, open: bool, exit_with_stdin: bool) -> anyhow::Result<()> {
    // A token from the environment lets a wrapping shell agree on it in advance; otherwise a
    // fresh one is made for every run.
    let token = std::env::var("WAYSTONE_TOKEN").ok().filter(|t| t.len() >= 16).unwrap_or_else(random_token);
    let (listener, port) = http::bind(port).await.with_context(|| format!("could not listen on 127.0.0.1:{port}"))?;
    let url = format!("http://127.0.0.1:{port}/#token={token}");
    println!("Waystone {VERSION} is running. It listens on this device only (127.0.0.1).");
    println!();
    println!("  Open  {url}");
    println!();
    println!("The link contains this session's access token; treat it like a password. Ctrl+C stops Waystone.");
    if std::env::var_os("WAYSTONE_READY_JSON").is_some() {
        println!("{}", serde_json::json!({"event": "ready", "port": port, "token": token, "url": url}));
    }
    let status = app.status().await?;
    if !status.engine.found {
        eprintln!("Warning: the inference engine (llama-server) was not found, so models cannot run yet. Set WAYSTONE_LLAMA_SERVER or pass --engine.");
    }
    if open {
        open_browser(&url);
    }
    http::serve(app.clone(), listener, &token, wait_for_stop(exit_with_stdin)).await?;
    app.shutdown().await;
    Ok(())
}

async fn doctor(app: &App, as_json: bool) -> anyhow::Result<()> {
    let status = app.status().await?;
    if as_json {
        println!("{}", serde_json::to_string_pretty(&status)?);
        return Ok(());
    }
    let hw = &status.hardware;
    println!("Waystone {VERSION}");
    println!("  Device     {:?}: {} ({} cores, {}), {} of memory, {} free", hw.class, hw.cpu_brand, hw.physical_cores, hw.simd.join(" "), gb(hw.ram_total_mb << 20), gb(hw.ram_available_mb << 20));
    println!("  System     {} {} on {}", hw.os, hw.os_version, hw.arch);
    match hw.gpus.is_empty() {
        true => println!("  GPU        none usable by the engine (models run on the CPU)"),
        false => hw.gpus.iter().for_each(|g| println!("  GPU        {} ({} of {} free)", g.description, gb(g.free_mb << 20), gb(g.total_mb << 20))),
    }
    match &hw.battery {
        Some(b) => println!("  Power      battery at {}%{}", b.percent, if b.charging { ", charging" } else { "" }),
        None => println!("  Power      mains"),
    }
    if let Some(bw) = hw.mem_bandwidth_gibs {
        println!("  Memory     about {bw} GiB/s copy bandwidth (used to estimate model speed)");
    }
    match &status.engine.path {
        Some(p) => println!("  Engine     {} at {p}", status.engine.runtime),
        None => println!("  Engine     NOT FOUND: set WAYSTONE_LLAMA_SERVER or pass --engine"),
    }
    println!("  Sandbox    {}", status.sandbox.description);
    println!("  Network    {}", if status.offline { "offline mode: no requests are made" } else { "used only for model downloads you start" });
    println!("  Data       {}", status.data_dir);
    println!("  Models     {} installed{}; suggested tier for this device: {:?}", status.installed, if status.embeddings { " (+ embeddings)" } else { "" }, status.recommended_tier);
    Ok(())
}

async fn list_models(app: &App) -> anyhow::Result<()> {
    println!("{:<22} {:<18} {:>9}  {:<8} {:<9} {}", "ID", "NAME", "DOWNLOAD", "FIT", "SPEED", "STATE");
    for m in app.models().await? {
        let speed = match (m.assessment.est_tps, m.assessment.tps_is_measured) {
            // An embedding model reads text; it never writes, so it has no writing speed.
            _ if m.model.role != Role::Chat => "-".into(),
            (Some(t), true) => format!("{t:.1} t/s"),
            (Some(t), false) => format!("~{t:.0} t/s"),
            _ => "?".into(),
        };
        let state = match (m.installed, m.loaded.is_some(), m.recommended) {
            (true, true, _) => "installed, loaded",
            (true, false, _) => "installed",
            (false, _, true) => "suggested for this device",
            _ => "",
        };
        let fit = match m.assessment.fit {
            Fit::Good => "good",
            Fit::Tight => "tight",
            Fit::TooBig => "too big",
        };
        println!("{:<22} {:<18} {:>9}  {:<8} {:<9} {}", m.model.id, m.model.name, file_gb(m.model.file.bytes), fit, speed, state);
    }
    Ok(())
}

async fn install_model(app: &App, id: &str) -> anyhow::Result<()> {
    let mut events = app.subscribe();
    app.install(id)?;
    if app.model(id).await?.installed {
        println!("{id} is already installed.");
        return Ok(());
    }
    println!("Downloading {id} from huggingface.co…");
    loop {
        match events.recv().await {
            Ok(AppEvent::Download { progress }) if progress.model_id == id => match progress.state {
                DownloadState::Downloading => {
                    print!("\r  {} of {} ({}/s)    ", file_gb(progress.received), file_gb(progress.total), file_gb(progress.bytes_per_sec));
                    let _ = std::io::stdout().flush();
                }
                DownloadState::Verifying => print!("\r  verifying SHA-256…                         "),
                DownloadState::Done => {
                    println!("\r  installed and verified.                    ");
                    return Ok(());
                }
                DownloadState::Failed => bail!("download failed: {}", progress.message.unwrap_or_default()),
                DownloadState::Cancelled => bail!("download cancelled"),
            },
            Ok(_) => {}
            Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
            Err(_) => bail!("the download stopped unexpectedly"),
        }
    }
}

async fn ask(app: &App, text: String, mode: Option<String>, model: Option<String>, show_route: bool) -> anyhow::Result<()> {
    let mode = match mode {
        Some(m) => Some(Mode::parse(&m).context("the mode must be speed, balanced or max")?),
        None => None,
    };
    let (tx, mut rx) = unbounded_channel::<TurnEvent>();
    let printer = tokio::spawn(async move {
        let mut out = std::io::stdout();
        while let Some(event) = rx.recv().await {
            match event {
                TurnEvent::Loading { name, .. } => eprintln!("[loading {name}…]"),
                TurnEvent::Stage { name, strategy, attempt, .. } => eprintln!("[{name} · {strategy}{}]", if attempt > 0 { format!(" · attempt {}", attempt + 1) } else { String::new() }),
                TurnEvent::Text { text } => {
                    let _ = write!(out, "{text}");
                    let _ = out.flush();
                }
                TurnEvent::Reset { reason } => {
                    let _ = writeln!(out);
                    eprintln!("[draft withdrawn: {reason}]");
                }
                TurnEvent::Check { check } => eprintln!("[check {}: {} — {}]", check.name, if check.passed { "passed" } else { "failed" }, check.detail),
                TurnEvent::ToolCall { name, arguments } => eprintln!("[{name} {arguments}]"),
                _ => {}
            }
        }
        let _ = writeln!(out);
    });
    let request = CompletionRequest { messages: vec![ChatMessage::user(text)], mode, model, ..Default::default() };
    let result = app.complete(request, Some(tx), CancellationToken::new()).await;
    let _ = printer.await;
    let completion = result?;
    eprintln!("[{}]", completion.card.summary());
    if show_route {
        println!("{}", serde_json::to_string_pretty(&completion.card)?);
    }
    Ok(())
}

fn seconds_text(s: f64) -> String {
    if s < 90.0 { format!("{:.0} s", s.max(1.0)) } else { format!("{:.1} min", s / 60.0) }
}

async fn plan(app: &App, text: String, mode: Option<String>, model: Option<String>, json: bool) -> anyhow::Result<()> {
    let mode = match mode {
        Some(m) => Some(Mode::parse(&m).context("the mode must be speed, balanced or max")?),
        None => None,
    };
    let preview = app.preview(&text, mode, model.as_deref(), false).await?;
    if json {
        println!("{}", serde_json::to_string_pretty(&preview)?);
        return Ok(());
    }
    let c = &preview.classification;
    let p = &preview.plan;
    println!("Task     {} ({:?} difficulty)", c.kind.label(), c.difficulty);
    for signal in &c.signals {
        println!("         - {signal}");
    }
    println!("Mode     {}", p.mode.as_str());
    println!("Models considered");
    for m in &p.considered {
        let basis = if m.evidence > 0 { format!("{} calibration tasks", m.evidence) } else { "size estimate".to_string() };
        let state = match (m.chosen, m.fits) {
            (true, _) => "chosen",
            (false, true) => "",
            (false, false) => "does not fit",
        };
        println!("  {:<18} {:>3.0}% right ({basis}), about {:<8} {state}{}", m.name, m.p * 100.0, seconds_text(m.seconds), m.note.as_ref().map(|n| format!(" ({n})")).unwrap_or_default());
    }
    println!("Route");
    for (i, r) in p.rungs.iter().enumerate() {
        let think = if r.think_budget > 0 { format!(", up to {} reasoning tokens", r.think_budget) } else { String::new() };
        let repairs = match r.repairs {
            0 => String::new(),
            1 => ", one repair if a check fails".to_string(),
            n => format!(", {n} repairs if a check fails"),
        };
        println!("  {}. {} with the {} strategy{think}{repairs}", i + 1, r.name, r.strategy.as_str());
    }
    let q = &preview.checks;
    if q.detect > 0.0 {
        let basis = if q.wrong_seen + q.right_seen > 0 { format!("from {} wrong and {} right calibration answers", q.wrong_seen, q.right_seen) } else { "a built-in guess until calibration has run".to_string() };
        println!("Checks   catch about {:.0}% of wrong answers and reject about {:.0}% of right ones ({basis})", q.detect * 100.0, q.false_alarm * 100.0);
    } else {
        println!("Checks   none that can tell right from wrong for this kind of task");
    }
    println!("Expect   about {:.0}% chance of a right answer in roughly {}", p.expected_p * 100.0, seconds_text(p.expected_seconds));
    for note in &p.notes {
        println!("         {note}");
    }
    Ok(())
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();
    tracing_subscriber::fmt().with_env_filter(tracing_subscriber::EnvFilter::try_from_env("WAYSTONE_LOG").unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("warn"))).with_writer(std::io::stderr).init();

    let mut config = AppConfig::new(cli.data.unwrap_or_else(AppConfig::default_data_dir));
    config.engine_bin = cli.engine;
    let command = cli.command.unwrap_or(Command::Serve { port: 0, open: false, exit_with_stdin: false });
    // The bandwidth probe is only worth its 120 ms when model speeds will be estimated.
    config.measure_hardware = !matches!(command, Command::Ask { .. } | Command::Models { action: ModelAction::Remove { .. } | ModelAction::Import { .. } });
    let app = App::open(config).await.context("could not open Waystone's data folder")?;

    let result = match command {
        Command::Serve { port, open, exit_with_stdin } => serve(app.clone(), port, open, exit_with_stdin).await,
        Command::Doctor { json } => doctor(&app, json).await,
        Command::Models { action } => match action {
            ModelAction::List => list_models(&app).await,
            ModelAction::Install { id } => install_model(&app, &id).await,
            ModelAction::Import { path } => {
                let m = app.import_model(&path).await?;
                println!("Added {} as \"{}\"{}.", m.model.name, m.model.id, if m.verified { " (matches the catalog, verified)" } else { " (not in the catalog: unverified)" });
                Ok(())
            }
            ModelAction::Remove { id } => {
                app.remove_model(&id).await?;
                println!("Removed {id}.");
                Ok(())
            }
        },
        Command::Ask { text, mode, model, route } => ask(&app, text, mode, model, route).await,
        Command::Plan { text, mode, model, json } => plan(&app, text, mode, model, json).await,
        Command::Measure { id } => {
            let s = app.measure_speed(&id).await?;
            let memory = match (s.held_mb, s.rss_mb) {
                (Some(held), Some(rss)) if rss > held + 64 => {
                    format!("holds {} (resident {}, of which {} is cached model file the system can reclaim)", gb((held as u64) << 20), gb((rss as u64) << 20), gb(((rss - held) as u64) << 20))
                }
                (Some(held), _) => format!("holds {}", gb((held as u64) << 20)),
                (None, Some(rss)) => format!("{} resident", gb((rss as u64) << 20)),
                (None, None) => "memory not reported".into(),
            };
            println!("{id}: {:.1} tokens/s generating, {:.0} tokens/s reading, loaded in {:.1} s, {memory}, context {} tokens, {} threads", s.gen_tps, s.prompt_tps, s.load_ms as f64 / 1000.0, s.ctx, s.threads);
            Ok(())
        }
        Command::Calibrate { ids, kinds, json } => calibrate(&app, ids, kinds, json).await,
    };
    app.shutdown().await;
    result
}

async fn calibrate(app: &Arc<App>, ids: Vec<String>, kinds: Vec<String>, json: bool) -> anyhow::Result<()> {
    let kinds: Vec<TaskKind> = kinds.iter().map(|k| TaskKind::parse(k.trim()).with_context(|| format!("\"{k}\" is not a kind of task"))).collect::<anyhow::Result<_>>()?;
    let ids = if ids.is_empty() { app.chat_model_ids().await? } else { ids };
    if ids.is_empty() {
        anyhow::bail!("No model is installed yet. Install one with: waystone models install <id>");
    }
    let mut events = app.subscribe();
    let printer = tokio::spawn(async move {
        while let Ok(event) = events.recv().await {
            if let AppEvent::Calibration { model_id, done, total, state, message } = event {
                if state == "running" {
                    eprint!("\r{model_id}: {done}/{total} {:<28}", message.unwrap_or_default());
                    let _ = std::io::stderr().flush();
                }
            }
        }
    });
    let cancel = CancellationToken::new();
    let stopper = cancel.clone();
    tokio::spawn(async move {
        if tokio::signal::ctrl_c().await.is_ok() {
            stopper.cancel();
        }
    });
    let mut reports = Vec::new();
    for id in &ids {
        let report = app.calibrate(id, &kinds, cancel.clone()).await?;
        eprintln!("\r{:<70}", "");
        if !json {
            println!("{id}: {} of {} right in {:.0} s{}", report.right, report.done, report.seconds, if report.stopped { " (stopped early)" } else { "" });
            for k in &report.by_kind {
                let wrong = k.n - k.right;
                let confidence = match (k.floor, k.confidence_off) {
                    (_, true) => "   confidence check off for this model".to_string(),
                    (Some(floor), _) => format!("   confidence floor {floor}"),
                    _ => String::new(),
                };
                println!("  {:<10} {}/{} right   checks caught {}/{} wrong, rejected {}/{} right{confidence}", k.kind, k.right, k.n, k.caught, wrong, k.false_alarms, k.right);
            }
            if report.skipped > 0 {
                println!("  {} tasks could not be graded on this device and were left out", report.skipped);
            }
        }
        let stopped = report.stopped;
        reports.push(report);
        if stopped {
            break;
        }
    }
    printer.abort();
    if json {
        println!("{}", serde_json::to_string_pretty(&reports)?);
    }
    Ok(())
}
