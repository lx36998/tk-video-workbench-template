import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Eye,
  EyeOff,
  Filter,
  Loader2,
  PlusCircle,
  RotateCcw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { CleanedCommentRow, VideoRecord } from '@shared/api.interface';
import { parseCommentCleaning } from '@client/src/utils/bitableParser';
import { ExternalReviewInput } from '@client/src/components/ExternalReviewInput';
import {
  mergeExternalReviewsLines,
  type ParsedReviewSheet,
} from '@client/src/utils/reviewSpreadsheetParser';
import {
  runIncrementalVocRefresh,
  updateVideoBreakdownRecord,
} from '@client/src/api/bitableBoard';

function escapePipeCell(val: string): string {
  return (val || '').replace(/\|/g, '/').replace(/\r?\n+/g, ' ').trim();
}

function buildMergedCommentsMarkdown(params: {
  keptRows: CleanedCommentRow[];
  remainingFiltered: CleanedCommentRow[];
  extraLines: string[];
  intentStatsLine?: string;
  footerNote?: string;
}): string {
  const extraRows: CleanedCommentRow[] = params.extraLines.map((line, i) => ({
    id: `extra-${i}`,
    likes: '补充',
    likesNum: 0,
    speaker: '外部S2-S4',
    enText: line,
    zhText: '',
    signalType: '外部补充原声',
  }));

  const allKept = [...params.keptRows, ...extraRows];
  const keptCount = allKept.length;
  const filteredCount = params.remainingFiltered.length;
  const rawCount = keptCount + filteredCount;
  const noiseRatio = rawCount > 0 ? ((filteredCount / rawCount) * 100).toFixed(1) : '0.0';

  const lines: string[] = [
    `【评论预清洗统计】实采原始 ${rawCount} 条｜高信号留存 ${keptCount} 条｜过滤低信息水评 ${filteredCount} 条（噪音比 ${noiseRatio}%）`,
  ];
  if (params.intentStatsLine) {
    lines.push(`【购买意图热词统计】${params.intentStatsLine}`);
  }
  lines.push('');
  lines.push('| 点赞 | 发言人 | 英文原话 | 中文翻译 | 信号类型 |');
  lines.push('| :--- | :--- | :--- | :--- | :--- |');

  for (const row of allKept) {
    lines.push(
      `| ${escapePipeCell(row.likes)} | ${escapePipeCell(row.speaker)} | ${escapePipeCell(row.enText)} | ${escapePipeCell(row.zhText || '-')} | ${escapePipeCell(row.signalType || '保留')} |`,
    );
  }

  if (params.remainingFiltered.length > 0) {
    lines.push('');
    lines.push('【已过滤低信息评论（留档可恢复）】');
    for (const row of params.remainingFiltered) {
      lines.push(
        `- [点赞${row.likes}｜${row.filterReason || '低信息'}] ${row.speaker}: ${escapePipeCell(row.enText)}`,
      );
    }
  }

  if (params.footerNote) {
    lines.push('');
    lines.push(`说明：${params.footerNote}`);
  }

  return lines.join('\n');
}

