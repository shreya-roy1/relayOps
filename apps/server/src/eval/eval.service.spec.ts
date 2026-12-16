import { ConfigService } from '@nestjs/config';
import type { DatabaseService } from '../db/database.service';
import { RagService } from '../rag/rag.service';
import { EvalService } from './eval.service';

describe('EvalService', () => {
  let evalService: EvalService;

  beforeEach(async () => {
    const configService = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService;

    const dbService = {
      isEnabled: jest.fn().mockReturnValue(false),
    } as unknown as DatabaseService;

    const ragService = new RagService(configService, dbService);
    await ragService.onModuleInit();
    evalService = new EvalService(ragService, dbService);
  });

  it('runs benchmark across bm25, vector, hybrid, and rrf', async () => {
    const res = await evalService.runBenchmark({ topK: 3, alpha: 0.6 });
    expect(res.datasetSize).toBe(6);
    expect(res.results.map((r) => r.strategy)).toEqual([
      'bm25',
      'vector',
      'hybrid',
      'rrf',
    ]);
    for (const row of res.results) {
      expect(row.recallAtK).toBeGreaterThanOrEqual(0.8);
      expect(row.mrr).toBeGreaterThan(0.7);
    }
  });
});
