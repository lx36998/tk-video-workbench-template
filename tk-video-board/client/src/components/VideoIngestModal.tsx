import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Link2,
  Loader2,
  Radio,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import {
  PRODUCT_CATEGORIES,
  type AiAssetsScriptsOutput,
  type AiBreakdownOutput,
  type PreviewVideoResponse,
  type VideoRecord,
} from '@shared/api.interface';
import {
  appendAssetsAndScriptsToBitable,
  callAiStreamJson,
  createVideoBaseRecord,
  getOrcaBridgeStatus,
  previewShortVideoLink,
  quickBuildVideoMeta,
  triggerOrcaWebhook,
  updateVideoBreakdownRecord,
} from '@client/src/api/bitableBoard';
import { formatPlayCount } from '@client/src/utils/bitableParser';

interface VideoIngestModalProps {
  open: boolean;
  initialVideo?: VideoRecord | null;
  onClose: () => void;
  onCompleted: (recordId?: string) => Promise<void>;
}

type PipelineStage = 'idle' | 'step1_base' | 'step2_breakdown' | 'step3_assets_scripts' | 'done' | 'error';

function formatFriendlyError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '操作失败');
  if (/permission|forbidden|403|无权限|access/i.test(raw)) {
    return `权限不足：请确认您的飞书账号已获得知识库《gemini》与多维表格《TK短视频素材库 副本》的「可编辑」权限。（详情：${raw}）`;
  }
  return raw;
}

