import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { DRIZZLE_DATABASE } from '@lark-apaas/fullstack-nestjs-core';
import { sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  AiSpuAsset,
  AiVideoDurationSec,
  AiVideoHealthResponse,
  AiVideoJob,
  AiVideoQuote,
  AiVideoResolution,
  AiVideoShot,
  AiVideoSoundMode,
  CompileAiVideoJobRequest,
  SeedanceModelId,
} from '@shared/api.interface';
import {
  ArkSeedanceClient,
  SEEDANCE_PRICING_RMB_PER_SEC,
} from './ark-seedance.client';

const FALLBACK_STORE_PATH = '/tmp/tk_ai_video_store.json';

const DEFAULT_SPU_ASSETS: AiSpuAsset[] = [
  {
    id: 'spu-barefoot-20',
    skuTier: '$20性价比基础款赤足鞋',
    title: '$20 性价比基础款赤足鞋（宽楦网面/轻便跑腿）',
    imageUrls: [],
    notes: '请上传 1–4 张纯鞋款白底/实拍图（正面、侧面、鞋底纹路、俯视宽鞋头），避免带人脸',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'spu-barefoot-35',
    skuTier: '$35大牌德训改良款赤足鞋',
    title: '$35 大牌德训改良款赤足鞋（复古德训颜值+赤足宽楦）',
    imageUrls: [],
    notes: '请上传 1–4 张德训改良款实拍图（侧颜流线、鞋头拼皮细节、薄底弯折），避免带人脸',
    updatedAt: new Date().toISOString(),
  },
];

@Injectable()
export class AiVideoService implements OnModuleInit {
  private readonly logger = new Logger(AiVideoService.name);
  private readonly arkClient = new ArkSeedanceClient();
  private storageMode: 'postgres' | 'memory_fallback' = 'memory_fallback';
  private readonly inFlightSubmitLocks = new Set<string>();

  constructor(
    @Optional()
    @Inject(DRIZZLE_DATABASE)
    private readonly db?: PostgresJsDatabase,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.db) {
      try {
        await this.db.execute(sql`
          CREATE TABLE IF NOT EXISTS ai_spu_assets (
            id TEXT PRIMARY KEY,
            sku_tier TEXT NOT NULL,
            title TEXT NOT NULL,
            image_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
            notes TEXT NOT NULL DEFAULT '',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);
        await this.db.execute(sql`
          CREATE TABLE IF NOT EXISTS ai_video_jobs (
            id TEXT PRIMARY KEY,
            job_title TEXT NOT NULL,
            status TEXT NOT NULL,
            payload JSONB NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);
        this.storageMode = 'postgres';
        await this.seedDefaultSpuAssets();
        return;
      } catch (err) {
        this.logger.warn(
          `Postgres 初始化降级为本地 JSON 存储: ${err instanceof Error ? err.message : 'unknown'}`,
        );
      }
    }
    this.storageMode = 'memory_fallback';
    this.ensureFallbackStore();
  }

  async checkHealth(): Promise<AiVideoHealthResponse> {
    const ark = await this.arkClient.checkHealth();
    return {
      ok: ark.configured && ark.reachable,
      arkConfigured: ark.configured,
      arkReachable: ark.reachable,
      storageMode: this.storageMode,
      message: ark.message,
    };
  }

  // ===== SPU 商品图架 =====
  async listSpuAssets(): Promise<AiSpuAsset[]> {
    if (this.storageMode === 'postgres' && this.db) {
      const res = await this.db.execute(
        sql`SELECT id, sku_tier, title, image_urls, notes, updated_at FROM ai_spu_assets ORDER BY updated_at DESC`,
      );
      const rows = (res as unknown as Array<Record<string, unknown>>) || [];
      return rows.map((r) => ({
        id: String(r.id || ''),
        skuTier: String(r.sku_tier || ''),
        title: String(r.title || ''),
        imageUrls: Array.isArray(r.image_urls) ? (r.image_urls as string[]) : [],
        notes: String(r.notes || ''),
        updatedAt: String(r.updated_at || new Date().toISOString()),
      }));
    }
    const store = this.readFallbackStore();
    return store.spuAssets;
  }

