import { Type, type FunctionDeclaration } from '@google/genai';
import type { RagService } from '../rag/rag.service';
import type { RetrievalStrategy } from '../rag/rag.types';

export interface InventoryRecord {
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

const MOCK_ERP_INVENTORY: Record<string, Omit<InventoryRecord, 'daysOfSupply' | 'status'>> = {
  'SNS-TEMP-400': {
    sku: 'SNS-TEMP-400',
    name: 'Calibrated Cold-Chain Temp Sensor',
    onHandUnits: 140,
    dailyDemandUnits: 20,
    reorderPointUnits: 320,
    openPoUnits: 250,
    primarySupplier: 'Bharat Precision Electronics',
    leadTimeDays: 21,
  },
  'VALVE-IND-22': {
    sku: 'VALVE-IND-22',
    name: 'Stainless Cryo Check Valve',
    onHandUnits: 190,
    dailyDemandUnits: 10,
    reorderPointUnits: 180,
    openPoUnits: 0,
    primarySupplier: 'Apex Components',
    leadTimeDays: 14,
  },
  'PKG-COLD-08': {
    sku: 'PKG-COLD-08',
    name: 'Phase-Change Insulated Shipper',
    onHandUnits: 1850,
    dailyDemandUnits: 55,
    reorderPointUnits: 900,
    openPoUnits: 500,
    primarySupplier: 'Apex Components',
    leadTimeDays: 7,
  },
};

interface VendorQuote {
  vendor: string;
  unitPrice: number;
  moq: number;
  leadTimeDays: number;
  tariffPct: number;
  defectRatePct: number;
  oceanOrGroundFreightPerUnit: number;
  airFreightPerUnit: number;
}

const RFQ_QUOTES: Record<string, VendorQuote[]> = {
  'SNS-TEMP-400': [
    {
      vendor: 'Apex Components',
      unitPrice: 42.5,
      moq: 100,
      leadTimeDays: 10,
      tariffPct: 0,
      defectRatePct: 0.4,
      oceanOrGroundFreightPerUnit: 1.4,
      airFreightPerUnit: 4.5,
    },
    {
      vendor: 'ShenZhen MicroTech',
      unitPrice: 29.8,
      moq: 500,
      leadTimeDays: 32,
      tariffPct: 25,
      defectRatePct: 2.8,
      oceanOrGroundFreightPerUnit: 2.1,
      airFreightPerUnit: 8.9,
    },
    {
      vendor: 'Bharat Precision Electronics',
      unitPrice: 34.0,
      moq: 250,
      leadTimeDays: 21,
      tariffPct: 6.5,
      defectRatePct: 1.1,
      oceanOrGroundFreightPerUnit: 2.4,
      airFreightPerUnit: 8.3,
    },
  ],
  'VALVE-IND-22': [
    {
      vendor: 'Apex Components',
      unitPrice: 68.0,
      moq: 50,
      leadTimeDays: 14,
      tariffPct: 0,
      defectRatePct: 0.6,
      oceanOrGroundFreightPerUnit: 1.4,
      airFreightPerUnit: 5.2,
    },
    {
      vendor: 'ShenZhen MicroTech',
      unitPrice: 49.0,
      moq: 300,
      leadTimeDays: 35,
      tariffPct: 25,
      defectRatePct: 3.1,
      oceanOrGroundFreightPerUnit: 2.1,
      airFreightPerUnit: 9.5,
    },
    {
      vendor: 'Bharat Precision Electronics',
      unitPrice: 55.5,
      moq: 150,
      leadTimeDays: 24,
      tariffPct: 6.5,
      defectRatePct: 1.4,
      oceanOrGroundFreightPerUnit: 2.4,
      airFreightPerUnit: 8.6,
    },
  ],
  'PKG-COLD-08': [
    {
      vendor: 'Apex Components',
      unitPrice: 19.2,
      moq: 250,
      leadTimeDays: 7,
      tariffPct: 0,
      defectRatePct: 0.3,
      oceanOrGroundFreightPerUnit: 1.4,
      airFreightPerUnit: 3.8,
    },
    {
      vendor: 'ShenZhen MicroTech',
      unitPrice: 12.5,
      moq: 1000,
      leadTimeDays: 28,
      tariffPct: 15,
      defectRatePct: 1.9,
      oceanOrGroundFreightPerUnit: 2.1,
      airFreightPerUnit: 7.4,
    },
    {
      vendor: 'Bharat Precision Electronics',
      unitPrice: 14.8,
      moq: 500,
      leadTimeDays: 18,
      tariffPct: 5,
      defectRatePct: 0.9,
      oceanOrGroundFreightPerUnit: 2.4,
      airFreightPerUnit: 6.9,
    },
  ],
};

export const AGENT_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'search_knowledge_base',
    description:
      'Search the Supply Chain & Procurement knowledge base (RFQ comparisons, freight SLA policy, 3-way invoice SOP, cold-chain risk playbook) using Hybrid, BM25, or Vector retrieval.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Search query targeting procurement, logistics, AP, or cold-chain policies.',
        },
        strategy: {
          type: Type.STRING,
          description: 'Retrieval strategy: hybrid, rrf, bm25, or vector.',
        },
        topK: {
          type: Type.NUMBER,
          description: 'Number of top chunks to return (1-10).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'check_inventory_and_lead_times',
    description:
      'Query mock ERP inventory for critical SKUs (SNS-TEMP-400, VALVE-IND-22, PKG-COLD-08) to inspect on-hand units, days-of-supply, lead times, and stockout status.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        sku: {
          type: Type.STRING,
          description:
            'Optional SKU code (SNS-TEMP-400, VALVE-IND-22, PKG-COLD-08). Omit or pass ALL to inspect all SKUs.',
        },
      },
    },
  },
  {
    name: 'calculate_rfq_landed_cost',
    description:
      'Calculate tariff, freight, and defect-adjusted unit and total landed cost for an RFQ SKU across vendors.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        sku: {
          type: Type.STRING,
          description: 'SKU code: SNS-TEMP-400, VALVE-IND-22, or PKG-COLD-08.',
        },
        quantity: {
          type: Type.NUMBER,
          description: 'Order quantity in units (defaults to 500).',
        },
        vendor: {
          type: Type.STRING,
          description:
            'Optional vendor filter (Apex Components, ShenZhen MicroTech, Bharat Precision Electronics). Omit to compare all.',
        },
        freightMode: {
          type: Type.STRING,
          description: 'ocean (or ground) vs air. Defaults to ocean.',
        },
      },
      required: ['sku'],
    },
  },
];

