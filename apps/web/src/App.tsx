import { useCallback, useEffect, useRef, useState } from 'react';
import { EvalLab } from './components/EvalLab';
import { KnowledgeBase } from './components/KnowledgeBase';
import { MarkdownText } from './components/MarkdownText';
import { useChat } from './hooks/useChat';
import type { RetrievalStrategy } from './types/chat.types';
import { apiUrl } from './utils/api';
import './App.css';

type Tab = 'chat' | 'kb' | 'eval';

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

function App() {
  const [activeTab, setActiveTab] = useState<Tab>('chat');
  const [focusedDocId, setFocusedDocId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statusInfo, setStatusInfo] = useState<{
    agentMode: string;
    embeddingMode: string;
    storageMode?: string;
    indexedDocuments: number;
  } | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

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
    isStreaming,
    streamingContent,
    liveTrace,
    liveCitations,
    send,
    stop,
    clearMessages,
  } = useChat();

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

  const openCitationInKb = (docId: string) => {
    setFocusedDocId(docId);
    setActiveTab('kb');
  };

  const handleCopy = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1600);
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
                <span className="toolbar-title">Retrieval Controls</span>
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

            <div className="messages-area">
              {isEmptyChat ? (
                <div className="welcome-hero">
                  <div className="hero-text">
                    <span className="hero-eyebrow">Live Tool-Calling Copilot</span>
                    <h2>What supply-chain question can I solve?</h2>
                    <p>
                      Ask about RFQ landed costs, ERP stockouts, freight SLA escalations,
                      3-way invoice tolerances, or cold-chain excursions. Every answer is
                      grounded with live citations and an execution trace.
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
                  {messages.slice(1).map((msg) => (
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
                            <button
                              type="button"
                              className={`icon-btn-subtle ${copiedId === msg.id ? 'copied' : ''}`}
                              onClick={() => handleCopy(msg.id, msg.content)}
                              title="Copy response"
                            >
                              {copiedId === msg.id ? '✓ Copied' : 'Copy'}
                            </button>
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
                        <span className="msg-meta">Streaming response…</span>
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
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about RFQ landed costs, ERP stockouts, freight SLAs, or cold-chain risks…"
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
