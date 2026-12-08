/* 前后端共享的 TK 视频拆解看板类型定义 */

export type WorkbenchZone =
  | 'overview'
  | 'stage1'
  | 'stage2'
  | 'stage3'
  | 'stage4'
  | 'stage5'
  | 'assets';

export type RoleMode = 'shoot' | 'strategy' | 'horserace';

export const PRODUCT_CATEGORIES = [
  '赤足鞋',
  '厨师鞋',
  '勃肯鞋',
  '冬季雪地靴',
  '夏季拖鞋',
  '人字拖',
  '其他/跨品类',
] as const;

export const EXTRA_GENERAL_PAIN_TAGS = [
  '通用痛点/刚需人群',
  '送礼/代买场景',
  '颜值/外观顾虑',
  '尺码/规格纠结',
  '耐用/材质疑虑',
  '性价比/促销触发',
  '高阶对比测评',
] as const;

export const PRECHECK_OPTIONS = [
  '①无美区医疗/绝对违规词',
  '②声画与挂车商品一致',
  '③商用音乐白名单',
  '④尺码与左下角指路清晰',
] as const;

export const DRIVER_AXIS_OPTIONS = [
  '痛点直击',
  '人群场景',
  '机制效果',
  '新奇反差',
  '情绪向往',
  '信任促单',
] as const;

export const CONTENT_FORMAT_OPTIONS = [
  '产品展演',
  '情景实操',
  '评图拆解',
  '真人口播',
  '实景幕后',
  '剧情访谈',
  '图文轮播',
] as const;

export const VISUAL_HOOK_OPTIONS = [
  '痛点特写',
  '对比实测',
  '极限拆测',
  '质感堆叠',
  '反常奇观',
  '情绪吸睛',
] as const;

export const LIFECYCLE_OPTIONS = [
  '🟢T1放量英雄',
  '🟡T2探索测试',
  '🔴T3衰减淘汰',
  '⚪未投流',
] as const;

export const TASK_STATUS_OPTIONS = [
  '⚪待领单',
  '🔵拍摄中',
  '🟣剪辑中',
  '🟡待审核/修改',
  '🟢已发布',
  '🔴已作废',
] as const;

export const PHOTOGRAPHER_OPTIONS = [
  '待分配',
  '摄影师A',
  '摄影师B',
  '摄影师C',
  '摄影师D',
] as const;

export const TASK_RATING_OPTIONS = [
  '🔥爆款（≥10万播放）',
  '✅起量（1万–10万播放）',
  '🟡常规（1千–1万播放）',
  '⚠️未起量（<1千播放）',
  '⏳待回填数据',
] as const;

export const CONTENT_DIRECTION_OPTIONS = [
  '翻拍',
  '裂变改版',
  '混剪复用',
  '原创实测',
] as const;

export const DEVICE_PRESETS = [
  '手机一',
  '手机二',
  '手机三',
  '主拍机',
] as const;

export const DAY2_RED_THRESHOLDS = {
  engagement: 1,
  ctr: 3,
  ctor: 2,
} as const;

export const BOARD_MODULE_KEYS = [
  'summary',
  'keyframes',
  'skeleton',
  'issuesAndComments',
  'voc',
  'fission',
  'scripts',
  'assets',
  'tasks',
] as const;

export type BoardModuleKey = (typeof BOARD_MODULE_KEYS)[number];

export interface BoardModuleMeta {
  key: BoardModuleKey;
  order: string;
  label: string;
  shortLabel: string;
  description: string;
}

