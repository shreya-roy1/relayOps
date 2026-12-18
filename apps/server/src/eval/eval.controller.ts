import { Body, Controller, Get, Post } from '@nestjs/common';
import { RateLimit } from '../common/rate-limit.guard';
import { EvalService, type BenchmarkRunResponse, type EvalCase } from './eval.service';

@Controller('eval')
export class EvalController {
  constructor(private readonly evalService: EvalService) {}

  @Get('dataset')
  getDataset(): { totalCases: number; dataset: EvalCase[] } {
    const dataset = this.evalService.getDataset();
    return {
      totalCases: dataset.length,
      dataset,
    };
  }

  @Get('history')
  async getHistory(): Promise<{ runs: BenchmarkRunResponse[] }> {
    const runs = await this.evalService.getHistory(10);
    return { runs };
  }

  @Post('run')
  @RateLimit(10, 60_000)
  async runBenchmark(
    @Body() body?: { topK?: number; alpha?: number },
  ): Promise<BenchmarkRunResponse> {
    return this.evalService.runBenchmark(body);
  }
}
