import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { VideoRecord } from '@shared/api.interface';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Check,
  ChevronDown,
  Columns2,
  Film,
  Flame,
  Layers,
  Search,
  Target,
} from 'lucide-react';
import { useWorkbench } from '@client/src/context/WorkbenchContext';
import { MarkdownBlock } from '@client/src/components/MarkdownBlock';
import {
  formatPlayCount,
  parseFourTBadges,
  parseSkeletonSections,
  parseSummaryFormula,
  splitVocPainAndDeepInsight,
} from '@client/src/utils/bitableParser';

interface ParsedSkeletonRow {
  stepLabel: string;
  voiceover: string;
  visual: string;
  keypoint: string;
}

function parseSkeletonRows(tableMarkdown: string): ParsedSkeletonRow[] {
  const rows: ParsedSkeletonRow[] = [];
  for (const raw of (tableMarkdown || '').split(/\r?\n/)) {
    const ln = raw.trim();
    if (!ln.startsWith('|')) continue;
    if (
      /^\|\s*[-:|\s]+$/.test(ln) ||
      ln.includes('时间段与骨架环节') ||
      ln.includes('骨架段落与秒数') ||
      ln.includes('节奏节点')
    ) {
      continue;
    }
    const cells = ln
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.replace(/<br\s*\/?>/gi, ' ').trim());
    if (cells.length < 3) continue;
    rows.push({
      stepLabel: cells[0] || `第${rows.length + 1}段`,
      voiceover: cells[1] || '—',
      visual: cells[2] || '—',
      keypoint: cells[3] || cells[4] || '',
    });
  }
  return rows;
}

const FOUR_T_ORDER = ['吸引力', '信任力', '诱惑力', '行动力'] as const;

const STATUS_BADGE_STYLES: Record<'good' | 'warn' | 'bad', string> = {
  good: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  warn: 'border-amber-200 bg-amber-50 text-amber-700',
  bad: 'border-rose-200 bg-rose-50 text-rose-700',
};

interface CompareVideoPickerProps {
  sideLabel: string;
  slotTag: 'A' | 'B';
  selectedVideo: VideoRecord;
  otherSelectedId: string;
  candidates: VideoRecord[];
  onSelect: (id: string) => void;
  onInspectSingle: (id: string) => void;
  accentClass: string;
}

