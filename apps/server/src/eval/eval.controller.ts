import { Body, Controller, Get, Post } from '@nestjs/common';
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

  @Post('run')
  async runBenchmark(
    @Body() body?: { topK?: number; alpha?: number },
  ): Promise<BenchmarkRunResponse> {
    return this.evalService.runBenchmark(body);
  }
}
