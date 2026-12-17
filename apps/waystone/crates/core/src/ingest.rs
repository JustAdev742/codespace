//! Turning files into searchable text.
//!
//! Text, Markdown, source code, HTML and PDFs with a text layer are supported. Everything is
//! processed on the device; a file's bytes never leave it. Scanned PDFs and images need OCR,
//! which is an optional component on the roadmap, and are refused with a clear message rather
//! than silently indexed as nothing.

use crate::error::{Error, Result};

/// Largest file accepted for ingestion.
pub const MAX_FILE_BYTES: usize = 64 << 20;
/// Text beyond this many characters is not indexed (the document is marked as cut).
pub const MAX_TEXT_CHARS: usize = 3_000_000;

const TARGET: usize = 1100;
const HARD_MAX: usize = 1500;

#[derive(Debug, Clone, PartialEq)]
pub struct Extracted {
    /// pdf, html, markdown, code, data or text.
    pub kind: String,
    pub text: String,
    /// Something the user should know, e.g. that the text was cut.
    pub note: Option<String>,
}

const CODE_EXT: &[&str] = &[
    "py", "js", "jsx", "ts", "tsx", "rs", "java", "kt", "kts", "swift", "c", "h", "cc", "cpp", "hpp", "cs", "go", "rb", "php", "sh", "bash", "zsh", "ps1", "sql", "lua", "dart", "scala", "r", "m", "mm", "pl",
    "ex", "exs", "hs", "clj", "vue", "svelte", "css", "scss", "gradle", "cmake", "dockerfile", "makefile", "tf", "proto", "graphql", "ipynb", "uproject", "shader", "glsl", "hlsl",
];
const DATA_EXT: &[&str] = &["json", "jsonl", "yaml", "yml", "toml", "xml", "csv", "tsv", "ini", "cfg", "conf", "env", "properties", "lock"];

fn extension(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name).to_lowercase();
    match base.rsplit_once('.') {
        Some((_, ext)) => ext.to_string(),
        None => base,
    }
}

/// Is this a source or data file that the coding tools should treat as text?
pub fn is_code_name(name: &str) -> bool {
    let ext = extension(name);
    CODE_EXT.contains(&ext.as_str()) || DATA_EXT.contains(&ext.as_str())
}

fn decode_text(bytes: &[u8]) -> Result<String> {
    if bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF]) {
        let le = bytes[0] == 0xFF;
        let units: Vec<u16> = bytes[2..].chunks_exact(2).map(|b| if le { u16::from_le_bytes([b[0], b[1]]) } else { u16::from_be_bytes([b[0], b[1]]) }).collect();
        return String::from_utf16(&units).map_err(|_| Error::Invalid("This file is not readable text.".into()));
    }
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    if bytes.iter().take(8192).any(|b| *b == 0) {
        return Err(Error::Invalid("This looks like a binary file, which cannot be read as text.".into()));
    }
    match std::str::from_utf8(bytes) {
        Ok(s) => Ok(s.to_string()),
        Err(_) => {
            let lossy = String::from_utf8_lossy(bytes);
            let bad = lossy.chars().filter(|c| *c == '\u{FFFD}').count();
            if bad * 50 > lossy.chars().count().max(1) {
                Err(Error::Invalid("This file is not readable text.".into()))
            } else {
                Ok(lossy.into_owned())
            }
        }
    }
}

