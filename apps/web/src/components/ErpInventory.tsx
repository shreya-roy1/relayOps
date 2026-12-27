import { useEffect, useState } from 'react';
import { apiUrl } from '../utils/api';
import { CustomSelect } from './CustomSelect';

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

interface RfqComparison {
  vendor: string;
  quantity: number;
  freightMode: string;
  moq: number;
  moqMet: boolean;
  leadTimeDays: number;
  unitPrice: number;
  tariffPct: number;
  defectRatePct: number;
  rawUnitLandedCost: number;
  defectAdjustedUnitCost: number;
  totalLandedCost: number;
}

interface RfqResult {
  sku: string;
  quantity: number;
  freightMode: string;
  recommendedVendor: string | null;
  comparisons: RfqComparison[];
}

interface ErpInventoryProps {
  onAnalyzeSku: (prompt: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

const STATUS_LABELS: Record<InventoryItem['status'], string> = {
  CRITICAL_STOCKOUT_RISK: 'Critical Risk',
  LOW_STOCK: 'Low Stock',
  HEALTHY: 'Healthy',
};

const SKU_OPTIONS = [
  { value: 'SNS-TEMP-400', label: 'SNS-TEMP-400 · Temp Sensor' },
  { value: 'VALVE-IND-22', label: 'VALVE-IND-22 · Cryo Valve' },
  { value: 'PKG-COLD-08', label: 'PKG-COLD-08 · Insulated Shipper' },
];

export function ErpInventory({ onAnalyzeSku, onNotify }: ErpInventoryProps) {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  // Interactive RFQ calculator state
  const [calcSku, setCalcSku] = useState('SNS-TEMP-400');
  const [calcQty, setCalcQty] = useState(500);
  const [freightMode, setFreightMode] = useState<'ocean' | 'air'>('ocean');
  const [rfq, setRfq] = useState<RfqResult | null>(null);

  const loadInventory = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(apiUrl('/chat/inventory'), { cache: 'no-store' });
      if (!res.ok) throw new Error(`Failed to load ERP inventory (${res.status})`);
      const data = await res.json();
      setItems(data.items ?? []);
      setUpdatedAt(data.updatedAt ?? '');
      onNotify?.(`Synced ${(data.items ?? []).length} ERP SKUs.`, 'info');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load inventory';
      setErrorMsg(msg);
      onNotify?.(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    fetch(apiUrl('/chat/inventory'), { cache: 'no-store' })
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

  useEffect(() => {
    const controller = new AbortController();
    fetch(
      apiUrl(
        `/chat/rfq?sku=${encodeURIComponent(calcSku)}&quantity=${calcQty}&freightMode=${freightMode}`,
      ),
      { signal: controller.signal },
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setRfq(data);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [calcSku, calcQty, freightMode]);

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
                          `Analyze ERP stockout risk, lead time, and optimal RFQ landed cost for ${calcQty} units of ${item.sku} via ${freightMode} freight.`,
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

      <section className="card">
        <div className="card-header">
          <div>
            <h2>Interactive RFQ Landed Cost Calculator</h2>
            <p className="muted">
              Live calculation from <code>GET /chat/rfq</code> including tariff, freight, MOQ, and defect rate.
            </p>
          </div>
          <div className="freight-toggle">
            <button
              type="button"
              className={`btn-secondary btn-compact ${freightMode === 'ocean' ? 'active-toggle' : ''}`}
              onClick={() => setFreightMode('ocean')}
            >
              Ocean / Ground
            </button>
            <button
              type="button"
              className={`btn-secondary btn-compact ${freightMode === 'air' ? 'active-toggle' : ''}`}
              onClick={() => setFreightMode('air')}
            >
              Air Freight
            </button>
          </div>
        </div>

        <div className="controls-inline">
          <div className="select-inline-field" style={{ minWidth: '250px' }}>
            <span>SKU</span>
            <CustomSelect
              value={calcSku}
              onChange={setCalcSku}
              options={SKU_OPTIONS}
              ariaLabel="RFQ calculator SKU"
            />
          </div>
          <label>
            Quantity <strong className="mono">{calcQty.toLocaleString()}</strong>
            <input
              type="range"
              min={50}
              max={2000}
              step={50}
              value={calcQty}
              onChange={(e) => setCalcQty(Number(e.target.value))}
            />
          </label>
        </div>

        {rfq && (
          <div className="table-wrap">
            <table className="eval-table">
              <thead>
                <tr>
                  <th>Vendor</th>
                  <th>Lead Time</th>
                  <th>Tariff</th>
                  <th>Defect</th>
                  <th>Defect-Adj Unit</th>
                  <th>Total Landed</th>
                  <th>MOQ</th>
                </tr>
              </thead>
              <tbody>
                {rfq.comparisons.map((c, idx) => (
                  <tr key={c.vendor} className={idx === 0 ? 'winner-row' : undefined}>
                    <td>
                      <strong>{c.vendor}</strong>
                      {idx === 0 && <span className="best-pill">Lowest Cost</span>}
                    </td>
                    <td>{c.leadTimeDays}d</td>
                    <td>{c.tariffPct}%</td>
                    <td>{c.defectRatePct}%</td>
                    <td>
                      <strong className="mono">${c.defectAdjustedUnitCost.toFixed(2)}</strong>
                    </td>
                    <td>
                      <strong className="mono">${c.totalLandedCost.toLocaleString()}</strong>
                    </td>
                    <td>{c.moqMet ? '✓ Met' : `Below (${c.moq})`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
