import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Film,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Upload,
} from 'lucide-react';
import type {
  AiSpuAsset,
  AiVideoDurationSec,
  AiVideoHealthResponse,
  AiVideoJob,
  AiVideoResolution,
  AiVideoShot,
  SeedanceModelId,
} from '@shared/api.interface';
import { useWorkbench } from '@client/src/context/WorkbenchContext';
import {
  archiveAiVideoJobToFeishu07,
  compileAiVideoJob,
  createAiVideoQuote,
  getAiVideoHealth,
  getAiVideoJob,
  listSpuAssets,
  pollAiVideoJob,
  reconcileAiVideoJob,
  SEEDANCE_MODEL_OPTIONS,
  submitAiVideoQuote,
  updateAiVideoJobPlan,
} from '@client/src/api/aiVideoApi';

async function compressFileToDataUrl(file: File, maxDim = 960): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(300, Math.round(img.width * scale));
        const h = Math.max(300, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable'));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => reject(new Error('图片解码失败'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

export const AiVideoStudioPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { activeVideo, activeVideoScripts } = useWorkbench();

  const [health, setHealth] = useState<AiVideoHealthResponse | null>(null);
  const [spuAssets, setSpuAssets] = useState<AiSpuAsset[]>([]);
  const [selectedScriptId, setSelectedScriptId] = useState<string>(
    () => searchParams.get('scriptId') || '',
  );
  const [job, setJob] = useState<AiVideoJob | null>(null);
  const [skuTier, setSkuTier] = useState<string>('$20性价比基础款赤足鞋');
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [newUrlInput, setNewUrlInput] = useState<string>('');
  const [durationSec, setDurationSec] = useState<AiVideoDurationSec>(15);
  const [model, setModel] = useState<SeedanceModelId>('doubao-seedance-2-0-mini-260615');
  const [resolution, setResolution] = useState<AiVideoResolution>('720p');
  const [revisionNote, setRevisionNote] = useState<string>('');

  const [busy, setBusy] = useState<string>('');
  const [notice, setNotice] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string>('');

  const jobIdParam = searchParams.get('jobId') || '';

  useEffect(() => {
    void getAiVideoHealth().then(setHealth).catch(() => {});
    void listSpuAssets().then(setSpuAssets).catch(() => {});
  }, []);

  useEffect(() => {
    if (jobIdParam) {
      void getAiVideoJob(jobIdParam)
        .then((loaded) => {
          setJob(loaded);
          setSkuTier(loaded.skuTier);
          setImageUrls(loaded.productImages);
          setDurationSec(loaded.targetDurationSec);
          setModel(loaded.model);
          setResolution(loaded.resolution);
        })
        .catch((e) => setError(e instanceof Error ? e.message : '加载任务失败'));
    }
  }, [jobIdParam]);

  useEffect(() => {
    const qScript = searchParams.get('scriptId');
    if (qScript) setSelectedScriptId(qScript);
    else if (!selectedScriptId && activeVideoScripts.length > 0) {
      setSelectedScriptId(activeVideoScripts[0].id);
    }
  }, [searchParams, activeVideoScripts, selectedScriptId]);

  const selectedScript = useMemo(
    () => activeVideoScripts.find((s) => s.id === selectedScriptId) || activeVideoScripts[0] || null,
    [activeVideoScripts, selectedScriptId],
  );

  // 根据选中脚本自动识别 $20/$35 鞋款并自动填充预设 SPU 商品图
  useEffect(() => {
    if (!selectedScript || job) return;
    const text = `${selectedScript.title} ${selectedScript.strategy}`;
    const detectedSku = text.includes('35') || text.includes('德训')
      ? '$35大牌德训改良款赤足鞋'
      : '$20性价比基础款赤足鞋';
    setSkuTier(detectedSku);
    const matched = spuAssets.find((a) => a.skuTier === detectedSku && a.imageUrls.length > 0);
    if (matched && imageUrls.length === 0) {
      setImageUrls(matched.imageUrls);
    }
  }, [selectedScript, spuAssets, job, imageUrls.length]);

  const hasRunningAttempt = useMemo(
    () =>
      Boolean(
        job?.shots.some((s) =>
          s.attempts.some((a) => a.status === 'queued' || a.status === 'running'),
        ),
      ),
    [job],
  );

  useEffect(() => {
    if (!job || !hasRunningAttempt) return;
    const timer = window.setInterval(() => {
      void pollAiVideoJob(job.id)
        .then((updated) => setJob(updated))
        .catch(() => {});
    }, 4500);
    return () => window.clearInterval(timer);
  }, [job, hasRunningAttempt]);

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 4 - imageUrls.length);
    if (files.length === 0) return;
    try {
      const compressed = await Promise.all(files.map((f) => compressFileToDataUrl(f, 960)));
      setImageUrls((prev) => [...prev, ...compressed].slice(0, 4));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '图片处理失败');
    }
    e.target.value = '';
  };

  const handleCompile = async () => {
    if (!selectedScript) {
      setError('请先在顶部或左侧选择一条已拆解的视频与仿写脚本');
      return;
    }
    if (imageUrls.length === 0) {
      setError('请先添加至少 1 张纯鞋款商品图（也可在「02 SPU商品图与成品库」预设）');
      return;
    }
    setBusy('compile');
    setError('');
    setNotice('');
    try {
      const created = await compileAiVideoJob({
        sourceVideoId: activeVideo?.id,
        sourceScriptId: selectedScript.id,
        videoCode: activeVideo?.videoCode || '100',
        scriptTitle: selectedScript.title,
        strategy: selectedScript.strategy,
        hookAndCaption: selectedScript.hookAndCaption,
        fullStoryboard: selectedScript.fullStoryboard,
        locationAndProps: selectedScript.locationAndProps,
        skuTier,
        targetDurationSec: durationSec,
        model,
        resolution,
        productImages: imageUrls,
        revisionNote: revisionNote.trim() || undefined,
      });
      setJob(created);
      setNotice('已由便宜文本模型编译好逐镜计划与 Prompt！请核对每一镜动作和帧数，确认后再报价生成。');
    } catch (err) {
      setError(err instanceof Error ? err.message : '编译分镜失败');
    } finally {
      setBusy('');
    }
  };

  const updateShotLocal = (idx: number, patch: Partial<AiVideoShot>) => {
    setJob((prev) => {
      if (!prev) return prev;
      const nextShots = prev.shots.map((s, i) => (i === idx ? { ...s, ...patch } : s));
      return { ...prev, shots: nextShots };
    });
  };

  const handleSaveShots = async () => {
    if (!job) return;
    setBusy('save');
    setError('');
    try {
      const updated = await updateAiVideoJobPlan(job.id, {
        shots: job.shots,
        model,
        resolution,
        targetDurationSec: durationSec,
        productImages: imageUrls,
      });
      setJob(updated);
      setNotice('已保存你修改后的逐镜提示词与帧数设置');
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusy('');
    }
  };

  const handleQuote = async (
    mode: 'trial' | 'remaining' | 'retake',
    shotIndices?: number[],
  ) => {
    if (!job) return;
    setBusy('quote');
    setError('');
    try {
      await updateAiVideoJobPlan(job.id, { shots: job.shots, model, resolution });
      const quoted = await createAiVideoQuote(job.id, {
        mode,
        shotIndices,
        model,
        resolution: mode === 'trial' ? '480p' : resolution,
      });
      setJob(quoted);
      setNotice('已生成 10 分钟有效报价单，请确认预估费用后再点击提交。');
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成报价失败');
    } finally {
      setBusy('');
    }
  };

  const handleSubmitQuote = async () => {
    if (!job?.activeQuote) return;
    setBusy('submit');
    setError('');
    try {
      const updated = await submitAiVideoQuote(job.id, job.activeQuote.quoteId);
      setJob(updated);
      setNotice('已提交给火山方舟 Seedance 生成中，系统每 4.5 秒自动轮询进度...');
    } catch (err) {
      setError(err instanceof Error ? err.message : '提交生成失败');
    } finally {
      setBusy('');
    }
  };

  const handleReconcile = async () => {
    if (!job) return;
    setBusy('reconcile');
    try {
      const updated = await reconcileAiVideoJob(job.id);
      setJob(updated);
      setNotice('已完成方舟任务状态核对与恢复');
    } catch (err) {
      setError(err instanceof Error ? err.message : '核对失败');
    } finally {
      setBusy('');
    }
  };

  const handleArchiveFeishu07 = async () => {
    if (!job) return;
    setBusy('archive');
    setError('');
    try {
      const rid = await archiveAiVideoJobToFeishu07(job);
      setJob((prev) => (prev ? { ...prev, feishu07RecordId: rid || prev.feishu07RecordId } : prev));
      setNotice('已成功归档写入飞书《07 AI生视频成品库》！');
    } catch (err) {
      setError(err instanceof Error ? err.message : '归档飞书 07 表失败');
    } finally {
      setBusy('');
    }
  };

  const handleDownloadSrt = useCallback(() => {
    if (!job?.srtContent) return;
    const blob = new Blob([job.srtContent], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${job.videoCode}-ai-subtitles.srt`;
    a.click();
  }, [job]);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(''), 1500);
    } catch {
      // ignore
    }
  };

  const totalKeepFrames = useMemo(
    () => (job ? job.shots.reduce((acc, s) => acc + Number(s.keepFrames || 0), 0) : 0),
    [job],
  );
  const expectedTotalFrames = (job?.targetDurationSec || durationSec) * 24;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ECEEF2] bg-white p-4">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-[#1F2329]">
            <Film className="h-4 w-4 text-[#FF5E3A]" />
            01 AI 生视频分镜工作台（Seedance 24fps 帧级制片）
          </h2>
          <p className="mt-0.5 text-[13px] text-[#646A73]">
            从「仿写脚本」单选 1 版编译成 2–6 镜逐镜 Prompt → 人工审改与报价确认 → 先跑 4s 试片再批量出余镜 → 导出 CapCut/SRT 并归档至飞书 07 表
          </p>
        </div>
        <div className="flex items-center gap-2">
          {health ? (
            <span
              className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                health.ok
                  ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                  : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
              }`}
              title={health.message}
            >
              {health.ok ? '● 方舟 Seedance 已连通' : '▲ 请检查方舟密钥/余额'}
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => navigate('/ai-video/library')}
            className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#1F2329] hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
          >
            管理 SPU 商品图 / 成品库
          </button>
        </div>
      </div>

      {error ? (
        <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}
      {notice ? (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      ) : null}

      {/* Step 1: 选脚本、配商品图、选便宜模型 */}
      <div className="rounded-xl border border-[#ECEEF2] bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#1F2329]">
            Step 1 · 选择仿写脚本与纯鞋款商品图（严禁传含人脸图片）
          </h3>
          {job ? (
            <button
              type="button"
              onClick={() => setJob(null)}
              className="text-xs font-semibold text-[#646A73] hover:text-[#FF5E3A]"
            >
              + 切换脚本重开新任务
            </button>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          <label className="block space-y-1 text-xs">
            <span className="font-semibold text-[#646A73]">1. 选择要转 AI 的仿写脚本（单选）</span>
            <select
              value={selectedScript?.id || ''}
              onChange={(e) => {
                setSelectedScriptId(e.target.value);
                setJob(null);
              }}
              className="w-full rounded-lg border border-[#E5E7EB] bg-[#FAFBFD] px-2.5 py-2 text-xs text-[#1F2329]"
            >
              {activeVideoScripts.length === 0 ? (
                <option value="">当前视频暂无 03 表脚本</option>
              ) : (
                activeVideoScripts.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.title}
                  </option>
                ))
              )}
            </select>
          </label>

          <label className="block space-y-1 text-xs">
            <span className="font-semibold text-[#646A73]">2. 绑定 SPU 鞋款（自动带入预设图）</span>
            <select
              value={skuTier}
              onChange={(e) => {
                const next = e.target.value;
                setSkuTier(next);
                const matched = spuAssets.find((a) => a.skuTier === next && a.imageUrls.length > 0);
                if (matched) setImageUrls(matched.imageUrls);
              }}
              className="w-full rounded-lg border border-[#E5E7EB] bg-[#FAFBFD] px-2.5 py-2 text-xs text-[#1F2329]"
            >
              <option value="$20性价比基础款赤足鞋">$20 性价比基础款赤足鞋</option>
              <option value="$35大牌德训改良款赤足鞋">$35 大牌德训改良款赤足鞋</option>
              {spuAssets
                .filter((a) => !a.skuTier.includes('20') && !a.skuTier.includes('35'))
                .map((a) => (
                  <option key={a.id} value={a.skuTier}>
                    {a.title}
                  </option>
                ))}
            </select>
          </label>

          <label className="block space-y-1 text-xs">
            <span className="font-semibold text-[#646A73]">3. Seedance 模型档位</span>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value as SeedanceModelId)}
              className="w-full rounded-lg border border-[#E5E7EB] bg-[#FAFBFD] px-2.5 py-2 text-xs text-[#1F2329]"
            >
              {SEEDANCE_MODEL_OPTIONS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} ({m.tag})
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[#646A73]">成片时长</span>
              <select
                value={durationSec}
                onChange={(e) => setDurationSec(Number(e.target.value) as AiVideoDurationSec)}
                className="w-full rounded-lg border border-[#E5E7EB] bg-[#FAFBFD] px-2.5 py-2 text-xs text-[#1F2329]"
              >
                <option value={8}>8 秒 (192帧)</option>
                <option value={10}>10 秒 (240帧)</option>
                <option value={12}>12 秒 (288帧)</option>
                <option value={15}>15 秒 (360帧)</option>
              </select>
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[#646A73]">正式分辨率</span>
              <select
                value={resolution}
                onChange={(e) => setResolution(e.target.value as AiVideoResolution)}
                className="w-full rounded-lg border border-[#E5E7EB] bg-[#FAFBFD] px-2.5 py-2 text-xs text-[#1F2329]"
              >
                <option value="480p">480p 省钱测款</option>
                <option value="720p">720p 正式高清</option>
              </select>
            </label>
          </div>
        </div>

        {/* 商品参考图管理 */}
        <div className="space-y-2 rounded-lg border border-[#ECEEF2] bg-[#FAFBFD] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#1F2329]">
              商品参考图（{imageUrls.length}/4 张 · 仅放纯鞋图，供 Seedance 锁死鞋型与配色）
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="url"
                value={newUrlInput}
                onChange={(e) => setNewUrlInput(e.target.value)}
                placeholder="粘贴纯鞋图 HTTPS 链接..."
                className="w-56 rounded border border-[#E5E7EB] bg-white px-2 py-1 text-xs"
              />
              <button
                type="button"
                onClick={() => {
                  const u = newUrlInput.trim();
                  if (u && imageUrls.length < 4) {
                    setImageUrls((prev) => [...prev, u]);
                    setNewUrlInput('');
                  }
                }}
                className="rounded border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-semibold hover:border-[#FF5E3A]"
              >
                + 添加链接
              </button>
              <label className="inline-flex cursor-pointer items-center gap-1 rounded bg-white px-2.5 py-1 text-xs font-semibold ring-1 ring-[#E5E7EB] hover:ring-[#FF5E3A]">
                <Upload className="h-3 w-3" />
                上传本地鞋图
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleUploadImage(e)}
                />
              </label>
            </div>
          </div>

          {imageUrls.length > 0 ? (
            <div className="flex flex-wrap gap-2.5 pt-1">
              {imageUrls.map((u, idx) => (
                <div key={idx} className="relative h-20 w-20 overflow-hidden rounded-lg border bg-white">
                  <img src={u} alt={`商品图 ${idx}`} className="h-full w-full object-cover" />
                  <span className="absolute left-1 top-1 rounded bg-black/65 px-1 text-[10px] text-white">
                    图{idx}
                  </span>
                  <button
                    type="button"
                    onClick={() => setImageUrls((prev) => prev.filter((_, i) => i !== idx))}
                    className="absolute right-1 top-1 rounded bg-rose-600/85 px-1 text-[10px] text-white"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#8F959E]">
              当前尚未添加商品图，请先上传 1–4 张纯鞋款图片或先去「02 SPU商品图与成品库」预存。
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={revisionNote}
            onChange={(e) => setRevisionNote(e.target.value)}
            placeholder="可选：补充修改要求（如“全部改成室内浅灰地毯手模折鞋，重点拍鞋底纹路”）"
            className="min-w-[260px] flex-1 rounded-lg border border-[#E5E7EB] bg-[#FAFBFD] px-3 py-2 text-xs"
          />
          <button
            type="button"
            disabled={busy === 'compile' || !selectedScript}
            onClick={() => void handleCompile()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF5E3A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#E84D2B] disabled:opacity-50"
          >
            {busy === 'compile' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {job ? '按修改意见重新编译分镜' : '一键编译逐镜 Prompt 计划'}
          </button>
        </div>
      </div>

      {/* Step 2 & 3: 逐镜 Prompt 透明审核 + 报价门禁 + 试片/余镜生成 */}
      {job ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#ECEEF2] bg-white p-4">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-[#1F2329]">
                <span>Step 2 · 逐镜 Prompt 审稿与 24fps 时间轴</span>
                <span
                  className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                    totalKeepFrames === expectedTotalFrames
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-rose-50 text-rose-700'
                  }`}
                >
                  帧数校验：{totalKeepFrames} / {expectedTotalFrames} 帧（{job.targetDurationSec}s）
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">
                  累计预估花费：¥{Number(job.totalEstimatedRmb || 0).toFixed(2)}
                </span>
              </div>
              <p className="text-xs text-[#646A73]">
                扣费前请先核对每镜 Prompt 是否准确描述了鞋款动作；先用 480p 生成 1 镜试片（约 ¥0.92），满意再生成剩余镜头。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy === 'save'}
                onClick={() => void handleSaveShots()}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-semibold hover:border-[#FF5E3A]"
              >
                <Save className="h-3.5 w-3.5" />
                保存 Prompt 修改
              </button>
              <button
                type="button"
                disabled={busy === 'quote'}
                onClick={() => void handleQuote('trial')}
                className="inline-flex items-center gap-1 rounded-lg bg-[#173F33] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
              >
                <Play className="h-3.5 w-3.5" />
                1. 试片报价 (480p·4s)
              </button>
              <button
                type="button"
                disabled={busy === 'quote'}
                onClick={() => void handleQuote('remaining')}
                className="inline-flex items-center gap-1 rounded-lg bg-[#FF5E3A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#E84D2B]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                2. 生成余镜报价 ({resolution})
              </button>
              <button
                type="button"
                disabled={busy === 'reconcile'}
                onClick={() => void handleReconcile()}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs text-[#646A73]"
                title="若网络中断未收到结果，可点此核对恢复方舟任务"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                恢复核对
              </button>
            </div>
          </div>

          {/* 10 分钟有效报价确认卡 */}
          {job.activeQuote ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
              <div className="space-y-1">
                <div className="text-sm font-bold">
                  待确认报价单（{job.activeQuote.mode === 'trial' ? '试片' : job.activeQuote.mode === 'remaining' ? '生成余镜' : '单镜补拍'} · 10分钟内有效）
                </div>
                <div>
                  包含镜头：第 {job.activeQuote.shotIndices.join(', ')} 镜（共 {job.activeQuote.totalSeconds} 秒）｜模型：{job.activeQuote.model} ({job.activeQuote.resolution})｜单价：¥{job.activeQuote.unitPricePerSec}/秒
                </div>
                <div className="font-bold text-[#FF5E3A]">
                  本次预估费用：¥{job.activeQuote.estimatedRmb.toFixed(2)} 元（生成失败不扣费）
                </div>
              </div>
              <button
                type="button"
                disabled={busy === 'submit'}
                onClick={() => void handleSubmitQuote()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF5E3A] px-4 py-2 text-xs font-bold text-white hover:bg-[#E84D2B]"
              >
                {busy === 'submit' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                确认报价并提交 Seedance 生成
              </button>
            </div>
          ) : null}

          {/* 逐镜审核卡片列表 */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {job.shots.map((shot, idx) => {
              const latestAttempt = shot.attempts[0];
              return (
                <div
                  key={shot.shotIndex}
                  className={`rounded-xl border bg-white p-4 space-y-2.5 ${
                    shot.isTrial ? 'border-emerald-300 ring-1 ring-emerald-200/60' : 'border-[#ECEEF2]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-[#1F2329] px-2 py-0.5 text-xs font-bold text-white">
                        第 {shot.shotIndex} 镜 · {shot.stageLabel}
                      </span>
                      {shot.isTrial ? (
                        <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                          代表试片镜
                        </span>
                      ) : null}
                      <span className="text-[11px] text-[#646A73]">
                        参考图：{shot.productImageIndices.map((i) => `图${i}`).join(', ')}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {latestAttempt ? (
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">
                          {latestAttempt.status === 'succeeded'
                            ? '✅ 已生成'
                            : latestAttempt.status === 'failed'
                              ? '❌ 失败'
                              : '⏳ 生成中'}
                        </span>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void handleQuote('retake', [shot.shotIndex])}
                        className="inline-flex items-center gap-1 rounded border border-[#E5E7EB] px-2 py-0.5 text-[11px] font-semibold hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        单镜补拍
                      </button>
                    </div>
                  </div>

                  <div className="text-xs font-semibold text-[#1F2329]">
                    小白动作：{shot.actionZh}
                  </div>

                  <label className="block space-y-1 text-xs">
                    <span className="text-[11px] font-semibold text-[#646A73]">
                      Seedance 英文生视频 Prompt（可直接改字）：
                    </span>
                    <textarea
                      rows={3}
                      value={shot.promptEn}
                      onChange={(e) => updateShotLocal(idx, { promptEn: e.target.value })}
                      className="w-full rounded-lg border border-[#E5E7EB] bg-[#FAFBFD] p-2 text-xs leading-relaxed"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[#646A73]">英文字幕 (≤12词)</span>
                      <input
                        type="text"
                        value={shot.subtitleEn}
                        onChange={(e) => updateShotLocal(idx, { subtitleEn: e.target.value })}
                        className="w-full rounded border border-[#E5E7EB] bg-[#FAFBFD] px-2 py-1 text-xs"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[#646A73]">中文翻译</span>
                      <input
                        type="text"
                        value={shot.subtitleZh}
                        onChange={(e) => updateShotLocal(idx, { subtitleZh: e.target.value })}
                        className="w-full rounded border border-[#E5E7EB] bg-[#FAFBFD] px-2 py-1 text-xs"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#646A73]">
                    <label className="flex items-center gap-1">
                      剪入帧(start):
                      <input
                        type="number"
                        min={0}
                        max={72}
                        value={shot.startFrame}
                        onChange={(e) => updateShotLocal(idx, { startFrame: Number(e.target.value) })}
                        className="w-14 rounded border border-[#E5E7EB] px-1.5 py-0.5 text-xs"
                      />
                    </label>
                    <label className="flex items-center gap-1">
                      保留帧数(keep):
                      <input
                        type="number"
                        min={12}
                        max={96}
                        value={shot.keepFrames}
                        onChange={(e) => updateShotLocal(idx, { keepFrames: Number(e.target.value) })}
                        className="w-14 rounded border border-[#E5E7EB] px-1.5 py-0.5 text-xs"
                      />
                      <span>({(shot.keepFrames / 24).toFixed(2)}s)</span>
                    </label>
                  </div>

                  {shot.selectedVideoUrl ? (
                    <div className="space-y-1.5 rounded-lg border border-[#ECEEF2] bg-black/5 p-2">
                      <video
                        src={shot.selectedVideoUrl}
                        controls
                        className="mx-auto max-h-64 rounded"
                      />
                      <div className="flex items-center justify-between text-[11px]">
                        <a
                          href={shot.selectedVideoUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="font-semibold text-[#2F6FED] hover:underline"
                        >
                          下载第 {shot.shotIndex} 镜 MP4
                        </a>
                        {latestAttempt?.errorMsg ? (
                          <span className="text-rose-600">{latestAttempt.errorMsg}</span>
                        ) : null}
                      </div>
                    </div>
                  ) : latestAttempt?.errorMsg ? (
                    <div className="rounded bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700">
                      失败原因：{latestAttempt.errorMsg}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {/* Step 3: 导出 CapCut 素材包 / SRT + 归档飞书 07 表 */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ECEEF2] bg-white p-4">
            <div className="space-y-0.5">
              <div className="text-sm font-bold text-[#1F2329]">
                Step 3 · 导出国际版 CapCut 素材/SRT 与飞书 07 表归档
              </div>
              <p className="text-xs text-[#646A73]">
                可直接下载双语 `.srt` 字幕与各镜 MP4 拖入 CapCut 贴商用无版权 BGM + AI 配音；点击右侧一键归档至飞书《07 AI生视频成品库》。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadSrt}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-semibold hover:border-[#FF5E3A]"
              >
                <Download className="h-3.5 w-3.5" />
                下载 .SRT 字幕
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleCopy(
                    job.shots.map((s) => `${s.stageLabel}: ${s.subtitleEn}`).join('\n'),
                    'vo',
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-semibold hover:border-[#FF5E3A]"
              >
                {copiedKey === 'vo' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                复制 AI 配音英文稿
              </button>
              <button
                type="button"
                disabled={busy === 'archive'}
                onClick={() => void handleArchiveFeishu07()}
                className="inline-flex items-center gap-1 rounded-lg bg-[#FF5E3A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#E84D2B]"
              >
                {busy === 'archive' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {job.feishu07RecordId ? '更新飞书 07 成品库' : '归档至飞书 07 AI生视频成品库'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
