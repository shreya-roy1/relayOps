import { useCallback, useEffect, useRef, useState } from 'react';
import { ErpInventory } from './components/ErpInventory';
import { EvalLab } from './components/EvalLab';
import { KnowledgeBase } from './components/KnowledgeBase';
import { MarkdownText } from './components/MarkdownText';
import { useChat } from './hooks/useChat';
import type { RetrievalStrategy } from './types/chat.types';
import { apiUrl } from './utils/api';
import { exportMarkdownReport } from './utils/export.utils';
import './App.css';

type Tab = 'chat' | 'erp' | 'kb' | 'eval';
type Theme = 'dark' | 'light';

const STARTER_PROMPTS = [
  {
    tag: 'RFQ & Landed Cost',
    prompt:
      'Compare RFQ-2026-884 landed cost for 500 units of SNS-TEMP-400 and check current ERP stockout risk.',
  },
  {
    tag: 'Cold Chain Risk',
    prompt:
      'We have a 9.2°C excursion for 35 minutes on SNS-TEMP-400. What does the cold-chain playbook require?',
  },
  {
    tag: 'Freight & SLA Policy',
    prompt:
      'Who approves a $6,500 expedited air freight surcharge, and what is our Tier-1 OTIF penalty?',
  },
  {
    tag: 'AP / 3-Way Match',
    prompt:
      'An invoice for SNS-TEMP-400 is $3,200 over PO price. Explain the 3-way matching tolerance and escalation path.',
  },
];

