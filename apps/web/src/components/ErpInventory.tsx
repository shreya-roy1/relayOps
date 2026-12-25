import { useEffect, useState } from 'react';
import { apiUrl } from '../utils/api';

interface InventoryItem {
  sku: string;
  name: string;
  onHandUnits: number;
  dailyDemandUnits: number;
  daysOfSupply: number;
  reorderPointUnits: number;
  openPoUnits: number;
  primarySupplier: string;
  leadTimeDays: number;
  status: 'CRITICAL_STOCKOUT_RISK' | 'LOW_STOCK' | 'HEALTHY';
}

interface ErpInventoryProps {
  onAnalyzeSku: (prompt: string) => void;
}

const STATUS_LABELS: Record<InventoryItem['status'], string> = {
  CRITICAL_STOCKOUT_RISK: 'Critical Risk',
  LOW_STOCK: 'Low Stock',
  HEALTHY: 'Healthy',
};

export function ErpInventory({ onAnalyzeSku }: ErpInventoryProps) {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const loadInventory = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl('/chat/inventory'));
      if (!res.ok) throw new Error(`Failed to load ERP inventory (${res.status})`);
      const data = await res.json();
      setItems(data.items ?? []);
      setUpdatedAt(data.updatedAt ?? '');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load inventory');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    fetch(apiUrl('/chat/inventory'))
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load ERP inventory (${res.status})`);
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        setItems(data.items ?? []);
        setUpdatedAt(data.updatedAt ?? '');
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : 'Failed to load inventory');
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const criticalCount = items.filter((i) => i.status === 'CRITICAL_STOCKOUT_RISK').length;

  return (
    <div className="eval-container">
      <section className="card">
        <div className="card-header">
          <div>
            <h2>Live ERP Inventory Snapshot</h2>
            <p className="muted">
              Tool-calling dataset behind <code>check_inventory_and_lead_times</code>
              {updatedAt && ` · Synced ${new Date(updatedAt).toLocaleTimeString()}`}
            </p>
          </div>
          <div className="doc-item-actions">
            {criticalCount > 0 && (
              <span className="status-pill" style={{ color: 'var(--danger)' }}>
                {criticalCount} critical SKU{criticalCount > 1 ? 's' : ''}
              </span>
            )}
            <button
              type="button"
              className="btn-secondary btn-compact"
              onClick={() => void loadInventory()}
              disabled={loading}
            >
              {loading ? 'Syncing…' : 'Refresh'}
            </button>
          </div>
        </div>

        {errorMsg && <div className="error-banner">{errorMsg}</div>}

        <div className="erp-grid">
          {loading && items.length === 0
            ? [0, 1, 2].map((i) => (
                <div key={`erp-skel-${i}`} className="skeleton-card" aria-hidden="true">
                  <div className="skeleton-line short" />
                  <div className="skeleton-line med" />
                  <div className="skeleton-line" />
                  <div className="skeleton-line short" />
                </div>
              ))
            : items.map((item) => {
            const gaugePct = Math.min(100, Math.max(4, (item.daysOfSupply / 40) * 100));
            const statusClass =
              item.status === 'CRITICAL_STOCKOUT_RISK'
                ? 'critical'
                : item.status === 'LOW_STOCK'
                  ? 'low'
                  : 'healthy';

            return (
              <article key={item.sku} className={`erp-card ${statusClass}`}>
                <div className="doc-item-top">
                  <code className="sku-code">{item.sku}</code>
                  <span className={`erp-badge ${statusClass}`}>
                    {STATUS_LABELS[item.status]}
                  </span>
                </div>

                <h3>{item.name}</h3>
                <p className="muted">Supplier: {item.primarySupplier}</p>

                <div className="dos-block">
                  <div className="dos-header">
                    <span>Days of Supply</span>
                    <strong className="mono">{item.daysOfSupply}d</strong>
                  </div>
                  <div className="gauge-track" aria-hidden="true">
                    <div
                      className={`gauge-fill ${statusClass}`}
                      style={{ width: `${gaugePct}%` }}
                    />
                  </div>
                  <div className="dos-scale mono">
                    <span>0d</span>
                    <span>10d risk</span>
                    <span>20d low</span>
                    <span>40d+</span>
                  </div>
                </div>

                <div className="erp-stats">
                  <div>
                    <span className="erp-stat-label">On Hand</span>
                    <strong className="mono">{item.onHandUnits.toLocaleString()} u</strong>
                  </div>
                  <div>
                    <span className="erp-stat-label">Daily Demand</span>
                    <strong className="mono">{item.dailyDemandUnits}/day</strong>
                  </div>
                  <div>
                    <span className="erp-stat-label">Open PO</span>
                    <strong className="mono">{item.openPoUnits.toLocaleString()} u</strong>
                  </div>
                  <div>
                    <span className="erp-stat-label">Lead Time</span>
                    <strong className="mono">{item.leadTimeDays}d</strong>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  onClick={() =>
                    onAnalyzeSku(
                      `Analyze ERP stockout risk, lead time, and optimal RFQ landed cost for 500 units of ${item.sku}.`,
                    )
                  }
                >
                  Analyze {item.sku} in Chat →
                </button>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
