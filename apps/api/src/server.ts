import { createApp } from "./app.js";
import { config } from "./config.js";
import { migrate, pool } from "./db.js";
import { failInterrupted } from "./ingest/pipeline.js";

async function main() {
  const needed = new Set<string>();
  if (config.llmProvider === "anthropic") needed.add("ANTHROPIC_API_KEY");
  if (config.llmProvider === "gemini" || config.embeddingProvider === "gemini") needed.add("GEMINI_API_KEY");
  if (config.embeddingProvider === "openai") needed.add("OPENAI_API_KEY");
  for (const key of needed) {
    if (!process.env[key]) console.warn(`${key} is not set: answers or uploads will fail.`);
  }
  await migrate();
  await failInterrupted();
  const server = createApp().listen(config.port, () => console.log(`api listening on :${config.port}`));
  const shutdown = () => server.close(() => pool.end().then(() => process.exit(0)));
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