  async upsertSpuAsset(input: Partial<AiSpuAsset>): Promise<AiSpuAsset> {
    const skuTier = String(input.skuTier || '').trim();
    const title = String(input.title || skuTier || '未命名鞋款').trim();
    if (!skuTier) throw new BadRequestException('缺少 skuTier');
    const cleanUrls = (Array.isArray(input.imageUrls) ? input.imageUrls : [])
      .map((u) => String(u || '').trim())
      .filter((u) => u.startsWith('http://') || u.startsWith('https://') || u.startsWith('data:image/'))
      .slice(0, 4);

    const item: AiSpuAsset = {
      id: (input.id || '').trim() || `spu-${randomUUID().slice(0, 8)}`,
      skuTier,
      title,
      imageUrls: cleanUrls,
      notes: String(input.notes || '').trim(),
      updatedAt: new Date().toISOString(),
    };

    if (this.storageMode === 'postgres' && this.db) {
      const urlsJson = JSON.stringify(item.imageUrls);
      await this.db.execute(sql`
        INSERT INTO ai_spu_assets (id, sku_tier, title, image_urls, notes, updated_at)
        VALUES (${item.id}, ${item.skuTier}, ${item.title}, ${urlsJson}::jsonb, ${item.notes}, NOW())
        ON CONFLICT (id) DO UPDATE SET
          sku_tier = EXCLUDED.sku_tier,
          title = EXCLUDED.title,
          image_urls = EXCLUDED.image_urls,
          notes = EXCLUDED.notes,
          updated_at = NOW()
      `);
      return item;
    }

    const store = this.readFallbackStore();
    const idx = store.spuAssets.findIndex((x) => x.id === item.id);
    if (idx >= 0) store.spuAssets[idx] = item;
    else store.spuAssets.unshift(item);
    this.writeFallbackStore(store);
    return item;
  }

  async deleteSpuAsset(id: string): Promise<{ ok: boolean }> {
    if (this.storageMode === 'postgres' && this.db) {
      await this.db.execute(sql`DELETE FROM ai_spu_assets WHERE id = ${id}`);
      return { ok: true };
    }
    const store = this.readFallbackStore();
    store.spuAssets = store.spuAssets.filter((x) => x.id !== id);
    this.writeFallbackStore(store);
    return { ok: true };
  }

  // ===== AI 生视频任务 CRUD & 编排 =====
  async listJobs(): Promise<AiVideoJob[]> {
    if (this.storageMode === 'postgres' && this.db) {
      const res = await this.db.execute(
        sql`SELECT payload FROM ai_video_jobs ORDER BY updated_at DESC LIMIT 60`,
      );
      const rows = (res as unknown as Array<{ payload: AiVideoJob }>) || [];
      return rows.map((r) => r.payload);
    }
    return this.readFallbackStore().jobs;
  }

  async getJob(id: string): Promise<AiVideoJob> {
    if (this.storageMode === 'postgres' && this.db) {
      const res = await this.db.execute(
        sql`SELECT payload FROM ai_video_jobs WHERE id = ${id} LIMIT 1`,
      );
      const rows = (res as unknown as Array<{ payload: AiVideoJob }>) || [];
      if (rows[0]?.payload) return rows[0].payload;
    } else {
      const found = this.readFallbackStore().jobs.find((j) => j.id === id);
      if (found) return found;
    }
    throw new NotFoundException(`AI 视频任务 ${id} 不存在`);
  }

