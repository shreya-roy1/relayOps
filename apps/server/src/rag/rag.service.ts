import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';
import { parse as parseCsv } from 'csv-parse/sync';
import { DatabaseService } from '../db/database.service';
import { SEED_SUPPLY_CHAIN_CORPUS } from './seed-corpus';
import type {
  RagChunk,
  RagDocument,
  RagDocumentInput,
  RagHit,
  RagSearchOptions,
  RagSearchResponse,
  RetrievalStrategy,
} from './rag.types';

const STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'has',
  'he',
  'in',
  'is',
  'it',
  'its',
  'of',
  'on',
  'or',
  'that',
  'the',
  'to',
  'was',
  'were',
  'will',
  'with',
]);

const HASH_DIM = 128;
const RRF_K = 60;
const QUERY_EMBED_CACHE_MAX = 200;
const EMBED_BATCH_SIZE = 8;

type EmbeddingResult = {
  vector: number[];
  model: 'gemini-text-embedding-004' | 'deterministic-hash-128d';
};

@Injectable()
export class RagService implements OnModuleInit {
  private readonly logger = new Logger(RagService.name);
  private readonly documents = new Map<string, RagDocument>();
  private readonly chunks: RagChunk[] = [];
  private readonly queryEmbedCache = new Map<string, EmbeddingResult>();
  private readonly genAI: GoogleGenAI | null;
  private readonly useGeminiEmbeddings: boolean;

  getEmbeddingCacheSize(): number {
    return this.queryEmbedCache.size;
  }

  constructor(
    private readonly configService: ConfigService,
    private readonly db: DatabaseService,
  ) {
    const apiKey = this.configService.get<string>('GEMINI_API_KEY')?.trim();
    this.useGeminiEmbeddings = Boolean(apiKey);
    this.genAI = apiKey ? new GoogleGenAI({ apiKey }) : null;
  }

  async onModuleInit(): Promise<void> {
    if (this.db.isEnabled()) {
      const existing = await this.db.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM rag_documents',
      );
      const count = Number(existing.rows[0]?.count ?? 0);
      if (count === 0) {
        for (const doc of SEED_SUPPLY_CHAIN_CORPUS) {
          await this.ingestDocument(doc);
        }
        this.logger.log(
          `Seeded ${SEED_SUPPLY_CHAIN_CORPUS.length} documents into Neon PostgreSQL`,
        );
      } else {
        this.logger.log(
          `Loaded ${count} existing documents from Neon PostgreSQL`,
        );
      }
      return;
    }

