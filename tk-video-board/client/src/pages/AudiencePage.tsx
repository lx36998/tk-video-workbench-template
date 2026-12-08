import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Lightbulb, Users } from 'lucide-react';
import { useWorkbench } from '@client/src/context/WorkbenchContext';
import { useSectionScrollSpy } from '@client/src/hooks/useSectionScrollSpy';
import { MarkdownBlock } from '@client/src/components/MarkdownBlock';
import { splitVocPainAndDeepInsight } from '@client/src/utils/bitableParser';

const AUDIENCE_SECTION_IDS = ['sec-profile', 'sec-insight'] as const;

export const AudiencePage: React.FC = () => {
  const { activeVideo, setManualHeroCollapsed } = useWorkbench();
  const [showFallbackRaw, setShowFallbackRaw] = useState<boolean>(false);

  useSectionScrollSpy(AUDIENCE_SECTION_IDS);

  const splitVoc = useMemo(
    () => splitVocPainAndDeepInsight(activeVideo?.vocPainPointsText ?? ''),
    [activeVideo?.vocPainPointsText],
  );

  if (!activeVideo) {
    return <div className="py-16 text-center text-xs text-slate-400">当前筛选下暂无样片</div>;
  }

  return (
    <div className="space-y-8">
      {/* 01 受众画像洞察 */}
      <section id="sec-profile" className="scroll-mt-28 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F1F5] pb-3">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 inline-flex h-6 min-w-[28px] items-center justify-center rounded-md bg-[#FF5E3A] px-2 text-xs font-extrabold text-white">
              01
            </span>
            <div>
              <h2 className="flex items-center gap-2 text-[17px] font-bold text-[#1F2329]">
                <Users className="h-4 w-4 text-[#FF5E3A]" />
                受众画像洞察（6 列 CEP 去脑补表）
              </h2>
              <p className="mt-0.5 text-[13.5px] text-[#646A73]">
                严格按 5 类互斥交易角色 + 实证特征 + 触发情境(CEP)与外显情绪 + 5A 认知阶段 + 旧替代方案逐条对齐原声证据
              </p>
            </div>
          </div>
          <span className="rounded bg-[#FFF2EE] px-2.5 py-1 text-xs font-semibold text-[#FF5E3A]">
            去脑补 / CEP 实证
          </span>
        </div>

        <MarkdownBlock
          content={activeVideo.vocAudienceText}
          emptyText="暂未填写受众画像洞察（请在 01 表「受众画像洞察（评论与账号）」列补充）"
          className="[&_table]:min-w-[1000px] [&_td:last-child]:min-w-[280px]"
        />
      </section>

      {/* 02 底层消费洞察 */}
      <section id="sec-insight" className="scroll-mt-28 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F1F5] pb-3">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 inline-flex h-6 min-w-[28px] items-center justify-center rounded-md bg-[#FF5E3A] px-2 text-xs font-extrabold text-white">
              02
            </span>
            <div>
              <h2 className="flex items-center gap-2 text-[17px] font-bold text-[#1F2329]">
                <Lightbulb className="h-4 w-4 text-[#FF5E3A]" />
                底层消费洞察（4 列 L1–L4：现象 → 关键推导 → 底层洞察与最小补证）
              </h2>
              <p className="mt-0.5 text-[13.5px] text-[#646A73]">
                从矛盾行为反推浅层归因的误判，区分单视频 L1 假设与跨信源实证，给出可验证的最小补证路径
              </p>
            </div>
          </div>
          <span className="rounded bg-[#EEF5FF] px-2.5 py-1 text-xs font-semibold text-[#2F6FED]">
            L1–L4 证据分级
          </span>
        </div>

        {splitVoc.deepInsightMarkdown && !splitVoc.deepInsightMarkdown.trim().startsWith('⏳') ? (
          <MarkdownBlock
            content={splitVoc.deepInsightMarkdown}
            className="[&_table]:min-w-[920px]"
          />
        ) : activeVideo.isDraftOnly || activeVideo.vocPainPointsText.trim().startsWith('⏳') ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-5 text-xs text-amber-900">
            ⏳ 当前视频仍在后台并发生成「痛点/痒点/爽点(VOC)」与「02 底层消费洞察（L1–L4）」，看板每 2.5s 自动刷新，完成后将自动在此展示。
          </div>
        ) : (
          <div className="space-y-3 rounded-xl border border-dashed border-[#D8DCE6] bg-[#F7F8FA] p-5 text-xs text-slate-600">
            <div>
              该记录暂未识别到独立的「💡 底层消费洞察」分栏标题（可能仍与 VOC 主表合并排版）。
            </div>
            <button
              type="button"
              onClick={() => {
                setShowFallbackRaw((p) => {
                  const next = !p;
                  if (next) setManualHeroCollapsed(true);
                  return next;
                });
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 font-semibold text-[#1F2329]"
            >
              {showFallbackRaw ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  收起完整 VOC 原文
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  展开查看 01 表 VOC 完整内容
                </>
              )}
            </button>
            {showFallbackRaw ? (
              <div className="rounded-xl bg-white p-4">
                <MarkdownBlock content={activeVideo.vocPainPointsText} />
              </div>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
};