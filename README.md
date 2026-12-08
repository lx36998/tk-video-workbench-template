# TikTok 短视频拆解与仿写工作台（开源复刻包）

本仓库为 **TikTok 短视频爆款拆解、消费者洞察、痛点裂变、脚本仿写、飞书多维表格与妙搭看板** 的完整可复刻模板（已脱敏，不含任何个人账号、密钥或业务数据）。

---

## 一、仓库包含什么

| 目录 | 说明 |
| :--- | :--- |
| `skills/` | **5 套核心工作台技能**：<br>1. `multi-platform-video-extract`（多平台无水印视频/评论/关键帧/Whisper 提取）<br>2. `tk-breakdown-to-feishu`（拆解入库到飞书 01/02/03 表）<br>3. `tk-voc-consumer-insight`（VOC 消费者洞察与受众分析）<br>4. `tk-painpoint-fission`（核心痛点多维裂变）<br>5. `tk-voc-insight-fission`（洞察与裂变融合引擎） |
| `tk-video-extract-kit/` | **本地提取引擎与自动化脚本**：<br>- `scripts/setup_feishu_tables.py`：一键创建 6 张飞书多维表格 + 双向关联 + 回写看板 schema 与 `config.json`<br>- `scripts/ai_analyzer.py` / `batch_runner.py` / `feishu_writer.py`：视频提取、多模态拆解与飞书写入<br>- `schemas/`：飞书多维表格字段规范 |
| `tk-video-board/` | **妙搭飞书工作台前后端源码**：<br>- `client/`：React + Vite 看板前端（竞品拆解、爆点资产、仿写脚本、派单拍剪、AI 生视频、数据统计）<br>- `server/`：NestJS 后端与 `capabilities/tk_bitable_*.json`（6 张飞书多维表格映射） |

---

## 二、6 张飞书多维表格清单（一键自动创建）

运行一键初始化脚本后，会在你的飞书空间自动创建以下 **6 张关联多维表格**：

1. **`01 竞品爆款拆解表`**：收录原片链接、播放互动、关键帧截图、骨肉皮×4T总评、受众洞察、VOC 转化洞察、多维裂变。
2. **`02 爆点元素资产库`**：沉淀前 3 秒钩子、痛点金句、S 级视觉证明镜头、高转化 CTA 与可复用模板。
3. **`03 仿写拍摄脚本库`**：输出 6 段式完整分镜脚本、首帧花字、发布简介话题、场地机位清单。
4. **`04 仿写内容统计表`**：派单拍剪任务流转、成片发布链接、第 2 天播放/互动率/CTR/CtoR 复盘。
5. **`06 同款爆款汇总策略与达人Brief库`**：同款多源联合策略、P0 必改卡单、对外达人 Brief 与禁词卡。
6. **`07 AI生视频成品库`**：脚本转逐镜 Prompt、模型预估花费、试片与成品下载预览。

---

## 三、5 分钟快速复刻步骤

### 第 1 步：准备基础环境
- **Python 3.10+**、**Node.js 18+**、**ffmpeg**、**yt-dlp**
- 安装并登录飞书官方 CLI：**`lark-cli`**
  ```bash
  # 登录你的飞书账号（确保有创建多维表格权限）
  lark-cli auth login
  ```

### 第 2 步：克隆仓库并安装 Python 依赖
```bash
git clone <本仓库地址>
cd tk-video-workbench-template
pip install -r tk-video-extract-kit/requirements.txt
```

### 第 3 步：一键创建 6 张飞书多维表格 & 安装 5 套技能
```bash
python3 tk-video-extract-kit/scripts/setup_feishu_tables.py --install-skills
```
该脚本会自动完成：
1. 在你的飞书新建一个多维表格 Base（也可加 `--base-token <已有BaseToken>` 复用到现有 Base）；
2. 创建全部 6 张表及 80+ 字段、单选/多选枚举值、表间双向关联；
3. 自动生成 `tk-video-extract-kit/config.json`；
4. 自动把新建的 `appToken` / `tableID` / `field.id` 同步更新到 `tk-video-board/server/capabilities/tk_bitable_*.json`；
5. 将 `skills/` 下的 5 套核心技能安装到本机 `~/.agents/skills` 与 `~/.gemini/skills`。

### 第 4 步：配置环境变量
```bash
cp tk-video-extract-kit/.env.example tk-video-extract-kit/.env
```
打开 `tk-video-extract-kit/.env`，填入你的火山引擎方舟 `ARK_API_KEY`（或其他多模态模型密钥）。

### 第 5 步：启动妙搭工作台（本地或部署到飞书妙搭）
```bash
cd tk-video-board
npm install
npm run dev
```
如需导入到飞书妙搭平台，使用 `tk-video-board/` 源码配合更新后的 `server/capabilities/tk_bitable_*.json` 绑定你新建的 6 张飞书多维表格即可。

---

## 四、使用说明
- **单条视频拆解入库**：在看板点击「+ 收录新视频」，或直接让本机 Agent 调用 `tk-breakdown-to-feishu` 技能传入 TikTok/YouTube/抖音/小红书链接。
- **单条/批量脚本提取**：运行 `python3 tk-video-extract-kit/scripts/ai_analyzer.py --help` 查看 CLI 参数。
