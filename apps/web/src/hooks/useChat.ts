import { useRef, useState } from 'react';
import type {
  AgentTraceStep,
  CitationItem,
  DoneMetadata,
  Message,
  RetrievalStrategy,
} from '../types/chat.types';
import { apiUrl } from '../utils/api';
import { parseSseLines } from '../utils/sse.utils';

export function useChat() {
  const [input, setInput] = useState('');
  const [strategy, setStrategy] = useState<RetrievalStrategy>('hybrid');
  const [topK, setTopK] = useState<number>(4);
  const [alpha, setAlpha] = useState<number>(0.6);

  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Welcome to SupplyChain Agentic RAG Studio. Ask about RFQ-2026-884 vendor landed costs, ERP stockout risks (SNS-TEMP-400, VALVE-IND-22, PKG-COLD-08), freight authorization rules, 3-way invoice tolerances, or cold-chain excursions.',
    },
  ]);

  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingContent, setStreamingContent] = useState('');
  const [liveTrace, setLiveTrace] = useState<AgentTraceStep[]>([]);
  const [liveCitations, setLiveCitations] = useState<CitationItem[]>([]);

  const abortControllerRef = useRef<AbortController | null>(null);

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

    setMessages((prev) => [...prev, userMessage]);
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
        throw new Error(`Request failed: ${response.status}`);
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
        setMessages((prev) => [...prev, assistantMessage]);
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
    setMessages((prev) => prev.slice(0, 1));
    setStreamingContent('');
    setLiveTrace([]);
    setLiveCitations([]);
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
    isStreaming,
    streamingContent,
    liveTrace,
    liveCitations,
    send,
    stop,
    clearMessages,
  };
}
