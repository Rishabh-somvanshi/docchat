export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Calls the API through the same origin (Next rewrites /api/* to the Express server), with the session cookie. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    ...init,
    credentials: "same-origin",
    headers: isForm || !init.body ? init.headers : { "Content-Type": "application/json", ...init.headers },
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`);
  return body as T;
}

export interface DocumentItem {
  id: string;
  name: string;
  currentVersion: number | null;
  latestVersion: number;
  summary: string | null;
  pageCount: number | null;
  chunkCount: number | null;
  uploadedAt: string | null;
  status: "processing" | "failed" | "ready";
  error: string | null;
}

export interface Citation {
  n: number;
  documentId: string;
  documentName: string;
  version: number;
  page: number | null;
  heading: string | null;
  quote: string;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: Citation[];
  grounded: boolean | null;
  createdAt: string;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
}
