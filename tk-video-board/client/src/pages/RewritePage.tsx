import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Layers,
  Send,
  ShieldAlert,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type { ScriptRecord } from '@shared/api.interface';
import { useWorkbench } from '@client/src/context/WorkbenchContext';
import { formatStructuredFieldText, MarkdownBlock, PropsChecklistCard } from '@client/src/components/MarkdownBlock';
import { ScriptCopilotDrawer } from '@client/src/components/ScriptCopilotDrawer';
import { parseScriptCopyBlocks, scanBannedWords } from '@client/src/utils/bitableParser';

export type RewriteSection = 'scripts' | 'modeb';

export const RewritePage: React.FC<{ section: RewriteSection }> = ({ section }) => {
  const {
    activeVideo,
    activeVideoScripts,
    filteredScripts,
    filteredStrategies,
    pendingExpBanner,
    setPendingExpBanner,
    openModeBDrawer,
    refresh,
  } = useWorkbench();

  const navigate = useNavigate();
  const [selectedId, setSelectedId] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [copilotOpen, setCopilotOpen] = useState<boolean>(false);
  const [copilotTab, setCopilotTab] = useState<'copilot' | 'dispatch'>('copilot');

  const scriptList: ScriptRecord[] = activeVideo ? activeVideoScripts : filteredScripts;

  useEffect(() => {
    setSelectedId('');
  }, [activeVideo?.id]);

  const currentScript: ScriptRecord | null = useMemo(() => {
    if (scriptList.length === 0) return null;
    return scriptList.find((s) => s.id === selectedId) ?? scriptList[0];
  }, [scriptList, selectedId]);

  const bannedHits = useMemo(() => {
    if (!currentScript) return [];
    return scanBannedWords(`${currentScript.hookAndCaption}\n${currentScript.fullStoryboard}`);
  }, [currentScript]);

  const copyBlocks = useMemo(
    () => (currentScript ? parseScriptCopyBlocks(currentScript) : null),
    [currentScript],
  );

  const handleCopy = async (text: string, key: string): Promise<void> => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(''), 1600);
    } catch {
      // ignore
    }
  };

  if (section === 'modeb') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F1F5] pb-3">
          <div>
            <h2 className="flex items-center gap-2 text-[17px] font-bold text-[#1F2329]">
              <Layers className="h-4 w-4 text-[#FF5E3A]" />
              06 同款爆款汇总策略 & 达人拍片 Brief
            </h2>
            <p className="mt-0.5 text-[13.5px] text-[#646A73]">
              汇总 2–5 条同款爆款 + 外部评价/表格沉淀 25–35 条单品裂变库，或一键生成海外达人拍片 Brief
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() =>
                openModeBDrawer(
                  'mode_b_strategy',
                  currentScript,
                  activeVideo ? [activeVideo.id] : [],
                )
              }
              className="inline-flex items-center gap-1 rounded-lg bg-[#FF5E3A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#E84D2B]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              发起同款汇总分析
            </button>
            <button
              type="button"
              onClick={() =>
                openModeBDrawer(
                  'creator_brief',
                  currentScript,
                  activeVideo ? [activeVideo.id] : [],
                )
              }
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#1F2329] hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
            >
              生成达人拍片 Brief
            </button>
          </div>
        </div>

        {filteredStrategies.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#D8DCE6] bg-[#F7F8FA] py-14 text-center text-xs text-slate-500">
            06 表暂无保存的汇总策略，可点击右上角「发起同款汇总分析」即时生成
          </div>
        ) : (
          <div className="space-y-3">
            {filteredStrategies.map((st) => (
              <div
                key={st.id}
                className="rounded-xl border border-[#ECEEF2] bg-white p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#1F2329]">{st.strategyName}</h3>
                    <div className="mt-0.5 text-[11px] text-[#8F959E]">
                      {st.productSpu || st.productCategory} · 更新于 {st.updatedDate}
                    </div>
                  </div>
                  {st.creatorBrief ? (
                    <button
                      type="button"
                      onClick={() => void handleCopy(st.creatorBrief, st.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#FF5E3A]/40 bg-[#FFF2EE] px-2.5 py-1 font-semibold text-[#FF5E3A]"
                    >
                      {copiedKey === st.id ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedKey === st.id ? '已复制达人 Brief' : '复制达人 Brief'}
                    </button>
                  ) : null}
                </div>
                {st.externalSourcesSummary && !st.externalSourcesSummary.startsWith('无外部') ? (
                  <details className="mt-3 rounded-lg border border-[#DCE6DF] bg-[#F7FAF8] p-2.5">
                    <summary className="cursor-pointer font-semibold text-[#173F33]">
                      查看外部评价信源（{st.externalSourcesSummary.split(/\r?\n/).filter((x) => x.trim()).length} 行）
                    </summary>
                    <div className="mt-2 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-slate-700">
                      {st.externalSourcesSummary}
                    </div>
                  </details>
                ) : null}
                {st.crossSourceInsights ? (
                  <div className="mt-3 rounded-lg bg-[#F7F8FA] p-3">
                    <MarkdownBlock content={st.crossSourceInsights} />
                  </div>
                ) : null}
                {st.productFissionBank ? (
                  <details className="mt-2 rounded-lg border border-[#ECEEF2] p-2.5">
                    <summary className="cursor-pointer font-semibold text-[#1F2329]">
                      展开 25–35 条单品裂变总库
                    </summary>
                    <div className="mt-2">
                      <MarkdownBlock content={st.productFissionBank} />
                    </div>
                  </details>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // scripts: V1–V6 裂变仿写脚本预览 + 一键定本派单
  return (
    <div className="space-y-4">
      {pendingExpBanner ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50 px-4 py-2.5 text-xs text-violet-900">
          <span>
            <strong>🧪 已带入上轮实验卡结论：</strong>
            {pendingExpBanner}
          </span>
          <button
            type="button"
            onClick={() => setPendingExpBanner('')}
            className="font-semibold text-violet-700 hover:underline"
          >
            清除
          </button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F1F5] pb-3">
        <div>
          <h2 className="text-[17px] font-bold text-[#1F2329]">
            {activeVideo
              ? `序号 #${activeVideo.videoCode} 裂变仿写脚本（${scriptList.length} 版 · 对应 03 仿写拍摄脚本库）`
              : `裂变的仿写脚本（${scriptList.length} 版 · 对应 03 仿写拍摄脚本库）`}
          </h2>
          <p className="mt-0.5 text-[13.5px] text-[#646A73]">
            严格仅展示当前选中视频专属的 03 表脚本；挑选版本即可一键复制或发起 AI 微调与飞书派单
          </p>
        </div>

        {currentScript ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setCopilotTab('copilot');
                setCopilotOpen(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#FF5E3A]/40 bg-[#FFF2EE] px-3 py-1.5 text-xs font-semibold text-[#FF5E3A] hover:bg-[#FF5E3A] hover:text-white"
            >
              <Wand2 className="h-3.5 w-3.5" />
              AI 定向微调
            </button>
            <button
              type="button"
              onClick={() => {
                setCopilotTab('dispatch');
                setCopilotOpen(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#173F33]/30 bg-[#EBF3EE] px-3 py-1.5 text-xs font-semibold text-[#173F33] hover:bg-[#173F33] hover:text-white"
            >
              <Send className="h-3.5 w-3.5" />
              一键飞书派单
            </button>
            <button
              type="button"
              onClick={() =>
                openModeBDrawer(
                  'creator_brief',
                  currentScript,
                  activeVideo ? [activeVideo.id] : [],
                )
              }
              className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#1F2329] hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
            >
              生成达人 Brief
            </button>
            <button
              type="button"
              onClick={() => navigate(`/ai-video/studio?scriptId=${encodeURIComponent(currentScript.id)}`)}
              className="inline-flex items-center gap-1 rounded-lg border border-[#2F6FED]/40 bg-[#EEF5FF] px-3 py-1.5 text-xs font-semibold text-[#2F6FED] hover:bg-[#2F6FED] hover:text-white"
            >
              🎬 转 AI 生分镜
            </button>
            <button
              type="button"
              onClick={() => navigate(`/production/stats?newScript=${currentScript.id}`)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#FF5E3A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#E84D2B]"
            >
              用此脚本去派单拍剪
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}
      </div>

      {/* 循证动态版本选择卡片（按原片爆点与评论痛点密度产出 3–9 版） */}
      {scriptList.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-[#D8DCE6] bg-[#FAFBFD] px-6 py-12 text-center">
          <div className="text-sm font-bold text-[#1F2329]">
            {activeVideo?.isDraftOnly
              ? `序号 #${activeVideo.videoCode} 正在后台自动并发生成循证动态仿写脚本（每 2.5s 自动刷新，无需手动唤醒）...`
              : `序号 #${activeVideo?.videoCode ?? ''} 暂无关联的 03 表仿写脚本`}
          </div>
          <p className="max-w-lg text-xs text-[#646A73]">
            为防止跨视频信息混杂，本页严格只显示当前选中视频自身的裂变脚本。若后台刚刚归档完成，可点击下方按钮立即拉取。
          </p>
          <button
            type="button"
            onClick={() => void refresh(activeVideo?.id, false)}
            className="rounded-lg bg-[#FF5E3A] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#E84D2B]"
          >
            立即刷新当前视频脚本
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {scriptList.map((sc) => {
          const active = currentScript?.id === sc.id;
          return (
            <button
              key={sc.id}
              type="button"
              onClick={() => setSelectedId(sc.id)}
              className={`rounded-xl border p-3.5 text-left transition-all ${
                active
                  ? 'border-[#FF5E3A] bg-[#FFF2EE]/70 ring-1 ring-[#FF5E3A]/30'
                  : 'border-[#ECEEF2] bg-[#FAFBFD] hover:border-[#FF5E3A]/50 hover:bg-white'
              }`}
            >
              <div className="mb-1 flex items-center justify-between gap-2">
                <span
                  className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                    active ? 'bg-[#FF5E3A] text-white' : 'bg-[#EEF5FF] text-[#2F6FED]'
                  }`}
                >
                  {sc.angleType}
                </span>
                <span className="text-[11px] text-[#8F959E]">{sc.difficulty}</span>
              </div>
              <div className="text-sm font-bold text-[#1F2329]">{sc.title}</div>
              <p className="mt-1 whitespace-pre-line line-clamp-3 text-[13px] leading-relaxed text-[#646A73]">
                {formatStructuredFieldText(sc.strategy)}
              </p>
            </button>
          );
        })}
        </div>
      )}

      {currentScript ? (
        <div className="space-y-4 pt-1">
          <div
            className={`flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-[13.5px] font-medium ${
              bannedHits.length === 0
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-300 bg-rose-50 text-rose-900'
            }`}
          >
            {bannedHits.length === 0 ? (
              <>
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                美区违禁词自动扫描通过（0 命中）
              </>
            ) : (
              <>
                <ShieldAlert className="h-4 w-4 text-rose-600" />
                检测到美区敏感词：{bannedHits.join('、')}（建议调整文案后再拍）
              </>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-[#ECEEF2] bg-[#FAFBFD] p-4 text-[13.5px]">
              <div className="mb-2 flex items-center justify-between text-sm font-bold text-[#1F2329]">
                <span>首帧大字与发布简介话题</span>
                <button
                  type="button"
                  onClick={() => void handleCopy(currentScript.hookAndCaption, 'hook')}
                  className="inline-flex items-center gap-1 rounded border border-[#E5E7EB] bg-white px-2.5 py-0.5 text-xs"
                >
                  {copiedKey === 'hook' ? (
                    <Check className="h-3 w-3 text-emerald-600" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  复制花字与简介
                </button>
              </div>
              <MarkdownBlock content={currentScript.hookAndCaption} />
            </div>

            <div className="rounded-xl border border-[#ECEEF2] bg-[#FAFBFD] p-4 text-[13.5px]">
              <div className="mb-2 flex items-center justify-between text-sm font-bold text-[#1F2329]">
                <span>本版改编策略 &amp; 整片中国搭景/BGM制片单</span>
                {copyBlocks?.voiceoverSummary ? (
                  <button
                    type="button"
                    onClick={() => void handleCopy(copyBlocks.voiceoverSummary, 'vo')}
                    className="inline-flex items-center gap-1 rounded border border-[#E5E7EB] bg-white px-2.5 py-0.5 text-xs"
                  >
                    {copiedKey === 'vo' ? (
                      <Check className="h-3 w-3 text-emerald-600" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    复制全部英文口播
                  </button>
                ) : null}
              </div>
              <p className="whitespace-pre-line leading-relaxed text-slate-700">
                {formatStructuredFieldText(currentScript.strategy)}
              </p>
              <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-[13.5px] text-amber-950">
                <div className="mb-2 font-bold">整片统一中国大搭景 · 手机机位 · 道具与 BGM 声音制片单：</div>
                <PropsChecklistCard content={currentScript.locationAndProps} />
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#ECEEF2] bg-white p-4">
            <h3 className="mb-2 text-[15px] font-bold text-[#1F2329]">
              骨架 6 段完整分镜脚本（小白照拍 · 中英合并口播）
            </h3>
            <MarkdownBlock content={currentScript.fullStoryboard} />
          </div>
        </div>
      ) : null}

      <ScriptCopilotDrawer
        open={copilotOpen}
        initialTab={copilotTab}
        video={activeVideo}
        script={currentScript}
        onClose={() => setCopilotOpen(false)}
        onSaved={(id) => refresh(id, false)}
      />
    </div>
  );
};
