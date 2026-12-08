import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, MessageSquareText } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { useWorkbench } from '@client/src/context/WorkbenchContext';
import { useSectionScrollSpy } from '@client/src/hooks/useSectionScrollSpy';
import { CommentCleaningBox } from '@client/src/components/CommentCleaningBox';
import {
  extractFrameSeconds,
  IssuesAndCommentsPanel,
  KeyframesPanel,
  parseSkeletonQuickSteps,
  SkeletonPanel,
  SummaryPanel,
} from '@client/src/components/ModulePanels';
import { parseCommentCleaning, parseSkeletonSections } from '@client/src/utils/bitableParser';

const ANALYSIS_SECTION_IDS = [
  'sec-overview',
  'sec-skeleton',
  'sec-issues',
  'sec-comments',
] as const;

const SectionHeading: React.FC<{ num: string; title: string; subtitle: string }> = ({
  num,
  title,
  subtitle,
}) => (
  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F1F5] pb-2.5">
    <div className="flex items-center gap-2.5">
      <span className="inline-flex h-6 min-w-[28px] items-center justify-center rounded-md bg-[#FF5E3A] px-2 text-xs font-extrabold text-white">
        {num}
      </span>
      <h2 className="text-[17px] font-bold text-[#1F2329]">{title}</h2>
    </div>
    <span className="text-[13px] text-[#646A73]">{subtitle}</span>
  </div>
);

