function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number`);
  return n;
}

const embeddingProvider = (process.env.EMBEDDING_PROVIDER || "gemini") as "gemini" | "openai" | "mock";
const llmProvider = (process.env.LLM_PROVIDER || "gemini") as "gemini" | "anthropic" | "mock";

export const config = {
  port: num("PORT", 4000),
  databaseUrl: process.env.DATABASE_URL ?? "postgres://docchat:docchat@localhost:5432/docchat",
  // Embeddings: "gemini" (free key from Google AI Studio), "openai", or "mock" for offline tests only.
  embeddingProvider: embeddingProvider,
  embeddingModel: process.env.EMBEDDING_MODEL || (embeddingProvider === "openai" ? "text-embedding-3-small" : "gemini-embedding-001"),
  embeddingDim: num("EMBEDDING_DIM", 1536),
  // Answers: "gemini" (free key), "anthropic" (Claude), or "mock" for offline tests only.
  llmProvider: llmProvider,
  llmModel: process.env.LLM_MODEL || (llmProvider === "anthropic" ? "claude-opus-5-5" : "gemini-3.5-flash-lite"),
  // Tried in order when the main Gemini model is rate limited, busy or unavailable.
  geminiFallbackModels: (process.env.GEMINI_FALLBACK_MODELS || "gemini-3.1-flash-lite,gemini-3.8-flash")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean),
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",
  geminiBaseUrl: process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai/",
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
