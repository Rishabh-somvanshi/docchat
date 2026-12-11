import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Turns an error from Gemini, OpenAI or Anthropic into a message the user can act on. */
export function providerErrorResponse(err: unknown): { status: number; message: string; upstreamStatus?: number } | null {
  if (!(err instanceof OpenAI.APIError) && !(err instanceof Anthropic.APIError)) return null;
  const upstreamStatus = err.status ?? undefined;
  if (upstreamStatus === 429) {
    return { status: 429, upstreamStatus, message: "The AI service's free quota is used up for now. Wait a minute and try again." };
  }
  if (upstreamStatus === 401 || upstreamStatus === 403) {
    return { status: 502, upstreamStatus, message: "The AI service rejected the API key. Check the key in your .env file." };
  }
  if (upstreamStatus === undefined) {
    return { status: 504, message: "The AI service didn't respond. Try again." };
  }
  return { status: 502, upstreamStatus, message: `The AI service returned an error (${upstreamStatus}). Try again.` };
}