const CompareVideoPicker: React.FC<CompareVideoPickerProps> = ({
  sideLabel,
  slotTag,
  selectedVideo,
  otherSelectedId,
  candidates,
  onSelect,
  onInspectSingle,
  accentClass,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const filteredCandidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter((v) =>
      `${v.videoCode} ${v.title} ${v.authorHandle} ${v.productCategory} ${v.productSpu}`
        .toLowerCase()
        .includes(q),
    );
  }, [candidates, query]);

  const thumbUrl = selectedVideo.coverUrl || selectedVideo.keyframes?.[0]?.url || '';

  return (
    <div
      ref={containerRef}
      className="relative flex flex-1 flex-col gap-2 rounded-xl border border-[#DCE2DC] bg-[#FAFBFD] p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className={`rounded px-2 py-0.5 text-[11px] font-bold ${accentClass}`}>
          {sideLabel}
        </span>
        <button
          type="button"
          onClick={() => onInspectSingle(selectedVideo.id)}
          className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#646A73] hover:text-[#FF5E3A]"
        >
          进入单片精拆
          <ArrowRight className="h-3 w-3" />
        </button>
      </div>

      {/* 主下拉选择触发器 */}
      <button
        type="button"
        aria-label={`选择${sideLabel}`}
        onClick={() => setOpen((p) => !p)}
        className="flex w-full items-center gap-2.5 rounded-lg border border-[#DCE2DC] bg-white px-2.5 py-2 text-left transition-colors hover:border-[#FF5E3A]"
      >
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={selectedVideo.title}
            className="h-9 w-7 shrink-0 rounded border border-slate-200 object-cover bg-slate-100"
          />
        ) : (
          <div className="flex h-9 w-7 shrink-0 items-center justify-center rounded border border-slate-200 bg-slate-100 text-[10px] font-bold text-slate-500">
            #{selectedVideo.videoCode || '—'}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[#1F2329]">
            <span className="shrink-0 text-[#173F33]">#{selectedVideo.videoCode || '—'}</span>
            <span className="truncate">{selectedVideo.title}</span>
          </div>
          <div className="mt-0.5 truncate text-[11px] text-[#646A73]">
            {selectedVideo.authorHandle || '@未知达人'} · 播放 {formatPlayCount(selectedVideo.playCount)} ·{' '}
            {selectedVideo.productCategory || '未分类'}
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-1 text-[11px] font-semibold text-[#1F2329]">
          切换视频
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {/* 快速点选芯片（全库前 6 条，点一下立即切换） */}
      {candidates.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10.5px] font-medium text-[#86909C]">快选{slotTag}：</span>
          {candidates.slice(0, 6).map((v) => {
            const isSelf = v.id === selectedVideo.id;
            const isOther = v.id === otherSelectedId;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => {
                  onSelect(v.id);
                  setOpen(false);
                }}
                title={`${v.title}（${formatPlayCount(v.playCount)}）`}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                  isSelf
                    ? 'border-[#173F33] bg-[#173F33] font-bold text-white'
                    : isOther
                      ? 'border-amber-200 bg-amber-50/70 text-amber-800 hover:border-[#FF5E3A]'
                      : 'border-[#E2E6E2] bg-white text-[#4E5969] hover:border-[#FF5E3A] hover:text-[#FF5E3A]'
                }`}
              >
                <span>#{v.videoCode || '—'}</span>
                <span className="max-w-[78px] truncate">{v.authorHandle}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* 可搜索下拉面板 */}
      {open ? (
        <div className="absolute left-0 right-0 top-[calc(100%-6px)] z-30 mt-1 rounded-xl border border-[#DCE2DC] bg-white p-2.5 shadow-xl">
          <div className="relative mb-2">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`搜索全库 ${candidates.length} 条视频（编号 / 标题 / @达人 / 品类）...`}
              autoFocus
              className="w-full rounded-lg border border-[#DCE2DC] bg-[#FAFBF8] py-1.5 pl-8 pr-2.5 text-xs text-[#1F2329] focus:border-[#173F33] focus:bg-white focus:outline-none"
            />
          </div>
          <div className="max-h-64 space-y-1 overflow-y-auto pr-0.5">
            {filteredCandidates.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-400">未找到匹配的视频</div>
            ) : (
              filteredCandidates.map((v) => {
                const isSelf = v.id === selectedVideo.id;
                const isOther = v.id === otherSelectedId;
                const optThumb = v.coverUrl || v.keyframes?.[0]?.url || '';
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      onSelect(v.id);
                      setOpen(false);
                      setQuery('');
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${
                      isSelf
                        ? 'bg-[#EFF5F1] text-[#173F33]'
                        : 'hover:bg-[#F7F8FA] text-[#1F2329]'
                    }`}
                  >
                    {optThumb ? (
                      <img
                        src={optThumb}
                        alt={v.title}
                        className="h-8 w-6 shrink-0 rounded border border-slate-200 object-cover bg-slate-100"
                      />
                    ) : (
                      <div className="flex h-8 w-6 shrink-0 items-center justify-center rounded border border-slate-200 bg-slate-100 text-[10px] font-bold text-slate-500">
                        #{v.videoCode || '—'}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-xs font-semibold">
                        <span className="shrink-0">#{v.videoCode || '—'}</span>
                        <span className="truncate">{v.title}</span>
                      </div>
                      <div className="truncate text-[10.5px] text-[#646A73]">
                        {v.authorHandle || '@未知'} · 播放 {formatPlayCount(v.playCount)} ·{' '}
                        {v.productCategory || '未分类'}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {isOther ? (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          对侧已选
                        </span>
                      ) : null}
                      {isSelf ? <Check className="h-4 w-4 text-[#173F33]" /> : null}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
};

export const CompareVideosPage: React.FC = () => {
  const { dataset, filteredVideos, activeVideo, setActiveVideoId } = useWorkbench();
  const navigate = useNavigate();

  // 使用全库视频池供自由挑选对比（不再被顶栏单品/单视频筛选锁死只能看 1~2 条）
  const allVideosPool = useMemo(
    () => (dataset?.videos && dataset.videos.length > 0 ? dataset.videos : filteredVideos),
    [dataset?.videos, filteredVideos],
  );

  const sortedByPlay = useMemo(
    () => [...allVideosPool].sort((a, b) => (b.playCount || 0) - (a.playCount || 0)),
    [allVideosPool],
  );

  const [videoAId, setVideoAId] = useState<string>('');
  const [videoBId, setVideoBId] = useState<string>('');

  useEffect(() => {
    if (sortedByPlay.length === 0) {
      setVideoAId('');
      setVideoBId('');
      return;
    }
    const validIds = new Set(sortedByPlay.map((v) => v.id));
    const nextA =
      videoAId && validIds.has(videoAId) ? videoAId : (sortedByPlay[0]?.id ?? '');
    let nextB =
      videoBId && validIds.has(videoBId) ? videoBId : '';

    if (!nextB) {
      if (activeVideo && validIds.has(activeVideo.id) && activeVideo.id !== nextA) {
        nextB = activeVideo.id;
      } else {
        nextB = sortedByPlay.find((v) => v.id !== nextA)?.id ?? nextA;
      }
    }
    if (nextA !== videoAId) setVideoAId(nextA);
    if (nextB !== videoBId) setVideoBId(nextB);
  }, [sortedByPlay, activeVideo, videoAId, videoBId]);

  const videoA: VideoRecord | null = useMemo(
    () => sortedByPlay.find((v) => v.id === videoAId) ?? sortedByPlay[0] ?? null,
    [sortedByPlay, videoAId],
  );

  const videoB: VideoRecord | null = useMemo(
    () =>
      sortedByPlay.find((v) => v.id === videoBId) ??
      sortedByPlay.find((v) => v.id !== videoA?.id) ??
      videoA,
    [sortedByPlay, videoBId, videoA],
  );

  const playRatioBadge = useMemo(() => {
    if (!videoA || !videoB || !videoA.playCount || !videoB.playCount) return null;
    if (videoA.id === videoB.id) return '当前两侧为同一条视频';
    if (videoA.playCount >= videoB.playCount) {
      return `A 播放量是 B 的 ${(videoA.playCount / videoB.playCount).toFixed(1)}x`;
    }
    return `B 播放量是 A 的 ${(videoB.playCount / videoA.playCount).toFixed(1)}x`;
  }, [videoA, videoB]);

  const badgesA = useMemo(
    () => parseFourTBadges(videoA?.summaryText ?? ''),
    [videoA?.summaryText],
  );
  const badgesB = useMemo(
    () => parseFourTBadges(videoB?.summaryText ?? ''),
    [videoB?.summaryText],
  );

  const skeletonA = useMemo(
    () => parseSkeletonRows(parseSkeletonSections(videoA?.skeletonText ?? '').tableMarkdown),
    [videoA?.skeletonText],
  );
  const skeletonB = useMemo(
    () => parseSkeletonRows(parseSkeletonSections(videoB?.skeletonText ?? '').tableMarkdown),
    [videoB?.skeletonText],
  );

  const jtbdA = useMemo(
    () => splitVocPainAndDeepInsight(videoA?.vocPainPointsText ?? '').jtbdMarkdown,
    [videoA?.vocPainPointsText],
  );
  const jtbdB = useMemo(
    () => splitVocPainAndDeepInsight(videoB?.vocPainPointsText ?? '').jtbdMarkdown,
    [videoB?.vocPainPointsText],
  );

  if (!videoA || !videoB) {
    return (
      <div className="py-16 text-center text-xs text-[#86909C]">
        当前筛选条件下暂无可用于对比的视频，请先切换品类或录入新视频。
      </div>
    );
  }

  const maxStepRows = Math.max(skeletonA.length, skeletonB.length);

  const handleSwapAB = (): void => {
    const prevA = videoA.id;
    const prevB = videoB.id;
    setVideoAId(prevB);
    setVideoBId(prevA);
  };

  return (
    <div className="space-y-6">
      {/* 顶部标题与双选择器 */}
      <div className="border-b border-[#F0F1F5] pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#EBF3EE] text-[#173F33]">
              <Columns2 className="h-4 w-4" />
            </span>
            <div>
              <h1 className="text-lg font-bold text-[#1F2329]">A/B 爆款对照矩阵</h1>
              <p className="text-[13px] text-[#646A73]">
                自由挑选全库任意 2 条视频（已载入 {sortedByPlay.length} 条）并排核验开场画面、4T 评分、骨架 6 段与必改痛点差距
              </p>
            </div>
          </div>
          {playRatioBadge ? (
            <span className="rounded-full border border-[#FF5E3A]/30 bg-[#FFF2EE] px-3 py-1 text-xs font-bold text-[#FF5E3A]">
              {playRatioBadge}
            </span>
          ) : null}
        </div>

        {sortedByPlay.length < 2 ? (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            全库当前仅 {sortedByPlay.length} 条已拆解视频，请先录入第 2 条视频后即可自由选择双片对照。
          </div>
        ) : null}

        <div className="mt-4 flex flex-col items-stretch gap-3 md:flex-row md:items-center">
          <CompareVideoPicker
            sideLabel="左侧视频 A（可自由搜索/点击切换）"
            slotTag="A"
            selectedVideo={videoA}
            otherSelectedId={videoB.id}
            candidates={sortedByPlay}
            onSelect={setVideoAId}
            onInspectSingle={(id) => {
              setActiveVideoId(id);
              navigate('/analysis#sec-overview');
            }}
            accentClass="bg-[#FFF2EE] text-[#FF5E3A]"
          />

          <button
            type="button"
            onClick={handleSwapAB}
            title="互换左右 A/B 视频位置"
            className="inline-flex shrink-0 items-center justify-center gap-1 rounded-xl border border-[#DCE2DC] bg-white px-3 py-2 text-xs font-semibold text-[#173F33] shadow-2xs transition-colors hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            <span>互换 A/B</span>
          </button>

          <CompareVideoPicker
            sideLabel="右侧视频 B（可自由搜索/点击切换）"
            slotTag="B"
            selectedVideo={videoB}
            otherSelectedId={videoA.id}
            candidates={sortedByPlay}
            onSelect={setVideoBId}
            onInspectSingle={(id) => {
              setActiveVideoId(id);
              navigate('/analysis#sec-overview');
            }}
            accentClass="bg-[#EBF3EE] text-[#173F33]"
          />
        </div>
      </div>

      {/* 1. 核心量级与公式对比 */}
      <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {[
          { tag: '视频 A', video: videoA, tone: 'border-[#FF5E3A]/25 bg-[#FFF9F7]' },
          { tag: '视频 B', video: videoB, tone: 'border-[#173F33]/20 bg-[#F7FBF9]' },
        ].map(({ tag, video, tone }) => {
          const formula = parseSummaryFormula(video.summaryText);
          return (
            <div key={`${tag}-${video.id}`} className={`rounded-xl border p-4 ${tone}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-white px-2 py-0.5 text-xs font-bold text-[#1F2329] shadow-xs">
                    {tag} · #{video.videoCode || '—'}
                  </span>
                  <span className="text-xs text-[#646A73]">
                    {video.authorHandle || '未知账号'} · {video.productSpu || video.productCategory}
                  </span>
                </div>
                <span className="text-xs font-medium text-[#646A73]">{video.publishDate || '—'}</span>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-4">
                <div>
                  <div className="text-[11px] text-[#646A73]">播放量</div>
                  <div className="text-xl font-extrabold text-[#1F2329]">
                    {formatPlayCount(video.playCount)}
                  </div>
                </div>
                <div className="h-8 w-px bg-[#E5E7EB]" />
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] text-[#646A73]">互动与挂车数据</div>
                  <div className="truncate text-xs font-semibold text-[#1F2329]">
                    {video.playMetricsLabel || '暂无指标摘要'}
                  </div>
                </div>
              </div>

              <div className="mt-3 rounded-lg bg-white/85 px-3 py-2 text-xs text-[#4E5969]">
                <span className="font-bold text-[#1F2329]">一句话爆量公式：</span>
                {formula || '暂未提炼一句话爆量公式'}
              </div>
            </div>
          );
        })}
      </section>

      {/* 2. 关键帧 5 帧横排对照 */}
      <section className="space-y-3 rounded-xl border border-[#ECEEF2] bg-white p-4">
        <h2 className="flex items-center gap-2 text-[14px] font-bold text-[#1F2329]">
          <Film className="h-4 w-4 text-[#FF5E3A]" />
          关键帧前 5 帧横排对照（开场视觉锤与切换节奏）
        </h2>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[
            { tag: `A · #${videoA.videoCode}`, frames: videoA.keyframes.slice(0, 5) },
            { tag: `B · #${videoB.videoCode}`, frames: videoB.keyframes.slice(0, 5) },
          ].map((col) => (
            <div key={col.tag} className="space-y-2">
              <div className="text-xs font-bold text-[#646A73]">{col.tag}</div>
              {col.frames.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#E5E7EB] py-8 text-center text-xs text-[#86909C]">
                  暂无关键帧附件
                </div>
              ) : (
                <div className="grid grid-cols-5 gap-2">
                  {col.frames.map((frame, i) => (
                    <div
                      key={`${frame.name}-${i}`}
                      className="overflow-hidden rounded-lg border border-[#ECEEF2] bg-[#FAFBFD]"
                    >
                      <div className="aspect-[9/16] w-full bg-slate-100">
                        <img
                          src={frame.url}
                          alt={frame.name}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <div className="truncate px-1 py-1 text-center text-[10px] font-medium text-[#646A73]">
                        {frame.name}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* 3. 4T 四力状态矩阵 */}
      <section className="rounded-xl border border-[#ECEEF2] bg-white">
        <div className="border-b border-[#F0F1F5] px-4 py-3">
          <h2 className="flex items-center gap-2 text-[14px] font-bold text-[#1F2329]">
            <Flame className="h-4 w-4 text-[#FF5E3A]" />
            4T 四力诊断并排矩阵
          </h2>
        </div>
        <div className="divide-y divide-[#F0F1F5]">
          {FOUR_T_ORDER.map((dim) => {
            const itemA = badgesA.find((b) => b.name === dim);
            const itemB = badgesB.find((b) => b.name === dim);
            return (
              <div
                key={dim}
                className="grid grid-cols-1 gap-3 px-4 py-3 md:grid-cols-[100px_1fr_1fr]"
              >
                <div className="flex items-center text-xs font-bold text-[#1F2329]">{dim}</div>
                {[itemA, itemB].map((item, sideIdx) => (
                  <div key={sideIdx} className="rounded-lg bg-[#FAFBFD] px-3 py-2 text-xs">
                    {item ? (
                      <div className="space-y-1">
                        <span
                          className={`inline-block rounded border px-1.5 py-0.5 text-[11px] font-bold ${STATUS_BADGE_STYLES[item.status]}`}
                        >
                          {item.statusText}
                        </span>
                        <p className="leading-relaxed text-[#4E5969]">{item.summary}</p>
                      </div>
                    ) : (
                      <span className="text-[#86909C]">暂未提取该维度评语</span>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </section>

      {/* 4. 骨架 6 段并排对比表 */}
      <section className="rounded-xl border border-[#ECEEF2] bg-white">
        <div className="border-b border-[#F0F1F5] px-4 py-3">
          <h2 className="flex items-center gap-2 text-[14px] font-bold text-[#1F2329]">
            <Layers className="h-4 w-4 text-[#173F33]" />
            骨架 6 段结构并排对照（口播与画面对比）
          </h2>
        </div>

        {maxStepRows === 0 ? (
          <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-2">
            <div>
              <div className="mb-1.5 text-xs font-bold text-[#FF5E3A]">A · #{videoA.videoCode}</div>
              <MarkdownBlock content={videoA.skeletonText} emptyText="暂无骨架拆解" />
            </div>
            <div>
              <div className="mb-1.5 text-xs font-bold text-[#173F33]">B · #{videoB.videoCode}</div>
              <MarkdownBlock content={videoB.skeletonText} emptyText="暂无骨架拆解" />
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#F0F1F5] bg-[#FAFBFD] font-semibold text-[#646A73]">
                  <th className="w-32 px-4 py-2.5">环节位置</th>
                  <th className="px-4 py-2.5 text-[#FF5E3A]">
                    视频 A · #{videoA.videoCode}（口播 / 画面）
                  </th>
                  <th className="px-4 py-2.5 text-[#173F33]">
                    视频 B · #{videoB.videoCode}（口播 / 画面）
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F1F5]">
                {Array.from({ length: maxStepRows }).map((_, idx) => {
                  const rowA = skeletonA[idx];
                  const rowB = skeletonB[idx];
                  return (
                    <tr key={idx} className="align-top hover:bg-[#FAFBFD]">
                      <td className="px-4 py-3 font-bold text-[#1F2329]">
                        <div>{rowA?.stepLabel || rowB?.stepLabel || `第${idx + 1}段`}</div>
                      </td>
                      <td className="px-4 py-3 text-[#4E5969]">
                        {rowA ? (
                          <div className="space-y-1">
                            <p>
                              <span className="font-semibold text-[#1F2329]">口播：</span>
                              {rowA.voiceover}
                            </p>
                            <p>
                              <span className="font-semibold text-[#1F2329]">画面：</span>
                              {rowA.visual}
                            </p>
                          </div>
                        ) : (
                          <span className="text-[#86909C]">该片段无此环节</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[#4E5969]">
                        {rowB ? (
                          <div className="space-y-1">
                            <p>
                              <span className="font-semibold text-[#1F2329]">口播：</span>
                              {rowB.voiceover}
                            </p>
                            <p>
                              <span className="font-semibold text-[#1F2329]">画面：</span>
                              {rowB.visual}
                            </p>
                          </div>
                        ) : (
                          <span className="text-[#86909C]">该片段无此环节</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 5. 核心不足必改清单 & Top P0 痛点对照 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {[
          { tag: `A · #${videoA.videoCode}`, video: videoA, jtbd: jtbdA },
          { tag: `B · #${videoB.videoCode}`, video: videoB, jtbd: jtbdB },
        ].map(({ tag, video, jtbd }) => (
          <section
            key={`diff-${tag}-${video.id}`}
            className="space-y-3 rounded-xl border border-[#ECEEF2] bg-white p-4"
          >
            <div className="flex items-center justify-between border-b border-[#F0F1F5] pb-2">
              <span className="text-sm font-bold text-[#1F2329]">{tag} 核心必改与 P0 痛点</span>
              <span className="inline-flex items-center gap-1 text-[11px] text-[#646A73]">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                改拍优先清单
              </span>
            </div>
            <div>
              <div className="mb-1.5 flex items-center gap-1 text-xs font-bold text-[#1F2329]">
                <AlertTriangle className="h-3.5 w-3.5 text-[#FF5E3A]" />
                核心不足必改清单
              </div>
              <MarkdownBlock content={video.issuesText} emptyText="暂无核心不足清单" />
            </div>
            <div>
              <div className="mb-1.5 flex items-center gap-1 text-xs font-bold text-[#1F2329]">
                <Target className="h-3.5 w-3.5 text-[#173F33]" />
                JTBD 痛点与优先级
              </div>
              <MarkdownBlock content={jtbd || video.vocPainPointsText} emptyText="暂无 VOC 痛点表" />
            </div>
          </section>
        ))}
      </div>
    </div>
  );
};