function getInitialTheme(): Theme {
  try {
    const saved = localStorage.getItem('relayops-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore storage errors
  }
  return 'dark';
}

function App() {
  const [activeTab, setActiveTab] = useState<Tab>('chat');
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [focusedDocId, setFocusedDocId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [statusInfo, setStatusInfo] = useState<{
    agentMode: string;
    embeddingMode: string;
    storageMode?: string;
    indexedDocuments: number;
  } | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const chatInputRef = useRef<HTMLInputElement | null>(null);

  const {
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
    deleteThread,
    isStreaming,
    streamingContent,
    liveTrace,
    liveCitations,
    send,
    stop,
    clearMessages,
  } = useChat();

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('relayops-theme', theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  const refreshStatus = useCallback(() => {
    fetch(apiUrl('/chat/status'))
      .then((r) => r.json())
      .then((d) => setStatusInfo(d))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (activeTab === 'chat' && (messages.length > 1 || isStreaming)) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [activeTab, messages, streamingContent, isStreaming]);

  // Keyboard shortcuts: Cmd/Ctrl+K or '/' focuses chat input, Esc stops streaming
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setActiveTab('chat');
        window.setTimeout(() => chatInputRef.current?.focus(), 0);
      } else if (e.key === '/' && !isTyping) {
        e.preventDefault();
        setActiveTab('chat');
        window.setTimeout(() => chatInputRef.current?.focus(), 0);
      } else if (e.key === 'Escape' && isStreaming) {
        e.preventDefault();
        stop();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isStreaming, stop]);

  const openCitationInKb = (docId: string) => {
    setFocusedDocId(docId);
    setActiveTab('kb');
  };

  const handleAnalyzeFromErp = (prompt: string) => {
    setActiveTab('chat');
    void send(prompt);
  };

  const handleCopy = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1600);
    });
  };

  const handleCopyPermalink = () => {
    if (!threadId) return;
    const url = new URL(window.location.href);
    url.searchParams.set('thread', threadId);
    void navigator.clipboard?.writeText(url.toString()).then(() => {
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 1600);
    });
  };

  const isEmptyChat = messages.length <= 1 && !isStreaming;

  return (
    <div className="studio-shell">
      <header className="studio-header">
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2L3 7l9 5 9-5-9-5z" />
              <path d="M3 17l9 5 9-5" />
              <path d="M3 12l9 5 9-5" />
            </svg>
          </div>
          <div>
            <h1>RelayOps</h1>
            <p className="subtitle">
              Supply Chain Agentic RAG Studio · Procurement, Cold-Chain &amp; ERP Copilot
            </p>
          </div>
        </div>

        <div className="header-status">
          {statusInfo && (
            <>
              <span className="status-pill" title="Active orchestration mode">
                <span className="live-dot" />
                <span className="status-pill-label">Agent</span>
                {statusInfo.agentMode}
              </span>
              {statusInfo.storageMode && (
                <span className="status-pill">
                  <span className="status-pill-label">Store</span>
                  {statusInfo.storageMode}
                </span>
              )}
              <span className="status-pill">
                <span className="status-pill-label">Docs</span>
                {statusInfo.indexedDocuments}
              </span>
            </>
          )}
          <button
            type="button"
            className="theme-toggle-btn"
            onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            aria-label="Toggle color theme"
          >
            {theme === 'dark' ? (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="5" />
                <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            )}
          </button>
        </div>
      </header>

      <nav className="tab-bar" role="tablist" aria-label="Workspace views">
        <button
          role="tab"
          aria-selected={activeTab === 'chat'}
          className={`tab-btn ${activeTab === 'chat' ? 'active' : ''}`}
          onClick={() => setActiveTab('chat')}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          Agent Chat
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'erp'}
          className={`tab-btn ${activeTab === 'erp' ? 'active' : ''}`}
          onClick={() => setActiveTab('erp')}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
            <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
            <line x1="12" y1="22.08" x2="12" y2="12" />
          </svg>
          ERP Inventory
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'kb'}
          className={`tab-btn ${activeTab === 'kb' ? 'active' : ''}`}
          onClick={() => setActiveTab('kb')}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
            <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
          </svg>
          Knowledge Base
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'eval'}
          className={`tab-btn ${activeTab === 'eval' ? 'active' : ''}`}
          onClick={() => setActiveTab('eval')}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 3v18h18" />
            <path d="M18 17V9" />
            <path d="M13 17V5" />
            <path d="M8 17v-3" />
          </svg>
          Eval Lab
        </button>
      </nav>

      <main className="studio-main" key={activeTab}>
        {activeTab === 'chat' && (
          <div className="chat-layout">
            <div className="chat-toolbar">
              <div className="toolbar-left">
                <button
                  type="button"
                  className={`btn-secondary btn-compact ${showHistory ? 'active-toggle' : ''}`}
                  onClick={() => setShowHistory((v) => !v)}
                >
                  History ({threads.length})
                </button>
                {messages.length > 1 && (
                  <button
                    type="button"
                    className="btn-secondary btn-compact"
                    onClick={clearMessages}
                    disabled={isStreaming}
                  >
                    New Chat
                  </button>
                )}
                {threadId && (
                  <button
                    type="button"
                    className="btn-secondary btn-compact"
                    onClick={handleCopyPermalink}
                    title="Copy shareable thread link"
                  >
                    {linkCopied ? '✓ Link Copied' : 'Share Link'}
                  </button>
                )}
              </div>

              <div className="rag-selectors">
                <label>
                  Strategy
                  <select
                    value={strategy}
                    onChange={(e) => setStrategy(e.target.value as RetrievalStrategy)}
                    disabled={isStreaming}
                  >
                    <option value="hybrid">Hybrid</option>
                    <option value="rrf">RRF</option>
                    <option value="bm25">BM25</option>
                    <option value="vector">Vector</option>
                  </select>
                </label>
                <label>
                  Top-K
                  <select
                    value={topK}
                    onChange={(e) => setTopK(Number(e.target.value))}
                    disabled={isStreaming}
                  >
                    {[2, 3, 4, 5, 6].map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </label>
                {strategy === 'hybrid' && (
                  <label className="alpha-label" title="Vector weight in hybrid score">
                    Alpha <strong className="mono">{alpha.toFixed(2)}</strong>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={alpha}
                      onChange={(e) => setAlpha(Number(e.target.value))}
                      disabled={isStreaming}
                    />
                  </label>
                )}
              </div>
            </div>

            {showHistory && (
              <div className="history-drawer">
                {threads.length === 0 ? (
                  <p className="muted" style={{ margin: 0 }}>
                    No saved conversations yet. Send a message to auto-save a thread.
                  </p>
                ) : (
                  <div className="history-list">
                    {threads.map((t) => (
                      <div
                        key={t.id}
                        className={`history-item ${t.id === threadId ? 'active' : ''}`}
                        onClick={() => {
                          void loadThread(t.id);
                          setShowHistory(false);
                        }}
                      >
                        <div className="history-item-main">
                          <span className="history-title">{t.title}</span>
                          <span className="muted mono">
                            {t.messageCount} msgs · {new Date(t.updatedAt).toLocaleDateString()}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn-delete-mini"
                          onClick={(e) => {
                            e.stopPropagation();
                            void deleteThread(t.id);
                          }}
                          title="Delete thread"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="messages-area">
              {isEmptyChat ? (
                <div className="welcome-hero">
                  <div className="hero-text">
                    <span className="hero-eyebrow">Live Tool-Calling Copilot</span>
                    <h2>What supply-chain question can I solve?</h2>
                    <p>
                      Ask about RFQ landed costs, ERP stockouts, freight SLA escalations,
                      3-way invoice tolerances, or cold-chain excursions. Press{' '}
                      <kbd className="kbd">⌘K</kbd> or <kbd className="kbd">/</kbd> to jump
                      to the prompt bar anytime.
                    </p>
                  </div>
                  <div className="starter-grid">
                    {STARTER_PROMPTS.map((item, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className="starter-card"
                        onClick={() => void send(item.prompt)}
                        disabled={isStreaming}
                      >
                        <span className="starter-tag">{item.tag}</span>
                        <span className="starter-prompt">{item.prompt}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  {messages.slice(1).map((msg, idx) => (
                    <div key={msg.id} className={`msg-bubble ${msg.role}`}>
                      <div className="msg-role">
                        <span>
                          {msg.role === 'user' ? 'Procurement Lead' : 'RelayOps Agent'}
                        </span>
                        <div className="msg-role-right">
                          {msg.metadata && (
                            <span className="msg-meta">
                              {msg.metadata.mode} · {msg.metadata.toolCalls} tool(s) ·{' '}
                              {msg.metadata.totalLatencyMs} ms
                            </span>
                          )}
                          {msg.role === 'assistant' && (
                            <>
                              <button
                                type="button"
                                className="icon-btn-subtle"
                                onClick={() =>
                                  exportMarkdownReport({
                                    title:
                                      messages[idx]?.role === 'user'
                                        ? messages[idx].content.slice(0, 64)
                                        : 'RelayOps Analysis',
                                    content: msg.content,
                                    citations: msg.citations,
                                    metadata: msg.metadata,
                                  })
                                }
                                title="Export as Markdown report"
                              >
                                Export .md
                              </button>
                              <button
                                type="button"
                                className={`icon-btn-subtle ${copiedId === msg.id ? 'copied' : ''}`}
                                onClick={() => handleCopy(msg.id, msg.content)}
                                title="Copy response"
                              >
                                {copiedId === msg.id ? '✓ Copied' : 'Copy'}
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {msg.trace && msg.trace.length > 0 && (
                        <details className="trace-box">
                          <summary>
                            Execution Trace · {msg.trace.length} tool call
                            {msg.trace.length > 1 ? 's' : ''}
                          </summary>
                          <div className="trace-steps">
                            {msg.trace.map((step) => (
                              <div key={step.id} className="trace-step">
                                <span className={`trace-dot ${step.status}`} />
                                <strong>{step.tool}</strong>
                                {step.summary && <span>— {step.summary}</span>}
                                {step.durationMs !== undefined && (
                                  <span className="muted mono">({step.durationMs} ms)</span>
                                )}
                              </div>
                            ))}
                          </div>
                        </details>
                      )}

                      <div className="msg-content">
                        {msg.role === 'assistant' ? (
                          <MarkdownText content={msg.content} />
                        ) : (
                          msg.content
                        )}
                      </div>

                      {msg.citations && msg.citations.length > 0 && (
                        <div className="citations-row">
                          {msg.citations.map((c) => (
                            <button
                              key={c.chunkId}
                              type="button"
                              className="citation-pill citation-btn"
                              title={`Open in Knowledge Base: ${c.snippet}`}
                              onClick={() => openCitationInKb(c.docId)}
                            >
                              [{c.docId}] {c.score.toFixed(2)}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}

                  {isStreaming && (
                    <div className="msg-bubble assistant streaming">
                      <div className="msg-role">
                        <span>RelayOps Agent</span>
                        <span className="msg-meta">Streaming · Esc to stop</span>
                      </div>
                      {liveTrace.length > 0 && (
                        <details className="trace-box" open>
                          <summary>Live Execution Trace ({liveTrace.length})</summary>
                          <div className="trace-steps">
                            {liveTrace.map((step) => (
                              <div key={step.id} className="trace-step">
                                <span className={`trace-dot ${step.status}`} />
                                <strong>{step.tool}</strong>
                                {step.summary && <span>— {step.summary}</span>}
                                {step.durationMs !== undefined && (
                                  <span className="muted mono">({step.durationMs} ms)</span>
                                )}
                              </div>
                            ))}
                          </div>
                        </details>
                      )}
                      <div className="msg-content">
                        {streamingContent ? (
                          <>
                            <MarkdownText content={streamingContent} />
                            <span className="typing-cursor" aria-hidden="true" />
                          </>
                        ) : (
                          <span className="stream-thinking">
                            <span className="trace-dot running" />
                            Running tools and retrieving grounded context…
                          </span>
                        )}
                      </div>
                      {liveCitations.length > 0 && (
                        <div className="citations-row">
                          {liveCitations.map((c) => (
                            <button
                              key={c.chunkId}
                              type="button"
                              className="citation-pill citation-btn"
                              title={c.snippet}
                              onClick={() => openCitationInKb(c.docId)}
                            >
                              [{c.docId}] {c.score.toFixed(2)}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </>
              )}
            </div>

            <form
              className="chat-input-bar"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <input
                ref={chatInputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about RFQ landed costs, ERP stockouts, freight SLAs, or cold-chain risks… (⌘K)"
                disabled={isStreaming}
              />
              {isStreaming ? (
                <button type="button" className="btn-danger" onClick={stop}>
                  Stop
                </button>
              ) : (
                <button type="submit" className="btn-primary" disabled={!input.trim()}>
                  Send
                </button>
              )}
            </form>
          </div>
        )}

        {activeTab === 'erp' && <ErpInventory onAnalyzeSku={handleAnalyzeFromErp} />}

        {activeTab === 'kb' && (
          <KnowledgeBase
            focusedDocId={focusedDocId}
            onClearFocus={() => setFocusedDocId(null)}
            onCorpusChange={refreshStatus}
          />
        )}
        {activeTab === 'eval' && <EvalLab />}
      </main>
    </div>
  );
}

export default App;
