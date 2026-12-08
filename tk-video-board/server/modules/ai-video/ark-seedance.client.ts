import { Logger } from '@nestjs/common';
import type {
  AiVideoDurationSec,
  AiVideoResolution,
  AiVideoShot,
  SeedanceModelId,
} from '@shared/api.interface';

export const SEEDANCE_PRICING_RMB_PER_SEC: Record<
  SeedanceModelId,
  Record<AiVideoResolution, number>
> = {
  'doubao-seedance-2-0-mini-260615': { '480p': 0.23, '720p': 0.5 },
  'doubao-seedance-2-0-fast-260128': { '480p': 0.37, '720p': 0.8 },
  'doubao-seedance-2-5-flash-261115': { '480p': 0.44, '720p': 0.99 },
};

const ARK_BASE_URL = (
  process.env.ARK_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3'
).replace(/\/+$/, '');

export class ArkSeedanceClient {
  private readonly logger = new Logger(ArkSeedanceClient.name);

  getApiKey(): string {
    return (process.env.ARK_API_KEY || '').trim();
  }

  async checkHealth(): Promise<{ configured: boolean; reachable: boolean; message: string }> {
    const key = this.getApiKey();
    if (!key) {
      return {
        configured: false,
        reachable: false,
        message: '未检测到 ARK_API_KEY 环境变量，请先配置火山方舟密钥。',
      };
    }
    try {
      const resp = await fetch(
        `${ARK_BASE_URL}/contents/generations/tasks?page_size=1`,
        {
          headers: { Authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (resp.ok) {
        return {
          configured: true,
          reachable: true,
          message: '火山方舟 Seedance 接口连通正常（请确保账户余额 >200 元或已购视频资源包）。',
        };
      }
      const txt = await resp.text();
      return {
        configured: true,
        reachable: false,
        message: `方舟接口返回 HTTP ${resp.status}: ${txt.slice(0, 180)}`,
      };
    } catch (err) {
      return {
        configured: true,
        reachable: false,
        message: `方舟接口探测失败: ${err instanceof Error ? err.message : 'unknown'}`,
      };
    }
  }

  /**
   * 使用便宜的文本模型（DeepSeek V4 Pro / Flash，关思考直连）将单版 03 仿写脚本编译为 2–6 镜 Seedance 逐镜计划，
   * 并由后端确定性校验 24fps 帧数总和（Σ keepFrames === targetDurationSec * 24）。
   */
  async compileShotPlan(params: {
    scriptTitle: string;
    strategy: string;
    hookAndCaption: string;
    fullStoryboard: string;
    locationAndProps: string;
    skuTier: string;
    targetDurationSec: AiVideoDurationSec;
    imageCount: number;
    revisionNote?: string;
  }): Promise<{ shots: AiVideoShot[]; captionText: string }> {
    const key = this.getApiKey();
    const totalFrames = params.targetDurationSec * 24;
    const maxImgIdx = Math.max(0, params.imageCount - 1);

    const prompt = `你是「TikTok 鞋类 AI 视频分镜编译器」。请将下方 1 版仿写脚本精简编译为 **4–5 个连续 4 秒镜头（严格 2–6 镜）**，用于火山方舟 Seedance 9:16 竖屏生成。

【硬性规范（违者报错）】：
1. **严禁出现真人正脸**：Seedance 拒收真人人脸，所有镜头必须是 **不露脸手模折鞋/按压/穿脱 或 膝盖以下脚模试穿/步态特写**，景别干净聚焦鞋款本身。
2. **商品图引用**：当前共有 ${params.imageCount} 张商品图（索引 0 到 ${maxImgIdx}）。每镜 \`productImageIndices\` 填 1–${Math.min(4, Math.max(1, params.imageCount))} 个整数下标（不能重复、不能越界）。
3. **24fps 帧级时间轴**：每镜生成 4 秒（96 帧）。\`startFrame\` 建议 4–12（避开首尾抖动），\`keepFrames\` 为正整数（48–88），且 \`startFrame + keepFrames <= 96\`；**所有镜头的 \`keepFrames\` 之和必须严格等于 ${totalFrames}**（对应 ${params.targetDurationSec} 秒成片）。
4. **选定 1 镜作为试片（\`isTrial: true\`）**：只标 1 个最能检验鞋型/鞋底/配色的代表性镜头为 \`isTrial: true\`，其余为 \`false\`。
5. **Prompt 规范**：\`promptEn\` 用简洁清晰的英文视频提示词（描述镜头机位、地面/样板间光线、手模/脚模对鞋子的具体物理动作、9:16 竖屏实拍质感，禁止出现文字字幕要求与医疗违禁词）；\`promptZh\` 为对应中文说明；\`actionZh\` 用零经验新人一眼看懂的大白话总结该镜动作；\`subtitleEn\`（≤12 词美式口播字幕）与 \`subtitleZh\` 对应原脚本口播。
${params.revisionNote ? `\n【用户本次修改意见（务必优先落实）】\n${params.revisionNote}\n` : ''}
【待编译脚本】
标题：${params.scriptTitle}
绑定鞋款：${params.skuTier}
策略：${params.strategy}
花字简介：${params.hookAndCaption}
分镜表：
${params.fullStoryboard}
搭景与道具：
${params.locationAndProps}

直接输出 1 个合法纯 JSON 对象（不要代码块包裹）：
{
  "captionText": "英文发布简介 + 4-5个标签（禁 #fyp/#viral）",
  "shots": [
    {
      "shotIndex": 1,
      "stageLabel": "①抓钩",
      "actionZh": "大白话动作说明",
      "promptEn": "9:16 vertical realistic product video, ...",
      "promptZh": "对应中文画面提示词",
      "subtitleEn": "Short English line",
      "subtitleZh": "中文对照",
      "productImageIndices": [0],
      "startFrame": 6,
      "keepFrames": 72,
      "isTrial": true
    }
  ]
}`;

    if (!key) {
      return this.buildFallbackPlan(params);
    }

    const models = [
      'deepseek-v4-pro-ga-260813',
      'deepseek-v4-1-flash-261017',
      'doubao-seed-2-1-pro-260915',
    ];
    for (const model of models) {
      try {
        const resp = await fetch(`${ARK_BASE_URL}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.35,
            thinking: { type: 'disabled' },
            response_format: { type: 'json_object' },
          }),
          signal: AbortSignal.timeout(50000),
        });
        if (!resp.ok) {
          this.logger.warn(`Ark compileShotPlan ${model} HTTP ${resp.status}`);
          continue;
        }
        const data = (await resp.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const rawText = String(data.choices?.[0]?.message?.content || '').trim();
        const parsed = this.extractJson(rawText);
        if (parsed && Array.isArray(parsed.shots) && parsed.shots.length >= 2) {
          const normalized = this.normalizeShots(
            parsed.shots,
            params.targetDurationSec,
            params.imageCount,
          );
          return {
            shots: normalized,
            captionText: String(parsed.captionText || params.hookAndCaption || ''),
          };
        }
      } catch (err) {
        this.logger.warn(
          `Ark compileShotPlan ${model} error: ${err instanceof Error ? err.message : 'unknown'}`,
        );
      }
    }
    return this.buildFallbackPlan(params);
  }

  async createVideoTask(params: {
    model: SeedanceModelId;
    resolution: AiVideoResolution;
    promptText: string;
    referenceImageUrls: string[];
  }): Promise<{ taskId: string }> {
    const key = this.getApiKey();
    if (!key) {
      throw new Error('未配置 ARK_API_KEY，无法提交方舟生视频任务');
    }
    const content: Array<Record<string, unknown>> = [
      { type: 'text', text: params.promptText },
    ];
    for (const url of params.referenceImageUrls.slice(0, 4)) {
      const clean = (url || '').trim();
      if (clean) {
        content.push({
          type: 'image_url',
          image_url: { url: clean },
          role: 'reference_image',
        });
      }
    }
    const resp = await fetch(`${ARK_BASE_URL}/contents/generations/tasks`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: params.model,
        content,
        resolution: params.resolution,
        ratio: '9:16',
        duration: 4,
        generate_audio: false,
        watermark: false,
      }),
      signal: AbortSignal.timeout(25000),
    });
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(`方舟提交失败 HTTP ${resp.status}: ${text.slice(0, 300)}`);
    }
    const parsed = JSON.parse(text) as { id?: string };
    if (!parsed.id) {
      throw new Error(`方舟未返回任务 ID: ${text.slice(0, 200)}`);
    }
    return { taskId: parsed.id };
  }

  async getVideoTask(taskId: string): Promise<{
    id: string;
    status: 'queued' | 'running' | 'succeeded' | 'failed';
    videoUrl: string;
    errorMsg?: string;
  }> {
    const key = this.getApiKey();
    if (!key) throw new Error('未配置 ARK_API_KEY');
    const resp = await fetch(
      `${ARK_BASE_URL}/contents/generations/tasks/${encodeURIComponent(taskId)}`,
      {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(15000),
      },
    );
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(`查询任务失败 HTTP ${resp.status}: ${text.slice(0, 200)}`);
    }
    const data = JSON.parse(text) as {
      id?: string;
      status?: string;
      content?: { video_url?: string };
      error?: { message?: string };
    };
    const rawStatus = String(data.status || 'running').toLowerCase();
    const mappedStatus: 'queued' | 'running' | 'succeeded' | 'failed' =
      rawStatus === 'succeeded'
        ? 'succeeded'
        : rawStatus === 'failed' || rawStatus === 'expired'
          ? 'failed'
          : rawStatus === 'queued'
            ? 'queued'
            : 'running';
    return {
      id: data.id || taskId,
      status: mappedStatus,
      videoUrl: String(data.content?.video_url || ''),
      errorMsg: data.error?.message,
    };
  }

  async listRecentTasks(pageSize = 20): Promise<
    Array<{ id: string; status: string; videoUrl: string; createdAt?: number }>
  > {
    const key = this.getApiKey();
    if (!key) return [];
    const resp = await fetch(
      `${ARK_BASE_URL}/contents/generations/tasks?page_size=${pageSize}`,
      {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      items?: Array<{
        id?: string;
        status?: string;
        content?: { video_url?: string };
        created_at?: number;
      }>;
    };
    return (data.items || []).map((it) => ({
      id: String(it.id || ''),
      status: String(it.status || ''),
      videoUrl: String(it.content?.video_url || ''),
      createdAt: it.created_at,
    }));
  }

  normalizeShots(
    rawShots: Array<Partial<AiVideoShot>>,
    targetDurationSec: AiVideoDurationSec,
    imageCount: number,
  ): AiVideoShot[] {
    const sliced = rawShots.slice(0, 8);
    const count = Math.max(2, sliced.length);
    const totalFrames = targetDurationSec * 24;
    const baseKeep = Math.floor(totalFrames / count);
    let rem = totalFrames - baseKeep * count;

    let trialAssigned = false;
    const out: AiVideoShot[] = sliced.map((s, idx) => {
      const startFrame = Math.min(20, Math.max(0, Number(s.startFrame ?? 6)));
      let keepFrames = Number(s.keepFrames || 0);
      if (keepFrames <= 0 || keepFrames > 96 - startFrame) {
        keepFrames = baseKeep + (rem > 0 ? 1 : 0);
        if (rem > 0) rem -= 1;
      }
      const validIndices = Array.from(
        new Set(
          (Array.isArray(s.productImageIndices) ? s.productImageIndices : [0])
            .map((n) => Number(n))
            .filter((n) => Number.isInteger(n) && n >= 0 && n < Math.max(1, imageCount)),
        ),
      );
      if (validIndices.length === 0) validIndices.push(0);

      const isTrial = Boolean(s.isTrial) && !trialAssigned;
      if (isTrial) trialAssigned = true;

      return {
        shotIndex: idx + 1,
        stageLabel: String(s.stageLabel || `镜${idx + 1}`),
        actionZh: String(s.actionZh || ''),
        promptEn: String(s.promptEn || ''),
        promptZh: String(s.promptZh || ''),
        subtitleEn: String(s.subtitleEn || ''),
        subtitleZh: String(s.subtitleZh || ''),
        productImageIndices: validIndices,
        startFrame,
        keepFrames,
        isTrial,
        approved: false,
        selectedVideoUrl: '',
        attempts: [],
      };
    });

    if (!trialAssigned && out.length > 0) {
      out[Math.min(out.length - 1, Math.floor(out.length / 2))].isTrial = true;
    }

    // 确定性兜底：保证 Σ keepFrames === totalFrames 且 startFrame + keepFrames <= 96
    const sum = out.reduce((acc, x) => acc + x.keepFrames, 0);
    if (sum !== totalFrames) {
      let diff = totalFrames - sum;
      for (let i = out.length - 1; i >= 0 && diff !== 0; i -= 1) {
        const cap = 96 - out[i].startFrame;
        if (diff > 0 && out[i].keepFrames < cap) {
          const add = Math.min(diff, cap - out[i].keepFrames);
          out[i].keepFrames += add;
          diff -= add;
        } else if (diff < 0 && out[i].keepFrames > 24) {
          const sub = Math.min(-diff, out[i].keepFrames - 24);
          out[i].keepFrames -= sub;
          diff += sub;
        }
      }
    }
    return out;
  }

  private buildFallbackPlan(params: {
    hookAndCaption: string;
    fullStoryboard: string;
    skuTier: string;
    targetDurationSec: AiVideoDurationSec;
    imageCount: number;
  }): { shots: AiVideoShot[]; captionText: string } {
    const rows = params.fullStoryboard
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('|') && !l.includes('镜号') && !/^\|\s*-{2,}/.test(l))
      .slice(0, 5);

    const raw = (rows.length >= 2 ? rows : ['①抓钩', '②放大', '③证明', '④行动']).map((ln, idx) => {
      const cols = ln.startsWith('|')
        ? ln.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
        : [ln, ln, ln, '', ''];
      const vo = cols[3] || '';
      const enM = vo.match(/EN[：:]\s*([^\n<]+)/i);
      const zhM = vo.match(/中[：:]\s*([^\n<]+)/);
      return {
        shotIndex: idx + 1,
        stageLabel: cols[1] || `镜${idx + 1}`,
        actionZh: cols[2] || '不露脸手机近距展示鞋款细节与穿着效果',
        promptEn: `9:16 vertical realistic studio shot in bright modern room on light gray carpet, faceless hands or feet below ankle demonstrating ${params.skuTier}, clean product focus, natural daylight, smooth slow motion.`,
        promptZh: `9:16竖屏样板间自然光实拍，不露正脸仅手模或脚踝以下演示 ${params.skuTier} 细节与动作。`,
        subtitleEn: enM ? enM[1].trim() : 'Wide toe box comfort for daily errands.',
        subtitleZh: zhM ? zhM[1].trim() : '宽鞋头日常出行更舒适。',
        productImageIndices: [0],
        startFrame: 6,
        keepFrames: 72,
        isTrial: idx === 2 || (rows.length <= 2 && idx === 0),
      };
    });

    return {
      shots: this.normalizeShots(raw, params.targetDurationSec, params.imageCount),
      captionText: params.hookAndCaption,
    };
  }

  private extractJson(raw: string): Record<string, any> | null {
    const s = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    try {
      return JSON.parse(s) as Record<string, any>;
    } catch {
      const start = s.indexOf('{');
      const end = s.lastIndexOf('}');
      if (start !== -1 && end > start) {
        try {
          return JSON.parse(s.slice(start, end + 1)) as Record<string, any>;
        } catch {
          return null;
        }
      }
      return null;
    }
  }
}
