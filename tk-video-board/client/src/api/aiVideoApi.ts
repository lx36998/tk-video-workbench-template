import { capabilityClient } from '@lark-apaas/client-toolkit';
import { axiosForBackend } from '@lark-apaas/client-toolkit/utils/getAxiosForBackend';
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

const CAPABILITY_AI_VIDEOS = 'tk_bitable_07_ai_videos';

export const SEEDANCE_MODEL_OPTIONS: Array<{
  id: SeedanceModelId;
  label: string;
  tag: string;
  price480: number;
  price720: number;
}> = [
  {
    id: 'doubao-seedance-2-0-mini-260615',
    label: 'Seedance 2.0 Mini（默认最省钱）',
    tag: '¥0.23~0.50/秒',
    price480: 0.23,
    price720: 0.5,
  },
  {
    id: 'doubao-seedance-2-0-fast-260128',
    label: 'Seedance 2.0 Fast（参考文档同款）',
    tag: '¥0.37~0.80/秒',
    price480: 0.37,
    price720: 0.8,
  },
  {
    id: 'doubao-seedance-2-5-flash-261115',
    label: 'Seedance 2.5 Flash（最新高质感）',
    tag: '¥0.44~0.99/秒',
    price480: 0.44,
    price720: 0.99,
  },
];

export async function getAiVideoHealth(): Promise<AiVideoHealthResponse> {
  const res = await axiosForBackend<AiVideoHealthResponse>({
    url: '/api/ai-video/health',
    method: 'GET',
  });
  return res.data;
}

export async function listSpuAssets(): Promise<AiSpuAsset[]> {
  const res = await axiosForBackend<AiSpuAsset[]>({
    url: '/api/ai-video/spu-assets',
    method: 'GET',
  });
  return res.data;
}

export async function upsertSpuAsset(
  payload: Partial<AiSpuAsset>,
): Promise<AiSpuAsset> {
  const res = await axiosForBackend<AiSpuAsset>({
    url: '/api/ai-video/spu-assets',
    method: 'POST',
    data: payload,
  });
  return res.data;
}

export async function deleteSpuAsset(id: string): Promise<{ ok: boolean }> {
  const res = await axiosForBackend<{ ok: boolean }>({
    url: `/api/ai-video/spu-assets/${encodeURIComponent(id)}`,
    method: 'DELETE',
  });
  return res.data;
}

export async function listAiVideoJobs(): Promise<AiVideoJob[]> {
  const res = await axiosForBackend<AiVideoJob[]>({
    url: '/api/ai-video/jobs',
    method: 'GET',
  });
  return res.data;
}

export async function getAiVideoJob(id: string): Promise<AiVideoJob> {
  const res = await axiosForBackend<AiVideoJob>({
    url: `/api/ai-video/jobs/${encodeURIComponent(id)}`,
    method: 'GET',
  });
  return res.data;
}

export async function compileAiVideoJob(
  payload: CompileAiVideoJobRequest,
): Promise<AiVideoJob> {
  const res = await axiosForBackend<AiVideoJob>({
    url: '/api/ai-video/jobs/compile',
    method: 'POST',
    data: payload,
  });
  return res.data;
}

export async function updateAiVideoJobPlan(
  id: string,
  patch: {
    shots?: AiVideoShot[];
    productImages?: string[];
    model?: SeedanceModelId;
    resolution?: AiVideoResolution;
    targetDurationSec?: AiVideoDurationSec;
    soundMode?: AiVideoSoundMode;
    feishu07RecordId?: string;
  },
): Promise<AiVideoJob> {
  const res = await axiosForBackend<AiVideoJob>({
    url: `/api/ai-video/jobs/${encodeURIComponent(id)}/plan`,
    method: 'PUT',
    data: patch,
  });
  return res.data;
}

export async function createAiVideoQuote(
  id: string,
  payload: {
    mode: 'trial' | 'remaining' | 'retake';
    shotIndices?: number[];
    model?: SeedanceModelId;
    resolution?: AiVideoResolution;
  },
): Promise<AiVideoJob> {
  const res = await axiosForBackend<AiVideoJob>({
    url: `/api/ai-video/jobs/${encodeURIComponent(id)}/quote`,
    method: 'POST',
    data: payload,
  });
  return res.data;
}

export async function submitAiVideoQuote(
  id: string,
  quoteId: string,
): Promise<AiVideoJob> {
  const res = await axiosForBackend<AiVideoJob>({
    url: `/api/ai-video/jobs/${encodeURIComponent(id)}/submit`,
    method: 'POST',
    data: { quoteId },
  });
  return res.data;
}

export async function pollAiVideoJob(id: string): Promise<AiVideoJob> {
  const res = await axiosForBackend<AiVideoJob>({
    url: `/api/ai-video/jobs/${encodeURIComponent(id)}/poll`,
    method: 'POST',
  });
  return res.data;
}

export async function reconcileAiVideoJob(id: string): Promise<AiVideoJob> {
  const res = await axiosForBackend<AiVideoJob>({
    url: `/api/ai-video/jobs/${encodeURIComponent(id)}/reconcile`,
    method: 'POST',
  });
  return res.data;
}

export async function archiveAiVideoJobToFeishu07(job: AiVideoJob): Promise<string> {
  const statusMap: Record<AiVideoJob['status'], string> = {
    draft: '📝分镜待审',
    trial_running: '🎬试片中',
    trial_ready: '🎬试片中',
    shots_running: '🎥余镜生成中',
    ready_to_export: '✅已出片',
    exported: '✅已出片',
    failed: '❌失败',
  };

  const planSummary = job.shots
    .map(
      (s) =>
        `[镜${s.shotIndex} · ${s.stageLabel}${s.isTrial ? ' · 试片' : ''}] ${s.actionZh}\nPrompt: ${s.promptEn}\n帧区间: start=${s.startFrame}, keep=${s.keepFrames} (${(s.keepFrames / 24).toFixed(2)}s)\n字幕: ${s.subtitleEn} / ${s.subtitleZh}`,
    )
    .join('\n\n');

  const urlsText = job.shots
    .map((s) => `镜${s.shotIndex}: ${s.selectedVideoUrl || '待生成'}`)
    .join('\n');

  const fields: Record<string, unknown> = {
    任务编号与名称: job.jobTitle.slice(0, 90),
    '产品款(SPU)': job.skuTier,
    使用模型与分辨率: `${job.model} (${job.resolution} / ${job.targetDurationSec}s)`,
    任务状态: statusMap[job.status] || '📝分镜待审',
    '预估花费(元)': Number(job.totalEstimatedRmb || 0),
    逐镜计划与Prompt: planSummary,
    '成品/试片预览与下载': urlsText,
  };

  if (job.sourceScriptId) {
    fields['来源仿写脚本'] = [job.sourceScriptId];
  }
  if (job.sourceVideoId) {
    fields['对标原爆款'] = [job.sourceVideoId];
  }

  if (job.feishu07RecordId) {
    await capabilityClient.load(CAPABILITY_AI_VIDEOS).call('batchUpdateRecords', {
      records: [{ recordId: job.feishu07RecordId, record: fields }],
    });
    return job.feishu07RecordId;
  }

  const res = await capabilityClient.load(CAPABILITY_AI_VIDEOS).call<{
    records?: Array<{ id?: string }>;
  }>('batchAddRecords', {
    clientToken: `aiv-${job.id}-${Date.now()}`,
    records: [{ record: fields }],
  });
  const rid = String(res?.records?.[0]?.id || '');
  if (rid) {
    await updateAiVideoJobPlan(job.id, { feishu07RecordId: rid });
  }
  return rid;
}
