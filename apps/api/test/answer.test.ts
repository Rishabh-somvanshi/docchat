import { describe, expect, it } from "vitest";
import { finalizeAnswer, NOT_FOUND } from "../src/answer.js";
import type { RetrievedChunk } from "../src/retrieval.js";

const chunk = (id: string): RetrievedChunk => ({
  id, documentId: `doc-${id}`, documentName: `${id}.pdf`, version: 1, pageStart: 3, pageEnd: 3,
  heading: null, content: `content ${id}`, similarity: 0.8, keywordHit: true,
});

describe("finalizeAnswer", () => {
  it("drops citations to excerpts that were never sent and renumbers the rest", () => {
    const out = finalizeAnswer({ found: true, answer: "Revenue grew [3]. Costs fell [9] [1]." }, [chunk("a"), chunk("b"), chunk("c")]);
    expect(out.content).toBe("Revenue grew [1]. Costs fell [2].");
    expect(out.citations.map((c) => c.documentId)).toEqual(["doc-c", "doc-a"]);
  });

  it("refuses an answer that has no valid citation", () => {
    const out = finalizeAnswer({ found: true, answer: "Revenue grew a lot [7]." }, [chunk("a")]);
    expect(out).toEqual({ content: NOT_FOUND, citations: [], grounded: false });
  });
});

describe("parseDraft", () => {
  it("reads JSON wrapped in fences or text", async () => {
    const { parseDraft } = await import("../src/providers/llm.js");
    expect(parseDraft('```json\n{"found": true, "answer": "Yes [1]"}\n```')).toEqual({ found: true, answer: "Yes [1]" });
    expect(parseDraft('Here you go: {"found": false, "answer": "Not stated"}')).toEqual({ found: false, answer: "Not stated" });
    expect(parseDraft("no json here").refused).toBe(true);
  });
});

describe("providerErrorResponse", () => {
  it("turns rate limits and bad keys into clear messages", async () => {
    const OpenAI = (await import("openai")).default;
    const { providerErrorResponse } = await import("../src/errors.js");
    const rateLimited = OpenAI.APIError.generate(429, { error: { message: "quota" } }, "quota", new Headers());
    expect(providerErrorResponse(rateLimited)?.status).toBe(429);
    const badKey = OpenAI.APIError.generate(401, { error: { message: "bad key" } }, "bad key", new Headers());
    expect(providerErrorResponse(badKey)?.message).toMatch(/API key/);
    expect(providerErrorResponse(new Error("plain"))).toBeNull();
  });
});