export const CommentCleaningBox: React.FC<{
  commentsText: string;
  video?: VideoRecord;
  onRefresh?: (preferVideoId?: string) => Promise<void>;
}> = ({ commentsText, video, onRefresh }) => {
  const [restoredIds, setRestoredIds] = useState<string[]>([]);
  const [showFiltered, setShowFiltered] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  const [showExtraEditor, setShowExtraEditor] = useState<boolean>(false);
  const [extraReviewsText, setExtraReviewsText] = useState<string>('');
  const [uploadedSheets, setUploadedSheets] = useState<ParsedReviewSheet[]>([]);
  const [recalcLoading, setRecalcLoading] = useState<boolean>(false);
  const [recalcStatus, setRecalcStatus] = useState<string>('');
  const [recalcError, setRecalcError] = useState<string>('');

  const parsed = useMemo(() => parseCommentCleaning(commentsText), [commentsText]);

  const activeKeptRows = useMemo(() => {
    const restoredSet = new Set(restoredIds);
    const restored = parsed.filteredRows
      .filter((r: CleanedCommentRow) => restoredSet.has(r.id))
      .map((r: CleanedCommentRow) => ({ ...r, signalType: '已人工恢复' }));
    return [...parsed.keptRows, ...restored];
  }, [parsed, restoredIds]);

  const remainingFiltered = useMemo(() => {
    const restoredSet = new Set(restoredIds);
    return parsed.filteredRows.filter((r: CleanedCommentRow) => !restoredSet.has(r.id));
  }, [parsed, restoredIds]);

  const extraLines = useMemo(
    () => mergeExternalReviewsLines(extraReviewsText, uploadedSheets),
    [extraReviewsText, uploadedSheets],
  );

  const canIncrementalSync = Boolean(video && onRefresh);
  const hasPendingChanges = restoredIds.length > 0 || extraLines.length > 0;

  const handleToggleRestore = (rowId: string): void => {
    setRestoredIds((prev: string[]) =>
      prev.includes(rowId) ? prev.filter((id: string) => id !== rowId) : [...prev, rowId],
    );
  };

  const handleCopyKept = async (): Promise<void> => {
    if (activeKeptRows.length === 0) return;
    const text = activeKeptRows
      .map(
        (r: CleanedCommentRow) =>
          `[${r.likes}赞] ${r.speaker}: ${r.enText}${r.zhText ? ` (${r.zhText})` : ''}`,
      )
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard fallback ignored
    }
  };

  const handleSaveAndRecalcVoc = async (): Promise<void> => {
    if (!video || !onRefresh || !hasPendingChanges || recalcLoading) return;
    setRecalcLoading(true);
    setRecalcError('');
    setRecalcStatus('正在将补充原声与恢复项写入飞书 01 表...');

    try {
      const mergedMarkdown = buildMergedCommentsMarkdown({
        keptRows: activeKeptRows,
        remainingFiltered,
        extraLines,
        intentStatsLine: parsed.intentStatsLine,
        footerNote: parsed.footerNote,
      });

      await updateVideoBreakdownRecord(video.id, {
        评论区高价值原声摘录: mergedMarkdown,
      });

      setRecalcStatus('正在基于最新原声增量重算「受众画像」「痛点VOC」「核心痛点裂变」...');
      const vocResult = await runIncrementalVocRefresh(
        {
          videoTitle: video.title,
          transcript: (video.skeletonText || video.summaryText || '').slice(0, 1200),
          mergedComments: mergedMarkdown,
        },
        (acc) => {
          if (acc.length > 0) {
            setRecalcStatus(`AI 增量重算输出中（已接收 ${acc.length} 字符）...`);
          }
        },
      );

      const patchFields: Record<string, unknown> = {};
      if (vocResult.vocAudienceText?.trim()) {
        patchFields['受众画像洞察（评论与账号）'] = vocResult.vocAudienceText.trim();
      }
      if (vocResult.vocPainPointsText?.trim()) {
        patchFields['痛点/痒点/爽点转化洞察（VOC）'] = vocResult.vocPainPointsText.trim();
      }
      if (vocResult.painPointFissionText?.trim()) {
        patchFields['核心痛点多维裂变（5维10写法）'] = vocResult.painPointFissionText.trim();
      }

      if (Object.keys(patchFields).length === 0) {
        throw new Error('AI 未返回有效的受众/痛点/裂变更新内容，请检查输入后重试。');
      }

      setRecalcStatus('正在回写重算后的受众、痛点与裂变 3 列至飞书 01 表...');
      await updateVideoBreakdownRecord(video.id, patchFields);

      setExtraReviewsText('');
      setUploadedSheets([]);
      setRestoredIds([]);
      setShowExtraEditor(false);
      await onRefresh(video.id);
      setRecalcStatus('已完成：补充评价入库并刷新受众画像、痛点 VOC 与多维裂变！');
    } catch (err) {
      const message = err instanceof Error ? err.message : '增量重算失败，请稍后重试';
      setRecalcError(message);
      setRecalcStatus('');
    } finally {
      setRecalcLoading(false);
    }
  };

  const renderExtraPanel = (): React.ReactNode => {
    if (!canIncrementalSync) return null;
    if (!showExtraEditor && !recalcStatus && !recalcError) return null;

    return (
      <div className="rounded-lg border border-[#DCE6DF] bg-[#F8FAF8] p-3.5 text-xs">
        {showExtraEditor ? (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-bold text-[#173F33]">
                <PlusCircle className="h-3.5 w-3.5 text-[#FF5E3A]" />
                补充外部评价 / 差评（S2 Amazon · S3 Reddit · S4 竞品 · S5 客服异议）
              </span>
              <span className="text-[11px] text-slate-500">每行一条，保存后自动重算受众与痛点 VOC</span>
            </div>

            {restoredIds.length > 0 ? (
              <div className="rounded bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800">
                已勾选恢复 {restoredIds.length} 条原被过滤评论，将随同保存进入高信号表并参与重算。
              </div>
            ) : null}

            <ExternalReviewInput
              manualText={extraReviewsText}
              onManualTextChange={setExtraReviewsText}
              uploadedSheets={uploadedSheets}
              onUploadedSheetsChange={setUploadedSheets}
              compact
              rows={3}
              disabled={recalcLoading}
              title="外部原声双入口补充（直接粘贴 + .xlsx/.csv/.tsv 表格上传）"
              helperText="保存后将与上方高信号评论及勾选恢复项合并写入飞书 01 表，并自动触发受众/VOC/痛点裂变重算（非中文原声请在 AI 重算后核对双语译文）。"
              placeholder={
                '粘贴补充原始评价（每行 1 条，建议带来源与译文），例如：\n[Amazon 2星] Half sizes aren\'t available so 8.5 feels cramped (没有半码，8.5脚偏挤)\n[Reddit] Wide toe box looks casual at hospital shift but sole lacks cushion on concrete (宽鞋头舒服但水泥地长班偏硬)'
              }
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                当前待增量入库：{restoredIds.length} 条恢复 + {extraLines.length} 条外部补充
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowExtraEditor(false)}
                  disabled={recalcLoading}
                  className="rounded border border-slate-200 bg-white px-2.5 py-1 text-slate-600 hover:bg-slate-50"
                >
                  收起
                </button>
                <button
                  type="button"
                  disabled={!hasPendingChanges || recalcLoading}
                  onClick={() => void handleSaveAndRecalcVoc()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF5E3A] px-3 py-1.5 font-semibold text-white transition-colors hover:bg-[#E84D2B] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {recalcLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {recalcLoading ? '正在保存并重算...' : '保存恢复项与外部原声并重算 VOC'}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {recalcStatus ? (
          <div className="mt-2 flex items-center gap-1.5 rounded bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800">
            {recalcLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            <span>{recalcStatus}</span>
          </div>
        ) : null}

        {recalcError ? (
          <div className="mt-2 flex items-center gap-1.5 rounded bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{recalcError}</span>
          </div>
        ) : null}
      </div>
    );
  };

  if (parsed.rawCount === 0) {
    return (
      <div className="space-y-3">
        <div className="rounded-lg border border-dashed border-[#D6DDD8] bg-[#F8FAF8] px-4 py-5 text-center text-xs text-slate-500">
          <div>{commentsText || '暂无实采评论原文'}</div>
          {canIncrementalSync ? (
            <button
              type="button"
              onClick={() => setShowExtraEditor((p) => !p)}
              className="mt-3 inline-flex items-center gap-1 rounded-lg border border-[#FF5E3A]/40 bg-white px-3 py-1 text-xs font-semibold text-[#FF5E3A] hover:bg-[#FFF2EE]"
            >
              <PlusCircle className="h-3.5 w-3.5" />
              补充外部评价(S2/S3/S4)并生成 VOC
            </button>
          ) : null}
        </div>
        {renderExtraPanel()}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* 清洗统计摘要条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#DCE6DF] bg-[#F5F9F6] px-3.5 py-2.5 text-[13.5px]">
        <div className="flex flex-wrap items-center gap-2 text-slate-700">
          <span className="inline-flex items-center gap-1 rounded bg-[#173F33] px-2 py-0.5 text-xs font-semibold text-white">
            <Filter className="h-3 w-3" />
            评论预清洗统计
          </span>
          <span>
            实采原始 <strong>{parsed.rawCount}</strong> 条
          </span>
          <span>·</span>
          <span className="text-emerald-800">
            高信号留存 <strong>{activeKeptRows.length}</strong> 条
          </span>
          <span>·</span>
          <span className="text-slate-500">
            已过滤低信息水评 <strong>{remainingFiltered.length}</strong> 条（噪音比{' '}
            {parsed.rawCount > 0
              ? ((remainingFiltered.length / parsed.rawCount) * 100).toFixed(1)
              : '0.0'}
            %）
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {parsed.filteredRows.length > 0 ? (
            <button
              type="button"
              onClick={() => setShowFiltered((p: boolean) => !p)}
              className="inline-flex items-center gap-1 rounded border border-[#CBD9D0] bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-[#EEF5F1]"
            >
              {showFiltered ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
              {showFiltered
                ? '收起已过滤噪音'
                : `查看已过滤评论 (${remainingFiltered.length})`}
            </button>
          ) : null}

          {canIncrementalSync ? (
            <button
              type="button"
              onClick={() => setShowExtraEditor((p: boolean) => !p)}
              className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[11px] font-semibold ${
                hasPendingChanges || showExtraEditor
                  ? 'border-[#FF5E3A] bg-[#FFF2EE] text-[#FF5E3A]'
                  : 'border-[#CBD9D0] bg-white text-[#173F33] hover:border-[#FF5E3A] hover:text-[#FF5E3A]'
              }`}
            >
              <PlusCircle className="h-3 w-3" />
              补充外部评价 / 重算 VOC{restoredIds.length > 0 ? ` (${restoredIds.length})` : ''}
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => void handleCopyKept()}
            className="inline-flex items-center gap-1 rounded border border-[#CBD9D0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#173F33] hover:bg-[#EEF5F1]"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
            {copied ? '已复制高信号原声' : '复制高信号原声'}
          </button>
        </div>
      </div>

      {/* 购买意图结构统计胶囊条 */}
      {parsed.intentStatsLine ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200/80 bg-amber-50/70 px-3.5 py-2 text-xs text-amber-950">
          <span className="inline-flex shrink-0 items-center gap-1 rounded bg-amber-600 px-2 py-0.5 text-[11px] font-bold text-white">
            <TrendingUp className="h-3 w-3" />
            购买意图结构
          </span>
          <span className="font-medium leading-relaxed">{parsed.intentStatsLine}</span>
        </div>
      ) : null}

      {renderExtraPanel()}

      {/* 高信号评论表 */}
      <div className="overflow-x-auto rounded-lg border border-[#E3E6E0]">
        <table className="min-w-full border-collapse text-left text-[13.5px]">
          <thead className="bg-[#F2F5F1] text-slate-700">
            <tr>
              <th className="w-16 px-3 py-2 font-semibold">点赞</th>
              <th className="w-36 px-3 py-2 font-semibold">发言人</th>
              <th className="px-3 py-2 font-semibold">英文原话</th>
              {activeKeptRows.some((r: CleanedCommentRow) => Boolean(r.zhText)) ? (
                <th className="px-3 py-2 font-semibold">中文翻译</th>
              ) : null}
              <th className="w-36 px-3 py-2 font-semibold">信号类型</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ECEFE9] bg-white">
            {activeKeptRows.map((row: CleanedCommentRow) => {
              const wasRestored = restoredIds.includes(row.id);
              const showZhCol = activeKeptRows.some((r: CleanedCommentRow) => Boolean(r.zhText));
              return (
                <tr key={row.id} className="hover:bg-[#F8FAF8]">
                  <td className="px-3 py-2 font-semibold text-[#173F33]">{row.likes}</td>
                  <td className="px-3 py-2 font-mono text-xs text-slate-600">{row.speaker}</td>
                  <td className="px-3 py-2 text-slate-800">{row.enText}</td>
                  {showZhCol ? (
                    <td className="px-3 py-2 text-slate-600">{row.zhText || '-'}</td>
                  ) : null}
                  <td className="px-3 py-2">
                    <span className="rounded bg-[#F0F3EF] px-2 py-0.5 text-xs text-slate-700">
                      {wasRestored ? '已人工恢复' : row.signalType}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* 可逆留档：已过滤低信息评论 */}
      {showFiltered && parsed.filteredRows.length > 0 ? (
        <div className="rounded-lg border border-amber-200/80 bg-amber-50/40 p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-amber-900">
            <span>已过滤的低信息噪音评论（保留全量，支持点按恢复到高信号表）</span>
            {canIncrementalSync && restoredIds.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowExtraEditor(true)}
                className="inline-flex items-center gap-1 rounded bg-[#FF5E3A] px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-[#E84D2B]"
              >
                去保存恢复项并重算 VOC →
              </button>
            ) : null}
          </div>
          <div className="space-y-1.5">
            {parsed.filteredRows.map((row: CleanedCommentRow) => {
              const isRestored = restoredIds.includes(row.id);
              return (
                <div
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-100 bg-white px-3 py-1.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="mr-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                      {row.filterReason || '低信息'}
                    </span>
                    <span className="mr-2 font-semibold text-slate-700">[{row.likes}赞]</span>
                    <span className="mr-2 font-mono text-[11px] text-slate-500">
                      {row.speaker}
                    </span>
                    <span className={isRestored ? 'text-emerald-700 line-through' : 'text-slate-700'}>
                      {row.enText}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleRestore(row.id)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${
                      isRestored
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'border border-[#CBD9D0] bg-[#FAFBF8] text-slate-700 hover:bg-[#EEF5F1]'
                    }`}
                  >
                    <RotateCcw className="h-3 w-3" />
                    {isRestored ? '已恢复（点此撤回）' : '恢复到高信号'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {parsed.footerNote ? (
        <div className="text-[11px] text-slate-500">说明：{parsed.footerNote}</div>
      ) : null}
    </div>
  );
};
