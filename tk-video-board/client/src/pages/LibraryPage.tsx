import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  Copy,
  Flame,
  Layers,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { AssetRecord, VideoRecord } from '@shared/api.interface';
import { useWorkbench } from '@client/src/context/WorkbenchContext';
import { useSectionScrollSpy } from '@client/src/hooks/useSectionScrollSpy';
import { MarkdownBlock } from '@client/src/components/MarkdownBlock';

const LIBRARY_SECTION_IDS = ['sec-skeletons', 'sec-parts'] as const;

type PartFilterKey =
  | '全部'
  | '①黄金钩子'
  | '②痛点放大'
  | '③反差反转'
  | '④⑤卖点证明'
  | '高光视觉画面';

const PART_FILTERS: readonly PartFilterKey[] = [
  '全部',
  '①黄金钩子',
  '②痛点放大',
  '③反差反转',
  '④⑤卖点证明',
  '高光视觉画面',
];

function parseSkeletonSteps(originalSnippet: string): Array<{ step: string; text: string }> {
  const cleaned = (originalSnippet || '')
    .replace(/^6段完整路径映射[：:]\s*/i, '')
    .trim();
  if (!cleaned) return [];
  const parts = cleaned
    .split(/\s*→\s*|\n+/)
    .map((s) => s.trim())
    .filter((s) => /[①②③④⑤⑥]/.test(s));
  return parts.map((p) => {
    const m = p.match(/^([①②③④⑤⑥][^：:]*)[：:]\s*(.*)$/);
    if (m) return { step: m[1].trim(), text: m[2].trim() };
    return { step: p.slice(0, 3), text: p };
  });
}

function matchPartFilter(asset: AssetRecord, key: PartFilterKey): boolean {
  if (key === '全部') return true;
  if (key === '①黄金钩子') return asset.category === '前3秒钩子';
  if (key === '②痛点放大') return asset.category === '痛点共鸣金句';
  if (key === '③反差反转') {
    return (
      asset.methodologyTags.some((t) => t.includes('反常识')) ||
      /反转|反差|边界|反责备|嫌丑/.test(`${asset.name} ${asset.whyViral}`)
    );
  }
  if (key === '④⑤卖点证明') {
    return (
      asset.category === '卖点视觉证明(S级镜头)' ||
      /升级|外底|弯折|鞋垫|证明/.test(`${asset.name} ${asset.whyViral}`)
    );
  }
  if (key === '高光视觉画面') {
    return (
      asset.category === '卖点视觉证明(S级镜头)' ||
      /俯拍|开箱|落地镜|特写|POV|地毯|弯折/.test(`${asset.name} ${asset.originalSnippet}`)
    );
  }
  return true;
}