  async compileJob(req: CompileAiVideoJobRequest): Promise<AiVideoJob> {
    const cleanImgs = (Array.isArray(req.productImages) ? req.productImages : [])
      .map((u) => String(u || '').trim())
      .filter((u) => u.startsWith('http://') || u.startsWith('https://') || u.startsWith('data:image/'))
      .slice(0, 4);
    if (cleanImgs.length === 0) {
      throw new BadRequestException('请至少提供 1 张纯鞋款商品参考图（不支持含人脸图片）');
    }

    const duration: AiVideoDurationSec = ([8, 10, 12, 15].includes(Number(req.targetDurationSec))
      ? Number(req.targetDurationSec)
      : 15) as AiVideoDurationSec;
    const model: SeedanceModelId = req.model || 'doubao-seedance-2-0-mini-260615';
    const resolution: AiVideoResolution = req.resolution === '480p' ? '480p' : '720p';

    const { shots, captionText } = await this.arkClient.compileShotPlan({
      scriptTitle: req.scriptTitle,
      strategy: req.strategy,
      hookAndCaption: req.hookAndCaption,
      fullStoryboard: req.fullStoryboard,
      locationAndProps: req.locationAndProps,
      skuTier: req.skuTier,
      targetDurationSec: duration,
      imageCount: cleanImgs.length,
      revisionNote: req.revisionNote,
    });

    const now = new Date().toISOString();
    const job: AiVideoJob = {
      id: `aiv-${randomUUID().slice(0, 8)}`,
      jobTitle: `${req.scriptTitle}（AI分镜）`,
      sourceVideoId: String(req.sourceVideoId || ''),
      sourceScriptId: String(req.sourceScriptId || ''),
      videoCode: String(req.videoCode || '100'),
      skuTier: String(req.skuTier || '$20性价比基础款赤足鞋'),
      targetDurationSec: duration,
      model,
      resolution,
      soundMode: 'silent',
      status: 'draft',
      productImages: cleanImgs,
      shots,
      activeQuote: null,
      feishu07RecordId: '',
      srtContent: this.buildSrt(shots),
      captionText,
      totalEstimatedRmb: 0,
      createdAt: now,
      updatedAt: now,
    };

    await this.saveJob(job);
    return job;
  }

  async updateJobPlan(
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
    const job = await this.getJob(id);
    if (patch.productImages) {
      job.productImages = patch.productImages
        .map((u) => String(u || '').trim())
        .filter((u) => u.startsWith('http://') || u.startsWith('https://') || u.startsWith('data:image/'))
        .slice(0, 4);
    }
    if (patch.model) job.model = patch.model;
    if (patch.resolution) job.resolution = patch.resolution;
    if (patch.targetDurationSec) job.targetDurationSec = patch.targetDurationSec;
    if (patch.soundMode) job.soundMode = patch.soundMode;
    if (typeof patch.feishu07RecordId === 'string') {
      job.feishu07RecordId = patch.feishu07RecordId;
    }
    if (Array.isArray(patch.shots) && patch.shots.length >= 2) {
      job.shots = patch.shots.map((s, idx) => ({
        ...s,
        shotIndex: idx + 1,
        startFrame: Math.max(0, Math.min(80, Number(s.startFrame || 0))),
        keepFrames: Math.max(12, Math.min(96 - Math.max(0, Number(s.startFrame || 0)), Number(s.keepFrames || 48))),
      }));
      job.srtContent = this.buildSrt(job.shots);
      if (
        job.shots.every((s) => s.approved && Boolean(s.selectedVideoUrl)) &&
        job.status !== 'exported'
      ) {
        job.status = 'ready_to_export';
      }
    }
    job.updatedAt = new Date().toISOString();
    await this.saveJob(job);
    return job;
  }

  async createQuote(
    id: string,
    params: {
      mode: 'trial' | 'remaining' | 'retake';
      shotIndices?: number[];
      model?: SeedanceModelId;
      resolution?: AiVideoResolution;
    },
  ): Promise<AiVideoJob> {
    const job = await this.getJob(id);
    const model = params.model || job.model;
    const resolution =
      params.resolution || (params.mode === 'trial' ? '480p' : job.resolution);

    let targetIndices: number[] = [];
    if (params.mode === 'trial') {
      const trialShot = job.shots.find((s) => s.isTrial) || job.shots[0];
      if (!trialShot) throw new BadRequestException('无可用试片镜头');
      targetIndices = [trialShot.shotIndex];
    } else if (params.mode === 'remaining') {
      targetIndices = job.shots
        .filter((s) => !s.selectedVideoUrl)
        .map((s) => s.shotIndex);
      if (targetIndices.length === 0) {
        throw new BadRequestException('所有镜头已有成片，如需重拍请使用单镜补拍');
      }
    } else {
      targetIndices = (params.shotIndices || []).filter((i) =>
        job.shots.some((s) => s.shotIndex === i),
      );
      if (targetIndices.length === 0) {
        throw new BadRequestException('请指定需要补拍的镜头编号');
      }
    }

    const unitPrice =
      SEEDANCE_PRICING_RMB_PER_SEC[model]?.[resolution] ?? 0.5;
    const totalSeconds = targetIndices.length * 4;
    const estimatedRmb = Number((totalSeconds * unitPrice).toFixed(2));
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    job.activeQuote = {
      quoteId: `q-${randomUUID().slice(0, 8)}`,
      mode: params.mode,
      shotIndices: targetIndices,
      model,
      resolution,
      secondsPerShot: 4,
      totalSeconds,
      unitPricePerSec: unitPrice,
      estimatedRmb,
      expiresAt,
    };
    job.updatedAt = new Date().toISOString();
    await this.saveJob(job);
    return job;
  }

