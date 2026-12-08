---
name: map-guide
description: "Build map and geospatial visualizations in React apps. Defaults to ECharts geo/map; uses generated SVG paths for map-first dashboards; AMap only for POI, traffic, or geocoding. Use when the task involves world/China maps, province drill-down, choropleth, heatmaps, or point distribution. 触发词：地图, map, 世界地图, 中国地图, 分省地图, 地理可视化, choropleth, ECharts 地图, SVG 地图, 高德。"
steering: true
steering-topic: map_visualization
match-template-name: nestjs-react-fullstack
---

# 地图与地理可视化

地图需求先选型，再写代码。两条默认路线：

- **路线 A：ECharts geo/map** —— 简单统计着色、快速出图。
- **路线 B：SVG path 管线** —— 地图是页面主角，或需要自定义缺失底纹/图例/口径说明、小区域点击、较大 GeoJSON。

## 选型

1. 需要 POI、逆地理、路线、实时路况、车辆轨迹？→ 高德（见「fallback：高德」）。
2. 地图是页面主角，或需要自定义缺失底纹/图例/口径说明/小区域点击，或 GeoJSON 较大？→ 路线 B。
3. 其他统计着色、分省/分国、区域下钻、热力/点位 → 路线 A；涉及个人数据时先按「数据边界」聚合/脱敏。

开发/内部默认不引三方地图 SDK；对外发布见「场景优先级」。

## 场景优先级

- **开发/内部看板**：路线 A/B 自绘均可，可用 `china-geojson` / Natural Earth。
- **对外发布（生产域名、对外分享链接）**：中国地图必须走标准地图服务（静态）或持牌互联网地图服务 JS API（交互）；此时「默认不引三方 SDK」不适用，高德/百度/腾讯/天地图仅用于合规底图渲染；自绘/改色/缩放/裁切需送审。
- 高德 fallback 只负责 POI/路况/轨迹；对外底图合规是另一条独立规则，两者不冲突。

## 路线 A：ECharts geo/map

### 注册地图

```tsx
import * as echarts from 'echarts';
import ReactECharts from 'echarts-for-react';
import chinaGeo from 'china-geojson/src/geojson/china.json';

// 模块级注册一次，不要放在 render 里
echarts.registerMap('china', chinaGeo as never);
```

- `series.type: 'map'` 前必须 `registerMap`，否则地图空白；ECharts 不内置世界/中国地图数据。
- 中国：`npm install china-geojson`，用 `china-geojson/src/geojson/china.json`。浏览器代码**不要**从包根 `import { China }`，根入口会打包全部省级数据（约 2MB minified）。
- 世界：`npm install world-atlas topojson-client`，构建期转 GeoJSON；或使用团队已有底图。
- 例外：DataV `100000_full`、Natural Earth 这类无 npm 包的构建期资产，允许下载一次并提交到 `scripts/geo/`；禁止运行时 fetch 和下载后不提交。
- 自备 GeoJSON 必须入库：`git add client/src/data/china.geo.json`，并用 `git ls-files` 确认已跟踪。
- 完成前自检：底图包含台湾/香港/澳门/南海诸岛；第三方底图要在交付说明提醒合规边界。

### 数据源与边界口径

| 地图 | 开发/内部可用 | 对外发布 |
|---|---|---|
| 世界 | Natural Earth 50m | 标准地图服务（静态）或持牌互联网地图服务 JS API（交互）；完整表示中国疆域 |
| 中国 | `china-geojson` / DataV `100000_full` | 标准地图服务或持牌互联网地图服务；必须有审图号 |

- 底图来源可追溯：交付说明和页面（图例/页脚）写明数据源与版本；对外写标准地图服务/持牌服务及审图号。
- 其余对外合规硬约束见「合规（对外发布硬约束）」。

### 常用配置

```tsx
const option = {
  tooltip: { trigger: 'item', formatter: (p) => `${p.name}：${p.value ?? '—'}` },
  visualMap: { min: 0, max: 10000, inRange: { color: ['#e0f2fe', '#0b4f9e'] }, text: ['高', '低'] },
  geo: { map: 'china', roam: true, itemStyle: { areaColor: '#0f1b2d', borderColor: '#334155' } },
  series: [
    { type: 'map', map: 'china', data: rows },
    { type: 'scatter', coordinateSystem: 'geo', data: points },
  ],
};
```

- 颜色只用 hex；`roam: true` 提供缩放/拖拽；下钻监听 `click`，`registerMap` 子区域后更新 `map`。
- 缺失值在 formatter 统一转 `'—'`。

### 性能

- GeoJSON 按需加载/分包；`registerMap` 只执行一次；大量点位用 `large: true` / `progressive`。

## 路线 B：SVG path 管线（地图是主角）

### 数据管线

- 原始 GeoJSON 放 `scripts/geo/` 并提交：世界 Natural Earth 50m，中国 DataV `100000_full`；这些只适合内部，对外换标准底图。
- 也可用 `china-geojson` 生成 paths，需做字段映射：
  - `properties.id` 是 2 位省码 → 6 位 adcode（`62` → `620000`）。
  - 港澳 `id` 在 feature 顶层（81/82），同样加 `0000` 得 810000/820000。
  - 南海诸岛 `properties.id` 为空，不参与省份绑定；九段线 feature 名是「南海诸岛」，不是 `100000_JD`。
- 业务数据按 6 位 adcode 绑定时，路线 B 优先 DataV。
- `scripts/generate-map-paths.mjs` 生成 `client/src/data/worldPaths.ts` / `chinaPaths.ts`：等距圆柱投影、RDP 简化、名称规范化。
- 产物标「自动生成，禁止手改」；重新生成命令写进 `AGENTS.md`；体积参考 569K/2.9M → 129K/133K。

