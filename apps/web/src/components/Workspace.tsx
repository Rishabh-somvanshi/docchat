"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type Conversation, type DocumentItem } from "@/lib/api";
import { DocumentsPanel } from "./DocumentsPanel";
import { ChatPanel } from "./ChatPanel";

export function Workspace() {
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0); // bump to make the chat re-read its messages

  const onAuthError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) router.replace("/login");
      else throw err;
    },
    [router],
  );

  const loadDocuments = useCallback(async () => {
    const { documents } = await api<{ documents: DocumentItem[] }>("/documents");
    setDocuments(documents);
  }, []);

  const loadConversations = useCallback(async () => {
    const { conversations } = await api<{ conversations: Conversation[] }>("/conversations");
    setConversations(conversations);
  }, []);

  useEffect(() => {
    api<{ user: { email: string } }>("/auth/me")
      .then(({ user }) => {
        setEmail(user.email);
        return Promise.all([loadDocuments(), loadConversations()]);
      })
      .catch(onAuthError);
  }, [loadDocuments, loadConversations, onAuthError]);

  // While anything is still being read, check its progress every two seconds.
  const processing = documents.some((d) => d.status === "processing");
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(() => loadDocuments().catch(onAuthError), 2000);
    return () => clearInterval(t);
  }, [processing, loadDocuments, onAuthError]);

  async function signOut() {
    await api("/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  async function deleteAccount() {
    if (!confirm("Delete your account? All your documents and chats are deleted for good.")) return;
    await api("/auth/account", { method: "DELETE" });
    router.replace("/login");
  }

  if (!email) {
    return <div className="flex h-full items-center justify-center text-sm text-stone-500">Loading…</div>;
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between border-b border-stone-200 bg-white px-4 py-2.5">
        <span className="font-semibold tracking-tight">DocChat</span>
        <div className="flex items-center gap-3 text-sm text-stone-600">
          <span className="hidden sm:inline">{email}</span>
          <button onClick={signOut} className="hover:text-stone-900">Sign out</button>
          <button onClick={deleteAccount} className="text-red-700 hover:text-red-900">Delete account</button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <DocumentsPanel
          documents={documents}
          conversations={conversations}
          activeConversationId={activeId}
          onSelectConversation={setActiveId}
          onNewChat={() => setActiveId(null)}
          onChanged={async () => {
            await loadDocuments();
            setReloadKey((k) => k + 1);
          }}
          onConversationsChanged={loadConversations}
        />
        <ChatPanel
          key={`${activeId ?? "new"}-${reloadKey}`}
          conversationId={activeId}
          hasDocuments={documents.some((d) => d.currentVersion !== null)}
          onConversationCreated={async (id) => {
            setActiveId(id);
            await loadConversations();
          }}
        />
      </div>
    </div>
  );
}
