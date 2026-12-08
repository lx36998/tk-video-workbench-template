import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Flame,
  Image as ImageIcon,
  Layers,
  Maximize2,
  MessageSquareQuote,
  Play,
  Sparkles,
  Target,
  Users,
  X,
} from 'lucide-react';
import type {
  AssetRecord,
  ScriptRecord,
  TaskRecord,
  VideoRecord,
} from '@shared/api.interface';
import { CitationAwareText, MarkdownBlock } from '@client/src/components/MarkdownBlock';
import { CommentCleaningBox } from '@client/src/components/CommentCleaningBox';
import {
  formatPlayCount,
  parseFourTBadges,
  parsePainPointFission,
  parseSkeletonSections,
  parseSummaryFormula,
  scanBannedWords,
  splitBilingualOriginalAndZh,
} from '@client/src/utils/bitableParser';

interface SectionShellProps {
  badge: string;
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
}

const SectionShell: React.FC<SectionShellProps> = ({
  badge,
  title,
  subtitle,
  icon,
  rightSlot,
  children,
}) => (
  <section className="rounded-xl border border-[#E3E6E0] bg-white shadow-[0_1px_2px_rgba(23,63,51,0.04)]">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECEFE9] px-5 py-3.5">
      <div className="flex items-center gap-2.5">
        <span className="inline-flex items-center gap-1 rounded-md bg-[#EBF3EE] px-2.5 py-0.5 text-xs font-semibold text-[#173F33]">
          {icon}
          {badge}
        </span>
        <div>
          <h3 className="text-[15px] font-semibold text-slate-900">{title}</h3>
          {subtitle ? <p className="text-[13px] text-slate-500">{subtitle}</p> : null}
        </div>
      </div>
      {rightSlot}
    </div>
    <div className="p-5">{children}</div>
  </section>
);

