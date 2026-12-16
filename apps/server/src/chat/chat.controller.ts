import { Body, Controller, Get, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AgentService } from '../agent/agent.service';
import { RagService } from '../rag/rag.service';
import type { RetrievalStrategy } from '../rag/rag.types';

type ChatStreamBody = {
  prompt: string;
  strategy?: RetrievalStrategy;
  topK?: number;
  alpha?: number;
};

@Controller('chat')
export class ChatController {
  constructor(
    private readonly agentService: AgentService,
    private readonly ragService: RagService,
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

  @Post('stream')
  async stream(
    @Body() body: ChatStreamBody,
    @Res() res: Response,
  ): Promise<void> {
    const prompt = (body?.prompt ?? '').trim();
    if (!prompt) {
      res.status(400).json({ message: 'prompt is required' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    try {
      for await (const event of this.agentService.streamResponse({
        prompt,
        strategy: body.strategy,
        topK: body.topK,
        alpha: body.alpha,
      })) {
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      }
      res.end();
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Unexpected streaming error';
      res.write(
        `event: error\ndata: ${JSON.stringify({ type: 'error', message })}\n\n`,
      );
      res.end();
    }
  }
}
