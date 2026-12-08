import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, MessageSquareText, Target } from 'lucide-react';
import { useWorkbench } from '@client/src/context/WorkbenchContext';
import { useSectionScrollSpy } from '@client/src/hooks/useSectionScrollSpy';
import { CommentCleaningBox } from '@client/src/components/CommentCleaningBox';
import { MarkdownBlock } from '@client/src/components/MarkdownBlock';
import { PainPointFissionPanel } from '@client/src/components/ModulePanels';
import { parseCommentCleaning, splitVocPainAndDeepInsight } from '@client/src/utils/bitableParser';

const PAIN_SECTION_IDS = ['sec-voc', 'sec-fission'] as const;

export const PainAnalysisPage: React.FC = () => {
  const { activeVideo, refresh, setManualHeroCollapsed } = useWorkbench();
  const [commentsExpanded, setCommentsExpanded] = useState<boolean>(false);

  useSectionScrollSpy(PAIN_SECTION_IDS);

  const splitVoc = useMemo(
    () => splitVocPainAndDeepInsight(activeVideo?.vocPainPointsText ?? ''),
    [activeVideo?.vocPainPointsText],
  );
  const commentSummary = useMemo(
    () => parseCommentCleaning(activeVideo?.commentsText ?? ''),
    [activeVideo?.commentsText],
  );

  if (!activeVideo) {
    return <div className="py-16 text-center text-xs text-slate-400">当前筛选下暂无样片</div>;
  }

  return (
    <div className="space-y-8">
      {/* 01 痛点/痒点/爽点转化洞察（VOC） */}
      <section id="sec-voc" className="scroll-mt-28 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F1F5] pb-3">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 inline-flex h-6 min-w-[28px] items-center justify-center rounded-md bg-[#FF5E3A] px-2 text-xs font-extrabold text-white">
              01
            </span>
            <div>
              <h2 className="flex items-center gap-2 text-[17px] font-bold text-[#1F2329]">
                <Target className="h-4 w-4 text-[#FF5E3A]" />
                痛点 / 痒点 / 爽点转化洞察（VOC · 5 列 JTBD 四力 P0–P2）
              </h2>
              <p className="mt-0.5 text-[13.5px] text-[#646A73]">
                优先锁死 P0 必改卡单阻力；底层消费洞察表可在左侧「观众分析 → 02 底层消费洞察」查看
              </p>
            </div>
          </div>
          <span className="rounded bg-[#FFF2EE] px-2.5 py-1 text-xs font-semibold text-[#FF5E3A]">
            推力 · 拉力 · 验证 · 焦虑 · 旧习惯
          </span>
        </div>

        {activeVideo.isDraftOnly &&
        (!activeVideo.vocPainPointsText.trim() ||
          activeVideo.vocPainPointsText.trim().startsWith('⏳')) ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-5 text-xs text-amber-900">
            ⏳ 当前视频仍在后台并发提炼「痛点 / 痒点 / 爽点转化洞察（VOC）与底层消费洞察」，看板每 2.5s 自动刷新，完成后将自动点亮展示。
          </div>
        ) : (
          <MarkdownBlock
            content={splitVoc.jtbdMarkdown || activeVideo.vocPainPointsText}
            emptyText="暂未填写 VOC 痛点/痒点/爽点转化洞察"
            className="[&_table]:min-w-[960px]"
          />
        )}

        {/* 可折叠高信号原声 */}
        <div className="overflow-hidden rounded-xl border border-[#ECEEF2] bg-white">
          <button
            type="button"
            onClick={() => {
              setCommentsExpanded((prev) => {
                const next = !prev;
                if (next) setManualHeroCollapsed(true);
                return next;
              });
            }}
            className="flex w-full flex-wrap items-center justify-between gap-2 bg-[#F7F8FA] px-4 py-3 text-left transition-colors hover:bg-[#FFF2EE]/60"
          >
            <div className="flex flex-wrap items-center gap-2">
              <MessageSquareText className="h-4 w-4 text-[#FF5E3A]" />
              <span className="text-sm font-bold text-[#1F2329]">
                评论区高信号原声（已自动隔离纯表情/泛赞水评，支持展开恢复）
              </span>
              <span className="rounded bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-600 ring-1 ring-[#ECEEF2]">
                原始 {commentSummary.rawCount} 条 · 高信号 {commentSummary.keptRows.length} 条 · 已过滤{' '}
                {commentSummary.filteredRows.length} 条
              </span>
            </div>
            <span className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-semibold text-[#FF5E3A]">
              {commentsExpanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  收起原声表
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  展开查看原声与恢复误杀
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

      {/* 02 痛点三维裂变灵感库 */}
      <section id="sec-fission" className="scroll-mt-28 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F1F5] pb-3">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 inline-flex h-6 min-w-[28px] items-center justify-center rounded-md bg-[#FF5E3A] px-2 text-xs font-extrabold text-white">
              02
            </span>
            <div>
              <h2 className="text-[17px] font-bold text-[#1F2329]">
                痛点三维裂变灵感库（6 购买驱动轴 × 7 内容载体 × 6 视觉锤）
              </h2>
              <p className="mt-0.5 text-[13.5px] text-[#646A73]">
                按评论证据水位弹性裂变 8–20 种不重样开拍切角，无新证据即停机，杜绝同义词凑数
              </p>
            </div>
          </div>
        </div>

        <PainPointFissionPanel video={activeVideo} />
      </section>
    </div>
  );
};