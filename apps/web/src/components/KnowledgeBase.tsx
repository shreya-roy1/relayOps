import { useEffect, useRef, useState } from 'react';
import type { RetrievalStrategy } from '../types/chat.types';
import { apiUrl } from '../utils/api';
import { CustomSelect } from './CustomSelect';

const KB_STRATEGY_OPTIONS: Array<{ value: RetrievalStrategy; label: string }> = [
  { value: 'hybrid', label: 'Hybrid (Weighted)' },
  { value: 'rrf', label: 'RRF (Rank Fusion)' },
  { value: 'bm25', label: 'BM25' },
  { value: 'vector', label: 'Vector' },
];

// Core seeded SOPs cannot be deleted so grounding & benchmarks always stay intact
const PROTECTED_DOC_IDS = new Set([
  'rfq-vendor-comparison-q4',
  'freight-and-sla-policy',
  'invoice-discrepancy-sop',
  'cold-chain-risk-playbook',
]);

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

interface PendingDelete {
  doc: RagDoc;
  secondsLeft: number;
  timerId: number;
  tickId: number;
}

interface KnowledgeBaseProps {
  focusedDocId?: string | null;
  onClearFocus?: () => void;
  onCorpusChange?: () => void;
  onNotify?: (message: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

const DRAFT_STORAGE_KEY = 'relayops-kb-draft';

function loadSavedDraft(): { title: string; category: string; content: string } {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return { title: '', category: 'Procurement / Policy', content: '' };
    const parsed = JSON.parse(raw) as Partial<{
      title: string;
      category: string;
      content: string;
    }>;
    return {
      title: typeof parsed.title === 'string' ? parsed.title : '',
      category:
        typeof parsed.category === 'string'
          ? parsed.category
          : 'Procurement / Policy',
      content: typeof parsed.content === 'string' ? parsed.content : '',
    };
  } catch {
    return { title: '', category: 'Procurement / Policy', content: '' };
  }
}

export function KnowledgeBase({
  focusedDocId,
  onClearFocus,
  onCorpusChange,
  onNotify,
}: KnowledgeBaseProps) {
  const [initialDraft] = useState(loadSavedDraft);
  const [docs, setDocs] = useState<RagDoc[]>([]);
  const [embeddingMode, setEmbeddingMode] = useState<string>('');
  const [storageMode, setStorageMode] = useState<string>('');
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [docFilter, setDocFilter] = useState('');
  const [debouncedFilter, setDebouncedFilter] = useState('');
  const filterInputRef = useRef<HTMLInputElement | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const deleteTimerRef = useRef<number | null>(null);
  const deleteTickRef = useRef<number | null>(null);

  const [title, setTitle] = useState(initialDraft.title);
  const [category, setCategory] = useState(initialDraft.category);
  const [content, setContent] = useState(initialDraft.content);
  const [draftDirty, setDraftDirty] = useState(false);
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

  const fetchDocs = async (announce = false) => {
    setLoadingDocs(true);
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl('/rag/documents'), { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`Failed to load documents (${res.status})`);
      }
      const data = await res.json();
      const loaded = (data.documents ?? []) as RagDoc[];
      setDocs(loaded);
      setEmbeddingMode(data.embeddingMode ?? '');
      setStorageMode(data.storageMode ?? '');
      onCorpusChange?.();
      if (announce) {
        const msg = `Synced ${loaded.length} document${loaded.length === 1 ? '' : 's'}.`;
        setSuccessMsg(msg);
        onNotify?.(msg, 'info');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load documents';
      setErrorMsg(msg);
      onNotify?.(msg, 'error');
    } finally {
      setLoadingDocs(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    fetch(apiUrl('/rag/documents'), { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load documents (${res.status})`);
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        setDocs(data.documents ?? []);
        setEmbeddingMode(data.embeddingMode ?? '');
        setStorageMode(data.storageMode ?? '');
        setLoadingDocs(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : 'Failed to load documents');
        setLoadingDocs(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Cleanup any pending timers ONLY on unmount (refs avoid clearing on tick)
  useEffect(() => {
    return () => {
      if (deleteTimerRef.current !== null) {
        window.clearTimeout(deleteTimerRef.current);
      }
      if (deleteTickRef.current !== null) {
        window.clearInterval(deleteTickRef.current);
      }
    };
  }, []);

  // Autosave draft to localStorage; only warn on refresh when actively edited this session
  useEffect(() => {
    try {
      if (title.trim() || content.trim()) {
        localStorage.setItem(
          DRAFT_STORAGE_KEY,
          JSON.stringify({ title, category, content }),
        );
      } else {
        localStorage.removeItem(DRAFT_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }

    if (!draftDirty || (!title.trim() && !content.trim())) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [title, category, content, draftDirty]);

  // Debounce document filter input (150ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedFilter(docFilter);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [docFilter]);

  const commitDelete = async (doc: RagDoc) => {
    try {
      const res = await fetch(apiUrl(`/rag/documents/${encodeURIComponent(doc.id)}`), {
        method: 'DELETE',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message ?? `Delete failed (${res.status})`);
      }
      const msg = `Deleted "${doc.title}".`;
      setSuccessMsg(msg);
      onNotify?.(msg, 'info');
      onCorpusChange?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete document';
      setErrorMsg(msg);
      onNotify?.(msg, 'error');
      // Restore document on failure
      setDocs((prev) => (prev.some((d) => d.id === doc.id) ? prev : [doc, ...prev]));
    }
  };

  const scheduleDelete = (doc: RagDoc) => {
    if (PROTECTED_DOC_IDS.has(doc.id)) return;

    // If another delete is already pending, finalize it immediately
    if (pendingDelete) {
      if (deleteTimerRef.current !== null) {
        window.clearTimeout(deleteTimerRef.current);
        deleteTimerRef.current = null;
      }
      if (deleteTickRef.current !== null) {
        window.clearInterval(deleteTickRef.current);
        deleteTickRef.current = null;
      }
      void commitDelete(pendingDelete.doc);
    }

    setErrorMsg('');
    setSuccessMsg('');
    if (focusedDocId === doc.id) onClearFocus?.();
    if (expandedDocId === doc.id) setExpandedDocId(null);

    // Optimistically hide from list for 5s undo window
    setDocs((prev) => prev.filter((d) => d.id !== doc.id));

    const tickId = window.setInterval(() => {
      setPendingDelete((prev) =>
        prev && prev.doc.id === doc.id
          ? { ...prev, secondsLeft: Math.max(0, prev.secondsLeft - 1) }
          : prev,
      );
    }, 1000);
    deleteTickRef.current = tickId;

    const timerId = window.setTimeout(() => {
      window.clearInterval(tickId);
      deleteTickRef.current = null;
      deleteTimerRef.current = null;
      setPendingDelete(null);
      void commitDelete(doc);
    }, 5000);
    deleteTimerRef.current = timerId;

    setPendingDelete({ doc, secondsLeft: 5, timerId, tickId });
  };

  const handleUndoDelete = () => {
    if (!pendingDelete) return;
    if (deleteTimerRef.current !== null) {
      window.clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = null;
    }
    if (deleteTickRef.current !== null) {
      window.clearInterval(deleteTickRef.current);
      deleteTickRef.current = null;
    }
    const restored = pendingDelete.doc;
    setPendingDelete(null);
    setDocs((prev) =>
      [restored, ...prev.filter((d) => d.id !== restored.id)].sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      ),
    );
    const msg = `Restored "${restored.title}".`;
    setSuccessMsg(msg);
    onNotify?.(msg, 'success');
  };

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
      const msg = `Indexed "${created.title}" (${created.chunkCount} chunks).`;
      setUploadStatus(msg);
      setSuccessMsg(msg);
      onNotify?.(msg, 'success');
      await fetchDocs();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setUploadStatus(msg);
      setErrorMsg(msg);
      onNotify?.(msg, 'error');
    } finally {
      setUploadingFile(false);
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
      setDraftDirty(false);
      try {
        localStorage.removeItem(DRAFT_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
      const msg = `Indexed "${created.title}" (${created.chunkCount} chunks).`;
      setSuccessMsg(msg);
      onNotify?.(msg, 'success');
      await fetchDocs();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to ingest document';
      setErrorMsg(msg);
      onNotify?.(msg, 'error');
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
    if (!query.trim()) return;
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setSearching(true);
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl('/rag/search'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, strategy, topK, alpha }),
        signal: controller.signal,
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
      onNotify?.(
        `Score Inspector: ${(data.hits ?? []).length} hit(s) in ${data.latencyMs} ms.`,
        'info',
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : 'Search failed';
      setErrorMsg(msg);
      onNotify?.(msg, 'error');
    } finally {
      if (searchAbortRef.current === controller) {
        setSearching(false);
        searchAbortRef.current = null;
      }
    }
  };

  const filteredDocs = debouncedFilter.trim()
    ? docs.filter((d) =>
        `${d.title} ${d.id} ${d.category} ${d.content}`
          .toLowerCase()
          .includes(debouncedFilter.trim().toLowerCase()),
      )
    : docs;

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
          <div className="doc-item-actions">
            <div className={`search-expand ${filterOpen || docFilter ? 'expanded' : ''}`}>
              <button
                type="button"
                className="search-expand-btn"
                onClick={() => {
                  setFilterOpen(true);
                  window.setTimeout(() => filterInputRef.current?.focus(), 40);
                }}
                aria-label="Filter documents"
                title="Search documents"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
              </button>
              <input
                ref={filterInputRef}
                type="text"
                placeholder="Search docs…"
                value={docFilter}
                onChange={(e) => setDocFilter(e.target.value)}
                onBlur={() => {
                  if (!docFilter.trim()) setFilterOpen(false);
                }}
              />
              {docFilter && (
                <button
                  type="button"
                  className="search-expand-btn"
                  aria-label="Clear search"
                  title="Clear search"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setDocFilter('');
                    setDebouncedFilter('');
                    filterInputRef.current?.focus();
                  }}
                >
                  ×
                </button>
              )}
            </div>
            <button
              type="button"
              className={`btn-secondary btn-compact ${loadingDocs ? 'btn-loading' : ''}`}
              onClick={() => void fetchDocs(true)}
              disabled={loadingDocs}
            >
              {loadingDocs ? 'Syncing…' : 'Refresh'}
            </button>
          </div>
        </div>

        {errorMsg && <div className="error-banner">{errorMsg}</div>}
        {successMsg && !pendingDelete && <div className="success-banner">{successMsg}</div>}

        {pendingDelete && (
          <div className="undo-banner" role="status">
            <span>
              Removing <strong>{pendingDelete.doc.title}</strong> in{' '}
              <strong className="mono">{pendingDelete.secondsLeft}s</strong>…
            </span>
            <button
              type="button"
              className="btn-secondary btn-compact"
              onClick={handleUndoDelete}
            >
              Undo
            </button>
          </div>
        )}

        <div className="doc-list">
          {loadingDocs && docs.length === 0 ? (
            [0, 1, 2, 3].map((i) => (
              <div key={`skel-${i}`} className="skeleton-card" aria-hidden="true">
                <div className="skeleton-line short" />
                <div className="skeleton-line med" />
                <div className="skeleton-line" />
              </div>
            ))
          ) : filteredDocs.length === 0 ? (
            <p className="muted" style={{ gridColumn: '1 / -1' }}>
              No documents match <code>{debouncedFilter}</code>.
            </p>
          ) : (
            filteredDocs.map((doc) => {
              const isExpanded = expandedDocId === doc.id || focusedDocId === doc.id;
              const isProtected = PROTECTED_DOC_IDS.has(doc.id);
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
                      {isProtected ? (
                        <span className="core-pill" title="Core policy SOP (protected)">
                          Core
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="btn-delete-mini"
                          onClick={(e) => {
                            e.stopPropagation();
                            scheduleDelete(doc);
                          }}
                          title="Delete document (5s undo)"
                          aria-label={`Delete ${doc.title}`}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </div>
                  <h3>{doc.title}</h3>
                  <code className="doc-id">{doc.id}</code>
                  <p className={`doc-preview ${isExpanded ? 'expanded' : ''}`}>
                    {isExpanded ? doc.content : `${doc.content.slice(0, 150)}…`}
                  </p>
                </div>
              );
            })
          )}
        </div>

        <form className="ingest-form" onSubmit={handleIngest}>
          <div className="doc-item-top" style={{ marginBottom: 0 }}>
            <h3>Ingest Custom SOP or Vendor Spec</h3>
            {(title.trim() || content.trim()) && (
              <button
                type="button"
                className="icon-btn-subtle"
                onClick={() => {
                  setTitle('');
                  setContent('');
                  setDraftDirty(false);
                  try {
                    localStorage.removeItem(DRAFT_STORAGE_KEY);
                  } catch {
                    // Ignore
                  }
                }}
              >
                Clear draft
              </button>
            )}
          </div>
          <div className="form-row">
            <input
              type="text"
              placeholder="Document title (e.g., Q1 Customs Brokerage SOP)"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setDraftDirty(true);
              }}
              required
            />
            <input
              type="text"
              placeholder="Category"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setDraftDirty(true);
              }}
            />
          </div>
          <textarea
            rows={4}
            placeholder="Paste policy paragraphs, RFQ pricing tables, or SOP rules…"
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              setDraftDirty(true);
            }}
            required
          />
          <button
            className={`btn-primary ${ingesting ? 'btn-loading' : ''}`}
            type="submit"
            disabled={ingesting || !title.trim() || !content.trim()}
            title={
              !title.trim() || !content.trim()
                ? 'Enter both a title and document content to index'
                : 'Chunk and index document'
            }
          >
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
