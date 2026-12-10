import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { extractPdf } from "../src/ingest/pdf.js";
import { chunkBlocks } from "../src/ingest/chunk.js";
import type { Block } from "../src/ingest/types.js";

async function makePdf(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const p1 = pdf.addPage([595, 842]);
  p1.drawText("Quarterly Results", { x: 50, y: 780, size: 20, font });
  p1.drawText("Revenue grew in every region during the third quarter.", { x: 50, y: 740, size: 11, font });
  const rows = [
    ["Region", "Q2 revenue", "Q3 revenue"],
    ["North", "$1.2M", "$1.5M"],
    ["South", "$0.8M", "$0.9M"],
    ["West", "$2.1M", "$2.4M"],
  ];
  rows.forEach((row, i) => row.forEach((cell, j) => p1.drawText(cell, { x: 50 + j * 160, y: 700 - i * 18, size: 11, font })));
  const p2 = pdf.addPage([595, 842]);
  p2.drawText("Outlook", { x: 50, y: 780, size: 20, font });
  p2.drawText("We expect growth to slow in the fourth quarter.", { x: 50, y: 740, size: 11, font });
  return Buffer.from(await pdf.save());
}

describe("PDF extraction", () => {
  it("keeps page numbers, headings and table rows", async () => {
    const { blocks, pageCount } = await extractPdf(await makePdf());
    expect(pageCount).toBe(2);
    expect(blocks.find((b) => b.type === "heading" && b.text === "Quarterly Results")?.page).toBe(1);
    const table = blocks.find((b) => b.type === "table");
    expect(table?.text.split("\n")).toEqual([
      "Region | Q2 revenue | Q3 revenue",
      "North | $1.2M | $1.5M",
      "South | $0.8M | $0.9M",
      "West | $2.1M | $2.4M",
    ]);
    expect(blocks.find((b) => b.text.includes("fourth quarter"))?.page).toBe(2);
  });
});

describe("chunking", () => {
  it("splits a long table only between rows and repeats the header", () => {
    const header = "Name | Amount | Date";
    const rows = Array.from({ length: 400 }, (_, i) => `Item ${i} | ${i * 10} | 2026-01-${(i % 28) + 1}`);
    const blocks: Block[] = [{ type: "table", text: [header, ...rows].join("\n"), page: 4 }];
    const chunks = chunkBlocks(blocks, { maxChars: 1000, overlapChars: 100 });
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) {
      expect(c.content.split("\n")[0]).toBe(header);
      for (const line of c.content.split("\n").slice(1)) expect(line).toMatch(/^Item \d+ \| \d+ \| 2026-01-\d+$/);
      expect(c.pageStart).toBe(4);
    }
    const allRows = chunks.flatMap((c) => c.content.split("\n").slice(1));
    expect(new Set(allRows).size).toBe(400);
  });

  it("starts a new chunk at a heading and remembers it", () => {
    const blocks: Block[] = [
      { type: "heading", text: "Leave", page: 1 },
      { type: "paragraph", text: "18 days of paid leave.", page: 1 },
      { type: "heading", text: "Expenses", page: 2 },
      { type: "paragraph", text: "Submit within 30 days.", page: 2 },
    ];
    const chunks = chunkBlocks(blocks, { maxChars: 3200, overlapChars: 400 });
    expect(chunks.map((c) => c.heading)).toEqual(["Leave", "Expenses"]);
    expect(chunks[1].pageStart).toBe(2);
  });
});
