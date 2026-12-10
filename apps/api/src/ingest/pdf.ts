import { extractTextItems, getDocumentProxy } from "unpdf";
import type { Block, Extracted } from "./types.js";

interface Item {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
}

interface Line {
  y: number;
  fontSize: number;
  cells: string[]; // text runs separated by wide horizontal gaps
}

const COLUMN_SEP = " | ";

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** Group positioned text runs into visual lines, keeping wide gaps as column breaks. */
export function itemsToLines(items: Item[]): Line[] {
  const usable = items.filter((i) => i.str.trim().length > 0);
  // Top of page first (PDF y grows upward), then left to right.
  usable.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Item[][] = [];
  for (const item of usable) {
    const row = rows.at(-1);
    const tolerance = Math.max(2, item.fontSize * 0.45);
    if (row && Math.abs(row[0].y - item.y) <= tolerance) row.push(item);
    else rows.push([item]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const fontSize = Math.max(...row.map((i) => i.fontSize));
    const cells: string[] = [];
    let current = "";
    let prevEnd: number | null = null;
    for (const item of row) {
      if (prevEnd !== null) {
        const gap = item.x - prevEnd;
        if (gap > Math.max(10, item.fontSize * 1.2)) {
          cells.push(current.trim());
          current = "";
        } else if (gap > item.fontSize * 0.1 && !current.endsWith(" ") && !item.str.startsWith(" ")) {
          current += " ";
        }
      }
      current += item.str;
      prevEnd = item.x + item.width;
    }
    cells.push(current.trim());
    return { y: row[0].y, fontSize, cells: cells.filter((c) => c.length > 0) };
  });
}

/** Turn a page's lines into heading, paragraph and table blocks. */
export function linesToBlocks(lines: Line[], page: number, bodySize: number): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let table: string[] = [];
  let prevY: number | null = null;

  const flushPara = () => {
    if (para.length) blocks.push({ type: "paragraph", text: para.join(" ").replace(/\s+/g, " ").trim(), page });
    para = [];
  };
  const flushTable = () => {
    // A single "row" with columns is more often a two-column layout or a label/value pair than a table.
    if (table.length >= 2) blocks.push({ type: "table", text: table.join("\n"), page });
    else if (table.length === 1) para.push(table[0].replaceAll(COLUMN_SEP, " "));
    table = [];
  };

  for (const line of lines) {
    const text = line.cells.join(COLUMN_SEP);
    const gap = prevY === null ? 0 : prevY - line.y;
    prevY = line.y;
    const isTableRow = line.cells.length >= 2;
    const isHeading =
      !isTableRow && line.fontSize >= bodySize * 1.15 && text.length <= 120 && /[A-Za-z]/.test(text);

    if (isTableRow) {
      if (table.length === 0) flushPara();
      table.push(text);
      continue;
    }
    flushTable();
    if (isHeading) {
      flushPara();
      blocks.push({ type: "heading", text, page });
      continue;
    }
    // A large vertical gap starts a new paragraph.
    if (gap > line.fontSize * 1.8) flushPara();
    para.push(text);
  }
  flushTable();
  flushPara();
  return blocks;
}

export async function extractPdf(data: Uint8Array): Promise<Extracted> {
  const pdf = await getDocumentProxy(data);
  const { totalPages, items } = await extractTextItems(pdf);
  const bodySize = median(items.flat().filter((i) => i.str.trim()).map((i) => i.fontSize));
  const blocks: Block[] = [];
  items.forEach((pageItems, idx) => {
    blocks.push(...linesToBlocks(itemsToLines(pageItems), idx + 1, bodySize));
  });
  return { blocks, pageCount: totalPages };
}
