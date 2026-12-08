import { Body, Controller, Get, Inject, Post } from '@nestjs/common';
import type {
  DispatchFeishuRequest,
  DispatchFeishuResponse,
  IngestVideoRequest,
  IngestVideoResponse,
  OrcaStatusResponse,
  PreviewVideoResponse,
  TriggerOrcaRequest,
  TriggerOrcaResponse,
} from '@shared/api.interface';
import { IngestService } from './ingest.service';

@Controller('api/ingest')
export class IngestController {
  constructor(
    @Inject(IngestService)
    private readonly ingestService: IngestService,
  ) {}

  @Get('orca-status')
  getOrcaStatus(): OrcaStatusResponse {
    return this.ingestService.getOrcaStatus();
  }

  @Post('quick-meta')
  async quickBuildMeta(@Body() body: IngestVideoRequest): Promise<PreviewVideoResponse> {
    return this.ingestService.quickBuildMeta(body?.url ?? '');
  }

  @Post('trigger-orca')
  async triggerOrca(@Body() body: TriggerOrcaRequest): Promise<TriggerOrcaResponse> {
    return this.ingestService.triggerOrcaWebhook(body);
  }

  @Post('preview')
  async previewVideo(@Body() body: IngestVideoRequest): Promise<PreviewVideoResponse> {
    return this.ingestService.previewShortVideo(body?.url ?? '');
  }

  @Post('video')
  async ingestVideo(@Body() body: IngestVideoRequest): Promise<IngestVideoResponse> {
    return this.ingestService.ingestShortVideo(body?.url ?? '');
  }

  @Post('dispatch-feishu')
  async dispatchFeishu(@Body() body: DispatchFeishuRequest): Promise<DispatchFeishuResponse> {
    return this.ingestService.dispatchFeishuCard(body);
  }
}
