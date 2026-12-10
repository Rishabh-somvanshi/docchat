import request from "supertest";
import { createApp } from "../src/app.js";
import { migrate, pool } from "../src/db.js";
import { whenIdle } from "../src/ingest/pipeline.js";

export const app = createApp();

export async function resetDb() {
  await migrate();
  await pool.query("TRUNCATE users, sessions, documents, document_versions, chunks, conversations, messages CASCADE");
}

/** Signs up a fresh user and returns an agent that keeps their session cookie. */
export async function signUp(email: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/signup").send({ email, password: "correct horse battery" });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}

export async function upload(agent: ReturnType<typeof request.agent>, name: string, content: string | Buffer) {
  const res = await agent.post("/api/documents").attach("file", Buffer.from(content), name);
  if (res.status !== 202) throw new Error(`upload failed: ${res.status} ${JSON.stringify(res.body)}`);
  await whenIdle();
  return res.body;
}

export async function ask(agent: ReturnType<typeof request.agent>, question: string) {
  const conv = await agent.post("/api/conversations").send({});
  const res = await agent.post(`/api/conversations/${conv.body.conversation.id}/messages`).send({ question });
  if (res.status !== 201) throw new Error(`ask failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { conversationId: conv.body.conversation.id as string, answer: res.body.messages[1] };
}
