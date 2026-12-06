import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';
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

@Injectable()
export class RagService implements OnModuleInit {
  private readonly logger = new Logger(RagService.name);
  private readonly documents = new Map<string, RagDocument>();
  private readonly chunks: RagChunk[] = [];
  private readonly genAI: GoogleGenAI | null;
  private readonly useGeminiEmbeddings: boolean;

  constructor(private readonly configService: ConfigService) {
    const apiKey = this.configService.get<string>('GEMINI_API_KEY')?.trim();
    this.useGeminiEmbeddings = Boolean(apiKey);
    this.genAI = apiKey ? new GoogleGenAI({ apiKey }) : null;
  }

  async onModuleInit(): Promise<void> {
    for (const doc of SEED_SUPPLY_CHAIN_CORPUS) {
      await this.ingestDocument(doc);
    }
    this.logger.log(
      `Seeded ${this.documents.size} documents (${this.chunks.length} chunks) using ${this.getEmbeddingMode()}`,
    );
  }

  getEmbeddingMode(): 'gemini-text-embedding-004' | 'deterministic-hash-128d' {
    return this.useGeminiEmbeddings
      ? 'gemini-text-embedding-004'
      : 'deterministic-hash-128d';
  }

  listDocuments(): RagDocument[] {
    return Array.from(this.documents.values());
  }

  async ingestDocument(input: RagDocumentInput): Promise<RagDocument> {
    const id =
      input.id?.trim() ||
      input.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') ||
      `doc-${Date.now()}`;

    // Remove previous chunks if re-ingesting same doc ID
    for (let i = this.chunks.length - 1; i >= 0; i--) {
      if (this.chunks[i].docId === id) {
        this.chunks.splice(i, 1);
      }
    }

    const category = input.category?.trim() || 'General Supply Chain';
    const textChunks = this.chunkParagraphAware(input.content, 650, 100);

    for (let idx = 0; idx < textChunks.length; idx++) {
      const text = textChunks[idx];
      const tokens = this.tokenize(text);
      const embedding = await this.embedText(text);

      this.chunks.push({
        id: `${id}#chunk-${idx}`,
        docId: id,
        docTitle: input.title.trim(),
        category,
        chunkIndex: idx,
        text,
        tokens,
        embedding,
      });
    }

    const doc: RagDocument = {
      id,
      title: input.title.trim(),
      category,
      updatedAt: new Date().toISOString(),
      content: input.content.trim(),
      chunkCount: textChunks.length,
    };
    this.documents.set(id, doc);
    return doc;
  }

  async search(options: RagSearchOptions): Promise<RagSearchResponse> {
    const started = performance.now();
    const strategy: RetrievalStrategy = options.strategy ?? 'hybrid';
    const topK = Math.max(1, Math.min(20, options.topK ?? 4));
    const alpha = Math.max(0, Math.min(1, options.alpha ?? 0.6));
    const query = (options.query ?? '').trim();

    if (!query || this.chunks.length === 0) {
      return {
        query,
        strategy,
        topK,
        alpha,
        latencyMs: Number((performance.now() - started).toFixed(2)),
        embeddingMode: this.getEmbeddingMode(),
        hits: [],
      };
    }

    const queryTokens = this.tokenize(query);
    const queryEmbedding = await this.embedText(query);

    const rawBm25Scores = this.computeBm25Scores(queryTokens);
    const maxBm25 = Math.max(...rawBm25Scores, 0);

    const scored: RagHit[] = this.chunks.map((chunk, i) => {
      const bm25Score = maxBm25 > 0 ? rawBm25Scores[i] / maxBm25 : 0;
      const vectorScore = Math.max(
        0,
        this.cosineSimilarity(queryEmbedding, chunk.embedding),
      );

      let score = 0;
      if (strategy === 'bm25') {
        score = bm25Score;
      } else if (strategy === 'vector') {
        score = vectorScore;
      } else {
        score = alpha * vectorScore + (1 - alpha) * bm25Score;
      }

      return {
        chunkId: chunk.id,
        docId: chunk.docId,
        docTitle: chunk.docTitle,
        category: chunk.category,
        chunkIndex: chunk.chunkIndex,
        text: chunk.text,
        score: Number(score.toFixed(4)),
        bm25Score: Number(bm25Score.toFixed(4)),
        vectorScore: Number(vectorScore.toFixed(4)),
      };
    });

    scored.sort((a, b) => b.score - a.score);

    return {
      query,
      strategy,
      topK,
      alpha,
      latencyMs: Number((performance.now() - started).toFixed(2)),
      embeddingMode: this.getEmbeddingMode(),
      hits: scored.slice(0, topK),
    };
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

  private async embedText(text: string): Promise<number[]> {
    if (this.genAI) {
      try {
        const response = await this.genAI.models.embedContent({
          model: 'text-embedding-004',
          contents: text,
        });
        const values = response.embeddings?.[0]?.values;
        if (values && values.length > 0) {
          return this.l2Normalize(values);
        }
      } catch (err) {
        this.logger.warn(
          `Gemini embedding failed, falling back to deterministic 128d hash: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return this.deterministicHashEmbed(text);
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
