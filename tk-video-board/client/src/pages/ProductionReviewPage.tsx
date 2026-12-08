import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, BarChart3, Flame, Trophy } from 'lucide-react';
import type * as echarts from 'echarts';
import type { ScriptRecord, TaskRecord, VideoRecord } from '@shared/api.interface';
import { useWorkbench } from '@client/src/context/WorkbenchContext';
import { EChartBox } from '@client/src/components/EChartBox';
import {
  extractSpuShortCode,
  extractTaskCode,
  formatPlayCount,
  getEffectiveEngagementRate,
  isTaskRedHit,
  matchTaskToScript,
  matchTaskToSourceVideo,
} from '@client/src/utils/bitableParser';

type ReviewAxis = 'sourceVideo' | 'scriptVersion' | 'product' | 'account' | 'photographer';

const AXIS_LABELS: Record<ReviewAxis, string> = {
  sourceVideo: '按对标原爆款',
  scriptVersion: '按脚本版本(V1–Vn)',
  product: '按产品款',
  account: '按账号',
  photographer: '按负责摄影师',
};

interface EnrichedTaskItem {
  task: TaskRecord;
  code: string;
  script: ScriptRecord | null;
  sourceVideo: VideoRecord | null;
  effEng: number | null;
  hit: ReturnType<typeof isTaskRedHit>;
  hitCount: number;
  hasAnyMetric: boolean;
  photographerName: string;
  productLabel: string;
  accountLabel: string;
  sourceVideoLabel: string;
  scriptVersionLabel: string;
}

interface AggRow {
  key: string;
  count: number;
  filledCount: number;
  redCount: number;
  redRate: number;
  avgPlays: number;
  avgEng: number;
  avgCtr: number;
  avgCtor: number;
  verdict: string;
}

function getPlainDiagnosis(item: EnrichedTaskItem): {
  label: string;
  tone: 'hot' | 'warn' | 'weak' | 'pending';
} {
  if (!item.hasAnyMetric) {
    return { label: '⏳ 待回填第 2 天数据', tone: 'pending' };
  }
  if (item.hitCount >= 2 || item.hit.ctor || item.task.playCount >= 10000) {
    return { label: '🔥 优质爆苗：继续用此骨架/角度扩拍', tone: 'hot' };
  }
  if (item.hit.ctr && !item.hit.ctor) {
    return { label: '🟡 点进未下单：核查尺码说明与价格承接', tone: 'warn' };
  }
  if (item.hit.engagement && !item.hit.ctr) {
    return { label: '🟡 有互动缺点击：加强对比演示与左下角指路', tone: 'warn' };
  }
  return { label: '⚪ 前 3 秒没钩住：换开头视觉锤与首帧大字', tone: 'weak' };
}

function extractScriptVersion(task: TaskRecord, script: ScriptRecord | null): string {
  if (script?.angleType) return script.angleType;
  const m = extractTaskCode(task).match(/V(\d+)/i);
  return m ? `V${m[1]}` : '自由编排';
}

function aggregateByAxis(items: EnrichedTaskItem[], axis: ReviewAxis): AggRow[] {
  const groups = new Map<string, EnrichedTaskItem[]>();
  for (const item of items) {
    const key =
      axis === 'sourceVideo'
        ? item.sourceVideoLabel
        : axis === 'scriptVersion'
          ? item.scriptVersionLabel
          : axis === 'product'
            ? item.productLabel
            : axis === 'account'
              ? item.accountLabel
              : item.photographerName;
    const arr = groups.get(key) ?? [];
    arr.push(item);
    groups.set(key, arr);
  }

  return Array.from(groups.entries())
    .map(([key, list]) => {
      const filled = list.filter((i) => i.hasAnyMetric);
      const redCount = list.filter((i) => i.hit.any).length;
      const playsArr = list.filter((i) => i.task.playCount > 0).map((i) => i.task.playCount);
      const engArr = list
        .map((i) => i.effEng)
        .filter((v): v is number => v !== null && v > 0);
      const ctrArr = list.filter((i) => i.task.ctr > 0).map((i) => i.task.ctr);
      const ctorArr = list.filter((i) => i.task.ctor > 0).map((i) => i.task.ctor);

      const avg = (arr: number[], d = 2) =>
        arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(d)) : 0;

      const avgPlays =
        playsArr.length > 0
          ? Math.round(playsArr.reduce((a, b) => a + b, 0) / playsArr.length)
          : 0;
      const redRate = list.length > 0 ? Math.round((redCount / list.length) * 100) : 0;

      let verdict = '待补数据';
      if (filled.length > 0) {
        if (redRate >= 50 || redCount >= 2) verdict = '🏆 主力加拍';
        else if (redCount >= 1) verdict = '✅ 可继续测';
        else verdict = '⚠️ 需调开头/脚本';
      }

      return {
        key,
        count: list.length,
        filledCount: filled.length,
        redCount,
        redRate,
        avgPlays,
        avgEng: avg(engArr),
        avgCtr: avg(ctrArr),
        avgCtor: avg(ctorArr),
        verdict,
      };
    })
    .sort((a, b) => b.redRate - a.redRate || b.redCount - a.redCount || b.avgPlays - a.avgPlays);
}

