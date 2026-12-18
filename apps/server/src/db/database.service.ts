import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resolver } from 'node:dns/promises';
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private pool: Pool | null = null;
  private initialized = false;
  private readonly databaseUrl: string | undefined;

  constructor(private readonly configService: ConfigService) {
    this.databaseUrl = this.configService.get<string>('DATABASE_URL')?.trim();
    if (this.databaseUrl) {
      const rejectUnauthorized =
        this.configService.get<string>('DATABASE_SSL_REJECT_UNAUTHORIZED') !==
        'false';
      this.pool = new Pool({
        connectionString: this.databaseUrl,
        ssl: { rejectUnauthorized },
        max: 10,
      });
    }
  }

  isEnabled(): boolean {
    return this.pool !== null && this.initialized;
  }

  async onModuleInit(): Promise<void> {
    if (!this.pool || !this.databaseUrl) {
      this.logger.log('DATABASE_URL not set; running in in-memory mode.');
      return;
    }

    try {
      await this.initSchema(this.pool);
      this.initialized = true;
      this.logger.log('Connected to Neon PostgreSQL with pgvector + tsvector.');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('ENOTFOUND')) {
        const retried = await this.retryWithPublicDns(this.databaseUrl);
        if (retried) return;
      }
      this.logger.error(
        `Failed to initialize PostgreSQL; falling back to in-memory mode: ${message}`,
      );
      await this.pool.end().catch(() => {});
      this.pool = null;
      this.initialized = false;
    }
  }

  private async retryWithPublicDns(connectionString: string): Promise<boolean> {
    try {
      const parsed = new URL(connectionString);
      const resolver = new Resolver();
      resolver.setServers(['8.8.8.8', '1.1.1.1']);
      const addresses = await resolver.resolve4(parsed.hostname);
      if (!addresses.length) return false;

      const rejectUnauthorized =
        this.configService.get<string>('DATABASE_SSL_REJECT_UNAUTHORIZED') !==
        'false';
      await this.pool?.end().catch(() => {});
      this.pool = new Pool({
        host: addresses[0],
        port: Number(parsed.port || 5432),
        user: decodeURIComponent(parsed.username),
        password: decodeURIComponent(parsed.password),
        database: parsed.pathname.replace(/^\//, ''),
        ssl: { rejectUnauthorized, servername: parsed.hostname },
        max: 10,
      });

      await this.initSchema(this.pool);
      this.initialized = true;
      this.logger.log(
        `Connected to Neon PostgreSQL (${parsed.hostname} -> ${addresses[0]}) with pgvector + tsvector.`,
      );
      return true;
    } catch {
      return false;
    }
  }

  private async initSchema(pool: Pool): Promise<void> {
    await pool.query('CREATE EXTENSION IF NOT EXISTS vector;');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS rag_documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        content TEXT NOT NULL,
        chunk_count INT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS rag_chunks (
        id TEXT PRIMARY KEY,
        doc_id TEXT NOT NULL REFERENCES rag_documents(id) ON DELETE CASCADE,
        doc_title TEXT NOT NULL,
        category TEXT NOT NULL,
        chunk_index INT NOT NULL,
        text TEXT NOT NULL,
        tokens TEXT[] NOT NULL,
        embedding_model TEXT NOT NULL DEFAULT 'unknown',
        search_tsv TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', text)) STORED,
        embedding vector NOT NULL
      );
    `);
    await pool.query(`
      ALTER TABLE rag_chunks
      ADD COLUMN IF NOT EXISTS embedding_model TEXT NOT NULL DEFAULT 'unknown';
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_rag_chunks_tsv
      ON rag_chunks USING GIN (search_tsv);
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_rag_chunks_model
      ON rag_chunks (embedding_model);
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS eval_runs (
        id SERIAL PRIMARY KEY,
        top_k INT NOT NULL,
        alpha DOUBLE PRECISION NOT NULL,
        dataset_size INT NOT NULL,
        embedding_mode TEXT NOT NULL,
        storage_mode TEXT NOT NULL,
        results JSONB NOT NULL,
        ran_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS chat_threads (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        messages JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    // Partial HNSW index for fixed-dimension embeddings when supported by pgvector
    await pool
      .query(`
        CREATE INDEX IF NOT EXISTS idx_rag_chunks_hnsw_hash128
        ON rag_chunks USING hnsw ((embedding::vector(128)) vector_cosine_ops)
        WHERE embedding_model = 'deterministic-hash-128d';
      `)
      .catch(() => {});
  }

  async onModuleDestroy(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
    }
  }

  async query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>> {
    if (!this.pool) {
      throw new Error('PostgreSQL pool is not initialized');
    }
    return this.pool.query<T>(text, params);
  }

  async withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (!this.pool) {
      throw new Error('PostgreSQL pool is not initialized');
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}
