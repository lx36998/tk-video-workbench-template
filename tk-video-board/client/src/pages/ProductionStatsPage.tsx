import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  Flame,
  Plus,
  Save,
  Search,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import {
  DAY2_RED_THRESHOLDS,
  DEVICE_PRESETS,
  PRODUCT_CATEGORIES,
  TASK_STATUS_OPTIONS,
  type TaskRecord,
} from '@shared/api.interface';
import { createTaskRecord, updateTaskRecord } from '@client/src/api/bitableBoard';
import { uploadFile } from '@client/src/components/business-ui/api/files/service';
import { useWorkbench } from '@client/src/context/WorkbenchContext';
import { formatStructuredFieldText, MarkdownBlock, PropsChecklistCard } from '@client/src/components/MarkdownBlock';
import {
  extractSpuShortCode,
  extractTaskCode,
  extractTikTokVideoId,
  generateFolderName,
  getEffectiveEngagementRate,
  getTaskCoverUrl,
  isTaskRedHit,
  matchTaskToScript,
  matchTaskToSourceVideo,
  parseScriptCopyBlocks,
  scanBannedWords,
} from '@client/src/utils/bitableParser';

type DrawerTab = 'script' | 'edit';

function formatShortDate(task: TaskRecord): string {
  const raw =
    task.publishDate && task.publishDate !== '-'
      ? task.publishDate
      : task.deadline && task.deadline !== '-'
        ? task.deadline
        : '';
  if (!raw) return '-';
  return raw.slice(5).replace('-', '.');
}

function suggestRemakeTitleFromScript(title: string, hookAndCaption: string): string {
  const headline = hookAndCaption.match(/EN[:：]\s*([^\n]+)/)?.[1]?.trim();
  if (headline) return headline.slice(0, 80);
  const parts = title.split(/[｜|]/);
  return (parts[1] || title).trim().slice(0, 80);
}

