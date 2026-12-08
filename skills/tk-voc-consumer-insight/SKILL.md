---
name: tk-voc-consumer-insight
description: Evidence-based Consumer Insight and VOC Persona engine (v2.0). Grounded in Ehrenberg-Bass Category Entry Points (CEPs), Christensen & Moesta JTBD Four Forces (Push/Pull/Anxiety/Habit), 5A readiness stages, Griffin & Hauser VOC prioritization (P0-P2), Hu-Pavlou-Zhang J-shaped bias correction ([But混合评]), and 5-source Triangulation (S1-S5) across two modes: fast Single-Video Proto-Radar (6-col Audience + 5-col VOC + 4-col L1-L4 Insights for Feishu Bitable) and Cross-Source Triangulated Bank. Enforces zero demographic guessing, strict 5-role boundaries, bilingual quote attribution 【[N赞]:EN;ZH】, and deterministic script validation.
license: MIT
---

# TK 短视频受众洞察与底层消费科学引擎（v2.0）

以实证营销科学与行为决策理论重构受众画像与 VOC 洞察：**不为了表格好看而脑补年龄/性别或编造花哨角色名，不把单视频路人吐槽当成全品类真理**，用严谨分列与可核验引文直接驱动短视频前 3 秒钩子、痛点对比、选品改款与跨源补证。

---

## 一、五条科学底线（全流程强制遵守）

1. **零编造与不脑补铁律（Zero Stereotyping）**：
   - 性别/年龄仅在评论自述或账号公开简介明确出现时记录；未自述一律写 `性别/年龄：未自述（不推测）`，**严禁**根据“护士/买菜/换过膝关节”脑补“女性为主”或“中老年”。
   - 外显情绪仅记录原声中可见的情绪词/感叹号/emoji；无则写 `理性问询（未显露明显情绪）`，严禁心理读心术。
   - 旧替代/对比方案仅当原声或原片明确提到时标 **`[实证]`**；未提到则诚实写 **`原声未提及（待补采 S2/S4）`**，严禁编造对比对象。
2. **互斥 5 标准交易角色 + 同人合并**：
   - 只能使用 5 个互斥标准角色：`自用买单者` / `代买决策者` / `仅使用者` / `外部影响者` / `围观吐槽者`（严禁发明“一线职业同侪验证者”等修饰花名）。
   - **同一类人的不同使用场景不拆成两行人群**（如同一位用户“12h 轮班不穿、日常跑腿超爱”，归为同一群体并列明双 CEP）。
3. **双语原声溯源与脱敏**：
   - 凡引用评论或原片口播，一律写 **`【[N赞]:英文原文;中文翻译】`** 或 **`【[原片口播]:英文原文;中文翻译】`**（英文半角冒号 `:` 与分号 `;`，严禁嵌套方括号或 `|`），优先提取既夸又骂的 **`[But混合评]`**；在飞书写入模式（`feishu-dual-col`）中正文省略 `@账号` 与 `f_XX.jpg`。
4. **双模式自觉切换 + L1–L4 信度分级**：
   - 单视频样本天生受 **J 型极化分布偏差** 与 **路人围观偏差** 影响，结论统一标 `L1 单视频线索` 并附 `待验证假设`；跨多视频、Amazon 已购评价、搜索词、垂类社区或经营数据交叉印证后，才可升格为 `L2` / `L3` / `L4`。
5. **跨境合规红线**：
   - 健康相关需求（如足底筋膜炎、关节置换）仅作受众现状信号记录，严禁承诺疗效；全输出严禁出现 `cure/treat/heal/miracle/best/painfree/pain-free/deforming/deform/100%/#fyp/#viral`。

---

## 二、按需加载参考手册

- **底层 22 维信号 + CEP + 5 大角色 + 5A + JTBD 定义**：读取 `references/tag-taxonomy-22d.md`
- **S1–S5 五大信源路由、J 型偏差纠偏与跨信源冲突对账规范**：读取 `references/multi-source-triangulation.md`
- **8 道质量门、防脑补清单与伪洞察黑名单**：读取 `references/insight-quality-gates.md`
- **模式 A（飞书 6+5+4 列模板）与模式 B（跨源总库模板）完整示范**：读取 `references/output-templates-and-examples.md`

---

## 三、双模式工作流（Mode A vs Mode B）

