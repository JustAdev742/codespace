//! Print the metadata Waystone reads from a GGUF file: `cargo run --example gguf_info -- <file>...`
fn main() {
    for path in std::env::args().skip(1) {
        match waystone_core::gguf::read_info(std::path::Path::new(&path)) {
            Ok(info) => println!("{}", serde_json::to_string(&info).unwrap()),
            Err(e) => eprintln!("{path}: {e}"),
        }
    }
}
