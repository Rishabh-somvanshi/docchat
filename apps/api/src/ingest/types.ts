export type BlockType = "heading" | "paragraph" | "table";

export interface Block {
  type: BlockType;
  text: string;
  page: number | null; // 1-based; null when the format has no pages (DOCX, text)
}

export interface Extracted {
  blocks: Block[];
  pageCount: number | null;
}
