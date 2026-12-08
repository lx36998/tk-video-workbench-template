import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  PRODUCT_CATEGORIES,
  type AssetRecord,
  type BoardDataset,
  type ScriptRecord,
  type StrategyRecord,
  type TaskRecord,
  type VideoRecord,
} from '@shared/api.interface';
import { fetchBoardDataset, triggerOrcaWebhook } from '@client/src/api/bitableBoard';
import { matchVideoScripts } from '@client/src/utils/bitableParser';
import { ModeBStrategyDrawer } from '@client/src/components/ModeBStrategyDrawer';
import { VideoIngestModal } from '@client/src/components/VideoIngestModal';

interface WorkbenchContextValue {
  dataset: BoardDataset | null;
  loading: boolean;
  errorMsg: string;
  categoryFilter: string;
  setCategoryFilter: (cat: string) => void;
  spuFilter: string;
  setSpuFilter: (spu: string) => void;
  availableSpus: string[];
  filteredVideos: VideoRecord[];
  filteredScripts: ScriptRecord[];
  filteredTasks: TaskRecord[];
  filteredAssets: AssetRecord[];
  filteredStrategies: StrategyRecord[];
  activeVideoId: string;
  setActiveVideoId: (id: string) => void;
  activeVideo: VideoRecord | null;
  activeVideoScripts: ScriptRecord[];
  activeVideoAssets: AssetRecord[];
  pendingExpBanner: string;
  setPendingExpBanner: (msg: string) => void;
  refresh: (preferVideoId?: string, silent?: boolean, preferTaskId?: string) => Promise<void>;
  lastPreferredVideoId: string;
  setLastPreferredVideoId: (id: string) => void;
  lastPreferredTaskId: string;
  setLastPreferredTaskId: (id: string) => void;
  openIngestModal: (initialVideo?: VideoRecord | null, onDone?: (rid?: string) => void) => void;
  openModeBDrawer: (
    type: 'mode_b_strategy' | 'creator_brief',
    script?: ScriptRecord | null,
    videoIds?: string[],
  ) => void;
  waitSeconds: number;
  retriggeringOrca: boolean;
  retriggerNote: string;
  watchDraftVideo: (video: VideoRecord | null) => void;
  retriggerOrca: (video: VideoRecord) => Promise<void>;
  activeSectionId: string;
  setActiveSectionId: (id: string) => void;
  heroCompactSticky: boolean;
  setHeroCompactSticky: (compact: boolean) => void;
  manualHeroCollapsed: boolean;
  setManualHeroCollapsed: (collapsed: boolean) => void;
}

const WorkbenchContext = createContext<WorkbenchContextValue | null>(null);

