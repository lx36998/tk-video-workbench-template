import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  ExternalLink,
  ListVideo,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { PRODUCT_CATEGORIES, useWorkbench } from '@client/src/context/WorkbenchContext';
import {
  formatPlayCount,
  parseBilingualTitleParts,
  parseMetricsSnapshot,
} from '@client/src/utils/bitableParser';

const BASE_WIKI_URL = 'https://your-org.feishu.cn/base/YOUR_FEISHU_BASE_TOKEN';

export const VideoHeroHeader: React.FC<{
  onOpenMobileNav?: () => void;
}> = ({ onOpenMobileNav }) => {
  const {
    filteredVideos,
    activeVideo,
    activeVideoScripts,
    activeVideoAssets,
    setActiveVideoId,
    categoryFilter,
    setCategoryFilter,
    spuFilter,
    setSpuFilter,
    availableSpus,
    loading,
    refresh,
    openIngestModal,
    waitSeconds,
    retriggeringOrca,
    retriggerNote,
    retriggerOrca,
    manualHeroCollapsed,
    setManualHeroCollapsed,
    setHeroCompactSticky,
  } = useWorkbench();

  const location = useLocation();
  const navigate = useNavigate();
  // 页面下滑超过 180px 自动展示吸顶压缩条（低于 70px 迟滞恢复），彻底避免文档流高度突变引起的回弹抖动
  const [scrolledPast, setScrolledPast] = useState<boolean>(false);
  const [switcherOpen, setSwitcherOpen] = useState<boolean>(false);
  const [switcherQuery, setSwitcherQuery] = useState<string>('');
  const [copiedField, setCopiedField] = useState<string>('');
  const [completionNotice, setCompletionNotice] = useState<{
    videoId: string;
    videoCode: string;
    elapsedSec: number;
    assetsCount: number;
    scriptsCount: number;
  } | null>(null);
  const prevDraftStateRef = useRef<{
    id: string;
    isDraftOnly: boolean;
    waitSec: number;
    videoCode: string;
  } | null>(null);

  useEffect(() => {
    let rafId = 0;
    const onScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const y = window.scrollY;
        setScrolledPast((prev) => {
          if (!prev && y > 180) return true;
          if (prev && y < 70) return false;
          return prev;
        });
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const showCompactBar = Boolean(activeVideo) && (manualHeroCollapsed || scrolledPast);

  useEffect(() => {
    setHeroCompactSticky(showCompactBar);
  }, [showCompactBar, setHeroCompactSticky]);

  const avgPlayCount = useMemo(() => {
    const valid = filteredVideos.filter((v) => v.playCount > 0);
    if (valid.length === 0) return 1;
    return Math.round(valid.reduce((s, v) => s + v.playCount, 0) / valid.length) || 1;
  }, [filteredVideos]);

  const currentIdx = useMemo(() => {
    if (!activeVideo) return -1;
    return filteredVideos.findIndex((v) => v.id === activeVideo.id);
  }, [filteredVideos, activeVideo]);

  const titleParts = useMemo(
    () => (activeVideo ? parseBilingualTitleParts(activeVideo.title) : null),
    [activeVideo],
  );

  const metrics = useMemo(
    () => (activeVideo ? parseMetricsSnapshot(activeVideo.metricsAndStrategy) : null),
    [activeVideo],
  );

  const heroThumb = activeVideo?.coverUrl || activeVideo?.keyframes[0]?.url || '';
  const playRatio = activeVideo ? activeVideo.playCount / avgPlayCount : 0;
  const cleanHandle = activeVideo?.authorHandle.replace(/^@+/, '') || '未知作者';

  const switcherList = useMemo(() => {
    const q = switcherQuery.trim().toLowerCase();
    return filteredVideos.filter((v) => {
      if (!q) return true;
      return (
        v.title.toLowerCase().includes(q) ||
        v.videoCode.toLowerCase().includes(q) ||
        v.authorHandle.toLowerCase().includes(q) ||
        v.productSpu.toLowerCase().includes(q)
      );
    });
  }, [filteredVideos, switcherQuery]);

  const handleCopy = async (text: string, key: string): Promise<void> => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(key);
      window.setTimeout(() => setCopiedField(''), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const handlePrevNext = (delta: number): void => {
    if (filteredVideos.length === 0) return;
    const idx = currentIdx >= 0 ? currentIdx : 0;
    const nextIdx = (idx + delta + filteredVideos.length) % filteredVideos.length;
    setActiveVideoId(filteredVideos[nextIdx].id);
  };

  const handleExpandHero = (): void => {
    setManualHeroCollapsed(false);
    if (window.scrollY > 70) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const isWideTableRoute = location.pathname.startsWith('/production/');

  // 当当前正处于等待拆解的草稿视频流转为「已完成全部拆解」时，弹出一次性完成提示
  useEffect(() => {
    if (!activeVideo) {
      prevDraftStateRef.current = null;
      setCompletionNotice(null);
      return;
    }
    const prev = prevDraftStateRef.current;
    if (
      prev &&
      prev.id === activeVideo.id &&
      prev.isDraftOnly &&
      !activeVideo.isDraftOnly
    ) {
      setCompletionNotice({
        videoId: activeVideo.id,
        videoCode: activeVideo.videoCode,
        elapsedSec: prev.waitSec,
        assetsCount: activeVideoAssets.length,
        scriptsCount: activeVideoScripts.length,
      });
    } else if (completionNotice && completionNotice.videoId !== activeVideo.id) {
      setCompletionNotice(null);
    }
    prevDraftStateRef.current = {
      id: activeVideo.id,
      isDraftOnly: Boolean(activeVideo.isDraftOnly),
      waitSec: waitSeconds,
      videoCode: activeVideo.videoCode,
    };
  }, [activeVideo, activeVideoAssets.length, activeVideoScripts.length, waitSeconds, completionNotice]);

  // 完成提示不常驻：短暂稳定呈现 900ms 后，画面一动（滚动、滚轮、触摸、点击、按键或光标明显移动）即自动隐藏
  useEffect(() => {
    if (!completionNotice) return;
    let disposed = false;
    let startPos: { x: number; y: number } | null = null;
    const dismiss = () => {
      if (!disposed) {
        disposed = true;
        setCompletionNotice(null);
      }
    };
    const onPointerDown = () => {
      // 略延迟 150ms，保证如果用户刚好点在提示条的跳转按钮上能先触发路由跳转
      window.setTimeout(dismiss, 150);
    };
    const onPointerMove = (ev: PointerEvent) => {
      if (!startPos) {
        startPos = { x: ev.clientX, y: ev.clientY };
        return;
      }
      const dx = ev.clientX - startPos.x;
      const dy = ev.clientY - startPos.y;
      if (dx * dx + dy * dy >= 24 * 24) {
        dismiss();
      }
    };

    const armTimer = window.setTimeout(() => {
      if (disposed) return;
      window.addEventListener('scroll', dismiss, { capture: true, passive: true });
      window.addEventListener('wheel', dismiss, { passive: true });
      window.addEventListener('touchmove', dismiss, { passive: true });
      window.addEventListener('keydown', dismiss, { passive: true });
      window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
      window.addEventListener('pointermove', onPointerMove, { passive: true });
    }, 900);
    const maxTimer = window.setTimeout(dismiss, 18000);

    return () => {
      disposed = true;
      window.clearTimeout(armTimer);
      window.clearTimeout(maxTimer);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('wheel', dismiss);
      window.removeEventListener('touchmove', dismiss);
      window.removeEventListener('keydown', dismiss);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, [completionNotice]);

  return (
    <>
      {/* 最顶部全球导航工具条：品牌 + 切换视频 + 品类SPU + 录新视频 + 刷新 + 打开原表 */}
      <header className="sticky top-0 z-30 border-b border-[#ECEEF2] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
        <div className="mx-auto flex min-h-14 max-w-[1600px] flex-wrap items-center justify-between gap-2.5 px-4 py-1.5 sm:px-5">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            {onOpenMobileNav ? (
              <button
                type="button"
                onClick={onOpenMobileNav}
                className="inline-flex items-center rounded-lg border border-[#ECEEF2] bg-[#F7F8FA] p-1.5 text-slate-700 lg:hidden"
                aria-label="打开左侧栏目"
              >
                <ListVideo className="h-4.5 w-4.5" />
              </button>
            ) : null}

            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#FF5E3A] text-xs font-black text-white">
                TK
              </span>
              <span className="text-base font-bold tracking-tight text-[#1F2329]">
                TK 短视频内容工作台
              </span>
            </div>

            <span className="hidden h-4 w-px bg-[#ECEEF2] sm:inline-block" />

            {/* 上/下条快速切换 + 选样片下拉 */}
            <div className="flex items-center gap-1 rounded-lg border border-[#ECEEF2] bg-[#F7F8FA] px-2 py-1">
              <button
                type="button"
                onClick={() => handlePrevNext(-1)}
                disabled={filteredVideos.length <= 1}
                className="rounded p-0.5 text-slate-600 hover:bg-white disabled:opacity-40"
                title="上一条视频"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setSwitcherOpen(true)}
                className="flex max-w-[220px] items-center gap-1 truncate px-1.5 text-sm font-semibold text-[#1F2329] hover:text-[#FF5E3A] sm:max-w-[300px]"
              >
                <span className="truncate">
                  {activeVideo
                    ? `${activeVideo.videoCode}｜${titleParts?.zhTitle || activeVideo.title}`
                    : '选择样片'}
                </span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              </button>
              <button
                type="button"
                onClick={() => handlePrevNext(1)}
                disabled={filteredVideos.length <= 1}
                className="rounded p-0.5 text-slate-600 hover:bg-white disabled:opacity-40"
                title="下一条视频"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            {/* 全局两级商品筛选 */}
            <div className="hidden items-center gap-1.5 rounded-lg border border-[#ECEEF2] bg-[#F7F8FA] px-3 py-1 text-sm md:flex">
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="bg-transparent font-semibold text-[#1F2329] focus:outline-none"
              >
                <option value="全部">全部品类</option>
                {PRODUCT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <span className="text-slate-300">/</span>
              <select
                value={spuFilter}
                onChange={(e) => setSpuFilter(e.target.value)}
                className="max-w-[160px] bg-transparent font-semibold text-[#1F2329] focus:outline-none"
              >
                {availableSpus.map((s) => (
                  <option key={s} value={s}>
                    {s === '全部' ? '全部款(SPU)' : s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 顶部右侧核心按钮：录新视频、刷新、打开原表 */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                openIngestModal(null, (rid) => {
                  if (rid) setActiveVideoId(rid);
                })
              }
              className="inline-flex items-center gap-1 rounded-lg bg-[#FF5E3A] px-3.5 py-1.5 text-sm font-semibold text-white shadow-2xs hover:bg-[#E84D2B]"
            >
              <Plus className="h-4 w-4" />
              录新视频
            </button>

            <button
              type="button"
              onClick={() => void refresh(activeVideo?.id, false)}
              disabled={loading}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-sm font-medium text-[#1F2329] hover:bg-[#F7F8FA] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>

            <a
              href={BASE_WIKI_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-sm font-medium text-[#1F2329] hover:bg-[#F7F8FA]"
            >
              打开原表
              <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
            </a>
          </div>
        </div>

        {/* 下滑或展开明细时自动停靠在导航条下方的 44px 极简摘要条 */}
        {showCompactBar && activeVideo ? (
          <div className="border-t border-[#F0F1F5] bg-[#FAFBFD]/95 backdrop-blur-xs">
            <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-4 py-1.5 sm:px-5">
              <div className="flex min-w-0 items-center gap-2.5 text-[13px]">
                {heroThumb ? (
                  <img
                    src={heroThumb}
                    alt=""
                    onError={(event) => { const fallback = activeVideo.keyframes[0]?.url; if (fallback && event.currentTarget.src !== fallback) event.currentTarget.src = fallback; }}
                    className="h-7 w-5.5 shrink-0 rounded border border-slate-200 object-cover"
                  />
                ) : null}
                <span className="shrink-0 rounded bg-[#FF5E3A] px-1.5 py-0.5 text-xs font-bold text-white">
                  {activeVideo.videoCode}
                </span>
                <span className="truncate font-bold text-[#1F2329]">
                  {titleParts?.zhTitle || activeVideo.title}
                </span>
                {titleParts?.enTitle ? (
                  <span className="hidden truncate text-xs text-[#8F959E] xl:inline">
                    / {titleParts.enTitle}
                  </span>
                ) : null}
                <span className="hidden shrink-0 text-[#646A73] md:inline">
                  · @{cleanHandle} · 播放{' '}
                  <strong className="text-[#1F2329]">
                    {formatPlayCount(activeVideo.playCount)}
                  </strong>{' '}
                  · 互动率{' '}
                  <strong className="text-[#FF5E3A]">{metrics?.engagementRate || '-'}</strong>
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {activeVideo.sourceUrl ? (
                  <a
                    href={activeVideo.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-medium text-[#1F2329] hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
                  >
                    打开原视频 ↗
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={handleExpandHero}
                  className="inline-flex items-center gap-1 rounded border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
                >
                  {scrolledPast && !manualHeroCollapsed ? '回到顶部展开' : '展开视频头卡'}
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </header>

      {/* 单条具体视频顶部高光信息卡：紧凑无留白，数据指标嵌入左侧主列与右侧账号卡齐平 */}
      {!manualHeroCollapsed ? (
        <div className="mx-auto mt-3 max-w-[1600px] px-4 sm:px-5">
          {!activeVideo ? (
            <div className="rounded-xl border border-dashed border-[#D8DCE6] bg-white px-4 py-6 text-center text-sm text-slate-500">
              当前筛选条件下暂无样片，请点击右上角「录新视频」或切换品类筛选。
            </div>
          ) : (
            <div className="rounded-xl border border-[#ECEEF2] bg-white px-3.5 py-2.5 shadow-[0_1px_4px_rgba(0,0,0,0.03)]">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-stretch lg:justify-between">
                {/* 左侧区域：上半部分（缩略图 + 标题标签），紧接下半部分（更精致紧凑的 6 项核心指标） */}
                <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                  <div className="flex items-start gap-3">
                    <a
                      href={activeVideo.sourceUrl || '#'}
                      target={activeVideo.sourceUrl ? '_blank' : undefined}
                      rel="noopener noreferrer"
                      onClick={(e) => {
                        if (!activeVideo.sourceUrl) e.preventDefault();
                      }}
                      title={activeVideo.sourceUrl ? '点击打开原视频' : '暂无原视频外链'}
                      className="group relative h-[92px] w-[68px] shrink-0 overflow-hidden rounded-lg border border-[#ECEEF2] bg-slate-100"
                    >
                      {heroThumb ? (
                        <img
                          src={heroThumb}
                          alt={activeVideo.title}
                          onError={(event) => { const fallback = activeVideo.keyframes[0]?.url; if (fallback && event.currentTarget.src !== fallback) event.currentTarget.src = fallback; }}
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-xs text-slate-400">
                          暂无封面
                        </div>
                      )}
                      <span className="absolute inset-0 flex items-center justify-center bg-black/20 transition-colors group-hover:bg-black/35">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-xs">
                          <Play className="h-3 w-3 translate-x-0.5 fill-white" />
                        </span>
                      </span>
                    </a>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-[#FF5E3A] px-2 py-0.5 text-[11px] font-extrabold text-white">
                              序号 {activeVideo.videoCode || '-'}
                            </span>
                            {activeVideo.isDraftOnly ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 ring-1 ring-amber-300/70">
                                <Loader2 className="h-3 w-3 animate-spin" />
                                AI 深度拆解中 · {waitSeconds}s
                              </span>
                            ) : null}
                            <h2 className="text-[15.5px] leading-snug font-bold text-[#1F2329]">
                              {titleParts?.zhTitle || activeVideo.title}
                            </h2>
                            <button
                              type="button"
                              onClick={() => void handleCopy(activeVideo.title, 'title')}
                              className="inline-flex items-center gap-1 rounded border border-[#E5E7EB] bg-[#F7F8FA] px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
                            >
                              {copiedField === 'title' ? (
                                <Check className="h-3 w-3 text-emerald-600" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              {copiedField === 'title' ? '已复制' : '复制'}
                            </button>
                          </div>
                          {titleParts?.enTitle ? (
                            <p className="mt-0.5 text-[12px] font-medium text-[#646A73]">
                              {titleParts.enTitle}
                            </p>
                          ) : null}
                        </div>

                        <button
                          type="button"
                          onClick={() => setManualHeroCollapsed(true)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-0.5 text-[11px] text-slate-500 hover:text-slate-800"
                          title={isWideTableRoute ? '折叠头卡给表格留更多空间' : '折叠顶部信息卡'}
                        >
                          收起头卡
                          <ChevronUp className="h-3 w-3" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-0.5 text-[12px] text-[#646A73]">
                        <span>发布于 {activeVideo.publishDate || '-'}</span>
                        <button
                          type="button"
                          onClick={() => void handleCopy(activeVideo.videoId, 'vid')}
                          className="inline-flex items-center gap-1 font-mono hover:text-[#FF5E3A]"
                          title="点击复制视频ID"
                        >
                          视频ID：{activeVideo.videoId || '-'}
                          {copiedField === 'vid' ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3 text-slate-400" />
                          )}
                        </button>
                        <span>
                          品类：{activeVideo.productCategory}
                          {activeVideo.productSpu ? ` / ${activeVideo.productSpu}` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => void refresh(activeVideo.id, false)}
                          className="font-semibold text-[#FF5E3A] hover:underline"
                        >
                          刷新数据
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {activeVideo.productSpu ? (
                          <span className="rounded bg-[#FFF2EE] px-1.5 py-0.5 text-[11px] font-semibold text-[#FF5E3A]">
                            款号：{activeVideo.productSpu}
                          </span>
                        ) : null}
                        {activeVideo.formatTags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded bg-[#EEF5FF] px-1.5 py-0.5 text-[11px] font-medium text-[#2F6FED]"
                          >
                            {tag}
                          </span>
                        ))}
                        {metrics?.strategyLabel ? (
                          <span className="rounded bg-[#F7F8FA] px-1.5 py-0.5 text-[11px] font-medium text-slate-600 ring-1 ring-[#ECEEF2]">
                            {metrics.strategyLabel}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* 紧凑 6 项核心指标条：更小更轻盈 */}
                  <div className="grid grid-cols-3 gap-x-2.5 gap-y-1 border-t border-[#F0F1F5] pt-2 sm:grid-cols-6">
                    <div className="min-w-0">
                      <div className="text-[10.5px] leading-none text-[#8F959E]">播放量</div>
                      <div className="mt-1 text-[14px] leading-tight font-bold text-[#1F2329] tabular-nums">
                        {formatPlayCount(activeVideo.playCount)}
                      </div>
                      <div className="mt-0.5 truncate text-[10px] leading-tight text-[#9AA0A6]">
                        均值 {formatPlayCount(avgPlayCount)} (
                        <span className={playRatio >= 1.5 ? 'font-bold text-[#FF5E3A]' : ''}>
                          {playRatio.toFixed(1)}×
                        </span>
                        )
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10.5px] leading-none text-[#8F959E]">点赞数</div>
                      <div className="mt-1 text-[14px] leading-tight font-bold text-[#1F2329] tabular-nums">
                        {metrics?.likes || '-'}
                      </div>
                      <div className="mt-0.5 truncate text-[10px] leading-tight text-[#9AA0A6]">
                        01 表实采点赞
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10.5px] leading-none text-[#8F959E]">转发数</div>
                      <div className="mt-1 text-[14px] leading-tight font-bold text-[#1F2329] tabular-nums">
                        {metrics?.shares || '-'}
                      </div>
                      <div className="mt-0.5 truncate text-[10px] leading-tight text-[#9AA0A6]">
                        社交扩散转发
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10.5px] leading-none text-[#8F959E]">评论数</div>
                      <div className="mt-1 text-[14px] leading-tight font-bold text-[#1F2329] tabular-nums">
                        {metrics?.comments || '-'}
                      </div>
                      <div className="mt-0.5 truncate text-[10px] leading-tight text-[#9AA0A6]">
                        含高信号 VOC
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10.5px] leading-none text-[#8F959E]">收藏数</div>
                      <div className="mt-1 text-[14px] leading-tight font-bold text-[#1F2329] tabular-nums">
                        {metrics?.saves || '-'}
                      </div>
                      <div className="mt-0.5 truncate text-[10px] leading-tight text-[#9AA0A6]">
                        高意向种草留存
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10.5px] leading-none text-[#8F959E]">互动率</div>
                      <div className="mt-1 text-[14px] leading-tight font-bold text-[#FF5E3A] tabular-nums">
                        {metrics?.engagementRate || '-'}
                      </div>
                      <div
                        className="mt-0.5 truncate text-[10px] leading-tight text-[#9AA0A6]"
                        title={metrics?.strategyDetail || '由点赞/评/藏/转计算'}
                      >
                        {metrics?.strategyDetail ? metrics.strategyDetail : '由赞评藏转计算'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 右侧：紧凑型账号灰底卡 */}
                <div className="flex w-full shrink-0 flex-col justify-between rounded-xl border border-[#EFEFF4] bg-[#F7F8FA] p-2.5 lg:w-[224px]">
                  <div className="flex items-center gap-2">
                    <div className="flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-full bg-white text-[#FF5E3A] ring-1 ring-[#ECEEF2]">
                      <User className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] leading-tight font-bold text-[#1F2329]">
                        @{cleanHandle}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10.5px] text-[#8F959E]">
                        ID: {activeVideo.videoId || activeVideo.videoCode}
                      </div>
                    </div>
                  </div>

                  <div className="my-2 grid grid-cols-2 gap-1.5 border-y border-[#ECEEF2] py-1.5 text-center">
                    <div>
                      <div className="text-[10.5px] text-[#8F959E]">裂变仿写脚本</div>
                      <div className="text-[12px] font-bold text-[#1F2329]">
                        {activeVideoScripts.length} 篇
                      </div>
                    </div>
                    <div className="border-l border-[#ECEEF2]">
                      <div className="text-[10.5px] text-[#8F959E]">精选爆点资产</div>
                      <div className="text-[12px] font-bold text-[#1F2329]">
                        {activeVideoAssets.length} 条
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {activeVideo.sourceUrl ? (
                      <a
                        href={activeVideo.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#FF5E3A] bg-white px-2 py-1 text-[11px] font-semibold text-[#FF5E3A] hover:bg-[#FFF2EE]"
                      >
                        打开原视频
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    ) : (
                      <span className="inline-flex items-center justify-center rounded-lg border border-[#E5E7EB] bg-white/60 px-2 py-1 text-[11px] text-slate-400">
                        无原片链接
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setSwitcherOpen(true)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#FF5E3A] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#E84D2B]"
                    >
                      切换视频 ({filteredVideos.length})
                    </button>
                  </div>
                </div>
              </div>

              {activeVideo.isDraftOnly ? (() => {
                const hasRealText = (txt: string): boolean => {
                  const t = txt.trim();
                  return (
                    Boolean(t) &&
                    !t.startsWith('⏳') &&
                    !t.includes('【自动建档占位】') &&
                    !t.includes('【本机 Orca') &&
                    !t.includes('【口播已实采')
                  );
                };
                const step1Done =
                  activeVideo.playCount > 0 ||
                  activeVideo.keyframes.length > 0 ||
                  (Boolean(activeVideo.commentsText) && !activeVideo.commentsText.includes('正在'));
                const step2Done =
                  activeVideo.skeletonText.includes('①抓钩') &&
                  Boolean(activeVideo.issuesText.trim()) &&
                  hasRealText(activeVideo.summaryText);
                const step3Done =
                  activeVideo.vocAudienceText.includes('人群与交易角色') &&
                  activeVideo.vocPainPointsText.includes('底层消费洞察') &&
                  hasRealText(activeVideo.vocPainPointsText);
                const step4Done =
                  activeVideo.painPointFissionText.includes('编号与维度') &&
                  hasRealText(activeVideo.painPointFissionText);
                const step5Done =
                  !activeVideo.isDraftOnly ||
                  activeVideo.archiveStatus === '归档完成' ||
                  (activeVideoAssets.length >= 1 && activeVideoScripts.length >= 2);
                const milestones = [
                  { label: '① 采集与关键帧', done: step1Done, route: '/analysis#sec-comments' },
                  { label: '② 原片分析', done: step2Done, route: '/analysis#sec-skeleton' },
                  { label: '③ 受众与底层洞察', done: step3Done, route: '/audience#sec-profile' },
                  { label: '④ 痛点VOC与裂变', done: step4Done, route: '/pain#sec-voc' },
                  { label: '⑤ 爆点与仿写脚本', done: step5Done, route: '/rewrite/scripts' },
                ];
                const doneCount = milestones.filter((m) => m.done).length;
                const progressPct = Math.max(8, Math.round((doneCount / milestones.length) * 100));
                const showManualFallback =
                  activeVideo.archiveStatus !== '部分可用' && waitSeconds >= 90;
                return (
                  <div className="mt-3 space-y-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 font-bold text-amber-950">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FF5E3A]" />
                          {activeVideo.archiveStatus === '部分可用'
                            ? `自动高速分段点亮中（${doneCount}/5 已就绪，可点击提前浏览）`
                            : '全自动高速拆解运转中 · 无需手动唤醒（约 35s 首屏 / ~3 分钟全归档）'}
                        </span>
                        <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                          {progressPct}% · 已用 {waitSeconds}s
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {showManualFallback ? (
                          <button
                            type="button"
                            disabled={retriggeringOrca}
                            onClick={() => void retriggerOrca(activeVideo)}
                            className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
                          >
                            <Sparkles className="h-3 w-3" />
                            超时重试
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => openIngestModal(activeVideo)}
                          className="rounded border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold"
                        >
                          补充资料
                        </button>
                        {retriggerNote ? <span className="text-xs text-emerald-700">{retriggerNote}</span> : null}
                      </div>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-amber-200/70">
                      <div
                        className="h-full rounded-full bg-[#FF5E3A] transition-all duration-500"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {milestones.map((m) => (
                        <button
                          key={m.label}
                          type="button"
                          onClick={() => navigate(m.route)}
                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                            m.done
                              ? 'bg-emerald-100 text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-200/70'
                              : 'bg-white/90 text-amber-800 ring-1 ring-amber-200 hover:bg-white'
                          }`}
                        >
                          {m.done ? '✅' : '⏳'} {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })() : completionNotice && completionNotice.videoId === activeVideo.id ? (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900 shadow-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                    <span className="font-bold">
                      序号 {completionNotice.videoCode} 已全部拆解完成！
                    </span>
                    <span className="text-emerald-800">
                      {completionNotice.elapsedSec > 0 ? `耗时 ${completionNotice.elapsedSec}s · ` : ''}
                      原片6段 / L1–L4 洞察 / {completionNotice.assetsCount} 条爆点 / {completionNotice.scriptsCount} 版 Neon High 仿写脚本已就绪（移动或滚动页面自动收起）
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCompletionNotice(null);
                        navigate('/rewrite/scripts');
                      }}
                      className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      去看 6 版仿写脚本 →
                    </button>
                    <button
                      type="button"
                      onClick={() => setCompletionNotice(null)}
                      className="rounded p-1 text-emerald-700 hover:bg-emerald-100"
                      aria-label="关闭完成提示"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {/* 全库样片切换弹窗 */}
      {switcherOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div className="flex max-h-[82vh] w-full max-w-3xl flex-col rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#ECEEF2] px-5 py-3.5">
              <div className="text-base font-bold text-[#1F2329]">
                切换当前研究样片（{switcherList.length} 条）
              </div>
              <button
                type="button"
                onClick={() => setSwitcherOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="border-b border-[#ECEEF2] px-5 py-3">
              <div className="relative">
                <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={switcherQuery}
                  onChange={(e) => setSwitcherQuery(e.target.value)}
                  placeholder="搜序号、@账号、中英文标题或产品款..."
                  className="w-full rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] py-2 pr-3 pl-9 text-sm focus:border-[#FF5E3A] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div className="flex-1 divide-y divide-[#F2F3F7] overflow-y-auto px-5 py-2">
              {switcherList.map((v) => {
                const isSel = v.id === activeVideo?.id;
                const p = parseBilingualTitleParts(v.title);
                const m = parseMetricsSnapshot(v.metricsAndStrategy);
                const ratio = v.playCount / avgPlayCount;
                const h = v.authorHandle.replace(/^@+/, '') || '未知';
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setActiveVideoId(v.id);
                      setSwitcherOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 py-3 text-left transition-colors ${
                      isSel ? 'bg-[#FFF2EE]/70' : 'hover:bg-[#F7F8FA]'
                    }`}
                  >
                    {v.coverUrl || v.keyframes[0]?.url ? (
                      <img
                        src={v.coverUrl || v.keyframes[0].url}
                        alt=""
                        onError={(event) => { const fallback = v.keyframes[0]?.url; if (fallback && event.currentTarget.src !== fallback) event.currentTarget.src = fallback; }}
                        className="h-14 w-10 shrink-0 rounded border border-[#ECEEF2] object-cover"
                      />
                    ) : (
                      <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded border border-dashed border-[#D8DCE6] text-[10px] text-slate-400">
                        无图
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-[#FF5E3A] px-1.5 py-0.5 text-xs font-bold text-white">
                          {v.videoCode}
                        </span>
                        {v.isDraftOnly ? (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10.5px] font-bold text-amber-800">
                            ⏳ 拆解中
                          </span>
                        ) : null}
                        <span className="truncate text-sm font-bold text-[#1F2329]">{p.zhTitle}</span>
                        {ratio >= 1.5 ? (
                          <span className="rounded bg-rose-100 px-1.5 py-0.5 text-xs font-bold text-[#FF5E3A]">
                            {ratio.toFixed(1)}×均值
                          </span>
                        ) : null}
                      </div>
                      {p.enTitle ? (
                        <div className="mt-0.5 truncate text-xs text-[#646A73]">{p.enTitle}</div>
                      ) : null}
                      <div className="mt-1 flex flex-wrap gap-2 text-xs text-[#8F959E]">
                        <span>@{h}</span>
                        <span>·</span>
                        <span>播放 {formatPlayCount(v.playCount)}</span>
                        <span>·</span>
                        <span>互动率 {m.engagementRate}</span>
                        <span>·</span>
                        <span>{v.productSpu || v.productCategory}</span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
};