export const LibraryPage: React.FC = () => {
  const { dataset, activeVideo, activeVideoAssets, filteredAssets } = useWorkbench();
  const navigate = useNavigate();

  useSectionScrollSpy(LIBRARY_SECTION_IDS);

  // 默认按当前选中的单条视频展示爆点素材库；可一键切到全库跨片浏览
  const [scope, setScope] = useState<'current' | 'all'>('current');
  const [query, setQuery] = useState<string>('');
  const [partFilter, setPartFilter] = useState<PartFilterKey>('全部');
  const [copiedId, setCopiedId] = useState<string>('');
  const [selectedAsset, setSelectedAsset] = useState<AssetRecord | null>(null);

  const q = query.trim().toLowerCase();

  const scopedAssets = useMemo(
    () => (scope === 'current' ? activeVideoAssets : filteredAssets),
    [scope, activeVideoAssets, filteredAssets],
  );

  const resolveSourceVideo = (asset: AssetRecord): VideoRecord | null => {
    const allVideos = dataset?.videos ?? [];
    if (asset.sourceVideoIds.length > 0) {
      const hit = allVideos.find((v) => asset.sourceVideoIds.includes(v.id));
      if (hit) return hit;
    }
    const codeMatch = asset.name.match(/^(\d{2,4})(?:-|｜)/);
    if (codeMatch) {
      return allVideos.find((v) => v.videoCode === codeMatch[1]) ?? null;
    }
    return null;
  };

  const skeletonList = useMemo(() => {
    return scopedAssets.filter((a) => {
      if (a.category !== '骨架结构套路') return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.originalSnippet.toLowerCase().includes(q) ||
        a.reusableTemplate.toLowerCase().includes(q)
      );
    });
  }, [scopedAssets, q]);

  const allPartsInScope = useMemo(
    () => scopedAssets.filter((a) => a.category !== '骨架结构套路'),
    [scopedAssets],
  );

  const partsList = useMemo(() => {
    return allPartsInScope.filter((a) => {
      if (!matchPartFilter(a, partFilter)) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q) ||
        a.originalSnippet.toLowerCase().includes(q) ||
        a.reusableTemplate.toLowerCase().includes(q)
      );
    });
  }, [allPartsInScope, partFilter, q]);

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

  const jumpToSourceVideo = (v: VideoRecord | null): void => {
    if (!v) return;
    navigate(`/analysis?video=${v.id}#sec-overview`);
  };

  return (
    <div className="space-y-6">
      {/* 顶部控制栏：单视频/全库切换 + 搜索 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F0F1F5] pb-3">
        <div>
          <h2 className="flex items-center gap-2 text-[17px] font-bold text-[#1F2329]">
            <Flame className="h-4.5 w-4.5 text-[#FF5E3A]" />
            {scope === 'current' && activeVideo
              ? `序号 ${activeVideo.videoCode} 爆点素材沉淀（共 ${activeVideoAssets.length} 条）`
              : `全库爆点素材汇总（共 ${filteredAssets.length} 条）`}
          </h2>
          <p className="mt-0.5 text-[13.5px] text-[#646A73]">
            直接复制骨架流程与带 [槽位] 高光零件模板，快速套拍新品
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-[#ECEEF2] bg-[#F7F8FA] p-0.5 text-[13px]">
            <button
              type="button"
              onClick={() => setScope('current')}
              className={`rounded-md px-3 py-1 font-semibold transition-colors ${
                scope === 'current'
                  ? 'bg-white text-[#FF5E3A] shadow-2xs'
                  : 'text-[#646A73] hover:text-[#1F2329]'
              }`}
            >
              当前视频 ({activeVideoAssets.length})
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`rounded-md px-3 py-1 font-semibold transition-colors ${
                scope === 'all'
                  ? 'bg-white text-[#FF5E3A] shadow-2xs'
                  : 'text-[#646A73] hover:text-[#1F2329]'
              }`}
            >
              全库汇总 ({filteredAssets.length})
            </button>
          </div>

          <div className="relative">
            <Search className="absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜爆点名称 / 模板关键词..."
              className="w-56 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] py-1.5 pr-3 pl-8 text-[13px] focus:border-[#FF5E3A] focus:bg-white focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* 01 爆款骨架母版 */}
      <section id="sec-skeletons" className="scroll-mt-28 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 min-w-[28px] items-center justify-center rounded-md bg-[#FF5E3A] px-2 text-xs font-extrabold text-white">
              01
            </span>
            <h3 className="flex items-center gap-1.5 text-base font-bold text-[#1F2329]">
              <Layers className="h-4 w-4 text-[#FF5E3A]" />
              爆款骨架母版（{skeletonList.length} 套）
            </h3>
          </div>
          <span className="text-[13px] text-[#646A73]">
            完整打通 ①抓钩 → ②放大 → ③反转 → ④揭示 → ⑤证明 → ⑥行动
          </span>
        </div>

        {skeletonList.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-[#D8DCE6] bg-[#FAFBFD] px-4 py-3 text-[13.5px] text-slate-500">
            <span>
              {scope === 'current'
                ? '当前样片未单设整片骨架母版（可直接参考下方高光零件，或切到全库查看其他爆款骨架）。'
                : '当前筛选下暂无骨架母版'}
            </span>
            {scope === 'current' ? (
              <button
                type="button"
                onClick={() => setScope('all')}
                className="rounded-lg border border-[#FF5E3A]/40 bg-white px-3 py-1 text-xs font-semibold text-[#FF5E3A] hover:bg-[#FFF2EE]"
              >
                看全库骨架母版
              </button>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3.5">
            {skeletonList.map((asset) => {
              const steps = parseSkeletonSteps(asset.originalSnippet);
              const srcVideo = resolveSourceVideo(asset);

              return (
                <div
                  key={asset.id}
                  className="rounded-xl border border-[#ECEEF2] bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] transition-colors hover:border-[#FF5E3A]/40"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-[#FF5E3A] px-2 py-0.5 text-xs font-bold text-white">
                          整片骨架母版
                        </span>
                        {asset.methodologyTags.map((t) => (
                          <span
                            key={t}
                            className="rounded bg-[#EEF5FF] px-2 py-0.5 text-xs font-medium text-[#2F6FED]"
                          >
                            {t}
                          </span>
                        ))}
                        {asset.targetPainTags.map((p) => (
                          <span
                            key={p}
                            className="rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800"
                          >
                            {p}
                          </span>
                        ))}
                      </div>
                      <h4 className="text-[15px] font-bold text-[#1F2329]">{asset.name}</h4>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {scope === 'all' && srcVideo ? (
                        <button
                          type="button"
                          onClick={() => jumpToSourceVideo(srcVideo)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 py-1 text-xs font-semibold text-[#1F2329] hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
                        >
                          看原片 {srcVideo.videoCode}
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setSelectedAsset(asset)}
                        className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
                      >
                        详看
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopy(asset.reusableTemplate, asset.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#FF5E3A] px-3 py-1 text-xs font-semibold text-white hover:bg-[#E84D2B]"
                      >
                        {copiedId === asset.id ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedId === asset.id ? '已复制骨架' : '复制骨架模板'}
                      </button>
                    </div>
                  </div>

                  {/* ①→⑥ 心理推进流程图条 */}
                  {steps.length > 0 ? (
                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6">
                      {steps.map((st) => (
                        <div
                          key={st.step}
                          className="rounded-lg border border-[#ECEEF2] bg-[#FAFBFD] p-2.5 text-[13px]"
                        >
                          <div className="font-bold text-[#FF5E3A]">{st.step}</div>
                          <div className="mt-1 leading-relaxed text-[#1F2329]">{st.text}</div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="mt-3 rounded-lg bg-[#FAFBFD] p-3">
                      <MarkdownBlock content={asset.originalSnippet} />
                    </div>
                  )}

                  {/* 满宽可套用公式与拍法（已移除入选依据展示） */}
                  <div className="mt-3 rounded-lg border border-[#ECEEF2] bg-[#FAFBFD] p-3.5">
                    <div className="mb-1.5 text-[13px] font-bold text-[#1F2329]">
                      套用公式与拍法（带 [槽位]）
                    </div>
                    <MarkdownBlock content={asset.reusableTemplate} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 02 骨架高光零件 */}
      <section id="sec-parts" className="scroll-mt-28 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F0F1F5] pt-4">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 min-w-[28px] items-center justify-center rounded-md bg-[#FF5E3A] px-2 text-xs font-extrabold text-white">
              02
            </span>
            <h3 className="flex items-center gap-1.5 text-base font-bold text-[#1F2329]">
              <Sparkles className="h-4 w-4 text-[#FF5E3A]" />
              骨架高光零件（{partsList.length} 个）
            </h3>
          </div>
          <span className="text-[13px] text-[#646A73]">
            按骨架环节筛选钩子、痛点金句与实拍高光镜头
          </span>
        </div>

        {/* 5 类按骨架位置分布的筛选胶囊 */}
        <div className="flex flex-wrap items-center gap-1.5">
          {PART_FILTERS.map((pf) => {
            const cnt = allPartsInScope.filter((a) => matchPartFilter(a, pf)).length;
            return (
              <button
                key={pf}
                type="button"
                onClick={() => setPartFilter(pf)}
                className={`rounded-full px-3 py-1 text-[13px] font-semibold transition-colors ${
                  partFilter === pf
                    ? 'bg-[#FF5E3A] text-white'
                    : 'bg-[#F7F8FA] text-[#646A73] hover:bg-[#FFF2EE] hover:text-[#FF5E3A]'
                }`}
              >
                {pf} ({cnt})
              </button>
            );
          })}
        </div>

        {partsList.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#D8DCE6] bg-[#F7F8FA] py-12 text-center text-sm text-slate-500">
            {scope === 'current'
              ? '当前视频在此分类下暂无零件，可点上方筛选「全部」或切换到「全库汇总」'
              : '当前筛选下暂无高光零件'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
            {partsList.map((asset) => {
              const srcVideo = resolveSourceVideo(asset);
              const thumb = asset.referenceImages[0]?.url || srcVideo?.keyframes[0]?.url || '';

              return (
                <div
                  key={asset.id}
                  className="flex flex-col justify-between rounded-xl border border-[#ECEEF2] bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] transition-colors hover:border-[#FF5E3A]/40"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded bg-[#FFF2EE] px-2 py-0.5 text-xs font-bold text-[#FF5E3A]">
                            <Sparkles className="h-3 w-3" />
                            {asset.category}
                          </span>
                          {asset.methodologyTags.map((m) => (
                            <span
                              key={m}
                              className="rounded bg-[#EEF5FF] px-2 py-0.5 text-xs font-medium text-[#2F6FED]"
                            >
                              {m}
                            </span>
                          ))}
                          {scope === 'all' && srcVideo ? (
                            <button
                              type="button"
                              onClick={() => jumpToSourceVideo(srcVideo)}
                              className="inline-flex items-center gap-0.5 rounded bg-[#F7F8FA] px-2 py-0.5 text-xs font-semibold text-slate-600 ring-1 ring-[#ECEEF2] hover:text-[#FF5E3A]"
                            >
                              原片 {srcVideo.videoCode} ↗
                            </button>
                          ) : null}
                        </div>
                        <h4 className="mt-1.5 text-[15px] font-bold text-[#1F2329]">{asset.name}</h4>
                      </div>

                      {thumb ? (
                        <img
                          src={thumb}
                          alt=""
                          className="h-14 w-11 shrink-0 rounded border border-[#ECEEF2] object-cover"
                        />
                      ) : null}
                    </div>

                    <div className="rounded-lg bg-[#F7F8FA] p-3 text-[13.5px] leading-relaxed text-[#4E5969]">
                      <div className="mb-1 text-xs font-semibold text-[#1F2329]">
                        ① 原片实证 / 镜头拆解
                      </div>
                      <div className="line-clamp-5">
                        <MarkdownBlock content={asset.originalSnippet} className="text-[13.5px] leading-relaxed" />
                      </div>
                    </div>

                    <div className="rounded-lg border border-[#ECEEF2] bg-white p-3 text-[13.5px] leading-relaxed text-[#1F2329]">
                      <div className="mb-1 text-xs font-semibold text-[#FF5E3A]">
                        ② 可直接套用公式
                      </div>
                      <div className="line-clamp-5">
                        <MarkdownBlock content={asset.reusableTemplate} className="text-[13.5px] leading-relaxed" />
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-end gap-2 border-t border-[#F0F1F5] pt-2.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setSelectedAsset(asset)}
                      className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 font-semibold text-slate-700 hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
                    >
                      详看
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy(asset.reusableTemplate, asset.id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#FF5E3A] px-3 py-1.5 font-semibold text-white hover:bg-[#E84D2B]"
                    >
                      {copiedId === asset.id ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === asset.id ? '已复制' : '复制模板'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 右侧详情抽屉（仅展示原句拆解与可复用模板，不展示入选依据） */}
      {selectedAsset ? (
        <div className="fixed inset-0 z-40 flex justify-end">
          <button
            type="button"
            onClick={() => setSelectedAsset(null)}
            className="flex-1 bg-black/40"
          />
          <div className="flex h-full w-full max-w-xl flex-col bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#ECEEF2] pb-3">
              <div>
                <h2 className="text-base font-bold text-[#1F2329]">{selectedAsset.name}</h2>
                <span className="mt-1 inline-block rounded bg-[#FFF2EE] px-2.5 py-0.5 text-xs font-semibold text-[#FF5E3A]">
                  {selectedAsset.category}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAsset(null)}
                className="rounded border p-1 text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 flex-1 space-y-4 overflow-y-auto text-sm">
              <div>
                <div className="mb-1.5 font-bold text-[#1F2329]">原片双语原句 / 镜头拆解</div>
                <div className="rounded-lg bg-[#F7F8FA] p-3.5">
                  <MarkdownBlock content={selectedAsset.originalSnippet} />
                </div>
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between font-bold text-[#1F2329]">
                  <span>可直接套用模板与拍法</span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(selectedAsset.reusableTemplate, 'drawer-asset')
                    }
                    className="rounded bg-[#FF5E3A] px-2.5 py-1 text-xs text-white"
                  >
                    {copiedId === 'drawer-asset' ? '已复制' : '复制模板'}
                  </button>
                </div>
                <div className="rounded-lg border border-[#ECEEF2] bg-white p-3.5">
                  <MarkdownBlock content={selectedAsset.reusableTemplate} />
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};