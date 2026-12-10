function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number`);
  return n;
}

export const config = {
  port: num("PORT", 4000),
  databaseUrl: process.env.DATABASE_URL ?? "postgres://docchat:docchat@localhost:5432/docchat",
  // "openai" for real embeddings, "mock" for offline tests only.
  embeddingProvider: (process.env.EMBEDDING_PROVIDER ?? "openai") as "openai" | "mock",
  embeddingModel: process.env.EMBEDDING_MODEL ?? "text-embedding-3-small",
  embeddingDim: num("EMBEDDING_DIM", 1536),
  // "anthropic" for real answers, "mock" for offline tests only.
  llmProvider: (process.env.LLM_PROVIDER ?? "anthropic") as "anthropic" | "mock",
  llmModel: process.env.LLM_MODEL ?? "claude-opus-5-5",
  maxUploadBytes: num("MAX_UPLOAD_MB", 25) * 1024 * 1024,
  sessionDays: num("SESSION_DAYS", 7),
  // Retrieval tuning
  vectorCandidates: num("VECTOR_CANDIDATES", 30),
  keywordCandidates: num("KEYWORD_CANDIDATES", 30),
  contextChunks: num("CONTEXT_CHUNKS", 8),
  // Below this cosine similarity, and with no keyword match, we refuse without calling the model.
  minSimilarity: num("MIN_SIMILARITY", 0.25),
  secureCookies: process.env.COOKIE_SECURE === "true",
};
