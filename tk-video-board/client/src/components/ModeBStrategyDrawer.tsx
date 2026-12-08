import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Layers,
  Loader2,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import {
  PRODUCT_CATEGORIES,
  type ModeBBriefOutput,
  type ScriptRecord,
  type StrategyRecord,
  type VideoRecord,
} from '@shared/api.interface';
import { createStrategyRecord, runModeBOrBriefAI } from '@client/src/api/bitableBoard';
import { splitVocPainAndDeepInsight } from '@client/src/utils/bitableParser';
import { MarkdownBlock } from '@client/src/components/MarkdownBlock';
import { ExternalReviewInput } from '@client/src/components/ExternalReviewInput';
import {
  mergeExternalReviewsText,
  type ParsedReviewSheet,
} from '@client/src/utils/reviewSpreadsheetParser';

interface ModeBStrategyDrawerProps {
  open: boolean;
  initialMode: 'mode_b_strategy' | 'creator_brief';
  allVideos: VideoRecord[];
  selectedVideoIds: string[];
  focusedScript?: ScriptRecord | null;
  savedStrategies: StrategyRecord[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export const ModeBStrategyDrawer: React.FC<ModeBStrategyDrawerProps> = ({
  open,
  initialMode,
  allVideos,
  selectedVideoIds,
  focusedScript = null,
  savedStrategies,
  onClose,
  onSaved,
}) => {
  const [tab, setTab] = useState<'generate' | 'history'>('generate');
  const [mode, setMode] = useState<'mode_b_strategy' | 'creator_brief'>(initialMode);
  const [checkedIds, setCheckedIds] = useState<string[]>(selectedVideoIds);
  const [category, setCategory] = useState<string>('赤足鞋');
  const [spu, setSpu] = useState<string>('赤足鞋-1388日常宽头款');
  const [strategyName, setStrategyName] = useState<string>('');
  const [manualExternalReviews, setManualExternalReviews] = useState<string>('');
  const [uploadedExternalSheets, setUploadedExternalSheets] = useState<ParsedReviewSheet[]>([]);

  const combinedExternalReviews = useMemo(
    () => mergeExternalReviewsText(manualExternalReviews, uploadedExternalSheets),
    [manualExternalReviews, uploadedExternalSheets],
  );

  const [generating, setGenerating] = useState<boolean>(false);
  const [streamTail, setStreamTail] = useState<string>('');
  const [result, setResult] = useState<ModeBBriefOutput | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [savedOk, setSavedOk] = useState<boolean>(false);
  const [copiedBrief, setCopiedBrief] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    setTab('generate');
    setMode(initialMode);
    const defaultIds =
      selectedVideoIds.length > 0
        ? selectedVideoIds
        : allVideos.slice(0, Math.min(3, allVideos.length)).map((v: VideoRecord) => v.id);
    setCheckedIds(defaultIds);

    const firstVid = allVideos.find((v: VideoRecord) => defaultIds.includes(v.id)) ?? allVideos[0];
    if (firstVid) {
      if (firstVid.productCategory && firstVid.productCategory !== '未归类') {
        setCategory(firstVid.productCategory);
      }
      if (firstVid.productSpu) {
        setSpu(firstVid.productSpu);
      }
      const matchedStrategy = savedStrategies.find(
        (st: StrategyRecord) =>
          (firstVid.productSpu && st.productSpu.includes(firstVid.productSpu)) ||
          (firstVid.productCategory && st.productCategory === firstVid.productCategory),
      );
      if (matchedStrategy?.externalSourcesSummary && !matchedStrategy.externalSourcesSummary.startsWith('无外部')) {
        setManualExternalReviews(matchedStrategy.externalSourcesSummary);
      } else {
        setManualExternalReviews('');
      }
      setUploadedExternalSheets([]);
    }
    setResult(null);
    setSavedOk(false);
    setErrorMsg('');
    setStreamTail('');
  }, [open, initialMode, selectedVideoIds, allVideos, savedStrategies]);

  if (!open) return null;

  const chosenVideos = allVideos.filter((v: VideoRecord) => checkedIds.includes(v.id));
  const videoCodesStr = chosenVideos
    .map((v: VideoRecord) => v.videoCode)
    .filter(Boolean)
    .join(', ');

