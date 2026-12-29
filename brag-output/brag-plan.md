# Brag Plan: RelayOps

## What is this app?
RelayOps is an agentic RAG & tool-calling supply-chain copilot built with NestJS, React 19, and Neon PostgreSQL (`pgvector` + `tsvector`) that pairs grounded SOP retrieval with live ERP stockout checks, RFQ landed-cost math, and a 4-strategy retrieval benchmark lab.

## The angle
Supply chain teams don't need another generic chatbot that hallucinates vendor prices. RelayOps shows its receipts: live ReAct tool traces, `[docId]` citations, defect-adjusted landed cost math, and a real-time BM25 vs. Vector vs. Hybrid vs. RRF benchmark.

## Hook (first 2-3 seconds)
"Procurement has an RFQ problem." snaps into "RelayOps — Grounded Supply-Chain AI." over the Obsidian Graphite & Burnt Copper brand mark.

## Key moments (the middle)
- Live SSE Agent Execution Trace running `search_knowledge_base` + `check_inventory_and_lead_times` for `SNS-TEMP-400` (`CRITICAL_STOCKOUT_RISK`, `7.0d` supply) with 4 clickable citation pills.
- ERP Inventory & RFQ-2026-884 Landed Cost breakdown comparing Apex Components, Bharat Precision Electronics, and ShenZhen MicroTech.
- Eval Lab benchmarking BM25, Vector, Weighted Hybrid (`95.8%` Fact Coverage), and RRF (`100% Recall@3`, `1.000 MRR`) on Neon `pgvector` + `tsvector`.

## Outro / punchline
"Every answer cited. Every strategy benchmarked." — `RelayOps` • `relayops-rag.vercel.app`

## User flow worth showing
Ask about a 9.2°C cold-chain excursion & `SNS-TEMP-400` stockout → watch the agent execute 2 tools via SSE → inspect grounded citations & landed-cost tradeoffs → benchmark retrieval strategies in Eval Lab.

## Tone
- Preset: `polished`
- Creative direction: industrial-editorial supply-chain operations product film
- Interpretation: Crisp hairline borders, restrained burnt-copper accents, confident holds so every number and citation is readable.

## Format: landscape — 1920x1080
## Duration: 22s

## Visual identity (from the project)
- Background: `#0c0c0e` (Obsidian Graphite), elevated `#141417`, surface `#1b1b20`
- Accent: `#e06c44` / `#c85a32` (Burnt Copper), success `#3ba57a`, warning `#d99b26`, steel teal `#489fb5`
- Text: `#f4f4f5` (primary), `#8e8e98` (muted)
- Display font: `Inter`
- Body font: `Inter` / `JetBrains Mono`
- Strongest visual element: Live Agent Execution Trace + 4-strategy Eval Lab table

## Share copy (draft)
Built RelayOps: an Agentic RAG & Procurement Copilot using NestJS, React 19, and Neon pgvector + tsvector—featuring live SSE ReAct tool traces, ERP stockout & RFQ landed-cost tools, and a 4-strategy retrieval Eval Lab.

## Audio direction
- Role: warm bed
- Music: `assets/music/bg.mp3`
- Music treatment: start at 0s, 0.22 volume, 1.2s fade-out at end
- SFX posture: sparse, clean UI restraint
- Restraint rule: no loud sweeps or chaotic EDM drops

## Storyboard

### Scene 1 — Hook — 3.0s
"Procurement has an RFQ problem." → "Meet RelayOps." with the burnt-copper geometric mark.
Transition mood: clean → Scene 2

### Scene 2 — Agent Chat & Live Trace — 6.0s
Full RelayOps shell showing `Agent Chat` tab, `SNS-TEMP-400` prompt, live `Agent Execution Trace (2 tool calls)`, grounded policy response, and 4 citation pills.
Transition mood: clean → Scene 3

### Scene 3 — ERP & Landed Cost — 4.5s
`ERP Inventory` view showing `SNS-TEMP-400` (`CRITICAL_STOCKOUT_RISK`, `7.0d`), `VALVE-IND-22`, `PKG-COLD-08`, and RFQ-2026-884 landed cost comparison.
Transition mood: clean → Scene 4

### Scene 4 — Eval Lab Benchmark — 5.0s
`Eval Lab` tab showing BM25, Vector, Hybrid (`95.8%` Fact Coverage), and RRF (`100.0%` Recall@3, `1.000` MRR) on `neon-pgvector`.
Transition mood: clean → Scene 5

### Scene 5 — Outro — 3.5s
"Every answer cited. Every strategy benchmarked." + `RelayOps` + `relayops-rag.vercel.app`.

**Music mood for this video:** upbeat
**Audio summary:** Clean warm business-beat bed under crisp industrial-editorial UI scenes, fading smoothly over the final logo card.