export function checkInventoryAndLeadTimes(sku?: string): InventoryRecord[] {
  const normalized = sku?.trim().toUpperCase();
  const keys =
    normalized && normalized !== 'ALL' && MOCK_ERP_INVENTORY[normalized]
      ? [normalized]
      : Object.keys(MOCK_ERP_INVENTORY);

  return keys.map((key) => {
    const rec = MOCK_ERP_INVENTORY[key];
    const daysOfSupply = Number((rec.onHandUnits / rec.dailyDemandUnits).toFixed(1));
    const status: InventoryRecord['status'] =
      daysOfSupply <= 10
        ? 'CRITICAL_STOCKOUT_RISK'
        : daysOfSupply <= 20
          ? 'LOW_STOCK'
          : 'HEALTHY';
    return {
      ...rec,
      daysOfSupply,
      status,
    };
  });
}

export function calculateRfqLandedCost(params: {
  sku?: string;
  quantity?: number;
  vendor?: string;
  freightMode?: string;
}) {
  const skuKey = (params.sku ?? 'SNS-TEMP-400').trim().toUpperCase();
  const quotes = RFQ_QUOTES[skuKey] ?? RFQ_QUOTES['SNS-TEMP-400'];
  const quantity = Math.max(1, Math.round(params.quantity ?? 500));
  const useAir = params.freightMode?.toLowerCase() === 'air';
  const vendorFilter = params.vendor?.trim().toLowerCase();

  const filtered = vendorFilter
    ? quotes.filter((q) => q.vendor.toLowerCase().includes(vendorFilter))
    : quotes;

  const targetQuotes = filtered.length > 0 ? filtered : quotes;

  const breakdown = targetQuotes.map((q) => {
    const baseSubtotal = q.unitPrice * quantity;
    const tariffAmount = baseSubtotal * (q.tariffPct / 100);
    const freightPerUnit = useAir ? q.airFreightPerUnit : q.oceanOrGroundFreightPerUnit;
    const freightTotal = freightPerUnit * quantity;
    const totalLandedCost = baseSubtotal + tariffAmount + freightTotal;
    const rawUnitLandedCost = totalLandedCost / quantity;
    const goodFraction = 1 - q.defectRatePct / 100;
    const defectAdjustedUnitCost = rawUnitLandedCost / goodFraction;

    return {
      sku: skuKey,
      vendor: q.vendor,
      quantity,
      freightMode: useAir ? 'air' : 'ocean/ground',
      moq: q.moq,
      moqMet: quantity >= q.moq,
      leadTimeDays: useAir ? Math.max(4, Math.round(q.leadTimeDays * 0.35)) : q.leadTimeDays,
      unitPrice: q.unitPrice,
      tariffPct: q.tariffPct,
      tariffAmount: Number(tariffAmount.toFixed(2)),
      freightTotal: Number(freightTotal.toFixed(2)),
      defectRatePct: q.defectRatePct,
      rawUnitLandedCost: Number(rawUnitLandedCost.toFixed(2)),
      defectAdjustedUnitCost: Number(defectAdjustedUnitCost.toFixed(2)),
      totalLandedCost: Number(totalLandedCost.toFixed(2)),
    };
  });

  breakdown.sort((a, b) => a.defectAdjustedUnitCost - b.defectAdjustedUnitCost);

  return {
    sku: skuKey,
    quantity,
    freightMode: useAir ? 'air' : 'ocean/ground',
    recommendedVendor: breakdown[0]?.vendor ?? null,
    comparisons: breakdown,
  };
}

export async function executeAgentTool(
  name: string,
  args: Record<string, unknown>,
  ragService: RagService,
  defaults: { strategy: RetrievalStrategy; topK: number; alpha: number },
): Promise<unknown> {
  if (name === 'search_knowledge_base') {
    const query = String(args.query ?? '');
    const strategy = (args.strategy as RetrievalStrategy | undefined) ?? defaults.strategy;
    const topK = typeof args.topK === 'number' ? args.topK : defaults.topK;
    return ragService.search({
      query,
      strategy,
      topK,
      alpha: defaults.alpha,
    });
  }

  if (name === 'check_inventory_and_lead_times') {
    return {
      items: checkInventoryAndLeadTimes(
        typeof args.sku === 'string' ? args.sku : undefined,
      ),
    };
  }

  if (name === 'calculate_rfq_landed_cost') {
    return calculateRfqLandedCost({
      sku: typeof args.sku === 'string' ? args.sku : undefined,
      quantity: typeof args.quantity === 'number' ? args.quantity : undefined,
      vendor: typeof args.vendor === 'string' ? args.vendor : undefined,
      freightMode: typeof args.freightMode === 'string' ? args.freightMode : undefined,
    });
  }

  return { error: `Unknown tool: ${name}` };
}
