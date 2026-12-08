import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Film,
  Flame,
  HeartPulse,
  PanelLeftClose,
  PanelLeftOpen,
  PenTool,
  PlaySquare,
  Radar,
  Users,
  X,
} from 'lucide-react';
import { useWorkbench } from '@client/src/context/WorkbenchContext';
import { VideoHeroHeader } from '@client/src/components/VideoHeroHeader';
import { isTaskRedHit, parseCommentCleaning } from '@client/src/utils/bitableParser';

const SIDEBAR_RAIL_KEY = 'tk_cm_sidebar_rail';
const SIDEBAR_WIDTH_KEY = 'tk_cm_sidebar_width';
const DEFAULT_SIDEBAR_WIDTH = 248;
const MIN_SIDEBAR_WIDTH = 184;
const MAX_SIDEBAR_WIDTH = 420;

interface SidebarItem {
  to: string;
  basePath: string;
  anchorId?: string;
  label: string;
  badgeType?: 'comments' | 'scripts' | 'skeletons' | 'parts' | 'red';
}

interface SidebarGroup {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  items: ReadonlyArray<SidebarItem>;
}

const SIDEBAR_GROUPS: readonly SidebarGroup[] = [
  {
    id: 'radar',
    label: '洞察总盘',
    icon: Radar,
    items: [
      {
        to: '/radar',
        basePath: '/radar',
        label: '品类聚合雷达',
      },
      {
        to: '/compare',
        basePath: '/compare',
        label: 'A/B 爆款对照',
      },
    ],
  },
  {
    id: 'analysis',
    label: '原片分析',
    icon: PlaySquare,
    items: [
      {
        to: '/analysis#sec-overview',
        basePath: '/analysis',
        anchorId: 'sec-overview',
        label: '01 关键帧与 4T 总评',
      },
      {
        to: '/analysis#sec-skeleton',
        basePath: '/analysis',
        anchorId: 'sec-skeleton',
        label: '02 骨架 6 栏对照',
      },
      {
        to: '/analysis#sec-issues',
        basePath: '/analysis',
        anchorId: 'sec-issues',
        label: '03 核心不足必改清单',
      },
      {
        to: '/analysis#sec-comments',
        basePath: '/analysis',
        anchorId: 'sec-comments',
        label: '04 评论区高价值原声摘录',
        badgeType: 'comments',
      },
    ],
  },
  {
    id: 'audience',
    label: '观众分析',
    icon: Users,
    items: [
      {
        to: '/audience#sec-profile',
        basePath: '/audience',
        anchorId: 'sec-profile',
        label: '01 受众画像洞察',
      },
      {
        to: '/audience#sec-insight',
        basePath: '/audience',
        anchorId: 'sec-insight',
        label: '02 底层消费洞察',
      },
    ],
  },
  {
    id: 'pain',
    label: '痛点分析',
    icon: HeartPulse,
    items: [
      {
        to: '/pain#sec-voc',
        basePath: '/pain',
        anchorId: 'sec-voc',
        label: '01 痛点/痒点/爽点(VOC)',
      },
      {
        to: '/pain#sec-fission',
        basePath: '/pain',
        anchorId: 'sec-fission',
        label: '02 痛点三维裂变灵感库',
      },
    ],
  },
  {
    id: 'rewrite',
    label: '仿写脚本',
    icon: PenTool,
    items: [
      {
        to: '/rewrite/scripts',
        basePath: '/rewrite/scripts',
        label: '裂变的仿写脚本',
        badgeType: 'scripts',
      },
      {
        to: '/rewrite/modeb',
        basePath: '/rewrite/modeb',
        label: '同款汇总与达人Brief',
      },
    ],
  },
  {
    id: 'library',
    label: '爆点素材库',
    icon: Flame,
    items: [
      {
        to: '/library#sec-skeletons',
        basePath: '/library',
        anchorId: 'sec-skeletons',
        label: '爆款骨架母版',
        badgeType: 'skeletons',
      },
      {
        to: '/library#sec-parts',
        basePath: '/library',
        anchorId: 'sec-parts',
        label: '骨架高光零件',
        badgeType: 'parts',
      },
    ],
  },
  {
    id: 'production',
    label: '派单拍剪',
    icon: Clapperboard,
    items: [
      {
        to: '/production/stats',
        basePath: '/production/stats',
        label: '仿写内容统计表',
        badgeType: 'red',
      },
      {
        to: '/production/review',
        basePath: '/production/review',
        label: '仿写内容数据复盘表',
      },
    ],
  },
  {
    id: 'ai-video',
    label: 'AI生视频',
    icon: Film,
    items: [
      {
        to: '/ai-video/studio',
        basePath: '/ai-video/studio',
        label: '01 AI分镜工作台',
      },
      {
        to: '/ai-video/library',
        basePath: '/ai-video/library',
        label: '02 SPU商品图与成品库',
      },
    ],
  },
];

