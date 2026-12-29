# RelayOps — Supply Chain Agentic RAG Studio

[![RelayOps Demo](brag-output/brag-preview.gif)](https://github.com/shreya-roy1/relayOps/raw/main/brag-output/brag.mp4)

Full-stack **Agentic RAG & Tool-Calling Copilot** for supply chain, procurement, cold-chain quality, and ERP operations — built with **NestJS**, **React 19**, **TypeScript**, **PostgreSQL (`pgvector` + `tsvector`)**, and **Google Gemini**.

Designed to run reliably both **with cloud keys** (Gemini + Neon PostgreSQL) and **zero-dependency offline/demo mode** (deterministic 128-d hash embeddings, in-memory BM25 + vector index, and deterministic tool-calling fallback).

---

## Key Capabilities

- **Multi-Turn Agentic Chat with Live SSE Trace**
  - Streams tool execution steps (`trace`), grounded chunk `citations`, and answer `tokens` over Server-Sent Events (`POST /chat/stream`).
  - Supports **multi-turn conversation history**, **native Gemini streaming** (`generateContentStream`) for final synthesis, and **client disconnect cancellation** (`AbortController` wired to `req.on('close')`).
  - Built-in **Markdown rendering** (zero-dependency, XSS-safe) and clickable citations that jump straight to the source document in the Knowledge Base.
  - Responsive layout tested for both desktop and mobile viewports.

- **Tool-Calling Supply Chain Agent**
  1. `search_knowledge_base` — searches RFQ vendor matrices, freight & SLA policies, 3-way invoice discrepancy SOPs, and cold-chain risk playbooks using **BM25**, **Vector**, **Weighted Hybrid**, or **RRF**.
  2. `check_inventory_and_lead_times` — queries mock ERP inventory and flags `CRITICAL_STOCKOUT_RISK` / `LOW_STOCK` / `HEALTHY` days-of-supply.
  3. `calculate_rfq_landed_cost` — computes tariff, freight (ocean/ground vs. air), MOQ check, and defect-adjusted unit & total landed costs.

- **Hybrid Knowledge Base & Document Ingestion**
  - Supports raw text ingestion (`POST /rag/ingest`), file upload (`POST /rag/upload` for `.pdf`, `.csv`, `.txt`, `.md`), document deletion (`DELETE /rag/documents/:id`), and live **Retrieval Score Inspector** (`POST /rag/search`).
  - Transactional PostgreSQL writes (`BEGIN` / `COMMIT` / `ROLLBACK`) prevent partial chunk updates during re-indexing.
  - Paragraph-aware chunking with overlap and configurable `alpha` (vector vs. BM25 weighting).

- **Retrieval Eval Lab**
  - Benchmarks **BM25**, **Vector**, **Weighted Hybrid**, and **RRF (Reciprocal Rank Fusion)** across a 6-case golden supply-chain dataset (`Recall@K`, `MRR`, `Fact Coverage`, average latency, estimated context tokens/query).
  - Displays expandable **per-case breakdowns** and persisted run history (`GET /eval/history`) when PostgreSQL is connected.

---

## Architecture

```mermaid
flowchart LR
  UI["React 19 + Vite UI<br/>(Desktop & Mobile)"] -->|SSE POST /chat/stream| API["NestJS API<br/>(Node / Vercel Serverless)"]
  UI -->|REST /rag/*, /eval/*| API
  API --> Agent["AgentService<br/>(Gemini ReAct / Fallback)"]
  Agent --> Tools["ERP & Landed Cost Tools"]
  Agent --> RAG["RagService<br/>(BM25 + Vector + Hybrid + RRF)"]
  RAG --> DB["Neon PostgreSQL<br/>(pgvector + tsvector GIN)"]
  RAG -.->|Zero-config fallback| Mem["In-Memory Index<br/>(128-d Hash Embeddings)"]
```

---

## API Overview

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/chat/status` | Active agent mode, embedding mode, storage mode, indexed document count |
| `POST` | `/chat/stream` | SSE stream (`trace`, `citations`, `token`, `done`) with multi-turn `history` & disconnect cancellation |
| `GET` | `/rag/documents` | List indexed documents (`updated_at DESC`) |
| `POST` | `/rag/ingest` | Chunk, embed, and transactionally index a document |
| `POST` | `/rag/upload` | Upload & index `.pdf`, `.csv`, `.txt`, or `.md` (10 MB limit) |
| `DELETE` | `/rag/documents/:id` | Delete a document and cascade-remove its chunks |
| `POST` | `/rag/search` | Search chunks with `strategy` (`hybrid`, `rrf`, `bm25`, `vector`), `topK`, and `alpha` |
| `GET` | `/eval/dataset` | Golden Q&A benchmark dataset |
| `GET` | `/eval/history` | Recent persisted benchmark runs (PostgreSQL) |
| `POST` | `/eval/run` | Execute benchmark across all 4 retrieval strategies |

---

## Quick Start

### 1. Environment variables (optional)

Copy `apps/server/.env_example` to `apps/server/.env`. All keys are optional — omitting them starts the app in zero-config in-memory + deterministic fallback mode.

```env
DATABASE_URL=postgresql://user:password@host/neondb?sslmode=require
DATABASE_SSL_REJECT_UNAUTHORIZED=true
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-2.5-flash
CORS_ORIGIN=http://localhost:5173
PORT=3000
```

### 2. Install & run

```bash
corepack pnpm install
corepack pnpm dev
```

- Web UI: `http://localhost:5173`
- API Server: `http://localhost:3000`

### 3. Test, lint & build

```bash
corepack pnpm test    # Jest unit tests (RAG, Eval, Agent tools)
corepack pnpm lint    # ESLint checks (web + server)
corepack pnpm build   # Production builds (NestJS + Vite)
```

---

## Engineering Tradeoffs & Production Notes

- **Zero-config fallback vs. real embeddings:** Deterministic 128-d hashed token/trigram vectors guarantee the demo, CI tests, and offline evaluation always work without API keys, while `text-embedding-004` + Gemini ReAct activate automatically when `GEMINI_API_KEY` is provided.
- **Database TLS:** TLS certificate verification is strict by default (`DATABASE_SSL_REJECT_UNAUTHORIZED=true`). Set it to `false` only for local/self-signed PostgreSQL instances.
- **Serverless deployment:** `api/index.ts` and `vercel.json` wrap the NestJS Express adapter for Vercel Functions with lazy `pdf-parse` loading to keep cold starts fast.
- **Next steps:**
  - Add DTO validation (`class-validator` / `zod`) and rate limiting (`@nestjs/throttler`) for public multi-tenant hosting.
  - Store `embedding_model` per chunk and add a `pgvector` HNSW index for large-scale corpora.
  - Commit `pnpm-lock.yaml` with a pinned `packageManager` field for deterministic `--frozen-lockfile` CI installs.
