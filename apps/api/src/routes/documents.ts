import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { pool, withTransaction } from "../db.js";
import { config } from "../config.js";
import { HttpError } from "../errors.js";
import { detectKind, enqueue } from "../ingest/pipeline.js";

export const documentsRouter = Router();

// Files are held in memory only while they are processed, then dropped. Nothing is written to disk.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });

documentsRouter.get("/", async (req, res) => {
  const { rows } = await pool.query(
    `SELECT d.id, d.name, d.updated_at,
            cur.version AS current_version, cur.summary, cur.page_count, cur.chunk_count, cur.created_at AS current_uploaded_at,
            latest.version AS latest_version, latest.status AS latest_status, latest.error AS latest_error
     FROM documents d
     LEFT JOIN document_versions cur ON cur.id = d.current_version_id
     LEFT JOIN LATERAL (
       SELECT version, status, error FROM document_versions WHERE document_id = d.id ORDER BY version DESC LIMIT 1
     ) latest ON true
     WHERE d.user_id = $1
     ORDER BY d.updated_at DESC`,
    [req.userId],
  );
  res.json({
    documents: rows.map((r) => ({
      id: r.id,
      name: r.name,
      currentVersion: r.current_version,
      summary: r.summary,
      pageCount: r.page_count,
      chunkCount: r.chunk_count,
      uploadedAt: r.current_uploaded_at,
      latestVersion: r.latest_version,
      // processing: a new version is being read and the document isn't searchable until it's done
      // failed: the newest upload failed; the previous version (if any) is still the one answering
      status: r.latest_status === "processing" ? "processing" : r.latest_status === "failed" ? "failed" : "ready",
      error: r.latest_status === "failed" ? r.latest_error : null,
    })),
  });
});

documentsRouter.post("/", upload.single("file"), async (req, res) => {
  const file = req.file;
  if (!file) throw new HttpError(400, "Choose a file to upload");
  // Browsers send multipart file names as latin1; restore UTF-8 names.
  const filename = Buffer.from(file.originalname, "latin1").toString("utf8").trim().slice(0, 200);
  const kind = detectKind(filename, file.mimetype);
  if (!kind) throw new HttpError(415, "Upload a PDF, Word (.docx), text or Markdown file");
  if (file.size === 0) throw new HttpError(400, "That file is empty");

  const { documentId, versionId, version } = await withTransaction(async (tx) => {
    const doc = await tx.query<{ id: string }>(
      `INSERT INTO documents (user_id, name) VALUES ($1, $2)
       ON CONFLICT (user_id, lower(name)) DO UPDATE SET updated_at = now()
       RETURNING id`,
      [req.userId, filename],
    );
    const documentId = doc.rows[0].id;
    // Same name = new version of the same document.
    await tx.query("SELECT 1 FROM documents WHERE id = $1 FOR UPDATE", [documentId]);
    const next = await tx.query<{ v: number }>(
      "SELECT coalesce(max(version), 0) + 1 AS v FROM document_versions WHERE document_id = $1",
      [documentId],
    );
    const version = next.rows[0].v;
    const ver = await tx.query<{ id: string }>(
      `INSERT INTO document_versions (document_id, user_id, version, filename, mime, size_bytes, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'processing') RETURNING id`,
      [documentId, req.userId, version, filename, file.mimetype, file.size],
    );
    return { documentId, versionId: ver.rows[0].id, version };
  });

  enqueue({ userId: req.userId!, documentId, versionId, documentName: filename, kind, data: file.buffer });
  res.status(202).json({ document: { id: documentId, name: filename, version, status: "processing" } });
});

const idParam = z.object({ id: z.string().uuid() });

documentsRouter.delete("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const deleted = await withTransaction(async (tx) => {
    // Answers built from this document are removed too, so nothing taken from it survives.
    await tx.query(
      `UPDATE messages SET content = $3, citations = '[]', grounded = NULL
       WHERE user_id = $1 AND role = 'assistant' AND citations @> $2::jsonb`,
      [req.userId, JSON.stringify([{ documentId: id }]), "This answer was removed because it used a document you deleted."],
    );
    const r = await tx.query("DELETE FROM documents WHERE id = $1 AND user_id = $2", [id, req.userId]);
    return r.rowCount ?? 0;
  });
  if (deleted === 0) throw new HttpError(404, "Document not found");
  res.status(204).end();
});