export const ProductionStatsPage: React.FC = () => {
  const { dataset, filteredTasks, filteredScripts, refresh } = useWorkbench();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const allVideos = useMemo(() => dataset?.videos ?? [], [dataset?.videos]);

  const [query, setQuery] = useState<string>('');
  const [accountFilter, setAccountFilter] = useState<string>('全部');
  const [photographerFilter, setPhotographerFilter] = useState<string>('全部');
  const [productFilter, setProductFilter] = useState<string>('全部');
  const [onlyRed, setOnlyRed] = useState<boolean>(() => searchParams.get('onlyRed') === '1');
  const [pageSize, setPageSize] = useState<number>(20);
  const [page, setPage] = useState<number>(1);
  const [copiedId, setCopiedId] = useState<string>('');
  const [zoomCoverUrl, setZoomCoverUrl] = useState<string>('');

  // 行内快捷录 4 项数据
  const [editingRowId, setEditingRowId] = useState<string>('');
  const [inlineEng, setInlineEng] = useState<string>('');
  const [inlinePlays, setInlinePlays] = useState<string>('');
  const [inlineCtr, setInlineCtr] = useState<string>('');
  const [inlineCtor, setInlineCtor] = useState<string>('');
  const [inlineSaving, setInlineSaving] = useState<boolean>(false);

  // 右侧详情/脚本/数据编辑抽屉
  const [drawerTaskId, setDrawerTaskId] = useState<string>(() => searchParams.get('task') ?? '');
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('script');

  const [dRemakeTitle, setDRemakeTitle] = useState<string>('');
  const [dSpu, setDSpu] = useState<string>('');
  const [dAccount, setDAccount] = useState<string>('');
  const [dPublishDate, setDPublishDate] = useState<string>('');
  const [dStatus, setDStatus] = useState<string>('🔵拍摄中');
  const [dPhotographer, setDPhotographer] = useState<string>('');
  const [dFolder, setDFolder] = useState<string>('');
  const [dUrl, setDUrl] = useState<string>('');
  const [dVideoId, setDVideoId] = useState<string>('');
  const [dCoverUrl, setDCoverUrl] = useState<string>('');
  const [dDay2Eng, setDDay2Eng] = useState<string>('');
  const [dPlays, setDPlays] = useState<string>('');
  const [dCtr, setDCtr] = useState<string>('');
  const [dCtor, setDCtor] = useState<string>('');
  const [uploadingCover, setUploadingCover] = useState<boolean>(false);
  const [drawerSaving, setDrawerSaving] = useState<boolean>(false);
  const [drawerMsg, setDrawerMsg] = useState<string>('');
  const [drawerErr, setDrawerErr] = useState<string>('');

  // + 领单 / 新增仿拍记录弹窗
  const [newRowOpen, setNewRowOpen] = useState<boolean>(false);
  const [newScriptId, setNewScriptId] = useState<string>('');
  const [newTaskCode, setNewTaskCode] = useState<string>('');
  const [newRemakeTitle, setNewRemakeTitle] = useState<string>('');
  const [newDate, setNewDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [newCat, setNewCat] = useState<string>('赤足鞋');
  const [newSpu, setNewSpu] = useState<string>('赤足鞋-1388日常宽头款');
  const [newAccount, setNewAccount] = useState<string>('1号账号');
  const [newDevice, setNewDevice] = useState<string>('手机一');
  const [newPhotographer, setNewPhotographer] = useState<string>('');
  const [newCreating, setNewCreating] = useState<boolean>(false);
  const [newErr, setNewErr] = useState<string>('');

  const applyScriptToModal = (scriptId: string): void => {
    setNewScriptId(scriptId);
    const refScript = filteredScripts.find((s) => s.id === scriptId);
    if (!refScript) {
      setNewTaskCode('');
      return;
    }
    const prefix =
      refScript.title.match(/^(\d{2,4}-V\d+)/i)?.[1] ?? refScript.title.slice(0, 12);
    const existingCount = filteredTasks.filter((t) =>
      extractTaskCode(t).toUpperCase().startsWith(prefix.toUpperCase()),
    ).length;
    setNewTaskCode(`${prefix}-${String(existingCount + 1).padStart(2, '0')}`);
    setNewRemakeTitle(suggestRemakeTitleFromScript(refScript.title, refScript.hookAndCaption));

    const srcVid =
      refScript.sourceVideoIds.length > 0
        ? allVideos.find((v) => refScript.sourceVideoIds.includes(v.id))
        : allVideos.find((v) =>
            refScript.title.startsWith(`${v.videoCode}｜`) ||
            refScript.title.startsWith(`${v.videoCode}-`),
          );
    if (srcVid) {
      setNewCat(srcVid.productCategory || '赤足鞋');
      if (srcVid.productSpu) setNewSpu(srcVid.productSpu);
    }
  };

  useEffect(() => {
    const pTask = searchParams.get('task');
    if (pTask && filteredTasks.some((t) => t.id === pTask)) {
      setDrawerTaskId(pTask);
      setDrawerTab('edit');
    }
    if (searchParams.get('onlyRed') === '1') {
      setOnlyRed(true);
    }
    const pNewScript = searchParams.get('newScript');
    if (pNewScript) {
      setNewRowOpen(true);
      applyScriptToModal(pNewScript);
      const next = new URLSearchParams(searchParams);
      next.delete('newScript');
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, filteredTasks.length, filteredScripts.length]);

  const enrichedRows = useMemo(() => {
    return filteredTasks.map((t) => {
      const script = matchTaskToScript(t, filteredScripts);
      const sourceVideo = matchTaskToSourceVideo(t, allVideos, script);
      const taskCode = extractTaskCode(t);
      const displayTitle =
        t.remakeTitle ||
        (script ? suggestRemakeTitleFromScript(script.title, script.hookAndCaption) : t.taskTitle);
      const photographerName =
        t.author && t.author !== '待分配' ? t.author : t.photographer || '待分配';
      const productShort = extractSpuShortCode(t.productSpu || t.productCategory);
      return {
        task: t,
        taskCode,
        displayTitle,
        script,
        sourceVideo,
        photographerName,
        productShort,
      };
    });
  }, [filteredTasks, filteredScripts, allVideos]);

  const accountOptions = useMemo(() => {
    const s = new Set<string>();
    for (const r of enrichedRows) if (r.task.publishAccount) s.add(r.task.publishAccount);
    return ['全部', ...Array.from(s)];
  }, [enrichedRows]);

  const photographerOptions = useMemo(() => {
    const s = new Set<string>();
    for (const r of enrichedRows) if (r.photographerName) s.add(r.photographerName);
    return ['全部', ...Array.from(s)];
  }, [enrichedRows]);

  const productOptions = useMemo(() => {
    const s = new Set<string>();
    for (const r of enrichedRows) if (r.productShort) s.add(r.productShort);
    return ['全部', ...Array.from(s)];
  }, [enrichedRows]);

  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enrichedRows.filter((row) => {
      const t = row.task;
      if (accountFilter !== '全部' && t.publishAccount !== accountFilter) return false;
      if (photographerFilter !== '全部' && row.photographerName !== photographerFilter) return false;
      if (productFilter !== '全部' && row.productShort !== productFilter) return false;
      if (onlyRed && !isTaskRedHit(t).any) return false;
      if (!q) return true;
      return (
        row.taskCode.toLowerCase().includes(q) ||
        row.displayTitle.toLowerCase().includes(q) ||
        (row.script?.title ?? '').toLowerCase().includes(q) ||
        (row.sourceVideo?.title ?? '').toLowerCase().includes(q) ||
        t.productSpu.toLowerCase().includes(q) ||
        t.folderName.toLowerCase().includes(q) ||
        t.videoId.toLowerCase().includes(q) ||
        row.photographerName.toLowerCase().includes(q) ||
        t.publishAccount.toLowerCase().includes(q)
      );
    });
  }, [enrichedRows, accountFilter, photographerFilter, productFilter, onlyRed, query]);

  const maxPlays = useMemo(
    () => Math.max(1, ...visibleRows.map((r) => r.task.playCount)),
    [visibleRows],
  );

  // 池子均值速览
  const poolMetrics = useMemo(() => {
    const redTotal = filteredTasks.filter((t) => isTaskRedHit(t).any).length;
    const engs = filteredTasks
      .map((t) => getEffectiveEngagementRate(t))
      .filter((v): v is number => v !== null);
    const ctrs = filteredTasks.filter((t) => t.ctr > 0).map((t) => t.ctr);
    const ctors = filteredTasks.filter((t) => t.ctor > 0).map((t) => t.ctor);
    const plays = filteredTasks.filter((t) => t.playCount > 0).map((t) => t.playCount);
    const avg = (arr: number[], digits = 2) =>
      arr.length > 0 ? (arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(digits) : '-';
    return {
      redTotal,
      avgEng: avg(engs, 2),
      avgCtr: avg(ctrs, 2),
      avgCtor: avg(ctors, 2),
      avgPlays: plays.length > 0 ? Math.round(plays.reduce((a, b) => a + b, 0) / plays.length) : 0,
    };
  }, [filteredTasks]);

  const totalPages = Math.max(1, Math.ceil(visibleRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(() => {
    if (pageSize >= 9999) return visibleRows;
    const start = (safePage - 1) * pageSize;
    return visibleRows.slice(start, start + pageSize);
  }, [visibleRows, safePage, pageSize]);

  const drawerEntry = useMemo(
    () => (drawerTaskId ? (enrichedRows.find((r) => r.task.id === drawerTaskId) ?? null) : null),
    [enrichedRows, drawerTaskId],
  );
  const drawerTask = drawerEntry?.task ?? null;
  const drawerScript = drawerEntry?.script ?? null;

  const drawerCopyBlocks = useMemo(
    () => (drawerScript ? parseScriptCopyBlocks(drawerScript) : null),
    [drawerScript],
  );

  const scriptBannedHits = useMemo(() => {
    if (!drawerScript) return [];
    return scanBannedWords(`${drawerScript.hookAndCaption}\n${drawerScript.fullStoryboard}`);
  }, [drawerScript]);

  useEffect(() => {
    if (!drawerEntry) return;
    const t = drawerEntry.task;
    setDRemakeTitle(drawerEntry.displayTitle);
    setDSpu(t.productSpu || t.productCategory);
    setDAccount(t.publishAccount);
    setDPublishDate(
      t.publishDate && t.publishDate !== '-'
        ? t.publishDate
        : t.deadline && t.deadline !== '-'
          ? t.deadline
          : new Date().toISOString().slice(0, 10),
    );
    setDStatus(t.status || '🔵拍摄中');
    setDPhotographer(drawerEntry.photographerName);
    setDFolder(t.folderName);
    setDUrl(t.newVideoUrl);
    setDVideoId(t.videoId || extractTikTokVideoId(t.newVideoUrl));
    setDCoverUrl(getTaskCoverUrl(t));
    const effEng = getEffectiveEngagementRate(t);
    setDDay2Eng(effEng !== null ? String(effEng) : '');
    setDPlays(t.playCount > 0 ? String(t.playCount) : '');
    setDCtr(t.ctr > 0 ? String(t.ctr) : '');
    setDCtor(t.ctor > 0 ? String(t.ctor) : '');
    setDrawerMsg('');
    setDrawerErr('');
  }, [drawerEntry]);

  const openDrawer = (taskId: string, tab: DrawerTab): void => {
    setDrawerTaskId(taskId);
    setDrawerTab(tab);
    setSearchParams({ task: taskId }, { replace: true });
  };

  const closeDrawer = (): void => {
    setDrawerTaskId('');
    setSearchParams(onlyRed ? { onlyRed: '1' } : {}, { replace: true });
  };

  const handleCopy = async (text: string, id: string): Promise<void> => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(''), 1600);
    } catch {
      // ignore
    }
  };

  const startInlineEdit = (t: TaskRecord): void => {
    const effEng = getEffectiveEngagementRate(t);
    setEditingRowId(t.id);
    setInlineEng(effEng !== null ? String(effEng) : '');
    setInlinePlays(t.playCount > 0 ? String(t.playCount) : '');
    setInlineCtr(t.ctr > 0 ? String(t.ctr) : '');
    setInlineCtor(t.ctor > 0 ? String(t.ctor) : '');
  };

  const saveInlineEdit = async (t: TaskRecord): Promise<void> => {
    if (inlineSaving) return;
    setInlineSaving(true);
    try {
      await updateTaskRecord(t.id, {
        '第2天互动率(%)': inlineEng.trim() ? Number(inlineEng) || 0 : 0,
        新视频播放量: inlinePlays.trim() ? Number(inlinePlays) || 0 : 0,
        'CTR(%)': inlineCtr.trim() ? Number(inlineCtr) || 0 : 0,
        '转化率(CtoR)(%)': inlineCtor.trim() ? Number(inlineCtor) || 0 : 0,
      });
      setEditingRowId('');
      await refresh(undefined, false, t.id);
    } finally {
      setInlineSaving(false);
    }
  };

  const handleDrawerCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingCover(true);
    setDrawerErr('');
    try {
      const uploaded = await uploadFile(file);
      if (uploaded.url) {
        setDCoverUrl(uploaded.url);
        setDrawerMsg('✅ 封面图已上传，点击「保存修改」写回飞书 04 表');
      } else {
        setDrawerErr('上传未返回访问 URL，可直接粘贴图片外链');
      }
    } catch (err) {
      setDrawerErr(err instanceof Error ? `上传失败：${err.message}` : '上传失败，可改贴链接');
    } finally {
      setUploadingCover(false);
    }
  };

  const handleSaveDrawerAll = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!drawerTask || drawerSaving) return;
    setDrawerSaving(true);
    setDrawerMsg('');
    setDrawerErr('');
    try {
      const parsedDate = dPublishDate ? Date.parse(dPublishDate) : Date.now();
      const extractedId = dVideoId.trim() || extractTikTokVideoId(dUrl);
      const cleanPhotographer = dPhotographer.trim() || '待分配';
      const patch: Record<string, unknown> = {
        仿拍视频标题: dRemakeTitle.trim(),
        '产品款(SPU)': dSpu.trim() || drawerTask.productSpu,
        发布账号: dAccount.trim(),
        作者: cleanPhotographer,
        文件夹命名: dFolder.trim(),
        新视频链接: dUrl.trim() ? { link: dUrl.trim(), text: dUrl.trim() } : undefined,
        视频ID: extractedId,
        封面图链接: dCoverUrl.trim(),
        实际发布日期: Number.isFinite(parsedDate) ? parsedDate : Date.now(),
        制作状态: dStatus,
        '第2天互动率(%)': dDay2Eng.trim() ? Number(dDay2Eng) || 0 : 0,
        新视频播放量: dPlays.trim() ? Number(dPlays) || 0 : 0,
        'CTR(%)': dCtr.trim() ? Number(dCtr) || 0 : 0,
        '转化率(CtoR)(%)': dCtor.trim() ? Number(dCtor) || 0 : 0,
      };
      await updateTaskRecord(drawerTask.id, patch);
      await refresh(undefined, false, drawerTask.id);
      setDrawerMsg('✅ 已写回飞书 04 表（超出阈值指标已在统计表整格标红，复盘表自动同步更新）');
    } catch (err) {
      setDrawerErr(err instanceof Error ? err.message : '保存失败');
    } finally {
      setDrawerSaving(false);
    }
  };

  const handleCreateNewRow = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (newCreating) return;
    setNewCreating(true);
    setNewErr('');
    try {
      const refScript = filteredScripts.find((s) => s.id === newScriptId) ?? null;
      const srcVideo = refScript
        ? allVideos.find(
            (v) =>
              refScript.sourceVideoIds.includes(v.id) ||
              (v.videoCode &&
                (refScript.title.startsWith(`${v.videoCode}｜`) ||
                  refScript.title.startsWith(`${v.videoCode}-`))),
          ) ?? null
        : null;
      const code =
        newTaskCode.trim() || `自编-${String(filteredTasks.length + 1).padStart(2, '0')}`;
      const remakeTitle =
        newRemakeTitle.trim() ||
        (refScript
          ? suggestRemakeTitleFromScript(refScript.title, refScript.hookAndCaption)
          : code);
      const folder = generateFolderName(newSpu || newCat, newAccount, newDevice, newDate);
      const cleanPhotographer = newPhotographer.trim() || '待分配';
      const parsedDate = newDate ? Date.parse(newDate) : Date.now();
      const noteParts: string[] = [];
      if (refScript) noteParts.push(`[SCRIPT:${refScript.id}|${refScript.title}]`);
      if (srcVideo) noteParts.push(`[VIDEO:${srcVideo.id}|${srcVideo.videoCode}]`);
      if (refScript?.strategy) noteParts.push(`策略：${refScript.strategy}`);

      const fields: Record<string, unknown> = {
        任务编号与成片名称: code,
        仿拍视频标题: remakeTitle,
        产品品类: newCat,
        '产品款(SPU)': newSpu.trim() || newCat,
        发布账号: newAccount.trim(),
        文件夹命名: folder,
        作者: cleanPhotographer,
        制作状态: '🔵拍摄中',
        实际发布日期: Number.isFinite(parsedDate) ? parsedDate : Date.now(),
        拍摄与数据复盘结论: noteParts.join('｜') || '领单拍摄记录',
      };

      const newId = await createTaskRecord(fields);
      setNewRowOpen(false);
      await refresh(undefined, false, newId);
      openDrawer(newId, 'script');
    } catch (err) {
      setNewErr(err instanceof Error ? err.message : '新增失败');
    } finally {
      setNewCreating(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 顶部标题、标红规则与池均值条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F1F5] pb-3">
        <div>
          <h2 className="text-[17px] font-bold text-[#1F2329]">
            仿写内容统计表（15 列实战台账 · 03 脚本文案免重填）
          </h2>
          <p className="mt-0.5 text-[13.5px] text-[#646A73]">
            记录摄影师领拍哪条仿写脚本、发在哪个账号及第 2 天效果数据；填完自动汇总进「仿写内容数据复盘表」
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/production/review')}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[13px] font-semibold text-[#1F2329] hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
          >
            <BarChart3 className="h-3.5 w-3.5 text-[#FF5E3A]" />
            去看数据复盘表
          </button>
          <button
            type="button"
            onClick={() => {
              setNewErr('');
              setNewRowOpen(true);
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-[#FF5E3A] px-3.5 py-1.5 text-[13px] font-semibold text-white hover:bg-[#E84D2B]"
          >
            <Plus className="h-3.5 w-3.5" />
            领单 / 新增仿拍记录
          </button>
        </div>
      </div>

      {/* 标红阈值规则条 + 池均值 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-gradient-to-r from-rose-50/80 via-white to-white px-4 py-2.5 text-[13px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded bg-[#D93025] px-2 py-0.5 text-xs font-bold text-white">
            <Flame className="h-3 w-3" />
            第2天自动标红
          </span>
          <span className="font-semibold text-[#1F2329]">
            互动率 &gt; {DAY2_RED_THRESHOLDS.engagement}% ｜ 点击率 &gt; {DAY2_RED_THRESHOLDS.ctr}% ｜ 转化率 &gt;{' '}
            {DAY2_RED_THRESHOLDS.ctor}% 整格标红
          </span>
        </div>
        <div className="text-xs text-[#646A73]">
          池均值：均播 <strong className="text-[#1F2329]">{poolMetrics.avgPlays}</strong> · 均互动{' '}
          <strong className="text-[#1F2329]">{poolMetrics.avgEng}%</strong> · 均点击{' '}
          <strong className="text-[#1F2329]">{poolMetrics.avgCtr}%</strong> · 均转化{' '}
          <strong className="text-[#1F2329]">{poolMetrics.avgCtor}%</strong> · 标红爆苗{' '}
          <strong className="text-[#D93025]">{poolMetrics.redTotal} 条</strong>
        </div>
      </div>

      {/* 筛选条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#ECEEF2] bg-[#FAFBFD] p-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="搜任务编号 / 标题 / 文件名 / 视频ID / 摄影师..."
              className="w-60 rounded-lg border border-[#E5E7EB] bg-white py-1.5 pr-3 pl-8 text-xs focus:border-[#FF5E3A] focus:outline-none"
            />
          </div>

          <select
            value={productFilter}
            onChange={(e) => {
              setProductFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 font-semibold"
          >
            {productOptions.map((p) => (
              <option key={p} value={p}>
                {p === '全部' ? '全部产品' : `产品 ${p}`}
              </option>
            ))}
          </select>

          <select
            value={accountFilter}
            onChange={(e) => {
              setAccountFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 font-semibold"
          >
            {accountOptions.map((a) => (
              <option key={a} value={a}>
                {a === '全部' ? '全部账号' : `账号 ${a}`}
              </option>
            ))}
          </select>

          <select
            value={photographerFilter}
            onChange={(e) => {
              setPhotographerFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 font-semibold"
          >
            {photographerOptions.map((a) => (
              <option key={a} value={a}>
                {a === '全部' ? '全部摄影师' : a}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              const next = !onlyRed;
              setOnlyRed(next);
              setPage(1);
              setSearchParams(next ? { onlyRed: '1' } : {}, { replace: true });
            }}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold ${
              onlyRed
                ? 'border-[#D93025] bg-[#D93025] text-white'
                : 'border-[#E5E7EB] bg-white text-slate-700 hover:bg-rose-50'
            }`}
          >
            <Flame className="h-3.5 w-3.5" />
            只看标红 ({poolMetrics.redTotal})
          </button>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-600">
          <span>共 {visibleRows.length} 条</span>
          <select
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            className="rounded border border-[#E5E7EB] bg-white px-2 py-1 font-semibold"
          >
            <option value={20}>20条/页</option>
            <option value={50}>50条/页</option>
            <option value={9999}>全部展开</option>
          </select>
          {totalPages > 1 ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border border-[#E5E7EB] bg-white px-2 py-0.5 disabled:opacity-40"
              >
                上一页
              </button>
              <span>
                {safePage}/{totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded border border-[#E5E7EB] bg-white px-2 py-0.5 disabled:opacity-40"
              >
                下一页
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* 严格 15 列高密度实表 + 操作列 */}
      <div className="overflow-x-auto rounded-xl border border-[#DCE0E8] bg-white shadow-2xs">
        <table className="min-w-[1520px] w-full border-collapse text-center text-[13px]">
          <thead>
            <tr className="border-b border-[#DCE0E8] text-xs font-bold">
              <th
                colSpan={11}
                className="border-r border-[#DCE0E8] bg-[#F7F8FA] px-3 py-2 text-left text-[#1F2329]"
              >
                仿写拍剪基本信息（脚本口播/正文免重填 · 点击「对应仿写脚本」侧滑查看 6 镜分镜与复制文案）
              </th>
              <th
                colSpan={5}
                className="bg-[#FFF5F5] px-3 py-2 text-center text-[#B3261E]"
              >
                发布第 2 天数据（互动率&gt;1% / 点击率&gt;3% / 转化率&gt;2% 自动标红）
              </th>
            </tr>
            <tr className="border-b border-[#DCE0E8] bg-[#F2F3F7] text-xs font-bold text-[#1F2329]">
              <th className="border-r border-[#E4E7ED] px-2.5 py-2 whitespace-nowrap">日期</th>
              <th className="sticky left-0 z-10 border-r border-[#E4E7ED] bg-[#F2F3F7] px-3 py-2 text-left whitespace-nowrap">
                仿写任务编号
              </th>
              <th className="border-r border-[#E4E7ED] px-3 py-2 text-left whitespace-nowrap">
                仿拍视频标题
              </th>
              <th className="border-r border-[#E4E7ED] px-2.5 py-2 text-left whitespace-nowrap">
                对应仿写脚本
              </th>
              <th className="border-r border-[#E4E7ED] px-2.5 py-2 text-left whitespace-nowrap">
                对标原爆款视频
              </th>
              <th className="border-r border-[#E4E7ED] px-2.5 py-2 whitespace-nowrap">产品</th>
              <th className="border-r border-[#E4E7ED] px-2.5 py-2 whitespace-nowrap">账号</th>
              <th className="border-r border-[#E4E7ED] px-2 py-2 whitespace-nowrap">封面图</th>
              <th className="border-r border-[#E4E7ED] px-2.5 py-2 whitespace-nowrap">文件名称</th>
              <th className="border-r border-[#E4E7ED] px-2.5 py-2 whitespace-nowrap">视频ID</th>
              <th className="border-r border-[#DCE0E8] px-2.5 py-2 whitespace-nowrap">
                负责摄影师
              </th>
              <th className="border-r border-[#E4E7ED] bg-[#FAF0F0] px-2.5 py-2 whitespace-nowrap">
                互动率
              </th>
              <th className="border-r border-[#E4E7ED] bg-[#FAF0F0] px-2.5 py-2 whitespace-nowrap">
                播放量
              </th>
              <th className="border-r border-[#E4E7ED] bg-[#FAF0F0] px-2.5 py-2 whitespace-nowrap">
                点击率
              </th>
              <th className="border-r border-[#E4E7ED] bg-[#FAF0F0] px-2.5 py-2 whitespace-nowrap">
                转化率
              </th>
              <th className="bg-[#FAF0F0] px-2.5 py-2 whitespace-nowrap">录数 / 详情</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-[#EBEDF2]">
            {pagedRows.length === 0 ? (
              <tr>
                <td colSpan={16} className="py-12 text-center text-slate-400">
                  当前筛选下暂无仿拍记录，点击右上角「+ 领单 / 新增仿拍记录」即可开始记录
                </td>
              </tr>
            ) : (
              pagedRows.map((row) => {
                const t = row.task;
                const effEng = getEffectiveEngagementRate(t);
                const hit = isTaskRedHit(t);
                const cover = getTaskCoverUrl(t);
                const isInline = editingRowId === t.id;
                const playBarPct = Math.min(100, Math.round((t.playCount / maxPlays) * 100));

                return (
                  <tr key={t.id} className="group hover:bg-[#FAFBFD]">
                    {/* 1. 日期 */}
                    <td className="border-r border-[#EBEDF2] px-2.5 py-2 font-mono text-[11px] text-[#646A73] whitespace-nowrap">
                      {formatShortDate(t)}
                    </td>

                    {/* 2. 仿写任务编号 */}
                    <td className="sticky left-0 z-10 border-r border-[#EBEDF2] bg-white px-3 py-2 text-left group-hover:bg-[#FAFBFD]">
                      <div className="font-bold text-[#1F2329] whitespace-nowrap">
                        {row.taskCode}
                      </div>
                      <div className="mt-0.5 text-[10px] text-[#8F959E] whitespace-nowrap">
                        {t.status}
                      </div>
                    </td>

                    {/* 3. 仿拍视频标题 */}
                    <td className="max-w-[200px] border-r border-[#EBEDF2] px-3 py-2 text-left">
                      <div
                        className="line-clamp-2 text-[11px] font-medium text-[#1F2329]"
                        title={row.displayTitle}
                      >
                        {row.displayTitle || '-'}
                      </div>
                    </td>

                    {/* 4. 对应仿写脚本（点击侧滑看 03 完整分镜） */}
                    <td className="max-w-[170px] border-r border-[#EBEDF2] px-2.5 py-2 text-left">
                      {row.script ? (
                        <button
                          type="button"
                          onClick={() => openDrawer(t.id, 'script')}
                          className="line-clamp-2 w-full rounded border border-sky-200 bg-sky-50 px-2 py-1 text-left text-[11px] font-semibold text-sky-800 hover:bg-sky-600 hover:text-white"
                          title={`点击查看脚本《${row.script.title}》完整分镜与口播`}
                        >
                          {row.script.title}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openDrawer(t.id, 'script')}
                          className="text-[11px] text-slate-400 hover:text-[#FF5E3A]"
                        >
                          {t.scriptText || '未关联脚本'}
                        </button>
                      )}
                    </td>

                    {/* 5. 对标原爆款视频（点击直跳原片分析） */}
                    <td className="max-w-[160px] border-r border-[#EBEDF2] px-2.5 py-2 text-left">
                      {row.sourceVideo ? (
                        <button
                          type="button"
                          onClick={() =>
                            navigate(`/analysis?video=${row.sourceVideo!.id}#sec-overview`)
                          }
                          className="inline-flex max-w-full items-center gap-1 rounded border border-[#FFD8CC] bg-[#FFF8F5] px-2 py-0.5 text-[11px] font-semibold text-[#FF5E3A] hover:bg-[#FF5E3A] hover:text-white"
                          title={row.sourceVideo.title}
                        >
                          <span className="truncate">{row.sourceVideo.videoCode} 号原片</span>
                          <ArrowRight className="h-3 w-3 shrink-0" />
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          {t.sourceVideoText || '-'}
                        </span>
                      )}
                    </td>

                    {/* 6. 产品 */}
                    <td
                      className="border-r border-[#EBEDF2] px-2.5 py-2 font-semibold text-[#1F2329] whitespace-nowrap"
                      title={t.productSpu || t.productCategory}
                    >
                      {row.productShort}
                    </td>

                    {/* 7. 账号 */}
                    <td className="border-r border-[#EBEDF2] px-2.5 py-2 font-semibold text-[#1F2329] whitespace-nowrap">
                      {t.publishAccount || '-'}
                    </td>

                    {/* 8. 封面图 */}
                    <td className="border-r border-[#EBEDF2] px-2 py-1.5">
                      {cover ? (
                        <button
                          type="button"
                          onClick={() => setZoomCoverUrl(cover)}
                          className="mx-auto block overflow-hidden rounded border border-slate-200"
                          title="点击查看大图"
                        >
                          <img src={cover} alt="" className="h-11 w-8 object-cover" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openDrawer(t.id, 'edit')}
                          className="rounded border border-dashed border-slate-300 px-1.5 py-1 text-[10px] text-slate-400 hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
                        >
                          +传封面
                        </button>
                      )}
                    </td>

                    {/* 9. 文件名称 */}
                    <td className="border-r border-[#EBEDF2] px-2.5 py-2 whitespace-nowrap">
                      {t.folderName ? (
                        <button
                          type="button"
                          onClick={() => void handleCopy(t.folderName, `f-${t.id}`)}
                          className="inline-flex items-center gap-1 rounded bg-[#F7F8FA] px-1.5 py-0.5 font-mono text-[11px] text-slate-700 hover:bg-slate-200"
                          title="点击复制文件名称"
                        >
                          <span>{t.folderName}</span>
                          {copiedId === `f-${t.id}` ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3 text-slate-400" />
                          )}
                        </button>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>

                    {/* 10. 视频ID */}
                    <td className="border-r border-[#EBEDF2] px-2.5 py-2 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                      {t.newVideoUrl ? (
                        <a
                          href={t.newVideoUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-sky-700 hover:underline"
                        >
                          <span>{t.videoId || '打开原片'}</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : t.videoId ? (
                        <button
                          type="button"
                          onClick={() => void handleCopy(t.videoId, `vid-${t.id}`)}
                          className="inline-flex items-center gap-1 hover:text-[#FF5E3A]"
                          title="点击复制视频 ID"
                        >
                          <span>{t.videoId}</span>
                          {copiedId === `vid-${t.id}` ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : null}
                        </button>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>

                    {/* 11. 负责摄影师 */}
                    <td className="border-r border-[#DCE0E8] px-2.5 py-2 font-medium text-[#1F2329] whitespace-nowrap">
                      {row.photographerName}
                    </td>

                    {/* 12–15. 第 2 天 4 项数据（互动率 / 播放量 / 点击率 / 转化率） */}
                    {isInline ? (
                      <>
                        <td className="border-r border-[#EBEDF2] p-1">
                          <input
                            type="number"
                            step="0.01"
                            value={inlineEng}
                            onChange={(e) => setInlineEng(e.target.value)}
                            placeholder="1.39"
                            className="w-16 rounded border border-[#FF5E3A] px-1 py-1 text-center text-xs"
                          />
                        </td>
                        <td className="border-r border-[#EBEDF2] p-1">
                          <input
                            type="number"
                            value={inlinePlays}
                            onChange={(e) => setInlinePlays(e.target.value)}
                            placeholder="504"
                            className="w-16 rounded border border-[#FF5E3A] px-1 py-1 text-center text-xs"
                          />
                        </td>
                        <td className="border-r border-[#EBEDF2] p-1">
                          <input
                            type="number"
                            step="0.01"
                            value={inlineCtr}
                            onChange={(e) => setInlineCtr(e.target.value)}
                            placeholder="2.46"
                            className="w-16 rounded border border-[#FF5E3A] px-1 py-1 text-center text-xs"
                          />
                        </td>
                        <td className="border-r border-[#EBEDF2] p-1">
                          <input
                            type="number"
                            step="0.01"
                            value={inlineCtor}
                            onChange={(e) => setInlineCtor(e.target.value)}
                            placeholder="5.00"
                            className="w-16 rounded border border-[#FF5E3A] px-1 py-1 text-center text-xs"
                          />
                        </td>
                        <td className="px-2 py-1 whitespace-nowrap">
                          <div className="inline-flex gap-1">
                            <button
                              type="button"
                              disabled={inlineSaving}
                              onClick={() => void saveInlineEdit(t)}
                              className="rounded bg-[#FF5E3A] px-2 py-1 text-[11px] font-semibold text-white"
                            >
                              {inlineSaving ? '...' : '存'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingRowId('')}
                              className="rounded border border-slate-300 px-1.5 py-1 text-[11px]"
                            >
                              ×
                            </button>
                          </div>
                        </td>
                      </>
                    ) : (
                      <>
                        {/* 12. 互动率 > 1% 标红 */}
                        <td
                          className={`border-r border-[#EBEDF2] px-2.5 py-2 font-mono whitespace-nowrap ${
                            hit.engagement
                              ? 'bg-[#D93025] font-bold text-white'
                              : 'text-[#1F2329]'
                          }`}
                        >
                          {effEng !== null ? `${effEng.toFixed(2)}%` : '/'}
                        </td>

                        {/* 13. 播放量 */}
                        <td className="relative border-r border-[#EBEDF2] px-2.5 py-2 font-mono text-[#1F2329] whitespace-nowrap">
                          {t.playCount > 0 ? (
                            <>
                              <div
                                style={{ width: `${playBarPct}%` }}
                                className="pointer-events-none absolute inset-y-1 left-0 bg-emerald-500/12"
                              />
                              <span className="relative z-10 font-semibold">
                                {t.playCount.toLocaleString('en-US')}
                              </span>
                            </>
                          ) : (
                            '/'
                          )}
                        </td>

                        {/* 14. 点击率 > 3% 标红 */}
                        <td
                          className={`border-r border-[#EBEDF2] px-2.5 py-2 font-mono whitespace-nowrap ${
                            hit.ctr ? 'bg-[#D93025] font-bold text-white' : 'text-[#1F2329]'
                          }`}
                        >
                          {t.ctr > 0 ? `${t.ctr.toFixed(2)}%` : '/'}
                        </td>

                        {/* 15. 转化率 > 2% 标红 */}
                        <td
                          className={`border-r border-[#EBEDF2] px-2.5 py-2 font-mono whitespace-nowrap ${
                            hit.ctor ? 'bg-[#D93025] font-bold text-white' : 'text-[#1F2329]'
                          }`}
                        >
                          {t.ctor > 0 ? `${t.ctor.toFixed(2)}%` : '/'}
                        </td>

                        {/* 快捷操作 */}
                        <td className="px-2 py-1.5 whitespace-nowrap">
                          <div className="inline-flex gap-1">
                            <button
                              type="button"
                              onClick={() => startInlineEdit(t)}
                              className="inline-flex items-center gap-0.5 rounded border border-[#E5E7EB] bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
                              title="行内快速填第 2 天 4 项数据"
                            >
                              <Edit3 className="h-3 w-3" />
                              录数
                            </button>
                            <button
                              type="button"
                              onClick={() => openDrawer(t.id, 'edit')}
                              className="rounded bg-[#1F2329] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#FF5E3A]"
                            >
                              编辑
                            </button>
                          </div>
                        </td>
                      </>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* 封面查看大图弹层 */}
      {zoomCoverUrl ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setZoomCoverUrl('')}
        >
          <img
            src={zoomCoverUrl}
            alt="封面大图"
            className="max-h-[88vh] max-w-[90vw] rounded-xl object-contain shadow-2xl"
          />
        </div>
      ) : null}

      {/* 右侧抽屉：03 脚本预览复制 + 编辑基础信息与第 2 天数据 */}
      {drawerTask && drawerEntry ? (
        <div className="fixed inset-0 z-40 flex justify-end">
          <button
            type="button"
            aria-label="关闭抽屉"
            onClick={closeDrawer}
            className="flex-1 bg-black/40"
          />
          <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b border-[#ECEEF2] px-5 py-3.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-[#FF5E3A] px-2 py-0.5 text-[11px] font-bold text-white">
                    {drawerEntry.taskCode}
                  </span>
                  <h2 className="truncate text-sm font-bold text-[#1F2329]">
                    {drawerEntry.displayTitle}
                  </h2>
                </div>
                <div className="mt-0.5 text-[11px] text-[#646A73]">
                  产品 {drawerEntry.productShort} · 账号 {drawerTask.publishAccount || '-'} · 摄影师{' '}
                  {drawerEntry.photographerName}
                </div>
              </div>
              <button
                type="button"
                onClick={closeDrawer}
                className="rounded-lg border border-[#E5E7EB] p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex shrink-0 gap-1.5 border-b border-[#ECEEF2] bg-[#FAFBFD] px-5 py-2 text-xs">
              <button
                type="button"
                onClick={() => setDrawerTab('script')}
                className={`rounded-lg px-3 py-1.5 font-semibold ${
                  drawerTab === 'script'
                    ? 'bg-[#FF5E3A] text-white'
                    : 'border border-[#E5E7EB] bg-white text-slate-700'
                }`}
              >
                📄 03 仿写脚本与分镜（免重填复制）
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab('edit')}
                className={`rounded-lg px-3 py-1.5 font-semibold ${
                  drawerTab === 'edit'
                    ? 'bg-[#FF5E3A] text-white'
                    : 'border border-[#E5E7EB] bg-white text-slate-700'
                }`}
              >
                ✏️ 编辑信息 &amp; 录入第 2 天数据
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
              {drawerTab === 'script' ? (
                drawerScript && drawerCopyBlocks ? (
                  <div className="space-y-3">
                    <div
                      className={`flex items-center gap-2 rounded-lg border px-3 py-2 font-medium ${
                        scriptBannedHits.length === 0
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'border-rose-300 bg-rose-50 text-rose-900'
                      }`}
                    >
                      {scriptBannedHits.length === 0 ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                      ) : (
                        <ShieldAlert className="h-4 w-4 text-rose-600" />
                      )}
                      {scriptBannedHits.length === 0
                        ? `已关联 03 脚本《${drawerScript.title}》（美区违禁词扫描 0 命中）`
                        : `发现敏感词：${scriptBannedHits.join('、')}（发布时请替换）`}
                    </div>

                    {drawerCopyBlocks.headline ? (
                      <div className="rounded-xl border border-[#ECEEF2] p-3">
                        <div className="mb-1 flex items-center justify-between font-bold text-[#1F2329]">
                          <span>01 首帧大字</span>
                          <button
                            type="button"
                            onClick={() => void handleCopy(drawerCopyBlocks.headline, 'd-head')}
                            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px]"
                          >
                            {copiedId === 'd-head' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                            复制
                          </button>
                        </div>
                        <pre className="whitespace-pre-wrap font-sans leading-relaxed text-slate-700">
                          {drawerCopyBlocks.headline}
                        </pre>
                      </div>
                    ) : null}

                    <div className="rounded-xl border border-[#ECEEF2] p-3">
                      <div className="mb-1 flex items-center justify-between font-bold text-[#1F2329]">
                        <span>02 发布简介 &amp; 话题</span>
                        <button
                          type="button"
                          onClick={() => void handleCopy(drawerCopyBlocks.caption, 'd-cap')}
                          className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px]"
                        >
                          {copiedId === 'd-cap' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                          复制
                        </button>
                      </div>
                      <MarkdownBlock content={drawerCopyBlocks.caption} />
                    </div>

                    <div className="rounded-xl border border-[#ECEEF2] bg-[#FAFBFD] p-3">
                      <div className="mb-1.5 font-bold text-[#1F2329]">03 本版策略 &amp; 场地机位道具</div>
                      {drawerScript.strategy ? (
                        <p className="whitespace-pre-line leading-relaxed text-slate-700">
                          {formatStructuredFieldText(drawerScript.strategy)}
                        </p>
                      ) : null}
                      {drawerScript.locationAndProps ? (
                        <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-amber-950">
                          <PropsChecklistCard content={drawerScript.locationAndProps} />
                        </div>
                      ) : null}
                    </div>

                    <div className="rounded-xl border border-[#ECEEF2] p-3">
                      <div className="mb-1 flex items-center justify-between font-bold text-[#1F2329]">
                        <span>04 6 镜英文口播串联</span>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopy(drawerCopyBlocks.voiceoverSummary, 'd-vo')
                          }
                          className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px]"
                        >
                          {copiedId === 'd-vo' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                          复制
                        </button>
                      </div>
                      <pre className="whitespace-pre-wrap font-sans leading-relaxed text-slate-700">
                        {drawerCopyBlocks.voiceoverSummary}
                      </pre>
                    </div>

                    <div className="rounded-xl border border-[#ECEEF2] p-3">
                      <div className="mb-2 font-bold text-[#1F2329]">05 完整 6 段分镜脚本</div>
                      <MarkdownBlock content={drawerScript.fullStoryboard} />
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-[#FAFBFD] p-5 text-slate-600">
                    该记录暂未关联 03 仿写脚本，备注信息如下：
                    <p className="mt-2 whitespace-pre-line rounded bg-white p-3">
                      {drawerTask.reviewNote || '暂无备注'}
                    </p>
                  </div>
                )
              ) : (
                <form onSubmit={(e) => void handleSaveDrawerAll(e)} className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2">
                      <label className="mb-1 block font-semibold">仿拍视频标题</label>
                      <input
                        type="text"
                        value={dRemakeTitle}
                        onChange={(e) => setDRemakeTitle(e.target.value)}
                        className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold">日期</label>
                      <input
                        type="date"
                        value={dPublishDate}
                        onChange={(e) => setDPublishDate(e.target.value)}
                        className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold">制作状态</label>
                      <select
                        value={dStatus}
                        onChange={(e) => setDStatus(e.target.value)}
                        className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2"
                      >
                        {TASK_STATUS_OPTIONS.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold">产品</label>
                      <input
                        type="text"
                        value={dSpu}
                        onChange={(e) => setDSpu(e.target.value)}
                        className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold">账号</label>
                      <input
                        type="text"
                        value={dAccount}
                        onChange={(e) => setDAccount(e.target.value)}
                        placeholder="如 1号账号 / @brand"
                        className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold">负责摄影师</label>
                      <input
                        type="text"
                        value={dPhotographer}
                        onChange={(e) => setDPhotographer(e.target.value)}
                        placeholder="输入真实姓名"
                        className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold">文件名称</label>
                      <input
                        type="text"
                        value={dFolder}
                        onChange={(e) => setDFolder(e.target.value)}
                        className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2 font-mono"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="mb-1 block font-semibold">
                        TikTok 成片链接（粘贴自动抽取视频 ID）
                      </label>
                      <input
                        type="url"
                        value={dUrl}
                        onChange={(e) => {
                          setDUrl(e.target.value);
                          const ext = extractTikTokVideoId(e.target.value);
                          if (ext) setDVideoId(ext);
                        }}
                        placeholder="https://www.tiktok.com/@.../video/..."
                        className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold">视频ID</label>
                      <input
                        type="text"
                        value={dVideoId}
                        onChange={(e) => setDVideoId(e.target.value)}
                        className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold">封面图（上传或贴链接）</label>
                      <div className="flex gap-1.5">
                        <input
                          type="url"
                          value={dCoverUrl}
                          onChange={(e) => setDCoverUrl(e.target.value)}
                          placeholder="https://..."
                          className="min-w-0 flex-1 rounded-lg border border-[#E5E7EB] px-2 py-2"
                        />
                        <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[#1F2329] px-2.5 py-2 font-semibold text-white hover:bg-[#FF5E3A]">
                          <Upload className="h-3.5 w-3.5" />
                          {uploadingCover ? '...' : '传图'}
                          <input
                            type="file"
                            accept="image/*"
                            disabled={uploadingCover}
                            onChange={(e) => void handleDrawerCoverUpload(e)}
                            className="hidden"
                          />
                        </label>
                      </div>
                    </div>
                  </div>

                  {/* 第 2 天 4 项数据 */}
                  <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-3">
                    <div className="mb-2 text-[11px] font-bold text-[#B3261E]">
                      第 2 天效果数据（互动率&gt;1% / 点击率&gt;3% / 转化率&gt;2% 自动标红并同步到复盘表）
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div>
                        <label className="mb-1 block font-semibold">互动率 (%)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={dDay2Eng}
                          onChange={(e) => setDDay2Eng(e.target.value)}
                          placeholder="1.39"
                          className={`w-full rounded-lg border px-2.5 py-1.5 font-mono ${
                            Number(dDay2Eng) > DAY2_RED_THRESHOLDS.engagement
                              ? 'border-[#D93025] bg-rose-50 font-bold text-[#D93025]'
                              : 'border-[#E5E7EB] bg-white'
                          }`}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-semibold">播放量</label>
                        <input
                          type="number"
                          value={dPlays}
                          onChange={(e) => setDPlays(e.target.value)}
                          placeholder="504"
                          className="w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 font-mono"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-semibold">点击率 (%)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={dCtr}
                          onChange={(e) => setDCtr(e.target.value)}
                          placeholder="4.96"
                          className={`w-full rounded-lg border px-2.5 py-1.5 font-mono ${
                            Number(dCtr) > DAY2_RED_THRESHOLDS.ctr
                              ? 'border-[#D93025] bg-rose-50 font-bold text-[#D93025]'
                              : 'border-[#E5E7EB] bg-white'
                          }`}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-semibold">转化率 (%)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={dCtor}
                          onChange={(e) => setDCtor(e.target.value)}
                          placeholder="5.00"
                          className={`w-full rounded-lg border px-2.5 py-1.5 font-mono ${
                            Number(dCtor) > DAY2_RED_THRESHOLDS.ctor
                              ? 'border-[#D93025] bg-rose-50 font-bold text-[#D93025]'
                              : 'border-[#E5E7EB] bg-white'
                          }`}
                        />
                      </div>
                    </div>
                  </div>

                  {drawerMsg ? <div className="text-emerald-700">{drawerMsg}</div> : null}
                  {drawerErr ? <div className="text-rose-700">{drawerErr}</div> : null}

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={drawerSaving}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#FF5E3A] px-4 py-2 font-semibold text-white hover:bg-[#E84D2B]"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {drawerSaving ? '保存中...' : '保存修改到飞书 04 表'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        closeDrawer();
                        navigate('/production/review');
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 font-semibold text-[#1F2329] hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
                    >
                      去复盘表看结论
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* + 领单 / 新增仿拍记录 弹窗 */}
      {newRowOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={(e) => void handleCreateNewRow(e)}
            className="w-full max-w-xl space-y-3 rounded-2xl bg-white p-5 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#F0F1F5] pb-2.5">
              <h2 className="text-sm font-bold text-[#1F2329]">
                领单 / 新增仿拍记录（写入飞书 04 表）
              </h2>
              <button
                type="button"
                onClick={() => setNewRowOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="mb-1 block font-semibold">
                选择对应 03 仿写脚本（自动带出编号、标题、对标原爆款与产品）
              </label>
              <select
                value={newScriptId}
                onChange={(e) => applyScriptToModal(e.target.value)}
                className="w-full rounded-lg border border-[#E5E7EB] bg-[#FAFBFD] px-2.5 py-2"
              >
                <option value="">不绑脚本 / 手填自由编号</option>
                {filteredScripts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-semibold">仿写任务编号</label>
                <input
                  type="text"
                  value={newTaskCode}
                  onChange={(e) => setNewTaskCode(e.target.value)}
                  placeholder="如 103-V1-01"
                  className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2 font-mono"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">日期</label>
                <input
                  type="date"
                  value={newDate}
                  onChange={(e) => setNewDate(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2"
                />
              </div>
              <div className="col-span-2">
                <label className="mb-1 block font-semibold">仿拍视频标题</label>
                <input
                  type="text"
                  value={newRemakeTitle}
                  onChange={(e) => setNewRemakeTitle(e.target.value)}
                  placeholder="选 03 脚本后自动建议，可自由微调"
                  className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">产品品类</label>
                <select
                  value={newCat}
                  onChange={(e) => setNewCat(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2"
                >
                  {PRODUCT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold">产品款(SPU)</label>
                <input
                  type="text"
                  value={newSpu}
                  onChange={(e) => setNewSpu(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">账号</label>
                <input
                  type="text"
                  value={newAccount}
                  onChange={(e) => setNewAccount(e.target.value)}
                  placeholder="如 1号账号 / @brand"
                  className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">负责摄影师（必填姓名）</label>
                <input
                  type="text"
                  required
                  value={newPhotographer}
                  onChange={(e) => setNewPhotographer(e.target.value)}
                  placeholder="如 詹倩婷 / 摄影师A"
                  className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2"
                />
              </div>
              <div className="col-span-2">
                <label className="mb-1 block font-semibold">
                  拍摄设备（自动生成文件名称：
                  <span className="font-mono text-[#FF5E3A]">
                    {generateFolderName(newSpu || newCat, newAccount, newDevice, newDate)}
                  </span>
                  ）
                </label>
                <select
                  value={newDevice}
                  onChange={(e) => setNewDevice(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-2"
                >
                  {DEVICE_PRESETS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {newErr ? <div className="text-rose-600">{newErr}</div> : null}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNewRowOpen(false)}
                className="rounded-lg border border-[#E5E7EB] px-4 py-2 font-semibold"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={newCreating}
                className="rounded-lg bg-[#FF5E3A] px-4 py-2 font-semibold text-white hover:bg-[#E84D2B]"
              >
                {newCreating ? '创建中...' : '确认创建并查看脚本'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
};