export const BOARD_MODULES: readonly BoardModuleMeta[] = [
  {
    key: 'summary',
    order: '①',
    label: '4T 四力结论速览与一句话爆量公式',
    shortLabel: '4T结论速览',
    description: '一句看懂爆量视觉锤与 4T 四力精简诊断（不与骨架6段重复）',
  },
  {
    key: 'keyframes',
    order: '②',
    label: '原片关键帧画廊',
    shortLabel: '关键帧',
    description: '原片实拍构图、首帧视觉锤与景别参考截图',
  },
  {
    key: 'skeleton',
    order: '③',
    label: '骨架6段拆解（6栏口播/画面分栏）',
    shortLabel: '骨架6段',
    description: '口播与画面独立成栏，按开场到CTA 6段逐帧对照爆因、短板与改拍动作',
  },
  {
    key: 'issuesAndComments',
    order: '④',
    label: '核心不足必改清单 & 评论原声',
    shortLabel: '避坑与原声',
    description: '表格化竞品翻车点必改清单 + 评论区高价值原声依据',
  },
  {
    key: 'voc',
    order: '⑤',
    label: '受众画像与痛点/痒点/爽点（VOC科学洞察 v2.0）',
    shortLabel: '受众与痛点VOC',
    description: '6列受众（CEP×5角色×5A×旧替代）+ 5列JTBD四力优先级 + 4列L1–L4底层消费洞察',
  },
  {
    key: 'fission',
    order: '⑥',
    label: '核心痛点三维裂变（6驱×7载×6锤）',
    shortLabel: '痛点6驱裂变',
    description: '锁定核心母痛点，按6大购买驱动轴×7种内容载体×6类视觉锤动态裂变',
  },
  {
    key: 'scripts',
    order: '⑦',
    label: '仿写拍摄脚本（03表）',
    shortLabel: '仿写脚本',
    description: '首帧花字与简介置顶，配 5–6 版完整骨架 6 段分镜脚本',
  },
  {
    key: 'assets',
    order: '⑧',
    label: '沉淀的爆点元素（02表）',
    shortLabel: '爆点资产',
    description: '可长期复用的前3秒钩子、金句、S级镜头与CTA模板',
  },
  {
    key: 'tasks',
    order: '⑨',
    label: '摄影师分发与成片数据（04表）',
    shortLabel: '分发与成片',
    description: '脚本领单状态、负责摄影师、新视频播放与互动率追踪',
  },
] as const;

export interface BoardPreset {
  id: string;
  label: string;
  description: string;
  modules: readonly BoardModuleKey[];
}

export const BOARD_PRESETS: readonly BoardPreset[] = [
  {
    id: 'beginner',
    label: '新人极简模式',
    description: '4T速览 + 关键帧 + 骨架6段 + 避坑清单 + 仿写脚本',
    modules: ['summary', 'keyframes', 'skeleton', 'issuesAndComments', 'scripts'],
  },
  {
    id: 'director',
    label: '编导深度拆解',
    description: '6栏骨架避坑、VOC洞察、痛点裂变与爆点沉淀全量视图',
    modules: ['summary', 'keyframes', 'skeleton', 'issuesAndComments', 'voc', 'fission', 'assets'],
  },
  {
    id: 'shooter',
    label: '摄影领拍交片',
    description: '关键帧参考 + 仿写脚本 + 分发统计',
    modules: ['keyframes', 'scripts', 'tasks'],
  },
  {
    id: 'all',
    label: '全部展开',
    description: '展示全部 9 个分析与执行模块',
    modules: BOARD_MODULE_KEYS,
  },
] as const;

export interface AttachmentItem {
  name: string;
  url: string;
  token?: string;
}

export interface VideoRecord {
  id: string;
  title: string;
  videoCode: string;
  authorHandle: string;
  videoId: string;
  productCategory: string;
  productSpu: string;
  isDraftOnly: boolean;
  archiveStatus: string;
  sourceUrl: string;
  coverUrl: string;
  publishDate: string;
  publishTimestamp: number;
  playCount: number;
  playMetricsLabel: string;
  formatTags: string[];
  metricsAndStrategy: string;
  summaryText: string;
  vocAudienceText: string;
  vocPainPointsText: string;
  painPointFissionText: string;
  skeletonText: string;
  issuesText: string;
  commentsText: string;
  keyframes: AttachmentItem[];
  linkedAssetIds: string[];
  linkedScriptIds: string[];
  linkedTaskIds: string[];
}

export interface AssetRecord {
  id: string;
  name: string;
  category: string;
  methodologyTags: string[];
  targetPainTags: string[];
  originalSnippet: string;
  whyViral: string;
  reusableTemplate: string;
  referenceImages: AttachmentItem[];
  sourceVideoIds: string[];
  sourceVideoText: string;
}