export const VideoAnalysisPage: React.FC = () => {
  const { activeVideo, refresh, setManualHeroCollapsed } = useWorkbench();
  const location = useLocation();
  // 默认折叠评论表，避免刷屏
  const [commentsExpanded, setCommentsExpanded] = useState<boolean>(false);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState<number | null>(null);
  const [selectedStepIdx, setSelectedStepIdx] = useState<number | null>(null);

  useSectionScrollSpy(ANALYSIS_SECTION_IDS);

  useEffect(() => {
    setSelectedFrameIdx(null);
    setSelectedStepIdx(null);
  }, [activeVideo?.id]);

  const skeletonSteps = useMemo(() => {
    const { tableMarkdown } = parseSkeletonSections(activeVideo?.skeletonText ?? '');
    return parseSkeletonQuickSteps(tableMarkdown || activeVideo?.skeletonText || '');
  }, [activeVideo?.skeletonText]);

  const frameSecondsList = useMemo(
    () => (activeVideo?.keyframes ?? []).map((kf) => extractFrameSeconds(kf.name)),
    [activeVideo?.keyframes],
  );

  const handleStepSelect = (stepIdx: number, startSec: number | null): void => {
    setSelectedStepIdx(stepIdx);
    const totalFrames = frameSecondsList.length;
    if (totalFrames === 0) return;
    if (startSec !== null) {
      let bestIdx = 0;
      let bestDiff = Infinity;
      let hasTimedFrame = false;
      frameSecondsList.forEach((fSec, fIdx) => {
        if (fSec !== null) {
          hasTimedFrame = true;
          const diff = Math.abs(fSec - startSec);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestIdx = fIdx;
          }
        }
      });
      if (hasTimedFrame) {
        setSelectedFrameIdx(bestIdx);
        return;
      }
    }
    const denom = Math.max(1, skeletonSteps.length - 1);
    const fallbackIdx = Math.min(totalFrames - 1, Math.round((stepIdx / denom) * (totalFrames - 1)));
    setSelectedFrameIdx(fallbackIdx);
  };

  const handleFrameSelect = (frameIdx: number, sec: number | null): void => {
    setSelectedFrameIdx(frameIdx);
    const totalSteps = skeletonSteps.length;
    if (totalSteps === 0) return;
    if (sec !== null) {
      let bestStep = 0;
      let bestDiff = Infinity;
      let hasTimedStep = false;
      skeletonSteps.forEach((step) => {
        if (step.startSec !== null) {
          hasTimedStep = true;
          const diff = Math.abs(step.startSec - sec);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestStep = step.idx;
          }
        }
      });
      if (hasTimedStep) {
        setSelectedStepIdx(bestStep);
        return;
      }
    }
    const denom = Math.max(1, frameSecondsList.length - 1);
    const fallbackStep = Math.min(totalSteps - 1, Math.round((frameIdx / denom) * (totalSteps - 1)));
    setSelectedStepIdx(fallbackStep);
  };

  // 若用户直接通过侧栏点“04 评论区高价值原声摘录”跳转，自动展开评论明细并折叠顶部头卡
  useEffect(() => {
    if (location.hash === '#sec-comments') {
      setCommentsExpanded(true);
      setManualHeroCollapsed(true);
    }
  }, [location.hash, setManualHeroCollapsed]);

  const commentSummary = useMemo(
    () => parseCommentCleaning(activeVideo?.commentsText ?? ''),
    [activeVideo?.commentsText],
  );

  if (!activeVideo) {
    return (
      <div className="py-16 text-center text-xs text-slate-400">
        当前筛选下暂无样片，请点击顶部「录新视频」
      </div>
    );
  }

  const handleToggleComments = (): void => {
    setCommentsExpanded((prev) => {
      const next = !prev;
      if (next) {
        setManualHeroCollapsed(true);
      }
      return next;
    });
  };

  return (
    <div className="space-y-8">
      {/* 01 关键帧与 4T 总评 */}
      <section id="sec-overview" className="scroll-mt-28 space-y-4">
        <SectionHeading
          num="01"
          title="关键帧与 4T 总评"
          subtitle="一句看懂爆量视觉锤 + 4T 四力诊断 + 全片 5 张关键帧实拍对照"
        />
        <SummaryPanel video={activeVideo} />
        <KeyframesPanel
          video={activeVideo}
          highlightedFrameIdx={selectedFrameIdx}
          onFrameSelect={handleFrameSelect}
        />
      </section>

      {/* 02 骨架 6 栏对照 */}
      <section id="sec-skeleton" className="scroll-mt-28">
        <SectionHeading
          num="02"
          title="骨架 6 栏对照"
          subtitle="口播与画面独立成栏，逐段标出爆因、短板与我方改拍动作"
        />
        <SkeletonPanel
          video={activeVideo}
          highlightedStepIdx={selectedStepIdx}
          onStepSelect={handleStepSelect}
        />
      </section>

      {/* 03 核心不足必改清单 */}
      <section id="sec-issues" className="scroll-mt-28">
        <SectionHeading
          num="03"
          title="核心不足必改清单"
          subtitle="对照画面与评论实证锁定翻车点，下游仿写必须逐条修复"
        />
        <IssuesAndCommentsPanel video={activeVideo} showComments={false} />
      </section>

      {/* 04 评论区高价值原声摘录（默认折叠，支持展开与恢复被过滤水评） */}
      <section id="sec-comments" className="scroll-mt-28">
        <SectionHeading
          num="04"
          title="评论区高价值原声摘录（默认折叠 · 可展开恢复）"
          subtitle="保留 @账号 溯源，自动隔离纯表情与泛赞水评，支持一键展开或恢复"
        />

        <div className="overflow-hidden rounded-xl border border-[#ECEEF2] bg-white">
          <button
            type="button"
            onClick={handleToggleComments}
            className="flex w-full flex-wrap items-center justify-between gap-2 bg-[#F7F8FA] px-4 py-3 text-left transition-colors hover:bg-[#FFF2EE]/60"
          >
            <div className="flex flex-wrap items-center gap-2">
              <MessageSquareText className="h-4 w-4 text-[#FF5E3A]" />
              <span className="text-sm font-bold text-[#1F2329]">
                评论区高信号原声汇总（点击{commentsExpanded ? '收起' : '展开'}明细）
              </span>
              <span className="rounded bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-600 ring-1 ring-[#ECEEF2]">
                实采原始 {commentSummary.rawCount} 条 · 高信号 {commentSummary.keptRows.length} 条 · 已过滤{' '}
                {commentSummary.filteredRows.length} 条
              </span>
            </div>
            <span className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-semibold text-[#FF5E3A]">
              {commentsExpanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  折叠评论表
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  展开查看评论与恢复噪音
                </>
              )}
            </span>
          </button>

          {commentsExpanded ? (
            <div className="border-t border-[#ECEEF2] p-4">
              <CommentCleaningBox
                commentsText={activeVideo.commentsText}
                video={activeVideo}
                onRefresh={(id) => refresh(id, true)}
              />
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
};