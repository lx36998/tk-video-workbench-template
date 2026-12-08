---
name: multi-platform-video-extract
description: 跨平台公开短视频全量信息提取技能：支持 TikTok、YouTube、抖音、Instagram、Pinterest、小红书，提取基础元数据、互动数据、全部评论（顶级+回复）、无水印视频下载、ffmpeg 关键帧与 Whisper 口播转录，严格零编造与双语对照。
---

# 多平台公开短视频全量提取技能（跨电脑通用版）

> 解压并安装本工具包后，任意电脑只要能执行本地命令即可直接运行，不依赖特定个人环境或私有网关。

## 一、核心原则（零编造红线）

1. **只提取公开可见内容**：严禁绕过登录墙、付费墙、验证码或私密账号权限，不读取或窃取用户浏览器 Cookie。
2. **如实标注数据边界**：拿不到的字段一律标明 `未获取：<具体原因>`（例如 TikTok 粉丝数公开 API 不返回、YouTube 评论需官方 Data API Key），绝不猜填或编造评论。
3. **双语对照与快照日期**：所有英文口播、简介、字幕、高赞评论必须附中文翻译（专有名词与 `@账号` 保留原文）；播放/赞/评/藏/转须标明快照日期；评论需记录平台 `total`、实采顶级数、回复数与差值。

## 二、各平台实测提取路线（全部集成在 `scripts/extract_video.py`）

1. **TikTok（最完整支持）**：
   - **元数据与无水印下载直链**：依次尝试 ① `POST https://www.tikwm.com/api/`（表单传 `url` + 完整 Chrome `User-Agent`/`Origin`/`Referer`）→ ② `GET https://www.tikwm.com/api/?url=` → ③ 官方 `https://www.tiktok.com/oembed?url=` 兜底。
   - **全部评论（顶级 + 回复）**：
     - 优先直连 `https://www.tiktok.com/api/comment/list/`（50 条/页翻页到 `has_more=0`）并自动拉取高赞评论回复 `/api/comment/list/reply/`；
     - 遇到 Spark Ad（`isAd: true`）导致网页端返回 0 条时，自动切换至 `https://www.tikwm.com/api/comment/list?count=50` 穿透抓取。
   - **关键帧与口播**：`curl`/Python 下载无水印视频 → `ffmpeg` 抽 5–6 帧关键帧 → `whisper` 转录英文/中文时间轴逐字稿（提取后清理临时视频）。
2. **YouTube / Instagram / Pinterest**：
   - 使用本机 `yt-dlp --skip-download --dump-single-json` 提取标题、作者、发布日期、播放/点赞/评论数与简介；允许公开下载时支持抽帧与语音转录。
3. **抖音 / 小红书**：
   - 若公开页面无免登录评论 API，由本地打开公开页或配合解析站补齐后交给下一步拆解脚本，严格保留来源依据。

## 三、标准执行命令

```bash
python3 scripts/extract_video.py "<短视频链接>" --frames --transcribe --lang en --out ./output/current
```
输出文件：`./output/current/extract_result.json`（含全量元数据、全部评论、口播片段、关键帧本地路径 `frames/*.jpg` 与缺失清单）。
