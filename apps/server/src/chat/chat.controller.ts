import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AgentService, type ConversationTurn } from '../agent/agent.service';
import {
  calculateRfqLandedCost,
  checkInventoryAndLeadTimes,
} from '../agent/agent.tools';
import { AdminAuthGuard } from '../common/admin-auth.guard';
import { RateLimit } from '../common/rate-limit.guard';
import { RagService } from '../rag/rag.service';
import type { RetrievalStrategy } from '../rag/rag.types';
import {
  ChatHistoryService,
  type StoredChatMessage,
} from './chat-history.service';

type ChatStreamBody = {
  prompt: string;
  history?: ConversationTurn[];
  strategy?: RetrievalStrategy;
  topK?: number;
  alpha?: number;
};

@Controller('chat')
export class ChatController {
  constructor(
    private readonly agentService: AgentService,
    private readonly ragService: RagService,
    @Optional() private readonly historyService?: ChatHistoryService,
  ) {}

  @Get('status')
  async getStatus() {
    const docs = await this.ragService.listDocuments();
    return {
      status: 'ok',
      agentMode: this.agentService.getMode(),
      embeddingMode: this.ragService.getEmbeddingMode(),
      storageMode: this.ragService.getStorageMode(),
      indexedDocuments: docs.length,
    };
  }

  @Get('inventory')
  getInventory() {
    return {
      items: checkInventoryAndLeadTimes(),
      updatedAt: new Date().toISOString(),
    };
  }

  @Get('rfq')
  getRfqCalculation(
    @Query('sku') sku?: string,
    @Query('quantity') quantity?: string,
    @Query('freightMode') freightMode?: string,
  ) {
    const qty = Number(quantity);
    return calculateRfqLandedCost({
      sku: sku || 'SNS-TEMP-400',
      quantity: Number.isFinite(qty) && qty > 0 ? Math.min(10000, qty) : 500,
      freightMode: freightMode === 'air' ? 'air' : 'ocean',
    });
  }

  @Get('threads')
  async listThreads() {
    if (!this.historyService) return { threads: [] };
    const threads = await this.historyService.listThreads(25);
    return { threads };
  }

  @Get('threads/:id')
  async getThread(@Param('id') id: string) {
    if (!this.historyService) {
      throw new NotFoundException('Chat history not enabled');
    }
    const thread = await this.historyService.getThread(id);
    if (!thread) {
      throw new NotFoundException(`Thread "${id}" not found`);
    }
    return thread;
  }

  @Post('threads')
  async saveThread(
    @Body() body: { id?: string; title?: string; messages?: StoredChatMessage[] },
  ) {
    if (!this.historyService) {
      throw new NotFoundException('Chat history not enabled');
    }
    return this.historyService.saveThread(body);
  }

  @Patch('threads/:id')
  async renameThread(
    @Param('id') id: string,
    @Body() body: { title?: string },
  ) {
    if (!this.historyService) {
      throw new NotFoundException('Chat history not enabled');
    }
    const updated = await this.historyService.renameThread(
      id,
      body?.title ?? '',
    );
    if (!updated) {
      throw new NotFoundException(`Thread "${id}" not found`);
    }
    return updated;
  }

  @Delete('threads/:id')
  @UseGuards(AdminAuthGuard)
  async deleteThread(@Param('id') id: string) {
    if (!this.historyService) {
      throw new NotFoundException('Chat history not enabled');
    }
    const result = await this.historyService.deleteThread(id);
    if (!result.deleted) {
      throw new NotFoundException(`Thread "${id}" not found`);
    }
    return result;
  }

  @Post('stream')
  @RateLimit(20, 60_000)
  async stream(
    @Body() body: ChatStreamBody,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const rawPrompt = typeof body?.prompt === 'string' ? body.prompt : '';
    const prompt = rawPrompt.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
    if (!prompt) {
      res.status(400).json({ message: 'prompt is required' });
      return;
    }
    if (prompt.length > 4000) {
      res.status(400).json({ message: 'prompt must be 4000 characters or fewer' });
      return;
    }

    const abortController = new AbortController();
    const handleClose = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    req.on('close', handleClose);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const history = Array.isArray(body.history)
      ? body.history.filter(
          (h): h is ConversationTurn =>
            (h?.role === 'user' || h?.role === 'assistant') &&
            typeof h?.content === 'string',
        )
      : undefined;

    try {
      for await (const event of this.agentService.streamResponse({
        prompt,
        history,
        strategy: body.strategy,
        topK: body.topK,
        alpha: body.alpha,
        signal: abortController.signal,
      })) {
        if (abortController.signal.aborted || res.writableEnded) break;
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      }
      if (!res.writableEnded) {
        res.end();
      }
    } catch (error: unknown) {
      if (!abortController.signal.aborted && !res.writableEnded) {
        const message =
          error instanceof Error ? error.message : 'Unexpected streaming error';
        res.write(
          `event: error\ndata: ${JSON.stringify({ type: 'error', message })}\n\n`,
        );
        res.end();
      }
    } finally {
      req.off('close', handleClose);
    }
  }
}
