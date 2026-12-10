import { pool, toVector } from "./db.js";
import { config } from "./config.js";
import { getEmbedder } from "./providers/embeddings.js";

export interface RetrievedChunk {
  id: string;
  documentId: string;
  documentName: string;
  version: number;
  pageStart: number | null;
  pageEnd: number | null;
  heading: string | null;
  content: string;
  similarity: number | null; // cosine similarity, when found by vector search
  keywordHit: boolean; // every term of the question appears in the chunk
}

/**
 * The only chunks a user can ever search: their own, from the current version of each document,
 * and not from a document whose newer upload is still processing (so an old version never answers
 * after a new one was uploaded). Every retrieval query goes through this filter.
 */
const SEARCHABLE = `
  c.user_id = $1
  AND c.version_id = d.current_version_id
  AND NOT EXISTS (
    SELECT 1 FROM document_versions pv
    WHERE pv.document_id = d.id AND pv.status = 'processing' AND pv.version > v.version
  )`;

const SELECT_FIELDS = `c.id, c.document_id, d.name AS document_name, v.version, c.page_start, c.page_end, c.heading, c.content`;
const JOINS = `FROM chunks c JOIN documents d ON d.id = c.document_id AND d.user_id = $1
               JOIN document_versions v ON v.id = c.version_id`;

interface Row {
  id: string;
  document_id: string;
  document_name: string;
  version: number;
  page_start: number | null;
  page_end: number | null;
  heading: string | null;
  content: string;
  similarity?: number;
  all_terms?: boolean;
}

const RRF_K = 60;

/** Hybrid search: vector similarity for meaning, Postgres full-text for exact terms and numbers. Fused with reciprocal rank fusion. */
export async function retrieve(userId: string, query: string, documentIds?: string[]): Promise<RetrievedChunk[]> {
  const [vector] = await getEmbedder().embed([query]);
  const docFilter = documentIds?.length ? `AND c.document_id = ANY($3::uuid[])` : "";

  const vectorParams: unknown[] = [userId, toVector(vector)];
  if (documentIds?.length) vectorParams.push(documentIds);
  const vectorRows = (
    await pool.query<Row>(
      `SELECT ${SELECT_FIELDS}, 1 - (c.embedding <=> $2::vector) AS similarity
       ${JOINS} WHERE ${SEARCHABLE} ${docFilter}
       ORDER BY c.embedding <=> $2::vector LIMIT ${Number(config.vectorCandidates)}`,
      vectorParams,
    )
  ).rows;

  // OR the query's words so a long question still finds chunks with some of its terms.
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])].slice(0, 30);
  const orQuery = terms.join(" OR ");
  const keywordParams: unknown[] = [userId, orQuery];
  if (documentIds?.length) keywordParams.push(documentIds);
  const keywordRows = !orQuery ? [] : (
    await pool.query<Row>(
      `SELECT ${SELECT_FIELDS},
         c.tsv @@ plainto_tsquery('english', $${documentIds?.length ? 4 : 3}) AS all_terms
       ${JOINS} WHERE ${SEARCHABLE} ${docFilter}
         AND c.tsv @@ websearch_to_tsquery('english', $2)
       ORDER BY ts_rank_cd(c.tsv, websearch_to_tsquery('english', $2)) DESC
       LIMIT ${Number(config.keywordCandidates)}`,
      [...keywordParams, query],
    )
  ).rows;

  const merged = new Map<string, RetrievedChunk & { score: number }>();
  const add = (rows: Row[]) => {
    rows.forEach((r, rank) => {
      const keyword = r.all_terms === true;
      const existing = merged.get(r.id);
      const score = 1 / (RRF_K + rank + 1);
      if (existing) {
        existing.score += score;
        existing.keywordHit ||= keyword;
        if (r.similarity !== undefined) existing.similarity = Number(r.similarity);
        return;
      }
      merged.set(r.id, {
        id: r.id,
        documentId: r.document_id,
        documentName: r.document_name,
        version: r.version,
        pageStart: r.page_start,
        pageEnd: r.page_end,
        heading: r.heading,
        content: r.content,
        similarity: r.similarity === undefined ? null : Number(r.similarity),
        keywordHit: keyword,
        score,
      });
    });
  };
  add(vectorRows);
  add(keywordRows);

  return [...merged.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, config.contextChunks)
    .map(({ score: _score, ...chunk }) => chunk);
}

/** Refuse without calling the model when nothing is close enough to be worth reading. */
export function hasRelevantContext(chunks: RetrievedChunk[]): boolean {
  return chunks.some((c) => c.keywordHit || (c.similarity ?? 0) >= config.minSimilarity);
}
