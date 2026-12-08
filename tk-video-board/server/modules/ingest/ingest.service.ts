import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { CapabilityService } from '@lark-apaas/fullstack-nestjs-core';
import { getLarkClient } from '../../common/lark-openapi';
import type {
  DispatchFeishuRequest,
  DispatchFeishuResponse,
  IngestVideoResponse,
  OrcaStatusResponse,
  PreviewVideoResponse,
  TriggerOrcaRequest,
  TriggerOrcaResponse,
} from '@shared/api.interface';

interface BitableSearchRow {
  id: string;
  record: Record<string, unknown>;
}

interface BitableSearchResult {
  records?: BitableSearchRow[];
  hasMore?: boolean;
  pageToken?: string;
}

interface BitableBatchAddResult {
  records?: Array<{ id?: string; record?: Record<string, unknown> }>;
}

interface TikwmAuthor {
  unique_id?: string;
  nickname?: string;
}

interface TikwmMusicInfo {
  title?: string;
  author?: string;
}

interface TikwmVideoData {
  id?: string;
  title?: string;
  duration?: number;
  create_time?: number;
  cover?: string;
  origin_cover?: string;
  play_count?: number;
  digg_count?: number;
  comment_count?: number;
  collect_count?: number;
  share_count?: number;
  author?: TikwmAuthor;
  music_info?: TikwmMusicInfo;
}

interface TikwmVideoApiResponse {
  code?: number;
  msg?: string;
  data?: TikwmVideoData;
}

interface TikwmCommentItem {
  text?: string;
  digg_count?: number;
  user?: {
    unique_id?: string;
    nickname?: string;
  };
}

interface TikwmCommentApiResponse {
  code?: number;
  msg?: string;
  data?: {
    comments?: TikwmCommentItem[];
  };
}

const CAPABILITY_VIDEO_ID = 'tk_bitable_01_videos';

function extractPlainText(val: unknown): string {
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'object' && val !== null && 'text' in val) {
    const t = (val as { text?: unknown }).text;
    return typeof t === 'string' ? t.trim() : '';
  }
  return '';
}

function sanitizeCellPipe(text: string): string {
  return text.replace(/\|/g, '｜').replace(/\r?\n/g, ' ').trim();
}

