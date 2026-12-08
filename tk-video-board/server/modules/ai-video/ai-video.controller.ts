import { Body, Controller, Delete, Get, Inject, Param, Post, Put } from '@nestjs/common';
import type {
  AiSpuAsset,
  AiVideoDurationSec,
  AiVideoHealthResponse,
  AiVideoJob,
  AiVideoResolution,
  AiVideoShot,
  AiVideoSoundMode,
  CompileAiVideoJobRequest,
  SeedanceModelId,
} from '@shared/api.interface';
import { AiVideoService } from './ai-video.service';

@Controller('api/ai-video')
export class AiVideoController {
  constructor(
    @Inject(AiVideoService)
    private readonly aiVideoService: AiVideoService,
  ) {}

  @Get('health')
  async getHealth(): Promise<AiVideoHealthResponse> {
    return this.aiVideoService.checkHealth();
  }

  @Get('spu-assets')
  async listSpuAssets(): Promise<AiSpuAsset[]> {
    return this.aiVideoService.listSpuAssets();
  }

  @Post('spu-assets')
  async upsertSpuAsset(@Body() body: Partial<AiSpuAsset>): Promise<AiSpuAsset> {
    return this.aiVideoService.upsertSpuAsset(body || {});
  }

  @Delete('spu-assets/:id')
  async deleteSpuAsset(@Param('id') id: string): Promise<{ ok: boolean }> {
    return this.aiVideoService.deleteSpuAsset(id);
  }

  @Get('jobs')
  async listJobs(): Promise<AiVideoJob[]> {
    return this.aiVideoService.listJobs();
  }

  @Get('jobs/:id')
  async getJob(@Param('id') id: string): Promise<AiVideoJob> {
    return this.aiVideoService.getJob(id);
  }

  @Post('jobs/compile')
  async compileJob(@Body() body: CompileAiVideoJobRequest): Promise<AiVideoJob> {
    return this.aiVideoService.compileJob(body);
  }

  @Put('jobs/:id/plan')
  async updatePlan(
    @Param('id') id: string,
    @Body()
    body: {
      shots?: AiVideoShot[];
      productImages?: string[];
      model?: SeedanceModelId;
      resolution?: AiVideoResolution;
      targetDurationSec?: AiVideoDurationSec;
      soundMode?: AiVideoSoundMode;
      feishu07RecordId?: string;
    },
  ): Promise<AiVideoJob> {
    return this.aiVideoService.updateJobPlan(id, body || {});
  }

  @Post('jobs/:id/quote')
  async createQuote(
    @Param('id') id: string,
    @Body()
    body: {
      mode: 'trial' | 'remaining' | 'retake';
      shotIndices?: number[];
      model?: SeedanceModelId;
      resolution?: AiVideoResolution;
    },
  ): Promise<AiVideoJob> {
    return this.aiVideoService.createQuote(id, body);
  }

  @Post('jobs/:id/submit')
  async submitQuote(
    @Param('id') id: string,
    @Body() body: { quoteId: string },
  ): Promise<AiVideoJob> {
    return this.aiVideoService.submitQuote(id, body?.quoteId || '');
  }

  @Post('jobs/:id/poll')
  async pollJob(@Param('id') id: string): Promise<AiVideoJob> {
    return this.aiVideoService.pollJob(id);
  }

  @Post('jobs/:id/reconcile')
  async reconcileJob(@Param('id') id: string): Promise<AiVideoJob> {
    return this.aiVideoService.reconcileJob(id);
  }
}
