"use client";

import { useEffect, useRef, useState } from "react";
import { api, type Citation, type Message } from "@/lib/api";

interface Props {
  conversationId: string | null;
  hasDocuments: boolean;
  onConversationCreated: (id: string) => Promise<void>;
}

export function ChatPanel({ conversationId, hasDocuments, onConversationCreated }: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!conversationId) return;
    api<{ messages: Message[] }>(`/conversations/${conversationId}`)
      .then(({ messages }) => setMessages(messages))
      .catch((err) => setError(err.message));
  }, [conversationId]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, pending]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || pending) return;
    setPending(q);
    setQuestion("");
    setError(null);
    let id = conversationId;
    try {
      if (!id) {
        id = (await api<{ conversation: { id: string } }>("/conversations", { method: "POST", body: "{}" })).conversation.id;
      }
      const res = await api<{ messages: Message[] }>(`/conversations/${id}/messages`, {
        method: "POST",
        body: JSON.stringify({ question: q }),
      });
      setMessages((m) => [...m, ...res.messages]);
      if (!conversationId) await onConversationCreated(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setQuestion(q);
    } finally {
      setPending(null);
    }
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col">
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
          {messages.length === 0 && !pending && (
            <div className="mt-16 text-center text-sm text-stone-500">
              {hasDocuments
                ? "Ask a question about your documents. Answers come only from them, with the source of each claim."
                : "Upload a document on the left to start."}
            </div>
          )}
          {messages.map((m) => (m.role === "user" ? <UserBubble key={m.id} text={m.content} /> : <AnswerView key={m.id} message={m} />))}
          {pending && (
            <>
              <UserBubble text={pending} />
              <p className="text-sm text-stone-500">Searching your documents…</p>
            </>
          )}
          <div ref={bottom} />
        </div>
      </div>
      <form onSubmit={send} className="border-t border-stone-200 bg-white p-3">
        <div className="mx-auto flex max-w-3xl gap-2">
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            rows={1}
            placeholder={hasDocuments ? "Ask about your documents…" : "Upload a document first"}
            disabled={!hasDocuments}
            className="min-h-10 flex-1 resize-none rounded-md border border-stone-300 px-3 py-2 text-sm outline-none focus:border-stone-500 disabled:bg-stone-50"
          />
          <button
            disabled={!question.trim() || !!pending || !hasDocuments}
            className="rounded-md bg-stone-900 px-4 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-40"
          >
            Ask
          </button>
        </div>
        {error && (
          <p role="alert" className="mx-auto mt-2 max-w-3xl rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            {error}
          </p>
        )}
      </form>
    </main>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[80%] whitespace-pre-wrap rounded-2xl bg-stone-900 px-4 py-2 text-sm text-white">{text}</div>
    </div>
  );
}

function AnswerView({ message }: { message: Message }) {
  const [open, setOpen] = useState<number | null>(null);
  const citations = message.citations ?? [];
  const parts = message.content.split(/(\[\d+\])/g);

  if (!message.grounded) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <p className="whitespace-pre-wrap">{message.content}</p>
        <p className="mt-1 text-xs text-amber-700">No source in your documents supports an answer, so none is given.</p>
      </div>
    );
  }

  return (
    <div className="text-sm leading-relaxed">
      <p className="whitespace-pre-wrap">
        {parts.map((part, i) => {
          const m = part.match(/^\[(\d+)\]$/);
          if (!m) return <span key={i}>{part}</span>;
          const n = Number(m[1]);
          return (
            <button
              key={i}
              onClick={() => setOpen(open === n ? null : n)}
              className={`mx-0.5 rounded px-1 align-super text-[10px] font-semibold ${
                open === n ? "bg-stone-900 text-white" : "bg-stone-200 text-stone-700 hover:bg-stone-300"
              }`}
              aria-label={`Show source ${n}`}
            >
              {n}
            </button>
          );
        })}
      </p>
      {citations.length > 0 && (
        <div className="mt-3 space-y-1.5">
          {citations.map((c) => (
            <SourceCard key={c.n} citation={c} open={open === c.n} onToggle={() => setOpen(open === c.n ? null : c.n)} />
          ))}
        </div>
      )}
    </div>
  );
}

function SourceCard({ citation: c, open, onToggle }: { citation: Citation; open: boolean; onToggle: () => void }) {
  return (
    <div className={`rounded-lg border text-xs ${open ? "border-stone-400 bg-white" : "border-stone-200 bg-stone-50"}`}>
      <button onClick={onToggle} className="flex w-full items-center gap-2 px-3 py-1.5 text-left">
        <span className="font-semibold">{c.n}</span>
        <span className="truncate font-medium">{c.documentName}</span>
        <span className="shrink-0 text-stone-500">
          v{c.version}
          {c.page ? ` · page ${c.page}` : ""}
          {c.heading ? ` · ${c.heading}` : ""}
        </span>
      </button>
      {open && (
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap border-t border-stone-200 px-3 py-2 font-sans text-stone-700">
          {c.quote}
        </pre>
      )}
    </div>
  );
}
