//! The interface is embedded from `ui/dist`. When it has not been built yet (a fresh clone,
//! or a core-only build), embed a page that says so instead of failing the build.

use std::path::Path;

fn main() {
    let dist = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ui/dist");
    println!("cargo:rerun-if-changed={}", dist.display());
    let index = dist.join("index.html");
    if !index.exists() {
        std::fs::create_dir_all(&dist).expect("create ui/dist");
        std::fs::write(
            &index,
            "<!doctype html><meta charset=\"utf-8\"><title>Waystone</title>\
             <body style=\"font:16px system-ui;max-width:36rem;margin:4rem auto;padding:0 1rem\">\
             <h1>Waystone is running</h1>\
             <p>The interface has not been built into this binary. Run <code>npm install &amp;&amp; npm run build</code> in <code>apps/waystone/ui</code> and build again.</p>\
             <p>The local API is available under <code>/api</code>.</p>",
        )
        .expect("write placeholder interface");
    }
}
