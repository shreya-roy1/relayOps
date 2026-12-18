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

  it('deletes documents and removes their chunks from search', async () => {
    const doc = await service.ingestDocument({
      id: 'temp-sop-delete-test',
      title: 'Temporary Customs SOP',
      category: 'Test',
      content: 'UniqueTokenXYZ99 customs clearance rule for testing deletion.',
    });

    const before = await service.search({
      query: 'UniqueTokenXYZ99',
      strategy: 'bm25',
      topK: 3,
    });
    expect(before.hits[0]?.docId).toBe(doc.id);

    const deleted = await service.deleteDocument(doc.id);
    expect(deleted.deleted).toBe(true);

    const after = await service.search({
      query: 'UniqueTokenXYZ99',
      strategy: 'bm25',
      topK: 3,
    });
    expect(after.hits.some((h) => h.docId === doc.id)).toBe(false);
  });

  it('rejects unsupported file types and empty uploads with BadRequestException', async () => {
    await expect(
      service.ingestFile({
        buffer: Buffer.from('MZ...', 'utf-8'),
        originalname: 'malware.exe',
        mimetype: 'application/octet-stream',
      }),
    ).rejects.toThrow(/Unsupported file type/i);

    await expect(
      service.ingestFile({
        buffer: Buffer.from('   ', 'utf-8'),
        originalname: 'empty.txt',
        mimetype: 'text/plain',
      }),
    ).rejects.toThrow(/No readable text/i);
  });

  it('caches repeated normalized query embeddings in memory', async () => {
    expect(service.getEmbeddingCacheSize()).toBe(0);
    await service.search({
      query: 'SNS-TEMP-400 tariff defect rate',
      strategy: 'vector',
      topK: 2,
    });
    expect(service.getEmbeddingCacheSize()).toBe(1);

    await service.search({
      query: '  sns-temp-400 tariff defect rate  ',
      strategy: 'hybrid',
      topK: 2,
    });
    expect(service.getEmbeddingCacheSize()).toBe(1);

    await service.search({
      query: 'cold chain temperature excursion',
      strategy: 'hybrid',
      topK: 2,
    });
    expect(service.getEmbeddingCacheSize()).toBe(2);
  });
});