  const toggleId = (id: string): void => {
    setCheckedIds((prev: string[]) =>
      prev.includes(id) ? prev.filter((x: string) => x !== id) : [...prev, id],
    );
  };

  const handleGenerate = async (): Promise<void> => {
    if (chosenVideos.length === 0) {
      setErrorMsg('请至少勾选 1 条已拆解视频作为生成依据');
      return;
    }
    setGenerating(true);
    setErrorMsg('');
    setSavedOk(false);
    setStreamTail('');
    setResult(null);

    try {
      const productInfo = `品类：${category}｜产品款(SPU)：${spu || '未指定'}｜关联视频编号：${videoCodesStr || '暂无'}${focusedScript ? `｜指定参考脚本：${focusedScript.title}（${focusedScript.angleType}）` : ''}`;
      const videosContext = chosenVideos
        .slice(0, 8)
        .map((v: VideoRecord) => {
          const splitVoc = splitVocPainAndDeepInsight(v.vocPainPointsText);
          return [
            `【视频 ${v.title}】播放：${v.playMetricsLabel}`,
            `4T与爆量公式：${v.summaryText.slice(0, 600)}`,
            `必改清单：${v.issuesText.slice(0, 800)}`,
            `受众画像：${v.vocAudienceText.slice(0, 1200)}`,
            `JTBD痛点四力：${(splitVoc.jtbdMarkdown || v.vocPainPointsText).slice(0, 1400)}`,
            splitVoc.deepInsightMarkdown
              ? `底层消费洞察(L1-L4)：${splitVoc.deepInsightMarkdown.slice(0, 1400)}`
              : '',
          ]
            .filter(Boolean)
            .join('\n');
        })
        .join('\n\n====================\n\n');

      const out = await runModeBOrBriefAI(
        {
          mode,
          productInfo,
          videosContext: focusedScript
            ? `${videosContext}\n\n【重点参考脚本】\n${focusedScript.title}\n策略：${focusedScript.strategy}\n花字：${focusedScript.hookAndCaption}\n分镜：${focusedScript.fullStoryboard}`
            : videosContext,
          externalReviews: combinedExternalReviews,
        },
        (acc: string) => setStreamTail(acc.slice(-260)),
      );
      setResult(out);
      const prefix = mode === 'creator_brief' ? '达人拍片Brief' : '同款汇总策略';
      setStrategyName(
        `${spu || category}｜${chosenVideos.length}条联合(${videoCodesStr}) ${prefix}`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成失败，请重试');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveToTable06 = async (): Promise<void> => {
    if (!result || saving) return;
    setSaving(true);
    setErrorMsg('');
    try {
      const payload: Record<string, unknown> = {
        策略名称: strategyName.trim() || `${spu || category}｜联合策略`,
        产品品类: PRODUCT_CATEGORIES.includes(category as (typeof PRODUCT_CATEGORIES)[number])
          ? category
          : '其他/跨品类',
        '产品款(SPU)': spu.trim() || category,
        关联竞品视频编号: videoCodesStr || '-',
        '外部信源摘要(S2/S3/S4)': combinedExternalReviews.trim() || '无外部评价（纯站内多视频汇总）',
        跨源洞察与冲突对账: result.crossSourceInsights || '',
        P0必改卡单汇总: result.p0FixesSummary || '',
        '单品裂变总库(25-35条)': result.productFissionBank || '',
        对外达人Brief与禁词卡: result.creatorBrief || '',
        更新日期: Date.now(),
      };
      await createStrategyRecord(payload);
      setSavedOk(true);
      await onSaved();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '写入 06 表失败');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyBrief = async (text: string): Promise<void> => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBrief(true);
      window.setTimeout(() => setCopiedBrief(false), 1800);
    } catch {
      // clipboard fallback ignored
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-[1px] sm:p-6">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#DCE2DC] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECEFE9] bg-[#173F33] px-5 py-3.5 text-white">
          <div className="flex items-center gap-2.5">
            <Layers className="h-4 w-4 text-emerald-300" />
            <div>
              <h3 className="text-sm font-bold">
                同款爆款汇总策略 & 达人拍片 Brief（同步 06 表）
              </h3>
              <p className="text-[11px] text-emerald-100/80">
                跨视频 + 多渠道评价表格（亚马逊/Reddit/独立站）三角验证，沉淀 25–35 条单品裂变库与达人拍片 Brief
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('generate')}
              className={`rounded-md px-3 py-1 text-xs font-semibold ${
                tab === 'generate' ? 'bg-white text-[#173F33]' : 'bg-white/15 text-white'
              }`}
            >
              AI 生成与落表
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`rounded-md px-3 py-1 text-xs font-semibold ${
                tab === 'history' ? 'bg-white text-[#173F33]' : 'bg-white/15 text-white'
              }`}
            >
              06 表历史策略 ({savedStrategies.length})
            </button>
            <button
              type="button"
              onClick={onClose}
              className="ml-1 rounded-md p-1 text-white/80 hover:bg-white/15 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {errorMsg ? (
            <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
              {errorMsg}
            </div>
          ) : null}

          {tab === 'generate' ? (
            <div className="space-y-4">
              {/* 控制配置区 */}
              <div className="grid grid-cols-1 gap-3.5 rounded-xl border border-[#DCE6DF] bg-[#F7FAF8] p-4 lg:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-700">
                    生成模式
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-white p-1 ring-1 ring-[#DCE2DC]">
                    <button
                      type="button"
                      onClick={() => setMode('mode_b_strategy')}
                      className={`rounded-md px-2 py-1.5 text-xs font-semibold ${
                        mode === 'mode_b_strategy'
                          ? 'bg-[#173F33] text-white'
                          : 'text-slate-600'
                      }`}
                    >
                      同款汇总策略
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('creator_brief')}
                      className={`rounded-md px-2 py-1.5 text-xs font-semibold ${
                        mode === 'creator_brief'
                          ? 'bg-[#7A3E1D] text-white'
                          : 'text-slate-600'
                      }`}
                    >
                      达人拍片 Brief
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-700">
                    所属产品品类（大类）
                  </label>
                  <select
                    value={category}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setCategory(e.target.value)
                    }
                    className="w-full rounded-lg border border-[#DCE2DC] bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-[#173F33] focus:outline-none"
                  >
                    {PRODUCT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-700">
                    所属产品款 (SPU，不拆色码)
                  </label>
                  <input
                    type="text"
                    value={spu}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSpu(e.target.value)}
                    placeholder="如：赤足鞋-1388日常宽头款"
                    className="w-full rounded-lg border border-[#DCE2DC] bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-[#173F33] focus:outline-none"
                  />
                </div>
              </div>

              {/* 多选竞品视频 */}
              <div>
                <div className="mb-1.5 text-xs font-bold text-slate-800">
                  ① 勾选关联的竞品爆款视频（已选 {checkedIds.length} 条，最多联合 8 条完整传入 4T+VOC+底层洞察）
                </div>
                <div className="flex flex-wrap gap-2">
                  {allVideos.map((v: VideoRecord) => {
                    const checked = checkedIds.includes(v.id);
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => toggleId(v.id)}
                        className={`rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                          checked
                            ? 'border-[#173F33] bg-[#EEF5F1] font-semibold text-[#173F33]'
                            : 'border-[#DCE2DC] bg-white text-slate-600 hover:bg-[#FAFBF8]'
                        }`}
                      >
                        {checked ? '✓ ' : ''}
                        {v.videoCode} · {v.authorHandle}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 外部信源输入（直接填入 + 多格式表格上传） */}
              <ExternalReviewInput
                manualText={manualExternalReviews}
                onManualTextChange={setManualExternalReviews}
                uploadedSheets={uploadedExternalSheets}
                onUploadedSheetsChange={setUploadedExternalSheets}
                disabled={generating}
                rows={4}
                title="② 补充外部评价信源（支持粘贴文本 + 多格式表格上传，选填）"
              />

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={generating}
                  onClick={() => void handleGenerate()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#173F33] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E5242] disabled:opacity-50"
                >
                  {generating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {generating
                    ? 'AI 联合拆解生成中...'
                    : mode === 'creator_brief'
                      ? '一键生成双语达人拍片 Brief'
                      : '生成同款汇总策略'}
                </button>
                {streamTail ? (
                  <span className="truncate text-[11px] text-slate-500">
                    实时输出：{streamTail}
                  </span>
                ) : null}
              </div>

              {/* 生成结果 */}
              {result ? (
                <div className="space-y-4 border-t border-[#ECEFE9] pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <input
                        type="text"
                        value={strategyName}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                          setStrategyName(e.target.value)
                        }
                        className="w-full max-w-md rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 focus:outline-none"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyBrief(result.creatorBrief)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD9D0] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-[#EEF5F1]"
                      >
                        {copiedBrief ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedBrief ? '已复制达人 Brief' : '一键复制达人 Brief'}
                      </button>

                      <button
                        type="button"
                        disabled={saving || savedOk}
                        onClick={() => void handleSaveToTable06()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#173F33] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E5242] disabled:opacity-60"
                      >
                        {savedOk ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
                        {savedOk ? '已存入飞书 06 表 ✓' : saving ? '写入中...' : '一键存入飞书 06 表'}
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#DCE6DF] bg-[#F5F9F6] p-4">
                    <div className="mb-2 text-xs font-bold text-[#173F33]">
                      1. 对外达人 Brief & 美区禁词红线（可直接发给达人/外拍）
                    </div>
                    <MarkdownBlock content={result.creatorBrief} />
                  </div>

                  <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-4">
                    <div className="mb-2 text-xs font-bold text-amber-900">
                      2. P0 必改卡单汇总（拍前防踩坑）
                    </div>
                    <MarkdownBlock content={result.p0FixesSummary} />
                  </div>

                  <div className="rounded-xl border border-[#E3E6E0] bg-white p-4">
                    <div className="mb-2 text-xs font-bold text-slate-900">
                      3. 跨源洞察与冲突对账（多视频+外评三角验证）
                    </div>
                    <MarkdownBlock content={result.crossSourceInsights} />
                  </div>

                  <div className="rounded-xl border border-[#E3E6E0] bg-white p-4">
                    <div className="mb-2 text-xs font-bold text-slate-900">
                      4. 单品裂变总库（6驱 × 7载 × 6锤）
                    </div>
                    <MarkdownBlock content={result.productFissionBank} />
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-4">
              {savedStrategies.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#D6DDD8] bg-[#F8FAF8] py-12 text-center text-xs text-slate-500">
                  06 表暂无历史同款汇总策略，切换到「AI 生成与落表」创建第 1 份产品级汇总策略或达人 Brief 吧。
                </div>
              ) : (
                savedStrategies.map((st: StrategyRecord) => (
                  <div
                    key={st.id}
                    className="space-y-3 rounded-xl border border-[#E3E6E0] bg-[#FAFBF8] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECEFE9] pb-2.5">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="rounded bg-[#173F33] px-2 py-0.5 font-semibold text-white">
                            {st.productCategory}
                          </span>
                          {st.productSpu ? (
                            <span className="rounded bg-white px-2 py-0.5 font-medium text-slate-700 ring-1 ring-[#DCE2DC]">
                              {st.productSpu}
                            </span>
                          ) : null}
                          <span className="text-slate-500">关联视频：{st.linkedVideoCodes}</span>
                          <span className="text-slate-400">· {st.updatedDate}</span>
                        </div>
                        <h4 className="mt-1 text-sm font-bold text-slate-900">{st.strategyName}</h4>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyBrief(st.creatorBrief)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#CBD9D0] bg-white px-3 py-1.5 text-xs font-medium text-[#173F33] hover:bg-[#EEF5F1]"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        复制本策略达人 Brief
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                      <div className="rounded-lg border border-[#E3E6E0] bg-white p-3">
                        <div className="mb-1 text-[11px] font-bold text-[#173F33]">
                          对外达人 Brief
                        </div>
                        <MarkdownBlock content={st.creatorBrief} />
                      </div>
                      <div className="rounded-lg border border-[#E3E6E0] bg-white p-3">
                        <div className="mb-1 text-[11px] font-bold text-amber-900">
                          P0 必改卡单 & 跨源洞察
                        </div>
                        <MarkdownBlock
                          content={`${st.p0FixesSummary}\n\n${st.crossSourceInsights}`}
                        />
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
