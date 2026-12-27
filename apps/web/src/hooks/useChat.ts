import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AgentTraceStep,
  CitationItem,
  DoneMetadata,
  Message,
  RetrievalStrategy,
} from '../types/chat.types';
import { apiUrl } from '../utils/api';
import { parseSseLines } from '../utils/sse.utils';

export interface ThreadSummary {
  id: string;
  title: string;
  messageCount: number;
  updatedAt: string;
}

const WELCOME_MESSAGE: Message = {
  id: 'welcome',
  role: 'assistant',
  content:
    'Welcome to RelayOps. Ask about RFQ-2026-884 vendor landed costs, ERP stockout risks (SNS-TEMP-400, VALVE-IND-22, PKG-COLD-08), freight authorization rules, 3-way invoice tolerances, or cold-chain excursions.',
};

export function useChat() {
  const [input, setInput] = useState('');
  const [strategy, setStrategy] = useState<RetrievalStrategy>('hybrid');
  const [topK, setTopK] = useState<number>(4);
  const [alpha, setAlpha] = useState<number>(0.6);

  const [messages, setMessages] = useState<Message[]>([WELCOME_MESSAGE]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);

  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingContent, setStreamingContent] = useState('');
  const [liveTrace, setLiveTrace] = useState<AgentTraceStep[]>([]);
  const [liveCitations, setLiveCitations] = useState<CitationItem[]>([]);

  const abortControllerRef = useRef<AbortController | null>(null);

  const fetchThreads = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/chat/threads'));
      if (!res.ok) return;
      const data = await res.json();
      setThreads(data.threads ?? []);
    } catch {
      // Non-blocking
    }
  }, []);

  const persistThread = useCallback(
    async (id: string | null, nextMessages: Message[]) => {
      const realMessages = nextMessages.filter((m) => m.id !== 'welcome');
      if (realMessages.length === 0) return;

      try {
        const res = await fetch(apiUrl('/chat/threads'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: id ?? undefined, messages: realMessages }),
        });
        if (!res.ok) return;
        const saved = await res.json();
        if (saved?.id) {
          setThreadId(saved.id);
        }
        await fetchThreads();
      } catch {
        // Non-blocking
      }
    },
    [fetchThreads],
  );

  const loadThread = useCallback(async (id: string) => {
    abortControllerRef.current?.abort();
    try {
      const res = await fetch(apiUrl(`/chat/threads/${encodeURIComponent(id)}`));
      if (!res.ok) return false;
      const data = await res.json();
      setThreadId(data.id);
      setMessages([WELCOME_MESSAGE, ...(data.messages ?? [])]);
      return true;
    } catch {
      return false;
    }
  }, []);

  const deleteThread = useCallback(
    async (id: string) => {
      try {
        await fetch(apiUrl(`/chat/threads/${encodeURIComponent(id)}`), {
          method: 'DELETE',
        });
        if (threadId === id) {
          setThreadId(null);
          setMessages([WELCOME_MESSAGE]);
          const url = new URL(window.location.href);
          url.searchParams.delete('thread');
          window.history.replaceState({}, '', url.toString());
        }
        await fetchThreads();
      } catch {
        // Non-blocking
      }
    },
    [threadId, fetchThreads],
  );

  const renameThread = useCallback(
    async (id: string, title: string) => {
      const clean = title.trim();
      if (!clean) return false;
      try {
        const res = await fetch(
          apiUrl(`/chat/threads/${encodeURIComponent(id)}`),
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: clean }),
          },
        );
        if (!res.ok) return false;
        await fetchThreads();
        return true;
      } catch {
        return false;
      }
    },
    [fetchThreads],
  );

  const removeThreadLocal = useCallback((id: string) => {
    setThreads((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const restoreThreadLocal = useCallback((thread: ThreadSummary) => {
    setThreads((prev) => {
      if (prev.some((t) => t.id === thread.id)) return prev;
      return [thread, ...prev].sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      );
    });
  }, []);

  useEffect(() => {
    void fetchThreads();
    const initialThread = new URLSearchParams(window.location.search).get('thread');
    if (initialThread) {
      void loadThread(initialThread);
    }
  }, [fetchThreads, loadThread]);

  const upsertTrace = (
    list: AgentTraceStep[],
    incoming: AgentTraceStep,
  ): AgentTraceStep[] => {
    const idx = list.findIndex((s) => s.id === incoming.id);
    if (idx === -1) return [...list, incoming];
    const next = [...list];
    next[idx] = incoming;
    return next;
  };

  const send = async (overridePrompt?: string) => {
    const prompt = (overridePrompt ?? input).trim();
    if (!prompt || isStreaming) return;

    const userMessage: Message = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: prompt,
    };

    const history = messages
      .filter((m) => m.id !== 'welcome')
      .slice(-10)
      .map((m) => ({ role: m.role, content: m.content }));

    const nextWithUser = [...messages, userMessage];
    setMessages(nextWithUser);
    if (!overridePrompt) setInput('');
    setStreamingContent('');
    setLiveTrace([]);
    setLiveCitations([]);
    setIsStreaming(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    let fullContent = '';
    let collectedTrace: AgentTraceStep[] = [];
    let collectedCitations: CitationItem[] = [];
    let doneMetadata: DoneMetadata | undefined;

    try {
      const response = await fetch(apiUrl('/chat/stream'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, history, strategy, topK, alpha }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        if (
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504
        ) {
          throw new Error(
            `Backend server is unavailable (HTTP ${response.status}). Make sure the API server is running on port 3000, then click Retry.`,
          );
        }
        throw new Error(`Request failed (HTTP ${response.status})`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const parsed = parseSseLines(buffer);
        buffer = parsed.rest;

        for (const event of parsed.events) {
          if (event.type === 'trace') {
            collectedTrace = upsertTrace(collectedTrace, event.step);
            setLiveTrace(collectedTrace);
          } else if (event.type === 'citations') {
            collectedCitations = event.citations;
            setLiveCitations(collectedCitations);
          } else if (event.type === 'token') {
            fullContent += event.token;
            setStreamingContent(fullContent);
          } else if (event.type === 'done') {
            doneMetadata = event.metadata;
          } else if (event.type === 'error') {
            fullContent += `\n\n[Error] ${event.message}`;
            setStreamingContent(fullContent);
          }
        }
      }

      if (fullContent || collectedTrace.length > 0) {
        const assistantMessage: Message = {
          id: `assistant-${Date.now()}`,
          role: 'assistant',
          content: fullContent || 'Completed.',
          trace: collectedTrace,
          citations: collectedCitations,
          metadata: doneMetadata,
        };
        const finalMessages = [...nextWithUser, assistantMessage];
        setMessages(finalMessages);
        void persistThread(threadId, finalMessages);
      }
    } catch (error: unknown) {
      if (error instanceof Error && error.name !== 'AbortError') {
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'assistant',
            content: `Error: ${error.message}`,
          },
        ]);
      }
    } finally {
      setIsStreaming(false);
      setStreamingContent('');
      setLiveTrace([]);
      setLiveCitations([]);
      abortControllerRef.current = null;
    }
  };

  const stop = () => {
    abortControllerRef.current?.abort();
  };

  const clearMessages = () => {
    abortControllerRef.current?.abort();
    setThreadId(null);
    setMessages([WELCOME_MESSAGE]);
    setStreamingContent('');
    setLiveTrace([]);
    setLiveCitations([]);
    const url = new URL(window.location.href);
    url.searchParams.delete('thread');
    window.history.replaceState({}, '', url.toString());
  };

  return {
    input,
    setInput,
    strategy,
    setStrategy,
    topK,
    setTopK,
    alpha,
    setAlpha,
    messages,
    threadId,
    threads,
    loadThread,
    renameThread,
    deleteThread,
    removeThreadLocal,
    restoreThreadLocal,
    isStreaming,
    streamingContent,
    liveTrace,
    liveCitations,
    send,
    stop,
    clearMessages,
  };
}