    for (const doc of SEED_SUPPLY_CHAIN_CORPUS) {
      await this.ingestDocument(doc);
    }
    this.logger.log(
      `Seeded ${this.documents.size} documents (${this.chunks.length} chunks) in-memory using ${this.getEmbeddingMode()}`,
    );
  }

  getEmbeddingMode(): 'gemini-text-embedding-004' | 'deterministic-hash-128d' {
    return this.useGeminiEmbeddings
      ? 'gemini-text-embedding-004'
      : 'deterministic-hash-128d';
  }

  getStorageMode(): 'neon-pgvector' | 'in-memory' {
    return this.db.isEnabled() ? 'neon-pgvector' : 'in-memory';
  }

  async listDocuments(): Promise<RagDocument[]> {
    if (this.db.isEnabled()) {
      const res = await this.db.query<{
        id: string;
        title: string;
        category: string;
        content: string;
        chunk_count: number;
        updated_at: Date;
      }>(
        'SELECT id, title, category, content, chunk_count, updated_at FROM rag_documents ORDER BY updated_at DESC',
      );
      return res.rows.map((r) => ({
        id: r.id,
        title: r.title,
        category: r.category,
        content: r.content,
        chunkCount: r.chunk_count,
        updatedAt: new Date(r.updated_at).toISOString(),
      }));
    }
    return Array.from(this.documents.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
  }

  async deleteDocument(id: string): Promise<{ deleted: boolean; id: string }> {
    const cleanId = id.trim();
    if (!cleanId) {
      throw new BadRequestException('Document id is required');
    }

    if (this.db.isEnabled()) {
      const res = await this.db.query(
        'DELETE FROM rag_documents WHERE id = $1',
        [cleanId],
      );
      return { deleted: (res.rowCount ?? 0) > 0, id: cleanId };
    }

    const existed = this.documents.delete(cleanId);
    for (let i = this.chunks.length - 1; i >= 0; i--) {
      if (this.chunks[i].docId === cleanId) {
        this.chunks.splice(i, 1);
      }
    }
    return { deleted: existed, id: cleanId };
  }

  async ingestFile(params: {
    buffer: Buffer;
    originalname: string;
    mimetype: string;
    title?: string;
    category?: string;
  }): Promise<RagDocument> {
    const allowedExts = new Set(['pdf', 'csv', 'txt', 'md']);
    const ext = params.originalname.split('.').pop()?.toLowerCase() ?? '';
    if (
      ext &&
      !allowedExts.has(ext) &&
      !['application/pdf', 'text/csv', 'text/plain', 'text/markdown'].includes(
        params.mimetype,
      )
    ) {
      throw new BadRequestException(
        `Unsupported file type ".${ext}". Allowed: .pdf, .csv, .txt, .md`,
      );
    }

    let extractedText = '';

    if (ext === 'pdf' || params.mimetype === 'application/pdf') {
      // Lazy-load pdf-parse v1 so serverless cold starts avoid unused PDF parser overhead
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const pdfParse = require('pdf-parse') as (
        buf: Buffer,
      ) => Promise<{ text?: string }>;
      const result = await pdfParse(params.buffer);
      extractedText = result.text?.trim() ?? '';
    } else if (ext === 'csv' || params.mimetype === 'text/csv') {
      const rows = parseCsv(params.buffer.toString('utf-8'), {
        columns: true,
        skip_empty_lines: true,
        trim: true,
      }) as Array<Record<string, string>>;
      extractedText = rows
        .map((row, idx) => {
          const pairs = Object.entries(row)
            .map(([k, v]) => `${k}: ${v}`)
            .join(' | ');
          return `Row ${idx + 1}: ${pairs}`;
        })
        .join('\n\n');
    } else {
      extractedText = params.buffer.toString('utf-8').trim();
    }

    if (!extractedText) {
      throw new BadRequestException(
        `No readable text extracted from ${params.originalname}`,
      );
    }

    const baseName = params.originalname.replace(/\.[^.]+$/, '');
    return this.ingestDocument({
      title: params.title?.trim() || baseName,
      category: params.category?.trim() || `Uploaded (${ext.toUpperCase() || 'DOC'})`,
      content: extractedText,
    });
  }

  async ingestDocument(input: RagDocumentInput): Promise<RagDocument> {
    if (!input?.title?.trim() || !input?.content?.trim()) {
      throw new BadRequestException('title and content are required');
    }

    const id =
      input.id?.trim() ||
      input.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') ||
      `doc-${Date.now()}`;

    const category = input.category?.trim() || 'General Supply Chain';
    const title = input.title.trim();
    const content = input.content.trim();
    const textChunks = this.chunkParagraphAware(content, 650, 100);
    const updatedAt = new Date().toISOString();

    const embeddings = await this.embedTexts(textChunks);
    const preparedChunks: Array<RagChunk & { embeddingModel: string }> =
      textChunks.map((text, idx) => ({
        id: `${id}#chunk-${idx}`,
        docId: id,
        docTitle: title,
        category,
        chunkIndex: idx,
        text,
        tokens: this.tokenize(text),
        embedding: embeddings[idx].vector,
        embeddingModel: embeddings[idx].model,
      }));

    if (this.db.isEnabled()) {
      await this.db.withTransaction(async (client) => {
        await client.query(
          `INSERT INTO rag_documents (id, title, category, content, chunk_count, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO UPDATE SET
             title = EXCLUDED.title,
             category = EXCLUDED.category,
             content = EXCLUDED.content,
             chunk_count = EXCLUDED.chunk_count,
             updated_at = EXCLUDED.updated_at`,
          [id, title, category, content, preparedChunks.length, updatedAt],
        );

        await client.query('DELETE FROM rag_chunks WHERE doc_id = $1', [id]);

        if (preparedChunks.length > 0) {
          const values: unknown[] = [];
          const placeholders = preparedChunks.map((chunk, i) => {
            const base = i * 9;
            values.push(
              chunk.id,
              chunk.docId,
              chunk.docTitle,
              chunk.category,
              chunk.chunkIndex,
              chunk.text,
              chunk.tokens,
              chunk.embeddingModel,
              `[${chunk.embedding.join(',')}]`,
            );
            return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}::vector)`;
          });

          await client.query(
            `INSERT INTO rag_chunks (id, doc_id, doc_title, category, chunk_index, text, tokens, embedding_model, embedding)
             VALUES ${placeholders.join(', ')}`,
            values,
          );
        }
      });
    } else {
      for (let i = this.chunks.length - 1; i >= 0; i--) {
        if (this.chunks[i].docId === id) {
          this.chunks.splice(i, 1);
        }
      }
      this.chunks.push(...preparedChunks);
      this.documents.set(id, {
        id,
        title,
        category,
        updatedAt,
        content,
        chunkCount: preparedChunks.length,
      });
    }

    return {
      id,
      title,
      category,
      updatedAt,
      content,
      chunkCount: preparedChunks.length,
    };
  }

  async search(options: RagSearchOptions): Promise<RagSearchResponse> {
    const started = performance.now();
    const strategy: RetrievalStrategy = options.strategy ?? 'hybrid';
    const topK = Math.max(1, Math.min(20, options.topK ?? 4));
    const alpha = Math.max(0, Math.min(1, options.alpha ?? 0.6));
    const query = (options.query ?? '').trim();

    if (!query) {
      return {
        query,
        strategy,
        topK,
        alpha,
        latencyMs: Number((performance.now() - started).toFixed(2)),
        embeddingMode: this.getEmbeddingMode(),
        storageMode: this.getStorageMode(),
        hits: [],
      };
    }

    const queryEmbed = await this.embedQueryCached(query);

    let hits: RagHit[];
    if (this.db.isEnabled()) {
      hits = await this.searchPostgres(
        query,
        queryEmbed,
        strategy,
        alpha,
        topK,
      );
    } else {
      hits = this.searchInMemory(query, queryEmbed.vector, strategy, alpha);
    }

    return {
      query,
      strategy,
      topK,
      alpha,
      latencyMs: Number((performance.now() - started).toFixed(2)),
      embeddingMode: this.getEmbeddingMode(),
      storageMode: this.getStorageMode(),
      hits: hits.slice(0, topK),
    };
  }

  private async searchPostgres(
    query: string,
    queryEmbed: EmbeddingResult,
    strategy: RetrievalStrategy,
    alpha: number,
    topK: number,
  ): Promise<RagHit[]> {
    const vectorLiteral = `[${queryEmbed.vector.join(',')}]`;
    const tsTerms = Array.from(
      new Set(
        this.tokenize(query)
          .map((t) => t.replace(/[^a-z0-9]/g, ''))
          .filter(Boolean),
      ),
    );
    const tsQueryStr = tsTerms.join(' | ');
    const sqlLimit =
      strategy === 'bm25' || strategy === 'vector'
        ? topK
        : Math.max(topK * 4, 24);

    const orderClause =
      strategy === 'bm25'
        ? 'ORDER BY raw_bm25 DESC'
        : 'ORDER BY vector_score DESC';

    const res = await this.db.query<{
      id: string;
      doc_id: string;
      doc_title: string;
      category: string;
      chunk_index: number;
      text: string;
      raw_bm25: number;
      vector_score: number;
    }>(
      tsQueryStr
        ? `SELECT
             id,
             doc_id,
             doc_title,
             category,
             chunk_index,
             text,
             COALESCE(ts_rank_cd(search_tsv, to_tsquery('english', $1)), 0)::float8 AS raw_bm25,
             GREATEST(0, 1 - (embedding <=> $2::vector))::float8 AS vector_score
           FROM rag_chunks
           WHERE embedding_model = $3 OR embedding_model = 'unknown'
           ${orderClause}
           LIMIT $4`
        : `SELECT
             id,
             doc_id,
             doc_title,
             category,
             chunk_index,
             text,
             0::float8 AS raw_bm25,
             GREATEST(0, 1 - (embedding <=> $1::vector))::float8 AS vector_score
           FROM rag_chunks
           WHERE embedding_model = $2 OR embedding_model = 'unknown'
           ORDER BY vector_score DESC
           LIMIT $3`,
      tsQueryStr
        ? [tsQueryStr, vectorLiteral, queryEmbed.model, sqlLimit]
        : [vectorLiteral, queryEmbed.model, sqlLimit],
    );

    if (res.rows.length === 0) return [];
    const maxBm25 = Math.max(...res.rows.map((r) => r.raw_bm25), 0);

    const base = res.rows.map((r) => ({
      chunkId: r.id,
      docId: r.doc_id,
      docTitle: r.doc_title,
      category: r.category,
      chunkIndex: r.chunk_index,
      text: r.text,
      bm25Score: maxBm25 > 0 ? r.raw_bm25 / maxBm25 : 0,
      vectorScore: r.vector_score,
    }));

    return this.scoreAndSortHits(base, strategy, alpha);
  }

  private searchInMemory(
    query: string,
    queryEmbedding: number[],
    strategy: RetrievalStrategy,
    alpha: number,
  ): RagHit[] {
    if (this.chunks.length === 0) return [];
    const queryTokens = this.tokenize(query);
    const rawBm25Scores = this.computeBm25Scores(queryTokens);
    const maxBm25 = Math.max(...rawBm25Scores, 0);

    const base = this.chunks.map((chunk, i) => ({
      chunkId: chunk.id,
      docId: chunk.docId,
      docTitle: chunk.docTitle,
      category: chunk.category,
      chunkIndex: chunk.chunkIndex,
      text: chunk.text,
      bm25Score: maxBm25 > 0 ? rawBm25Scores[i] / maxBm25 : 0,
      vectorScore: Math.max(
        0,
        this.cosineSimilarity(queryEmbedding, chunk.embedding),
      ),
    }));

    return this.scoreAndSortHits(base, strategy, alpha);
  }

  private scoreAndSortHits(
    items: Array<{
      chunkId: string;
      docId: string;
      docTitle: string;
      category: string;
      chunkIndex: number;
      text: string;
      bm25Score: number;
      vectorScore: number;
    }>,
    strategy: RetrievalStrategy,
    alpha: number,
  ): RagHit[] {
    let rrfMap: Map<string, number> | null = null;
    if (strategy === 'rrf') {
      const bm25Ranked = [...items].sort((a, b) => b.bm25Score - a.bm25Score);
      const vectorRanked = [...items].sort(
        (a, b) => b.vectorScore - a.vectorScore,
      );
      const bm25RankMap = new Map(
        bm25Ranked.map((item, idx) => [item.chunkId, idx + 1]),
      );
      const vectorRankMap = new Map(
        vectorRanked.map((item, idx) => [item.chunkId, idx + 1]),
      );
      rrfMap = new Map();
      const maxRrf = 2 / (RRF_K + 1);
      for (const item of items) {
        const rb = bm25RankMap.get(item.chunkId) ?? items.length;
        const rv = vectorRankMap.get(item.chunkId) ?? items.length;
        const rrfRaw = 1 / (RRF_K + rb) + 1 / (RRF_K + rv);
        rrfMap.set(item.chunkId, rrfRaw / maxRrf);
      }
    }

    const scored: RagHit[] = items.map((item) => {
      let score = 0;
      if (strategy === 'bm25') {
        score = item.bm25Score;
      } else if (strategy === 'vector') {
        score = item.vectorScore;
      } else if (strategy === 'rrf') {
        score = rrfMap?.get(item.chunkId) ?? 0;
      } else {
        score = alpha * item.vectorScore + (1 - alpha) * item.bm25Score;
      }

      return {
        ...item,
        score: Number(score.toFixed(4)),
        bm25Score: Number(item.bm25Score.toFixed(4)),
        vectorScore: Number(item.vectorScore.toFixed(4)),
      };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored;
  }

  private chunkParagraphAware(
    content: string,
    maxChars = 650,
    overlapChars = 100,
  ): string[] {
    const paragraphs = content
      .split(/\n\s*\n+/)
      .map((p) => p.trim())
      .filter(Boolean);

    const result: string[] = [];
    let current = '';

    const pushWithSplit = (block: string) => {
      if (block.length <= maxChars) {
        result.push(block);
        return;
      }
      let start = 0;
      while (start < block.length) {
        const end = Math.min(block.length, start + maxChars);
        result.push(block.slice(start, end).trim());
        if (end >= block.length) break;
        start = Math.max(0, end - overlapChars);
      }
    };

    for (const para of paragraphs) {
      if (!current) {
        if (para.length > maxChars) {
          pushWithSplit(para);
        } else {
          current = para;
        }
      } else if (current.length + para.length + 2 <= maxChars) {
        current = `${current}\n\n${para}`;
      } else {
        result.push(current);
        if (para.length > maxChars) {
          pushWithSplit(para);
          current = '';
        } else {
          current = para;
        }
      }
    }

    if (current) {
      result.push(current);
    }

    return result.length > 0 ? result : [content.trim()];
  }

  private tokenize(text: string): string[] {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9°.-]+/g, ' ')
      .split(/\s+/)
      .map((t) => t.replace(/^[.-]+|[.-]+$/g, ''))
      .filter((t) => t.length > 1 && !STOPWORDS.has(t));
  }

  private computeBm25Scores(queryTokens: string[]): number[] {
    const N = this.chunks.length;
    if (N === 0 || queryTokens.length === 0) {
      return new Array(N).fill(0);
    }

    const k1 = 1.5;
    const b = 0.75;
    const avgDl =
      this.chunks.reduce((sum, c) => sum + c.tokens.length, 0) / N || 1;

    const uniqueQueryTerms = Array.from(new Set(queryTokens));
    const docFreq = new Map<string, number>();

    for (const term of uniqueQueryTerms) {
      let df = 0;
      for (const chunk of this.chunks) {
        if (chunk.tokens.includes(term)) {
          df++;
        }
      }
      docFreq.set(term, df);
    }

    return this.chunks.map((chunk) => {
      const dl = chunk.tokens.length || 1;
      const tfMap = new Map<string, number>();
      for (const tok of chunk.tokens) {
        tfMap.set(tok, (tfMap.get(tok) ?? 0) + 1);
      }

      let score = 0;
      for (const term of uniqueQueryTerms) {
        const tf = tfMap.get(term) ?? 0;
        if (tf === 0) continue;
        const df = docFreq.get(term) ?? 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        const denom = tf + k1 * (1 - b + b * (dl / avgDl));
        score += idf * ((tf * (k1 + 1)) / denom);
      }
      return score;
    });
  }

  private async embedQueryCached(query: string): Promise<EmbeddingResult> {
    const key = query.trim().toLowerCase();
    const cached = this.queryEmbedCache.get(key);
    if (cached) {
      // Refresh LRU order
      this.queryEmbedCache.delete(key);
      this.queryEmbedCache.set(key, cached);
      return cached;
    }

    const result = await this.embedText(query);
    if (this.queryEmbedCache.size >= QUERY_EMBED_CACHE_MAX) {
      const oldestKey = this.queryEmbedCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.queryEmbedCache.delete(oldestKey);
      }
    }
    this.queryEmbedCache.set(key, result);
    return result;
  }

  private async embedTexts(texts: string[]): Promise<EmbeddingResult[]> {
    const results: EmbeddingResult[] = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
      const batch = texts.slice(i, i + EMBED_BATCH_SIZE);
      const batchResults = await Promise.all(
        batch.map((text) => this.embedText(text)),
      );
      results.push(...batchResults);
    }
    return results;
  }

  private async embedText(text: string): Promise<EmbeddingResult> {
    if (this.genAI) {
      try {
        const response = await this.genAI.models.embedContent({
          model: 'text-embedding-004',
          contents: text,
        });
        const values = response.embeddings?.[0]?.values;
        if (values && values.length > 0) {
          return {
            vector: this.l2Normalize(values),
            model: 'gemini-text-embedding-004',
          };
        }
      } catch (err) {
        this.logger.warn(
          `Gemini embedding failed, falling back to deterministic 128d hash: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return {
      vector: this.deterministicHashEmbed(text),
      model: 'deterministic-hash-128d',
    };
  }

  private deterministicHashEmbed(text: string): number[] {
    const vec = new Array<number>(HASH_DIM).fill(0);
    const tokens = this.tokenize(text);

    for (const token of tokens) {
      this.addHashedFeature(vec, `u:${token}`, 2.0);
      if (token.length >= 3) {
        for (let i = 0; i <= token.length - 3; i++) {
          const trigram = token.slice(i, i + 3);
          this.addHashedFeature(vec, `t:${trigram}`, 1.0);
        }
      }
    }

    return this.l2Normalize(vec);
  }

  private addHashedFeature(vec: number[], feature: string, weight: number): void {
    let hash = 2166136261;
    for (let i = 0; i < feature.length; i++) {
      hash ^= feature.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = (hash >>> 0) % HASH_DIM;
    const sign = (hash & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  }

  private l2Normalize(vec: number[]): number[] {
    let normSq = 0;
    for (const v of vec) normSq += v * v;
    if (normSq === 0) return vec;
    const norm = Math.sqrt(normSq);
    return vec.map((v) => v / norm);
  }

  private cosineSimilarity(a: number[], b: number[]): number {
    const len = Math.min(a.length, b.length);
    if (len === 0) return 0;
    let dot = 0;
    for (let i = 0; i < len; i++) {
      dot += a[i] * b[i];
    }
    return dot;
  }
}
