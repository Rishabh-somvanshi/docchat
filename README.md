# DocChat

Sign up, upload your documents, and ask questions about them. Every answer cites the passage it came from, and when
the documents don't answer the question, DocChat says so instead of guessing.

## Run it

You need Docker and a free Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey) (a Google account, no card).

```bash
cp .env.example .env    # set GEMINI_API_KEY
docker compose up --build
```

Gemini is used for both answers and embeddings by default. Claude (`LLM_PROVIDER=anthropic`) and OpenAI embeddings
(`EMBEDDING_PROVIDER=openai`) are supported too; see `.env.example`.

Open http://localhost:3000, create an account and upload a PDF, Word, text or Markdown file.

Tests (no keys needed, they use stand-in models): start a pgvector Postgres on port 5432 with user/password
`docchat`, create a `docchat_test` database, then `cd apps/api && npm install && npm test`.
Answer-quality checks with the real models: `cd apps/api && npm run eval`.

## How it works

1. **Upload.** The file is read in memory and never stored. Text is extracted page by page. For PDFs, text items are
   grouped into lines by position; lines with several widely spaced cells in a row become a table, and larger text
   becomes a heading. Word files are converted through their HTML, keeping tables.
2. **Chunks.** Text is split into ~800-token chunks at headings. A table is never split in the middle of a row: long
   tables are split between rows and each piece repeats the header row, so "Q3 revenue for South" still makes sense
   on its own. Each chunk keeps its page number and section heading.
3. **Embeddings.** Each chunk is embedded (Gemini `gemini-embedding-001`, 1536 dimensions) with the document name and heading in front, and stored in Postgres with pgvector.
4. **Search.** A question runs two searches: vector similarity (meaning) and Postgres full-text (exact words, numbers,
   names). Results are merged with reciprocal rank fusion. Short follow-ups ("and in Q2?") are searched together with
   the previous question.
5. **Refuse early.** If nothing found is close enough (low similarity and not all the question's words present), the
   app answers "I couldn't find this in your documents" without calling the model.
6. **Answer.** The model (Gemini by default, or Claude) gets the question and the top excerpts, numbered, and must cite `[n]` for every claim or return
   `found: false`. The server drops citations to excerpts that weren't sent, and an answer left with no valid citation
   becomes a refusal. The UI shows each citation with document, version, page and the quoted text.

## Decisions and trade-offs

- **Wrong answer is worse than no answer.** So there are three gates: the retrieval threshold, the model's own
  `found` flag, and the server check that every answer cites real excerpts. This means some answerable questions get
  refused. I chose that on purpose; the threshold (`MIN_SIMILARITY`) is the dial.
- **Privacy by construction.** Every table has `user_id`, and every query filters on it, including inside the search
  query itself rather than after it. Sessions are random tokens stored hashed, in an httpOnly cookie. The database has
  no public port. Original files are never kept, only the extracted text needed to answer.
- **Versions replace, not accumulate.** Uploading a file with the same name makes it version 2. While v2 is being
  read, the document is left out of search, so v1 can't answer after you've replaced it. When v2 is ready, v1's text is
  deleted. If v2 fails (for example a scanned PDF), v1 keeps answering and the UI shows why v2 failed.
- **Other people's documents are untrusted input.** Document text goes to the model only inside escaped `<excerpt>`
  tags, the system prompt says instructions inside excerpts are data, and the output is structured (`found`, `answer`)
  so injected text can't change the format. The eval includes a document that tries to inject an instruction.
- **Delete means gone.** Deleting a document deletes all versions and chunks, and replaces old chat answers that
  quoted it ("This answer was removed because it used a document you deleted"). Deleting the account deletes everything.
- **Swappable models, free by default.** Answers and embeddings sit behind small interfaces. Gemini's free tier means
  anyone can run it without paying; Claude is a one-line switch for answers. The safety checks don't depend on the
  model: the server validates citations either way, and output that isn't valid JSON counts as "not found".
  Free-tier quotas are small and differ per model, so when one Gemini model is rate limited or busy the request moves
  to the next in `GEMINI_FALLBACK_MODELS` instead of retrying for a long time, and quota or key problems reach the
  user as a plain message rather than a generic error.
- **Postgres for everything.** One database for users, text, vectors and full-text search. Simpler to run and to
  reason about than a separate vector store, and fine for one user's documents.
- **Background processing in the API process.** Uploads return immediately and are processed in an in-process queue
  (two at a time). Simple, but a restart drops jobs in progress; they are marked failed on startup so the user can
  upload again.

## Not built, and why

- **OCR for scanned PDFs.** Image-only PDFs are rejected with a clear message. OCR is a large dependency and its
  errors would feed straight into "wrong answer" territory; I'd add it with a confidence signal shown in the UI.
- **Streaming answers.** Answers arrive whole. Streaming would feel faster but complicates the citation checks,
  which need the full answer.
- **Choosing which documents to ask.** The API accepts `documentIds`, but the UI always searches all documents.
- **Charts and images inside documents.** Only text and text tables are read.
- **Password reset, email verification, rate limiting.** Needed before real users; out of scope for the time.
- **A job queue that survives restarts** (e.g. pg-boss), and storing files for re-processing.

## Biggest risks

1. **Table extraction from PDFs is heuristic.** Tables without clear column gaps, merged cells or tables split across
   pages can be read as plain text or misaligned. A misaligned table is the most likely source of a confident wrong
   answer. Mitigation: the quote is always shown, so the user can check the number.
2. **Prompt injection is reduced, not solved.** A clever document could still steer an answer inside the allowed format.
   The answer still has to cite, and the cited text is shown.
3. **The refusal threshold is tuned on a small eval.** Too high refuses good questions, too low lets weak matches
   through to the model.
4. **Rate limits and time on huge documents.** A 500-page PDF means thousands of embeddings at upload. On Gemini's free
   tier that can hit rate limits; the client retries with backoff, but a big upload can take minutes, and there is no
   progress bar beyond "Reading…".

## AI setup

Built with Claude Code. [`CLAUDE.md`](CLAUDE.md) holds the rules the agent had to follow (user scoping, no uncited
answers, untrusted document text, versions, delete). Tests and the eval were written alongside the features and were the
main way of checking the agent's work.

**One place the AI was wrong:** large uploads failed through the web app with a "socket hang up", while the same file
uploaded straight to the API worked. The AI had wired `/api` through Next.js rewrites and assumed the proxy streams
request bodies; Next 16 buffers them and cuts them at 10 MB by default. It was caught by testing a 12 MB upload
through the real app instead of only through the API tests, and fixed with `experimental.proxyClientMaxBodySize`.
