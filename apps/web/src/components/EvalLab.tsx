import { useEffect, useState } from 'react';
import type { RetrievalStrategy } from '../types/chat.types';
import { apiUrl } from '../utils/api';
import { exportCsv } from '../utils/export.utils';

interface EvalCase {
  id: string;
  category: string;
  question: string;
  expectedDocIds: string[];
  expectedFacts: string[];
}

interface StrategyCaseResult {
  caseId: string;
  matchedDocIds: string[];
  hitExpectedDoc: boolean;
  reciprocalRank: number;
  factCoverage: number;
  latencyMs: number;
}

interface StrategyResult {
  strategy: RetrievalStrategy;
  recallAtK: number;
  mrr: number;
  factCoverage: number;
  avgLatencyMs: number;
  estContextTokensPerQuery: number;
  perCase?: StrategyCaseResult[];
}

interface BenchmarkResponse {
  topK: number;
  alpha: number;
  datasetSize: number;
  embeddingMode: string;
  storageMode?: string;
  ranAt: string;
  results: StrategyResult[];
}

interface EvalLabProps {
  onNotify?: (message: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function EvalLab({ onNotify }: EvalLabProps) {
  const [dataset, setDataset] = useState<EvalCase[]>([]);
  const [history, setHistory] = useState<BenchmarkResponse[]>([]);
  const [topK, setTopK] = useState(3);
  const [alpha, setAlpha] = useState(0.6);
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [benchmark, setBenchmark] = useState<BenchmarkResponse | null>(null);

  const loadHistory = () => {
    fetch(apiUrl('/eval/history'))
      .then((r) => (r.ok ? r.json() : { runs: [] }))
      .then((data) => setHistory(data.runs ?? []))
      .catch(() => {});
  };

  useEffect(() => {
    fetch(apiUrl('/eval/dataset'))
      .then((r) => r.json())
      .then((data) => setDataset(data.dataset ?? []))
      .catch(() => {});
    loadHistory();
  }, []);

  const runBenchmark = async () => {
    setRunning(true);
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl('/eval/run'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topK, alpha }),
      });
      if (!res.ok) {
        throw new Error(`Benchmark failed (${res.status})`);
      }
      const data = await res.json();
      setBenchmark(data);
      const best = [...(data.results ?? [])].sort(
        (a: StrategyResult, b: StrategyResult) => b.mrr - a.mrr,
      )[0];
      onNotify?.(
        best
          ? `Benchmark complete — best MRR: ${best.strategy.toUpperCase()} (${best.mrr.toFixed(3)}).`
          : 'Benchmark complete.',
        'success',
      );
      loadHistory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Benchmark failed';
      setErrorMsg(msg);
      onNotify?.(msg, 'error');
    } finally {
      setRunning(false);
    }
  };

  const bestMrr = benchmark
    ? Math.max(...benchmark.results.map((r) => r.mrr))
    : -1;
  const maxLatency = benchmark
    ? Math.max(...benchmark.results.map((r) => r.avgLatencyMs), 0.01)
    : 1;
  const maxTokens = benchmark
    ? Math.max(...benchmark.results.map((r) => r.estContextTokensPerQuery), 1)
    : 1;

  const handleExportCsv = () => {
    if (!benchmark) return;
    exportCsv(
      `relayops-eval-k${benchmark.topK}-a${benchmark.alpha}.csv`,
      [
        'strategy',
        `recall_at_${benchmark.topK}`,
        'mrr',
        'fact_coverage',
        'avg_latency_ms',
        'est_context_tokens',
      ],
      benchmark.results.map((r) => [
        r.strategy,
        r.recallAtK,
        r.mrr,
        r.factCoverage,
        r.avgLatencyMs,
        r.estContextTokensPerQuery,
      ]),
    );
  };

  return (
    <div className="eval-container">
      <section className="card">
        <div className="card-header">
          <div>
            <h2>Retrieval Strategy Benchmark</h2>
            <p className="muted">
              Evaluate <strong>BM25</strong>, <strong>Vector</strong>,{' '}
              <strong>Weighted Hybrid</strong>, and <strong>RRF</strong> across{' '}
              {dataset.length || 6} golden supply-chain Q&amp;A cases.
            </p>
          </div>
          <div className="doc-item-actions">
            {benchmark && (
              <button
                type="button"
                className="btn-secondary"
                onClick={handleExportCsv}
              >
                Export CSV
              </button>
            )}
            <button
              className={`btn-primary ${running ? 'btn-loading' : ''}`}
              onClick={runBenchmark}
              disabled={running}
              title={running ? 'Benchmark in progress' : 'Run evaluation across all 4 strategies'}
            >
              {running ? 'Running Benchmark…' : 'Run Benchmark'}
            </button>
          </div>
        </div>

        <div className="controls-inline">
          <label>
            Top-K <strong className="mono">{topK}</strong>
            <input
              type="range"
              min={1}
              max={6}
              value={topK}
              onChange={(e) => setTopK(Number(e.target.value))}
            />
          </label>
          <label>
            Hybrid Alpha <strong className="mono">{alpha.toFixed(2)}</strong>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={alpha}
              onChange={(e) => setAlpha(Number(e.target.value))}
            />
          </label>
        </div>

        {errorMsg && <div className="error-banner">{errorMsg}</div>}

        {benchmark && (
          <div className="table-wrap">
            <div className="meta-bar">
              <span className="meta-chip">{benchmark.datasetSize} cases</span>
              {benchmark.storageMode && (
                <span className="meta-chip">{benchmark.storageMode}</span>
              )}
              <span className="meta-chip">{benchmark.embeddingMode}</span>
              <span className="meta-chip">Top-K {benchmark.topK}</span>
              <span className="meta-chip">Alpha {benchmark.alpha}</span>
            </div>

            <table className="eval-table">
              <thead>
                <tr>
                  <th>Strategy</th>
                  <th>Recall@{benchmark.topK}</th>
                  <th>MRR</th>
                  <th>Fact Coverage</th>
                  <th>Avg Latency</th>
                  <th>Context Tokens</th>
                </tr>
              </thead>
              <tbody>
                {benchmark.results.map((row) => {
                  const isWinner = row.mrr === bestMrr && bestMrr > 0;
                  return (
                    <tr key={row.strategy} className={isWinner ? 'winner-row' : undefined}>
                      <td>
                        <span className={`strategy-tag ${row.strategy}`}>
                          {row.strategy.toUpperCase()}
                        </span>
                        {isWinner && <span className="best-pill">Best</span>}
                      </td>
                      <td>
                        <div className="metric-cell">
                          <span>{(row.recallAtK * 100).toFixed(1)}%</span>
                          <div className="score-bar-track" style={{ margin: 0 }}>
                            <div
                              className="score-bar-fill recall"
                              style={{ width: `${row.recallAtK * 100}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="metric-cell">
                          <span>{row.mrr.toFixed(3)}</span>
                          <div className="score-bar-track" style={{ margin: 0 }}>
                            <div
                              className="score-bar-fill mrr"
                              style={{ width: `${row.mrr * 100}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="metric-cell">
                          <span>{(row.factCoverage * 100).toFixed(1)}%</span>
                          <div className="score-bar-track" style={{ margin: 0 }}>
                            <div
                              className="score-bar-fill fact"
                              style={{ width: `${row.factCoverage * 100}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td>{row.avgLatencyMs.toFixed(2)} ms</td>
                      <td>{row.estContextTokensPerQuery}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div className="chart-grid">
              <div className="chart-card">
                <h4>Avg Latency Tradeoff (ms)</h4>
                <div className="bar-chart">
                  {benchmark.results.map((row) => (
                    <div key={`lat-${row.strategy}`} className="bar-row">
                      <span className={`strategy-tag ${row.strategy}`}>
                        {row.strategy.toUpperCase()}
                      </span>
                      <div className="score-bar-track bar-track-lg">
                        <div
                          className="score-bar-fill recall"
                          style={{
                            width: `${Math.max(5, (row.avgLatencyMs / maxLatency) * 100)}%`,
                          }}
                        />
                      </div>
                      <span className="bar-value mono">{row.avgLatencyMs.toFixed(2)} ms</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="chart-card">
                <h4>Est. Context Tokens / Query</h4>
                <div className="bar-chart">
                  {benchmark.results.map((row) => (
                    <div key={`tok-${row.strategy}`} className="bar-row">
                      <span className={`strategy-tag ${row.strategy}`}>
                        {row.strategy.toUpperCase()}
                      </span>
                      <div className="score-bar-track bar-track-lg">
                        <div
                          className="score-bar-fill mrr"
                          style={{
                            width: `${Math.max(5, (row.estContextTokensPerQuery / maxTokens) * 100)}%`,
                          }}
                        />
                      </div>
                      <span className="bar-value mono">{row.estContextTokensPerQuery} tok</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {benchmark.results.some((r) => r.perCase && r.perCase.length > 0) && (
              <details className="trace-box" style={{ marginTop: '0.9rem' }}>
                <summary>
                  Per-Case Breakdown ({benchmark.results[0]?.perCase?.length ?? 0} cases)
                </summary>
                <div className="table-wrap">
                  <table className="eval-table">
                    <thead>
                      <tr>
                        <th>Strategy</th>
                        <th>Case ID</th>
                        <th>Hit</th>
                        <th>RR</th>
                        <th>Fact Cov.</th>
                        <th>Latency</th>
                      </tr>
                    </thead>
                    <tbody>
                      {benchmark.results.flatMap((row) =>
                        (row.perCase ?? []).map((c) => (
                          <tr key={`${row.strategy}-${c.caseId}`}>
                            <td>
                              <span className={`strategy-tag ${row.strategy}`}>
                                {row.strategy.toUpperCase()}
                              </span>
                            </td>
                            <td>
                              <code>{c.caseId}</code>
                            </td>
                            <td>{c.hitExpectedDoc ? '✓' : '✗'}</td>
                            <td>{c.reciprocalRank.toFixed(2)}</td>
                            <td>{(c.factCoverage * 100).toFixed(0)}%</td>
                            <td>{c.latencyMs.toFixed(2)} ms</td>
                          </tr>
                        )),
                      )}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </div>
        )}
      </section>

      {history.length > 0 && (
        <section className="card">
          <h3>Recent Persisted Benchmark Runs ({history.length})</h3>
          <div className="table-wrap">
            <table className="eval-table">
              <thead>
                <tr>
                  <th>Ran At</th>
                  <th>Top-K</th>
                  <th>Alpha</th>
                  <th>Embedding</th>
                  <th>Best MRR</th>
                </tr>
              </thead>
              <tbody>
                {history.map((run, idx) => {
                  const best = [...run.results].sort((a, b) => b.mrr - a.mrr)[0];
                  return (
                    <tr key={`${run.ranAt}-${idx}`}>
                      <td>{new Date(run.ranAt).toLocaleString()}</td>
                      <td>{run.topK}</td>
                      <td>{run.alpha.toFixed(2)}</td>
                      <td>
                        <code>{run.embeddingMode}</code>
                      </td>
                      <td>
                        {best
                          ? `${best.strategy.toUpperCase()} (${best.mrr.toFixed(3)})`
                          : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="card">
        <h3>Golden Evaluation Dataset ({dataset.length} Cases)</h3>
        <div className="dataset-grid">
          {dataset.map((item) => (
            <div key={item.id} className="dataset-card">
              <div className="doc-item-top">
                <span className="badge">{item.category}</span>
                <code className="doc-id">{item.id}</code>
              </div>
              <p className="dataset-q">{item.question}</p>
              <div className="dataset-meta">
                <span>
                  Docs: <code>{item.expectedDocIds.join(', ')}</code>
                </span>
                <span>
                  Facts: <code>{item.expectedFacts.join(' | ')}</code>
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
