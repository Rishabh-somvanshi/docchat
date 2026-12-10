import mammoth from "mammoth";
import type { Block, Extracted } from "./types.js";

/** Markdown or plain text: # headings, | tables |, blank-line paragraphs. */
export function extractPlainText(text: string): Extracted {
  const blocks: Block[] = [];
  let para: string[] = [];
  let table: string[] = [];
  const flushPara = () => {
    if (para.length) blocks.push({ type: "paragraph", text: para.join(" ").replace(/\s+/g, " ").trim(), page: null });
    para = [];
  };
  const flushTable = () => {
    if (table.length) blocks.push({ type: "table", text: table.join("\n"), page: null });
    table = [];
  };
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (/^\|.*\|$/.test(line)) {
      flushPara();
      if (!/^\|[\s:|-]+\|$/.test(line)) table.push(line.slice(1, -1).split("|").map((c) => c.trim()).join(" | "));
      continue;
    }
    flushTable();
    if (line === "") {
      flushPara();
    } else if (/^#{1,6}\s/.test(line)) {
      flushPara();
      blocks.push({ type: "heading", text: line.replace(/^#+\s*/, ""), page: null });
    } else {
      para.push(line);
    }
  }
  flushTable();
  flushPara();
  return { blocks, pageCount: null };
}

function decodeEntities(s: string): string {
  return s
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&nbsp;", " ")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** DOCX via mammoth's HTML, so headings and tables keep their structure. */
export async function extractDocx(data: Buffer): Promise<Extracted> {
  const { value: html } = await mammoth.convertToHtml({ buffer: data });
  const blocks: Block[] = [];
  const re = /<(h[1-6]|p|table)[^>]*>([\s\S]*?)<\/\1>/g;
  for (const m of html.matchAll(re)) {
    const tag = m[1];
    if (tag === "table") {
      const rows = [...m[2].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((r) =>
        [...r[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => decodeEntities(c[1])).join(" | "),
      );
      if (rows.length) blocks.push({ type: "table", text: rows.join("\n"), page: null });
    } else {
      const text = decodeEntities(m[2]);
      if (text) blocks.push({ type: tag === "p" ? "paragraph" : "heading", text, page: null });
    }
  }
  return { blocks, pageCount: null };
}