fn strip_html(html: &str) -> String {
    let mut out = String::with_capacity(html.len() / 2);
    // ASCII lower-casing keeps byte offsets identical to the original.
    let lower = html.to_ascii_lowercase();
    let bytes = html.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            // Skip script and style bodies entirely.
            for tag in ["script", "style", "noscript"] {
                if lower[i + 1..].starts_with(tag) {
                    if let Some(end) = lower[i..].find(&format!("</{tag}")) {
                        i += end;
                    }
                    break;
                }
            }
            let block = ["<p", "<br", "<div", "<li", "<h1", "<h2", "<h3", "<h4", "<tr", "</p", "</div", "</li", "</h", "</tr", "<table", "<section", "<article"].iter().any(|t| lower[i..].starts_with(t));
            match html[i..].find('>') {
                Some(end) => i += end + 1,
                None => break,
            }
            out.push(if block { '\n' } else { ' ' });
        } else {
            let ch = html[i..].chars().next().unwrap_or(' ');
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    let decoded = out.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&apos;", "'");
    // Collapse the whitespace that markup leaves behind.
    let mut text = String::with_capacity(decoded.len());
    let mut blank = 0;
    for line in decoded.lines() {
        let line = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if line.is_empty() {
            blank += 1;
            if blank == 1 {
                text.push('\n');
            }
        } else {
            blank = 0;
            text.push_str(&line);
            text.push('\n');
        }
    }
    text.trim().to_string()
}

fn pdf_text(bytes: &[u8]) -> Result<String> {
    // The PDF parser is third-party code fed with untrusted input: contain panics.
    let owned = bytes.to_vec();
    let result = std::panic::catch_unwind(move || pdf_extract::extract_text_from_mem(&owned));
    let unreadable = || Error::Invalid("No text could be read from this PDF. Scanned PDFs need OCR, which Waystone does not include yet.".into());
    match result {
        Ok(Ok(text)) if text.split_whitespace().count() >= 3 => Ok(text),
        _ => Err(unreadable()),
    }
}

/// Extract the text of a file from its name and bytes.
pub fn extract(name: &str, bytes: &[u8]) -> Result<Extracted> {
    if bytes.len() > MAX_FILE_BYTES {
        return Err(Error::Invalid(format!("This file is larger than {} MB, the most Waystone will read.", MAX_FILE_BYTES >> 20)));
    }
    let ext = extension(name);
    let (kind, text) = if ext == "pdf" || bytes.starts_with(b"%PDF-") {
        ("pdf", pdf_text(bytes)?)
    } else if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "heic" | "tiff") {
        return Err(Error::Invalid("Images cannot be read yet: image understanding is an optional component on the roadmap.".into()));
    } else if matches!(ext.as_str(), "docx" | "xlsx" | "pptx" | "odt" | "doc" | "xls" | "ppt" | "epub") {
        return Err(Error::Invalid("Office files cannot be read yet. Export the document as PDF or text and add that.".into()));
    } else if matches!(ext.as_str(), "html" | "htm" | "xhtml") {
        ("html", strip_html(&decode_text(bytes)?))
    } else {
        let text = decode_text(bytes)?;
        let kind = if matches!(ext.as_str(), "md" | "markdown" | "mdx" | "rst") {
            "markdown"
        } else if CODE_EXT.contains(&ext.as_str()) {
            "code"
        } else if DATA_EXT.contains(&ext.as_str()) {
            "data"
        } else {
            "text"
        };
        (kind, text)
    };
    let text = text.replace("\r\n", "\n").replace('\r', "\n").replace('\u{0}', "");
    let total = text.chars().count();
    if total == 0 || text.trim().is_empty() {
        return Err(Error::Invalid("This file contains no text.".into()));
    }
    if total > MAX_TEXT_CHARS {
        let cut: String = text.chars().take(MAX_TEXT_CHARS).collect();
        return Ok(Extracted { kind: kind.into(), text: cut, note: Some(format!("Only the first {} of {} characters were indexed.", MAX_TEXT_CHARS, total)) });
    }
    Ok(Extracted { kind: kind.into(), text, note: None })
}

fn is_heading(line: &str) -> Option<&str> {
    let t = line.trim();
    if t.starts_with('#') {
        let title = t.trim_start_matches('#').trim();
        if !title.is_empty() && title.len() < 120 {
            return Some(title);
        }
    }
    None
}

