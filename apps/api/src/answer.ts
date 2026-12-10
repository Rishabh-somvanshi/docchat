import { getLlm, type Excerpt } from "./providers/llm.js";
import { hasRelevantContext, retrieve, type RetrievedChunk } from "./retrieval.js";

export interface Citation {
  n: number;
  documentId: string;
  documentName: string;
  version: number;
  page: number | null;
  heading: string | null;
  quote: string;
}

export interface Answer {
  content: string;
  citations: Citation[];
  grounded: boolean;
}

export const NOT_FOUND = "I couldn't find this in your documents.";

/**
 * Keep only citations that point at excerpts we actually sent, renumber them 1..n in reading order,
 * and refuse any "found" answer that ends up with no valid citation.
 */
export function finalizeAnswer(raw: { found: boolean; answer: string }, chunks: RetrievedChunk[]): Answer {
  if (!raw.found) {
    return { content: raw.answer.trim() || NOT_FOUND, citations: [], grounded: false };
  }
  const mapping = new Map<number, number>(); // model's number -> display number
  const content = raw.answer
    .replace(/\[(\d+)\]/g, (_m, num: string) => {
      const n = Number(num);
      if (n < 1 || n > chunks.length) return ""; // invented citation: drop it
      if (!mapping.has(n)) mapping.set(n, mapping.size + 1);
      return `[${mapping.get(n)}]`;
    })
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([.,;:])/g, "$1")
    .trim();
  if (mapping.size === 0) {
    // An answer we can't trace to a source is treated as no answer.
    return { content: NOT_FOUND, citations: [], grounded: false };
  }
  const citations = [...mapping.entries()].map(([modelN, displayN]) => {
    const c = chunks[modelN - 1];
    return {
      n: displayN,
      documentId: c.documentId,
      documentName: c.documentName,
      version: c.version,
      page: c.pageStart,
      heading: c.heading,
      quote: c.content.length > 1200 ? `${c.content.slice(0, 1200)}…` : c.content,
    };
  });
  return { content, citations, grounded: true };
}

export async function answerQuestion(
  userId: string,
  question: string,
  history: { role: "user" | "assistant"; content: string }[],
  documentIds?: string[],
): Promise<Answer> {
  // Short follow-ups ("and for 2023?") borrow the previous question's words for search.
  const lastQuestion = [...history].reverse().find((m) => m.role === "user")?.content;
  const searchText = lastQuestion && question.split(/\s+/).length < 8 ? `${lastQuestion}\n${question}` : question;

  const chunks = await retrieve(userId, searchText, documentIds);
  if (chunks.length === 0 || !hasRelevantContext(chunks)) {
    return { content: NOT_FOUND, citations: [], grounded: false };
  }
  const excerpts: Excerpt[] = chunks.map((c, i) => ({
    n: i + 1,
    documentName: `${c.documentName} (v${c.version})`,
    page: c.pageStart,
    heading: c.heading,
    content: c.content,
  }));
  const raw = await getLlm().answer(question, excerpts, history);
  return finalizeAnswer(raw, chunks);
}