### Key / name 约定

- 中国图：key = `adcode`（number），name = 省级简称，业务数据必须一致。
- 世界图：key = `ISO_N3`（回退 `ISO_A3_EH` / slug），name = Natural Earth 原名。
- 九段线 → `CHINA_BORDER_LINES`，不作为省份：DataV 用 `100000_JD`；`china-geojson` 用 `name === '南海诸岛'`（含九段线/内嵌框/岛礁）。

### 渲染

- `<svg viewBox>` + 每个区域一个 `<path d>`；不要用 ECharts 默认色板。
- 缺失区域用斜线底纹 `url(#map-empty-hatch)` + 虚线描边。
- 小区域用 `pathBBox` 算包围盒，小于阈值（如 6px）时额外画圆点，保证港澳可 hover/点击。
- hover/图例/缩放拖拽自写；缩放 1–5x 并 clamp；九段线用 `pointer-events: none` 独立 `<g>`。

### 合规（对外发布硬约束）

- 中国地图必须包含台湾、香港、澳门、南海诸岛（含九段线）。
- **无审图号底图只能用于开发/内部**；对外发布必须换带审图号的标准底图；「示意，不作为国界依据」只是辅助说明，不能替代送审。
- **世界地图同样受边界约束**：完整表示中国疆域，台湾/港澳按国家规定；对外不得直接用 Natural Earth。
- 对外合规路径：标准地图服务（`bzdt.ch.mnr.gov.cn`，静态）或持牌互联网地图服务 JS API（高德/百度/腾讯/天地图，交互，审图号由服务方展示）；不要用其瓦片自行拼接或叠加自绘国界；自绘/改色/缩放/裁切需送审。
- 仅内部看板/开发调试环境、不向社会公开，不受审核约束；部署在境外不构成规避，Mapbox/Google/OpenStreetMap 等境外服务不能作为合规替代。
- 原始 GeoJSON 和生成脚本必须提交；第三方底图使用前核实 license / 再分发授权，并在交付说明提醒用户合规边界。

## fallback：高德

> 这里是能力 fallback；对外底图合规见「场景优先级」，两者不冲突。

用于 POI、逆地理、路线、实时路况、车辆轨迹。

- 依赖 `@amap/amap-jsapi-loader`，React 可用 `@amap/amap-react`。
- Key 走构建变量/环境变量 + 域名白名单；SDK 失败要有静态占位降级；容器要有明确高度。

## 缺失数据（两条路线通用）

- 缺失值 `null` → 「—」，禁止用 0；地图轮廓仍要画，缺失区域用底纹/灰态。
- Tooltip 写「暂无数据（报告未披露）」；图例单独给缺失色块。
- 口径说明写清覆盖 X/Y、缺失名单、总量/KPI/排行只统计有数据区域。
- 台湾/香港/澳门做 focus missing，缺失时在口径说明和 tooltip 点名；排行过滤 `null`。

## 空态 / 加载 / 错误

- 加载用 Skeleton 同构骨架；失败给「重新加载」；数据未接入时整页提示「当前全部区域为暂无数据」，不伪造数据。

## 数据边界

- 多人共享、长期累积 → 服务端 DB + API，禁止前端 mock；单页演示才允许内嵌示例数据。
- 热力/点位涉及个人数据：聚合到行政区或网格，设最小样本阈值；前端不下发可定位到个体的精确经纬度，敏感字段脱敏。

## 视觉

- 地图填充色阶是视觉主角，用 5 档 CSS 变量（如 `--map-scale-1..5`），不要用默认色板。
- 缺失底纹与有数据区域明显区分；颜色只用主题变量或 hex，数字用等宽字体。

## 反模式

| 反模式 | 正确做法 |
|---|---|
| 用 `type: 'map'` 没 `registerMap` | 先注册 |
| curl 下载 GeoJSON 后不提交 | 用 `china-geojson` npm 包，或下载后 `git add` |
| 运行时 fetch GeoJSON | 构建期落盘 |
| 九段线当省份 | 单独 `CHINA_BORDER_LINES` |
| 只画大陆 31 省 / 无审图号底图对外 | 用标准地图服务或持牌地图服务 |
| 世界地图直接用 Natural Earth 对外 | 对外换标准底图 |
| 热力/点位下发精确个人坐标 | 聚合到行政区/网格 + 最小样本阈值 |
| 缺失值填 0 | `null` → 「—」 |
| 小区域没有点击区 | `pathBBox` + 圆点 |
| 地图是主角却用默认色板 | 自定义色阶 + 缺失底纹 |

## 验收清单

- [ ] 地图能正常渲染，不是空白
- [ ] 原始 GeoJSON 已提交，生成脚本可复现
- [ ] 中国地图包含台湾/香港/澳门/南海诸岛
- [ ] 对外发布使用标准地图服务或持牌地图服务，无审图号底图未出现在对外环境
- [ ] 热力/点位数据已聚合/脱敏，未下发可定位到个体的坐标
- [ ] 九段线单独渲染，不参与数据绑定
- [ ] 缺失值显示「—」，有底纹/图例/口径说明，台湾/港澳被点名
- [ ] 小区域（港澳）可 hover/点击
- [ ] 加载 Skeleton、失败重试、空态说明齐全
- [ ] 没有硬编码 Key
- [ ] （辅助）已向用户说明第三方底图的合规边界（审图号/对外发布）
