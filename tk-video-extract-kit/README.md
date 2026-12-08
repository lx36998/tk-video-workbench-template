# TK 爆款短视频多模态拆解工作台工具包（v1.3 · WorkBuddy / 豆包 零 API Key 看板联动版）

> **v1.3 核心亮点（专为不想配 API Key 的团队打造）**：
> 1. **自动识别本机 WorkBuddy 与 豆包 客户端，零配置自动注入技能**：解压后双击一次，向导自动把 3 套完整技能 + 全列写死规范 + 当前解压路径安装进本机 **WorkBuddy（`~/.workbuddy/skills`）** 和 **豆包（`~/Doubao/skills` + Agent 模式技能目录）**，**全程免 API Key**！
> 2. **打通「妙搭看板导入 → 本机多模态 AI 自动拆解写满 01/02/03 表」闭环**：
>    - 同事在[妙搭实时工作台](https://your-org.feishuapp.com/app/YOUR_MIAODA_APP_ID)点击 **`+ 收录新视频`** → 点击 **`📥 入队本机多模态 AI（WorkBuddy / 豆包）`**；
>    - 本机通过 **WorkBuddy 定时自动巡检**（最省心，完全无人值守）或双击向导开启 **`[1] 看板队列监听`**，自动抓取真实播放互动 + 全部评论 + 5 张关键帧截图 + Whisper 口播，并调用本机 **WorkBuddy / 豆包** 亲眼看图按 100–103 写死格式写满 01+02+03 三张表！
> 3. **全表每列写死强校验**：内置 `schemas/table_schema_spec.md` 与 `sync_feishu.py` 校验器，严格锁死 01 表 5 列骨架表头 + 6 段名与 03 表 6 列分镜表头，彻底杜绝格式跑偏。

---

## 新电脑 3 步零配置上手（每台电脑仅首次需做 1 次）

### 第 1 步：解压并双击一次（自动注入 WorkBuddy / 豆包 技能 + 飞书扫码）
1. 将本压缩包解压到固定文件夹（如桌面或文档目录，后续勿随意挪动位置）。
2. **Mac 双击 `双击运行-Mac.command`**，**Windows 双击 `双击运行-Windows.bat`**。
3. 向导会**自动完成 2 件事**：
   - 自动探测本机已安装的 **WorkBuddy** / **豆包**（以及 Antigravity / Cursor / Claude 等），**自动写入 3 套完整技能与当前文件夹路径**（零手动配置！）。
   - 如本机未登录飞书 CLI，自动弹出 `lark-cli auth login --recommend` 引导同事用**本人飞书扫码 1 次**（确认知识库《gemini》可编辑权限，以后永久记住）。

### 第 2 步：选一种日常顺手的「看板 → WorkBuddy / 豆包」联动方式（全程免 API Key）

#### ⭐ 推荐用法 A：WorkBuddy 定时自动巡检（真正全自动 · 看板点导入后不用管）
1. 在 **WorkBuddy 客户端** 里新建一个定时任务（例如每 5 分钟执行一次），任务提示词粘贴这 1 句话：
   > `使用 tk-breakdown-to-feishu 技能，运行看板待拆解队列巡检，自动抓取并看图拆解所有待拆解的新视频写入飞书 01/02/03 表；若没有待拆解视频则直接结束。`
2. 以后任何同事在[妙搭看板](https://your-org.feishuapp.com/app/YOUR_MIAODA_APP_ID)粘贴视频链接点击 **「📥 入队本机多模态 AI」**，WorkBuddy 几分钟内就会用它自己的多模态模型**自动抓评论 + 抽 5 帧 + 亲眼看图 + 写满 01/02/03 三表**！

#### ⭐ 推荐用法 B：WorkBuddy / 豆包 一键接力（随时点、随时拆）
1. 在[妙搭看板](https://your-org.feishuapp.com/app/YOUR_MIAODA_APP_ID)粘贴链接 → 点 **「📥 入队本机多模态 AI」** → 点 **「📋 复制口令」**。
2. 打开 **WorkBuddy** 或 **豆包客户端（Agent 模式）**，粘贴发送（也可以直接双击本工具包选 `[1] 开启看板队列监听`，本机会自动完成抽帧和抓评论并把完整多模态指令复制好、自动弹出 WorkBuddy / 豆包，你按 `⌘V / Ctrl+V + 回车` 即可）。

#### 备用用法 C：无需看板，直接把链接发给 WorkBuddy / 豆包
直接在 WorkBuddy 或 豆包 对话框发：
> `用 tk-breakdown-to-feishu 技能拆解这条视频并写入飞书表格：https://www.tiktok.com/...`

---

## 目录结构

```text
tk-video-extract-kit/
├── 双击运行-Mac.command          # ⭐ macOS 同事双击启动（自动识别 WorkBuddy/豆包 + 监听看板）
├── 双击运行-Windows.bat          # ⭐ Windows 同事双击启动
├── config.json                   # 已预配飞书 Base 与 4 表 ID、看板入口（不含个人密钥）
├── schemas/
│   └── table_schema_spec.md      # ⭐ 01/02/03/04 全表每列写死输出规范
├── scripts/
│   ├── wizard.py                 # 交互式向导（自动注入技能 + 看板监听 + 单条拆解）
│   ├── board_queue.py            # ⭐ 看板待拆解队列联动引擎（--list-pending / --prepare-pending / --watch）
│   ├── extract_video.py          # 全平台采集引擎：元数据 + 全部评论+回复 + 5关键帧 + Whisper口播
│   ├── ai_analyzer.py            # WorkBuddy/豆包/本地AI自动识别器（亦可选兼容 .env 视觉 API）
│   └── sync_feishu.py            # 飞书多维表格顺序写入器（含 100–103 写死表头强校验）
├── skills/                       # 自动注入到 WorkBuddy / 豆包 的 3 套完整技能
└── .env.example                  # 可选：若未来想配视觉 API Key 无人值守后台跑，可参考此模板
```

## 关联线上入口
- **妙搭实时工作台**：https://your-org.feishuapp.com/app/YOUR_MIAODA_APP_ID
- **知识库使用说明**：https://your-org.feishu.cn/wiki/YOUR_WIKI_DOC_TOKEN
- **飞书多维表格原表**：https://your-org.feishu.cn/base/YOUR_FEISHU_BASE_TOKEN
