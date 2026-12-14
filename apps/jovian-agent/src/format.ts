/** Letters and digits only, lower-cased: used to spot a header line however it is styled. */
function bare(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * Puts the header on the first line of a message. If the text already starts
 * with the header (in any styling, e.g. the model added it itself), that line
 * is removed first so the header never appears twice.
 */
export function withHeader(header: string, body: string): string {
  const rest = stripHeader(header, body);
  return rest ? `${header}\n\n${rest}` : header;
}

/** Removes a leading header line (in any styling) and surrounding blank lines. */
export function stripHeader(header: string, text: string): string {
  const headerKey = bare(header);
  const lines = text.trim().split("\n");
  while (lines.length > 0 && (bare(lines[0]!) === headerKey || lines[0]!.trim() === "")) {
    lines.shift();
  }
  return lines.join("\n").trim();
}

/** True when a message starts with the header (what every outgoing message must do). */
export function hasHeader(header: string, text: string): boolean {
  return text.startsWith(header);
}

/**
 * Converts the Markdown a model sometimes writes into WhatsApp's own markup:
 * *bold*, _italic_, ~strike~, ```mono```, "- " bullets, "> " quotes.
 */
export function toWhatsApp(text: string): string {
  return (
    text
      .replace(/\r\n/g, "\n")
      // **bold** / __bold__ -> *bold*
      .replace(/\*\*(.+?)\*\*/g, "*$1*")
      .replace(/__(.+?)__/g, "*$1*")
      // # Heading -> *Heading*
      .replace(/^#{1,6}\s+(.+?)\s*#*\s*$/gm, "*$1*")
      // [label](https://url) -> label: https://url
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, label: string, url: string) =>
        label === url ? url : `${label}: ${url}`,
      )
      // "* item" bullets -> "- item" so they are never read as bold
      .replace(/^(\s*)\*\s+(?=\S)/gm, "$1- ")
      // ~~strike~~ -> ~strike~
      .replace(/~~(.+?)~~/g, "~$1~")
      // horizontal rules mean nothing in WhatsApp
      .replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}
