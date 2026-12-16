import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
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
  async getDocuments(): Promise<{
    embeddingMode: string;
    storageMode: string;
    totalDocuments: number;
    documents: RagDocument[];
  }> {
    const documents = await this.ragService.listDocuments();
    return {
      embeddingMode: this.ragService.getEmbeddingMode(),
      storageMode: this.ragService.getStorageMode(),
      totalDocuments: documents.length,
      documents,
    };
  }

  @Post('ingest')
  async ingest(@Body() body: RagDocumentInput): Promise<RagDocument> {
    return this.ragService.ingestDocument(body);
  }

  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  async upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { title?: string; category?: string },
  ): Promise<RagDocument> {
    if (!file) {
      throw new BadRequestException('file is required');
    }
    return this.ragService.ingestFile({
      buffer: file.buffer,
      originalname: file.originalname,
      mimetype: file.mimetype,
      title: body?.title,
      category: body?.category,
    });
  }

  @Post('search')
  async search(@Body() body: RagSearchOptions): Promise<RagSearchResponse> {
    return this.ragService.search(body);
  }
}
