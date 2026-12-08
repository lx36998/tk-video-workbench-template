import { capabilityClient } from '@lark-apaas/client-toolkit';
import { logger } from '@lark-apaas/client-toolkit/logger';
import { axiosForBackend } from '@lark-apaas/client-toolkit/utils/getAxiosForBackend';
import type {
  AiAssetDraft,
  AiScriptDraft,
  BoardDataset,
  DispatchFeishuRequest,
  DispatchFeishuResponse,
  IngestVideoResponse,
  ModeBBriefOutput,
  OrcaStatusResponse,
  PreviewVideoResponse,
  ScriptRecord,
  TriggerOrcaRequest,
  TriggerOrcaResponse,
} from '@shared/api.interface';
import {
  parseAssetRecord,
  parseScriptRecord,
  parseStrategyRecord,
  parseTaskRecord,
  parseVideoRecord,
  type RawBitableRecord,
} from '@client/src/utils/bitableParser';

interface BitableSearchResponse {
  records?: RawBitableRecord[];
  hasMore?: boolean;
  pageToken?: string;
  total?: number;
}

interface BitableBatchAddResult {
  records?: Array<{ id?: string; record?: Record<string, unknown> }>;
}

const CAPABILITY_IDS = {
  videos: 'tk_bitable_01_videos',
  assets: 'tk_bitable_02_assets',
  scripts: 'tk_bitable_03_scripts',
  tasks: 'tk_bitable_04_tasks',
  strategies: 'tk_bitable_06_strategies',
} as const;

const ASSET_CATEGORIES = new Set<string>([
  '前3秒钩子',
  '痛点共鸣金句',
  '卖点视觉证明(S级镜头)',
  '高转化CTA',
  '可套用句式模板',
  '骨架结构套路',
]);

const ASSET_METHODOLOGY_TAGS = new Set<string>([
  '身份推荐',
  '直击人群',
  '直陈痛点',
  '直陈效果',
  '提出疑问',
  '引发好奇',
  '正话反说(反常识)',
  '塑造情绪',
  '价格利益',
  '动作演示视觉化',
  '对比实验视觉化',
  '场景强化',
]);

const ASSET_PAIN_TAGS = new Set<string>([
  '久站护士/服务业',
  '宽脚/脚趾挤压',
  '半码选码纠结',
  '嫌赤足鞋丑(水鞋/幼儿鞋)',
  '日常跑腿通勤',
  '旅行暴走',
  '足弓支撑关注',
  '通用痛点/刚需人群',
  '送礼/代买场景',
  '颜值/外观顾虑',
  '尺码/规格纠结',
  '耐用/材质疑虑',
  '性价比/促销触发',
  '高阶对比测评',
]);

const SCRIPT_ANGLES = new Set<string>([
  '①结构平移版',
  '②痛点放大·真人口播版',
  '③结果前置·前后对比版',
  '④不露脸POV版',
  '⑤反常识纠错版',
  '⑥数字与实物实测版',
  '⑦高赞评论答疑版',
  '⑧多场景快切版',
  '⑨沉浸式开箱上脚版',
]);

