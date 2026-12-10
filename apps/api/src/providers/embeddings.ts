import OpenAI from "openai";
import { createHash } from "node:crypto";
import { config } from "../config.js";

export interface Embedder {
  embed(texts: string[]): Promise<number[][]>;
}

class OpenAIEmbedder implements Embedder {
  private client = new OpenAI();
  async embed(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    // Batch to stay well under request limits on long documents.
    for (let i = 0; i < texts.length; i += 96) {
      const batch = texts.slice(i, i + 96);
      const res = await this.client.embeddings.create({
        model: config.embeddingModel,
        input: batch,
        dimensions: config.embeddingDim,
      });
      for (const item of res.data) out.push(item.embedding);
    }
    return out;
  }
}

/**
 * Offline embedder for tests and local runs without keys: a bag-of-words hash
 * projection. Texts that share words get similar vectors, which is enough to
 * exercise retrieval, isolation and versioning without a network call.
 */
export class MockEmbedder implements Embedder {
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => {
      const v = new Array<number>(config.embeddingDim).fill(0);
      const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
      for (const w of words) {
        const h = createHash("md5").update(w).digest();
        v[h.readUInt32LE(0) % config.embeddingDim] += 1;
      }
      const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
      return v.map((x) => x / norm);
    });
  }
}

let instance: Embedder | undefined;
export function getEmbedder(): Embedder {
  instance ??= config.embeddingProvider === "mock" ? new MockEmbedder() : new OpenAIEmbedder();
  return instance;
}
