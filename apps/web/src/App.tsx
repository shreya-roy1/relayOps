import { useCallback, useEffect, useState } from 'react';
import { EvalLab } from './components/EvalLab';
import { KnowledgeBase } from './components/KnowledgeBase';
import { MarkdownText } from './components/MarkdownText';
import { useChat } from './hooks/useChat';
import type { RetrievalStrategy } from './types/chat.types';
import { apiUrl } from './utils/api';
import './App.css';

type Tab = 'chat' | 'kb' | 'eval';

const SAMPLE_PROMPTS = [
  'Compare RFQ-2026-884 landed cost for 500 units of SNS-TEMP-400 and check current ERP stockout risk.',
  'We have a 9.2°C excursion for 35 minutes on SNS-TEMP-400. What does the cold-chain playbook require?',
  'Who approves a $6,500 expedited air freight surcharge, and what is our Tier-1 OTIF penalty?',
  'An invoice for SNS-TEMP-400 is $3,200 over PO price. Explain the 3-way matching tolerance and escalation path.',
];

function App() {
  const [activeTab, setActiveTab] = useState<Tab>('chat');
  const [focusedDocId, setFocusedDocId] = useState<string | null>(null);
  const [statusInfo, setStatusInfo] = useState<{
    agentMode: string;
    embeddingMode: string;
    storageMode?: string;
    indexedDocuments: number;
  } | null>(null);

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

  const openCitationInKb = (docId: string) => {
    setFocusedDocId(docId);
    setActiveTab('kb');
  };

  return (
    <div className="studio-shell">
      <header className="studio-header">
        <div>
          <h1>SupplyChain Agentic RAG Studio</h1>
          <p className="subtitle">
            Procurement, Cold-Chain &amp; ERP Tool-Calling Copilot • NestJS + React
          </p>
        </div>
        <div className="header-status">
          {statusInfo && (
            <>
              <span className="status-pill">Agent: {statusInfo.agentMode}</span>
              {statusInfo.storageMode && (
                <span className="status-pill">DB: {statusInfo.storageMode}</span>
              )}
              <span className="status-pill">Docs: {statusInfo.indexedDocuments}</span>
            </>
          )}
        </div>
      </header>

      <nav className="tab-bar">
        <button
          className={`tab-btn ${activeTab === 'chat' ? 'active' : ''}`}
          onClick={() => setActiveTab('chat')}
        >
          Agent Chat
        </button>
        <button
          className={`tab-btn ${activeTab === 'kb' ? 'active' : ''}`}
          onClick={() => setActiveTab('kb')}
        >
          Knowledge Base
        </button>
        <button
          className={`tab-btn ${activeTab === 'eval' ? 'active' : ''}`}
          onClick={() => setActiveTab('eval')}
        >
          Eval Lab
        </button>
      </nav>

      <main className="studio-main">
        {activeTab === 'chat' && (
          <div className="chat-layout">
            <div className="chat-toolbar">
              <div className="prompt-chips">
                {SAMPLE_PROMPTS.map((p, idx) => (
                  <button
                    key={idx}
                    className="chip-btn"
                    onClick={() => void send(p)}
                    disabled={isStreaming}
                    title={p}
                  >
                    {p.slice(0, 56)}...
                  </button>
                ))}
              </div>
              <div className="rag-selectors">
                <label>
                  Retrieval:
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
                  Top-K:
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
                    Alpha: <strong>{alpha.toFixed(2)}</strong>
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
              {messages.map((msg) => (
                <div key={msg.id} className={`msg-bubble ${msg.role}`}>
                  <div className="msg-role">
                    {msg.role === 'user' ? 'Procurement Lead' : 'SupplyChain Agent'}
                    {msg.metadata && (
                      <span className="msg-meta">
                        {msg.metadata.mode} • {msg.metadata.toolCalls} tool(s) •{' '}
                        {msg.metadata.totalLatencyMs} ms
                      </span>
                    )}
                  </div>

                  {msg.trace && msg.trace.length > 0 && (
                    <details className="trace-box">
                      <summary>
                        Agent Execution Trace ({msg.trace.length} tool call
                        {msg.trace.length > 1 ? 's' : ''})
                      </summary>
                      <div className="trace-steps">
                        {msg.trace.map((step) => (
                          <div key={step.id} className="trace-step">
                            <span className={`trace-dot ${step.status}`} />
                            <strong>{step.tool}</strong>
                            {step.summary && <span>— {step.summary}</span>}
                            {step.durationMs !== undefined && (
                              <span className="muted">({step.durationMs} ms)</span>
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
                          [{c.docId}] score {c.score.toFixed(2)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}

              {isStreaming && (
                <div className="msg-bubble assistant streaming">
                  <div className="msg-role">SupplyChain Agent (streaming...)</div>
                  {liveTrace.length > 0 && (
                    <details className="trace-box" open>
                      <summary>Live Agent Execution Trace ({liveTrace.length})</summary>
                      <div className="trace-steps">
                        {liveTrace.map((step) => (
                          <div key={step.id} className="trace-step">
                            <span className={`trace-dot ${step.status}`} />
                            <strong>{step.tool}</strong>
                            {step.summary && <span>— {step.summary}</span>}
                            {step.durationMs !== undefined && (
                              <span className="muted">({step.durationMs} ms)</span>
                            )}
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                  <div className="msg-content">
                    {streamingContent ? (
                      <MarkdownText content={streamingContent} />
                    ) : (
                      'Running tools and retrieving grounded context...'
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
                          [{c.docId}] score {c.score.toFixed(2)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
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
                placeholder="Ask about RFQ landed costs, ERP stockouts, freight SLAs, invoice matching, or cold-chain risks..."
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
