import { ConfigService } from '@nestjs/config';
import type { DatabaseService } from '../db/database.service';
import { RagService } from './rag.service';

describe('RagService (in-memory mode)', () => {
  let service: RagService;

  beforeEach(async () => {
    const configService = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService;

    const dbService = {
      isEnabled: jest.fn().mockReturnValue(false),
    } as unknown as DatabaseService;

    service = new RagService(configService, dbService);
    await service.onModuleInit();
  });

  it('seeds 4 supply-chain documents on init', async () => {
    const docs = await service.listDocuments();
    expect(docs).toHaveLength(4);
    expect(service.getStorageMode()).toBe('in-memory');
    expect(service.getEmbeddingMode()).toBe('deterministic-hash-128d');
  });

  it('supports bm25, vector, hybrid, and rrf search strategies', async () => {
    for (const strategy of ['bm25', 'vector', 'hybrid', 'rrf'] as const) {
      const res = await service.search({
        query: 'SNS-TEMP-400 tariff defect rate',
        strategy,
        topK: 3,
      });
      expect(res.strategy).toBe(strategy);
      expect(res.hits.length).toBeGreaterThan(0);
      expect(res.hits[0].docId).toBe('rfq-vendor-comparison-q4');
    }
  });

  it('parses and indexes uploaded CSV RFQ files', async () => {
    const csv = [
      'SKU,Vendor,UnitPrice,LeadTimeDays',
      'CAP-990,Nordic Supply,12.50,8',
      'CAP-990,Pacific Parts,10.20,25',
    ].join('\n');

    const doc = await service.ingestFile({
      buffer: Buffer.from(csv, 'utf-8'),
      originalname: 'q1-cap-quotes.csv',
      mimetype: 'text/csv',
    });

    expect(doc.title).toBe('q1-cap-quotes');
    expect(doc.chunkCount).toBeGreaterThan(0);

    const search = await service.search({
      query: 'Nordic Supply CAP-990',
      strategy: 'hybrid',
      topK: 2,
    });
    expect(search.hits[0].docId).toBe(doc.id);
  });
});
