import { Injectable } from '@nestjs/common';
import { RagService } from '../rag/rag.service';
import type { RetrievalStrategy } from '../rag/rag.types';

export interface EvalCase {
  id: string;
  category: string;
  question: string;
  expectedDocIds: string[];
  expectedFacts: string[];
}

export interface StrategyBenchmarkResult {
  strategy: RetrievalStrategy;
  recallAtK: number;
  mrr: number;
  factCoverage: number;
  avgLatencyMs: number;
  estContextTokensPerQuery: number;
  perCase: Array<{
    caseId: string;
    matchedDocIds: string[];
    hitExpectedDoc: boolean;
    reciprocalRank: number;
    factCoverage: number;
    latencyMs: number;
  }>;
}

export interface BenchmarkRunResponse {
  topK: number;
  alpha: number;
  datasetSize: number;
  embeddingMode: string;
  ranAt: string;
  results: StrategyBenchmarkResult[];
}

const GOLDEN_DATASET: EvalCase[] = [
  {
    id: 'eval-rfq-sns-temp',
    category: 'Procurement / RFQ',
    question:
      'Compare Apex Components, ShenZhen MicroTech, and Bharat Precision Electronics for SNS-TEMP-400 unit price, tariff, and defect rate.',
    expectedDocIds: ['rfq-vendor-comparison-q4'],
    expectedFacts: ['42.50', '29.80', '25%', '34.00', '6.5%'],
  },
  {
    id: 'eval-air-freight-auth',
    category: 'Logistics & SLA',
    question:
      'Who must approve an expedited Air Freight surcharge of $6,500 and when is an emergency air-split allowed?',
    expectedDocIds: ['freight-and-sla-policy'],
    expectedFacts: ['Procurement Manager', '10,000', '30%', '70%'],
  },
  {
    id: 'eval-otif-safety-stock',
    category: 'Logistics & SLA',
    question:
      'What are the Tier-1 OTIF target, late delivery penalty percentage, and dynamic safety stock formula?',
    expectedDocIds: ['freight-and-sla-policy'],
    expectedFacts: ['96.5%', '1.5%', '10%', '1.65'],
  },
  {
    id: 'eval-invoice-3way',
    category: 'Finance & AP Ops',
    question:
      'What are the 3-way PO/GRN/Invoice matching tolerances for unit price and quantity, and who handles a $4,000 discrepancy?',
    expectedDocIds: ['invoice-discrepancy-sop'],
    expectedFacts: ['2.0%', '250', '3.0%', 'Category Manager'],
  },
  {
    id: 'eval-cold-chain-excursion',
    category: 'Quality & Cold Chain',
    question:
      'What is the difference between a minor and major cold-chain temperature excursion above 8°C?',
    expectedDocIds: ['cold-chain-risk-playbook'],
    expectedFacts: ['8.1°C', '45 minutes', '10.0°C', 'CAPA'],
  },
  {
    id: 'eval-carrier-failover',
    category: 'Quality & Cold Chain',
    question:
      'When is a primary cold-chain carrier failed over to CoolRoute Express or AeroCold Logistics?',
    expectedDocIds: ['cold-chain-risk-playbook'],
    expectedFacts: ['98.0%', '92.0%', 'CoolRoute Express', 'AeroCold Logistics'],
  },
];

@Injectable()
export class EvalService {
  constructor(private readonly ragService: RagService) {}

  getDataset(): EvalCase[] {
    return GOLDEN_DATASET;
  }

  async runBenchmark(options?: {
    topK?: number;
    alpha?: number;
  }): Promise<BenchmarkRunResponse> {
    const topK = Math.max(1, Math.min(10, options?.topK ?? 3));
    const alpha = Math.max(0, Math.min(1, options?.alpha ?? 0.6));
    const strategies: RetrievalStrategy[] = ['bm25', 'vector', 'hybrid'];

    const results: StrategyBenchmarkResult[] = [];

    for (const strategy of strategies) {
      let recallSum = 0;
      let mrrSum = 0;
      let factCovSum = 0;
      let latencySum = 0;
      let tokensSum = 0;

      const perCase: StrategyBenchmarkResult['perCase'] = [];

      for (const item of GOLDEN_DATASET) {
        const res = await this.ragService.search({
          query: item.question,
          strategy,
          topK,
          alpha,
        });

        const matchedDocIds = res.hits.map((h) => h.docId);
        const firstExpectedIdx = matchedDocIds.findIndex((id) =>
          item.expectedDocIds.includes(id),
        );
        const hitExpectedDoc = firstExpectedIdx !== -1;
        const reciprocalRank = hitExpectedDoc ? 1 / (firstExpectedIdx + 1) : 0;

        const combinedContext = res.hits.map((h) => h.text.toLowerCase()).join('\n');
        const matchedFacts = item.expectedFacts.filter((fact) =>
          combinedContext.includes(fact.toLowerCase()),
        );
        const factCoverage =
          item.expectedFacts.length > 0
            ? matchedFacts.length / item.expectedFacts.length
            : 1;

        const estTokens = Math.round(combinedContext.length / 4);

        recallSum += hitExpectedDoc ? 1 : 0;
        mrrSum += reciprocalRank;
        factCovSum += factCoverage;
        latencySum += res.latencyMs;
        tokensSum += estTokens;

        perCase.push({
          caseId: item.id,
          matchedDocIds,
          hitExpectedDoc,
          reciprocalRank: Number(reciprocalRank.toFixed(4)),
          factCoverage: Number(factCoverage.toFixed(4)),
          latencyMs: res.latencyMs,
        });
      }

      const count = GOLDEN_DATASET.length || 1;
      results.push({
        strategy,
        recallAtK: Number((recallSum / count).toFixed(4)),
        mrr: Number((mrrSum / count).toFixed(4)),
        factCoverage: Number((factCovSum / count).toFixed(4)),
        avgLatencyMs: Number((latencySum / count).toFixed(2)),
        estContextTokensPerQuery: Math.round(tokensSum / count),
        perCase,
      });
    }

    return {
      topK,
      alpha,
      datasetSize: GOLDEN_DATASET.length,
      embeddingMode: this.ragService.getEmbeddingMode(),
      ranAt: new Date().toISOString(),
      results,
    };
  }
}
