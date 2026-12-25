import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AdminAuthGuard } from '../common/admin-auth.guard';
import { RateLimit } from '../common/rate-limit.guard';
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

  @Delete('documents/:id')
  @UseGuards(AdminAuthGuard)
  async deleteDocument(
    @Param('id') id: string,
  ): Promise<{ deleted: boolean; id: string }> {
    const result = await this.ragService.deleteDocument(id);
    if (!result.deleted) {
      throw new NotFoundException(`Document "${id}" not found`);
    }
    return result;
  }

  @Post('ingest')
  @UseGuards(AdminAuthGuard)
  @RateLimit(15, 60_000)
  async ingest(@Body() body: RagDocumentInput): Promise<RagDocument> {
    if (!body?.title?.trim() || !body?.content?.trim()) {
      throw new BadRequestException('title and content are required');
    }
    return this.ragService.ingestDocument(body);
  }

  @Post('upload')
  @UseGuards(AdminAuthGuard)
  @RateLimit(10, 60_000)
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