export interface ScriptRecord {
  id: string;
  title: string;
  angleType: string;
  difficulty: string;
  strategy: string;
  hookAndCaption: string;
  fullStoryboard: string;
  locationAndProps: string;
  sourceVideoIds: string[];
  sourceVideoText: string;
}

export interface TaskRecord {
  id: string;
  taskTitle: string;
  remakeTitle: string;
  productCategory: string;
  productSpu: string;
  photographer: string;
  status: string;
  deadline: string;
  publishDate: string;
  newVideoUrl: string;
  playCount: number;
  likes: number;
  comments: number;
  saves: number;
  shares: number;
  engagementRate: string;
  rating: string;
  reviewNote: string;
  driverAxis: string;
  contentFormat: string;
  visualHook: string;
  retention3s: number;
  ctr: number;
  orders: number;
  gmv: number;
  adSpend: number;
  roas: number;
  returnRate: number;
  lifecycle: string;
  precheckItems: string[];
  publishAccount: string;
  nextExperimentCard: string;
  contentDirection: string;
  folderName: string;
  videoId: string;
  author: string;
  coverAttachments: AttachmentItem[];
  coverImageUrl: string;
  day2EngagementRate: number;
  ctor: number;
  scriptIds: string[];
  scriptText: string;
  sourceVideoIds: string[];
  sourceVideoText: string;
}

export interface StrategyRecord {
  id: string;
  strategyName: string;
  productCategory: string;
  productSpu: string;
  linkedVideoCodes: string;
  externalSourcesSummary: string;
  crossSourceInsights: string;
  p0FixesSummary: string;
  productFissionBank: string;
  creatorBrief: string;
  updatedDate: string;
}

export interface CleanedCommentRow {
  id: string;
  likes: string;
  likesNum: number;
  speaker: string;
  enText: string;
  zhText: string;
  signalType: string;
  filterReason?: string;
}

export interface CommentCleaningResult {
  rawCount: number;
  keptCount: number;
  filteredCount: number;
  noiseRatio: number;
  intentStatsLine?: string;
  keptRows: CleanedCommentRow[];
  filteredRows: CleanedCommentRow[];
  footerNote: string;
}

export interface ModeBBriefOutput {
  crossSourceInsights: string;
  p0FixesSummary: string;
  productFissionBank: string;
  creatorBrief: string;
}

export interface BoardDataset {
  videos: VideoRecord[];
  assets: AssetRecord[];
  scripts: ScriptRecord[];
  tasks: TaskRecord[];
  strategies: StrategyRecord[];
  syncedAt: string;
  warnings?: string[];
}

export interface IngestVideoRequest {
  url: string;
}

export interface IngestVideoResponse {
  ok: boolean;
  recordId?: string;
  videoCode?: string;
  title?: string;
  commentCount?: number;
  source?: string;
  message: string;
}

export interface PreviewVideoResponse {
  ok: boolean;
  videoCode: string;
  title: string;
  authorHandle: string;
  videoId: string;
  sourceUrl: string;
  publishTs: number;
  publishDate: string;
  durationSec: number;
  musicTitle: string;
  playCount: number;
  diggCount: number;
  commentTotal: number;
  collectCount: number;
  shareCount: number;
  engagementRate: string;
  playMetricsColValue: string;
  metricsSummary: string;
  rawCaption: string;
  commentsMarkdown: string;
  scrapedCommentsCount: number;
  coverUrl?: string;
  sourceLabel: string;
  fetchWarning?: string;
}

export interface AiBreakdownOutput {
  summaryText: string;
  skeletonText: string;
  issuesText: string;
  vocAudienceText: string;
  vocPainPointsText: string;
  painPointFissionText: string;
}

export interface AiAssetDraft {
  name: string;
  category: string;
  methodologyTag: string;
  targetPainTags: string[];
  originalSnippet: string;
  whyViral: string;
  reusableTemplate: string;
}

export interface AiScriptDraft {
  title: string;
  angleType: string;
  difficulty: string;
  strategy: string;
  hookAndCaption: string;
  fullStoryboard: string;
  locationAndProps: string;
}

