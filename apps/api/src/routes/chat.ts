import { Router } from "express";
import { z } from "zod";
import { pool } from "../db.js";
import { HttpError } from "../errors.js";
import { answerQuestion } from "../answer.js";

export const chatRouter = Router();

const idParam = z.object({ id: z.string().uuid() });

async function ownConversation(userId: string, id: string): Promise<void> {
  const { rowCount } = await pool.query("SELECT 1 FROM conversations WHERE id = $1 AND user_id = $2", [id, userId]);
  if (!rowCount) throw new HttpError(404, "Conversation not found");
}

chatRouter.get("/", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT id, title, created_at AS \"createdAt\" FROM conversations WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100",
    [req.userId],
  );
  res.json({ conversations: rows });
});

chatRouter.post("/", async (req, res) => {
  const { title } = z.object({ title: z.string().trim().max(120).optional() }).parse(req.body ?? {});
  const { rows } = await pool.query(
    "INSERT INTO conversations (user_id, title) VALUES ($1, $2) RETURNING id, title, created_at AS \"createdAt\"",
    [req.userId, title || "New chat"],
  );
  res.status(201).json({ conversation: rows[0] });
});

chatRouter.get("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  await ownConversation(req.userId!, id);
  const { rows } = await pool.query(
    `SELECT id, role, content, citations, grounded, created_at AS "createdAt"
     FROM messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at`,
    [id, req.userId],
  );
  res.json({ messages: rows });
});

chatRouter.delete("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const r = await pool.query("DELETE FROM conversations WHERE id = $1 AND user_id = $2", [id, req.userId]);
  if (!r.rowCount) throw new HttpError(404, "Conversation not found");
  res.status(204).end();
});

const askBody = z.object({
  question: z.string().trim().min(1, "Ask a question").max(2000),
  documentIds: z.array(z.string().uuid()).max(50).optional(),
});

chatRouter.post("/:id/messages", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { question, documentIds } = askBody.parse(req.body);
  await ownConversation(req.userId!, id);

  const history = (
    await pool.query<{ role: "user" | "assistant"; content: string }>(
      "SELECT role, content FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 6",
      [id],
    )
  ).rows.reverse();

  // Answer first, then save the question and answer together, so a failed answer leaves no stray question behind.
  const answer = await answerQuestion(req.userId!, question, history, documentIds);
  const client = await pool.connect();
  let userMsg, assistantMsg;
  try {
    await client.query("BEGIN");
    userMsg = (
      await client.query(
        `INSERT INTO messages (conversation_id, user_id, role, content) VALUES ($1, $2, 'user', $3)
         RETURNING id, role, content, citations, grounded, created_at AS "createdAt"`,
        [id, req.userId, question],
      )
    ).rows[0];
    assistantMsg = (
      await client.query(
        `INSERT INTO messages (conversation_id, user_id, role, content, citations, grounded, created_at)
         VALUES ($1, $2, 'assistant', $3, $4::jsonb, $5, clock_timestamp())
         RETURNING id, role, content, citations, grounded, created_at AS "createdAt"`,
        [id, req.userId, answer.content, JSON.stringify(answer.citations), answer.grounded],
      )
    ).rows[0];
    if (history.length === 0) {
      await client.query("UPDATE conversations SET title = $2 WHERE id = $1", [id, question.slice(0, 80)]);
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  res.status(201).json({ messages: [userMsg, assistantMsg] });
});
