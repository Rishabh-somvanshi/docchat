import { beforeEach, describe, expect, it } from "vitest";
import { pool } from "../src/db.js";
import { NOT_FOUND } from "../src/answer.js";
import { app, ask, resetDb, signUp, upload } from "./helpers.js";
import request from "supertest";

const POLICY_V1 = `# Leave policy
Employees get 18 days of paid leave per calendar year. Unused leave carries over up to 5 days.
# Expenses
Travel expenses must be submitted within 30 days with receipts.`;

const POLICY_V2 = `# Leave policy
Employees get 24 days of paid leave per calendar year. Unused leave does not carry over.`;

beforeEach(resetDb);

describe("auth", () => {
  it("rejects requests without a session", async () => {
    expect((await request(app).get("/api/documents")).status).toBe(401);
  });

  it("gives the same error for an unknown email and a wrong password", async () => {
    await signUp("a@example.com");
    const wrongPass = await request(app).post("/api/auth/login").send({ email: "a@example.com", password: "nope-nope-nope" });
    const noUser = await request(app).post("/api/auth/login").send({ email: "b@example.com", password: "nope-nope-nope" });
    expect(wrongPass.status).toBe(401);
    expect(noUser.body).toEqual(wrongPass.body);
  });
});

describe("privacy", () => {
  it("never lets one user list, search or delete another user's documents", async () => {
    const alice = await signUp("alice@example.com");
    const bob = await signUp("bob@example.com");
    const doc = await upload(alice, "policy.md", POLICY_V1);

    expect((await bob.get("/api/documents")).body.documents).toHaveLength(0);
    const { answer } = await ask(bob, "How many days of paid leave do employees get?");
    expect(answer.content).toBe(NOT_FOUND);
    expect(answer.citations).toEqual([]);
    expect((await bob.delete(`/api/documents/${doc.document.id}`)).status).toBe(404);

    const mine = await ask(alice, "How many days of paid leave do employees get?");
    expect(mine.answer.grounded).toBe(true);
    expect(mine.answer.citations[0].documentName).toBe("policy.md");
  });

  it("does not let one user read another user's conversation", async () => {
    const alice = await signUp("alice@example.com");
    const bob = await signUp("bob@example.com");
    await upload(alice, "policy.md", POLICY_V1);
    const { conversationId } = await ask(alice, "How many days of paid leave do employees get?");
    expect((await bob.get(`/api/conversations/${conversationId}`)).status).toBe(404);
  });
});

describe("answers", () => {
  it("cites its source and refuses questions the documents don't cover", async () => {
    const alice = await signUp("alice@example.com");
    await upload(alice, "policy.md", POLICY_V1);

    const covered = await ask(alice, "How many days of paid leave do employees get per year?");
    expect(covered.answer.grounded).toBe(true);
    expect(covered.answer.content).toMatch(/18 days/);
    expect(covered.answer.content).toMatch(/\[1\]/);

    const uncovered = await ask(alice, "What is the capital of Australia?");
    expect(uncovered.answer.grounded).toBe(false);
    expect(uncovered.answer.citations).toEqual([]);
  });
});

describe("versions", () => {
  it("replaces the old version: its text can no longer answer", async () => {
    const alice = await signUp("alice@example.com");
    await upload(alice, "policy.md", POLICY_V1);
    await upload(alice, "Policy.MD", POLICY_V2); // same name, different case: still the same document

    const docs = (await alice.get("/api/documents")).body.documents;
    expect(docs).toHaveLength(1);
    expect(docs[0].currentVersion).toBe(2);

    const { answer } = await ask(alice, "How many days of paid leave do employees get per year?");
    expect(answer.content).toMatch(/24 days/);
    expect(answer.content).not.toMatch(/18 days/);
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM chunks WHERE content LIKE '%18 days%'");
    expect(rows[0].n).toBe(0);
  });

  it("keeps the old version answering if the new upload fails", async () => {
    const alice = await signUp("alice@example.com");
    await upload(alice, "policy.md", POLICY_V1);
    await upload(alice, "policy.md", "   \n  \n");
    const docs = (await alice.get("/api/documents")).body.documents;
    expect(docs[0].currentVersion).toBe(1);
    expect(docs[0].status).toBe("failed");
    const { answer } = await ask(alice, "How many days of paid leave do employees get per year?");
    expect(answer.content).toMatch(/18 days/);
  });
});

describe("delete", () => {
  it("removes the document, its text and answers that quoted it", async () => {
    const alice = await signUp("alice@example.com");
    const doc = await upload(alice, "policy.md", POLICY_V1);
    const { conversationId } = await ask(alice, "How many days of paid leave do employees get per year?");

    expect((await alice.delete(`/api/documents/${doc.document.id}`)).status).toBe(204);
    const counts = await pool.query(
      "SELECT (SELECT count(*) FROM chunks)::int AS chunks, (SELECT count(*) FROM document_versions)::int AS versions",
    );
    expect(counts.rows[0]).toEqual({ chunks: 0, versions: 0 });

    const messages = (await alice.get(`/api/conversations/${conversationId}`)).body.messages;
    const assistant = messages.find((m: { role: string }) => m.role === "assistant");
    expect(assistant.content).not.toMatch(/18 days/);
    expect(assistant.citations).toEqual([]);
  });

  it("deletes everything when the account is deleted", async () => {
    const alice = await signUp("alice@example.com");
    await upload(alice, "policy.md", POLICY_V1);
    await ask(alice, "How many days of paid leave do employees get per year?");
    expect((await alice.delete("/api/auth/account")).status).toBe(204);
    const { rows } = await pool.query(
      "SELECT (SELECT count(*) FROM users) + (SELECT count(*) FROM chunks) + (SELECT count(*) FROM messages) AS n",
    );
    expect(Number(rows[0].n)).toBe(0);
  });
});