  async submitQuote(id: string, quoteId: string): Promise<AiVideoJob> {
    if (this.inFlightSubmitLocks.has(id)) {
      throw new BadRequestException('该任务正在提交方舟生视频中，请勿重复点击');
    }
    this.inFlightSubmitLocks.add(id);
    try {
      const job = await this.getJob(id);
      const quote = job.activeQuote;
      if (!quote || quote.quoteId !== quoteId) {
        throw new BadRequestException('报价单无效或已被消费，请重新生成报价');
      }
      if (Date.now() > new Date(quote.expiresAt).getTime()) {
        throw new BadRequestException('报价单已超过 10 分钟有效期，请重新报价');
      }
      if (job.productImages.length === 0) {
        throw new BadRequestException('缺少商品参考图');
      }

      // 提交前先锁定并消费 quoteId，防止重放双扣
      const consumedQuote: AiVideoQuote = { ...quote };
      job.activeQuote = null;
      job.status =
        consumedQuote.mode === 'trial' ? 'trial_running' : 'shots_running';
      job.totalEstimatedRmb = Number(
        ((job.totalEstimatedRmb || 0) + consumedQuote.estimatedRmb).toFixed(2),
      );
      job.updatedAt = new Date().toISOString();
      await this.saveJob(job);

      for (const sIdx of consumedQuote.shotIndices) {
        const shot = job.shots.find((s) => s.shotIndex === sIdx);
        if (!shot) continue;
        const refUrls = shot.productImageIndices
          .map((i) => job.productImages[i])
          .filter(Boolean);
        const finalRefs = refUrls.length > 0 ? refUrls : [job.productImages[0]];

        try {
          const { taskId } = await this.arkClient.createVideoTask({
            model: consumedQuote.model,
            resolution: consumedQuote.resolution,
            promptText: shot.promptEn,
            referenceImageUrls: finalRefs,
          });
          shot.attempts.unshift({
            attemptId: `att-${randomUUID().slice(0, 6)}`,
            taskId,
            status: 'queued',
            model: consumedQuote.model,
            resolution: consumedQuote.resolution,
            videoUrl: '',
            createdAt: new Date().toISOString(),
          });
        } catch (err) {
          shot.attempts.unshift({
            attemptId: `att-${randomUUID().slice(0, 6)}`,
            taskId: '',
            status: 'failed',
            model: consumedQuote.model,
            resolution: consumedQuote.resolution,
            videoUrl: '',
            errorMsg: err instanceof Error ? err.message : '提交失败',
            createdAt: new Date().toISOString(),
          });
        }
      }

      job.updatedAt = new Date().toISOString();
      await this.saveJob(job);
      return job;
    } finally {
      this.inFlightSubmitLocks.delete(id);
    }
  }

  async pollJob(id: string): Promise<AiVideoJob> {
    const job = await this.getJob(id);
    let changed = false;

    for (const shot of job.shots) {
      for (const att of shot.attempts) {
        if (!att.taskId || (att.status !== 'queued' && att.status !== 'running')) {
          continue;
        }
        try {
          const info = await this.arkClient.getVideoTask(att.taskId);
          if (info.status !== att.status || info.videoUrl !== att.videoUrl) {
            att.status = info.status;
            att.videoUrl = info.videoUrl;
            att.errorMsg = info.errorMsg;
            changed = true;
            if (info.status === 'succeeded' && info.videoUrl && !shot.selectedVideoUrl) {
              shot.selectedVideoUrl = info.videoUrl;
            }
          }
        } catch (err) {
          this.logger.warn(`poll task ${att.taskId} err: ${err instanceof Error ? err.message : ''}`);
        }
      }
    }

    if (changed) {
      const anyRunning = job.shots.some((s) =>
        s.attempts.some((a) => a.status === 'queued' || a.status === 'running'),
      );
      const trialShot = job.shots.find((s) => s.isTrial);
      if (!anyRunning) {
        if (job.shots.every((s) => Boolean(s.selectedVideoUrl))) {
          job.status = 'ready_to_export';
        } else if (trialShot?.selectedVideoUrl) {
          job.status = 'trial_ready';
        }
      }
      job.updatedAt = new Date().toISOString();
      await this.saveJob(job);
    }
    return job;
  }