export const AppShell: React.FC = () => {
  const {
    dataset,
    loading,
    errorMsg,
    activeVideo,
    activeVideoAssets,
    activeVideoScripts,
    filteredTasks,
    activeSectionId,
    setActiveSectionId,
    heroCompactSticky,
    refresh,
  } = useWorkbench();
  const location = useLocation();

  const [railCollapsed, setRailCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_RAIL_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem(SIDEBAR_WIDTH_KEY));
      if (Number.isFinite(saved) && saved >= MIN_SIDEBAR_WIDTH && saved <= MAX_SIDEBAR_WIDTH) {
        return saved;
      }
    } catch {
      // ignore
    }
    return DEFAULT_SIDEBAR_WIDTH;
  });
  const [isResizing, setIsResizing] = useState<boolean>(false);
  const resizeOriginRef = useRef<{ startX: number; startWidth: number }>({
    startX: 0,
    startWidth: DEFAULT_SIDEBAR_WIDTH,
  });
  const latestWidthRef = useRef<number>(sidebarWidth);
  latestWidthRef.current = sidebarWidth;

  const [mobileOpen, setMobileOpen] = useState<boolean>(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const g of SIDEBAR_GROUPS) initial[g.id] = true;
    return initial;
  });

  useEffect(() => {
    if (!isResizing) return;
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const handleMouseMove = (ev: MouseEvent): void => {
      const delta = ev.clientX - resizeOriginRef.current.startX;
      const clamped = Math.max(
        MIN_SIDEBAR_WIDTH,
        Math.min(MAX_SIDEBAR_WIDTH, resizeOriginRef.current.startWidth + delta),
      );
      setSidebarWidth(clamped);
    };

    const handleMouseUp = (): void => {
      setIsResizing(false);
      try {
        window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(latestWidthRef.current));
      } catch {
        // ignore
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing]);

  const handleResizeStart = (e: React.MouseEvent<HTMLDivElement>): void => {
    e.preventDefault();
    resizeOriginRef.current = { startX: e.clientX, startWidth: sidebarWidth };
    setIsResizing(true);
  };

  const handleResizeReset = (): void => {
    setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(DEFAULT_SIDEBAR_WIDTH));
    } catch {
      // ignore
    }
  };

  const toggleGroup = (id: string): void => {
    setExpandedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleRail = (): void => {
    setRailCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_RAIL_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const badges = useMemo(() => {
    const commentsCount = activeVideo
      ? parseCommentCleaning(activeVideo.commentsText).keptCount
      : 0;
    const skeletonsCount = activeVideoAssets.filter((a) => a.category === '骨架结构套路').length;
    const partsCount = activeVideoAssets.filter((a) => a.category !== '骨架结构套路').length;
    const redCount = filteredTasks.filter((t) => isTaskRedHit(t).any).length;
    return {
      comments: commentsCount,
      scripts: activeVideoScripts.length,
      skeletons: skeletonsCount,
      parts: partsCount,
      red: redCount,
    };
  }, [activeVideo, activeVideoAssets, activeVideoScripts.length, filteredTasks]);

  const isAnchorActive = (group: SidebarGroup, item: SidebarItem, index: number): boolean => {
    if (location.pathname !== item.basePath) return false;
    if (!item.anchorId) return true;
    const hashAnchor = location.hash ? location.hash.slice(1) : '';
    const validIds = new Set(group.items.map((x) => x.anchorId).filter(Boolean));
    const currentAnchor =
      (activeSectionId && validIds.has(activeSectionId) && activeSectionId) ||
      (hashAnchor && validIds.has(hashAnchor) && hashAnchor) ||
      (index === 0 ? item.anchorId : '');
    return currentAnchor === item.anchorId;
  };

  const handleAnchorLinkClick = (
    e: React.MouseEvent<HTMLAnchorElement>,
    item: SidebarItem,
  ): void => {
    setMobileOpen(false);
    if (!item.anchorId) return;
    if (location.pathname === item.basePath) {
      e.preventDefault();
      setActiveSectionId(item.anchorId);
      const targetEl = document.getElementById(item.anchorId);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      if (window.location.hash !== `#${item.anchorId}`) {
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}${window.location.search}#${item.anchorId}`,
        );
      }
    } else {
      setActiveSectionId(item.anchorId);
    }
  };

  const renderSidebarContent = (isMobile = false): React.ReactNode => {
    const isNarrow = railCollapsed && !isMobile;

    return (
      <div
        className={`flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#ECEEF2] bg-white shadow-[0_1px_4px_rgba(0,0,0,0.03)] ${
          isMobile ? 'h-full' : ''
        }`}
      >
        {/* 侧栏顶栏 */}
        <div
          className={`flex h-12 shrink-0 items-center border-b border-[#F0F1F5] px-3.5 ${
            isNarrow ? 'justify-center' : 'justify-between'
          }`}
        >
          {!isNarrow ? (
            <span className="truncate text-sm font-bold text-[#1F2329]">分析与执行导航</span>
          ) : null}

          {isMobile ? (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="rounded p-1 text-slate-400 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={toggleRail}
              title={isNarrow ? '展开左侧 6 大类栏目' : '收起左侧栏，留出满宽看表格'}
              className="rounded p-1 text-slate-500 hover:bg-[#F7F8FA] hover:text-[#FF5E3A]"
            >
              {isNarrow ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          )}
        </div>

        {/* 6 大类可折叠菜单（支持全展开后内部独立下滑 + 底部留白） */}
        <nav
          className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain p-2.5 pb-6"
          style={
            !isMobile
              ? { maxHeight: heroCompactSticky ? 'calc(100vh - 172px)' : 'calc(100vh - 128px)' }
              : undefined
          }
        >
          {SIDEBAR_GROUPS.map((group) => {
            const Icon = group.icon;
            const isExpanded = expandedGroups[group.id] !== false;
            const groupActive = group.items.some((i) => location.pathname === i.basePath);

            if (isNarrow) {
              return (
                <Link
                  key={group.id}
                  to={group.items[0].to}
                  title={group.label}
                  className={`flex items-center justify-center rounded-lg py-2.5 transition-colors ${
                    groupActive
                      ? 'bg-[#FFF2EE] text-[#FF5E3A]'
                      : 'text-slate-600 hover:bg-[#F7F8FA] hover:text-[#1F2329]'
                  }`}
                >
                  <Icon className="h-4.5 w-4.5" />
                </Link>
              );
            }

            return (
              <div key={group.id} className="rounded-lg">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[15px] font-bold transition-colors ${
                    groupActive
                      ? 'text-[#FF5E3A]'
                      : 'text-[#1F2329] hover:bg-[#F7F8FA]'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        groupActive ? 'text-[#FF5E3A]' : 'text-slate-500'
                      }`}
                    />
                    <span>{group.label}</span>
                  </span>
                  {isExpanded ? (
                    <ChevronDown className="h-4 w-4 text-slate-400" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-slate-400" />
                  )}
                </button>

                {isExpanded ? (
                  <div className="mt-0.5 space-y-0.5 pl-3">
                    {group.items.map((item, idx) => {
                      const badgeVal = item.badgeType ? badges[item.badgeType] : 0;

                      if (item.anchorId) {
                        const active = isAnchorActive(group, item, idx);
                        return (
                          <Link
                            key={item.to}
                            to={item.to}
                            onClick={(e) => handleAnchorLinkClick(e, item)}
                            className={`flex items-center justify-between rounded-lg border-l-2 px-3 py-2 text-[14px] transition-all ${
                              active
                                ? 'border-[#FF5E3A] bg-[#FFF2EE] font-semibold text-[#FF5E3A]'
                                : 'border-transparent text-[#4E5969] hover:bg-[#F7F8FA] hover:text-[#1F2329]'
                            }`}
                          >
                            <span className="truncate">{item.label}</span>
                            {badgeVal > 0 ? (
                              <span className="ml-1.5 shrink-0 rounded-full bg-[#F0F1F5] px-1.5 py-0.5 text-[11px] font-bold text-slate-600">
                                {badgeVal}
                              </span>
                            ) : null}
                          </Link>
                        );
                      }

                      return (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          onClick={() => setMobileOpen(false)}
                          className={({ isActive }) =>
                            `flex items-center justify-between rounded-lg border-l-2 px-3 py-2 text-[14px] transition-all ${
                              isActive
                                ? 'border-[#FF5E3A] bg-[#FFF2EE] font-semibold text-[#FF5E3A]'
                                : 'border-transparent text-[#4E5969] hover:bg-[#F7F8FA] hover:text-[#1F2329]'
                            }`
                          }
                        >
                          <span className="truncate">{item.label}</span>
                          {badgeVal > 0 ? (
                            <span
                              className={`ml-1.5 shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-bold ${
                                item.badgeType === 'red'
                                  ? 'bg-[#FF5E3A] text-white'
                                  : 'bg-[#F0F1F5] text-slate-600'
                              }`}
                            >
                              {badgeVal}
                            </span>
                          ) : null}
                        </NavLink>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </nav>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#F5F6F8] text-[#1F2329]">
      <VideoHeroHeader onOpenMobileNav={() => setMobileOpen(true)} />

      {dataset?.warnings && dataset.warnings.length > 0 ? (
        <div className="mx-auto mt-3 max-w-[1600px] px-4 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
            <span>{dataset.warnings.join('；')}</span>
            <button
              type="button"
              onClick={() => void refresh()}
              className="rounded border border-amber-300 bg-white px-2.5 py-0.5 text-xs font-semibold"
            >
              重新同步
            </button>
          </div>
        </div>
      ) : null}

      {/* 下半部：左侧 6 大类白卡片侧栏（支持全展开滚动 + 鼠标左右拖宽） + 右侧纯白分区主工作区 */}
      <div className="mx-auto mt-3 flex max-w-[1600px] items-start gap-3.5 px-4 pb-8 sm:px-5">
        <aside
          className={`sticky hidden shrink-0 self-start lg:flex lg:flex-col ${
            isResizing ? '' : 'transition-[width] duration-150'
          } ${heroCompactSticky ? 'top-[108px]' : 'top-16'}`}
          style={{
            width: railCollapsed ? 58 : sidebarWidth,
            maxHeight: heroCompactSticky ? 'calc(100vh - 120px)' : 'calc(100vh - 76px)',
          }}
        >
          {renderSidebarContent(false)}
          {!railCollapsed ? (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="左右拖动调整侧边栏宽度"
              title="左右拖动调整侧边栏宽度（双击恢复默认）"
              onMouseDown={handleResizeStart}
              onDoubleClick={handleResizeReset}
              className="group/resize absolute top-2 -right-2.5 bottom-2 z-20 flex w-3.5 cursor-col-resize items-center justify-center"
            >
              <span
                className={`h-full w-[2px] rounded-full transition-colors ${
                  isResizing
                    ? 'bg-[#FF5E3A]'
                    : 'bg-transparent group-hover/resize:bg-[#FF5E3A]/65'
                }`}
              />
            </div>
          ) : null}
        </aside>

        {mobileOpen ? (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div className="h-full w-[264px] bg-[#F5F6F8] p-2 shadow-2xl">
              {renderSidebarContent(true)}
            </div>
            <button
              type="button"
              aria-label="关闭侧边栏"
              onClick={() => setMobileOpen(false)}
              className="flex-1 bg-black/45"
            />
          </div>
        ) : null}

        <main className="min-w-0 flex-1 rounded-xl border border-[#ECEEF2] bg-white p-4 shadow-[0_1px_4px_rgba(0,0,0,0.03)] sm:p-5">
          {errorMsg ? (
            <div className="mb-4 flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => void refresh()}
                className="rounded bg-[#FF5E3A] px-3 py-1 font-semibold text-white"
              >
                重试
              </button>
            </div>
          ) : null}

          {loading && !dataset ? (
            <div className="flex min-h-[420px] flex-col items-center justify-center gap-2 text-sm text-slate-500">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#FF5E3A] border-t-transparent" />
              <span>正在同步飞书多维表格数据...</span>
            </div>
          ) : (
            <Outlet />
          )}
        </main>
      </div>
    </div>
  );
};