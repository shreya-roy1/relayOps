import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CommandPalette, type CommandAction } from './components/CommandPalette';
import { CustomSelect } from './components/CustomSelect';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MarkdownText } from './components/MarkdownText';
import {
  NotificationInbox,
  type AppNotification,
} from './components/NotificationInbox';
import { useChat, type ThreadSummary } from './hooks/useChat';
import type { RetrievalStrategy } from './types/chat.types';
import { apiUrl } from './utils/api';
import { exportMarkdownReport } from './utils/export.utils';
import './App.css';

const ErpInventory = lazy(() =>
  import('./components/ErpInventory').then((m) => ({ default: m.ErpInventory })),
);
const KnowledgeBase = lazy(() =>
  import('./components/KnowledgeBase').then((m) => ({ default: m.KnowledgeBase })),
);
const EvalLab = lazy(() =>
  import('./components/EvalLab').then((m) => ({ default: m.EvalLab })),
);

type Tab = 'chat' | 'erp' | 'kb' | 'eval';
type Theme = 'dark' | 'light';

const STRATEGY_OPTIONS: Array<{ value: RetrievalStrategy; label: string }> = [
  { value: 'hybrid', label: 'Hybrid (Weighted)' },
  { value: 'rrf', label: 'RRF (Rank Fusion)' },
  { value: 'bm25', label: 'BM25 (Lexical)' },
  { value: 'vector', label: 'Vector (Semantic)' },
];

