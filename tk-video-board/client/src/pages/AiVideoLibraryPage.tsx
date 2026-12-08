import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ExternalLink, Film, ImagePlus, Loader2, Trash2, Upload } from 'lucide-react';
import type { AiSpuAsset, AiVideoJob } from '@shared/api.interface';
import {
  deleteSpuAsset,
  listAiVideoJobs,
  listSpuAssets,
  upsertSpuAsset,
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

export const AiVideoLibraryPage: React.FC = () => {
  const navigate = useNavigate();
  const [tab, setTab] = useState<'spu' | 'jobs'>('spu');
  const [spuAssets, setSpuAssets] = useState<AiSpuAsset[]>([]);
  const [jobs, setJobs] = useState<AiVideoJob[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [newUrlMap, setNewUrlMap] = useState<Record<string, string>>({});
  const [newSkuTitle, setNewSkuTitle] = useState<string>('');
  const [savingId, setSavingId] = useState<string>('');

  const loadAll = async () => {
    setLoading(true);
    try {
      const [s, j] = await Promise.all([listSpuAssets(), listAiVideoJobs()]);
      setSpuAssets(s);
      setJobs(j);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleAddSpuImage = async (asset: AiSpuAsset, url: string) => {
    if (!url || asset.imageUrls.length >= 4) return;
    setSavingId(asset.id);
    try {
      const updated = await upsertSpuAsset({
        ...asset,
        imageUrls: [...asset.imageUrls, url].slice(0, 4),
      });
      setSpuAssets((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    } finally {
      setSavingId('');
    }
  };

  const handleUploadForAsset = async (
    asset: AiSpuAsset,
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const files = Array.from(e.target.files || []).slice(0, 4 - asset.imageUrls.length);
    if (files.length === 0) return;
    setSavingId(asset.id);
    try {
      const compressed = await Promise.all(files.map((f) => compressFileToDataUrl(f, 960)));
      const updated = await upsertSpuAsset({
        ...asset,
        imageUrls: [...asset.imageUrls, ...compressed].slice(0, 4),
      });
      setSpuAssets((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    } finally {
      setSavingId('');
      e.target.value = '';
    }
  };

  const handleRemoveImage = async (asset: AiSpuAsset, idx: number) => {
    setSavingId(asset.id);
    try {
      const updated = await upsertSpuAsset({
        ...asset,
        imageUrls: asset.imageUrls.filter((_, i) => i !== idx),
      });
      setSpuAssets((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    } finally {
      setSavingId('');
    }
  };

  const handleCreateSpu = async () => {
    const t = newSkuTitle.trim();
    if (!t) return;
    const created = await upsertSpuAsset({
      skuTier: t,
      title: t,
      imageUrls: [],
      notes: '纯鞋款商品图（正面/侧面/鞋底/俯视，无真人人脸）',
    });
    setSpuAssets((prev) => [created, ...prev]);
    setNewSkuTitle('');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ECEEF2] bg-white p-4">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-[#1F2329]">
            <ImagePlus className="h-4 w-4 text-[#FF5E3A]" />
            02 SPU 商品图架与 AI 成品库
          </h2>
          <p className="mt-0.5 text-[13px] text-[#646A73]">
            提前传好主推鞋款的多角度纯鞋图（$20基础款 / $35德训改良款），生视频时自动匹配挂载；同时集中管理全部 AI 分镜任务。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('spu')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              tab === 'spu' ? 'bg-[#FF5E3A] text-white' : 'border border-[#E5E7EB] bg-white text-[#1F2329]'
            }`}
          >
            SPU 预设商品图 ({spuAssets.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('jobs')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              tab === 'jobs' ? 'bg-[#FF5E3A] text-white' : 'border border-[#E5E7EB] bg-white text-[#1F2329]'
            }`}
          >
            AI 生视频任务记录 ({jobs.length})
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12 text-xs text-[#646A73]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          加载中...
        </div>
      ) : tab === 'spu' ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-xl border border-[#ECEEF2] bg-white p-3">
            <input
              type="text"
              value={newSkuTitle}
              onChange={(e) => setNewSkuTitle(e.target.value)}
              placeholder="新增鞋款 SPU 名称（如：夏季涉水溯溪赤足鞋）"
              className="flex-1 rounded-lg border border-[#E5E7EB] bg-[#FAFBFD] px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={() => void handleCreateSpu()}
              className="rounded-lg bg-[#1F2329] px-3 py-1.5 text-xs font-semibold text-white"
            >
              + 新增 SPU 图架
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {spuAssets.map((asset) => (
              <div key={asset.id} className="rounded-xl border border-[#ECEEF2] bg-white p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-[#1F2329]">{asset.title}</div>
                    <div className="text-xs text-[#646A73]">{asset.notes}</div>
                  </div>
                  {!asset.id.startsWith('spu-barefoot-') ? (
                    <button
                      type="button"
                      onClick={() =>
                        void deleteSpuAsset(asset.id).then(() =>
                          setSpuAssets((prev) => prev.filter((x) => x.id !== asset.id)),
                        )
                      }
                      className="text-xs text-rose-600 hover:underline"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>

                <div className="flex flex-wrap gap-2">
                  {asset.imageUrls.map((u, idx) => (
                    <div key={idx} className="relative h-20 w-20 overflow-hidden rounded-lg border bg-[#FAFBFD]">
                      <img src={u} alt={`${asset.skuTier}-${idx}`} className="h-full w-full object-cover" />
                      <button
                        type="button"
                        onClick={() => void handleRemoveImage(asset, idx)}
                        className="absolute right-1 top-1 rounded bg-rose-600/85 px-1 text-[10px] text-white"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  {asset.imageUrls.length < 4 ? (
                    <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-[#D8DCE6] bg-[#FAFBFD] text-[11px] text-[#646A73] hover:border-[#FF5E3A] hover:text-[#FF5E3A]">
                      {savingId === asset.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <>
                          <Upload className="mb-1 h-4 w-4" />
                          上传鞋图
                        </>
                      )}
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(e) => void handleUploadForAsset(asset, e)}
                      />
                    </label>
                  ) : null}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={newUrlMap[asset.id] || ''}
                    onChange={(e) =>
                      setNewUrlMap((prev) => ({ ...prev, [asset.id]: e.target.value }))
                    }
                    placeholder="或粘贴纯鞋图 HTTPS 链接..."
                    className="flex-1 rounded border border-[#E5E7EB] bg-[#FAFBFD] px-2.5 py-1 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const u = (newUrlMap[asset.id] || '').trim();
                      if (u) {
                        void handleAddSpuImage(asset, u);
                        setNewUrlMap((prev) => ({ ...prev, [asset.id]: '' }));
                      }
                    }}
                    className="rounded border border-[#E5E7EB] px-2.5 py-1 text-xs font-semibold hover:border-[#FF5E3A]"
                  >
                    + 添加
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {jobs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#D8DCE6] bg-white p-10 text-center text-xs text-[#646A73]">
              暂无 AI 生视频任务，请先在「仿写脚本」点击任意一版脚本的「🎬 转 AI 生分镜」。
            </div>
          ) : (
            jobs.map((j) => (
              <div
                key={j.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ECEEF2] bg-white p-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-bold text-[#1F2329]">
                    <Film className="h-4 w-4 text-[#FF5E3A]" />
                    {j.jobTitle}
                  </div>
                  <div className="text-xs text-[#646A73]">
                    {j.skuTier}｜{j.model} ({j.resolution} · {j.targetDurationSec}s)｜共 {j.shots.length} 镜｜已产生估算费用：¥{Number(j.totalEstimatedRmb || 0).toFixed(2)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(`/ai-video/studio?jobId=${encodeURIComponent(j.id)}`)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#FF5E3A] px-3 py-1.5 text-xs font-semibold text-white"
                >
                  打开分镜工作台
                  <ExternalLink className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
