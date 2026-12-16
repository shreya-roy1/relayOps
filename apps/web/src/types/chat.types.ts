export type RetrievalStrategy = 'hybrid' | 'bm25' | 'vector' | 'rrf';

export interface AgentTraceStep {
  id: string;
  tool: string;
  status: 'running' | 'completed';
  args?: Record<string, unknown>;
  summary?: string;
  durationMs?: number;
}

export interface CitationItem {
  chunkId: string;
  docId: string;
  docTitle: string;
  category: string;
  score: number;
  bm25Score: number;
  vectorScore: number;
  snippet: string;
}

export interface DoneMetadata {
  mode: 'gemini-react' | 'deterministic-fallback';
  totalLatencyMs: number;
  toolCalls: number;
}

export type Message = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  trace?: AgentTraceStep[];
  citations?: CitationItem[];
  metadata?: DoneMetadata;
};

export type StreamEvent =
  | { type: 'trace'; step: AgentTraceStep }
  | { type: 'citations'; citations: CitationItem[] }
  | { type: 'token'; token: string }
  | { type: 'done'; metadata?: DoneMetadata }
  | { type: 'error'; message: string };