export interface AiAssetsScriptsOutput {
  assets: AiAssetDraft[];
  scripts: AiScriptDraft[];
}

export interface OrcaStatusResponse {
  ok: boolean;
  webhookConfigured: boolean;
}

export interface TriggerOrcaRequest {
  recordId: string;
  videoCode: string;
  sourceUrl: string;
  title: string;
  extraTranscript?: string;
  extraComments?: string;
  mode?: 'full' | 'voc_only';
}

export interface TriggerOrcaResponse {
  ok: boolean;
  triggered: boolean;
  mode: 'webhook' | 'unconfigured' | 'failed';
  message: string;
}

export interface DispatchFeishuRequest {
  taskTitle: string;
  photographer: string;
  spu: string;
  folderName: string;
  scriptTitle: string;
  hookText: string;
  boardUrl?: string;
  chatId?: string;
}

export interface DispatchFeishuResponse {
  ok: boolean;
  mode: 'feishu_im' | 'base_workflow_fallback';
  message: string;
}

export type SeedanceModelId =
  | 'doubao-seedance-2-0-mini-260615'
  | 'doubao-seedance-2-0-fast-260128'
  | 'doubao-seedance-2-5-flash-261115';

export type AiVideoDurationSec = 8 | 10 | 12 | 15;
export type AiVideoResolution = '480p' | '720p';
export type AiVideoSoundMode = 'silent' | 'bgm' | 'voiceover';

export interface AiSpuAsset {
  id: string;
  skuTier: string;
  title: string;
  imageUrls: string[];
  notes: string;
  updatedAt: string;
}

export interface AiVideoShotAttempt {
  attemptId: string;
  taskId: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  model: SeedanceModelId;
  resolution: AiVideoResolution;
  videoUrl: string;
  errorMsg?: string;
  createdAt: string;
}

export interface AiVideoShot {
  shotIndex: number;
  stageLabel: string;
  actionZh: string;
  promptEn: string;
  promptZh: string;
  subtitleEn: string;
  subtitleZh: string;
  productImageIndices: number[];
  startFrame: number;
  keepFrames: number;
  isTrial: boolean;
  approved: boolean;
  selectedVideoUrl: string;
  attempts: AiVideoShotAttempt[];
}

export interface AiVideoQuote {
  quoteId: string;
  mode: 'trial' | 'remaining' | 'retake';
  shotIndices: number[];
  model: SeedanceModelId;
  resolution: AiVideoResolution;
  secondsPerShot: number;
  totalSeconds: number;
  unitPricePerSec: number;
  estimatedRmb: number;
  expiresAt: string;
}

export interface AiVideoJob {
  id: string;
  jobTitle: string;
  sourceVideoId: string;
  sourceScriptId: string;
  videoCode: string;
  skuTier: string;
  targetDurationSec: AiVideoDurationSec;
  model: SeedanceModelId;
  resolution: AiVideoResolution;
  soundMode: AiVideoSoundMode;
  status: 'draft' | 'trial_running' | 'trial_ready' | 'shots_running' | 'ready_to_export' | 'exported' | 'failed';
  productImages: string[];
  shots: AiVideoShot[];
  activeQuote: AiVideoQuote | null;
  feishu07RecordId: string;
  srtContent: string;
  captionText: string;
  totalEstimatedRmb: number;
  createdAt: string;
  updatedAt: string;
}

export interface AiVideoHealthResponse {
  ok: boolean;
  arkConfigured: boolean;
  arkReachable: boolean;
  storageMode: 'postgres' | 'memory_fallback';
  message: string;
}

export interface CompileAiVideoJobRequest {
  sourceVideoId?: string;
  sourceScriptId?: string;
  videoCode: string;
  scriptTitle: string;
  strategy: string;
  hookAndCaption: string;
  fullStoryboard: string;
  locationAndProps: string;
  skuTier: string;
  targetDurationSec?: AiVideoDurationSec;
  model?: SeedanceModelId;
  resolution?: AiVideoResolution;
  productImages: string[];
  revisionNote?: string;
}