const STARTER_PROMPTS = [
  {
    tag: 'RFQ Comparison',
    prompt:
      'Compare RFQ-2026-884 landed cost for 500 units of SNS-TEMP-400 and check current ERP stockout risk.',
  },
  {
    tag: 'Cold Chain',
    prompt:
      'We have a 9.2°C excursion for 35 minutes on SNS-TEMP-400. What does the cold-chain playbook require?',
  },
  {
    tag: 'Freight & SLA',
    prompt:
      'Who approves a $6,500 expedited air freight surcharge, and what is our Tier-1 OTIF penalty?',
  },
  {
    tag: 'Accounts Payable',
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

function getInitialSidebarOpen(): boolean {
  if (typeof window === 'undefined') return true;
  return window.innerWidth > 900;
}

function App() {
  const [activeTab, setActiveTab] = useState<Tab>('chat');
  const [isNotFound, setIsNotFound] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const p = window.location.pathname;
    return p !== '/' && p !== '' && p !== '/index.html';
  });
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(getInitialSidebarOpen);
  const [focusedDocId, setFocusedDocId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [pendingThreadDelete, setPendingThreadDelete] = useState<{
    thread: ThreadSummary;
    secondsLeft: number;
    timerId: number;
    tickId: number;
  } | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [statusInfo, setStatusInfo] = useState<{
    agentMode: string;
    embeddingMode: string;
    storageMode?: string;
    indexedDocuments: number;
  } | null>(null);
  const [apiOnline, setApiOnline] = useState<boolean>(true);
  const [editingThreadId, setEditingThreadId] = useState<string | null>(null);
  const [editingThreadTitle, setEditingThreadTitle] = useState('');

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const chatInputRef = useRef<HTMLInputElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const threadTimerRef = useRef<number | null>(null);
  const threadTickRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (threadTimerRef.current !== null) {
        window.clearTimeout(threadTimerRef.current);
      }
      if (threadTickRef.current !== null) {
        window.clearInterval(threadTickRef.current);
      }
    };
  }, []);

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
  } = useChat();

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  const pushNotice = useCallback(
    (message: string, tone: AppNotification['tone'] = 'info') => {
      setNotifications((prev) => [
        {
          id: `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          message,
          tone,
          at: new Date().toLocaleTimeString(),
        },
        ...prev.slice(0, 19),
      ]);
      showToast(message);
    },
    [showToast],
  );

  useEffect(() => {
    const onOffline = () => {
      setIsOffline(true);
      pushNotice('You are offline. Viewing cached UI until connection returns.', 'warning');
    };
    const onOnline = () => {
      setIsOffline(false);
      pushNotice('Connection restored.', 'success');
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [pushNotice]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('relayops-theme', theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  const refreshStatus = useCallback(() => {
    fetch(apiUrl('/chat/status'), { cache: 'no-store' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d) => {
        setStatusInfo(d);
        setApiOnline(true);
      })
      .catch(() => {
        setApiOnline(false);
      });
  }, []);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  // Auto-retry backend status every 5s when disconnected
  useEffect(() => {
    if (apiOnline) return;
    const timer = window.setInterval(refreshStatus, 5000);
    return () => window.clearInterval(timer);
  }, [apiOnline, refreshStatus]);

  // Reset scroll position when switching top-level views
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeTab]);

  // Warn before refreshing or closing while the agent is streaming
  useEffect(() => {
    if (!isStreaming) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = 'The assistant is still generating a response. Are you sure you want to leave?';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isStreaming]);

  useEffect(() => {
    if (activeTab === 'chat' && (messages.length > 1 || isStreaming)) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [activeTab, messages, streamingContent, isStreaming]);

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
        setPaletteOpen((v) => !v);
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

  const closeSidebarOnMobile = () => {
    if (window.innerWidth <= 900) {
      setSidebarOpen(false);
    }
  };

  const selectTab = (tab: Tab) => {
    if (isNotFound) {
      setIsNotFound(false);
      window.history.replaceState({}, '', '/');
    }
    setActiveTab(tab);
    closeSidebarOnMobile();
  };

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
      pushNotice('Copied response to clipboard.', 'info');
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
      pushNotice('Copied shareable thread link.', 'success');
      window.setTimeout(() => setLinkCopied(false), 1600);
    });
  };

  const scheduleThreadDelete = (thread: ThreadSummary) => {
    if (pendingThreadDelete) {
      if (threadTimerRef.current !== null) {
        window.clearTimeout(threadTimerRef.current);
        threadTimerRef.current = null;
      }
      if (threadTickRef.current !== null) {
        window.clearInterval(threadTickRef.current);
        threadTickRef.current = null;
      }
      void deleteThread(pendingThreadDelete.thread.id);
    }
    removeThreadLocal(thread.id);

    const tickId = window.setInterval(() => {
      setPendingThreadDelete((prev) =>
        prev && prev.thread.id === thread.id
          ? { ...prev, secondsLeft: Math.max(0, prev.secondsLeft - 1) }
          : prev,
      );
    }, 1000);
    threadTickRef.current = tickId;

    const timerId = window.setTimeout(() => {
      window.clearInterval(tickId);
      threadTickRef.current = null;
      threadTimerRef.current = null;
      setPendingThreadDelete(null);
      void deleteThread(thread.id);
      pushNotice(`Deleted thread "${thread.title}".`, 'info');
    }, 5000);
    threadTimerRef.current = timerId;

    setPendingThreadDelete({ thread, secondsLeft: 5, timerId, tickId });
  };

  const handleUndoThreadDelete = () => {
    if (!pendingThreadDelete) return;
    if (threadTimerRef.current !== null) {
      window.clearTimeout(threadTimerRef.current);
      threadTimerRef.current = null;
    }
    if (threadTickRef.current !== null) {
      window.clearInterval(threadTickRef.current);
      threadTickRef.current = null;
    }
    const restored = pendingThreadDelete.thread;
    setPendingThreadDelete(null);
    restoreThreadLocal(restored);
    pushNotice(`Restored thread "${restored.title}".`, 'success');
  };

  const isEmptyChat = messages.length <= 1 && !isStreaming;

  const commandActions = useMemo<CommandAction[]>(
    () => [
      {
        id: 'go-chat',
        group: 'Navigate',
        label: 'Agent Chat',
        onSelect: () => {
          setIsNotFound(false);
          setActiveTab('chat');
        },
      },
      {
        id: 'go-erp',
        group: 'Navigate',
        label: 'ERP Inventory',
        onSelect: () => {
          setIsNotFound(false);
          setActiveTab('erp');
        },
      },
      {
        id: 'go-kb',
        group: 'Navigate',
        label: 'Knowledge Base',
        onSelect: () => {
          setIsNotFound(false);
          setActiveTab('kb');
        },
      },
      {
        id: 'go-eval',
        group: 'Navigate',
        label: 'Eval Lab',
        onSelect: () => {
          setIsNotFound(false);
          setActiveTab('eval');
        },
      },
      {
        id: 'new-chat',
        group: 'Actions',
        label: 'Start New Chat',
        onSelect: () => {
          clearMessages();
          setActiveTab('chat');
          window.setTimeout(() => chatInputRef.current?.focus(), 0);
        },
      },
      {
        id: 'toggle-theme',
        group: 'Preferences',
        label: `Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Mode`,
        onSelect: () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark')),
      },
      {
        id: 'toggle-sidebar',
        group: 'Preferences',
        label: sidebarOpen ? 'Hide Sidebar' : 'Show Sidebar',
        onSelect: () => setSidebarOpen((v) => !v),
      },
    ],
    [clearMessages, sidebarOpen, theme],
  );

  return (
    <div className="app-frame">
      {sidebarOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`slider-panel ${sidebarOpen ? 'open' : 'closed'}`}
        aria-label="Workspace navigation, agent options, and chat history"
      >
        <div className="panel-brand">
          <button
            type="button"
            className="brand-home-btn"
            onClick={() => selectTab('chat')}
            title="Go to RelayOps home"
          >
            <div className="brand-mark" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2L3 7l9 5 9-5-9-5z" />
                <path d="M3 17l9 5 9-5" />
                <path d="M3 12l9 5 9-5" />
              </svg>
            </div>
            <div>
              <div className="panel-title">RelayOps</div>
              <div className="panel-subtitle">Supply Chain Workspace</div>
            </div>
          </button>
          <button
            type="button"
            className="panel-icon-btn"
            onClick={() => setSidebarOpen(false)}
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
        </div>

        <button
          type="button"
          className="btn-primary new-chat-btn"
          onClick={() => {
            clearMessages();
            selectTab('chat');
            window.setTimeout(() => chatInputRef.current?.focus(), 0);
          }}
        >
          <span>+</span> New Chat
        </button>

        {/* Modes / Views */}
        <div className="panel-section">
          <div className="panel-section-label">Workspace Modes</div>
          <nav className="panel-nav" role="tablist" aria-label="Workspace modes">
            <button
              role="tab"
              aria-selected={activeTab === 'chat'}
              className={`panel-nav-item ${activeTab === 'chat' ? 'active' : ''}`}
              onClick={() => selectTab('chat')}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
              Agent Chat
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'erp'}
              className={`panel-nav-item ${activeTab === 'erp' ? 'active' : ''}`}
              onClick={() => selectTab('erp')}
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
              className={`panel-nav-item ${activeTab === 'kb' ? 'active' : ''}`}
              onClick={() => selectTab('kb')}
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
              className={`panel-nav-item ${activeTab === 'eval' ? 'active' : ''}`}
              onClick={() => selectTab('eval')}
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
        </div>

        {/* Agent & Retrieval Options */}
        <div className="panel-section">
          <div className="panel-section-label">Agent &amp; Retrieval</div>
          <div className="panel-controls">
            <div className="panel-field">
              <span>Retrieval Strategy</span>
              <CustomSelect
                value={strategy}
                onChange={setStrategy}
                options={STRATEGY_OPTIONS}
                disabled={isStreaming}
                ariaLabel="Retrieval Strategy"
              />
            </div>

            <label className="panel-field">
              <span className="panel-field-row">
                <span>Top-K Chunks</span>
                <strong className="mono">{topK}</strong>
              </span>
              <input
                type="range"
                min={2}
                max={6}
                step={1}
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value))}
                disabled={isStreaming}
              />
            </label>

            {strategy === 'hybrid' && (
              <label className="panel-field" title="Vector weight in hybrid score">
                <span className="panel-field-row">
                  <span>Hybrid Alpha</span>
                  <strong className="mono">{alpha.toFixed(2)}</strong>
                </span>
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

            {statusInfo && (
              <div className="panel-runtime">
                <div className="runtime-row">
                  <span>Agent</span>
                  <code className="mono">{statusInfo.agentMode}</code>
                </div>
                {statusInfo.storageMode && (
                  <div className="runtime-row">
                    <span>Store</span>
                    <code className="mono">{statusInfo.storageMode}</code>
                  </div>
                )}
                <div className="runtime-row">
                  <span>Indexed Docs</span>
                  <code className="mono">{statusInfo.indexedDocuments}</code>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Chat History List */}
        <div className="panel-section panel-history-section">
          <div className="panel-section-label">
            <span>Chat History</span>
            <span className="mono">{threads.length}</span>
          </div>
          {threads.length === 0 ? (
            <p className="panel-empty">No saved threads yet.</p>
          ) : (
            <ul className="panel-history-list">
              {threads.map((t) => (
                <li
                  key={t.id}
                  className={`panel-history-item ${t.id === threadId ? 'active' : ''}`}
                  onClick={() => {
                    void loadThread(t.id);
                    setActiveTab('chat');
                    closeSidebarOnMobile();
                  }}
                >
                  <div className="panel-history-text">
                    {editingThreadId === t.id ? (
                      <input
                        type="text"
                        className="rename-input"
                        value={editingThreadTitle}
                        autoFocus
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setEditingThreadTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void renameThread(t.id, editingThreadTitle).then((ok) => {
                              if (ok) pushNotice('Renamed thread.', 'success');
                            });
                            setEditingThreadId(null);
                          } else if (e.key === 'Escape') {
                            setEditingThreadId(null);
                          }
                        }}
                        onBlur={() => setEditingThreadId(null)}
                      />
                    ) : (
                      <span className="history-title">{t.title}</span>
                    )}
                    <span className="history-meta mono">
                      {t.messageCount} msgs · {new Date(t.updatedAt).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="history-actions">
                    <button
                      type="button"
                      className="btn-delete-mini"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingThreadId(t.id);
                        setEditingThreadTitle(t.title);
                      }}
                      title="Rename thread"
                      aria-label="Rename thread"
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      className="btn-delete-mini"
                      onClick={(e) => {
                        e.stopPropagation();
                        scheduleThreadDelete(t);
                      }}
                      title="Delete thread (5s undo)"
                      aria-label="Delete thread"
                    >
                      ×
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="workspace-content">
        <header className="studio-topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="panel-icon-btn"
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
              aria-label="Toggle sidebar"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                <line x1="9" y1="3" x2="9" y2="21" />
              </svg>
            </button>
            <div className="breadcrumb-title">
              <button
                type="button"
                className="breadcrumb-root"
                onClick={() => selectTab('chat')}
              >
                RelayOps
              </button>
              <span className="breadcrumb-sep">/</span>
              <h1 className="topbar-title">
                {activeTab === 'chat'
                  ? 'Agent Chat'
                  : activeTab === 'erp'
                    ? 'ERP Inventory'
                    : activeTab === 'kb'
                      ? 'Knowledge Base'
                      : 'Eval Lab'}
              </h1>
            </div>
          </div>

          <div className="header-status">
            <button
              type="button"
              className="btn-secondary btn-compact"
              onClick={() => setPaletteOpen(true)}
              title="Open command palette (⌘K)"
            >
              ⌘K
            </button>
            {activeTab === 'chat' && threadId && (
              <button
                type="button"
                className="btn-secondary btn-compact"
                onClick={handleCopyPermalink}
                title="Copy shareable thread link"
              >
                {linkCopied ? '✓ Link Copied' : 'Share Link'}
              </button>
            )}
            {!apiOnline ? (
              <span
                className="status-pill offline"
                title="Retrying connection every 5 seconds"
              >
                <span className="live-dot offline" />
                API Offline · Reconnecting…
              </span>
            ) : (
              statusInfo && (
                <span className="status-pill" title="Active orchestration mode">
                  <span className="live-dot" />
                  {statusInfo.agentMode}
                </span>
              )
            )}
            <NotificationInbox
              items={notifications}
              onClear={() => setNotifications([])}
            />
            <button
              type="button"
              className="theme-toggle-btn"
              onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            >
              {theme === 'dark' ? (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="5" />
                  <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
                </svg>
              ) : (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
              )}
            </button>
          </div>
        </header>

        {isOffline && (
          <div className="offline-banner" role="status">
            Offline mode — new queries and uploads will resume when you reconnect.
          </div>
        )}

        <main ref={mainRef} className="studio-main" key={isNotFound ? '404' : activeTab}>
          {isNotFound ? (
            <div className="card not-found-card">
              <span className="doc-id">404</span>
              <h2>Page not found</h2>
              <p className="muted">
                This route does not exist in RelayOps. Head back to the workspace to
                continue analyzing quotes, inventory, or policies.
              </p>
              <button
                type="button"
                className="btn-primary"
                onClick={() => selectTab('chat')}
              >
                Back to RelayOps
              </button>
            </div>
          ) : (
            <>
              {activeTab === 'chat' && (
            <div className="chat-layout">
              <div className="messages-area">
                {isEmptyChat ? (
                  <div className="welcome-hero">
                    <div className="hero-text">
                      <h2>Ask a procurement or logistics question</h2>
                      <p>
                        Check vendor landed costs, ERP days-of-supply, freight approvals,
                        or cold-chain SOPs. Answers include source citations and tool logs.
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
                            {msg.role === 'user' && (
                              <button
                                type="button"
                                className="icon-btn-subtle"
                                onClick={() => {
                                  setInput(msg.content);
                                  chatInputRef.current?.focus();
                                }}
                                title="Edit and re-send prompt"
                              >
                                Edit
                              </button>
                            )}
                            {msg.role === 'assistant' && msg.id.startsWith('err-') ? (
                              <button
                                type="button"
                                className="icon-btn-subtle"
                                onClick={() => {
                                  const prevUser = messages[idx];
                                  if (prevUser?.role === 'user') {
                                    void send(prevUser.content);
                                  }
                                }}
                                title="Retry last prompt"
                              >
                                Retry
                              </button>
                            ) : msg.role === 'assistant' ? (
                              <>
                                <button
                                  type="button"
                                  className="icon-btn-subtle"
                                  onClick={() => {
                                    const prevUser = messages[idx];
                                    if (prevUser?.role === 'user') {
                                      void send(prevUser.content);
                                    }
                                  }}
                                  disabled={isStreaming}
                                  title={`Regenerate with ${strategy.toUpperCase()} retrieval`}
                                >
                                  Regenerate
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn-subtle"
                                  onClick={() => {
                                    exportMarkdownReport({
                                      title:
                                        messages[idx]?.role === 'user'
                                          ? messages[idx].content.slice(0, 64)
                                          : 'RelayOps Analysis',
                                      content: msg.content,
                                      citations: msg.citations,
                                      metadata: msg.metadata,
                                    });
                                    pushNotice('Exported analysis as Markdown.', 'success');
                                  }}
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
                            ) : null}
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

          <ErrorBoundary resetKey={activeTab}>
            <Suspense
              fallback={
                <div className="skeleton-card" aria-busy="true">
                  <div className="skeleton-line short" />
                  <div className="skeleton-line med" />
                  <div className="skeleton-line" />
                </div>
              }
            >
              {activeTab === 'erp' && (
                <ErpInventory
                  onAnalyzeSku={handleAnalyzeFromErp}
                  onNotify={pushNotice}
                />
              )}

              {activeTab === 'kb' && (
                <KnowledgeBase
                  focusedDocId={focusedDocId}
                  onClearFocus={() => setFocusedDocId(null)}
                  onCorpusChange={refreshStatus}
                  onNotify={pushNotice}
                />
              )}
              {activeTab === 'eval' && <EvalLab onNotify={pushNotice} />}
            </Suspense>
          </ErrorBoundary>
            </>
          )}
        </main>

        <footer className="studio-footer">
          <span>© {new Date().getFullYear()} RelayOps · Supply Chain Operations Workspace</span>
          <span className="muted">Grounded retrieval with citations · Keyboard: ⌘K or /</span>
        </footer>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        actions={commandActions}
      />

      {pendingThreadDelete && (
        <div className="toast-floating toast-undo" role="status" aria-live="polite">
          <span>
            Removing <strong>{pendingThreadDelete.thread.title}</strong> in{' '}
            <strong className="mono">{pendingThreadDelete.secondsLeft}s</strong>…
          </span>
          <button
            type="button"
            className="btn-secondary btn-compact"
            onClick={handleUndoThreadDelete}
          >
            Undo
          </button>
        </div>
      )}

      {toast && !pendingThreadDelete && (
        <div className="toast-floating" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
