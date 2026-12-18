import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI, type Content, type Part } from '@google/genai';
import { RagService } from '../rag/rag.service';
import type { RagHit, RetrievalStrategy } from '../rag/rag.types';
import {
  AGENT_TOOL_DECLARATIONS,
  calculateRfqLandedCost,
  checkInventoryAndLeadTimes,
  executeAgentTool,
} from './agent.tools';

export interface AgentTraceStep {
  id: string;
  tool: string;
  status: 'running' | 'completed';
  args?: Record<string, unknown>;
  summary?: string;
  durationMs?: number;
}

export interface CitationItem {
  chunkId: string;
  docId: string;
  docTitle: string;
  category: string;
  score: number;
  bm25Score: number;
  vectorScore: number;
  snippet: string;
}

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

export type AgentStreamEvent =
  | { type: 'trace'; step: AgentTraceStep }
  | { type: 'citations'; citations: CitationItem[] }
  | { type: 'token'; token: string }
  | {
      type: 'done';
      metadata: {
        mode: 'gemini-react' | 'deterministic-fallback';
        totalLatencyMs: number;
        toolCalls: number;
      };
    };

const SYSTEM_INSTRUCTION = `You are a Senior Supply Chain & Procurement AI Systems Assistant.
You have access to tools for:
1) search_knowledge_base: searches RFQ vendor matrices, freight & SLA policies, 3-way invoice discrepancy SOPs, and cold-chain risk playbooks.
2) check_inventory_and_lead_times: checks live ERP inventory and days-of-supply for SNS-TEMP-400, VALVE-IND-22, and PKG-COLD-08.
3) calculate_rfq_landed_cost: computes exact tariff, freight, and defect-adjusted unit and total landed costs.

Always ground your recommendations in tool outputs, cite document IDs like [rfq-vendor-comparison-q4], and highlight operational tradeoffs (cost vs. lead time vs. stockout risk).`;

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);
  private readonly genAI: GoogleGenAI | null;
  private readonly modelName: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly ragService: RagService,
  ) {
    const apiKey = this.configService.get<string>('GEMINI_API_KEY')?.trim();
    this.genAI = apiKey ? new GoogleGenAI({ apiKey }) : null;
    this.modelName =
      this.configService.get<string>('GEMINI_MODEL')?.trim() || 'gemini-2.5-flash';
  }

  getMode(): 'gemini-react' | 'deterministic-fallback' {
    return this.genAI ? 'gemini-react' : 'deterministic-fallback';
  }

  async *streamResponse(params: {
    prompt: string;
    history?: ConversationTurn[];
    strategy?: RetrievalStrategy;
    topK?: number;
    alpha?: number;
    signal?: AbortSignal;
  }): AsyncGenerator<AgentStreamEvent> {
    const started = performance.now();
    const strategy: RetrievalStrategy = params.strategy ?? 'hybrid';
    const topK = params.topK ?? 4;
    const alpha = params.alpha ?? 0.6;
    const history = (params.history ?? []).slice(-12);

    if (params.signal?.aborted) return;

    if (this.genAI) {
      try {
        yield* this.runGeminiReactLoop(
          params.prompt,
          history,
          { strategy, topK, alpha },
          started,
          params.signal,
        );
        return;
      } catch (err) {
        if (params.signal?.aborted) return;
        this.logger.warn(
          `Gemini ReAct loop failed, falling back to deterministic agent: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    yield* this.runDeterministicFallback(
      params.prompt,
      { strategy, topK, alpha },
      started,
      params.signal,
    );
  }

  private async *runGeminiReactLoop(
    prompt: string,
    history: ConversationTurn[],
    defaults: { strategy: RetrievalStrategy; topK: number; alpha: number },
    started: number,
    signal?: AbortSignal,
  ): AsyncGenerator<AgentStreamEvent> {
    if (!this.genAI) return;

    const contents: Content[] = [
      ...history
        .filter((t) => t.content.trim().length > 0)
        .map((t) => ({
          role: t.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: t.content }],
        })),
      { role: 'user', parts: [{ text: prompt }] },
    ];
    let toolCallsCount = 0;
    let finalText = '';

    for (let turn = 0; turn < 4; turn++) {
      if (signal?.aborted) return;

      const response = await this.genAI.models.generateContent({
        model: this.modelName,
        contents,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          tools: [{ functionDeclarations: AGENT_TOOL_DECLARATIONS }],
        },
      });

      const functionCalls = response.functionCalls;
      if (!functionCalls || functionCalls.length === 0) {
        finalText = response.text ?? '';
        break;
      }

      const modelParts: Part[] = functionCalls.map((fc) => ({
        functionCall: { name: fc.name, args: fc.args },
      }));
      contents.push({ role: 'model', parts: modelParts });

      const responseParts: Part[] = [];

      for (const fc of functionCalls) {
        if (signal?.aborted) return;

        const toolName = fc.name ?? 'unknown_tool';
        const args = (fc.args ?? {}) as Record<string, unknown>;
        const stepId = `step-${++toolCallsCount}`;

        yield {
          type: 'trace',
          step: { id: stepId, tool: toolName, status: 'running', args },
        };

        const t0 = performance.now();
        const result = await executeAgentTool(toolName, args, this.ragService, defaults);
        const durationMs = Number((performance.now() - t0).toFixed(1));

        if (toolName === 'search_knowledge_base' && result && typeof result === 'object') {
          const hits = (result as { hits?: RagHit[] }).hits ?? [];
          if (hits.length > 0) {
            yield {
              type: 'citations',
              citations: hits.map((h) => ({
                chunkId: h.chunkId,
                docId: h.docId,
                docTitle: h.docTitle,
                category: h.category,
                score: h.score,
                bm25Score: h.bm25Score,
                vectorScore: h.vectorScore,
                snippet: h.text.slice(0, 220) + (h.text.length > 220 ? '...' : ''),
              })),
            };
          }
        }

        yield {
          type: 'trace',
          step: {
            id: stepId,
            tool: toolName,
            status: 'completed',
            args,
            durationMs,
            summary: this.summarizeToolResult(toolName, result),
          },
        };

        responseParts.push({
          functionResponse: {
            name: toolName,
            response: result as Record<string, unknown>,
          },
        });
      }

      contents.push({ role: 'user', parts: responseParts });
    }

    if (finalText) {
      for (const chunk of this.chunkTokens(finalText)) {
        if (signal?.aborted) return;
        yield { type: 'token', token: chunk };
      }
    } else {
      const stream = await this.genAI.models.generateContentStream({
        model: this.modelName,
        contents,
        config: { systemInstruction: SYSTEM_INSTRUCTION },
      });

      let emittedAny = false;
      for await (const chunk of stream) {
        if (signal?.aborted) return;
        const text = chunk?.text;
        if (typeof text === 'string' && text.length > 0) {
          emittedAny = true;
          yield { type: 'token', token: text };
        }
      }
      if (!emittedAny) {
        yield {
          type: 'token',
          token: 'Completed tool execution, but no summary was generated.',
        };
      }
    }

    yield {
      type: 'done',
      metadata: {
        mode: 'gemini-react',
        totalLatencyMs: Number((performance.now() - started).toFixed(1)),
        toolCalls: toolCallsCount,
      },
    };
  }

  private async *runDeterministicFallback(
    prompt: string,
    defaults: { strategy: RetrievalStrategy; topK: number; alpha: number },
    started: number,
    signal?: AbortSignal,
  ): AsyncGenerator<AgentStreamEvent> {
    let toolCallsCount = 0;
    const lower = prompt.toLowerCase();

    // 1. Always retrieve from Knowledge Base
    const ragStepId = `step-${++toolCallsCount}`;
    const ragArgs = { query: prompt, strategy: defaults.strategy, topK: defaults.topK };
    yield {
      type: 'trace',
      step: { id: ragStepId, tool: 'search_knowledge_base', status: 'running', args: ragArgs },
    };

    const searchResult = await this.ragService.search({
      query: prompt,
      strategy: defaults.strategy,
      topK: defaults.topK,
      alpha: defaults.alpha,
    });

    const citations: CitationItem[] = searchResult.hits.map((h) => ({
      chunkId: h.chunkId,
      docId: h.docId,
      docTitle: h.docTitle,
      category: h.category,
      score: h.score,
      bm25Score: h.bm25Score,
      vectorScore: h.vectorScore,
      snippet: h.text.slice(0, 220) + (h.text.length > 220 ? '...' : ''),
    }));

    if (citations.length > 0) {
      yield { type: 'citations', citations };
    }

    yield {
      type: 'trace',
      step: {
        id: ragStepId,
        tool: 'search_knowledge_base',
        status: 'completed',
        args: ragArgs,
        durationMs: searchResult.latencyMs,
        summary: `Retrieved ${searchResult.hits.length} chunks (${defaults.strategy}, alpha=${defaults.alpha})`,
      },
    };

    // 2. Check ERP Inventory if SKU or inventory/stockout/lead-time mentioned
    const skuMatch = prompt.match(/(SNS-TEMP-400|VALVE-IND-22|PKG-COLD-08)/i)?.[1]?.toUpperCase();
    const needsInventory =
      Boolean(skuMatch) ||
      /(inventory|stock|stockout|days of supply|dos|lead time|reorder|erp|shortage)/i.test(lower);

    let inventoryData: ReturnType<typeof checkInventoryAndLeadTimes> | null = null;
    if (needsInventory) {
      const invStepId = `step-${++toolCallsCount}`;
      const invArgs = { sku: skuMatch ?? 'ALL' };
      yield {
        type: 'trace',
        step: {
          id: invStepId,
          tool: 'check_inventory_and_lead_times',
          status: 'running',
          args: invArgs,
        },
      };

      const t0 = performance.now();
      inventoryData = checkInventoryAndLeadTimes(skuMatch);
      const durationMs = Number((performance.now() - t0).toFixed(1));

      yield {
        type: 'trace',
        step: {
          id: invStepId,
          tool: 'check_inventory_and_lead_times',
          status: 'completed',
          args: invArgs,
          durationMs,
          summary: `Checked ${inventoryData.length} SKU(s) in mock ERP`,
        },
      };
    }

    // 3. Calculate RFQ Landed Cost if cost/vendor/rfq/tariff mentioned
    const needsCost =
      /(rfq|landed cost|vendor|supplier|tariff|apex|shenzhen|bharat|quote|price|cost)/i.test(
        lower,
      );

    let costData: ReturnType<typeof calculateRfqLandedCost> | null = null;
    if (needsCost) {
      const qtyMatch = prompt.match(/(\d{2,5})\s*(?:units|pcs|sensors|valves|shippers)?/i);
      const quantity = qtyMatch ? Number(qtyMatch[1]) : 500;
      const freightMode = /air/i.test(lower) ? 'air' : 'ocean';
      const costStepId = `step-${++toolCallsCount}`;
      const costArgs = { sku: skuMatch ?? 'SNS-TEMP-400', quantity, freightMode };

      yield {
        type: 'trace',
        step: {
          id: costStepId,
          tool: 'calculate_rfq_landed_cost',
          status: 'running',
          args: costArgs,
        },
      };

      const t0 = performance.now();
      costData = calculateRfqLandedCost(costArgs);
      const durationMs = Number((performance.now() - t0).toFixed(1));

      yield {
        type: 'trace',
        step: {
          id: costStepId,
          tool: 'calculate_rfq_landed_cost',
          status: 'completed',
          args: costArgs,
          durationMs,
          summary: `Best defect-adjusted vendor: ${costData.recommendedVendor}`,
        },
      };
    }

    // 4. Synthesize grounded answer
    const sections: string[] = [];

    if (searchResult.hits.length > 0) {
      const top = searchResult.hits[0];
      sections.push(
        `### Grounded Policy & Knowledge Findings\nBased on **[${top.docId}]** (${top.docTitle}, score \`${top.score}\`) and ${searchResult.hits.length - 1} supporting chunk(s):\n\n${searchResult.hits
          .slice(0, 2)
          .map((h) => `- **[${h.docId}]**: ${h.text.replace(/\n+/g, ' ').slice(0, 340)}${h.text.length > 340 ? '...' : ''}`)
          .join('\n')}`,
      );
    }

    if (inventoryData && inventoryData.length > 0) {
      const lines = inventoryData.map(
        (item) =>
          `- **${item.sku}** (${item.name}): **${item.onHandUnits} units** on hand (${item.daysOfSupply} days of supply @ ${item.dailyDemandUnits}/day) — Status: \`${item.status}\` | Lead Time: ${item.leadTimeDays}d | Open PO: ${item.openPoUnits} units`,
      );
      sections.push(`### ERP Inventory & Lead-Time Check\n${lines.join('\n')}`);
    }

    if (costData) {
      const lines = costData.comparisons.map(
        (c) =>
          `- **${c.vendor}** (${c.freightMode}, ${c.leadTimeDays}d lead): Raw Unit \`$${c.rawUnitLandedCost}\` | Defect-Adj Unit \`$${c.defectAdjustedUnitCost}\` (${c.defectRatePct}% defect, ${c.tariffPct}% tariff) | Total for ${c.quantity}u: **$${c.totalLandedCost.toLocaleString()}** ${c.moqMet ? '✓ MOQ met' : `⚠ Below MOQ (${c.moq})`}`,
      );
      sections.push(
        `### RFQ Landed Cost Analysis (${costData.sku}, ${costData.quantity} units)\n${lines.join('\n')}\n\n**Recommendation:** **${costData.recommendedVendor}** delivers the lowest defect-adjusted unit cost under \`${costData.freightMode}\` freight. If days-of-supply is below 10 days, evaluate an emergency 30/70 air-ocean split or domestic **Apex Components** (10d lead time, 0% tariff) per \`[freight-and-sla-policy]\`.`,
      );
    }

    if (sections.length === 0) {
      sections.push(
        'No matching supply-chain records were found. Try asking about RFQ-2026-884, SNS-TEMP-400 inventory, air freight approval rules, 3-way invoice matching tolerances, or cold-chain excursions.',
      );
    }

    const finalAnswer = sections.join('\n\n');
    for (const chunk of this.chunkTokens(finalAnswer)) {
      if (signal?.aborted) return;
      yield { type: 'token', token: chunk };
      await new Promise((r) => setTimeout(r, 12));
    }

    yield {
      type: 'done',
      metadata: {
        mode: 'deterministic-fallback',
        totalLatencyMs: Number((performance.now() - started).toFixed(1)),
        toolCalls: toolCallsCount,
      },
    };
  }

  private summarizeToolResult(toolName: string, result: unknown): string {
    if (!result || typeof result !== 'object') return 'Completed';
    if (toolName === 'search_knowledge_base') {
      const hits = (result as { hits?: RagHit[] }).hits ?? [];
      return `Found ${hits.length} matching chunks`;
    }
    if (toolName === 'check_inventory_and_lead_times') {
      const items = (result as { items?: unknown[] }).items ?? [];
      return `Inspected ${items.length} ERP SKU(s)`;
    }
    if (toolName === 'calculate_rfq_landed_cost') {
      const rec = (result as { recommendedVendor?: string }).recommendedVendor;
      return rec ? `Recommended: ${rec}` : 'Calculated landed cost';
    }
    return 'Completed';
  }

  private chunkTokens(text: string): string[] {
    const words = text.split(/(\s+)/);
    const chunks: string[] = [];
    for (let i = 0; i < words.length; i += 3) {
      chunks.push(words.slice(i, i + 3).join(''));
    }
    return chunks.filter(Boolean);
  }
}
