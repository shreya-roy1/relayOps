export type RetrievalStrategy = 'hybrid' | 'bm25' | 'vector' | 'rrf';

export interface RagDocumentInput {
  id?: string;
  title: string;
  category?: string;
  content: string;
}

export interface RagDocument {
  id: string;
  title: string;
  category: string;
  updatedAt: string;
  content: string;
  chunkCount: number;
}

export interface RagChunk {
  id: string;
  docId: string;
  docTitle: string;
  category: string;
  chunkIndex: number;
  text: string;
  tokens: string[];
  embedding: number[];
}

export interface RagSearchOptions {
  query: string;
  strategy?: RetrievalStrategy;
  topK?: number;
  alpha?: number;
}

export interface RagHit {
  chunkId: string;
  docId: string;
  docTitle: string;
  category: string;
  chunkIndex: number;
  text: string;
  score: number;
  bm25Score: number;
  vectorScore: number;
}

export interface RagSearchResponse {
  query: string;
  strategy: RetrievalStrategy;
  topK: number;
  alpha: number;
  latencyMs: number;
  embeddingMode: 'gemini-text-embedding-004' | 'deterministic-hash-128d';
  storageMode: 'neon-pgvector' | 'in-memory';
  hits: RagHit[];
}