export const ProductionReviewPage: React.FC = () => {
  const { dataset, filteredTasks, filteredScripts } = useWorkbench();
  const navigate = useNavigate();

  const [axis, setAxis] = useState<ReviewAxis>('sourceVideo');
  const allVideos = useMemo(() => dataset?.videos ?? [], [dataset?.videos]);

  const enrichedItems = useMemo<EnrichedTaskItem[]>(() => {
    return filteredTasks.map((t) => {
      const script = matchTaskToScript(t, filteredScripts);
      const sourceVideo = matchTaskToSourceVideo(t, allVideos, script);
      const effEng = getEffectiveEngagementRate(t);
      const hit = isTaskRedHit(t);
      const hitCount = Number(hit.engagement) + Number(hit.ctr) + Number(hit.ctor);
      const hasAnyMetric =
        t.playCount > 0 || (effEng !== null && effEng > 0) || t.ctr > 0 || t.ctor > 0;
      const photographerName =
        t.author && t.author !== '待分配' ? t.author : t.photographer || '待分配';
      const productLabel = extractSpuShortCode(t.productSpu || t.productCategory) || '未填产品';
      const accountLabel = t.publishAccount ? t.publishAccount : '未填账号';
      const sourceVideoLabel = sourceVideo
        ? `${sourceVideo.videoCode}号原片`
        : t.sourceVideoText || '未关联原片';
      const scriptVersionLabel = extractScriptVersion(t, script);

      return {
        task: t,
        code: extractTaskCode(t),
        script,
        sourceVideo,
        effEng,
        hit,
        hitCount,
        hasAnyMetric,
        photographerName,
        productLabel,
        accountLabel,
        sourceVideoLabel,
        scriptVersionLabel,
      };
    });
  }, [filteredTasks, filteredScripts, allVideos]);

  // 顶部总览 KPI
  const overview = useMemo(() => {
    const total = enrichedItems.length;
    const filled = enrichedItems.filter((i) => i.hasAnyMetric).length;
    const redRows = enrichedItems.filter((i) => i.hit.any);
    const plays = enrichedItems.filter((i) => i.task.playCount > 0).map((i) => i.task.playCount);
    const engs = enrichedItems
      .map((i) => i.effEng)
      .filter((v): v is number => v !== null && v > 0);
    const ctrs = enrichedItems.filter((i) => i.task.ctr > 0).map((i) => i.task.ctr);
    const ctors = enrichedItems.filter((i) => i.task.ctor > 0).map((i) => i.task.ctor);

    const avg = (arr: number[], digits = 2) =>
      arr.length > 0 ? (arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(digits) : '-';

    return {
      total,
      filled,
      redCount: redRows.length,
      redRate: total > 0 ? Math.round((redRows.length / total) * 100) : 0,
      avgPlays: plays.length > 0 ? Math.round(plays.reduce((a, b) => a + b, 0) / plays.length) : 0,
      maxPlays: plays.length > 0 ? Math.max(...plays) : 0,
      avgEng: avg(engs),
      avgCtr: avg(ctrs),
      avgCtor: avg(ctors),
    };
  }, [enrichedItems]);

  // 当前所选维度聚合结果
  const raceRows = useMemo(() => aggregateByAxis(enrichedItems, axis), [enrichedItems, axis]);

  // 4 维 Top 胜出速览
  const topWinners = useMemo(() => {
    const pickTop = (a: ReviewAxis) => {
      const rows = aggregateByAxis(enrichedItems, a).filter((r) => r.filledCount > 0 || r.count > 0);
      return rows[0] ?? null;
    };
    return [
      { title: '最佳对标原爆款', row: pickTop('sourceVideo') },
      { title: '最高胜率脚本版本', row: pickTop('scriptVersion') },
      { title: '最佳产品款', row: pickTop('product') },
      { title: '最佳账号 & 摄影师', row: pickTop('account'), sub: pickTop('photographer') },
    ];
  }, [enrichedItems]);

  // 标红爆苗排行榜
  const leaderboard = useMemo(() => {
    return [...enrichedItems].sort(
      (a, b) =>
        b.hitCount - a.hitCount ||
        b.task.playCount - a.task.playCount ||
        (b.task.ctor || 0) - (a.task.ctor || 0),
    );
  }, [enrichedItems]);

  // ECharts 浅色双轴柱线图
  const chartOption = useMemo<echarts.EChartsOption>(() => {
    const top = raceRows.slice(0, 10);
    return {
      tooltip: { trigger: 'axis' },
      legend: { data: ['平均播放量', '标红率(%)'], bottom: 0, textStyle: { fontSize: 11 } },
      grid: { top: 26, right: 48, bottom: 40, left: 52 },
      xAxis: {
        type: 'category',
        data: top.map((r) => r.key),
        axisLabel: { fontSize: 11, color: '#646A73' },
      },
      yAxis: [
        { type: 'value', name: '均播', axisLabel: { fontSize: 10, color: '#8F959E' } },
        {
          type: 'value',
          name: '标红率%',
          max: 100,
          axisLabel: { fontSize: 10, color: '#8F959E' },
        },
      ],
      series: [
        {
          name: '平均播放量',
          type: 'bar',
          barMaxWidth: 32,
          itemStyle: { color: '#3B82F6', borderRadius: [4, 4, 0, 0] },
          data: top.map((r) => r.avgPlays),
        },
        {
          name: '标红率(%)',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          itemStyle: { color: '#FF5E3A' },
          lineStyle: { width: 2.5 },
          data: top.map((r) => r.redRate),
        },
      ],
    };
  }, [raceRows]);

  return (
    <div className="space-y-5">
      {/* 顶部标题 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F1F5] pb-3">
        <div>
          <h2 className="flex items-center gap-2 text-[17px] font-bold text-[#1F2329]">
            <BarChart3 className="h-4 w-4 text-[#FF5E3A]" />
            仿写内容数据复盘表（全自动汇总自「仿写内容统计表」· 无需手工填表）
          </h2>
          <p className="mt-0.5 text-[13.5px] text-[#646A73]">
            直接用大白话看懂：哪条原片值得继续仿、哪个脚本版本易出爆苗、哪个产品/账号/摄影师拍得好
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/production/stats')}
          className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[13px] font-semibold text-[#1F2329] hover:border-[#FF5E3A] hover:text-[#FF5E3A]"
        >
          去统计表录入 / 修改数据
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 1. 顶部 4 张大白话汇总卡 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#ECEEF2] bg-[#FAFBFD] p-4">
          <div className="text-[13px] text-[#646A73]">仿拍总条数</div>
          <div className="mt-1.5 text-2xl font-bold text-[#1F2329] tabular-nums">
            {overview.total} <span className="text-xs font-normal text-[#8F959E]">条</span>
          </div>
          <div className="mt-1 text-xs text-[#8F959E]">
            已回填第 2 天数据 {overview.filled} 条
          </div>
        </div>

        <div className="rounded-xl border border-rose-200 bg-rose-50/45 p-4">
          <div className="text-[13px] font-semibold text-[#B3261E]">🔥 标红爆苗数 / 命中率</div>
          <div className="mt-1.5 text-2xl font-bold text-[#D93025] tabular-nums">
            {overview.redCount}{' '}
            <span className="text-sm font-semibold">（{overview.redRate}%）</span>
          </div>
          <div className="mt-1 text-xs text-[#B3261E]/80">
            互动&gt;1% / 点击&gt;3% / 转化&gt;2% 任一达标
          </div>
        </div>

        <div className="rounded-xl border border-[#ECEEF2] bg-[#FAFBFD] p-4">
          <div className="text-[13px] text-[#646A73]">平均播放量</div>
          <div className="mt-1.5 text-2xl font-bold text-[#1F2329] tabular-nums">
            {formatPlayCount(overview.avgPlays)}
          </div>
          <div className="mt-1 text-xs text-[#8F959E]">
            单条最高 {formatPlayCount(overview.maxPlays)}
          </div>
        </div>

        <div className="rounded-xl border border-[#ECEEF2] bg-[#FAFBFD] p-4">
          <div className="text-[13px] text-[#646A73]">池均互动 / 点击 / 转化</div>
          <div className="mt-1.5 text-[17px] font-bold text-[#1F2329] tabular-nums">
            {overview.avgEng}% / {overview.avgCtr}% / {overview.avgCtor}%
          </div>
          <div className="mt-1.5 text-xs text-[#8F959E]">红线基准：1% / 3% / 2%</div>
        </div>
      </div>

      {/* 2. 四维 Top 胜出速览 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {topWinners.map((w) => (
          <div
            key={w.title}
            className="flex items-start gap-2.5 rounded-xl border border-[#ECEEF2] bg-white p-3.5 text-xs"
          >
            <Trophy className="mt-0.5 h-4 w-4 shrink-0 text-[#FF5E3A]" />
            <div className="min-w-0 flex-1">
              <div className="text-[11px] text-[#8F959E]">{w.title}</div>
              {w.row ? (
                <>
                  <div className="mt-0.5 truncate font-bold text-[#1F2329]">
                    {w.row.key}
                    {w.sub ? ` · ${w.sub.key}` : ''}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#646A73]">
                    {w.row.count} 条 · 标红率{' '}
                    <strong className="text-[#FF5E3A]">{w.row.redRate}%</strong> · 均播{' '}
                    {formatPlayCount(w.row.avgPlays)}
                  </div>
                </>
              ) : (
                <div className="mt-1 text-[11px] text-slate-400">暂无数据</div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* 3. 多维赛马对比（图 + 表联动） */}
      <div className="rounded-xl border border-[#ECEEF2] bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-bold text-[#1F2329]">
            多维对比分析（看清哪类做得更好）
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(AXIS_LABELS) as ReviewAxis[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setAxis(k)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                  axis === k
                    ? 'bg-[#FF5E3A] text-white'
                    : 'border border-[#E5E7EB] bg-[#F7F8FA] text-[#646A73] hover:text-[#1F2329]'
                }`}
              >
                {AXIS_LABELS[k]}
              </button>
            ))}
          </div>
        </div>

        {raceRows.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
            <div className="xl:col-span-2">
              <EChartBox option={chartOption} height={240} />
            </div>

            <div className="overflow-x-auto rounded-lg border border-[#ECEEF2] xl:col-span-3">
              <table className="w-full border-collapse text-center text-[13px]">
                <thead className="border-b border-[#ECEEF2] bg-[#F7F8FA] text-xs font-bold text-[#646A73]">
                  <tr>
                    <th className="px-3 py-2 text-left">{AXIS_LABELS[axis].replace(/^按/, '')}</th>
                    <th className="px-2 py-2">条数</th>
                    <th className="px-2 py-2">标红爆苗</th>
                    <th className="px-2 py-2">标红率</th>
                    <th className="px-2 py-2">均播</th>
                    <th className="px-2 py-2">均互动</th>
                    <th className="px-2 py-2">均点击</th>
                    <th className="px-2 py-2">均转化</th>
                    <th className="px-2 py-2">复盘结论</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F1F5]">
                  {raceRows.map((r) => (
                    <tr key={r.key} className="hover:bg-[#FAFBFD]">
                      <td className="px-3 py-2 text-left font-bold text-[#1F2329]">{r.key}</td>
                      <td className="px-2 py-2 font-mono">{r.count}</td>
                      <td className="px-2 py-2 font-mono font-bold text-[#D93025]">
                        {r.redCount}
                      </td>
                      <td className="px-2 py-2 font-mono font-bold text-[#FF5E3A]">
                        {r.redRate}%
                      </td>
                      <td className="px-2 py-2 font-mono">{formatPlayCount(r.avgPlays)}</td>
                      <td className="px-2 py-2 font-mono">
                        {r.avgEng > 0 ? `${r.avgEng.toFixed(2)}%` : '-'}
                      </td>
                      <td className="px-2 py-2 font-mono">
                        {r.avgCtr > 0 ? `${r.avgCtr.toFixed(2)}%` : '-'}
                      </td>
                      <td className="px-2 py-2 font-mono">
                        {r.avgCtor > 0 ? `${r.avgCtor.toFixed(2)}%` : '-'}
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap text-[11px] font-semibold">
                        {r.verdict}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="py-10 text-center text-xs text-slate-400">
            统计表暂无记录，添加仿拍数据后将在此自动汇总
          </div>
        )}
      </div>

      {/* 4. 标红爆苗排行榜 + 自动大白话诊断 */}
      <div className="rounded-xl border border-[#ECEEF2] bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-[#1F2329]">
              <Flame className="h-4 w-4 text-[#D93025]" />
              单条成片排行与大白话自动诊断（点击行可跳回统计表修改）
            </h3>
            <p className="mt-0.5 text-[11px] text-[#646A73]">
              按标红指标数与播放量自动排序，不用研究术语就能直接决定下一步改哪里
            </p>
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-[#ECEEF2]">
          <table className="min-w-[920px] w-full border-collapse text-left text-[13px]">
            <thead className="border-b border-[#ECEEF2] bg-[#F7F8FA] text-xs font-bold text-[#646A73]">
              <tr>
                <th className="px-3 py-2">仿写任务编号</th>
                <th className="px-3 py-2">对标原片 / 版本</th>
                <th className="px-3 py-2">产品 / 账号 / 摄影师</th>
                <th className="px-2.5 py-2 text-center">互动率</th>
                <th className="px-2.5 py-2 text-center">播放量</th>
                <th className="px-2.5 py-2 text-center">点击率</th>
                <th className="px-2.5 py-2 text-center">转化率</th>
                <th className="px-3 py-2">自动大白话诊断与下一步</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F1F5]">
              {leaderboard.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    暂无仿拍成片记录
                  </td>
                </tr>
              ) : (
                leaderboard.map((item) => {
                  const diag = getPlainDiagnosis(item);
                  const badgeStyle =
                    diag.tone === 'hot'
                      ? 'bg-rose-50 text-[#D93025] border-rose-200'
                      : diag.tone === 'warn'
                        ? 'bg-amber-50 text-amber-900 border-amber-200'
                        : diag.tone === 'weak'
                          ? 'bg-slate-100 text-slate-700 border-slate-200'
                          : 'bg-[#FAFBFD] text-slate-500 border-[#ECEEF2]';

                  return (
                    <tr
                      key={item.task.id}
                      onClick={() => navigate(`/production/stats?task=${item.task.id}`)}
                      className="cursor-pointer transition-colors hover:bg-[#FFF8F5]"
                    >
                      <td className="px-3 py-2.5 font-bold text-[#1F2329] whitespace-nowrap">
                        {item.code}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-[#646A73]">
                        {item.sourceVideoLabel} · {item.scriptVersionLabel}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-[#646A73]">
                        {item.productLabel} / {item.accountLabel} / {item.photographerName}
                      </td>
                      <td
                        className={`px-2.5 py-2.5 text-center font-mono ${
                          item.hit.engagement ? 'font-bold text-[#D93025]' : ''
                        }`}
                      >
                        {item.effEng !== null ? `${item.effEng.toFixed(2)}%` : '/'}
                      </td>
                      <td className="px-2.5 py-2.5 text-center font-mono font-semibold">
                        {item.task.playCount > 0 ? item.task.playCount.toLocaleString('en-US') : '/'}
                      </td>
                      <td
                        className={`px-2.5 py-2.5 text-center font-mono ${
                          item.hit.ctr ? 'font-bold text-[#D93025]' : ''
                        }`}
                      >
                        {item.task.ctr > 0 ? `${item.task.ctr.toFixed(2)}%` : '/'}
                      </td>
                      <td
                        className={`px-2.5 py-2.5 text-center font-mono ${
                          item.hit.ctor ? 'font-bold text-[#D93025]' : ''
                        }`}
                      >
                        {item.task.ctor > 0 ? `${item.task.ctor.toFixed(2)}%` : '/'}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badgeStyle}`}
                        >
                          {diag.label}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};