### 1. 判断本次运行模式
- **模式 A｜单视频快拆（`proto-radar` / `feishu-dual-col`，默认）**：输入为单条爆款视频及评论，输出定位为**原型假设雷达（L1）**，聚焦找清可验证 CEP、5 角色边界、`[But混合评]`、`P0` 必改卡点与最小补证方向。
- **模式 B｜跨源品类总库（`triangulated-bank`）**：输入覆盖 **≥2 类独立信源**（如多条视频评论 S1 + Amazon/TK Shop 已购中差评与 Q&A S2 + 搜索下拉词 S3 + Reddit/知乎社区贴 S4 + 客服/退货/投流数据 S5），输出高信度 `L2/L3/L4` 总库并强制增加 **「⚖️ 跨信源冲突对账表」**。

---

## 四、写死 6+5+4 原子结构（模式 A 飞书双列规范）

### 表 1：受众画像洞察（6 列原子表 · 每列只回答一个正交决策问题）

首行固定：`【汇总：提取 X 类受众画像（模式：单视频快拆·L1原型雷达｜基于实采 Y 条评论）】`

`| 人群与交易角色 | 实证特征（有据才记） | 触发情境(CEP)与外显情绪 | 5A认知阶段 | 旧替代/对比方案 | 核心原声证据 |`
- **第 1 列**：`人群简称` + `角色：<自用买单者/代买决策者/仅使用者/外部影响者/围观吐槽者>`
- **第 2 列**：仅列评论/账号中可核验的 `职业/身体/尺码/品类经验`；无性别年龄自述必写 `性别/年龄：未自述（不推测）`
- **第 3 列**：`CEP：<何时何地/发生什么具体触发事件><br>情绪：<显性情绪词/表情或理性问询>`
- **第 4 列**：`A1 沉睡痛点` / `A2 兴趣探索` / `A3 比价卡单` / `A4 已购分化`（或 `已购留用` / `重度复购` / `已购退货`）/ `围观未买`
- **第 5 列**：**`[实证]`** `<明确提到的旧品/竞品/心理参照>` 或 **`原声未提及（待补采 S2/S4）`**
- **第 6 列**：`独立X条 / 累计Y赞` + `<br>` + 若含 `≥2` 条引文须以 `• ` 逐条换行分段（`<br>• **`[But混合评]`** 【[N赞]:英文原文;中文翻译】`）

末尾固定附：`🧭 **样本边界提示**：...`

### 表 2：VOC 四力与优先级转化表（5 列）

首行固定：`【汇总：痛点 X 条 / 痒点 X 条 / 爽点 X 条 / 转化阻碍 X 条（含 [But混合评] Z 条｜P0 必改 W 条）】`

`| 信号与JTBD力 | 优先级与声量 | 核心诉求/摩擦详述 | 真实原声依据（双语/But评） | 转化触发/流失机制 |`
- **第 1 列严格 5 枚举**：`🔴 痛点 · 推力(Push)` / `🟡 痒点 · 拉力(Pull)` / `🟢 爽点 · 验证(Proof)` / `⚠️ 阻碍 · 焦虑(Anxiety)` / `⚠️ 阻碍 · 旧习惯(Habit)`
- **第 2 列**：`P0 必改卡单` / `P1 提效加分` / `P2 围观噪音` + `<br>独立X条 / 累计Y赞`
- **第 4 列**：优先包含 `[But混合评]` + `【[N赞]:英文原文;中文翻译】` / `【[原片口播]:英文原文;中文翻译】`（**同格 ≥2 条引文必须用 `<br>• ` 逐条分行**，严禁连写成一整段）

### 表 3：`💡 **底层消费洞察（现象 → 关键推导 → 洞察结论）**`（4 列）

`| 洞察主题与证据等级 | 矛盾行为现象（双语引文） | 关键推导（推翻浅归因） | 底层洞察结论与最小补证 |`
- **第 1 列**：`<洞察短标题><br>等级：<L1 单视频线索 | L2 多视频共识 | L3 已购评价验证 | L4 经营结果验证>`
- **第 2 列**：具体可观察行为对比与矛盾，附 `【[N赞]:英文原文;中文翻译】`
- **第 3 列**：拆穿表面归因错在哪里 / 漏掉什么反例
- **第 4 列**：朴实锐利判断句（删掉“渴望/追求/情绪价值/松弛感”仍成立）；若为 `L1` 必须显式标 `待验证假设` 并写明去 `S2/S3/S4/S5` 哪一源补证。

---

## 五、确定性脚本强校验（终稿前必跑）

```bash
python3 scripts/validate_voc_output.py --mode feishu-dual-col --input path/to/voc_output.md
# 跨源总库模式使用：
python3 scripts/validate_voc_output.py --mode triangulated-bank --input path/to/bank_output.md
```

脚本会拦截违禁词、缺失表头/列数错位、非法角色花名、缺失 P0–P2 / L1–L4、格式错误的 `【[N赞]:EN;ZH】` 引文、`@账号` 泄漏及伪洞察抽象词。
