import { useEffect, useState } from 'react';
import type { RetrievalStrategy } from '../types/chat.types';

interface RagDoc {
  id: string;
  title: string;
  category: string;
  updatedAt: string;
  content: string;
  chunkCount: number;
}

interface SearchHit {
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

export function KnowledgeBase() {
  const [docs, setDocs] = useState<RagDoc[]>([]);
  const [embeddingMode, setEmbeddingMode] = useState<string>('');
  const [loadingDocs, setLoadingDocs] = useState(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Procurement / Policy');
  const [content, setContent] = useState('');
  const [ingesting, setIngesting] = useState(false);

  const [query, setQuery] = useState('SNS-TEMP-400 tariff defect rate landed cost');
  const [strategy, setStrategy] = useState<RetrievalStrategy>('hybrid');
  const [topK, setTopK] = useState(4);
  const [alpha, setAlpha] = useState(0.6);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searchMeta, setSearchMeta] = useState<{
    latencyMs: number;
    embeddingMode: string;
  } | null>(null);
  const [searching, setSearching] = useState(false);

  const fetchDocs = async () => {
    setLoadingDocs(true);
    try {
      const res = await fetch('/rag/documents');
      const data = await res.json();
      setDocs(data.documents ?? []);
      setEmbeddingMode(data.embeddingMode ?? '');
    } finally {
      setLoadingDocs(false);
    }
  };

  useEffect(() => {
    void fetchDocs();
  }, []);

  const handleIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim() || ingesting) return;
    setIngesting(true);
    try {
      await fetch('/rag/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, category, content }),
      });
      setTitle('');
      setContent('');
      await fetchDocs();
    } finally {
      setIngesting(false);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || searching) return;
    setSearching(true);
    try {
      const res = await fetch('/rag/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, strategy, topK, alpha }),
      });
      const data = await res.json();
      setHits(data.hits ?? []);
      setSearchMeta({
        latencyMs: data.latencyMs,
        embeddingMode: data.embeddingMode,
      });
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="panel-grid">
      <section className="card">
        <div className="card-header">
          <div>
            <h2>Indexed Supply Chain Corpus</h2>
            <p className="muted">
              {docs.length} documents indexed • Embedding engine:{' '}
              <code>{embeddingMode || 'loading...'}</code>
            </p>
          </div>
          <button className="btn-secondary" onClick={fetchDocs} disabled={loadingDocs}>
            {loadingDocs ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        <div className="doc-list">
          {docs.map((doc) => (
            <div key={doc.id} className="doc-item">
              <div className="doc-item-top">
                <span className="badge">{doc.category}</span>
                <span className="muted">{doc.chunkCount} chunks</span>
              </div>
              <h3>{doc.title}</h3>
              <code className="doc-id">{doc.id}</code>
              <p className="doc-preview">{doc.content.slice(0, 180)}...</p>
            </div>
          ))}
        </div>

        <form className="ingest-form" onSubmit={handleIngest}>
          <h3>Ingest Custom SOP / Vendor Spec</h3>
          <div className="form-row">
            <input
              type="text"
              placeholder="Document Title (e.g., Q1 Customs Brokerage SOP)"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
            <input
              type="text"
              placeholder="Category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            />
          </div>
          <textarea
            rows={4}
            placeholder="Paste policy paragraphs, RFQ pricing tables, or SOP rules..."
            value={content}
            onChange={(e) => setContent(e.target.value)}
            required
          />
          <button className="btn-primary" type="submit" disabled={ingesting}>
            {ingesting ? 'Chunking & Indexing...' : 'Ingest into Hybrid Index'}
          </button>
        </form>
      </section>

      <section className="card">
        <div className="card-header">
          <div>
            <h2>Retrieval Score Inspector</h2>
            <p className="muted">
              Inspect Hybrid (`alpha * vector + (1 - alpha) * bm25`), BM25, and Vector scores per chunk.
            </p>
          </div>
        </div>

        <form className="search-controls" onSubmit={handleSearch}>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Enter retrieval test query..."
          />
          <div className="controls-inline">
            <label>
              Strategy
              <select
                value={strategy}
                onChange={(e) => setStrategy(e.target.value as RetrievalStrategy)}
              >
                <option value="hybrid">Hybrid</option>
                <option value="bm25">BM25</option>
                <option value="vector">Vector</option>
              </select>
            </label>
            <label>
              Top-K: {topK}
              <input
                type="range"
                min={1}
                max={10}
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value))}
              />
            </label>
            <label>
              Alpha: {alpha.toFixed(2)}
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={alpha}
                onChange={(e) => setAlpha(Number(e.target.value))}
              />
            </label>
            <button className="btn-primary" type="submit" disabled={searching}>
              {searching ? 'Searching...' : 'Inspect Scores'}
            </button>
          </div>
        </form>

        {searchMeta && (
          <div className="meta-bar">
            <span>Latency: {searchMeta.latencyMs} ms</span>
            <span>Mode: {searchMeta.embeddingMode}</span>
            <span>Hits: {hits.length}</span>
          </div>
        )}

        <div className="hits-list">
          {hits.map((hit, idx) => (
            <div key={hit.chunkId} className="hit-card">
              <div className="hit-header">
                <strong>
                  #{idx + 1} [{hit.docId}] (chunk {hit.chunkIndex})
                </strong>
                <div className="score-pills">
                  <span className="score-pill hybrid">Final: {hit.score.toFixed(3)}</span>
                  <span className="score-pill bm25">BM25: {hit.bm25Score.toFixed(3)}</span>
                  <span className="score-pill vector">Vec: {hit.vectorScore.toFixed(3)}</span>
                </div>
              </div>
              <p className="hit-text">{hit.text}</p>
            </div>
          ))}
          {hits.length === 0 && (
            <p className="muted">Run a query above to inspect chunk-level retrieval scores.</p>
          )}
        </div>
      </section>
    </div>
  );
}
