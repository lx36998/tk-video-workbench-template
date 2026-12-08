import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type * as echarts from 'echarts';
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Flame,
  Layers,
  Lightbulb,
  Radar,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { useWorkbench } from '@client/src/context/WorkbenchContext';
import { EChartBox } from '@client/src/components/EChartBox';
import {
  aggregateCrossVideoInsights,
  formatPlayCount,
  isTaskRedHit,
} from '@client/src/utils/bitableParser';

type PainFilterMode = 'all' | 'l2' | 'p0';

export const CategoryRadarPage: React.FC = () => {
  const {
    filteredVideos,
    filteredTasks,
    filteredStrategies,
    setActiveVideoId,
    openModeBDrawer,
    categoryFilter,
    spuFilter,
  } = useWorkbench();
  const navigate = useNavigate();

  const [painFilter, setPainFilter] = useState<PainFilterMode>('all');

  const agg = useMemo(
    () => aggregateCrossVideoInsights(filteredVideos),
    [filteredVideos],
  );

  const redHitTasks = useMemo(
    () => filteredTasks.filter((task) => isTaskRedHit(task).any),
    [filteredTasks],
  );

  const l2TopicCount = useMemo(
    () => agg.p0AndPainTopics.filter((item) => item.videoIds.length >= 2).length,
    [agg.p0AndPainTopics],
  );

  const visibleTopics = useMemo(() => {
    if (painFilter === 'l2') {
      return agg.p0AndPainTopics.filter((item) => item.videoIds.length >= 2);
    }
    if (painFilter === 'p0') {
      return agg.p0AndPainTopics.filter((item) => item.priority === 'P0');
    }
    return agg.p0AndPainTopics;
  }, [agg.p0AndPainTopics, painFilter]);

  const roleChartOption = useMemo<echarts.EChartsOption>(
    () => ({
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 16, right: 20, top: 24, bottom: 24, containLabel: true },
      xAxis: {
        type: 'category',
        data: agg.roleCounts.map((item) => item.name),
        axisLabel: { color: '#4E5969', fontSize: 11, interval: 0 },
        axisLine: { lineStyle: { color: '#E5E7EB' } },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        axisLabel: { color: '#646A73', fontSize: 11 },
        splitLine: { lineStyle: { color: '#F0F1F5', type: 'dashed' } },
      },
      series: [
        {
          name: '命中受众行次',
          type: 'bar',
          barMaxWidth: 34,
          data: agg.roleCounts.map((item) => item.count),
          itemStyle: {
            color: '#FF5E3A',
            borderRadius: [6, 6, 0, 0],
          },
          label: {
            show: true,
            position: 'top',
            color: '#1F2329',
            fontSize: 11,
            fontWeight: 600,
          },
        },
      ],
    }),
    [agg.roleCounts],
  );

  const stage5AChartOption = useMemo<echarts.EChartsOption>(
    () => ({
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 16, right: 20, top: 24, bottom: 24, containLabel: true },
      xAxis: {
        type: 'category',
        data: agg.stage5ACounts.map((item) => item.name),
        axisLabel: { color: '#4E5969', fontSize: 11, interval: 0 },
        axisLine: { lineStyle: { color: '#E5E7EB' } },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        axisLabel: { color: '#646A73', fontSize: 11 },
        splitLine: { lineStyle: { color: '#F0F1F5', type: 'dashed' } },
      },
      series: [
        {
          name: '阶段覆盖数',
          type: 'bar',
          barMaxWidth: 34,
          data: agg.stage5ACounts.map((item) => item.count),
          itemStyle: {
            color: '#173F33',
            borderRadius: [6, 6, 0, 0],
          },
          label: {
            show: true,
            position: 'top',
            color: '#1F2329',
            fontSize: 11,
            fontWeight: 600,
          },
        },
      ],
    }),
    [agg.stage5ACounts],
  );

  const jumpToVideo = (videoId: string, targetPath = '/analysis#sec-overview'): void => {
    setActiveVideoId(videoId);
    navigate(targetPath);
  };

  return (
    <div className="space-y-7">
      {/* 顶部标题与发起 Mode B 操作 */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#F0F1F5] pb-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#FFF2EE] text-[#FF5E3A]">
            <Radar className="h-4 w-4" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-bold text-[#1F2329]">品类聚合雷达（跨片 L2 共识总盘）</h1>
              <span className="rounded-full bg-[#F5F6F8] px-2.5 py-0.5 text-xs font-medium text-[#646A73]">
                品类：{categoryFilter} · SPU：{spuFilter}
              </span>
            </div>
            <p className="mt-1 text-[13.5px] text-[#646A73]">
              实时汇总当前筛选范围内的多条竞品拆解，自动识别跨片高频共振痛点（L2）、受众决策角色结构与 04 实拍红苗表现
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => openModeBDrawer('mode_b_strategy')}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF5E3A] px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#E84D2B]"
        >
          <Sparkles className="h-3.5 w-3.5" />
          发起同款爆款汇总策略
        </button>
      </div>

      {/* 1. 顶部 5 张 KPI 卡 */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl border border-[#ECEEF2] bg-[#FAFBFD] p-3.5">
          <div className="text-xs font-medium text-[#646A73]">收录拆解视频数</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-2xl font-extrabold text-[#1F2329]">{filteredVideos.length}</span>
            <span className="text-xs text-[#86909C]">条样片</span>
          </div>
          <div className="mt-1 text-[11px] text-[#86909C]">
            跨片 L2 共识主题 {l2TopicCount} 个
          </div>
        </div>

        <div className="rounded-xl border border-[#ECEEF2] bg-[#FAFBFD] p-3.5">
          <div className="text-xs font-medium text-[#646A73]">样本累计总播放</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-2xl font-extrabold text-[#1F2329]">
              {formatPlayCount(agg.totalPlays)}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[#86909C]">当前筛选范围合计曝光</div>
        </div>

        <div className="rounded-xl border border-[#ECEEF2] bg-[#FAFBFD] p-3.5">
          <div className="text-xs font-medium text-[#646A73]">平均互动率</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-2xl font-extrabold text-[#173F33]">
              {agg.avgEngagementPct}%
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[#86909C]">点赞+评论+收藏+转发/播放</div>
        </div>

        <button
          type="button"
          onClick={() => navigate('/rewrite/modeb')}
          className="rounded-xl border border-[#ECEEF2] bg-[#FAFBFD] p-3.5 text-left transition-colors hover:border-[#FF5E3A]/50 hover:bg-[#FFF9F7]"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#646A73]">
            <span>已沉淀 L2 联合策略</span>
            <ArrowRight className="h-3.5 w-3.5 text-[#FF5E3A]" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-2xl font-extrabold text-[#FF5E3A]">
              {filteredStrategies.length}
            </span>
            <span className="text-xs text-[#86909C]">份（06表）</span>
          </div>
          <div className="mt-1 text-[11px] text-[#86909C]">点击直达同款汇总策略库</div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/production/stats')}
          className="rounded-xl border border-[#ECEEF2] bg-[#FAFBFD] p-3.5 text-left transition-colors hover:border-rose-300 hover:bg-rose-50/40"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#646A73]">
            <span>实拍第2天爆苗数</span>
            <Flame className="h-3.5 w-3.5 text-rose-500" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-2xl font-extrabold text-rose-600">{redHitTasks.length}</span>
            <span className="text-xs text-[#86909C]">/ {filteredTasks.length} 条任务</span>
          </div>
          <div className="mt-1 text-[11px] text-[#86909C]">互动&gt;1% / CTR&gt;3% / CtoR&gt;2%</div>
        </button>
      </div>

      {/* 2. 跨片 P0 / 核心痛点共振榜 */}
      <section className="rounded-xl border border-[#ECEEF2] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F0F1F5] px-4 py-3.5">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-[#FF5E3A]" />
            <h2 className="text-[15px] font-bold text-[#1F2329]">
              跨片 P0 / 核心痛点共振榜（按印证视频数降序）
            </h2>
          </div>

          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'all', label: `全部 (${agg.p0AndPainTopics.length})` },
                { id: 'l2', label: `L2 跨片共识 (${l2TopicCount})` },
                {
                  id: 'p0',
                  label: `仅看 P0 (${agg.p0AndPainTopics.filter((x) => x.priority === 'P0').length})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPainFilter(tab.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                  painFilter === tab.id
                    ? 'bg-[#FFF2EE] font-semibold text-[#FF5E3A]'
                    : 'bg-[#F5F6F8] text-[#646A73] hover:text-[#1F2329]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {visibleTopics.length === 0 ? (
          <div className="px-4 py-10 text-center text-xs text-[#86909C]">
            当前筛选条件下暂无匹配的痛点聚类主题
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#F0F1F5] bg-[#FAFBFD] text-xs font-semibold text-[#646A73]">
                  <th className="px-4 py-2.5">共识等级</th>
                  <th className="px-3 py-2.5">优先级</th>
                  <th className="px-3 py-2.5">聚类核心痛点 / 买点主题</th>
                  <th className="px-3 py-2.5">JTBD 归因力</th>
                  <th className="px-3 py-2.5">印证视频（点击直跳）</th>
                  <th className="px-4 py-2.5">典型原声摘要</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F1F5]">
                {visibleTopics.map((topic, idx) => {
                  const isL2 = topic.videoIds.length >= 2;
                  return (
                    <tr
                      key={`${topic.priority}-${topic.topicSummary}-${idx}`}
                      className="hover:bg-[#FAFBFD]"
                    >
                      <td className="px-4 py-3 whitespace-nowrap">
                        {isL2 ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                            <CheckCircle2 className="h-3 w-3" />
                            L2 跨片共识（{topic.videoIds.length}片印证）
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700">
                            L1 单片待证
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`inline-block rounded px-2 py-0.5 text-xs font-bold ${
                            topic.priority === 'P0'
                              ? 'bg-rose-50 text-rose-600'
                              : topic.priority === 'P1'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {topic.priority}
                        </span>
                      </td>
                      <td className="px-3 py-3 font-semibold text-[#1F2329]">
                        {topic.topicSummary}
                      </td>
                      <td className="px-3 py-3 text-xs text-[#646A73]">{topic.forceType}</td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {topic.videoIds.map((vid, vIdx) => (
                            <button
                              key={vid}
                              type="button"
                              onClick={() => jumpToVideo(vid, '/analysis#sec-overview')}
                              className="inline-flex items-center gap-0.5 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-xs font-semibold text-[#173F33] transition-colors hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
                            >
                              #{topic.videoCodes[vIdx] || vid.slice(-4)}
                            </button>
                          ))}
                        </div>
                      </td>
                      <td className="max-w-[300px] px-4 py-3 text-xs text-[#4E5969]">
                        {topic.sampleQuote || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 3. 双 ECharts 柱状图：受众 5 类交易角色 + 5A 认知阶段 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-[#ECEEF2] bg-white p-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-[14px] font-bold text-[#1F2329]">
              <BarChart3 className="h-4 w-4 text-[#FF5E3A]" />
              受众 5 类交易角色分布
            </h3>
            <span className="text-xs text-[#86909C]">源自 01 表 6 列受众画像</span>
          </div>
          <EChartBox option={roleChartOption} height={250} />
        </section>

        <section className="rounded-xl border border-[#ECEEF2] bg-white p-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-[14px] font-bold text-[#1F2329]">
              <Layers className="h-4 w-4 text-[#173F33]" />
              5A 认知阶段分布
            </h3>
            <span className="text-xs text-[#86909C]">A1认知 → A4行动 / 围观转化水位</span>
          </div>
          <EChartBox option={stage5AChartOption} height={250} />
        </section>
      </div>

      {/* 4. 跨片 L1–L4 底层消费洞察精选卡 */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-[15px] font-bold text-[#1F2329]">
            <Lightbulb className="h-4 w-4 text-[#FF5E3A]" />
            跨片 L1–L4 底层消费洞察精选（{agg.deepInsightItems.length} 条）
          </h2>
          <span className="text-xs text-[#86909C]">点击视频编号直达原片「观众分析」深度表</span>
        </div>

        {agg.deepInsightItems.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#FAFBFD] py-8 text-center text-xs text-[#86909C]">
            当前筛选视频暂未包含结构化 L1–L4 底层消费洞察表
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {agg.deepInsightItems.map((item, idx) => (
              <div
                key={`${item.videoId}-${idx}`}
                className="flex flex-col justify-between rounded-xl border border-[#ECEEF2] bg-white p-4 transition-colors hover:border-[#FF5E3A]/40"
              >
                <div>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="line-clamp-1 text-[13.5px] font-bold text-[#1F2329]">
                      {item.title}
                    </span>
                    <button
                      type="button"
                      onClick={() => jumpToVideo(item.videoId, '/audience#sec-insight')}
                      className="shrink-0 rounded-md bg-[#FFF2EE] px-2 py-0.5 text-[11px] font-bold text-[#FF5E3A] hover:bg-[#FF5E3A] hover:text-white"
                    >
                      #{item.videoCode || item.videoId.slice(-4)} ↗
                    </button>
                  </div>
                  <p className="text-[12.5px] leading-relaxed text-[#4E5969]">
                    {item.summary || '（无详细动作摘要）'}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 5. 06 表最新联合策略速览卡 */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[15px] font-bold text-[#1F2329]">
            <Sparkles className="h-4 w-4 text-[#FF5E3A]" />
            06 表同款汇总策略速览（{filteredStrategies.length} 份）
          </h2>
          <button
            type="button"
            onClick={() => navigate('/rewrite/modeb')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#FF5E3A] hover:underline"
          >
            打开同款汇总策略库
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {filteredStrategies.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#E5E7EB] bg-[#FAFBFD] py-8 text-center">
            <p className="text-xs text-[#646A73]">当前筛选条件下 06 表暂无同款汇总策略记录</p>
            <button
              type="button"
              onClick={() => openModeBDrawer('mode_b_strategy')}
              className="rounded-lg bg-[#FF5E3A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#E84D2B]"
            >
              立即汇总当前样片生成首份策略
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {filteredStrategies.map((strategy) => (
              <div
                key={strategy.id}
                className="flex flex-col justify-between rounded-xl border border-[#ECEEF2] bg-[#FAFBFD] p-4"
              >
                <div>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-[#1F2329]">
                      {strategy.strategyName || '未命名产品联合策略'}
                    </h3>
                    <span className="rounded bg-[#EBF3EE] px-2 py-0.5 text-[11px] font-semibold text-[#173F33]">
                      {strategy.updatedDate || '最新'}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-2 text-xs text-[#646A73]">
                    <span>品类：{strategy.productCategory || '未分类'}</span>
                    <span>· SPU：{strategy.productSpu || '通用'}</span>
                    {strategy.linkedVideoCodes ? (
                      <span>· 覆盖视频：{strategy.linkedVideoCodes}</span>
                    ) : null}
                  </div>
                  <p className="mt-2.5 line-clamp-3 text-xs leading-relaxed text-[#4E5969]">
                    {strategy.crossSourceInsights || strategy.p0FixesSummary || '暂无策略正文'}
                  </p>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-[#ECEEF2] pt-2.5">
                  <button
                    type="button"
                    onClick={() => openModeBDrawer('mode_b_strategy')}
                    className="rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-medium text-[#1F2329] hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
                  >
                    增量追加联合分析
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/rewrite/modeb')}
                    className="inline-flex items-center gap-1 rounded-md bg-[#173F33] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#1E4F40]"
                  >
                    查看完整文档
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
