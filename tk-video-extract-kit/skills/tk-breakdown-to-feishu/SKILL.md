---
name: tk-breakdown-to-feishu
description: 团队标准作业流程（SOP · 支持 WorkBuddy / 豆包 / Antigravity 免 API Key 直接调用）：自动读取妙搭看板待拆解队列或接收任意短视频链接，调用本机提取引擎抓全部评论+5张关键帧+Whisper口播，亲眼看图按 100–103 写死列格式分析并顺序写满飞书《01 竞品爆款拆解表》《02 爆点元素资产库》《03 仿写拍摄脚本库》。
---

# TK 爆款短视频多模态 AI 拆解与飞书入表 SOP（v1.3 · WorkBuddy / 豆包 零配置版）

> **工具包绝对路径（安装时已自动写入）**：`{{KIT_ROOT}}`
> **全表写死列规范（必须先读并 100% 遵守）**：`{{KIT_ROOT}}/schemas/table_schema_spec.md`

本技能支持 **两种零 API Key 触发方式**：
- **方式 A（看板队列联动）**：当用户说「拆解看板里待拆解的视频」「巡检看板新视频」或触发定时任务时 → 先运行 `board_queue.py --prepare-pending` 自动拉取并采集所有从妙搭看板导入的待拆解视频！
- **方式 B（直接发链接）**：当用户直接发一条短视频链接并要求拆解入表时 → 直接运行 `extract_video.py` 全量采集！

---

## Step 1：确认飞书登录权限
运行 `lark-cli auth status` 确认当前电脑员工已登录飞书且具备知识库编辑权限（未登录则提示运行一次 `lark-cli auth login --recommend`）。

## Step 2：获取待拆解视频并完成全量采集 + 实看 5 张关键帧
- **若为方式 A（看板队列）**：
  1. 运行：`python3 "{{KIT_ROOT}}/scripts/board_queue.py" --prepare-pending`
  2. 脚本会自动扫描飞书 01 表中所有待拆解视频，逐条抓取真实元数据、全部评论、5 张关键帧截图、Whisper 口播，并先回填 01 表基础数据与截图附件，最后输出每条视频的 `extract_json`、`frame_paths` 和目标 `breakdown_json` 路径。
  3. 若 `pending_count` 为 0，直接汇报“当前看板没有新的待拆解视频”即可结束。
- **若为方式 B（用户直接给链接）**：
  1. 运行：`python3 "{{KIT_ROOT}}/scripts/extract_video.py" "<URL>" --frames --transcribe --lang en --out "{{KIT_ROOT}}/output/<id>"`
- **关键动作（必须用多模态读图能力实看关键帧）**：
  1. 读取 `extract_result.json` 中的播放互动数据、全部高赞评论+回复、Whisper 带秒数口播。
  2. **逐张读取 `frames/*.jpg`（5 张真实关键帧）**：核对首帧/尾帧花字是否完整、画面动作与道具、以及**声画是否一致**（禁止把口播提到但画面没拍的镜头当成已拍）。

## Step 3：严格按 `{{KIT_ROOT}}/schemas/table_schema_spec.md` 产出 `breakdown.json`（全列写死）
必须 100% 遵守以下写死规则（`sync_feishu.py` 会在入表前自动强校验，不达标会被拦截）：
1. **`summary_text`（01 表为什么能爆）**：固定两块 `【① 爆量公式拆解】` + `【② 4T 四力结论速览】`（`吸引力`/`信任力`/`诱惑力`/`行动力` 4 行，状态仅用 `✅做到了` / `⚠️做到一半` / `❌没做到`）。
2. **`skeleton_text`（01 表骨架6段拆解 · 与 100–103 一字不差）**：
   - 顶部必须固定两行：
     - `【首帧花字标题】<英文原文或实测情况> / <中文翻译>（存在时长/缺陷说明）`
     - `【原片简介+话题】<英文原文+话题> / <中文翻译>`
   - 下方必须输出 **5 列 Markdown 表**，表头严格为：
     `| 骨架段落与秒数 | 原片双语口播与画面 | 为什么爆（骨肉皮·4T优势） | 不足之处（骨肉皮·4T短板+评论反馈） | 我方拍片怎么改（文案+画面动作） |`
   - 必须固定 **6 行段名**：`①抓钩`、`②放大`、`③反转`、`④揭示`、`⑤证明`、`⑥行动`（原片缺段保留该行标 `【缺段】`；第 2 列写 `口播：EN / 中<br>画面：...`；第 5 列写 `文案：...<br>画面：...`）。
3. **`issues_text`（核心不足与必改清单）**：1–3 条编号，每条含 `【标题】` + 评论者 `@账号`/点赞依据 + `→ 下游脚本必改：<文案+镜头动作>`。
4. **`voc_audience_text` & `voc_pain_text`**（参考 `review-analyzer-voc`）：
   - `voc_audience_text`：首行 `【汇总：提取 X 类受众画像（基于实采 Y 条评论）】`，按人群 4 维+场景列明，未提及标“未提及”。
   - `voc_pain_text`：首行 `【汇总：痛点 X 条 / 痒点 X 条 / 爽点 X 条 / 转化阻碍 X 条】`，固定分 `🔴 核心痛点`、`🟡 升级痒点`、`🟢 下单爽点`、`⚠️ 转化阻碍`。
5. **`assets`（02 表 5 条爆点积木）**：名称格式 `序号-分类｜一句话看懂爆点`，枚举严守 `02` 表。
6. **`scripts`（03 表循证动态 3–9 版仿写脚本）**：
   - 标题格式 `序号-V1｜切口简称（选款）` 至 `序号-Vn｜切口简称（选款）`（按原片爆点与评论区独立痛点密度动态立项 3–9 版，无新证据即停机，绝不硬凑 6 版）；
   - 默认基于 `{{KIT_ROOT}}/schemas/team_production_profile.json` 团队实拍底座（国内公司实景样板间/商场外景 + 中国人不露脸手模脚模 + 手机拍 + 国际版 CapCut AI 配音 + 商用无版权 BGM + $20基础款/$35德训改良款赤足鞋），拍摄动作与机位用零经验小白秒懂大白话；
   - `location_and_props` 固定 4 块整片统一大搭景制片单（①中国本土化整片大搭景与去中化布景 / ②整片手机机位摆放 / ③整片必备道具清单 / ④整片BGM与声音设计）；
   - `full_storyboard` 必须输出 **5 列 Markdown 表**（中英文口播合并分行于第 4 列 `EN：...<br>中：...`）：
     `| 镜号与秒数 | 骨架段落 | 画面动作与小白机位拍法 | 中英文口播(EN≤12词/AI配音) | 屏幕花字与剪辑音效 |`
   - 固定 6 行 `①抓钩`~`⑥行动`，严禁 `cure/treat/heal/miracle/best/painfree/deforming/100%` 及 `#fyp/#viral`。

## Step 4：调用 `sync_feishu.py` 校验落表并汇报
1. 执行：
   ```bash
   python3 "{{KIT_ROOT}}/scripts/sync_feishu.py" \
     --extract-json "<extract_result.json路径>" \
     --breakdown-json "<breakdown.json路径>"
   ```
   （若 `board_queue.py --prepare-pending` 已上传 5 张关键帧，可加 `--skip-frames` 避免重复上传附件。）
2. 回报已完成拆解的视频编号、实采评论数、关键帧数，以及妙搭看板链接 `https://your-org.feishuapp.com/app/YOUR_MIAODA_APP_ID`。
