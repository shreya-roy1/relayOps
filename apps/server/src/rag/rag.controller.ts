import { Body, Controller, Get, Post } from '@nestjs/common';
import { RagService } from './rag.service';
import type {
  RagDocument,
  RagDocumentInput,
  RagSearchOptions,
  RagSearchResponse,
} from './rag.types';

@Controller('rag')
export class RagController {
  constructor(private readonly ragService: RagService) {}

  @Get('documents')
  getDocuments(): {
    embeddingMode: string;
    totalDocuments: number;
    documents: RagDocument[];
  } {
    const documents = this.ragService.listDocuments();
    return {
      embeddingMode: this.ragService.getEmbeddingMode(),
      totalDocuments: documents.length,
      documents,
    };
  }

  @Post('ingest')
  async ingest(@Body() body: RagDocumentInput): Promise<RagDocument> {
    return this.ragService.ingestDocument(body);
  }

  @Post('search')
  async search(@Body() body: RagSearchOptions): Promise<RagSearchResponse> {
    return this.ragService.search(body);
  }
}
