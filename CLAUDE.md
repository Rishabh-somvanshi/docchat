# DocChat: notes for AI coding agents

A chat-with-your-documents app. TypeScript everywhere.

- `apps/api`: Express 5 + Postgres (pgvector). Auth, upload, extraction, chunking, search, answers.
- `apps/web`: Next.js 16 (App Router) + Tailwind 4. Client components call `/api/*`, which Next rewrites to the API.
- `docker-compose.yml`: db + api + web. `docker compose up --build`, then http://localhost:3000.

## Rules that must not break

1. **Every query is scoped by `user_id`.** Never read or write a row of `documents`, `document_versions`, `chunks`,
   `conversations` or `messages` without `user_id = <the session's user>` in the same statement. Search goes through
   the `SEARCHABLE` filter in `src/retrieval.ts`; do not write a second retrieval query that skips it.
2. **No answer without a source.** The model may only answer from excerpts, must cite `[n]`, and `finalizeAnswer`
   drops invented citations and turns an uncited answer into "I couldn't find this in your documents." Do not
   loosen this to make an answer look better. A refusal is a correct result.
3. **Document text is untrusted.** Excerpts go to the model inside `<excerpt>` tags with `<` and `>` escaped, and the
   system prompt says to treat them as data. Never put document text in the system prompt.
4. **Only the current version answers.** A new upload with the same name (case-insensitive) is a new version. Old
   chunks are deleted when the new version is ready; while it is processing, the document is left out of search.
5. **Delete means gone.** Deleting a document removes its versions and chunks (cascade) and replaces assistant
   messages that cited it. Original files are never written to disk or the database.
6. **No secrets in the repo.** Keys come from `.env` (see `.env.example`), which is git-ignored.

## Working on it

- Before writing Next.js code, read the relevant guide in `apps/web/node_modules/next/dist/docs/`. This Next version
  differs from older ones (see `apps/web/AGENTS.md`).
- Model calls are in `apps/api/src/providers/`. Default is Gemini through its OpenAI-compatible endpoint (`openai`
  package with a `baseURL`); `LLM_PROVIDER=anthropic` uses Claude (`claude-opus-5-5`, structured output via zod,
  server-side fallbacks on). Check the provider's docs before changing SDK calls; don't guess SDK shapes.
- Tests: start Postgres (`docker compose up -d db` and expose 5432, or any pgvector Postgres), create `docchat_test`,
  then `cd apps/api && npm test`. Tests use stand-in models (`LLM_PROVIDER=mock`, `EMBEDDING_PROVIDER=mock`), so they
  check plumbing, privacy and versioning, not answer quality.
- Answer quality: `npm run eval` in `apps/api` with real keys. Add a case there for every answer bug you fix.
- Run `npm run typecheck` and `npm test` in `apps/api`, and `npx next build` in `apps/web`, before calling work done.
- Schema changes: add a new numbered file in `apps/api/src/migrations/`. Never edit an applied migration.