export const VideoIngestModal: React.FC<VideoIngestModalProps> = ({
  open,
  initialVideo = null,
  onClose,
  onCompleted,
}) => {
  const [urlInput, setUrlInput] = useState<string>('');
  const [previewing, setPreviewing] = useState<boolean>(false);
  const [previewData, setPreviewData] = useState<PreviewVideoResponse | null>(null);
  const [extraTranscript, setExtraTranscript] = useState<string>('');
  const [extraComments, setExtraComments] = useState<string>('');
  const [productCategory, setProductCategory] = useState<string>('赤足鞋');
  const [productSpu, setProductSpu] = useState<string>('赤足鞋-1388日常宽头款');
  const [stage, setStage] = useState<PipelineStage>('idle');
  const [statusLog, setStatusLog] = useState<string>('');
  const [streamSnippet, setStreamSnippet] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [savedRecordId, setSavedRecordId] = useState<string>('');
  const [queuedPromptText, setQueuedPromptText] = useState<string>('');
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false);
  const [orcaStatus, setOrcaStatus] = useState<'checking' | 'connected' | 'unconfigured' | 'unknown'>('checking');

  useEffect(() => {
    if (!open) return;
    setErrorMsg('');
    setStreamSnippet('');
    setStatusLog('');
    setQueuedPromptText('');
    setCopiedPrompt(false);
    setStage('idle');
    setOrcaStatus('checking');

    void getOrcaBridgeStatus()
      .then((res) => {
        setOrcaStatus(res.webhookConfigured ? 'connected' : 'unconfigured');
      })
      .catch(() => {
        setOrcaStatus('unknown');
      });

    if (initialVideo) {
      setUrlInput(initialVideo.sourceUrl);
      setSavedRecordId(initialVideo.id);
      if (
        initialVideo.productCategory &&
        PRODUCT_CATEGORIES.includes(
          initialVideo.productCategory as (typeof PRODUCT_CATEGORIES)[number],
        )
      ) {
        setProductCategory(initialVideo.productCategory);
      }
      if (initialVideo.productSpu) {
        setProductSpu(initialVideo.productSpu);
      }
      setPreviewData({
        ok: true,
        videoCode: initialVideo.videoCode || '999',
        title: initialVideo.title,
        authorHandle: initialVideo.authorHandle,
        videoId: initialVideo.videoId,
        sourceUrl: initialVideo.sourceUrl,
        publishTs: initialVideo.publishTimestamp || Date.now(),
        publishDate: initialVideo.publishDate,
        durationSec: 0,
        musicTitle: '',
        playCount: initialVideo.playCount,
        diggCount: 0,
        commentTotal: 0,
        collectCount: 0,
        shareCount: 0,
        engagementRate: '-',
        playMetricsColValue: initialVideo.playMetricsLabel,
        metricsSummary: initialVideo.metricsAndStrategy,
        rawCaption: '',
        commentsMarkdown: initialVideo.commentsText,
        scrapedCommentsCount: initialVideo.commentsText ? 1 : 0,
        sourceLabel: '已入表记录补跑 AI 拆解',
      });
      setExtraTranscript('');
      setExtraComments('');
    } else {
      setUrlInput('');
      setSavedRecordId('');
      setPreviewData(null);
      setExtraTranscript('');
      setExtraComments('');
    }
  }, [open, initialVideo]);

  if (!open) return null;

  const isRunning =
    stage === 'step1_base' ||
    stage === 'step2_breakdown' ||
    stage === 'step3_assets_scripts';

  const handlePreviewFetch = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    setPreviewing(true);
    setErrorMsg('');
    try {
      const res = await previewShortVideoLink(trimmed);
      setPreviewData(res);
    } catch (err) {
      setErrorMsg(formatFriendlyError(err));
    } finally {
      setPreviewing(false);
    }
  };

  const buildBaseFields = (p: PreviewVideoResponse, forOrcaQueue = false): Record<string, unknown> => {
    const mergedComments = extraComments.trim()
      ? `${p.commentsMarkdown}\n\n【手动补充评论/线索】\n${extraComments.trim()}`
      : p.commentsMarkdown;
    const bilingualTitle = p.title.includes(' / ')
      ? p.title
      : `${p.title} / Pending Bilingual Breakdown`;

    return {
      拆解归档状态: '已入队',
      视频编号与标题: bilingualTitle,
      产品品类: productCategory,
      '产品款(SPU)': productSpu.trim() || productCategory,
      原片链接: p.sourceUrl,
      ...(p.coverUrl ? { 原片封面链接: p.coverUrl } : {}),
      发布日期: p.publishTs,
      '播放量+互动量+互动率': p.playMetricsColValue,
      互动数据与借鉴策略: p.metricsSummary,
      评论区高价值原声摘录: mergedComments,
      '受众画像洞察（评论与账号）':
        p.scrapedCommentsCount > 0 || extraComments.trim()
          ? '⏳ 待提炼：基础信息与评论已入表，可随时点击「一键 AI 拆解」补全受众画像。'
          : '⏳ 待补充：基础信息已入表，建议补充评论/口播后再拆解。',
      '痛点/痒点/爽点转化洞察（VOC）':
        p.scrapedCommentsCount > 0 || extraComments.trim()
          ? '⏳ 待提炼：基础信息与评论已入表，可随时点击「一键 AI 拆解」补全 VOC 洞察。'
          : '⏳ 待补充：基础信息已入表，待补充评论后提炼痛点/痒点/爽点。',
      '核心痛点多维裂变（5维10写法）':
        p.scrapedCommentsCount > 0 || extraComments.trim()
          ? '⏳ 待裂变：将围绕核心母痛点自动拆出 5 维 10 种开拍切角。'
          : '⏳ 待补充：待提炼核心痛点后自动生成 5 维 10 种开拍切角。',
      '为什么能爆（骨肉皮×4T总评）': forOrcaQueue
        ? '【本机 Orca 多模态 AI 拆解中】已从妙搭看板极速提交并唤醒本机 Orca，正在全量抓评论 + 实看 5 张关键帧 + Whisper 口播 + 写入 01/02/03 三表。'
        : '【待本机多模态AI拆解】已由妙搭看板入队 01 表，等待本机 Orca / WorkBuddy / 豆包自动抓取全部评论+5张关键帧截图+口播并完成多模态拆解写入 01/02/03 表。',
    };
  };

  const handleQuickSubmitToOrca = async (e?: React.FormEvent): Promise<void> => {
    if (e) e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed || isRunning || previewing) return;
    if (!/^https?:\/\/[^\s]+$/i.test(trimmed)) {
      setErrorMsg('请输入有效的 http(s):// 短视频链接');
      return;
    }

    setErrorMsg('');
    setCopiedPrompt(false);
    setQueuedPromptText('');
    setStage('step1_base');
    setStatusLog('[1/2] 正在极速写入 01 表待拆解记录（按您本人飞书权限入表）...');

    try {
      const targetMeta = previewData ?? (await quickBuildVideoMeta(trimmed));
      if (!previewData) {
        setPreviewData(targetMeta);
      }

      const recordId =
        savedRecordId || (await createVideoBaseRecord(buildBaseFields(targetMeta, true)));
      setSavedRecordId(recordId);

      setStage('step2_breakdown');
      setStatusLog('[2/2] 正在秒级唤醒管理员本机 Orca 多模态 AI 引擎...');
      const trigRes = await triggerOrcaWebhook({
        recordId,
        videoCode: targetMeta.videoCode || '999',
        sourceUrl: targetMeta.sourceUrl || trimmed,
        title: targetMeta.title,
        extraTranscript: extraTranscript.trim() || undefined,
        extraComments: extraComments.trim() || undefined,
      });

      await onCompleted(recordId);

      if (trigRes.triggered) {
        setStage('done');
        setStatusLog(`✅ ${trigRes.message}`);
        window.setTimeout(() => {
          onClose();
        }, 700);
      } else {
        const fallbackCmd = `用 tk-breakdown-to-feishu 技能，拆解看板里待拆解的新视频（recordId=${recordId}，序号 ${targetMeta.videoCode}｜${targetMeta.sourceUrl}），并严格按写死格式写满飞书 01/02/03 表。`;
        setQueuedPromptText(fallbackCmd);
        setStage('done');
        setStatusLog(trigRes.message);
      }
    } catch (err) {
      setStage('error');
      setErrorMsg(formatFriendlyError(err));
    }
  };

  const handleSaveBaseOnly = async (): Promise<void> => {
    if (!previewData || isRunning) return;
    setErrorMsg('');
    setCopiedPrompt(false);
    setStage('step1_base');
    setStatusLog('正在写入 01 表待拆解队列...');
    try {
      const recordId = savedRecordId || (await createVideoBaseRecord(buildBaseFields(previewData, false)));
      setSavedRecordId(recordId);
      const handoffCmd = `用 tk-breakdown-to-feishu 技能，拆解看板里待拆解的新视频（序号 ${previewData.videoCode}｜${previewData.sourceUrl}），并严格按写死格式写满飞书 01/02/03 表。`;
      setQueuedPromptText(handoffCmd);
      setStage('done');
      setStatusLog(`✅ 已写入 01 表队列（序号 ${previewData.videoCode}）！`);
      await onCompleted(recordId);
    } catch (err) {
      setStage('error');
      setErrorMsg(formatFriendlyError(err));
    }
  };

  const handleCopyQueuedPrompt = async (): Promise<void> => {
    if (!queuedPromptText) return;
    try {
      await navigator.clipboard.writeText(queuedPromptText);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2500);
    } catch {
      // fallback ignored
    }
  };

  const handleRunFullAiPipeline = async (): Promise<void> => {
    if (!previewData || isRunning) return;
    setErrorMsg('');
    setStreamSnippet('');

    let targetRecordId = savedRecordId;

    try {
      // [1/3] 严格先保证基础信息入 01 表
      if (!targetRecordId) {
        setStage('step1_base');
        setStatusLog('[1/3] 正在写入 01 表基础信息与高赞评论原声...');
        targetRecordId = await createVideoBaseRecord(buildBaseFields(previewData));
        setSavedRecordId(targetRecordId);
      }

      const mergedComments = extraComments.trim()
        ? `${previewData.commentsMarkdown}\n\n【补充评论】\n${extraComments.trim()}`
        : previewData.commentsMarkdown;

      const videoInfoText = [
        `标题：${previewData.title}`,
        `链接：${previewData.sourceUrl}`,
        `发布日期：${previewData.publishDate} | 时长：${previewData.durationSec || '未知'}秒 | BGM：${previewData.musicTitle || '未识别'}`,
        `数据表现：${previewData.playMetricsColValue}`,
        `原始简介与话题：${previewData.rawCaption || '无独立简介'}`,
      ].join('\n');

      const transcriptText = extraTranscript.trim()
        ? extraTranscript.trim()
        : `未单独提供语音逐字稿；请仅依据以下视频标题、简介与话题进行分析（严禁臆测未听到的口播台词）：${previewData.rawCaption || previewData.title}`;

      // [2/3] 流式调用 01 表深度拆解 AI 并回写 01 表
      setStage('step2_breakdown');
      setStatusLog('[2/3] AI 正在按「骨肉皮×4T + 骨架6段 + review-analyzer-skill VOC」深度拆解并回写 01 表...');
      const breakdown = await callAiStreamJson<AiBreakdownOutput>(
        'tk-ai-video-breakdown',
        {
          video_info: videoInfoText,
          transcript: transcriptText,
          comments: mergedComments || '暂无评论原声，请显式标注基于基础定位的待验证假设',
        },
        (acc: string) => setStreamSnippet(acc.slice(-260)),
      );

      await updateVideoBreakdownRecord(targetRecordId, {
        '为什么能爆（骨肉皮×4T总评）': breakdown.summaryText || '',
        '骨架6段拆解（优势与不足诊断）': breakdown.skeletonText || '',
        '核心不足与必改清单（评论洞察）': breakdown.issuesText || '',
        '受众画像洞察（评论与账号）': breakdown.vocAudienceText || '',
        '痛点/痒点/爽点转化洞察（VOC）': breakdown.vocPainPointsText || '',
        '核心痛点多维裂变（5维10写法）': breakdown.painPointFissionText || '',
      });

      // [3/3] 流式调用 AI 生成 02 爆点资产 + 03 仿写6版脚本 并写入双表
      setStage('step3_assets_scripts');
      setStreamSnippet('');
      setStatusLog('[3/3] AI 正在沉淀 5 条可复用爆点（写入 02 表）并生成 6 版可拍分镜脚本（写入 03 表）...');

      const breakdownSummaryForPrompt = [
        breakdown.summaryText,
        breakdown.issuesText,
        breakdown.vocPainPointsText,
      ].join('\n\n');

      const generated = await callAiStreamJson<AiAssetsScriptsOutput>(
        'tk-ai-assets-scripts',
        {
          video_code: previewData.videoCode || '999',
          video_info: videoInfoText,
          breakdown_summary: breakdownSummaryForPrompt,
          comments: mergedComments || '暂无评论原声',
        },
        (acc: string) => setStreamSnippet(acc.slice(-260)),
      );

      const { assetCount, scriptCount } = await appendAssetsAndScriptsToBitable(
        previewData.videoCode || '999',
        Array.isArray(generated.assets) ? generated.assets : [],
        Array.isArray(generated.scripts) ? generated.scripts : [],
      );

      setStage('done');
      setStreamSnippet('');
      setStatusLog(
        `✅ 全部完成！已写入 01 表深度拆解与 VOC，同时自动生成 ${assetCount} 条 02 表爆点 + ${scriptCount} 版 03 表仿写脚本。`,
      );
      await onCompleted(targetRecordId);
    } catch (err) {
      setStage('error');
      setErrorMsg(formatFriendlyError(err));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#DCE5DF] bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between bg-[#173F33] px-5 py-3.5 text-white">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-300" />
            <h2 className="text-sm font-bold">
              {initialVideo ? `补跑 AI 深度拆解（${initialVideo.videoCode}）` : '收录短视频并一键 AI 全拆解入表'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!isRunning) onClose();
            }}
            className="rounded p-1 text-emerald-100 hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* 本机 Orca 多模态引擎连通状态角标 */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DCE5DF] bg-[#F7FAF8] px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2">
              <Radio
                className={`h-3.5 w-3.5 ${
                  orcaStatus === 'connected'
                    ? 'text-emerald-600'
                    : orcaStatus === 'unconfigured'
                      ? 'text-amber-500'
                      : 'text-slate-400'
                }`}
              />
              {orcaStatus === 'connected' ? (
                <span className="font-semibold text-[#173F33]">
                  🟢 本机 Orca 多模态引擎已连通（全员零安装 · 提交后约 40–60 秒自动看图入三表）
                </span>
              ) : orcaStatus === 'unconfigured' ? (
                <span className="font-semibold text-amber-800">
                  ⚠️ 待管理员配置 ORCA_WEBHOOK_URL 环境变量（提交仍可先入队 01 表）
                </span>
              ) : (
                <span className="text-slate-500">正在检测本机 Orca 多模态引擎状态...</span>
              )}
            </div>
          </div>

          {!initialVideo ? (
            <form onSubmit={(e: React.FormEvent) => void handleQuickSubmitToOrca(e)} className="space-y-2.5">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    所属产品品类（不拆颜色尺码 SKU）
                  </label>
                  <select
                    value={productCategory}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setProductCategory(e.target.value)
                    }
                    className="w-full rounded-lg border border-[#C8D8CE] bg-[#FAFBF8] px-3 py-1.5 text-xs text-slate-800 focus:border-[#173F33] focus:bg-white focus:outline-none"
                  >
                    {PRODUCT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    所属产品款 (SPU)
                  </label>
                  <input
                    type="text"
                    value={productSpu}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setProductSpu(e.target.value)
                    }
                    placeholder="如：赤足鞋-1388日常宽头款"
                    className="w-full rounded-lg border border-[#C8D8CE] bg-[#FAFBF8] px-3 py-1.5 text-xs text-slate-800 focus:border-[#173F33] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>
              <label className="block text-xs font-bold text-slate-800">
                粘贴任意公开短视频链接（全员零安装 · 具备知识库可编辑权限即可一键触发）：
              </label>
              <div className="flex flex-wrap gap-2">
                <div className="relative min-w-[240px] flex-1">
                  <Link2 className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="url"
                    required
                    disabled={isRunning || previewing}
                    value={urlInput}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setUrlInput(e.target.value)}
                    placeholder="https://www.tiktok.com/@username/video/..."
                    className="w-full rounded-lg border border-[#C8D8CE] bg-[#FAFBF8] py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-[#173F33] focus:bg-white focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={previewing || isRunning || !urlInput.trim()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#173F33] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#1E5242] disabled:opacity-50"
                >
                  {isRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5 text-emerald-300" />}
                  {isRunning ? '提交唤醒中...' : '🚀 一键提交本机 Orca 多模态极速拆解'}
                </button>
                <button
                  type="button"
                  disabled={previewing || isRunning || !urlInput.trim()}
                  onClick={(e: React.MouseEvent) => void handlePreviewFetch(e)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#C8D8CE] bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-[#EEF4F0] disabled:opacity-50"
                >
                  {previewing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {previewing ? '预检中...' : '预抓取信息(选填)'}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                点击主按钮将立即入表并秒级唤醒管理员本机 Orca（自动抓全部评论 + 抽 5 张关键帧看图 + Whisper 口播 + 写入 01/02/03 表），提交后看板自动每 5 秒刷新结果。
              </p>
            </form>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DCE5DF] bg-[#FAFBF8] p-3.5">
              <div className="min-w-0 flex-1 text-xs text-slate-700">
                <div className="font-bold text-slate-900">{initialVideo.title}</div>
                <div className="mt-0.5 truncate text-[11px] text-slate-500">{initialVideo.sourceUrl}</div>
              </div>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => void handleQuickSubmitToOrca()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#173F33] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1E5242] disabled:opacity-50"
              >
                <Zap className="h-3.5 w-3.5 text-emerald-300" />
                🚀 唤醒本机 Orca 多模态重拆
              </button>
            </div>
          )}

          {previewData ? (
            <div className="space-y-3 rounded-xl border border-[#DCE5DF] bg-[#F7FAF8] p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="rounded bg-[#173F33] px-2 py-0.5 text-[11px] font-bold text-white">
                    拟入表序号 {previewData.videoCode} · {previewData.authorHandle}
                  </span>
                  <h3 className="mt-1.5 text-sm font-bold text-slate-900">{previewData.title}</h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    播放 {formatPlayCount(previewData.playCount)} · 互动率 {previewData.engagementRate} · 实采评论 {previewData.scrapedCommentsCount} 条（{previewData.sourceLabel}）
                  </p>
                </div>
              </div>

              {previewData.fetchWarning ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {previewData.fetchWarning}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    补充口播/画面文案线索（选填，提高 AI 拆解准确度）
                  </label>
                  <textarea
                    rows={3}
                    disabled={isRunning}
                    value={extraTranscript}
                    onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                      setExtraTranscript(e.target.value)
                    }
                    placeholder="如有语音口播或画面烧录字幕，可粘贴在此（如：0-3秒展示脚踩鞋盒...）"
                    className="w-full rounded-lg border border-[#D4DBD6] bg-white p-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#173F33] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    额外补充高赞评论原声（选填，适用于非TikTok链接）
                  </label>
                  <textarea
                    rows={3}
                    disabled={isRunning}
                    value={extraComments}
                    onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                      setExtraComments(e.target.value)
                    }
                    placeholder="已自动抓取的评论无需重复粘贴；如为抖音/小红书可粘几条高赞评论"
                    className="w-full rounded-lg border border-[#D4DBD6] bg-white p-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#173F33] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          ) : null}

          {/* 执行进度面板 */}
          {stage !== 'idle' ? (
            <div className="rounded-xl border border-[#DCE5DF] bg-white p-4">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                {stage === 'done' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : stage === 'error' ? (
                  <AlertCircle className="h-4 w-4 text-rose-600" />
                ) : (
                  <Loader2 className="h-4 w-4 animate-spin text-[#173F33]" />
                )}
                <span>{statusLog}</span>
              </div>
              {streamSnippet ? (
                <pre className="mt-2.5 max-h-28 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-900 p-2.5 font-mono text-[11px] text-emerald-200">
                  {streamSnippet}
                </pre>
              ) : null}
              {queuedPromptText ? (
                <div className="mt-3 space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#173F33]">
                      🤖 WorkBuddy / 豆包 一键多模态拆解口令（免 API Key）
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyQueuedPrompt()}
                      className="rounded-md bg-[#173F33] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1E5242]"
                    >
                      {copiedPrompt ? '✓ 已复制，去粘贴发送' : '📋 复制口令'}
                    </button>
                  </div>
                  <p className="rounded bg-white px-2.5 py-2 font-mono text-[11px] leading-relaxed text-slate-700">
                    {queuedPromptText}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          {errorMsg ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
              {errorMsg}
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#ECEFE9] bg-[#FAFBF8] px-5 py-3.5">
          <span className="text-[11px] text-slate-500">
            严格顺序：先写入 01 基础与评论 → 再 AI 拆解写 01/02/03 三表
          </span>
          <div className="flex items-center gap-2">
            {stage === 'done' ? (
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-[#173F33] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E5242]"
              >
                完成并查看看板
              </button>
            ) : (
              <>
                {!initialVideo && previewData ? (
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => void handleSaveBaseOnly()}
                    className="rounded-lg border border-[#173F33] bg-[#EEF5F1] px-3.5 py-2 text-xs font-semibold text-[#173F33] hover:bg-[#DCECE3] disabled:opacity-50"
                  >
                    📥 入队本机多模态 AI（WorkBuddy / 豆包）
                  </button>
                ) : null}
                {previewData ? (
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => void handleRunFullAiPipeline()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#173F33]/30 bg-white px-3.5 py-2 text-xs font-semibold text-[#173F33] hover:bg-[#EEF4F0] disabled:opacity-50"
                  >
                    {isRunning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                    )}
                    {isRunning ? '正在写入三表...' : '云端 AI 快速拆解（无看图兜底）'}
                  </button>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
