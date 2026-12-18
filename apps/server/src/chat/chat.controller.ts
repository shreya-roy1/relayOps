import { Body, Controller, Get, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AgentService, type ConversationTurn } from '../agent/agent.service';
import { RagService } from '../rag/rag.service';
import type { RetrievalStrategy } from '../rag/rag.types';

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
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const prompt = (body?.prompt ?? '').trim();
    if (!prompt) {
      res.status(400).json({ message: 'prompt is required' });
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