/// Split a long unit at sentence ends, then by force.
fn split_long(unit: &str, out: &mut Vec<String>) {
    let mut current = String::new();
    let flush = |cur: &mut String, out: &mut Vec<String>| {
        if !cur.trim().is_empty() {
            out.push(std::mem::take(cur));
        } else {
            cur.clear();
        }
    };
    let chars: Vec<char> = unit.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        current.push(chars[i]);
        let at_sentence_end = matches!(chars[i], '.' | '!' | '?' | '\n') && chars.get(i + 1).is_none_or(|c| c.is_whitespace());
        let len = current.chars().count();
        if (at_sentence_end && len >= TARGET * 2 / 3) || len >= HARD_MAX {
            flush(&mut current, out);
        }
        i += 1;
    }
    flush(&mut current, out);
}

/// Split text into retrieval chunks. Returns (character offset of the chunk, chunk text).
///
/// Prose is packed paragraph by paragraph; a chunk that does not start with a heading is
/// prefixed with the heading it sits under, so that a passage still says where it came from.
/// Code is packed by lines and broken at blank lines where possible.
pub fn chunk(text: &str, kind: &str) -> Vec<(usize, String)> {
    let is_code = kind == "code" || kind == "data";
    // Units with their character offsets.
    let mut units: Vec<(usize, String, Option<String>)> = Vec::new();
    let mut offset = 0usize;
    if is_code {
        let mut block = String::new();
        let mut block_start = 0usize;
        for line in text.split_inclusive('\n') {
            let n = line.chars().count();
            if block.is_empty() {
                block_start = offset;
            }
            block.push_str(line);
            let len = block.chars().count();
            if (line.trim().is_empty() && len >= TARGET / 2) || len >= TARGET {
                units.push((block_start, std::mem::take(&mut block), None));
            }
            offset += n;
        }
        if !block.trim().is_empty() {
            units.push((block_start, block, None));
        }
    } else {
        let mut para = String::new();
        let mut para_start = 0usize;
        let mut heading: Option<String> = None;
        let push_para = |para: &mut String, start: usize, heading: &Option<String>, units: &mut Vec<(usize, String, Option<String>)>| {
            if para.trim().is_empty() {
                para.clear();
                return;
            }
            let body = std::mem::take(para);
            if body.chars().count() > HARD_MAX {
                let mut pieces = Vec::new();
                split_long(&body, &mut pieces);
                let mut at = start;
                for piece in pieces {
                    let n = piece.chars().count();
                    units.push((at, piece, heading.clone()));
                    at += n;
                }
            } else {
                units.push((start, body, heading.clone()));
            }
        };
        for line in text.split_inclusive('\n') {
            let n = line.chars().count();
            if let Some(title) = is_heading(line) {
                push_para(&mut para, para_start, &heading, &mut units);
                heading = Some(title.to_string());
                para_start = offset;
                para.push_str(line);
            } else if line.trim().is_empty() {
                push_para(&mut para, para_start, &heading, &mut units);
            } else {
                if para.is_empty() {
                    para_start = offset;
                }
                para.push_str(line);
            }
            offset += n;
        }
        push_para(&mut para, para_start, &heading, &mut units);
    }

    // Pack units into chunks.
    let mut chunks: Vec<(usize, String)> = Vec::new();
    let mut current = String::new();
    let mut current_start = 0usize;
    let mut current_heading: Option<String> = None;
    let emit = |current: &mut String, start: usize, heading: &Option<String>, chunks: &mut Vec<(usize, String)>| {
        let body = current.trim_end().to_string();
        current.clear();
        if body.trim().is_empty() {
            return;
        }
        let text = match heading {
            Some(h) if !is_code && is_heading(body.lines().next().unwrap_or("")).is_none() => format!("(Section: {h})\n{body}"),
            _ => body,
        };
        chunks.push((start, text));
    };
    for (start, unit, heading) in units {
        let unit_len = unit.chars().count();
        let starts_section = !is_code && is_heading(unit.lines().next().unwrap_or("")).is_some();
        let len = current.chars().count();
        if !current.is_empty() && (len + unit_len > TARGET || (starts_section && len > 300)) {
            emit(&mut current, current_start, &current_heading, &mut chunks);
        }
        if current.is_empty() {
            current_start = start;
            current_heading = heading.clone();
        }
        current.push_str(&unit);
        if !is_code && !unit.ends_with('\n') {
            current.push('\n');
        }
        if !is_code {
            current.push('\n');
        }
    }
    emit(&mut current, current_start, &current_heading, &mut chunks);
    chunks
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_kinds_and_refusals() {
        assert_eq!(extract("notes.md", b"# Title\n\nHello").unwrap().kind, "markdown");
        assert_eq!(extract("src/main.rs", b"fn main() {}").unwrap().kind, "code");
        assert_eq!(extract("config.yaml", b"a: 1").unwrap().kind, "data");
        assert_eq!(extract("readme", b"plain words").unwrap().kind, "text");
        assert!(extract("photo.png", b"\x89PNG....").is_err());
        assert!(extract("report.docx", b"PK..").unwrap_err().to_string().contains("PDF or text"));
        assert!(extract("blob.bin", b"ab\x00cd").is_err());
        assert!(extract("empty.txt", b"   \n").is_err());
        assert!(extract("scan.pdf", b"%PDF-1.4 not really a pdf").unwrap_err().to_string().contains("OCR"));
        let utf16: Vec<u8> = [0xFF, 0xFE].into_iter().chain("héllo".encode_utf16().flat_map(|u| u.to_le_bytes())).collect();
        assert_eq!(extract("a.txt", &utf16).unwrap().text, "héllo");
        let html = extract("page.html", b"<html><head><style>p{color:red}</style><script>var x = '<p>';</script></head><body><h1>Title</h1><p>One &amp; two</p><p>Three</p></body></html>").unwrap();
        assert_eq!(html.kind, "html");
        assert_eq!(html.text, "Title\n\nOne & two\n\nThree");
    }

    #[test]
    fn prose_chunks_keep_their_section() {
        let mut doc = String::from("# Harbourline review\n\nIntro paragraph.\n\n## 1. Fleet\n\n");
        for i in 0..30 {
            doc.push_str(&format!("Paragraph {i} about the fleet. It has several sentences. They are not very long.\n\n"));
        }
        doc.push_str("## 2. Staffing\n\nStaffing grew by 4% in the quarter.\n");
        let chunks = chunk(&doc, "markdown");
        assert!(chunks.len() >= 3, "{}", chunks.len());
        assert!(chunks.iter().all(|(_, c)| c.chars().count() <= HARD_MAX + 80), "chunks stay near the target size");
        assert!(chunks[0].1.starts_with("# Harbourline review"));
        let later_fleet = chunks.iter().find(|(_, c)| c.contains("Paragraph 20")).unwrap();
        assert!(later_fleet.1.starts_with("(Section: 1. Fleet)"), "{}", later_fleet.1);
        let staffing = chunks.iter().find(|(_, c)| c.contains("Staffing grew")).unwrap();
        assert!(staffing.1.starts_with("## 2. Staffing"));
        // Offsets point into the original text and increase.
        assert!(chunks.windows(2).all(|w| w[0].0 < w[1].0));
        let (off, _) = staffing;
        assert!(doc.chars().skip(*off).collect::<String>().starts_with("## 2. Staffing"));
        // Nothing is lost.
        for i in 0..30 {
            assert!(chunks.iter().any(|(_, c)| c.contains(&format!("Paragraph {i} about"))));
        }
    }

    #[test]
    fn long_paragraphs_and_code_are_split() {
        let wall = "This sentence repeats without a break. ".repeat(200);
        let chunks = chunk(&wall, "text");
        assert!(chunks.len() > 4);
        assert!(chunks.iter().all(|(_, c)| c.chars().count() <= HARD_MAX + 8));
        let code: String = (0..300).map(|i| if i % 12 == 11 { "\n".to_string() } else { format!("    let value_{i} = compute({i});\n") }).collect();
        let chunks = chunk(&code, "code");
        assert!(chunks.len() > 5);
        assert!(chunks.iter().all(|(_, c)| !c.starts_with("(Section")));
        assert_eq!(chunks.iter().map(|(_, c)| c.matches("let value_").count()).sum::<usize>(), 275);
        assert_eq!(chunk("short", "text"), vec![(0, "short".to_string())]);
    }
}
