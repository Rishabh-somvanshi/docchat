"use client";

import { useRef, useState } from "react";
import { api, type Conversation, type DocumentItem } from "@/lib/api";

const ACCEPT = ".pdf,.docx,.txt,.md,.markdown";

interface Props {
  documents: DocumentItem[];
  conversations: Conversation[];
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onChanged: () => Promise<void>;
  onConversationsChanged: () => Promise<void>;
}

export function DocumentsPanel(props: Props) {
  const { documents, conversations, activeConversationId } = props;
  const input = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(0);
  const [dragging, setDragging] = useState(false);

  async function uploadFiles(files: FileList | File[]) {
    setUploadError(null);
    for (const file of Array.from(files)) {
      setUploading((n) => n + 1);
      try {
        const form = new FormData();
        form.append("file", file);
        await api("/documents", { method: "POST", body: form });
      } catch (err) {
        setUploadError(`${file.name}: ${err instanceof Error ? err.message : "upload failed"}`);
      } finally {
        setUploading((n) => n - 1);
        await props.onChanged();
      }
    }
  }

  async function remove(doc: DocumentItem) {
    const ok = confirm(
      `Delete "${doc.name}"? All its versions and its text are deleted, and answers that quoted it are removed from your chats.`,
    );
    if (!ok) return;
    await api(`/documents/${doc.id}`, { method: "DELETE" });
    await props.onChanged();
  }

  async function removeConversation(c: Conversation) {
    if (!confirm(`Delete the chat "${c.title}"?`)) return;
    await api(`/conversations/${c.id}`, { method: "DELETE" });
    if (c.id === activeConversationId) props.onNewChat();
    await props.onConversationsChanged();
  }

  return (
    <aside
      className={`flex w-80 shrink-0 flex-col border-r border-stone-200 bg-white ${dragging ? "ring-2 ring-inset ring-stone-400" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files);
      }}
    >
      <section className="min-h-0 flex-1 overflow-y-auto p-3">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Documents</h2>
          <button
            onClick={() => input.current?.click()}
            className="rounded-md bg-stone-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-stone-800"
          >
            Upload
          </button>
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) uploadFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
        <p className="mb-3 text-xs text-stone-500">
          PDF, Word, text or Markdown. Uploading a file with the same name replaces the old version.
        </p>
        {uploading > 0 && <p className="mb-2 text-xs text-stone-600">Uploading…</p>}
        {uploadError && <p className="mb-2 text-xs text-red-700">{uploadError}</p>}
        {documents.length === 0 && (
          <div className="rounded-lg border border-dashed border-stone-300 p-4 text-center text-xs text-stone-500">
            Drop files here or press Upload.
          </div>
        )}
        <ul className="space-y-2">
          {documents.map((d) => (
            <li key={d.id} className="group rounded-lg border border-stone-200 p-2.5 text-sm">
              <div className="flex items-start justify-between gap-2">
                <span className="break-all font-medium">{d.name}</span>
                <button
                  onClick={() => remove(d)}
                  className="shrink-0 text-xs text-stone-400 opacity-0 hover:text-red-700 group-hover:opacity-100 focus:opacity-100"
                  aria-label={`Delete ${d.name}`}
                >
                  Delete
                </button>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-stone-500">
                {d.currentVersion !== null && <span>v{d.currentVersion}</span>}
                {d.pageCount ? <span>{d.pageCount} pages</span> : null}
                {d.status === "processing" && (
                  <span className="text-amber-700">
                    Reading v{d.latestVersion}…{d.currentVersion !== null && " (not searchable until done)"}
                  </span>
                )}
                {d.status === "failed" && <span className="text-red-700">v{d.latestVersion} failed</span>}
              </div>
              {d.status === "failed" && d.error && <p className="mt-1 text-xs text-red-700">{d.error}</p>}
              {d.summary && d.status !== "processing" && (
                <p className="mt-1.5 line-clamp-3 text-xs text-stone-600">{d.summary}</p>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section className="max-h-[40%] overflow-y-auto border-t border-stone-200 p-3">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Chats</h2>
          <button onClick={props.onNewChat} className="text-xs font-medium text-stone-700 hover:text-stone-900">
            New chat
          </button>
        </div>
        <ul className="space-y-0.5">
          {conversations.map((c) => (
            <li key={c.id} className="group flex items-center">
              <button
                onClick={() => props.onSelectConversation(c.id)}
                className={`flex-1 truncate rounded-md px-2 py-1 text-left text-sm ${
                  c.id === activeConversationId ? "bg-stone-100 font-medium" : "hover:bg-stone-50"
                }`}
              >
                {c.title}
              </button>
              <button
                onClick={() => removeConversation(c)}
                className="px-1 text-xs text-stone-400 opacity-0 hover:text-red-700 group-hover:opacity-100"
                aria-label={`Delete chat ${c.title}`}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}