function formatDateYmd(tsMs: number): string {
  const d = new Date(tsMs);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function extractVideoIdFromUrl(url: string): string {
  const tikMatch = url.match(/\/video\/(\d+)/);
  if (tikMatch) return tikMatch[1];
  const anyNum = url.match(/(\d{10,22})/);
  return anyNum ? anyNum[1] : '';
}

function extractHandleFromUrl(url: string): string {
  const m = url.match(/\/(@[a-zA-Z0-9_.]+)/);
  return m ? m[1] : '';
}

function normalizeWebhookUrl(raw: string | undefined): string {
  return (raw ?? '')
    .trim()
    .replace(/^[<"'`]+|[>"'`]+$/g, '')
    .trim();
}

const CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

interface TikTokOembedResponse {
  title?: string;
  author_name?: string;
  author_unique_id?: string;
}

interface TikTokWebCommentResponse {
  comments?: Array<{
    text?: string;
    digg_count?: number;
    user?: { unique_id?: string; nickname?: string };
  }>;
  total?: number;
}

@Injectable()
export class IngestService {
  private readonly logger = new Logger(IngestService.name);

  constructor(
    @Inject(CapabilityService)
    private readonly capabilityService: CapabilityService,
  ) {}

  getOrcaStatus(): OrcaStatusResponse {
    const webhookUrl = normalizeWebhookUrl(process.env.ORCA_WEBHOOK_URL);
    return {
      ok: true,
      webhookConfigured: /^https?:\/\//i.test(webhookUrl),
    };
  }

  async quickBuildMeta(rawUrl: string): Promise<PreviewVideoResponse> {
    const cleanUrl = rawUrl.trim();
    if (!/^https?:\/\/[^\s]+$/i.test(cleanUrl)) {
      throw new BadRequestException('请输入有效的 http(s) 短视频链接');
    }

    const isTikTok = /tiktok\.com/i.test(cleanUrl);
    const isYouTube = /youtube\.com|youtu\.be/i.test(cleanUrl);
    const prefetchTikwm = async (): Promise<TikwmVideoData | null> => {
      if (!isTikTok) return null;
      try {
        const resp = await fetch('https://www.tikwm.com/api/', {
          method: 'POST',
          headers: {
            'User-Agent': CHROME_UA,
            Accept: 'application/json, text/plain, */*',
            'Content-Type': 'application/x-www-form-urlencoded',
            Origin: 'https://www.tikwm.com',
            Referer: 'https://www.tikwm.com/',
          },
          body: new URLSearchParams({ url: cleanUrl }).toString(),
          signal: AbortSignal.timeout(2500),
        });
        if (!resp.ok) return null;
        const json = (await resp.json()) as TikwmVideoApiResponse;
        return json.code === 0 && json.data ? json.data : null;
      } catch {
        return null;
      }
    };

    const prefetchYoutubeOembed = async (): Promise<{
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    } | null> => {
      if (!isYouTube) return null;
      try {
        const resp = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(cleanUrl)}&format=json`,
          { signal: AbortSignal.timeout(2500) },
        );
        if (!resp.ok) return null;
        return (await resp.json()) as {
          title?: string;
          author_name?: string;
          thumbnail_url?: string;
        };
      } catch {
        return null;
      }
    };

    const [nextCode, fastData, ytMeta] = await Promise.all([
      this.computeNextVideoCode(),
      prefetchTikwm(),
      prefetchYoutubeOembed(),
    ]);

    const urlHandle = extractHandleFromUrl(cleanUrl);
    const videoId = (fastData?.id || extractVideoIdFromUrl(cleanUrl)).trim();
    const publishTs =
      typeof fastData?.create_time === 'number' && fastData.create_time > 0
        ? fastData.create_time * 1000
        : Date.now();
    const publishDate = formatDateYmd(publishTs);
    const todayStr = formatDateYmd(Date.now());
    const rawAuthor = (fastData?.author?.unique_id || ytMeta?.author_name || '').trim();
    const authorHandle = rawAuthor
      ? rawAuthor.startsWith('@')
        ? rawAuthor
        : `@${rawAuthor}`
      : urlHandle || '@待抓取账号';

    const rawCaption = (fastData?.title || ytMeta?.title || '').trim();
    const cleanedCaption = rawCaption.replace(/#\S+/g, '').replace(/\s+/g, ' ').trim();
    const playCount = fastData?.play_count ?? 0;
    const diggCount = fastData?.digg_count ?? 0;
    const commentTotal = fastData?.comment_count ?? 0;
    const collectCount = fastData?.collect_count ?? 0;
    const shareCount = fastData?.share_count ?? 0;
    const totalEngagement = diggCount + commentTotal + collectCount + shareCount;
    const engagementRate =
      playCount > 0 ? `${((totalEngagement / playCount) * 100).toFixed(2)}%` : '0.00%';
    const coverUrlCandidate = fastData?.cover || fastData?.origin_cover || ytMeta?.thumbnail_url || '';
    const coverUrl = coverUrlCandidate.startsWith('http') ? coverUrlCandidate.trim() : undefined;

    const fullTitle = cleanedCaption
      ? `${nextCode}｜${authorHandle} ${cleanedCaption.slice(0, 28)} / Pending Orca Breakdown`
      : `${nextCode}｜${authorHandle} 待本机 Orca 多模态拆解 / Pending Orca Breakdown`;

    const playMetricsColValue =
      playCount > 0
        ? `播放 ${playCount.toLocaleString('en-US')}｜互动 ${totalEngagement.toLocaleString('en-US')}（赞${diggCount.toLocaleString('en-US')}/评${commentTotal.toLocaleString('en-US')}/藏${collectCount.toLocaleString('en-US')}/转${shareCount.toLocaleString('en-US')}）｜互动率 ${engagementRate}`
        : `⚡ Orca 本机正在全量采集真实播放/互动与评论（${todayStr} 入队）`;

    const metricsSummary =
      playCount > 0
        ? `${diggCount.toLocaleString('en-US')} 赞 / ${commentTotal.toLocaleString('en-US')} 评 / ${collectCount.toLocaleString('en-US')} 藏 / ${shareCount.toLocaleString('en-US')} 转 / 互动率 ${engagementRate}（${todayStr} 极速预拉）｜借鉴策略：【本机 Orca 多模态 AI 拆解中】`
        : `⚡ Orca 本机极速采集中（${todayStr} 入队）｜借鉴策略：【本机 Orca 多模态 AI 拆解中】`;

    return {
      ok: true,
      videoCode: nextCode,
      title: fullTitle.slice(0, 120),
      authorHandle,
      videoId,
      sourceUrl: cleanUrl,
      publishTs,
      publishDate,
      durationSec: fastData?.duration ?? 0,
      musicTitle: fastData?.music_info?.title || '',
      playCount,
      diggCount,
      commentTotal,
      collectCount,
      shareCount,
      engagementRate,
      playMetricsColValue,
      metricsSummary,
      rawCaption,
      coverUrl,
      commentsMarkdown: '⚡ 正在由管理员本机 Orca 并发采集高赞评论与回复，预计 20–35 秒自动点亮...',
      scrapedCommentsCount: 0,
      sourceLabel: fastData ? '秒级预拉真实元数据+Orca并发队列' : '秒级直入 Orca 队列',
    };
  }

  async triggerOrcaWebhook(payload: TriggerOrcaRequest): Promise<TriggerOrcaResponse> {
    const recordId = (payload.recordId ?? '').trim();
    const sourceUrl = (payload.sourceUrl ?? '').trim();
    if (!recordId || !/^https?:\/\/[^\s]+$/i.test(sourceUrl)) {
      throw new BadRequestException('缺少有效的 recordId 或短视频链接');
    }

    const webhookUrl = normalizeWebhookUrl(process.env.ORCA_WEBHOOK_URL);
    if (!/^https?:\/\//i.test(webhookUrl)) {
      return {
        ok: true,
        triggered: false,
        mode: 'unconfigured',
        message:
          '已写入 01 表待拆解队列，但妙搭线上尚未配置 ORCA_WEBHOOK_URL 环境变量，请联系管理员在妙搭控制台填入 Orca Webhook URL。',
      };
    }

    const requestBody = JSON.stringify({
      recordId,
      videoCode: (payload.videoCode ?? '').trim(),
      sourceUrl,
      title: (payload.title ?? '').trim(),
      extraTranscript: (payload.extraTranscript ?? '').trim(),
      extraComments: (payload.extraComments ?? '').trim(),
      mode: payload.mode || 'full',
      queuedAt: new Date().toISOString(),
    });

    const retryDelays = [0, 1200, 2500];
    const timeouts = [8000, 10000, 12000];
    let lastStatus = 0;
    let lastError = 'unknown';

    for (let attempt = 0; attempt < retryDelays.length; attempt += 1) {
      if (retryDelays[attempt] > 0) {
        await new Promise((r) => setTimeout(r, retryDelays[attempt]));
      }
      try {
        const resp = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: requestBody,
          signal: AbortSignal.timeout(timeouts[attempt]),
        });
        if (resp.ok) {
          return {
            ok: true,
            triggered: true,
            mode: 'webhook',
            message:
              '已自动启动本机混合高速拆解引擎（无需手动唤醒）！约 35–45 秒点亮首屏，2.5–3 分钟全量归档并自动刷新。',
          };
        }
        lastStatus = resp.status;
        this.logger.warn(
          `Orca Webhook 第 ${attempt + 1} 次触发返回 HTTP ${resp.status} (recordId=${recordId})`,
        );
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'unknown';
        this.logger.warn(
          `Orca Webhook 第 ${attempt + 1} 次请求异常 (recordId=${recordId}): ${lastError}`,
        );
      }
    }

    return {
      ok: true,
      triggered: false,
      mode: 'failed',
      message: lastStatus
        ? `已入队，自动唤醒连续重试 3 次返回 HTTP ${lastStatus}；系统后台巡检将自动补拆，请确认本机 Orca 运行中。`
        : `已入队，自动唤醒连续重试 3 次超时（${lastError}）；系统后台巡检将自动补拆，请确认本机 Orca 运行中。`,
    };
  }

  async previewShortVideo(rawUrl: string): Promise<PreviewVideoResponse> {
    const cleanUrl = rawUrl.trim();
    if (!/^https?:\/\/[^\s]+$/i.test(cleanUrl)) {
      throw new BadRequestException('请输入有效的 http(s) 短视频链接');
    }

    const nextCode = await this.computeNextVideoCode();
    const isTikTok = /tiktok\.com/i.test(cleanUrl);
    const urlHandle = extractHandleFromUrl(cleanUrl);
    let videoId = extractVideoIdFromUrl(cleanUrl);

    let titleSummary = '短视频新收录';
    let authorHandle = urlHandle;
    let publishTs = Date.now();
    let durationSec = 0;
    let musicTitle = '';
    let playCount = 0;
    let diggCount = 0;
    let commentTotal = 0;
    let collectCount = 0;
    let shareCount = 0;
    let rawCaption = '';
    let commentsMarkdown = '';
    let sourceLabel = '网页元数据抓取';
    let scrapedCommentsCount = 0;
    let fetchWarning = '';

    if (isTikTok) {
      const tikResult = await this.fetchTikTokMultiRoute(cleanUrl, videoId);
      if (tikResult.ok) {
        sourceLabel = tikResult.sourceLabel;
        titleSummary = tikResult.titleSummary || titleSummary;
        authorHandle = tikResult.authorHandle
          ? `@${tikResult.authorHandle.replace(/^@/, '')}`
          : urlHandle;
        if (tikResult.videoId) videoId = tikResult.videoId;
        publishTs = tikResult.publishTs;
        durationSec = tikResult.durationSec;
        musicTitle = tikResult.musicTitle;
        playCount = tikResult.playCount;
        diggCount = tikResult.diggCount;
        commentTotal = tikResult.commentTotal;
        collectCount = tikResult.collectCount;
        shareCount = tikResult.shareCount;
        rawCaption = tikResult.rawCaption;
        commentsMarkdown = tikResult.commentsMarkdown;
        scrapedCommentsCount = tikResult.scrapedCommentsCount;
        if (tikResult.partialNote) {
          fetchWarning = tikResult.partialNote;
        }
      } else {
        const htmlMeta = await this.fetchHtmlMetaFallback(cleanUrl);
        titleSummary = htmlMeta.title || 'TikTok 视频（需补充标题）';
        rawCaption = htmlMeta.description || '';
        fetchWarning = `自动抓取提示：云端境外网络受限或接口返回异常（${tikResult.errorMsg}）。已先保留序号与原视频账号，可手动补充下方口播/评论后一键 AI 拆解，或使用本机技能包全量抓取入表。`;
        commentsMarkdown = `⚠️ ${fetchWarning}`;
      }
    } else {
      const htmlMeta = await this.fetchHtmlMetaFallback(cleanUrl);
      titleSummary = htmlMeta.title || '多平台短视频收录';
      rawCaption = htmlMeta.description || '';
      fetchWarning = '非 TikTok 链接暂不支持免登录全自动评论拉取，请在下方补充口播/简介/评论要点后一键 AI 拆解，或使用本机技能包提取。';
      commentsMarkdown = htmlMeta.description
        ? `网页摘要：${htmlMeta.description}`
        : fetchWarning;
    }

    const fullTitle = authorHandle
      ? `${nextCode}｜${authorHandle} ${titleSummary}`
      : `${nextCode}｜${titleSummary}`;

    const totalEngagement = diggCount + commentTotal + collectCount + shareCount;
    const engagementRate =
      playCount > 0 ? `${((totalEngagement / playCount) * 100).toFixed(2)}%` : '0.00%';

    const todayStr = formatDateYmd(Date.now());
    const playMetricsColValue =
      playCount > 0
        ? `播放 ${playCount.toLocaleString('en-US')}｜互动 ${totalEngagement.toLocaleString('en-US')}（赞${diggCount.toLocaleString('en-US')}/评${commentTotal.toLocaleString('en-US')}/藏${collectCount.toLocaleString('en-US')}/转${shareCount.toLocaleString('en-US')}）｜互动率 ${engagementRate}`
        : `待补充播放与互动数据（${todayStr} 收录）`;

    const metricsSummary =
      playCount > 0
        ? `${diggCount.toLocaleString('en-US')} 赞 / ${commentTotal.toLocaleString('en-US')} 评 / ${collectCount.toLocaleString('en-US')} 藏 / ${shareCount.toLocaleString('en-US')} 转 / 互动率 ${engagementRate}（${todayStr} 自动抓取）｜借鉴策略：【待骨肉皮×4T拆解】`
        : `待补充互动快照（${todayStr} 自动收录）｜借鉴策略：【待骨肉皮×4T拆解】`;

    return {
      ok: true,
      videoCode: nextCode,
      title: fullTitle.slice(0, 120),
      authorHandle: authorHandle || '@未知账号',
      videoId,
      sourceUrl: cleanUrl,
      publishTs,
      publishDate: formatDateYmd(publishTs),
      durationSec,
      musicTitle,
      playCount,
      diggCount,
      commentTotal,
      collectCount,
      shareCount,
      engagementRate,
      playMetricsColValue,
      metricsSummary,
      rawCaption,
      commentsMarkdown,
      scrapedCommentsCount,
      sourceLabel,
      fetchWarning: fetchWarning || undefined,
    };
  }

  async ingestShortVideo(rawUrl: string): Promise<IngestVideoResponse> {
    const preview = await this.previewShortVideo(rawUrl);

    const vocAudienceDraft =
      preview.scrapedCommentsCount > 0
        ? `⏳ 待提炼（基础信息与 ${preview.scrapedCommentsCount} 条评论已入表）：请使用「一键 AI 拆解」按人群4维提炼受众画像。`
        : '⏳ 待补充：基础信息已入表，暂未获取到评论正文。';

    const vocPainDraft =
      preview.scrapedCommentsCount > 0
        ? `⏳ 待提炼（基础信息与 ${preview.scrapedCommentsCount} 条评论已入表）：请查看评论原声，归纳痛点/痒点/爽点与转化阻碍。`
        : '⏳ 待补充：基础信息已入表，待补充评论后归纳痛点/痒点/爽点。';

    const recordFields: Record<string, unknown> = {
      视频编号与标题: preview.title,
      原片链接: preview.sourceUrl,
      发布日期: preview.publishTs,
      '播放量+互动量+互动率': preview.playMetricsColValue,
      互动数据与借鉴策略: preview.metricsSummary,
      评论区高价值原声摘录: preview.commentsMarkdown,
      '受众画像洞察（评论与账号）': vocAudienceDraft,
      '痛点/痒点/爽点转化洞察（VOC）': vocPainDraft,
      '为什么能爆（骨肉皮×4T总评）':
        '【自动建档占位】已完成基础数据与评论入表，请点击「✨ 一键补跑 AI 拆解」生成骨肉皮×4T、VOC、02 爆点库与 03 脚本。',
    };

    const rawAddRes = await this.capabilityService
      .load(CAPABILITY_VIDEO_ID)
      .call('batchAddRecords', {
        records: [{ record: recordFields }],
      });

    const addRes = (rawAddRes ?? {}) as BitableBatchAddResult;
    const createdId = addRes?.records?.[0]?.id ?? '';
    return {
      ok: true,
      recordId: createdId,
      videoCode: preview.videoCode,
      title: preview.title,
      commentCount: preview.scrapedCommentsCount,
      source: preview.sourceLabel,
      message: `已自动抓取并写入 01 表：${preview.title}（实采评论 ${preview.scrapedCommentsCount} 条）`,
    };
  }

  private async computeNextVideoCode(): Promise<string> {
    try {
      let maxCode = 99;
      let pageToken: string | undefined = undefined;
      let guard = 0;

      while (guard < 10) {
        guard += 1;
        const params: Record<string, unknown> = { pageSize: 100 };
        if (pageToken) {
          params.pageToken = pageToken;
        }
        const rawSearchRes = await this.capabilityService
          .load(CAPABILITY_VIDEO_ID)
          .call('searchRecords', params);
        const searchRes = (rawSearchRes ?? {}) as BitableSearchResult;
        const rows = searchRes?.records ?? [];
        for (const row of rows) {
          const title = extractPlainText(row.record['视频编号与标题']);
          const match = title.match(/^(\d{2,4})/);
          if (match) {
            const num = Number(match[1]);
            if (Number.isFinite(num) && num > maxCode) {
              maxCode = num;
            }
          }
        }
        if (searchRes?.hasMore === true && searchRes.pageToken) {
          pageToken = searchRes.pageToken;
        } else {
          break;
        }
      }
      return String(maxCode + 1);
    } catch (err) {
      this.logger.warn('计算下一个视频编号失败，使用时间戳兜底', err);
      return String(Math.floor(Date.now() / 1000) % 10000);
    }
  }

  private async fetchTikTokMultiRoute(
    videoUrl: string,
    urlVideoId: string,
  ): Promise<{
    ok: boolean;
    sourceLabel: string;
    partialNote: string;
    videoId: string;
    titleSummary: string;
    rawCaption: string;
    authorHandle: string;
    publishTs: number;
    durationSec: number;
    musicTitle: string;
    playCount: number;
    diggCount: number;
    commentTotal: number;
    collectCount: number;
    shareCount: number;
    commentsMarkdown: string;
    scrapedCommentsCount: number;
    errorMsg: string;
  }> {
    const errors: string[] = [];
    let videoData: TikwmVideoData | null = null;
    let sourceLabel = 'tikwm 多路线接口';

    // Route 1: tikwm POST form with full browser headers
    try {
      const formBody = new URLSearchParams({ url: videoUrl }).toString();
      const postResp = await fetch('https://www.tikwm.com/api/', {
        method: 'POST',
        headers: {
          'User-Agent': CHROME_UA,
          Accept: 'application/json, text/plain, */*',
          'Content-Type': 'application/x-www-form-urlencoded',
          Origin: 'https://www.tikwm.com',
          Referer: 'https://www.tikwm.com/',
        },
        body: formBody,
        signal: AbortSignal.timeout(12000),
      });
      if (postResp.ok) {
        const json = (await postResp.json()) as TikwmVideoApiResponse;
        if (json.code === 0 && json.data) {
          videoData = json.data;
          sourceLabel = 'tikwm POST 实时抓取';
        } else {
          errors.push(`tikwm POST code=${json.code ?? 'err'}`);
        }
      } else {
        errors.push(`tikwm POST HTTP ${postResp.status}`);
      }
    } catch (err) {
      errors.push(`tikwm POST: ${err instanceof Error ? err.message : 'failed'}`);
    }

    // Route 2: tikwm GET with full browser headers
    if (!videoData) {
      try {
        const getResp = await fetch(
          `https://www.tikwm.com/api/?url=${encodeURIComponent(videoUrl)}`,
          {
            headers: {
              'User-Agent': CHROME_UA,
              Accept: 'application/json, text/plain, */*',
              Referer: 'https://www.tikwm.com/',
            },
            signal: AbortSignal.timeout(12000),
          },
        );
        if (getResp.ok) {
          const json = (await getResp.json()) as TikwmVideoApiResponse;
          if (json.code === 0 && json.data) {
            videoData = json.data;
            sourceLabel = 'tikwm GET 实时抓取';
          } else {
            errors.push(`tikwm GET code=${json.code ?? 'err'}`);
          }
        } else {
          errors.push(`tikwm GET HTTP ${getResp.status}`);
        }
      } catch (err) {
        errors.push(`tikwm GET: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }

    // Route 3: TikTok official oEmbed fallback (if tikwm blocked in cloud region)
    let oembedTitle = '';
    let oembedAuthor = '';
    if (!videoData) {
      try {
        const oeResp = await fetch(
          `https://www.tiktok.com/oembed?url=${encodeURIComponent(videoUrl)}`,
          {
            headers: { 'User-Agent': CHROME_UA, Accept: 'application/json' },
            signal: AbortSignal.timeout(10000),
          },
        );
        if (oeResp.ok) {
          const oe = (await oeResp.json()) as TikTokOembedResponse;
          oembedTitle = (oe.title || '').trim();
          oembedAuthor = (oe.author_unique_id || oe.author_name || '').trim();
          sourceLabel = 'TikTok oEmbed 官方元数据兜底';
        } else {
          errors.push(`oEmbed HTTP ${oeResp.status}`);
        }
      } catch (err) {
        errors.push(`oEmbed: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }

    // Fetch comments via Route A (tikwm comment list) -> Route B (TikTok web comment API)
    let commentsList: TikwmCommentItem[] = [];
    try {
      const cResp = await fetch(
        `https://www.tikwm.com/api/comment/list?url=${encodeURIComponent(videoUrl)}&count=30`,
        {
          headers: {
            'User-Agent': CHROME_UA,
            Accept: 'application/json, text/plain, */*',
            Referer: 'https://www.tikwm.com/',
          },
          signal: AbortSignal.timeout(12000),
        },
      );
      if (cResp.ok) {
        const cJson = (await cResp.json()) as TikwmCommentApiResponse;
        if (cJson.code === 0 && Array.isArray(cJson.data?.comments)) {
          commentsList = cJson.data.comments;
        }
      }
    } catch {
      // fallback below
    }

    if (commentsList.length === 0 && urlVideoId) {
      try {
        const deviceId = `731${Date.now()}`.slice(0, 19);
        const webUrl =
          `https://www.tiktok.com/api/comment/list/?aid=1988&app_name=tiktok_web` +
          `&aweme_id=${encodeURIComponent(urlVideoId)}&count=30&cursor=0&device_id=${deviceId}&region=US`;
        const wResp = await fetch(webUrl, {
          headers: {
            'User-Agent': CHROME_UA,
            Accept: 'application/json',
            Referer: videoUrl,
          },
          signal: AbortSignal.timeout(12000),
        });
        if (wResp.ok) {
          const wJson = (await wResp.json()) as TikTokWebCommentResponse;
          if (Array.isArray(wJson.comments)) {
            commentsList = wJson.comments;
          }
        }
      } catch {
        // ignore if cloud IP cannot reach tiktok.com directly
      }
    }

    if (!videoData && !oembedTitle && commentsList.length === 0) {
      return {
        ok: false,
        sourceLabel: '',
        partialNote: '',
        videoId: '',
        titleSummary: '',
        rawCaption: '',
        authorHandle: '',
        publishTs: Date.now(),
        durationSec: 0,
        musicTitle: '',
        playCount: 0,
        diggCount: 0,
        commentTotal: 0,
        collectCount: 0,
        shareCount: 0,
        commentsMarkdown: '',
        scrapedCommentsCount: 0,
        errorMsg: errors.join('；') || '未知请求失败',
      };
    }

    const fullRawCaption = (videoData?.title || oembedTitle || '').trim();
    const cleanedTitle = fullRawCaption.replace(/#\S+/g, '').replace(/\s+/g, ' ').trim();
    const titleSummary = cleanedTitle ? cleanedTitle.slice(0, 32) : 'TikTok 爆款视频';
    const authorHandle = (videoData?.author?.unique_id || oembedAuthor || '').trim();
    const publishTs =
      typeof videoData?.create_time === 'number' && videoData.create_time > 0
        ? videoData.create_time * 1000
        : Date.now();

    const sorted = [...commentsList]
      .sort((a: TikwmCommentItem, b: TikwmCommentItem) => (b.digg_count ?? 0) - (a.digg_count ?? 0))
      .slice(0, 25);

    const totalCommentsCount = videoData?.comment_count ?? sorted.length;
    let commentsMarkdown = '';
    if (sorted.length > 0) {
      const lines: string[] = [
        '| 点赞 | 发言人 | 原文内容 | 信号类型 |',
        '| --- | --- | --- | --- |',
      ];
      for (const item of sorted) {
        const likes = item.digg_count ?? 0;
        const uid = sanitizeCellPipe(item.user?.unique_id || '匿名观众');
        const txt = sanitizeCellPipe(item.text || '');
        if (txt) {
          lines.push(`| ${likes} | @${uid} | ${txt} | 自动抓取高赞原声 |`);
        }
      }
      commentsMarkdown = `${lines.join('\n')}\n\n说明：以上为自动抓取的前 ${sorted.length} 条高赞评论原声（平台总评 ${totalCommentsCount} 条）。`;
    } else {
      commentsMarkdown = `平台显示评论 ${totalCommentsCount} 条，当前接口未返回评论正文，可手动补充或使用本机技能包全量抓取。`;
    }

    const partialNote =
      !videoData && oembedTitle
        ? `已通过 TikTok 官方 oEmbed 获取标题与作者，但云端未能获取播放量/互动数（${errors.join('；')}），可手动补充或使用本机工具包补采。`
        : '';

    return {
      ok: true,
      sourceLabel,
      partialNote,
      videoId: (videoData?.id || urlVideoId || '').trim(),
      titleSummary,
      rawCaption: fullRawCaption,
      authorHandle,
      publishTs,
      durationSec: videoData?.duration ?? 0,
      musicTitle: videoData?.music_info?.title || '',
      playCount: videoData?.play_count ?? 0,
      diggCount: videoData?.digg_count ?? 0,
      commentTotal: totalCommentsCount,
      collectCount: videoData?.collect_count ?? 0,
      shareCount: videoData?.share_count ?? 0,
      commentsMarkdown,
      scrapedCommentsCount: sorted.length,
      errorMsg: '',
    };
  }

  private async fetchHtmlMetaFallback(
    targetUrl: string,
  ): Promise<{ title: string; description: string }> {
    try {
      const resp = await fetch(targetUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) return { title: '', description: '' };
      const html = await resp.text();
      const titleMatch = html.match(/<title[^>]*>([^<]{1,120})<\/title>/i);
      const descMatch = html.match(
        /<meta[^>]+name=["']description["'][^>]+content=["']([^"']{1,240})["']/i,
      );
      return {
        title: titleMatch ? titleMatch[1].trim() : '',
        description: descMatch ? descMatch[1].trim() : '',
      };
    } catch {
      return { title: '', description: '' };
    }
  }

  async dispatchFeishuCard(payload: DispatchFeishuRequest): Promise<DispatchFeishuResponse> {
    const chatId = (payload.chatId ?? '').trim();
    if (chatId) {
      try {
        const client = getLarkClient();
        const cardObj = {
          config: { wide_screen_mode: true },
          header: {
            template: 'orange',
            title: { tag: 'plain_text', content: `🎬 新增仿写拍剪派单：${payload.taskTitle}` },
          },
          elements: [
            {
              tag: 'div',
              text: {
                tag: 'lark_md',
                content: [
                  `**负责摄影/剪辑**：${payload.photographer}`,
                  `**产品款(SPU)**：${payload.spu}`,
                  `**关联脚本**：${payload.scriptTitle}`,
                  `**建议文件夹命名**：\`${payload.folderName}\``,
                  payload.hookText ? `**首帧花字**：\n${payload.hookText.slice(0, 260)}` : '',
                ]
                  .filter(Boolean)
                  .join('\n'),
              },
            },
            {
              tag: 'action',
              actions: [
                {
                  tag: 'button',
                  text: { tag: 'plain_text', content: '打开工作台领拍分镜' },
                  type: 'primary',
                  url: payload.boardUrl || 'https://your-org.feishuapp.com/app/YOUR_MIAODA_APP_ID/production/stats',
                },
              ],
            },
          ],
        };
        const res = await client.im.v1.message.create({
          params: { receive_id_type: 'chat_id' },
          data: {
            receive_id: chatId,
            msg_type: 'interactive',
            content: JSON.stringify(cardObj),
          },
        });
        if (res?.code === 0) {
          return {
            ok: true,
            mode: 'feishu_im',
            message: '已成功将拍剪派单交互卡片发送至所选飞书群并写入 04 表！',
          };
        }
      } catch (err) {
        this.logger.warn(
          `IM 群卡片发送降级到多维表格自动化: ${err instanceof Error ? err.message : 'unknown'}`,
        );
      }
    }
    return {
      ok: true,
      mode: 'base_workflow_fallback',
      message:
        '已写入 04 表待领单队列并触发飞书多维表格新增派单通知；派单详情文案已为您复制，可直接粘贴到拍剪群。',
    };
  }
}