const SCRIPT_DIFFICULTIES = new Set<string>([
  '🟢入门（不露脸·单人手机可拍）',
  '🟡常规（真人出镜口播）',
  '🟠进阶（多场景/道具对比实测）',
]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function fetchAllRecords(capabilityId: string): Promise<RawBitableRecord[]> {
  const collected: RawBitableRecord[] = [];
  let pageToken: string | undefined = undefined;
  let guard = 0;

  while (guard < 10) {
    guard += 1;
    const params: Record<string, unknown> = { pageSize: 100 };
    if (pageToken) {
      params.pageToken = pageToken;
    }
    const res = await capabilityClient
      .load(capabilityId)
      .call<BitableSearchResponse>('searchRecords', params);

    if (Array.isArray(res?.records)) {
      for (const rec of res.records) {
        collected.push(rec);
      }
    }
    if (res?.hasMore === true && res.pageToken) {
      pageToken = res.pageToken;
    } else {
      break;
    }
  }
  return collected;
}

async function fetchAllRecordsWithRetry(
  capabilityId: string,
  tableLabel: string,
  maxRetries = 2,
): Promise<RawBitableRecord[]> {
  const delays = [500, 1200];
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await fetchAllRecords(capabilityId);
    } catch (err) {
      lastError = err;
      logger.warn(`读取 ${tableLabel} 第 ${attempt + 1} 次尝试失败`, err);
      if (attempt < maxRetries) {
        await sleep(delays[attempt] ?? 1200);
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`${tableLabel} 读取超时`);
}

export async function fetchBoardDataset(): Promise<BoardDataset> {
  const warnings: string[] = [];

  // 1. 先优先读取核心主表 01，避免 4 路并发同时冲击内网网关
  const rawVideos = await fetchAllRecordsWithRetry(CAPABILITY_IDS.videos, '01 竞品爆款拆解表', 2);

  // 2. 并发读取 02 / 03 / 04 / 06 辅表（原 05 实拍镜头库已物理删除），任意辅表超时只降级警告，绝不清空主看板
  const [assetsRes, scriptsRes, tasksRes, strategiesRes] = await Promise.allSettled([
    fetchAllRecordsWithRetry(CAPABILITY_IDS.assets, '02 爆点元素资产库', 2),
    fetchAllRecordsWithRetry(CAPABILITY_IDS.scripts, '03 仿写拍摄脚本库', 2),
    fetchAllRecordsWithRetry(CAPABILITY_IDS.tasks, '04 仿写内容统计表', 2),
    fetchAllRecordsWithRetry(CAPABILITY_IDS.strategies, '06 产品多源联合策略库', 1),
  ]);

  const rawAssets: RawBitableRecord[] =
    assetsRes.status === 'fulfilled'
      ? assetsRes.value
      : (warnings.push('02 爆点元素资产库暂时读取超时，可点击刷新重试'), []);

  const rawScripts: RawBitableRecord[] =
    scriptsRes.status === 'fulfilled'
      ? scriptsRes.value
      : (warnings.push('03 仿写拍摄脚本库暂时读取超时，可点击刷新重试'), []);

  const rawTasks: RawBitableRecord[] =
    tasksRes.status === 'fulfilled'
      ? tasksRes.value
      : (warnings.push('04 仿写内容统计表暂时读取超时（已保留 01–03 核心内容）'), []);

  const rawStrategies: RawBitableRecord[] =
    strategiesRes.status === 'fulfilled'
      ? strategiesRes.value
      : (warnings.push('06 产品联合策略库暂未同步（可刷新重试）'), []);

  const videos = rawVideos
    .map((item: RawBitableRecord) => parseVideoRecord(item))
    .sort((a: { videoCode: string }, b: { videoCode: string }) => {
      const na = Number(a.videoCode) || 0;
      const nb = Number(b.videoCode) || 0;
      return nb - na;
    });

  const assets = rawAssets.map((item: RawBitableRecord) => parseAssetRecord(item));
  const scripts = rawScripts.map((item: RawBitableRecord) => parseScriptRecord(item));
  const tasks = rawTasks.map((item: RawBitableRecord) => parseTaskRecord(item));
  const strategies = rawStrategies.map((item: RawBitableRecord) => parseStrategyRecord(item));

  const now = new Date();
  const syncedAt = `${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes(),
  ).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

  return {
    videos,
    assets,
    scripts,
    tasks,
    strategies,
    syncedAt,
    warnings,
  };
}

export async function previewShortVideoLink(url: string): Promise<PreviewVideoResponse> {
  const response = await axiosForBackend<PreviewVideoResponse>({
    url: '/api/ingest/preview',
    method: 'POST',
    data: { url },
  });
  return response.data;
}

export async function ingestShortVideoLink(url: string): Promise<IngestVideoResponse> {
  const response = await axiosForBackend<IngestVideoResponse>({
    url: '/api/ingest/video',
    method: 'POST',
    data: { url },
  });
  return response.data;
}

export async function getOrcaBridgeStatus(): Promise<OrcaStatusResponse> {
  const response = await axiosForBackend<OrcaStatusResponse>({
    url: '/api/ingest/orca-status',
    method: 'GET',
  });
  return response.data;
}

export async function quickBuildVideoMeta(url: string): Promise<PreviewVideoResponse> {
  const response = await axiosForBackend<PreviewVideoResponse>({
    url: '/api/ingest/quick-meta',
    method: 'POST',
    data: { url },
  });
  return response.data;
}

export async function triggerOrcaWebhook(
  payload: TriggerOrcaRequest,
): Promise<TriggerOrcaResponse> {
  const response = await axiosForBackend<TriggerOrcaResponse>({
    url: '/api/ingest/trigger-orca',
    method: 'POST',
    data: payload,
  });
  return response.data;
}

function generateUuidV4(): string {
  if (typeof window !== 'undefined' && window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c: string) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

async function callBitableWriteWithRetry<T>(
  capabilityId: string,
  action: 'batchAddRecords' | 'batchUpdateRecords',
  params: Record<string, unknown>,
  label: string,
  maxRetries = 3,
): Promise<T> {
  const delays = [600, 1400, 2500];
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await capabilityClient.load(capabilityId).call<T>(action, params);
    } catch (err) {
      lastError = err;
      logger.warn(`${label} 第 ${attempt + 1} 次写入失败`, err);
      if (attempt < maxRetries) {
        await sleep(delays[attempt] ?? 2500);
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`${label} 写入超时，请重试`);
}

export async function createVideoBaseRecord(
  recordFields: Record<string, unknown>,
): Promise<string> {
  const clientToken = generateUuidV4();
  const res = await callBitableWriteWithRetry<BitableBatchAddResult>(
    CAPABILITY_IDS.videos,
    'batchAddRecords',
    {
      clientToken,
      records: [{ record: recordFields }],
    },
    '01表基础入库',
  );
  const createdId = res?.records?.[0]?.id ?? '';
  if (!createdId) {
    throw new Error('写入 01 表后未返回记录 ID，请确认您具备该知识库与多维表格编辑权限');
  }
  return createdId;
}

export async function updateVideoBreakdownRecord(
  recordId: string,
  fields: Record<string, unknown>,
): Promise<void> {
  await callBitableWriteWithRetry<unknown>(
    CAPABILITY_IDS.videos,
    'batchUpdateRecords',
    {
      records: [{ id: recordId, record: fields }],
    },
    '01表AI拆解回写',
  );
}

function stripBannedWords(text: string): string {
  return text
    .replace(/\b(cure|cures|cured|treat|treats|heal|heals|miracle|painfree|pain-free|deforming|deform|100%)\b/gi, '[合规词已替换]')
    .trim();
}

export async function appendAssetsAndScriptsToBitable(
  videoCode: string,
  assets: AiAssetDraft[],
  scripts: AiScriptDraft[],
): Promise<{ assetCount: number; scriptCount: number }> {
  let assetCount = 0;
  let scriptCount = 0;

  if (assets.length > 0) {
    const validAssets = assets.slice(0, 3).map((a: AiAssetDraft) => {
      const safeName =
        a.name.startsWith(`${videoCode}｜`) || a.name.startsWith(`${videoCode}-`)
          ? a.name
          : `${videoCode}｜${a.name}`;
      const category = ASSET_CATEGORIES.has(a.category) ? a.category : '前3秒钩子';
      const methodologyTag = ASSET_METHODOLOGY_TAGS.has(a.methodologyTag)
        ? a.methodologyTag
        : '直陈痛点';
      const painTags = Array.isArray(a.targetPainTags)
        ? a.targetPainTags.filter((tag: string) => ASSET_PAIN_TAGS.has(tag))
        : [];
      const rec: Record<string, unknown> = {
        爆点名称: safeName.slice(0, 80),
        元素分类: category,
        方法论套路标签: methodologyTag,
        原片双语原句或镜头拆解: stripBannedWords(a.originalSnippet || ''),
        '为什么爆（骨肉皮/4T依据）': stripBannedWords(a.whyViral || ''),
        长期复用模板与拍法: stripBannedWords(a.reusableTemplate || ''),
      };
      if (painTags.length > 0) {
        rec['适用人群与痛点'] = painTags;
      }
      return { record: rec };
    });

    await callBitableWriteWithRetry<unknown>(
      CAPABILITY_IDS.assets,
      'batchAddRecords',
      {
        clientToken: generateUuidV4(),
        records: validAssets,
      },
      '02表爆点资产写入',
    );
    assetCount = validAssets.length;
  }

  if (scripts.length > 0) {
    const validScripts = scripts.slice(0, 12).map((s: AiScriptDraft) => {
      const safeTitle =
        s.title.startsWith(`${videoCode}｜`) || s.title.startsWith(`${videoCode}-`)
          ? s.title
          : `${videoCode}｜${s.title}`;
      const angleType = SCRIPT_ANGLES.has(s.angleType) ? s.angleType : '①结构平移版';
      const difficulty = SCRIPT_DIFFICULTIES.has(s.difficulty)
        ? s.difficulty
        : '🟢入门（不露脸·单人手机可拍）';

      return {
        record: {
          脚本编号与标题: safeTitle.slice(0, 90),
          版本切口类型: angleType,
          拍摄难度与出镜: difficulty,
          '本版策略（保爆点+修不足）': stripBannedWords(s.strategy || ''),
          首帧花字与发布简介话题: stripBannedWords(s.hookAndCaption || ''),
          骨架6段完整分镜脚本: stripBannedWords(s.fullStoryboard || ''),
          场地机位与道具清单: stripBannedWords(s.locationAndProps || ''),
        },
      };
    });

    await callBitableWriteWithRetry<unknown>(
      CAPABILITY_IDS.scripts,
      'batchAddRecords',
      {
        clientToken: generateUuidV4(),
        records: validScripts,
      },
      '03表仿写脚本写入',
    );
    scriptCount = validScripts.length;
  }

  return { assetCount, scriptCount };
}

type StreamChunkRecord = Record<string, unknown>;

function isAsyncIterable(value: unknown): value is AsyncIterable<StreamChunkRecord> {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { [Symbol.asyncIterator]?: unknown };
  return typeof candidate[Symbol.asyncIterator] === 'function';
}

function normalizeStream(resultOrStream: unknown): AsyncIterable<StreamChunkRecord> {
  if (isAsyncIterable(resultOrStream)) {
    return resultOrStream;
  }
  if (
    resultOrStream &&
    typeof resultOrStream === 'object' &&
    'output' in (resultOrStream as StreamChunkRecord) &&
    isAsyncIterable((resultOrStream as StreamChunkRecord).output)
  ) {
    return (resultOrStream as StreamChunkRecord).output as AsyncIterable<StreamChunkRecord>;
  }
  throw new Error('AI 流式响应格式异常，请稍后重试');
}

function readFirstStringField(chunk: StreamChunkRecord, keys: string[]): string {
  for (const key of keys) {
    const val = chunk[key];
    if (typeof val === 'string') return val;
  }
  return '';
}

function parseJsonFromAiOutput<T>(rawText: string): T {
  let cleaned = rawText.trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(cleaned) as T;
}

export async function callAiStreamJson<T>(
  capabilityId: string,
  params: Record<string, unknown>,
  onTextUpdate?: (accumulatedText: string) => void,
): Promise<T> {
  const streamResult = capabilityClient
    .load(capabilityId)
    .callStream<StreamChunkRecord>('textGenerate', params);

  const stream = normalizeStream(streamResult);
  let fullText = '';

  for await (const chunk of stream) {
    const delta = readFirstStringField(chunk, ['content', 'response']);
    if (delta) {
      fullText += delta;
      if (onTextUpdate) {
        onTextUpdate(fullText);
      }
    }
  }

  return parseJsonFromAiOutput<T>(fullText);
}

export async function createTaskRecord(fields: Record<string, unknown>): Promise<string> {
  const clientToken = generateUuidV4();
  const res = await callBitableWriteWithRetry<BitableBatchAddResult>(
    CAPABILITY_IDS.tasks,
    'batchAddRecords',
    {
      clientToken,
      records: [{ record: fields }],
    },
    '04 仿写内容统计表新增记录',
  );
  return res?.records?.[0]?.id ?? '';
}

export async function updateTaskRecord(
  recordId: string,
  fields: Record<string, unknown>,
): Promise<void> {
  await callBitableWriteWithRetry<unknown>(
    CAPABILITY_IDS.tasks,
    'batchUpdateRecords',
    {
      records: [{ id: recordId, record: fields }],
    },
    '04 仿写内容统计表数据回填',
  );
}

export async function createStrategyRecord(fields: Record<string, unknown>): Promise<string> {
  const clientToken = generateUuidV4();
  const res = await callBitableWriteWithRetry<BitableBatchAddResult>(
    CAPABILITY_IDS.strategies,
    'batchAddRecords',
    {
      clientToken,
      records: [{ record: fields }],
    },
    '06表同款汇总策略保存',
  );
  return res?.records?.[0]?.id ?? '';
}

export async function runModeBOrBriefAI(
  params: {
    mode: 'mode_b_strategy' | 'creator_brief' | 'script_copilot';
    productInfo: string;
    videosContext: string;
    externalReviews: string;
  },
  onTextUpdate?: (acc: string) => void,
): Promise<ModeBBriefOutput> {
  return callAiStreamJson<ModeBBriefOutput>(
    'tk-ai-modeb-brief',
    {
      mode: params.mode,
      product_info: params.productInfo,
      videos_context: params.videosContext,
      external_reviews: params.externalReviews.trim() || '无外部粘贴评价，基于已选竞品视频实证拆解',
    },
    onTextUpdate,
  );
}

export async function runIncrementalVocRefresh(
  params: {
    videoTitle: string;
    transcript: string;
    mergedComments: string;
  },
  onTextUpdate?: (acc: string) => void,
): Promise<{
  vocAudienceText: string;
  vocPainPointsText: string;
  painPointFissionText: string;
}> {
  return callAiStreamJson<{
    vocAudienceText: string;
    vocPainPointsText: string;
    painPointFissionText: string;
  }>(
    'tk-ai-video-breakdown',
    {
      video_info: `[MODE:VOC_ONLY]\n标题与归属：${params.videoTitle}\n（仅增量重算受众画像、痛点VOC与多维裂变 3 字段）`,
      transcript: params.transcript || '（以现有口播及评论为准）',
      comments: params.mergedComments,
    },
    onTextUpdate,
  );
}

export async function runScriptCopilotAI(
  params: {
    videoInfo: string;
    originalScript: ScriptRecord;
    instruction: string;
  },
  onTextUpdate?: (acc: string) => void,
): Promise<{
  summaryNote: string;
  strategyAndProps: string;
  hookAndCaption: string;
  fullStoryboard: string;
}> {
  const out = await runModeBOrBriefAI(
    {
      mode: 'script_copilot',
      productInfo: `${params.videoInfo}｜原脚本：${params.originalScript.title}（${params.originalScript.angleType}）`,
      videosContext: [
        `原版策略：${params.originalScript.strategy}`,
        `原版花字与简介：\n${params.originalScript.hookAndCaption}`,
        `原版分镜脚本：\n${params.originalScript.fullStoryboard}`,
        `原版场地机位道具：\n${params.originalScript.locationAndProps}`,
      ].join('\n\n'),
      externalReviews: params.instruction,
    },
    onTextUpdate,
  );
  return {
    summaryNote: out.crossSourceInsights || '',
    strategyAndProps: out.p0FixesSummary || '',
    hookAndCaption: out.creatorBrief || '',
    fullStoryboard: out.productFissionBank || '',
  };
}

export async function createSingleScriptRecord(
  script: AiScriptDraft,
  sourceVideoId?: string,
): Promise<string> {
  const angleType = SCRIPT_ANGLES.has(script.angleType) ? script.angleType : '①结构平移版';
  const difficulty = SCRIPT_DIFFICULTIES.has(script.difficulty)
    ? script.difficulty
    : '🟢入门（不露脸·单人手机可拍）';
  const rec: Record<string, unknown> = {
    脚本编号与标题: script.title.slice(0, 90),
    版本切口类型: angleType,
    拍摄难度与出镜: difficulty,
    '本版策略（保爆点+修不足）': stripBannedWords(script.strategy || ''),
    首帧花字与发布简介话题: stripBannedWords(script.hookAndCaption || ''),
    骨架6段完整分镜脚本: stripBannedWords(script.fullStoryboard || ''),
    场地机位与道具清单: stripBannedWords(script.locationAndProps || ''),
  };
  if (sourceVideoId) {
    rec['来源竞品视频'] = [{ id: sourceVideoId }];
  }
  const res = await callBitableWriteWithRetry<BitableBatchAddResult>(
    CAPABILITY_IDS.scripts,
    'batchAddRecords',
    {
      clientToken: generateUuidV4(),
      records: [{ record: rec }],
    },
    '03表微调新脚本入库',
  );
  return res?.records?.[0]?.id ?? '';
}

export async function dispatchFeishuCard(
  payload: DispatchFeishuRequest,
): Promise<DispatchFeishuResponse> {
  const response = await axiosForBackend<DispatchFeishuResponse>({
    url: '/api/ingest/dispatch-feishu',
    method: 'POST',
    data: payload,
  });
  return response.data;
}
