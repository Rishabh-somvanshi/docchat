import { pool, toVector, withTransaction } from "../db.js";
import { getEmbedder } from "../providers/embeddings.js";
import { getLlm } from "../providers/llm.js";
import { chunkBlocks, embeddingText } from "./chunk.js";
import { extractPdf } from "./pdf.js";
import { extractDocx, extractPlainText } from "./text.js";
import type { Extracted } from "./types.js";

export const SUPPORTED = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "text/plain": "text",
  "text/markdown": "text",
} as const;

export type Kind = (typeof SUPPORTED)[keyof typeof SUPPORTED];

export function detectKind(filename: string, mime: string): Kind | null {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") return "pdf";
  if (ext === "docx") return "docx";
  if (ext === "txt" || ext === "md" || ext === "markdown") return "text";
  return (SUPPORTED as Record<string, Kind>)[mime] ?? null;
}

export async function extract(kind: Kind, data: Buffer): Promise<Extracted> {
  if (kind === "pdf") return extractPdf(new Uint8Array(data));
  if (kind === "docx") return extractDocx(data);
  return extractPlainText(data.toString("utf8"));
}

export interface IngestJob {
  userId: string;
  documentId: string;
  versionId: string;
  documentName: string;
  kind: Kind;
  data: Buffer;
}

class UserFacingError extends Error {}

async function ingest(job: IngestJob): Promise<void> {
  const extracted = await extract(job.kind, job.data);
  const chunks = chunkBlocks(extracted.blocks);
  if (chunks.length === 0) {
    throw new UserFacingError(
      "No readable text found. Scanned or image-only PDFs need OCR, which this version doesn't do.",
    );
  }
  const vectors = await getEmbedder().embed(chunks.map((c) => embeddingText(job.documentName, c)));

  // Insert in batches. The file itself is never stored: only the extracted chunks.
  for (let i = 0; i < chunks.length; i += 200) {
    const batch = chunks.slice(i, i + 200);
    const values: unknown[] = [];
    const rows = batch.map((c, j) => {
      const b = values.length;
      values.push(job.userId, job.documentId, job.versionId, c.ordinal, c.pageStart, c.pageEnd, c.heading, c.content, toVector(vectors[i + j]));
      return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9}::vector)`;
    });
    await pool.query(
      `INSERT INTO chunks (user_id, document_id, version_id, ordinal, page_start, page_end, heading, content, embedding)
       VALUES ${rows.join(",")}`,
      values,
    );
  }

  let summary = "";
  try {
    summary = await getLlm().summarize(job.documentName, chunks.map((c) => c.content).join("\n\n"));
  } catch (err) {
    console.warn("summary failed", job.versionId, err); // a missing summary shouldn't block the document
  }

  await withTransaction(async (tx) => {
    // Lock the document so two uploads of the same name can't both become current.
    const doc = await tx.query<{ current_version: number | null }>(
      `SELECT v.version AS current_version FROM documents d
       LEFT JOIN document_versions v ON v.id = d.current_version_id
       WHERE d.id = $1 AND d.user_id = $2 FOR UPDATE OF d`,
      [job.documentId, job.userId],
    );
    if (doc.rows.length === 0) return; // deleted while processing; cascades removed everything
    const mine = await tx.query<{ version: number }>("SELECT version FROM document_versions WHERE id = $1", [job.versionId]);
    if (mine.rows.length === 0) return;
    const current = doc.rows[0].current_version;
    if (current !== null && current > mine.rows[0].version) {
      // A newer version finished first. This one is already out of date.
      await tx.query("DELETE FROM chunks WHERE version_id = $1", [job.versionId]);
      await tx.query("UPDATE document_versions SET status = 'superseded' WHERE id = $1", [job.versionId]);
      return;
    }
    await tx.query(
      "UPDATE document_versions SET status = 'ready', summary = $2, page_count = $3, chunk_count = $4 WHERE id = $1",
      [job.versionId, summary || null, extracted.pageCount, chunks.length],
    );
    await tx.query("UPDATE documents SET current_version_id = $2, updated_at = now() WHERE id = $1", [job.documentId, job.versionId]);
    // Old versions stop existing for search: their chunks are deleted, not just hidden.
    await tx.query("DELETE FROM chunks WHERE document_id = $1 AND version_id <> $2", [job.documentId, job.versionId]);
    await tx.query(
      "UPDATE document_versions SET status = 'superseded', summary = NULL WHERE document_id = $1 AND id <> $2 AND status = 'ready'",
      [job.documentId, job.versionId],
    );
  });
}

async function run(job: IngestJob): Promise<void> {
  try {
    await ingest(job);
  } catch (err) {
    console.error("ingest failed", job.versionId, err);
    const message = err instanceof UserFacingError ? err.message : "Processing failed. Try uploading the file again.";
    await pool.query("DELETE FROM chunks WHERE version_id = $1", [job.versionId]).catch(() => {});
    await pool
      .query("UPDATE document_versions SET status = 'failed', error = $2 WHERE id = $1", [job.versionId, message])
      .catch(() => {});
  }
}

// A small in-process queue: enough for a first version, and it keeps uploads from blocking requests.
const MAX_CONCURRENT = 2;
const queue: IngestJob[] = [];
let running = 0;
const idleWaiters: (() => void)[] = [];

function pump(): void {
  while (running < MAX_CONCURRENT && queue.length > 0) {
    const job = queue.shift()!;
    running++;
    run(job).finally(() => {
      running--;
      if (running === 0 && queue.length === 0) idleWaiters.splice(0).forEach((r) => r());
      pump();
    });
  }
}

export function enqueue(job: IngestJob): void {
  queue.push(job);
  pump();
}

/** For tests: resolves when every queued upload has finished. */
export function whenIdle(): Promise<void> {
  if (running === 0 && queue.length === 0) return Promise.resolve();
  return new Promise((resolve) => idleWaiters.push(resolve));
}

/** Uploads that were mid-processing when the server stopped can't resume: the file isn't kept. */
export async function failInterrupted(): Promise<void> {
  await pool.query(
    "UPDATE document_versions SET status = 'failed', error = 'The server restarted while this was processing. Upload it again.' WHERE status = 'processing'",
  );
}
