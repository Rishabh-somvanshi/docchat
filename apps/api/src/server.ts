import { createApp } from "./app.js";
import { config } from "./config.js";
import { migrate, pool } from "./db.js";
import { failInterrupted } from "./ingest/pipeline.js";

async function main() {
  for (const key of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"] as const) {
    const needed = key === "ANTHROPIC_API_KEY" ? config.llmProvider === "anthropic" : config.embeddingProvider === "openai";
    if (needed && !process.env[key]) console.warn(`${key} is not set: answers or uploads will fail.`);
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