  async reconcileJob(id: string): Promise<AiVideoJob> {
    const job = await this.getJob(id);
    const recent = await this.arkClient.listRecentTasks(20);
    // 尝试将方舟近期成功任务恢复给尚未绑定 URL 的镜头（按已有 taskId 精确匹配）
    const byId = new Map(recent.map((r) => [r.id, r]));
    let changed = false;
    for (const shot of job.shots) {
      for (const att of shot.attempts) {
        const hit = att.taskId ? byId.get(att.taskId) : undefined;
        if (hit && hit.status === 'succeeded' && hit.videoUrl && att.status !== 'succeeded') {
          att.status = 'succeeded';
          att.videoUrl = hit.videoUrl;
          if (!shot.selectedVideoUrl) shot.selectedVideoUrl = hit.videoUrl;
          changed = true;
        }
      }
    }
    if (changed) {
      job.updatedAt = new Date().toISOString();
      await this.saveJob(job);
    }
    return job;
  }

  buildSrt(shots: AiVideoShot[]): string {
    let cursorMs = 0;
    const fmt = (ms: number): string => {
      const s = Math.floor(ms / 1000);
      const remMs = ms % 1000;
      const hh = String(Math.floor(s / 3600)).padStart(2, '0');
      const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
      const ss = String(s % 60).padStart(2, '0');
      return `${hh}:${mm}:${ss},${String(remMs).padStart(3, '0')}`;
    };

    const blocks: string[] = [];
    shots.forEach((shot, idx) => {
      const durMs = Math.round((Math.max(12, shot.keepFrames) / 24) * 1000);
      const start = fmt(cursorMs);
      const end = fmt(cursorMs + durMs);
      cursorMs += durMs;
      const line = shot.subtitleEn || shot.subtitleZh || `Shot ${idx + 1}`;
      blocks.push(`${idx + 1}\n${start} --> ${end}\n${line}`);
    });
    return blocks.join('\n\n');
  }

  private async saveJob(job: AiVideoJob): Promise<void> {
    if (this.storageMode === 'postgres' && this.db) {
      const payloadJson = JSON.stringify(job);
      await this.db.execute(sql`
        INSERT INTO ai_video_jobs (id, job_title, status, payload, created_at, updated_at)
        VALUES (${job.id}, ${job.jobTitle}, ${job.status}, ${payloadJson}::jsonb, NOW(), NOW())
        ON CONFLICT (id) DO UPDATE SET
          job_title = EXCLUDED.job_title,
          status = EXCLUDED.status,
          payload = EXCLUDED.payload,
          updated_at = NOW()
      `);
      return;
    }
    const store = this.readFallbackStore();
    const idx = store.jobs.findIndex((j) => j.id === job.id);
    if (idx >= 0) store.jobs[idx] = job;
    else store.jobs.unshift(job);
    this.writeFallbackStore(store);
  }

  private async seedDefaultSpuAssets(): Promise<void> {
    const existing = await this.listSpuAssets();
    if (existing.length > 0) return;
    for (const item of DEFAULT_SPU_ASSETS) {
      await this.upsertSpuAsset(item);
    }
  }

  private ensureFallbackStore(): void {
    if (!fs.existsSync(FALLBACK_STORE_PATH)) {
      this.writeFallbackStore({ spuAssets: DEFAULT_SPU_ASSETS, jobs: [] });
    }
  }

  private readFallbackStore(): { spuAssets: AiSpuAsset[]; jobs: AiVideoJob[] } {
    this.ensureFallbackStore();
    try {
      const raw = fs.readFileSync(FALLBACK_STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as { spuAssets?: AiSpuAsset[]; jobs?: AiVideoJob[] };
      return {
        spuAssets: Array.isArray(parsed.spuAssets) ? parsed.spuAssets : DEFAULT_SPU_ASSETS,
        jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
      };
    } catch {
      return { spuAssets: DEFAULT_SPU_ASSETS, jobs: [] };
    }
  }

  private writeFallbackStore(data: { spuAssets: AiSpuAsset[]; jobs: AiVideoJob[] }): void {
    fs.writeFileSync(FALLBACK_STORE_PATH, JSON.stringify(data, null, 2), 'utf-8');
  }
}
