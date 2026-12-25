import { useEffect, useState } from 'react';
import type { RetrievalStrategy } from '../types/chat.types';
import { apiUrl } from '../utils/api';
import { CustomSelect } from './CustomSelect';

const KB_STRATEGY_OPTIONS: Array<{ value: RetrievalStrategy; label: string }> = [
  { value: 'hybrid', label: 'Hybrid (Weighted)' },
  { value: 'rrf', label: 'RRF (Rank Fusion)' },
  { value: 'bm25', label: 'BM25' },
  { value: 'vector', label: 'Vector' },
];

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

interface KnowledgeBaseProps {
  focusedDocId?: string | null;
  onClearFocus?: () => void;
  onCorpusChange?: () => void;
}

export function KnowledgeBase({
  focusedDocId,
  onClearFocus,
  onCorpusChange,
}: KnowledgeBaseProps) {
  const [docs, setDocs] = useState<RagDoc[]>([]);
  const [embeddingMode, setEmbeddingMode] = useState<string>('');
  const [storageMode, setStorageMode] = useState<string>('');
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Procurement / Policy');
  const [content, setContent] = useState('');
  const [ingesting, setIngesting] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');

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
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl('/rag/documents'));
      if (!res.ok) {
        throw new Error(`Failed to load documents (${res.status})`);
      }
      const data = await res.json();
      setDocs(data.documents ?? []);
      setEmbeddingMode(data.embeddingMode ?? '');
      setStorageMode(data.storageMode ?? '');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load documents');
    } finally {
      setLoadingDocs(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    fetch(apiUrl('/rag/documents'))
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load documents (${res.status})`);
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        setDocs(data.documents ?? []);
        setEmbeddingMode(data.embeddingMode ?? '');
        setStorageMode(data.storageMode ?? '');
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : 'Failed to load documents');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const uploadSingleFile = async (file: File) => {
    if (uploadingFile) return;
    setUploadingFile(true);
    setUploadStatus('');
    setErrorMsg('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (category.trim()) formData.append('category', category.trim());
      const res = await fetch(apiUrl('/rag/upload'), {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message ?? `Upload failed (${res.status})`);
      }
      const created = await res.json();
      setUploadStatus(`Indexed "${created.title}" (${created.chunkCount} chunks)`);
      await fetchDocs();
      onCorpusChange?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setUploadStatus(msg);
      setErrorMsg(msg);
    } finally {
      setUploadingFile(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (deletingId) return;
    setDeletingId(id);
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl(`/rag/documents/${encodeURIComponent(id)}`), {
        method: 'DELETE',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message ?? `Delete failed (${res.status})`);
      }
      if (focusedDocId === id) onClearFocus?.();
      if (expandedDocId === id) setExpandedDocId(null);
      setSuccessMsg(`Deleted document "${id}".`);
      await fetchDocs();
      onCorpusChange?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete document');
    } finally {
      setDeletingId(null);
    }
  };

  const handleIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim() || ingesting) return;
    setIngesting(true);
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl('/rag/ingest'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, category, content }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message ?? `Ingest failed (${res.status})`);
      }
      const created = await res.json();
      setTitle('');
      setContent('');
      setSuccessMsg(`Indexed "${created.title}" (${created.chunkCount} chunks).`);
      await fetchDocs();
      onCorpusChange?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to ingest document');
    } finally {
      setIngesting(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await uploadSingleFile(file);
    e.target.value = '';
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await uploadSingleFile(file);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || searching) return;
    setSearching(true);
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl('/rag/search'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, strategy, topK, alpha }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message ?? `Search failed (${res.status})`);
      }
      const data = await res.json();
      setHits(data.hits ?? []);
      setSearchMeta({
        latencyMs: data.latencyMs,
        embeddingMode: data.embeddingMode,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Search failed');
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
              {docs.length} documents · Store: <code>{storageMode || '...'}</code> · Embed:{' '}
              <code>{embeddingMode || 'loading...'}</code>
            </p>
          </div>
          <button
            className="btn-secondary btn-compact"
            onClick={fetchDocs}
            disabled={loadingDocs}
          >
            {loadingDocs ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        {errorMsg && <div className="error-banner">{errorMsg}</div>}
        {successMsg && <div className="success-banner">{successMsg}</div>}

        <div className="doc-list">
          {docs.map((doc) => {
            const isExpanded = expandedDocId === doc.id || focusedDocId === doc.id;
            return (
              <div
                key={doc.id}
                className={`doc-item clickable ${focusedDocId === doc.id ? 'focused' : ''}`}
                onClick={() => {
                  if (focusedDocId === doc.id) {
                    onClearFocus?.();
                    setExpandedDocId(null);
                  } else {
                    setExpandedDocId(expandedDocId === doc.id ? null : doc.id);
                  }
                }}
              >
                <div className="doc-item-top">
                  <span className="badge">{doc.category}</span>
                  <div className="doc-item-actions">
                    <span className="muted mono">{doc.chunkCount}c</span>
                    <button
                      type="button"
                      className="btn-delete-mini"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDelete(doc.id);
                      }}
                      disabled={deletingId === doc.id}
                      title="Delete document"
                    >
                      {deletingId === doc.id ? '…' : '×'}
                    </button>
                  </div>
                </div>
                <h3>{doc.title}</h3>
                <code className="doc-id">{doc.id}</code>
                <p className={`doc-preview ${isExpanded ? 'expanded' : ''}`}>
                  {isExpanded ? doc.content : `${doc.content.slice(0, 150)}…`}
                </p>
              </div>
            );
          })}
        </div>

        <form className="ingest-form" onSubmit={handleIngest}>
          <h3>Ingest SOP or Vendor Spec</h3>
          <div className="form-row">
            <input
              type="text"
              placeholder="Document title (e.g., Q1 Customs Brokerage SOP)"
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
            placeholder="Paste policy paragraphs, RFQ pricing tables, or SOP rules…"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            required
          />
          <button className="btn-primary" type="submit" disabled={ingesting}>
            {ingesting ? 'Chunking & Indexing…' : 'Ingest into Hybrid Index'}
          </button>

          <div
            className={`dropzone ${isDragging ? 'dragging' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => void handleDrop(e)}
          >
            <span className="dropzone-hint">
              {uploadStatus || 'Drag & drop .pdf, .csv, .txt, or .md here'}
            </span>
            <label className="btn-secondary btn-compact" style={{ cursor: 'pointer' }}>
              {uploadingFile ? 'Indexing…' : 'Browse File'}
              <input
                type="file"
                accept=".pdf,.csv,.txt,.md"
                onChange={handleFileUpload}
                disabled={uploadingFile}
                hidden
              />
            </label>
          </div>
        </form>
      </section>

      <section className="card">
        <div className="card-header">
          <div>
            <h2>Retrieval Score Inspector</h2>
            <p className="muted">
              Compare chunk-level Hybrid, RRF, BM25, and Vector similarity scores.
            </p>
          </div>
        </div>

        <form className="search-controls" onSubmit={handleSearch}>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Enter retrieval test query…"
          />
          <div className="controls-inline">
            <div className="select-inline-field">
              <span>Strategy</span>
              <CustomSelect
                value={strategy}
                onChange={setStrategy}
                options={KB_STRATEGY_OPTIONS}
                ariaLabel="Score inspector retrieval strategy"
              />
            </div>
            <label>
              Top-K <strong className="mono">{topK}</strong>
              <input
                type="range"
                min={1}
                max={10}
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value))}
              />
            </label>
            <label>
              Alpha <strong className="mono">{alpha.toFixed(2)}</strong>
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
              {searching ? 'Searching…' : 'Inspect Scores'}
            </button>
          </div>
        </form>

        {searchMeta && (
          <div className="meta-bar">
            <span className="meta-chip">{searchMeta.latencyMs} ms</span>
            <span className="meta-chip">{searchMeta.embeddingMode}</span>
            <span className="meta-chip">{hits.length} hits</span>
          </div>
        )}

        <div className="hits-list">
          {hits.map((hit, idx) => (
            <div key={hit.chunkId} className="hit-card">
              <div className="hit-header">
                <strong>
                  #{idx + 1}{' '}
                  <code className="inline-code">{hit.docId}</code>{' '}
                  <span className="muted">chunk {hit.chunkIndex}</span>
                </strong>
                <div className="score-pills">
                  <span className="score-pill hybrid">Final {hit.score.toFixed(3)}</span>
                  <span className="score-pill bm25">BM25 {hit.bm25Score.toFixed(3)}</span>
                  <span className="score-pill vector">Vec {hit.vectorScore.toFixed(3)}</span>
                </div>
              </div>
              <div className="score-bar-track" aria-hidden="true">
                <div
                  className="score-bar-fill final"
                  style={{ width: `${Math.max(4, Math.min(100, hit.score * 100))}%` }}
                />
              </div>
              <p className="hit-text">{hit.text}</p>
            </div>
          ))}
          {hits.length === 0 && (
            <p className="muted">
              Run a query above to inspect chunk-level retrieval scores.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
