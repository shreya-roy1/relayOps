import { ConfigService } from '@nestjs/config';
import {
  calculateRfqLandedCost,
  checkInventoryAndLeadTimes,
} from '../agent/agent.tools';
import type { DatabaseService } from '../db/database.service';
import { EvalService } from '../eval/eval.service';
import { RagService } from './rag.service';

describe('API Contract Tests', () => {
  let rag: RagService;
  let evalService: EvalService;

  beforeEach(async () => {
    const config = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService;
    const db = {
      isEnabled: jest.fn().mockReturnValue(false),
    } as unknown as DatabaseService;

    rag = new RagService(config, db);
    await rag.onModuleInit();
    evalService = new EvalService(rag, db);
  });

  it('keeps RagSearchResponse contract stable', async () => {
    const res = await rag.search({
      query: 'cold chain excursion',
      strategy: 'hybrid',
      topK: 2,
      alpha: 0.6,
    });
    expect(res).toEqual(
      expect.objectContaining({
        query: expect.any(String),
        strategy: 'hybrid',
        topK: 2,
        alpha: 0.6,
        latencyMs: expect.any(Number),
        embeddingMode: expect.any(String),
        storageMode: expect.any(String),
        hits: expect.any(Array),
      }),
    );
    expect(res.hits[0]).toEqual(
      expect.objectContaining({
        chunkId: expect.any(String),
        docId: expect.any(String),
        score: expect.any(Number),
        bm25Score: expect.any(Number),
        vectorScore: expect.any(Number),
      }),
    );
  });

  it('keeps ERP inventory and RFQ cost contracts stable', () => {
    const items = checkInventoryAndLeadTimes();
    expect(items.length).toBeGreaterThanOrEqual(3);
    for (const item of items) {
      expect(item).toEqual(
        expect.objectContaining({
          sku: expect.any(String),
          daysOfSupply: expect.any(Number),
          status: expect.stringMatching(
            /^(CRITICAL_STOCKOUT_RISK|LOW_STOCK|HEALTHY)$/,
          ),
        }),
      );
    }

    const rfq = calculateRfqLandedCost({ sku: 'SNS-TEMP-400', quantity: 500 });
    expect(rfq).toEqual(
      expect.objectContaining({
        sku: 'SNS-TEMP-400',
        recommendedVendor: expect.any(String),
        comparisons: expect.any(Array),
      }),
    );
  });

  it('keeps EvalService benchmark response contract stable', async () => {
    const run = await evalService.runBenchmark({ topK: 3, alpha: 0.6 });
    expect(run).toEqual(
      expect.objectContaining({
        topK: 3,
        alpha: 0.6,
        datasetSize: expect.any(Number),
        results: expect.any(Array),
        ranAt: expect.any(String),
      }),
    );
    for (const row of run.results) {
      expect(row).toEqual(
        expect.objectContaining({
          strategy: expect.any(String),
          recallAtK: expect.any(Number),
          mrr: expect.any(Number),
          factCoverage: expect.any(Number),
          avgLatencyMs: expect.any(Number),
          estContextTokensPerQuery: expect.any(Number),
          perCase: expect.any(Array),
        }),
      );
    }
  });
});