export const WorkbenchProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [dataset, setDataset] = useState<BoardDataset | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const [categoryFilter, setCategoryFilterState] = useState<string>('全部');
  const [spuFilter, setSpuFilter] = useState<string>('全部');
  const [pendingExpBanner, setPendingExpBanner] = useState<string>('');
  const [lastPreferredVideoId, setLastPreferredVideoId] = useState<string>(
    () => searchParams.get('video') ?? '',
  );
  const [lastPreferredTaskId, setLastPreferredTaskId] = useState<string>('');

  // 全局弹窗
  const [ingestOpen, setIngestOpen] = useState<boolean>(false);
  const [ingestInitialVideo, setIngestInitialVideo] = useState<VideoRecord | null>(null);
  const [ingestOnDone, setIngestOnDone] = useState<((rid?: string) => void) | null>(null);

  const [modeBOpen, setModeBOpen] = useState<boolean>(false);
  const [modeBType, setModeBType] = useState<'mode_b_strategy' | 'creator_brief'>(
    'mode_b_strategy',
  );
  const [modeBFocusedScript, setModeBFocusedScript] = useState<ScriptRecord | null>(null);
  const [modeBVideoIds, setModeBVideoIds] = useState<string[]>([]);

  // Orca 拆解轮询
  const [watchedDraft, setWatchedDraft] = useState<VideoRecord | null>(null);
  const [waitSeconds, setWaitSeconds] = useState<number>(0);
  const [retriggeringOrca, setRetriggeringOrca] = useState<boolean>(false);
  const [retriggerNote, setRetriggerNote] = useState<string>('');

  // 顶部自动折叠头卡 & 左侧锚点滚动联动状态
  const [activeSectionId, setActiveSectionId] = useState<string>('');
  const [heroCompactSticky, setHeroCompactSticky] = useState<boolean>(false);
  const [manualHeroCollapsed, setManualHeroCollapsed] = useState<boolean>(false);

  const setCategoryFilter = useCallback((cat: string) => {
    setCategoryFilterState(cat);
    setSpuFilter('全部');
  }, []);

  const refresh = useCallback(
    async (preferVideoId?: string, silent = false, preferTaskId?: string): Promise<void> => {
      if (!silent) {
        setLoading(true);
        setErrorMsg('');
      }
      try {
        const result = await fetchBoardDataset();
        setDataset(result);
        if (preferVideoId && result.videos.some((v) => v.id === preferVideoId)) {
          setLastPreferredVideoId(preferVideoId);
        } else if (result.videos.length > 0) {
          setLastPreferredVideoId((prev) =>
            prev && result.videos.some((v) => v.id === prev) ? prev : result.videos[0].id,
          );
        }
        if (preferTaskId && result.tasks.some((t) => t.id === preferTaskId)) {
          setLastPreferredTaskId(preferTaskId);
        } else if (result.tasks.length > 0) {
          setLastPreferredTaskId((prev) =>
            prev && result.tasks.some((t) => t.id === prev) ? prev : result.tasks[0].id,
          );
        }
      } catch (err) {
        if (!silent) {
          setErrorMsg(err instanceof Error ? err.message : '读取飞书多维表格失败，请重试');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const availableSpus = useMemo(() => {
    if (!dataset) return ['全部'];
    const set = new Set<string>();
    const matchCat = (cat: string) => categoryFilter === '全部' || cat === categoryFilter;
    for (const v of dataset.videos) if (matchCat(v.productCategory) && v.productSpu) set.add(v.productSpu);
    for (const t of dataset.tasks) if (matchCat(t.productCategory) && t.productSpu) set.add(t.productSpu);
    for (const s of dataset.strategies) if (matchCat(s.productCategory) && s.productSpu) set.add(s.productSpu);
    return ['全部', ...Array.from(set)];
  }, [dataset, categoryFilter]);

  const filteredVideos = useMemo(() => {
    if (!dataset) return [];
    return dataset.videos.filter((v) => {
      if (categoryFilter !== '全部' && v.productCategory !== categoryFilter) return false;
      if (spuFilter !== '全部' && v.productSpu !== spuFilter) return false;
      return true;
    });
  }, [dataset, categoryFilter, spuFilter]);

  const filteredScripts = useMemo(() => {
    if (!dataset) return [];
    if (categoryFilter === '全部' && spuFilter === '全部') return dataset.scripts;
    const ids = new Set(filteredVideos.map((v) => v.id));
    const codes = new Set(filteredVideos.map((v) => v.videoCode).filter(Boolean));
    return dataset.scripts.filter(
      (s) =>
        s.sourceVideoIds.some((id) => ids.has(id)) ||
        Array.from(codes).some((c) => s.title.startsWith(`${c}｜`) || s.title.startsWith(`${c}-`)),
    );
  }, [dataset, categoryFilter, spuFilter, filteredVideos]);

  const filteredTasks = useMemo(() => {
    if (!dataset) return [];
    return dataset.tasks.filter((t) => {
      if (categoryFilter !== '全部' && t.productCategory !== categoryFilter) return false;
      if (spuFilter !== '全部' && t.productSpu !== spuFilter) return false;
      return true;
    });
  }, [dataset, categoryFilter, spuFilter]);

  const filteredAssets = useMemo(() => {
    if (!dataset) return [];
    if (categoryFilter === '全部' && spuFilter === '全部') return dataset.assets;
    const ids = new Set(filteredVideos.map((v) => v.id));
    const codes = new Set(filteredVideos.map((v) => v.videoCode).filter(Boolean));
    return dataset.assets.filter(
      (a) =>
        a.sourceVideoIds.some((id) => ids.has(id)) ||
        Array.from(codes).some((c) => a.name.startsWith(`${c}-`)),
    );
  }, [dataset, categoryFilter, spuFilter, filteredVideos]);

  const filteredStrategies = useMemo(() => {
    if (!dataset) return [];
    return dataset.strategies.filter((s) => {
      if (categoryFilter !== '全部' && s.productCategory !== categoryFilter) return false;
      if (spuFilter !== '全部' && s.productSpu !== spuFilter) return false;
      return true;
    });
  }, [dataset, categoryFilter, spuFilter]);

  // 同步 URL ?video= 参数到当前选中视频
  const urlVideoParam = searchParams.get('video');
  useEffect(() => {
    if (urlVideoParam && filteredVideos.some((v) => v.id === urlVideoParam)) {
      setLastPreferredVideoId(urlVideoParam);
    }
  }, [urlVideoParam, filteredVideos]);

  const setActiveVideoId = useCallback(
    (id: string) => {
      setLastPreferredVideoId(id);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (id) next.set('video', id);
          else next.delete('video');
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const activeVideo: VideoRecord | null = useMemo(() => {
    if (filteredVideos.length === 0) return null;
    if (urlVideoParam) {
      const fromUrl = filteredVideos.find((v) => v.id === urlVideoParam);
      if (fromUrl) return fromUrl;
    }
    if (lastPreferredVideoId) {
      const fromPref = filteredVideos.find((v) => v.id === lastPreferredVideoId);
      if (fromPref) return fromPref;
    }
    return filteredVideos[0];
  }, [filteredVideos, urlVideoParam, lastPreferredVideoId]);

  const activeVideoScripts = useMemo(() => {
    if (!activeVideo || !dataset) return [];
    return matchVideoScripts(activeVideo, dataset.scripts);
  }, [activeVideo, dataset]);

  const activeVideoAssets = useMemo(() => {
    if (!activeVideo || !dataset) return [];
    const idSet = new Set<string>(activeVideo.linkedAssetIds);
    return dataset.assets.filter(
      (a) =>
        idSet.has(a.id) ||
        a.sourceVideoIds.includes(activeVideo.id) ||
        (activeVideo.videoCode && a.name.startsWith(`${activeVideo.videoCode}-`)),
    );
  }, [activeVideo, dataset]);

  // 只追踪当前可见视频；旧 watchedDraft 快照不能让已完成或已切换视频继续轮询。
  const activeDraftId = activeVideo?.isDraftOnly ? activeVideo.id : '';

  useEffect(() => {
    if (!activeDraftId) {
      setWaitSeconds(0);
      setRetriggerNote('');
      return;
    }
    let elapsed = 0;
    let refreshing = false;
    setWaitSeconds(0);
    const tick = window.setInterval(() => {
      elapsed += 1;
      setWaitSeconds(elapsed);
      if (elapsed >= 900) window.clearInterval(tick);
    }, 1000);
    const poll = window.setInterval(() => {
      if (elapsed >= 900) {
        window.clearInterval(poll);
        return;
      }
      if (refreshing) return;
      refreshing = true;
      void refresh(activeDraftId, true).finally(() => { refreshing = false; });
    }, 2500);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [activeDraftId, refresh]);

  // 自动无感唤醒：若某条新入队视频停留超过 12s 仍未进入「部分可用」，前端自动静默补发一次 Webhook（3 分钟内去重），彻底无需手动点“立即唤醒”
  useEffect(() => {
    if (
      !activeVideo ||
      !activeVideo.isDraftOnly ||
      activeVideo.archiveStatus === '部分可用' ||
      !activeVideo.sourceUrl ||
      waitSeconds !== 12
    ) {
      return;
    }
    const guardKey = `tk_auto_wake_${activeVideo.id}`;
    try {
      const lastTs = Number(window.sessionStorage.getItem(guardKey) || 0);
      if (lastTs && Date.now() - lastTs < 180000) return;
      window.sessionStorage.setItem(guardKey, String(Date.now()));
    } catch {
      // ignore storage errors
    }
    void triggerOrcaWebhook({
      recordId: activeVideo.id,
      videoCode: activeVideo.videoCode || '999',
      sourceUrl: activeVideo.sourceUrl,
      title: activeVideo.title,
    })
      .then((res) => {
        if (res.triggered) {
          setRetriggerNote('已自动接管高速拆解');
        }
      })
      .catch(() => {
        // silent fallback; Orca background watcher will still pick it up
      });
  }, [activeVideo, waitSeconds]);

  const retriggerOrca = useCallback(
    async (video: VideoRecord): Promise<void> => {
      if (!video.sourceUrl || retriggeringOrca) return;
      setRetriggeringOrca(true);
      setRetriggerNote('');
      try {
        const res = await triggerOrcaWebhook({
          recordId: video.id,
          videoCode: video.videoCode || '999',
          sourceUrl: video.sourceUrl,
          title: video.title,
        });
        setRetriggerNote(res.message);
      } catch (err) {
        setRetriggerNote(err instanceof Error ? err.message : '唤醒失败');
      } finally {
        setRetriggeringOrca(false);
      }
    },
    [retriggeringOrca],
  );

  const openIngestModal = useCallback(
    (initialVideo?: VideoRecord | null, onDone?: (rid?: string) => void) => {
      setIngestInitialVideo(initialVideo ?? null);
      setIngestOnDone(() => onDone ?? null);
      setIngestOpen(true);
    },
    [],
  );

  const openModeBDrawer = useCallback(
    (type: 'mode_b_strategy' | 'creator_brief', script?: ScriptRecord | null, videoIds?: string[]) => {
      setModeBType(type);
      setModeBFocusedScript(script ?? null);
      setModeBVideoIds(videoIds ?? []);
      setModeBOpen(true);
    },
    [],
  );

  const value: WorkbenchContextValue = {
    dataset,
    loading,
    errorMsg,
    categoryFilter,
    setCategoryFilter,
    spuFilter,
    setSpuFilter,
    availableSpus,
    filteredVideos,
    filteredScripts,
    filteredTasks,
    filteredAssets,
    filteredStrategies,
    activeVideoId: activeVideo?.id ?? '',
    setActiveVideoId,
    activeVideo,
    activeVideoScripts,
    activeVideoAssets,
    pendingExpBanner,
    setPendingExpBanner,
    refresh,
    lastPreferredVideoId,
    setLastPreferredVideoId,
    lastPreferredTaskId,
    setLastPreferredTaskId,
    openIngestModal,
    openModeBDrawer,
    waitSeconds,
    retriggeringOrca,
    retriggerNote,
    watchDraftVideo: setWatchedDraft,
    retriggerOrca,
    activeSectionId,
    setActiveSectionId,
    heroCompactSticky,
    setHeroCompactSticky,
    manualHeroCollapsed,
    setManualHeroCollapsed,
  };

  return (
    <WorkbenchContext.Provider value={value}>
      {children}
      <VideoIngestModal
        open={ingestOpen}
        initialVideo={ingestInitialVideo}
        onClose={() => setIngestOpen(false)}
        onCompleted={async (rid?: string) => {
          await refresh(rid);
          if (ingestOnDone) ingestOnDone(rid);
        }}
      />
      <ModeBStrategyDrawer
        open={modeBOpen}
        initialMode={modeBType}
        allVideos={filteredVideos.length > 0 ? filteredVideos : (dataset?.videos ?? [])}
        selectedVideoIds={modeBVideoIds}
        focusedScript={modeBFocusedScript}
        savedStrategies={dataset?.strategies ?? []}
        onClose={() => setModeBOpen(false)}
        onSaved={() => refresh(lastPreferredVideoId, false)}
      />
    </WorkbenchContext.Provider>
  );
};

export function useWorkbench(): WorkbenchContextValue {
  const ctx = useContext(WorkbenchContext);
  if (!ctx) {
    throw new Error('useWorkbench 必须在 WorkbenchProvider 内使用');
  }
  return ctx;
}

export { PRODUCT_CATEGORIES };
