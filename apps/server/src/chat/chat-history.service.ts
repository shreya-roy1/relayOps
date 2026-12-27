import { BadRequestException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';

export interface StoredChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  trace?: unknown[];
  citations?: unknown[];
  metadata?: unknown;
}

export interface ChatThread {
  id: string;
  title: string;
  messages: StoredChatMessage[];
  updatedAt: string;
}

const MAX_IN_MEMORY_THREADS = 50;

function formatThreadTitle(raw: string): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return 'General · Procurement Query';

  const sku = clean.match(/(SNS-TEMP-400|VALVE-IND-22|PKG-COLD-08)/i)?.[1]?.toUpperCase();
  const lower = clean.toLowerCase();

  let prefix = 'Ops';
  if (/rfq|landed cost|quote|vendor|supplier|tariff/.test(lower)) {
    prefix = 'RFQ';
  } else if (/cold[- ]?chain|excursion|°c|temperature|capa|carrier/.test(lower)) {
    prefix = 'Cold Chain';
  } else if (/freight|air|otif|sla|safety stock/.test(lower)) {
    prefix = 'Freight';
  } else if (/invoice|3[- ]?way|grn|tolerance|discrepancy/.test(lower)) {
    prefix = 'AP';
  } else if (/inventory|stock|stockout|days of supply|reorder/.test(lower)) {
    prefix = 'ERP';
  }

  if (sku) {
    const rest =
      prefix === 'RFQ'
        ? 'Landed Cost & Quote'
        : prefix === 'Cold Chain'
          ? 'Excursion Review'
          : prefix === 'AP'
            ? '3-Way Match Check'
            : prefix === 'ERP'
              ? 'Stockout Analysis'
              : 'Status Check';
    return `${prefix} · ${sku} ${rest}`;
  }

  const words = clean.replace(/[?.!,;:]+$/g, '').split(' ').slice(0, 6).join(' ');
  const summary = words.length > 42 ? `${words.slice(0, 42).trimEnd()}…` : words;
  return `${prefix} · ${summary}`;
}

@Injectable()
export class ChatHistoryService {
  private readonly threads = new Map<string, ChatThread>();

  constructor(private readonly db: DatabaseService) {}

  async listThreads(limit = 20): Promise<Array<Omit<ChatThread, 'messages'> & { messageCount: number }>> {
    const safeLimit = Math.max(1, Math.min(50, limit));
    if (this.db.isEnabled()) {
      const res = await this.db.query<{
        id: string;
        title: string;
        message_count: number;
        updated_at: Date;
      }>(
        `SELECT id, title, jsonb_array_length(messages)::int AS message_count, updated_at
         FROM chat_threads
         ORDER BY updated_at DESC
         LIMIT $1`,
        [safeLimit],
      );
      return res.rows.map((r) => ({
        id: r.id,
        title: r.title,
        messageCount: r.message_count,
        updatedAt: new Date(r.updated_at).toISOString(),
      }));
    }

    return Array.from(this.threads.values())
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, safeLimit)
      .map((t) => ({
        id: t.id,
        title: t.title,
        messageCount: t.messages.length,
        updatedAt: t.updatedAt,
      }));
  }

  async getThread(id: string): Promise<ChatThread | null> {
    const cleanId = id.trim();
    if (!cleanId) return null;

    if (this.db.isEnabled()) {
      const res = await this.db.query<{
        id: string;
        title: string;
        messages: StoredChatMessage[];
        updated_at: Date;
      }>(
        'SELECT id, title, messages, updated_at FROM chat_threads WHERE id = $1',
        [cleanId],
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        id: row.id,
        title: row.title,
        messages: Array.isArray(row.messages) ? row.messages : [],
        updatedAt: new Date(row.updated_at).toISOString(),
      };
    }

    return this.threads.get(cleanId) ?? null;
  }

  async saveThread(input: {
    id?: string;
    title?: string;
    messages?: StoredChatMessage[];
  }): Promise<ChatThread> {
    const messages = Array.isArray(input?.messages)
      ? input.messages.filter(
          (m) =>
            (m?.role === 'user' || m?.role === 'assistant') &&
            typeof m?.content === 'string',
        )
      : [];

    if (messages.length === 0) {
      throw new BadRequestException('messages must be a non-empty array');
    }

    const id =
      input.id?.trim() || `thr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const firstUserMsg = messages.find((m) => m.role === 'user')?.content ?? '';
    const title = input.title?.trim()
      ? input.title.trim().slice(0, 72)
      : formatThreadTitle(firstUserMsg);
    const updatedAt = new Date().toISOString();

    if (this.db.isEnabled()) {
      await this.db.query(
        `INSERT INTO chat_threads (id, title, messages, updated_at)
         VALUES ($1, $2, $3::jsonb, $4)
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title,
           messages = EXCLUDED.messages,
           updated_at = EXCLUDED.updated_at`,
        [id, title, JSON.stringify(messages), updatedAt],
      );
    } else {
      this.threads.set(id, { id, title, messages, updatedAt });
      if (this.threads.size > MAX_IN_MEMORY_THREADS) {
        const oldest = Array.from(this.threads.values()).sort((a, b) =>
          a.updatedAt.localeCompare(b.updatedAt),
        )[0];
        if (oldest) this.threads.delete(oldest.id);
      }
    }

    return { id, title, messages, updatedAt };
  }

  async renameThread(id: string, title: string): Promise<ChatThread | null> {
    const cleanId = id.trim();
    const cleanTitle = title.replace(/\s+/g, ' ').trim().slice(0, 72);
    if (!cleanId || !cleanTitle) {
      throw new BadRequestException('id and title are required');
    }

    const existing = await this.getThread(cleanId);
    if (!existing) return null;

    const updatedAt = new Date().toISOString();
    if (this.db.isEnabled()) {
      await this.db.query(
        'UPDATE chat_threads SET title = $1, updated_at = $2 WHERE id = $3',
        [cleanTitle, updatedAt, cleanId],
      );
    } else {
      this.threads.set(cleanId, { ...existing, title: cleanTitle, updatedAt });
    }

    return { ...existing, title: cleanTitle, updatedAt };
  }

  async deleteThread(id: string): Promise<{ deleted: boolean; id: string }> {
    const cleanId = id.trim();
    if (!cleanId) {
      throw new BadRequestException('Thread id is required');
    }

    if (this.db.isEnabled()) {
      const res = await this.db.query('DELETE FROM chat_threads WHERE id = $1', [
        cleanId,
      ]);
      return { deleted: (res.rowCount ?? 0) > 0, id: cleanId };
    }

    return { deleted: this.threads.delete(cleanId), id: cleanId };
  }
}
