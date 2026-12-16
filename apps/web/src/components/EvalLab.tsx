import { useEffect, useState } from 'react';
import type { RetrievalStrategy } from '../types/chat.types';
import { apiUrl } from '../utils/api';

interface EvalCase {
  id: string;
  category: string;
  question: string;
  expectedDocIds: string[];
  expectedFacts: string[];
}

interface StrategyResult {
  strategy: RetrievalStrategy;
  recallAtK: number;
  mrr: number;
  factCoverage: number;
  avgLatencyMs: number;
  estContextTokensPerQuery: number;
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

export function EvalLab() {
  const [dataset, setDataset] = useState<EvalCase[]>([]);
  const [topK, setTopK] = useState(3);
  const [alpha, setAlpha] = useState(0.6);
  const [running, setRunning] = useState(false);
  const [benchmark, setBenchmark] = useState<BenchmarkResponse | null>(null);

  useEffect(() => {
    fetch(apiUrl('/eval/dataset'))
      .then((r) => r.json())
      .then((data) => setDataset(data.dataset ?? []))
      .catch(() => {});
  }, []);

  const runBenchmark = async () => {
    setRunning(true);
    try {
      const res = await fetch(apiUrl('/eval/run'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topK, alpha }),
      });
      const data = await res.json();
      setBenchmark(data);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="eval-container">
      <section className="card">
        <div className="card-header">
          <div>
            <h2>Retrieval Strategy &amp; System Tradeoffs Benchmark</h2>
            <p className="muted">
              Compare <strong>BM25</strong>, <strong>Vector</strong>, <strong>Weighted Hybrid</strong>, and <strong>RRF (Reciprocal Rank Fusion)</strong> across 6 golden supply-chain Q&amp;A cases.
            </p>
          </div>
          <button className="btn-primary" onClick={runBenchmark} disabled={running}>
            {running ? 'Running Benchmark...' : 'Run Benchmark'}
          </button>
        </div>

        <div className="controls-inline">
          <label>
            Top-K: <strong>{topK}</strong>
            <input
              type="range"
              min={1}
              max={6}
              value={topK}
              onChange={(e) => setTopK(Number(e.target.value))}
            />
          </label>
          <label>
            Hybrid Alpha (Vector weight): <strong>{alpha.toFixed(2)}</strong>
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

        {benchmark && (
          <div className="table-wrap">
            <div className="meta-bar">
              <span>Dataset: {benchmark.datasetSize} cases</span>
              {benchmark.storageMode && <span>Storage: {benchmark.storageMode}</span>}
              <span>Embedding: {benchmark.embeddingMode}</span>
              <span>Top-K: {benchmark.topK}</span>
              <span>Alpha: {benchmark.alpha}</span>
            </div>
            <table className="eval-table">
              <thead>
                <tr>
                  <th>Strategy</th>
                  <th>Recall@{benchmark.topK}</th>
                  <th>MRR</th>
                  <th>Fact Coverage</th>
                  <th>Avg Latency (ms)</th>
                  <th>Est. Context Tokens/Query</th>
                </tr>
              </thead>
              <tbody>
                {benchmark.results.map((row) => (
                  <tr key={row.strategy}>
                    <td>
                      <span className={`strategy-tag ${row.strategy}`}>
                        {row.strategy.toUpperCase()}
                      </span>
                    </td>
                    <td>{(row.recallAtK * 100).toFixed(1)}%</td>
                    <td>{row.mrr.toFixed(3)}</td>
                    <td>{(row.factCoverage * 100).toFixed(1)}%</td>
                    <td>{row.avgLatencyMs.toFixed(2)} ms</td>
                    <td>{row.estContextTokensPerQuery}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <h3>Golden Evaluation Dataset ({dataset.length} Cases)</h3>
        <div className="dataset-grid">
          {dataset.map((item) => (
            <div key={item.id} className="dataset-card">
              <div className="doc-item-top">
                <span className="badge">{item.category}</span>
                <code>{item.id}</code>
              </div>
              <p className="dataset-q">{item.question}</p>
              <div className="dataset-meta">
                <span>
                  Expected Docs: <code>{item.expectedDocIds.join(', ')}</code>
                </span>
                <span>
                  Expected Facts: <code>{item.expectedFacts.join(' | ')}</code>
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