export const SummaryPanel: React.FC<{ video: VideoRecord }> = ({ video }) => {
  const fourT = useMemo(() => parseFourTBadges(video.summaryText), [video.summaryText]);
  const formula = useMemo(() => parseSummaryFormula(video.summaryText), [video.summaryText]);

  return (
    <SectionShell
      badge="4T 速览"
      title="一句话爆量公式 & 4T 四力结论速览"
      subtitle="精简看清胜负结论，详细 6 段原片口播与画面请直接看下方骨架表"
      icon={<Flame className="h-3.5 w-3.5" />}
    >
      {formula ? (
        <div className="mb-3.5 rounded-lg border border-[#DCE6DF] bg-[#F5F9F6] px-4 py-3 text-sm leading-relaxed text-slate-800">
          <span className="mr-2 inline-block rounded bg-[#173F33] px-2 py-0.5 text-[11px] font-semibold text-white">
            一句话爆量公式
          </span>
          {formula}
        </div>
      ) : null}

      {fourT.length > 0 ? (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          {fourT.map((item, idx) => {
            const cardStyle =
              item.status === 'good'
                ? 'border-emerald-200 bg-emerald-50/50'
                : item.status === 'bad'
                  ? 'border-rose-200 bg-rose-50/50'
                  : 'border-amber-200 bg-amber-50/50';
            const badgeStyle =
              item.status === 'good'
                ? 'text-emerald-800 bg-emerald-100'
                : item.status === 'bad'
                  ? 'text-rose-800 bg-rose-100'
                  : 'text-amber-800 bg-amber-100';
            const formattedSummary = item.summary
              .replace(/[；;]\s*(?=\S)/g, '\n')
              .replace(/\n{2,}/g, '\n');
            return (
              <div key={item.name} className={`rounded-lg border p-3 ${cardStyle}`}>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    {item.name}
                  </span>
                  <span className={`rounded px-2 py-0.5 text-xs font-semibold ${badgeStyle}`}>
                    {item.statusText}
                  </span>
                </div>
                <CitationAwareText
                  text={formattedSummary}
                  className="text-sm leading-relaxed text-slate-600"
                />
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-lg border border-[#ECEFE9] bg-[#FAFBF8] p-4">
          <MarkdownBlock content={video.summaryText} emptyText="该视频暂未填写 4T 四力结论速览" />
        </div>
      )}
    </SectionShell>
  );
};

export const VocInsightPanel: React.FC<{ video: VideoRecord }> = ({ video }) => (
  <SectionShell
    badge="受众与痛点 VOC × 科学洞察 v2.0"
    title="谁在看 & 痛点 / 痒点 / 爽点与底层消费洞察"
    subtitle="全宽原子表对照：上表看 6 列受众画像（5标准角色 · 实证特征不脑补 · CEP+5A · 旧替代），下表看 5 列 JTBD 四力优先级（P0–P2）与 4 列 L1–L4 底层洞察"
    icon={<Users className="h-3.5 w-3.5" />}
  >
    <div className="space-y-4">
      <div className="rounded-xl border border-[#DCE6DF] bg-[#F5F9F6] p-4">
        <div className="mb-3 flex items-center justify-between border-b border-[#DCE6DF] pb-2.5">
          <div className="flex items-center gap-2 text-xs font-bold text-[#173F33]">
            <Users className="h-4 w-4" />
            受众画像洞察（6列：5角色 · 实证特征 · CEP与情绪 · 5A · 旧替代）
          </div>
          <span className="rounded bg-white px-2 py-0.5 text-[11px] font-medium text-[#173F33] ring-1 ring-[#DCE6DF]">
            去脑补 / CEP触发
          </span>
        </div>
        <MarkdownBlock
          content={video.vocAudienceText}
          emptyText="暂未填写受众画像洞察（请在 01 表「受众画像洞察（评论与账号）」列补充）"
          className="[&_table]:min-w-[1040px] [&_td:last-child]:min-w-[290px]"
        />
      </div>

      <div className="rounded-xl border border-[#EAE0D5] bg-[#FCF9F4] p-4">
        <div className="mb-3 flex items-center justify-between border-b border-[#EAE0D5] pb-2.5">
          <div className="flex items-center gap-2 text-xs font-bold text-[#7A3E1D]">
            <Target className="h-4 w-4" />
            JTBD 四力优先级（P0–P2）& 底层消费洞察（L1–L4）
          </div>
          <span className="rounded bg-white px-2 py-0.5 text-[11px] font-medium text-[#7A3E1D] ring-1 ring-[#EAE0D5]">
            [But混合评] · 现象 → 推导 → 洞察
          </span>
        </div>
        <MarkdownBlock
          content={video.vocPainPointsText}
          emptyText="暂未填写 VOC 痛点/痒点/爽点转化洞察"
          className="[&_table]:min-w-[980px]"
        />
      </div>
    </div>
  </SectionShell>
);

const FISSION_DRIVERS = ['全部', '痛点直击', '人群场景', '机制效果', '新奇反差', '情绪向往', '信任促单'] as const;
const FISSION_STAGES = ['全部', '获客', '建信', '转化'] as const;
const FISSION_FORMATS = [
  '全部',
  '产品展演',
  '情景实操',
  '评图拆解',
  '真人口播',
  '实景幕后',
  '剧情访谈',
  '图文轮播',
] as const;
const FISSION_HOOKS = [
  '全部',
  '痛点特写',
  '对比实测',
  '极限拆测',
  '质感堆叠',
  '反常奇观',
  '情绪吸睛',
] as const;

export const PainPointFissionPanel: React.FC<{ video: VideoRecord }> = ({ video }) => {
  const [selectedDim, setSelectedDim] = useState<string>('全部');
  const [selectedStage, setSelectedStage] = useState<string>('全部');
  const [selectedFormat, setSelectedFormat] = useState<string>('全部');
  const [selectedHook, setSelectedHook] = useState<string>('全部');
  const [copiedCode, setCopiedCode] = useState<string>('');

  const parsed = useMemo(
    () => parsePainPointFission(video.painPointFissionText),
    [video.painPointFissionText],
  );

  const filteredItems = useMemo(
    () =>
      parsed.items.filter((item) => {
        if (selectedDim !== '全部' && !item.dimension.includes(selectedDim)) return false;
        if (selectedStage !== '全部' && item.stage !== selectedStage) return false;
        if (selectedFormat !== '全部' && item.format !== selectedFormat) return false;
        if (selectedHook !== '全部' && item.visualHook !== selectedHook) return false;
        return true;
      }),
    [parsed.items, selectedDim, selectedStage, selectedFormat, selectedHook],
  );

  const hasFormatTags = useMemo(
    () => parsed.items.some((item) => item.format.length > 0),
    [parsed.items],
  );
  const hasHookTags = useMemo(
    () => parsed.items.some((item) => item.visualHook.length > 0),
    [parsed.items],
  );

  const handleCopyAngle = async (text: string, key: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCode(key);
      window.setTimeout(() => setCopiedCode(''), 1800);
    } catch {
      // ignore clipboard errors inside restricted iframe
    }
  };

  return (
    <SectionShell
      badge="单痛点 6 驱 × 7 载 × 6 锤裂变"
      title={`核心痛点 6 驱 × 7 载 × 6 锤裂变灵感库（${parsed.items.length > 0 ? `${parsed.items.length} 种不重样写法` : '按证据水位动态生成'}）`}
      subtitle="按评论证据水位弹性产出 8–20 条（无新证据即停机），支持按 6 购买驱动轴、漏斗、7 内容载体与 6 视觉锤组合筛选开拍"
      icon={<Sparkles className="h-3.5 w-3.5" />}
    >
      {!video.painPointFissionText.trim() ? (
        <div className="rounded-lg border border-dashed border-[#D6DDD8] bg-[#F8FAF8] px-4 py-6 text-center text-xs text-slate-500">
          暂未填写核心痛点多维裂变（请在 01 表「核心痛点多维裂变（5维10写法）」列补充或触发拆解）
        </div>
      ) : parsed.items.length === 0 ? (
        <div className="rounded-lg border border-[#ECEFE9] bg-[#FAFBF8] p-4">
          <MarkdownBlock content={video.painPointFissionText} />
        </div>
      ) : (
        <div className="space-y-4">
          {/* 母痛点锁卡 + 边界提示 */}
          {(parsed.motherPainPoint || parsed.boundaryNote) ? (
            <div className="rounded-xl border border-[#CBD9D0] bg-[#EEF5F1]/80 p-4">
              {parsed.motherPainPoint ? (
                <div className="text-sm leading-relaxed text-[#173F33]">
                  <span className="mb-1 mr-1.5 inline-block rounded bg-[#173F33] px-2 py-0.5 text-xs font-semibold text-white">
                    锁定母痛点
                  </span>
                  <CitationAwareText
                    text={parsed.motherPainPoint}
                    className="font-semibold text-slate-900"
                    breakDenseClauses={false}
                  />
                </div>
              ) : null}
              {parsed.boundaryNote ? (
                <div className="mt-2 text-xs text-slate-600">
                  <span className="font-semibold text-slate-700">同题边界与配比：</span>
                  {parsed.boundaryNote}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 6 购买驱动轴 + 转化阶段 + 7 内容载体 + 6 视觉锤 筛选栏 */}
          <div className="space-y-2 rounded-lg border border-[#ECEFE9] bg-[#FAFBF8] px-3.5 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs font-semibold text-slate-500">6驱轴：</span>
                {FISSION_DRIVERS.map((dim) => (
                  <button
                    key={dim}
                    type="button"
                    onClick={() => setSelectedDim(dim)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      selectedDim === dim
                        ? 'bg-[#173F33] text-white'
                        : 'bg-white text-slate-600 ring-1 ring-[#DCE2DC] hover:bg-[#EBF3EE]'
                    }`}
                  >
                    {dim}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs font-semibold text-slate-500">漏斗：</span>
                {FISSION_STAGES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setSelectedStage(st)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      selectedStage === st
                        ? 'bg-[#7A3E1D] text-white'
                        : 'bg-white text-slate-600 ring-1 ring-[#EAE0D5] hover:bg-[#FCF9F4]'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {hasFormatTags ? (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-[#ECEFE9] pt-2">
                <span className="mr-1 text-xs font-semibold text-slate-500">内容载体：</span>
                {FISSION_FORMATS.map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setSelectedFormat(fmt)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      selectedFormat === fmt
                        ? 'bg-slate-800 text-white'
                        : 'bg-white text-slate-600 ring-1 ring-[#DCE2DC] hover:bg-slate-100'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            ) : null}

            {hasHookTags ? (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-[#ECEFE9] pt-2">
                <span className="mr-1 text-xs font-semibold text-slate-500">视觉锤：</span>
                {FISSION_HOOKS.map((hk) => (
                  <button
                    key={hk}
                    type="button"
                    onClick={() => setSelectedHook(hk)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      selectedHook === hk
                        ? 'bg-[#2E4D7B] text-white'
                        : 'bg-white text-slate-600 ring-1 ring-[#D8E2EC] hover:bg-slate-100'
                    }`}
                  >
                    {hk}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {/* 裂变切角卡片列表 */}
          {filteredItems.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#D6DDD8] bg-[#F8FAF8] px-4 py-6 text-center text-xs text-slate-500">
              当前筛选组合暂无匹配切角，切换「全部」即可恢复查看全部 {parsed.items.length} 种写法
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
              {filteredItems.map((item) => {
                const stageStyle =
                  item.stage === '转化'
                    ? 'bg-amber-100 text-amber-900'
                    : item.stage === '建信'
                      ? 'bg-sky-100 text-sky-900'
                      : 'bg-emerald-100 text-emerald-900';
                const copyKey = `${video.id}-${item.code}`;
                return (
                  <div
                    key={copyKey}
                    className="flex flex-col justify-between rounded-xl border border-[#E3E6E0] bg-white p-4 transition-colors hover:border-[#173F33]/40"
                  >
                    <div>
                      <div className="mb-2.5 flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-[#173F33] px-2 py-0.5 text-[11px] font-bold text-white">
                            {item.code} · {item.dimension}
                          </span>
                          <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${stageStyle}`}>
                            {item.stage}
                          </span>
                          {item.format ? (
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200/80">
                              {item.format === '图文轮播' ? '🖼️' : '🎬'} {item.format}
                            </span>
                          ) : null}
                          {item.visualHook ? (
                            <span className="rounded bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-900 ring-1 ring-sky-200/80">
                              🔨 {item.visualHook}
                            </span>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyAngle(item.rawCopyText, copyKey)}
                          className="inline-flex shrink-0 items-center gap-1 rounded border border-[#D4DBD6] bg-[#FAFBF8] px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#173F33] hover:bg-[#EEF5F1] hover:text-[#173F33]"
                        >
                          {copiedCode === copyKey ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {copiedCode === copyKey ? '已复制' : '复制切角'}
                        </button>
                      </div>

                      <div className="rounded-lg border border-[#ECEFE9] bg-[#FAFBF8] px-3 py-2.5 text-[13.5px] font-medium leading-relaxed text-slate-800">
                        <CitationAwareText text={item.hookAngle} />
                      </div>

                      <div className="mt-2.5 space-y-2 text-[13.5px] text-slate-600">
                        <div>
                          <span className="font-semibold text-slate-800">① 解决卡点：</span>
                          <CitationAwareText
                            text={item.friction}
                            className="mt-0.5"
                          />
                        </div>
                        <div>
                          <span className="font-semibold text-[#173F33]">② 实拍提示：</span>
                          <CitationAwareText
                            text={item.shootTip}
                            className="mt-0.5"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {parsed.stopNote ? (
            <div className="rounded-lg border border-[#DCE6DF] bg-[#F7FAF8] px-3.5 py-2 text-[11px] text-slate-600">
              <span className="font-semibold text-[#173F33]">停机边界：</span>
              {parsed.stopNote}
            </div>
          ) : null}
        </div>
      )}
    </SectionShell>
  );
};

export interface SkeletonQuickStep {
  idx: number;
  label: string;
  startSec: number | null;
}

/** 从关键帧文件名（如 f_02_3.5s.jpg）提取秒数 */
export function extractFrameSeconds(name: string): number | null {
  const m = (name || '').match(/_(\d+(?:\.\d+)?)s(?:\.[a-z0-9]+|$)/i);
  if (!m) return null;
  const val = Number(m[1]);
  return Number.isFinite(val) ? val : null;
}

function extractStepStartSeconds(cellText: string): number | null {
  const text = (cellText || '').replace(/\*{1,2}/g, '');
  const clockMatch = text.match(/(\d+):(\d{2})/);
  if (clockMatch) {
    return Number(clockMatch[1]) * 60 + Number(clockMatch[2]);
  }
  const secMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:-|–|~|至)?\s*(?:\d+(?:\.\d+)?\s*)?s\b/i);
  if (secMatch) {
    const val = Number(secMatch[1]);
    return Number.isFinite(val) ? val : null;
  }
  return null;
}

/** 从骨架 6 段 Markdown 表格中提取可交互快速定位步骤 */
export function parseSkeletonQuickSteps(tableMarkdown: string): SkeletonQuickStep[] {
  const steps: SkeletonQuickStep[] = [];
  for (const raw of (tableMarkdown || '').split(/\r?\n/)) {
    const ln = raw.trim();
    if (!ln.startsWith('|')) continue;
    if (
      /^\|\s*[-:|\s]+$/.test(ln) ||
      ln.includes('时间段与骨架环节') ||
      ln.includes('节奏节点')
    ) {
      continue;
    }
    const cells = ln
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.replace(/<br\s*\/?>/gi, ' ').replace(/\*{1,2}/g, '').trim());
    if (cells.length < 2 || !cells[0]) continue;
    const rawLabel = cells[0].replace(/\s+/g, ' ');
    steps.push({
      idx: steps.length,
      label: rawLabel.length > 16 ? `${rawLabel.slice(0, 16)}…` : rawLabel,
      startSec: extractStepStartSeconds(cells[0]),
    });
  }
  return steps;
}

export const KeyframesPanel: React.FC<{
  video: VideoRecord;
  compact?: boolean;
  highlightedFrameIdx?: number | null;
  onFrameSelect?: (idx: number, sec: number | null) => void;
}> = ({ video, compact = false, highlightedFrameIdx = null, onFrameSelect }) => {
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [showEmbedPlayer, setShowEmbedPlayer] = useState<boolean>(false);

  const canEmbedTikTok = Boolean(video.videoId && /^\d+$/.test(video.videoId));

  useEffect(() => {
    setShowEmbedPlayer(false);
    setLightboxIdx(null);
  }, [video.id]);

  useEffect(() => {
    if (lightboxIdx === null || video.keyframes.length === 0) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setLightboxIdx(null);
      } else if (e.key === 'ArrowLeft') {
        setLightboxIdx((prev) =>
          prev === null ? null : (prev - 1 + video.keyframes.length) % video.keyframes.length,
        );
      } else if (e.key === 'ArrowRight') {
        setLightboxIdx((prev) => (prev === null ? null : (prev + 1) % video.keyframes.length));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxIdx, video.keyframes.length]);

  const activeLightboxImg =
    lightboxIdx !== null ? (video.keyframes[lightboxIdx] ?? null) : null;

  return (
    <SectionShell
      badge="实拍画面参考"
      title={`原片关键帧画廊（${video.keyframes.length} 帧）`}
      subtitle="对照学习首帧视觉锤、机位景别与卖点特写｜支持点击联动骨架环节、灯箱放大与按需播放原片"
      icon={<ImageIcon className="h-3.5 w-3.5" />}
      rightSlot={
        canEmbedTikTok ? (
          <button
            type="button"
            onClick={() => setShowEmbedPlayer((prev) => !prev)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
              showEmbedPlayer
                ? 'border-[#FF5E3A] bg-[#FFF2EE] text-[#FF5E3A]'
                : 'border-[#DCE6DF] bg-white text-[#173F33] hover:border-[#FF5E3A] hover:text-[#FF5E3A]'
            }`}
          >
            <Play className="h-3 w-3" />
            {showEmbedPlayer ? '收起原片播放器' : '内嵌播放原片'}
          </button>
        ) : null
      }
    >
      {showEmbedPlayer && canEmbedTikTok ? (
        <div className="mb-4 rounded-xl border border-[#DCE6DF] bg-[#F8FAF8] p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="font-semibold text-[#173F33]">
              TikTok 原片按需嵌入预览（ID: {video.videoId}）
            </span>
            {video.sourceUrl ? (
              <a
                href={video.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-[#FF5E3A] hover:underline"
              >
                若网络受限点此跳转原站播放
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : null}
          </div>
          <div className="mx-auto max-w-[340px] overflow-hidden rounded-lg border border-[#E3E6E0] bg-black">
            <iframe
              title={`TikTok player ${video.videoId}`}
              src={`https://www.tiktok.com/embed/v2/${video.videoId}`}
              allow="encrypted-media;"
              allowFullScreen
              className="h-[520px] w-full border-0"
            />
          </div>
        </div>
      ) : null}

      {video.keyframes.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#D6DDD8] bg-[#F8FAF8] px-4 py-6 text-center text-xs text-slate-500">
          当前记录未读取到可公开预览的关键帧截图，可点击右上角「原表」在飞书多维表格中查看附件原图。
        </div>
      ) : (
        <div
          className={`grid grid-cols-2 gap-3 sm:grid-cols-3 ${
            compact ? 'lg:grid-cols-5' : 'lg:grid-cols-5'
          }`}
        >
          {video.keyframes.map((img, idx) => {
            const sec = extractFrameSeconds(img.name);
            const isHighlighted = highlightedFrameIdx === idx;
            return (
              <div
                key={`${img.token ?? img.name}-${idx}`}
                className={`group relative overflow-hidden rounded-lg border bg-[#F7F7F3] transition-all ${
                  isHighlighted
                    ? 'border-[#FF5E3A] ring-2 ring-[#FF5E3A]/25'
                    : 'border-[#E3E6E0] hover:border-[#173F33]/40'
                }`}
              >
                {img.url ? (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => onFrameSelect?.(idx, sec)}
                      onDoubleClick={() => setLightboxIdx(idx)}
                      className="block w-full cursor-pointer text-left"
                      title="单击关联对应骨架段，双击放大查看"
                    >
                      <img
                        src={img.url}
                        alt={img.name}
                        loading="lazy"
                        className="aspect-[9/16] w-full object-cover transition-transform duration-200 group-hover:scale-105"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onFrameSelect?.(idx, sec);
                        setLightboxIdx(idx);
                      }}
                      title="放大查看关键帧"
                      className="absolute top-2 right-2 rounded-md bg-black/60 p-1.5 text-white opacity-85 transition-opacity hover:bg-[#FF5E3A] hover:opacity-100"
                    >
                      <Maximize2 className="h-3.5 w-3.5" />
                    </button>
                    {sec !== null ? (
                      <span className="absolute bottom-2 left-2 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        {sec}s
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex aspect-[9/16] items-center justify-center p-3 text-center text-xs text-slate-400">
                    点击顶部「原表」查看附件
                  </div>
                )}
                <div className="flex items-center justify-between border-t border-[#ECEFE9] bg-white px-2.5 py-1.5 text-[11px] text-slate-600">
                  <span className="truncate font-medium">{img.name}</span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {isHighlighted ? (
                      <span className="rounded bg-[#FFF2EE] px-1 text-[10px] font-bold text-[#FF5E3A]">
                        已定位
                      </span>
                    ) : null}
                    <span className="text-[10px] text-slate-400">#{idx + 1}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {lightboxIdx !== null && activeLightboxImg ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setLightboxIdx(null)}
        >
          <div
            className="relative flex max-h-[92vh] w-full max-w-3xl flex-col items-center rounded-xl bg-white p-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex w-full items-center justify-between gap-2 border-b border-slate-100 pb-2 text-xs">
              <span className="font-bold text-slate-800">
                关键帧 #{lightboxIdx + 1} / {video.keyframes.length} · {activeLightboxImg.name}
              </span>
              <div className="flex items-center gap-2">
                {activeLightboxImg.url ? (
                  <a
                    href={activeLightboxImg.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-slate-600 hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
                  >
                    原图新窗口 <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={() => setLightboxIdx(null)}
                  className="rounded-md bg-slate-100 p-1 text-slate-600 hover:bg-slate-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="relative flex w-full items-center justify-center overflow-hidden rounded-lg bg-slate-950">
              {video.keyframes.length > 1 ? (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxIdx(
                      (lightboxIdx - 1 + video.keyframes.length) % video.keyframes.length,
                    )
                  }
                  className="absolute left-3 z-10 rounded-full bg-white/85 p-2 text-slate-800 shadow hover:bg-white"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
              ) : null}
              <img
                src={activeLightboxImg.url}
                alt={activeLightboxImg.name}
                className="max-h-[75vh] w-auto object-contain"
              />
              {video.keyframes.length > 1 ? (
                <button
                  type="button"
                  onClick={() => setLightboxIdx((lightboxIdx + 1) % video.keyframes.length)}
                  className="absolute right-3 z-10 rounded-full bg-white/85 p-2 text-slate-800 shadow hover:bg-white"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </SectionShell>
  );
};

export const SkeletonPanel: React.FC<{
  video: VideoRecord;
  highlightedStepIdx?: number | null;
  onStepSelect?: (idx: number, startSec: number | null) => void;
}> = ({ video, highlightedStepIdx = null, onStepSelect }) => {
  const { hookLine, captionLine, tableMarkdown } = useMemo(
    () => parseSkeletonSections(video.skeletonText),
    [video.skeletonText],
  );

  const quickSteps = useMemo(
    () => parseSkeletonQuickSteps(tableMarkdown || video.skeletonText),
    [tableMarkdown, video.skeletonText],
  );

  return (
    <SectionShell
      badge="骨架6段（6栏对照）"
      title="骨架 6 段完整结构（口播稿 vs 画面描述分栏）"
      subtitle="开场钩子 → 痛点放大 → 卖点呈现 → 实测证据 → 场景代入 → CTA收口｜双语口播与实拍画面独立成栏"
      icon={<Layers className="h-3.5 w-3.5" />}
    >
      {hookLine || captionLine ? (
        <div className="mb-3.5 grid grid-cols-1 gap-2.5 lg:grid-cols-2">
          {[
            {
              key: 'hook',
              badge: '01 首帧花字',
              badgeClass: 'bg-[#173F33]',
              boxClass: 'border-[#DCE6DF] bg-[#F5F9F6]',
              zhBoxClass: 'border-[#CFE0D5] bg-white/80',
              raw: hookLine,
            },
            {
              key: 'caption',
              badge: '02 原片简介+话题',
              badgeClass: 'bg-slate-700',
              boxClass: 'border-[#E3E6E0] bg-[#FAFBF8]',
              zhBoxClass: 'border-[#D9DFD6] bg-white/85',
              raw: captionLine,
            },
          ]
            .filter((item) => Boolean(item.raw))
            .map((item) => {
              const { original, translation } = splitBilingualOriginalAndZh(item.raw);
              return (
                <div
                  key={item.key}
                  className={`rounded-lg border px-3.5 py-2.5 text-[13.5px] leading-relaxed text-slate-700 ${item.boxClass}`}
                >
                  <div className="mb-1.5 flex items-center gap-1.5">
                    <span
                      className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold text-white ${item.badgeClass}`}
                    >
                      {item.badge}
                    </span>
                    {translation ? (
                      <span className="inline-block rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        原片双语对照
                      </span>
                    ) : null}
                  </div>
                  <div className="whitespace-pre-wrap break-words">
                    {translation ? (
                      <span className="mr-1.5 inline-block rounded bg-slate-200/80 px-1 py-0.5 text-[10px] font-semibold text-slate-700">
                        原片原文
                      </span>
                    ) : null}
                    <CitationAwareText text={original} />
                  </div>
                  {translation ? (
                    <div
                      className={`mt-2 rounded-md border px-2.5 py-1.5 text-[13px] leading-relaxed text-slate-800 whitespace-pre-wrap break-words ${item.zhBoxClass}`}
                    >
                      <span className="mr-1.5 inline-block rounded bg-[#E7F3EC] px-1 py-0.5 text-[10px] font-semibold text-[#173F33]">
                        中文翻译
                      </span>
                      <CitationAwareText text={translation} />
                    </div>
                  ) : null}
                </div>
              );
            })}
        </div>
      ) : null}

      {quickSteps.length > 0 ? (
        <div className="mb-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-[#ECEEF2] bg-[#FAFBFD] px-3 py-2">
          <span className="mr-1 text-[11px] font-bold text-[#646A73]">环节对照（点击联动关键帧）：</span>
          {quickSteps.map((step) => {
            const active = highlightedStepIdx === step.idx;
            return (
              <button
                key={`${step.label}-${step.idx}`}
                type="button"
                onClick={() => onStepSelect?.(step.idx, step.startSec)}
                className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                  active
                    ? 'border-[#FF5E3A] bg-[#FFF2EE] text-[#FF5E3A]'
                    : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:border-[#FF5E3A]/60 hover:text-[#FF5E3A]'
                }`}
              >
                {step.label}
              </button>
            );
          })}
        </div>
      ) : null}

      <MarkdownBlock
        content={tableMarkdown || video.skeletonText}
        emptyText="该视频暂未填写骨架6段拆解"
        className="[&_table]:min-w-[960px] [&_td:first-child]:font-medium"
      />
    </SectionShell>
  );
};

export const IssuesAndCommentsPanel: React.FC<{
  video: VideoRecord;
  showComments?: boolean;
}> = ({ video, showComments = true }) => (
  <SectionShell
    badge="避坑清单"
    title={showComments ? '核心不足必改清单 & 评论区高价值原声' : '核心不足与必改清单'}
    subtitle="表格化梳理竞品翻车短板、实拍核验缺口与我方必改动作"
    icon={<AlertTriangle className="h-3.5 w-3.5" />}
  >
    <div className="space-y-4">
      <div className="rounded-xl border border-amber-200/80 bg-amber-50/45 p-4">
        <div className="mb-2 flex items-center gap-1.5 text-sm font-bold text-amber-900">
          <AlertTriangle className="h-4 w-4" />
          竞品核心不足与下游脚本必改项
        </div>
        <MarkdownBlock content={video.issuesText} emptyText="暂无核心不足记录" />
      </div>
      {showComments ? (
        <div className="rounded-xl border border-[#E3E6E0] bg-[#FAFBF8] p-4">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-slate-700">
            <MessageSquareQuote className="h-3.5 w-3.5 text-[#173F33]" />
            评论区高价值原声摘录（已启用预清洗 · 支持展开恢复噪音）
          </div>
          <CommentCleaningBox commentsText={video.commentsText} />
        </div>
      ) : null}
    </div>
  </SectionShell>
);

export const AssetsPanel: React.FC<{ assets: AssetRecord[] }> = ({ assets }) => {
  const [selectedCat, setSelectedCat] = useState<string>('全部');

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const a of assets) {
      if (a.category) set.add(a.category);
    }
    return ['全部', ...Array.from(set)];
  }, [assets]);

  const filtered = useMemo(() => {
    if (selectedCat === '全部') return assets;
    return assets.filter((a: AssetRecord) => a.category === selectedCat);
  }, [assets, selectedCat]);

  return (
    <SectionShell
      badge="02 资产库"
      title={`可长期复用的爆点元素（${assets.length} 条）`}
      subtitle="前3秒钩子、痛点金句、S级实拍镜头与高转化CTA积木，跨视频随时套用"
      icon={<Sparkles className="h-3.5 w-3.5" />}
      rightSlot={
        categories.length > 1 ? (
          <div className="flex flex-wrap gap-1.5">
            {categories.map((cat: string) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCat(cat)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  selectedCat === cat
                    ? 'bg-[#173F33] text-white'
                    : 'bg-[#F0F3EF] text-slate-600 hover:bg-[#E3EAE5]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        ) : null
      }
    >
      {filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#D6DDD8] bg-[#F8FAF8] px-4 py-6 text-center text-xs text-slate-500">
          该视频暂无关联的 02 表爆点元素
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filtered.map((asset: AssetRecord) => (
            <div
              key={asset.id}
              className="flex flex-col justify-between rounded-xl border border-[#E3E6E0] bg-[#FAFBF8] p-4"
            >
              <div>
                <div className="mb-2 flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-[#173F33] px-2 py-0.5 text-[11px] font-semibold text-white">
                    {asset.category}
                  </span>
                  {asset.methodologyTags.map((tag: string) => (
                    <span
                      key={tag}
                      className="rounded bg-white px-2 py-0.5 text-[11px] text-slate-600 ring-1 ring-[#DCE2DC]"
                    >
                      {tag}
                    </span>
                  ))}
                  {asset.targetPainTags.map((tag: string) => (
                    <span
                      key={tag}
                      className="rounded bg-amber-50 px-2 py-0.5 text-[11px] text-amber-800 ring-1 ring-amber-200/70"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
                <h4 className="mb-3 text-sm font-bold text-slate-900">{asset.name}</h4>
                <div className="space-y-2.5 text-xs">
                  <div>
                    <div className="mb-1 text-[11px] font-semibold text-slate-500">
                      原片双语原句 / 镜头拆解
                    </div>
                    <div className="rounded-lg border border-[#E3E6E0] bg-white p-2.5">
                      <MarkdownBlock content={asset.originalSnippet} />
                    </div>
                  </div>
                  <div>
                    <div className="mb-1 text-[11px] font-semibold text-slate-500">
                      为什么爆（骨肉皮/4T依据）
                    </div>
                    <MarkdownBlock content={asset.whyViral} />
                  </div>
                  <div>
                    <div className="mb-1 text-[11px] font-semibold text-[#173F33]">
                      长期复用模板与拍法
                    </div>
                    <div className="rounded-lg border border-[#D4E3DA] bg-[#F1F7F3] p-2.5">
                      <MarkdownBlock content={asset.reusableTemplate} />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </SectionShell>
  );
};

export const ScriptsPanel: React.FC<{
  scripts: ScriptRecord[];
  onGenerateBrief?: (script: ScriptRecord) => void;
}> = ({ scripts, onGenerateBrief }) => {
  const [difficultyFilter, setDifficultyFilter] = useState<string>('全部');
  const [activeScriptId, setActiveScriptId] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string>('');

  const difficulties = useMemo(() => {
    const set = new Set<string>();
    for (const s of scripts) {
      if (s.difficulty) set.add(s.difficulty);
    }
    return ['全部', ...Array.from(set)];
  }, [scripts]);

  const filtered = useMemo(() => {
    if (difficultyFilter === '全部') return scripts;
    return scripts.filter((s: ScriptRecord) => s.difficulty === difficultyFilter);
  }, [scripts, difficultyFilter]);

  const selectedScript: ScriptRecord | null = useMemo(() => {
    if (filtered.length === 0) return null;
    const found = filtered.find((s: ScriptRecord) => s.id === activeScriptId);
    return found ?? filtered[0];
  }, [filtered, activeScriptId]);

  const handleCopy = async (text: string, key: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(''), 1800);
    } catch {
      // Clipboard API fallback ignored safely
    }
  };

  return (
    <SectionShell
      badge="03 脚本库"
      title={`仿写拍摄脚本（共 ${scripts.length} 版 · 挑一版直接开拍）`}
      subtitle="按拍摄难度筛选：🟢入门不露脸手机可拍 / 🟡常规口播 / 🟠进阶对比实测"
      icon={<Camera className="h-3.5 w-3.5" />}
      rightSlot={
        difficulties.length > 1 ? (
          <div className="flex flex-wrap gap-1.5">
            {difficulties.map((diff: string) => (
              <button
                key={diff}
                type="button"
                onClick={() => setDifficultyFilter(diff)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  difficultyFilter === diff
                    ? 'bg-[#173F33] text-white'
                    : 'bg-[#F0F3EF] text-slate-600 hover:bg-[#E3EAE5]'
                }`}
              >
                {diff}
              </button>
            ))}
          </div>
        ) : null
      }
    >
      {filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#D6DDD8] bg-[#F8FAF8] px-4 py-6 text-center text-xs text-slate-500">
          当前难度筛选下暂无仿写拍摄脚本
        </div>
      ) : (
        <div className="space-y-4">
          {/* 脚本卡片选择器 */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((s: ScriptRecord) => {
              const isSelected = selectedScript?.id === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setActiveScriptId(s.id)}
                  className={`rounded-xl border p-3.5 text-left transition-all ${
                    isSelected
                      ? 'border-[#173F33] bg-[#EEF5F1] ring-1 ring-[#173F33]/25'
                      : 'border-[#E3E6E0] bg-white hover:border-[#173F33]/40 hover:bg-[#FAFBF8]'
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-1.5">
                    <span
                      className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                        isSelected
                          ? 'bg-[#173F33] text-white'
                          : 'bg-[#F0F3EF] text-slate-700'
                      }`}
                    >
                      {s.angleType}
                    </span>
                    <span className="truncate text-[11px] text-slate-500">{s.difficulty}</span>
                  </div>
                  <div className="line-clamp-2 text-xs font-bold leading-snug text-slate-900">
                    {s.title}
                  </div>
                </button>
              );
            })}
          </div>

          {/* 选中脚本的拍摄执行单 */}
          {selectedScript ? (
            <div className="rounded-xl border border-[#CBD9D0] bg-[#F8FBF9] p-5">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-[#DCE6DF] pb-3.5">
                <div>
                  <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-[#173F33] px-2 py-0.5 text-xs font-semibold text-white">
                      {selectedScript.angleType}
                    </span>
                    <span className="rounded bg-white px-2 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-[#DCE2DC]">
                      {selectedScript.difficulty}
                    </span>
                  </div>
                  <h4 className="text-base font-bold text-slate-900">{selectedScript.title}</h4>
                </div>
                <div className="flex flex-wrap gap-2">
                  {onGenerateBrief ? (
                    <button
                      type="button"
                      onClick={() => onGenerateBrief(selectedScript)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#7A3E1D]/30 bg-[#FDF7F2] px-3 py-1.5 text-xs font-semibold text-[#7A3E1D] hover:bg-[#7A3E1D] hover:text-white"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      生成达人 Brief
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(selectedScript.hookAndCaption, `hook-${selectedScript.id}`)
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD9D0] bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#EEF5F1]"
                  >
                    {copiedKey === `hook-${selectedScript.id}` ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    复制花字与简介
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        `${selectedScript.title}\n\n【本版策略】\n${selectedScript.strategy}\n\n【场地与道具】\n${selectedScript.locationAndProps}\n\n【首帧花字与简介】\n${selectedScript.hookAndCaption}\n\n【骨架6段完整分镜】\n${selectedScript.fullStoryboard}`,
                        `full-${selectedScript.id}`,
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#173F33] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E5242]"
                  >
                    {copiedKey === `full-${selectedScript.id}` ? (
                      <Check className="h-3.5 w-3.5 text-emerald-300" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    一键复制整版拍摄脚本
                  </button>
                </div>
              </div>

              {/* 拍前准备：策略 + 场地道具（双栏） */}
              <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
                <div className="rounded-lg border border-[#E3E6E0] bg-white p-4">
                  <div className="mb-1.5 text-xs font-bold text-[#173F33]">
                    ① 本版改写策略（保留什么爆点 + 修正什么不足）
                  </div>
                  <MarkdownBlock content={selectedScript.strategy} />
                </div>
                <div className="rounded-lg border border-[#E3E6E0] bg-white p-4">
                  <div className="mb-1.5 text-xs font-bold text-[#173F33]">
                    ② 拍前准备：场地机位与道具清单
                  </div>
                  <MarkdownBlock content={selectedScript.locationAndProps} />
                </div>
              </div>

              {/* 置顶配套：首帧花字与发布简介话题（先对齐Hook与文案，再照拍分镜） */}
              <div className="mt-3.5 rounded-lg border border-[#DCE6DF] bg-[#F5F9F6] p-4">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#173F33]">
                    ③ 首帧花字 & 发布简介话题（先对齐钩子与标题，剪辑发布直接贴）
                  </span>
                  {(() => {
                    const hits = scanBannedWords(
                      `${selectedScript.hookAndCaption}\n${selectedScript.fullStoryboard}`,
                    );
                    return hits.length > 0 ? (
                      <span className="rounded bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800">
                        ⚠️ 含美区敏感词：{hits.join(', ')}
                      </span>
                    ) : (
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                        ✓ 美区违禁词扫描通过
                      </span>
                    );
                  })()}
                </div>
                <MarkdownBlock content={selectedScript.hookAndCaption} />
              </div>

              {/* 核心照拍区：骨架6段完整分镜 */}
              <div className="mt-3.5 rounded-lg border border-[#CBD9D0] bg-white p-4">
                <div className="mb-2 text-xs font-bold text-[#173F33]">
                  ④ 骨架 6 段完整分镜脚本（直接照拍）
                </div>
                <MarkdownBlock content={selectedScript.fullStoryboard} />
              </div>
            </div>
          ) : null}
        </div>
      )}
    </SectionShell>
  );
};

export const TasksPanel: React.FC<{
  videoTasks: TaskRecord[];
  allTasks: TaskRecord[];
}> = ({ videoTasks, allTasks }) => {
  const [scope, setScope] = useState<'current' | 'all'>('current');
  const displayList = scope === 'current' ? videoTasks : allTasks;

  const publishedCount = useMemo(
    () => displayList.filter((t: TaskRecord) => t.status.includes('已发布')).length,
    [displayList],
  );
  const totalPlays = useMemo(
    () => displayList.reduce((acc: number, t: TaskRecord) => acc + t.playCount, 0),
    [displayList],
  );

  return (
    <SectionShell
      badge="04 赛马统计"
      title={`摄影师分发执行与成片数据（本片 ${videoTasks.length} / 全团队 ${allTasks.length}）`}
      subtitle="追踪每版仿写脚本由谁领拍、进度如何以及发布后的播放与互动表现"
      icon={<Target className="h-3.5 w-3.5" />}
      rightSlot={
        <div className="inline-flex rounded-lg border border-[#DCE2DC] bg-[#F3F5F2] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setScope('current')}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              scope === 'current' ? 'bg-[#173F33] text-white' : 'text-slate-600'
            }`}
          >
            当前原片 ({videoTasks.length})
          </button>
          <button
            type="button"
            onClick={() => setScope('all')}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              scope === 'all' ? 'bg-[#173F33] text-white' : 'text-slate-600'
            }`}
          >
            全团队总览 ({allTasks.length})
          </button>
        </div>
      }
    >
      {/* 汇总小条 */}
      <div className="mb-4 grid grid-cols-3 gap-3">
        <div className="rounded-lg border border-[#E3E6E0] bg-[#FAFBF8] px-4 py-2.5">
          <div className="text-[11px] text-slate-500">分发任务数</div>
          <div className="mt-0.5 text-lg font-bold text-slate-900">{displayList.length}</div>
        </div>
        <div className="rounded-lg border border-[#E3E6E0] bg-[#FAFBF8] px-4 py-2.5">
          <div className="text-[11px] text-slate-500">已发布成片</div>
          <div className="mt-0.5 text-lg font-bold text-[#173F33]">{publishedCount}</div>
        </div>
        <div className="rounded-lg border border-[#E3E6E0] bg-[#FAFBF8] px-4 py-2.5">
          <div className="text-[11px] text-slate-500">累计新片播放</div>
          <div className="mt-0.5 text-lg font-bold text-slate-900">
            {formatPlayCount(totalPlays)}
          </div>
        </div>
      </div>

      {displayList.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#D6DDD8] bg-[#F8FAF8] px-4 py-6 text-center text-xs text-slate-500">
          暂无关联的摄影师分发任务，可在飞书 04 表新建领单记录后点击顶部「刷新」同步。
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-[#E3E6E0]">
          <table className="min-w-full border-collapse text-left text-xs">
            <thead className="bg-[#F2F5F1] text-slate-700">
              <tr>
                <th className="px-3.5 py-2.5 font-semibold">任务 / 成片名称</th>
                <th className="px-3.5 py-2.5 font-semibold">摄影师</th>
                <th className="px-3.5 py-2.5 font-semibold">制作状态</th>
                <th className="px-3.5 py-2.5 font-semibold">计划截止</th>
                <th className="px-3.5 py-2.5 font-semibold">新片播放</th>
                <th className="px-3.5 py-2.5 font-semibold">赞/评/藏/转</th>
                <th className="px-3.5 py-2.5 font-semibold">互动率</th>
                <th className="px-3.5 py-2.5 font-semibold">数据评级</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEFE9] bg-white">
              {displayList.map((task: TaskRecord) => (
                <tr key={task.id} className="hover:bg-[#F8FAF8]">
                  <td className="max-w-xs px-3.5 py-2.5">
                    <div className="font-semibold text-slate-900">{task.taskTitle}</div>
                    {task.reviewNote ? (
                      <div className="mt-0.5 line-clamp-2 text-[11px] text-slate-500">
                        {task.reviewNote}
                      </div>
                    ) : null}
                    {task.newVideoUrl ? (
                      <a
                        href={task.newVideoUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#173F33] hover:underline"
                      >
                        查看成片
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 font-medium text-slate-800">
                    {task.photographer}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5">
                    <span className="rounded-md bg-[#EEF5F1] px-2 py-0.5 font-medium text-[#173F33]">
                      {task.status}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 text-slate-500">
                    {task.deadline}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 font-bold text-slate-900">
                    {formatPlayCount(task.playCount)}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 text-slate-600">
                    {task.likes} / {task.comments} / {task.saves} / {task.shares}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 font-semibold text-[#173F33]">
                    {task.engagementRate}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5">{task.rating}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionShell>
  );
};
