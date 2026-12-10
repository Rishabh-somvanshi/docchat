import type { Block } from "./types.js";

export interface Chunk {
  ordinal: number;
  heading: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
}

export interface ChunkOptions {
  maxChars: number; // ~4 chars per token, so 3200 is about 800 tokens
  overlapChars: number;
}

const DEFAULTS: ChunkOptions = { maxChars: 3200, overlapChars: 400 };

/** Split an oversized table by rows, repeating the header row so every piece stays readable. */
function splitTable(text: string, maxChars: number): string[] {
  const rows = text.split("\n");
  const header = rows[0];
  const pieces: string[] = [];
  let current: string[] = [header];
  for (const row of rows.slice(1)) {
    if (current.length > 1 && [...current, row].join("\n").length > maxChars) {
      pieces.push(current.join("\n"));
      current = [header];
    }
    current.push(row);
  }
  if (current.length > 1 || pieces.length === 0) pieces.push(current.join("\n"));
  return pieces;
}

/** Split an oversized paragraph on sentence boundaries. */
function splitParagraph(text: string, maxChars: number): string[] {
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [text];
  const pieces: string[] = [];
  let current = "";
  for (const s of sentences) {
    if (current && (current + s).length > maxChars) {
      pieces.push(current.trim());
      current = "";
    }
    // A single "sentence" longer than the limit (no punctuation): hard split.
    if (s.length > maxChars) {
      for (let i = 0; i < s.length; i += maxChars) pieces.push(s.slice(i, i + maxChars).trim());
      continue;
    }
    current += s;
  }
  if (current.trim()) pieces.push(current.trim());
  return pieces;
}

/**
 * Pack blocks into chunks of about maxChars. Rules:
 * - a heading starts a new chunk and is remembered as the chunk's section
 * - tables are never split mid-row; a table that doesn't fit starts its own chunk
 * - prose chunks carry a little overlap so an answer spanning a boundary is still found
 */
export function chunkBlocks(blocks: Block[], opts: Partial<ChunkOptions> = {}): Chunk[] {
  const { maxChars, overlapChars } = { ...DEFAULTS, ...opts };
  const chunks: Chunk[] = [];
  let heading: string | null = null;
  let parts: { text: string; page: number | null; table: boolean }[] = [];
  let onlyOverlap = false; // parts holds just the carried-over tail of the previous chunk

  const size = () => parts.reduce((n, p) => n + p.text.length + 2, 0);
  const flush = (keepOverlap: boolean) => {
    if (parts.length === 0) return;
    const pages = parts.map((p) => p.page).filter((p): p is number => p !== null);
    chunks.push({
      ordinal: chunks.length,
      heading,
      pageStart: pages.length ? Math.min(...pages) : null,
      pageEnd: pages.length ? Math.max(...pages) : null,
      content: parts.map((p) => p.text).join("\n\n"),
    });
    const last = parts.at(-1)!;
    parts = keepOverlap && !last.table && last.text.length <= overlapChars ? [last] : [];
    onlyOverlap = parts.length > 0;
  };

  for (const block of blocks) {
    if (block.type === "heading") {
      if (onlyOverlap) parts = [];
      flush(false);
      heading = block.text;
      continue;
    }
    const isTable = block.type === "table";
    const pieces = isTable ? splitTable(block.text, maxChars) : block.text.length > maxChars ? splitParagraph(block.text, maxChars) : [block.text];
    for (const piece of pieces) {
      if (size() + piece.length > maxChars) {
        if (onlyOverlap) parts = []; // never emit a chunk that is only overlap
        else flush(!isTable);
      }
      parts.push({ text: piece, page: block.page, table: isTable });
      onlyOverlap = false;
    }
  }
  if (onlyOverlap) parts = [];
  flush(false);
  return chunks;
}

/** What gets embedded: the chunk plus where it sits, so "pricing table in the 2024 policy" can match. */
export function embeddingText(documentName: string, chunk: Chunk): string {
  return [`Document: ${documentName}`, chunk.heading ? `Section: ${chunk.heading}` : "", chunk.content]
    .filter(Boolean)
    .join("\n");
}
