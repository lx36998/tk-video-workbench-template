"""极速混合多模态并发拆解 DAG 工作流（v6.0 · 豆包多模态视觉 + Hydrogen Medium 骨架 + 方舟极速立项/资产/修复 + 4路 Neon High 深度洞察 + 1版1路全并发 Neon High 循证动态仿写）。

核心架构分工（最短耗时 + 洞察与仿写巅峰零妥协）：
1. 流式重叠采集（Streaming Pipeline）：
   - 先在 ~1s 完成 01 表预检/序号分配/跨片缓存读取，再启动 `extract_video.py`；
   - `metadata` + `comments` + `transcript` 就绪后，立刻发射文本波（评论精编 + 02 资产 + 4 路 Neon High 深度洞察）；
   - `frames` 就绪后，立刻发射「豆包多模态视觉总评与必改」与「Gemini 4 Hydrogen (Medium) 骨架 6 段视觉导演」并后台上传关键帧。
2. 混合高速两波重叠接力（彻底消除两段 Neon High 串行等待）：
   - **豆包多模态 API（`doubao-seed-2-1-pro-260915` · 免费池直连）**：`视觉总评与必改总监`（~15–25s，~35–40s 点亮首屏，异常回退 `gemini-4-neon-low`）；
   - **`gemini-4-hydrogen-medium`（1 路 · `timeout_sec=110`）**：`骨架6段视觉导演`（~35–45s，~55–60s 出炉）；
   - **火山方舟极速文本池（`deepseek-v4-1-flash-261017` / `deepseek-v4-pro-ga-260813`）**：`评论双语精编`、`02爆点资产严选`、`循证动态立项总导演`（第 ~55s 视觉+骨架一齐备立刻点火，~13s 定出 3–9 版）、`偶发靶向修复`；
   - **`gemini-4-neon-high`（4 路洞察 + 动态 N 路 1 版 1 路全并发仿写）**：`受众画像`、`JTBD四力`、`L1-L4底层洞察`、`三维痛点裂变`，以及第 ~70s 与 4 路洞察完全重叠并行发射的 `动态 V1–Vn 仿写脚本主笔`（每路只写 1 版，~75–90s 完成，总归档 ~2.8–3 分钟）。
"""

import asyncio
import json
import os
import re
import shutil
import sys
import time
from typing import Any, Dict, List, Optional

KIT_ROOT = "/Users/linos/.orca/bots/1/tk-video-extract-kit"
SCRIPTS_DIR = os.path.join(KIT_ROOT, "scripts")
EXTRACT_SCRIPT = os.path.join(SCRIPTS_DIR, "extract_video.py")
AI_ANALYZER_SCRIPT = os.path.join(SCRIPTS_DIR, "ai_analyzer.py")

if SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, SCRIPTS_DIR)

import ai_analyzer  # noqa: E402
import board_queue  # noqa: E402
import insight_guardrails  # noqa: E402
import sync_feishu  # noqa: E402

SHARED_GUARDRAILS = (
    "【铁律（违者拦截）】：\n"
    "1. 零编造：仅依据真实数据、OCR花字与拼图，严禁虚构数字、画面或年龄/性别（无自述写 `未自述（不推测）`）及旧替代品（未提及写 `原声未提及（待补采 S2/S4）`）；未显露情绪写 `理性问询（未显露）`。\n"
    "2. 去文件名与去账号：分析正文与表格严禁出现 `f_XX.jpg`/`frames_contact_sheet.jpg` 与任何具体 `@用户名` 句柄（包括达人账号本身，仅 `comments_markdown_enriched` 保留 `@发言人` 溯源）。\n"
    "3. 违禁词黑名单（中英文皆禁）：cure / cures / cured / treat / treats / heal / heals / miracle / best / painfree / pain-free / deforming / deform / 100% 及 #fyp / #viral（改用 comfort-first / squeeze / support / soothe / top / truly）。\n"
    "4. 双语引用与原视频原文必译铁律：凡引用评论或原片口播，必须严格写成 `【[N赞]:外语原文;中文翻译】` 或 `【[原片口播]:外语原文;中文翻译】`（必须同时含英文半角冒号与分号+非空中文翻译，禁嵌套 `[]`/`【】`/`|`）；**任意地方只要出现从原视频抓取的原文信息（首帧花字、原片简介+话题、原片口播、评论区高信号原声与留档水评中的外文文字），必须紧随附带中文翻译**（仅原视频抓取原文需要翻译）；多条引文、标签与步骤必须用 `<br>` 逐条换行分段。\n"
    "5. 专注深挖真实现象与防浅层归因，不要任何寒暄废话。"
)

ALL_PAIN_TAG_OPTIONS = (
    "`久站护士/服务业`/`宽脚/脚趾挤压`/`半码选码纠结`/`嫌赤足鞋丑(水鞋/幼儿鞋)`/"
    "`日常跑腿通勤`/`旅行暴走`/`足弓支撑关注`/`通用痛点/刚需人群`/`送礼/代买场景`/"
    "`颜值/外观顾虑`/`尺码/规格纠结`/`耐用/材质疑虑`/`性价比/促销触发`/`高阶对比测评`"
)

VALID_SCRIPT_ANGLE_OPTIONS = (
    "`①结构平移版` / `②痛点放大·真人口播版` / `③结果前置·前后对比版` / `④不露脸POV版` / "
    "`⑤反常识纠错版` / `⑥数字与实物实测版` / `⑦高赞评论答疑版` / `⑧多场景快切版` / `⑨沉浸式开箱上脚版`"
)

TEAM_PROFILE_PATH = os.path.join(KIT_ROOT, "schemas", "team_production_profile.json")
try:
    _TEAM_PROFILE = json.load(open(TEAM_PROFILE_PATH, "r", encoding="utf-8"))
except Exception:
    _TEAM_PROFILE = {}

TEAM_PRODUCTION_CONTEXT = (
    "【我方中国国内实拍团队底座（所有仿写脚本必须 100% 贴合以下条件，严禁写拍不了的欧美达人露脸方案）】：\n"
    "1. 拍摄场地：主场地为**公司实景样板间（需要软装布景，一景拍全片）**；偶尔可拍**商场外景**（地面平整、注意避开明显中文招牌与路人）。\n"
    "2. 出镜与器材：**中国人不露脸的手模、脚模**，用**手机拍摄**（配普通手机支架/落地架），全程不露正脸；配音统一用**国际版 CapCut AI 配音**（美式自然口语，每镜英文 ≤12 词、短句好断句）。若原片为欧美真人口播/医生背书，必须转译为“不露脸手脚实操/评图贴纸演示 + AI 美式旁白”。\n"
    "3. 主推鞋款（每版脚本必须明确绑定其中 1 款，严禁泛泛写‘赤足鞋’）：\n"
    "   - **【$20 性价比基础款赤足鞋】**：客单约 $20，主打低试错门槛、日常买菜遛狗跑腿/宽脚初次尝鲜不心疼；\n"
    "   - **【$35 大牌德训改良款赤足鞋】**：客单约 $35，参考大牌复古德训鞋外观做的赤足改良版，专治评论区“嫌赤足鞋丑/像水鞋/像幼儿鞋穿不出门”的颜值顾虑，兼具大牌穿搭颜值与赤足宽楦舒适。\n"
    "4. 剪辑与 BGM 红线：用**国际版 CapCut** 剪辑；BGM 必须限定**商用可用的无版权音乐（TikTok Commercial Music Library / CapCut Commercial-Safe 免版权曲库）**，直接给出英文检索关键词、节奏风格、音量压至 -20dB、CapCut AI 配音建议、保留的鞋底弯折/踩地 ASMR 原声及关键转折音效。\n"
    "5. 小白秒懂表达铁律（极其重要）：**给中国完全没有短视频拍摄经验的新人看，必须一看就懂怎么拍！**严禁堆砌“低角度仰拍运镜/浅景深/推拉摇移/景别切换”等晦涩摄影黑话，必须写成大白话动作指令（例如：“手机架在离地 30 厘米小支架上，镜头正对鞋头前方 40 厘米，手模把鞋底对折 180 度停顿 1 秒再松手展示回弹”）。\n"
    "6. 整片单一搭景铁律：**搭景基于整条脚本一次搭完（一景拍完 6 段），不要按每个骨架段落换不同大场景！**"
)

with open(os.path.join(KIT_ROOT, "config.json"), "r", encoding="utf-8") as _cf:
    _FEISHU_CFG = json.load(_cf)
BASE_TOKEN = _FEISHU_CFG["base_token"]
TBL_01 = _FEISHU_CFG["tables"]["videos"]
TBL_02 = _FEISHU_CFG["tables"]["assets"]
TBL_03 = _FEISHU_CFG["tables"]["scripts"]


async def _run_cmd(*cmd: str) -> str:
    proc = await asyncio.create_subprocess_exec(
        *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
    )
    out_b, err_b = await proc.communicate()
    out_s = out_b.decode("utf-8", errors="replace").strip()
    err_s = err_b.decode("utf-8", errors="replace").strip()
    if proc.returncode != 0:
        raise RuntimeError(f"命令失败 ({' '.join(cmd[:4])}): {err_s[-800:] or out_s[-800:]}")
    return out_s


def _extract_last_json_obj(raw: str) -> dict:
    dec = json.JSONDecoder()
    for i in range(len(raw) - 1, -1, -1):
        if raw[i] != "{":
            continue
        try:
            obj, _ = dec.raw_decode(raw[i:])
            if isinstance(obj, dict) and ("ok" in obj or "record_id" in obj or "extract_json" in obj):
                return obj
        except json.JSONDecodeError:
            continue
    start, end = raw.find("{"), raw.rfind("}")
    if start == -1 or end <= start:
        raise ValueError(f"未在输出中找到 JSON 对象：{raw[:300]}")
    return json.loads(raw[start : end + 1])


def _clean_md_output(raw: str) -> str:
    s = str(raw or "").strip()
    m = re.match(r"^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$", s, re.IGNORECASE)
    if m:
        s = m.group(1).strip()
    elif s.startswith("```") and s.endswith("```"):
        lines = s.splitlines()
        if len(lines) >= 2:
            s = "\n".join(lines[1:-1]).strip()
    return s


def _format_transcript(ex_data: dict, extra_transcript: str) -> str:
    tr = ex_data.get("transcript") or {}
    lines = []
    if isinstance(tr, dict) and tr.get("ok"):
        dur = float(ex_data.get("duration_sec") or 0)
        segs = tr.get("segments") or []
        if dur > 0 and any(float(s.get("end") or 0) > dur + 1 for s in segs):
            lines.append(f"⚠️ 口播时间戳超过片长 {dur}s，需人工核对。")
        for s in segs:
            lines.append(f"- {s.get('start', 0)}–{s.get('end', 0)}s: {s.get('text', '')}")
        if not lines and tr.get("full_text"):
            lines.append(str(tr.get("full_text")))
    else:
        lines.append("（未获取到音频口播字幕，可能为纯BGM/展示视频）")
    if extra_transcript:
        lines.append("\n【人工补充口播/线索】\n" + extra_transcript)
    return "\n".join(lines)


def _format_raw_comments_for_voc(ex_data: dict, extra_comments: str) -> str:
    cs = ex_data.get("comments_summary") or {}
    clist = cs.get("comments") or []
    intent_line = str((ex_data.get("purchase_intent_stats") or {}).get("summary_line") or "")
    parts = [
        f"统计口径：平台标称总评 {cs.get('platform_total') or ex_data.get('comment_count') or 0} 条｜"
        f"实采顶级评论 {cs.get('retrieved_top') or len(clist)} 条｜实采回复 {cs.get('retrieved_replies') or 0} 条"
    ]
    if intent_line:
        parts.append(intent_line)
    for c in clist:
        likes = c.get("likes", 0)
        uid = c.get("username", "anonymous")
        txt = str(c.get("text") or "").replace("\n", " ").strip()
        parts.append(f"- [{likes}赞] @{uid}: {txt}")
        for r in c.get("replies") or []:
            parts.append(f"  ↳ [{r.get('likes', 0)}赞] @{r.get('username', 'anonymous')}: {str(r.get('text') or '').replace(chr(10), ' ').strip()}")
    if extra_comments:
        parts.append("\n【人工/外部补充评论（S2/S3/S4）】\n" + extra_comments)
    return "\n".join(parts)


async def _spawn_agent(
    role: str, preferred_type: str, model: str, prompt: str, schema: dict, timings: Optional[dict] = None
) -> dict:
    """优先使用轻量自定义 subagent（如 tk-expert），未注册则无缝回退到 self，并记录独立耗时。"""
    t0 = time.monotonic()
    try:
        try:
            ag = agent(role=role, type_name=preferred_type, model=model)
            return await ag(prompt, schema)
        except Exception as exc:
            if preferred_type != "self" and ("unknown" in str(exc).lower() or "not found" in str(exc).lower() or "type" in str(exc).lower()):
                ag_fb = agent(role=role, type_name="self", model=model)
                return await ag_fb(prompt, schema)
            raise
    finally:
        if timings is not None:
            timings[role] = round(time.monotonic() - t0, 2)


async def _run_agy_text(
    role: str,
    prompt: str,
    agy_model: str,
    *,
    agy_effort: str = "high",
    allow_tools: bool = False,
    timeout_sec: int = 210,
    timings: Optional[dict] = None,
) -> str:
    """调用本机 agy headless CLI（支持省略 --model 走默认旗舰 + --effort high）；异常由调用方无缝回退。"""
    agy_bin = shutil.which("agy") or os.path.expanduser("~/.local/bin/agy")
    if not agy_bin or not os.path.isfile(agy_bin):
        raise FileNotFoundError("agy CLI 未安装")
    cmd = [agy_bin]
    clean_model = agy_model.strip() if agy_model else ""
    if clean_model:
        cmd.extend(["--model", clean_model])
    has_effort_suffix = bool(re.search(r"-(?:low|medium|high|xhigh)$", clean_model))
    if agy_effort and agy_effort.strip() and not has_effort_suffix:
        cmd.extend(["--effort", agy_effort.strip()])
    cmd.extend([
        "--disable-slash-commands",
        "--output-format", "text",
        "--print-timeout", f"{timeout_sec}s",
    ])
    if allow_tools:
        cmd.append("--dangerously-skip-permissions")
    cmd.extend(["-p", prompt])
    t0 = time.monotonic()
    proc = await asyncio.create_subprocess_exec(
        *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, cwd="/tmp"
    )
    try:
        out_b, err_b = await asyncio.wait_for(proc.communicate(), timeout=timeout_sec + 5)
    except asyncio.TimeoutError:
        try:
            proc.kill()
        except ProcessLookupError:
            pass
        await proc.wait()
        raise RuntimeError(f"agy[{role}] 超时 ({timeout_sec}s)")
    elapsed = round(time.monotonic() - t0, 2)
    out_s = out_b.decode("utf-8", errors="replace").strip()
    err_s = err_b.decode("utf-8", errors="replace").strip()
    if proc.returncode != 0 or not out_s:
        raise RuntimeError(f"agy[{role}] rc={proc.returncode}: {err_s[-300:]}")
    if timings is not None:
        timings[role] = elapsed
    return out_s


async def _run_depth_md(
    role: str,
    prompt_md: str,
    out_key: str,
    *,
    depth_backend: str,
    agy_model: str,
    agy_effort: str = "high",
    preferred_agent_type: str,
    fallback_model: str,
    timings: dict,
    allow_tools: bool = False,
    timeout_sec: int = 210,
) -> str:
    """优先使用 agy 满血直出纯 Markdown（免 JSON 转义），失败自动回退 run_workflow 强模型 agent。"""
    if depth_backend == "agy":
        try:
            raw = await _run_agy_text(
                role, prompt_md, agy_model,
                agy_effort=agy_effort, allow_tools=allow_tools, timeout_sec=timeout_sec, timings=timings,
            )
            cleaned = _clean_md_output(raw)
            if cleaned and len(cleaned) >= 60:
                return cleaned
        except Exception as exc:
            log(f"⚠️ agy[{role}] 异常，自动回退 {fallback_model}：{exc}")
    schema = {"type": "object", "properties": {out_key: {"type": "string"}}, "required": [out_key]}
    fb_prompt = f"{prompt_md}\n\n【重要】请将上述完整 Markdown 结果放入 JSON 字段 `{out_key}` 后立即调用 `finish` 返回。"
    res = await _spawn_agent(role, preferred_agent_type, fallback_model, fb_prompt, schema, timings=timings)
    return _clean_md_output(str(res.get(out_key) or ""))


async def _run_depth_md_with_tools(
    role: str,
    prompt_md: str,
    out_key: str,
    *,
    depth_backend: str,
    agy_model: str,
    agy_effort: str = "medium",
    preferred_agent_type: str,
    fallback_model: str,
    timings: dict,
    timeout_sec: int = 160,
) -> str:
    return await _run_depth_md(
        role, prompt_md, out_key,
        depth_backend=depth_backend, agy_model=agy_model, agy_effort=agy_effort,
        preferred_agent_type=preferred_agent_type, fallback_model=fallback_model,
        timings=timings, allow_tools=True, timeout_sec=timeout_sec,
    )


async def _run_depth_json(
    role: str,
    prompt_json: str,
    schema: dict,
    *,
    depth_backend: str,
    agy_model: str,
    agy_effort: str = "high",
    preferred_agent_type: str,
    fallback_model: str,
    allow_tools: bool,
    timings: dict,
    timeout_sec: int = 210,
) -> dict:
    """强结构 JSON 节点：优先走 agy 满血单轮直出纯 JSON（零 finish 工具来回），失败自动回退 run_workflow 强模型。"""
    if depth_backend == "agy":
        try:
            raw = await _run_agy_text(
                role, prompt_json, agy_model,
                agy_effort=agy_effort, allow_tools=allow_tools, timeout_sec=timeout_sec, timings=timings,
            )
            obj = ai_analyzer.extract_json_object(raw)
            if isinstance(obj, dict) and all(k in obj for k in (schema.get("required") or [])):
                return obj
        except Exception as exc:
            log(f"⚠️ agy[{role}] JSON 解析或调用异常，自动回退 {fallback_model}：{exc}")
    fb_prompt = f"{prompt_json}\n\n【重要】完成后请立即调用 `finish` 工具提交合法 JSON。"
    return await _spawn_agent(role, preferred_agent_type, fallback_model, fb_prompt, schema, timings=timings)


ai_analyzer.load_dotenv()


def _get_ark_credentials() -> tuple:
    api_key = os.environ.get("ARK_API_KEY", "").strip()
    base_url = os.environ.get("ARK_BASE_URL", "https://ark.cn-beijing.volces.com/api/v3").strip()
    return base_url, api_key


async def _run_ark_raw(
    role: str,
    prompt: str,
    *,
    frame_paths: Optional[List[str]] = None,
    preferred_models: Optional[List[str]] = None,
    tier: str = "strong",
    json_mode: bool = False,
    thinking: Optional[str] = "disabled",
    timeout_sec: int = 75,
    timings: Optional[dict] = None,
) -> str:
    """直连火山方舟（豆包多模态 / DeepSeek V4 免费池），显式控制 thinking 开关提速。"""
    base_url, api_key = _get_ark_credentials()
    if not api_key:
        raise RuntimeError("ARK_API_KEY 未配置")
    primary = (preferred_models or [os.environ.get("ARK_VISION_MODEL", "doubao-seed-2-1-pro-260915")])[0]
    t0 = time.monotonic()
    raw = await asyncio.to_thread(
        ai_analyzer.call_ark_with_free_fallback,
        base_url,
        api_key,
        primary,
        prompt,
        list(frame_paths or []),
        tier=tier,
        json_mode=json_mode,
        thinking=thinking,
        timeout=timeout_sec,
        preferred_models=preferred_models,
    )
    elapsed = round(time.monotonic() - t0, 2)
    if timings is not None:
        timings[role] = elapsed
    return str(raw or "").strip()


async def _run_ark_json_with_fallback(
    role: str,
    prompt_json: str,
    schema: dict,
    *,
    frame_paths: Optional[List[str]] = None,
    preferred_models: Optional[List[str]] = None,
    tier: str = "strong",
    thinking: Optional[str] = "disabled",
    ark_timeout: int = 65,
    fallback_agy_model: str = "gemini-4-hydrogen-medium",
    fallback_agy_effort: str = "medium",
    depth_backend: str = "agy",
    preferred_agent_type: str = "self",
    fallback_model: str = "pro",
    allow_tools: bool = False,
    timings: dict,
    agy_timeout: int = 105,
) -> dict:
    """优先走火山方舟直连 JSON（免冷启），失败自动无缝回退本机 Agy 模型。"""
    req_keys = list(schema.get("required") or [])
    try:
        raw = await _run_ark_raw(
            role,
            prompt_json,
            frame_paths=frame_paths,
            preferred_models=preferred_models,
            tier=tier,
            json_mode=True,
            thinking=thinking,
            timeout_sec=ark_timeout,
            timings=timings,
        )
        obj = ai_analyzer.extract_json_object(raw)
        if isinstance(obj, dict) and all(k in obj for k in req_keys):
            return obj
        raise ValueError(f"缺少必填键 {req_keys}")
    except Exception as exc:
        log(f"⚠️ 火山方舟[{role}] 异常，自动无缝回退 Agy({fallback_agy_model})：{exc}")
        return await _run_depth_json(
            role,
            prompt_json,
            schema,
            depth_backend=depth_backend,
            agy_model=fallback_agy_model,
            agy_effort=fallback_agy_effort,
            preferred_agent_type=preferred_agent_type,
            fallback_model=fallback_model,
            allow_tools=allow_tools,
            timings=timings,
            timeout_sec=agy_timeout,
        )


async def _run_ark_md_with_fallback(
    role: str,
    prompt_md: str,
    out_key: str,
    *,
    preferred_models: Optional[List[str]] = None,
    tier: str = "strong",
    thinking: Optional[str] = "disabled",
    ark_timeout: int = 60,
    fallback_agy_model: str = "gemini-4-hydrogen-low",
    fallback_agy_effort: str = "low",
    depth_backend: str = "agy",
    preferred_agent_type: str = "self",
    fallback_model: str = "pro",
    timings: dict,
    agy_timeout: int = 75,
) -> str:
    """优先走火山方舟直连 Markdown（用于极速靶向修复），失败自动无缝回退 Agy。"""
    try:
        raw = await _run_ark_raw(
            role,
            prompt_md,
            preferred_models=preferred_models,
            tier=tier,
            json_mode=False,
            thinking=thinking,
            timeout_sec=ark_timeout,
            timings=timings,
        )
        cleaned = _clean_md_output(raw)
        if cleaned and len(cleaned) >= 40:
            return cleaned
        raise ValueError("返回内容过短")
    except Exception as exc:
        log(f"⚠️ 火山方舟[{role}] 异常，自动回退 Agy({fallback_agy_model})：{exc}")
        return await _run_depth_md(
            role,
            prompt_md,
            out_key,
            depth_backend=depth_backend,
            agy_model=fallback_agy_model,
            agy_effort=fallback_agy_effort,
            preferred_agent_type=preferred_agent_type,
            fallback_model=fallback_model,
            timings=timings,
            timeout_sec=agy_timeout,
        )


async def _main() -> dict:
    wf_started = time.monotonic()
    record_id = str(args.get("record_id") or "").strip()
    source_url = str(args.get("source_url") or "").strip()
    video_code_arg = str(args.get("video_code") or "").strip()
    extra_transcript = str(args.get("extra_transcript") or "").strip()
    extra_comments = str(args.get("extra_comments") or "").strip()
    preferred_agent_type = str(args.get("agent_type") or "self").strip() or "self"
    run_mode = str(args.get("mode") or "full").strip().lower()
    depth_backend = str(args.get("depth_backend") or os.environ.get("TK_DEPTH_BACKEND") or "agy").strip().lower()
    agy_peak_model = str(
        args.get("agy_peak_model")
        or args.get("agy_model")
        or os.environ.get("TK_AGY_PEAK_MODEL")
        or os.environ.get("TK_AGY_MODEL")
        or "gemini-4-neon-high"
    ).strip()
    agy_visual_model = str(
        args.get("agy_visual_model")
        or os.environ.get("TK_AGY_VISUAL_MODEL")
        or "gemini-4-neon-low"
    ).strip()
    agy_skeleton_model = str(
        args.get("agy_skeleton_model")
        or os.environ.get("TK_AGY_SKELETON_MODEL")
        or "gemini-4-hydrogen-medium"
    ).strip()
    agy_asset_model = str(
        args.get("agy_asset_model")
        or os.environ.get("TK_AGY_ASSET_MODEL")
        or "gemini-4-hydrogen-medium"
    ).strip()
    agy_repair_model = str(
        args.get("agy_repair_model")
        or os.environ.get("TK_AGY_REPAIR_MODEL")
        or "gemini-4-hydrogen-low"
    ).strip()
    agy_medium_model = str(
        args.get("agy_medium_model")
        or os.environ.get("TK_AGY_MEDIUM_MODEL")
        or agy_visual_model
    ).strip()
    agy_fast_neon_model = str(
        args.get("agy_fast_neon_model")
        or agy_visual_model
    ).strip()
    agy_effort = str(args.get("agy_effort") or os.environ.get("TK_AGY_EFFORT") or "high").strip() or "high"
    agy_visual_effort = str(args.get("agy_visual_effort") or os.environ.get("TK_AGY_VISUAL_EFFORT") or "low").strip() or "low"
    agy_skeleton_effort = str(args.get("agy_skeleton_effort") or os.environ.get("TK_AGY_SKELETON_EFFORT") or "medium").strip() or "medium"
    agy_asset_effort = str(args.get("agy_asset_effort") or os.environ.get("TK_AGY_ASSET_EFFORT") or "medium").strip() or "medium"
    agy_repair_effort = str(args.get("agy_repair_effort") or os.environ.get("TK_AGY_REPAIR_EFFORT") or "low").strip() or "low"
    agy_medium_effort = str(args.get("agy_medium_effort") or os.environ.get("TK_AGY_MEDIUM_EFFORT") or agy_visual_effort).strip() or agy_visual_effort
    depth_model = str(args.get("depth_model") or os.environ.get("TK_DEPTH_MODEL") or "pro").strip() or "pro"
    script_model = str(args.get("script_model") or os.environ.get("TK_SCRIPT_MODEL") or "flash").strip() or "flash"
    fast_model = str(args.get("fast_model") or os.environ.get("TK_FAST_MODEL") or "flash_lite").strip() or "flash_lite"
    prefer_external_api = bool(args.get("prefer_external_api")) or os.environ.get("TK_PREFER_EXTERNAL_API", "").strip().lower() in ("1", "true", "yes")
    force_rerun = bool(args.get("force_rerun"))
    replace_existing_scripts = bool(args.get("replace_existing_scripts")) or force_rerun
    dry_run = bool(args.get("dry_run"))
    override_out_dir = str(args.get("out_dir") or "").strip()

    if not record_id or not source_url:
        raise ValueError("workflow args 必须包含 record_id 与 source_url")

    stage_timings: Dict[str, Any] = {
        "depth_backend": depth_backend,
        "agy_peak_model": agy_peak_model if depth_backend == "agy" else "",
        "agy_visual_model": agy_visual_model if depth_backend == "agy" else "",
        "agy_asset_model": agy_asset_model if depth_backend == "agy" else "",
        "agy_repair_model": agy_repair_model if depth_backend == "agy" else "",
        "agy_medium_model": agy_medium_model if depth_backend == "agy" else "",
        "agy_effort": agy_effort if depth_backend == "agy" else "",
        "depth_model": depth_model,
        "script_model": script_model,
        "fast_model": fast_model,
        "prefer_external_api": prefer_external_api,
        "extract_stage_seconds": {},
        "agent_seconds": {},
    }
    agent_timings: Dict[str, float] = stage_timings["agent_seconds"]
    feishu_lock = asyncio.Lock()

    async def _safe_upsert(fields: dict) -> None:
        if dry_run or not fields:
            return
        async with feishu_lock:
            await asyncio.to_thread(sync_feishu.bitable_upsert_record, BASE_TOKEN, TBL_01, fields, record_id)

    async def _run_agent(role: str, model: str, prompt: str, schema: dict) -> dict:
        return await _spawn_agent(role, preferred_agent_type, model, prompt, schema, timings=agent_timings)

    phase("Phase 0: 预检 + 流式采集与文本 AI 流水线重叠启动")

    ex_data: Optional[dict] = None
    frame_paths: List[str] = []
    contact_sheet = ""
    ocr_summary = "（本片未检出明显屏幕花字）"
    cross_digest = str(args.get("cross_video_digest") or "")
    l4_digest = str(args.get("l4_performance_digest") or "")
    has_frames_in_feishu = False
    existing_title = ""
    same_spu_cnt = 1
    mode_b_rec = False
    is_archived_done = False

    if args.get("extract_json") and os.path.isfile(str(args["extract_json"])):
        extract_json = str(args["extract_json"])
        ex_data = json.load(open(extract_json, "r", encoding="utf-8"))
        out_dir = override_out_dir or os.path.dirname(extract_json)
        os.makedirs(out_dir, exist_ok=True)
        video_code = str(video_code_arg or "999").strip()
    else:
        if dry_run:
            video_code = str(video_code_arg or "999").strip()
            out_dir = override_out_dir or os.path.join(KIT_ROOT, "output", record_id)
            os.makedirs(out_dir, exist_ok=True)
            extract_json = os.path.join(out_dir, "extract_result.json")
        else:
            row = await asyncio.to_thread(sync_feishu.bitable_get_record, BASE_TOKEN, TBL_01, record_id)
            if not row:
                raise RuntimeError("record_id 不在 01 表，拒绝新建业务行")
            row_url = board_queue.extract_clean_url(str(row.get("原片链接") or ""))
            if not row_url or (
                row_url.rstrip("/") != source_url.rstrip("/")
                and row_url.split("?")[0].rstrip("/") != source_url.split("?")[0].rstrip("/")
            ):
                raise RuntimeError("Webhook 来源链接与 01 表原片链接不一致，拒绝采集与回填")
            archive_status = str(row.get("拆解归档状态") or "")
            is_archived_done = archive_status == "归档完成"
            if (not force_rerun) and (is_archived_done or (archive_status != "部分可用" and not board_queue.is_pending_record(row))) and run_mode != "voc_only":
                log(f"记录 {record_id} 已归档完成，跳过重复拆解")
                return {"ok": True, "already_archived": True, "record_id": record_id}
            existing_title = str(row.get("视频编号与标题") or "")
            has_frames_in_feishu = bool(row.get("原片关键帧截图"))
            video_code = board_queue.extract_code(existing_title)
            if video_code == "999":
                all_rows = await asyncio.to_thread(sync_feishu.list_table01_records, BASE_TOKEN, TBL_01)
                video_code, _ = sync_feishu.compute_next_code_and_find_existing(all_rows, row_url)
            if video_code_arg and video_code == "999":
                video_code = video_code_arg
            out_dir = override_out_dir or os.path.join(KIT_ROOT, "output", record_id)
            os.makedirs(out_dir, exist_ok=True)
            extract_json = os.path.join(out_dir, "extract_result.json")
            with open(os.path.join(out_dir, ".running.lock"), "w", encoding="utf-8") as lf:
                json.dump({"timestamp": time.time(), "source_url": source_url}, lf)

            # 若非 dry_run 且本地已有完整采集缓存，直接复用
            if os.path.isfile(extract_json):
                try:
                    cached = json.load(open(extract_json, "r", encoding="utf-8"))
                    c_frames = [str(k.get("path") or "") for k in (cached.get("keyframes") or []) if isinstance(k, dict) and os.path.isfile(str(k.get("path") or ""))]
                    if str(cached.get("source_url") or "").split("?")[0].rstrip("/") == source_url.split("?")[0].rstrip("/") and c_frames:
                        ex_data = cached
                except Exception:
                    ex_data = None

    if not cross_digest:
        try:
            ctx = await asyncio.to_thread(
                sync_feishu.build_cross_video_context, _FEISHU_CFG, "", "", record_id
            )
            cross_digest = ctx.get("cross_video_digest", "")
            l4_digest = ctx.get("l4_performance_digest", "")
            same_spu_cnt = int(ctx.get("same_spu_count") or 1)
            mode_b_rec = bool(same_spu_cnt >= 3 and not ctx.get("mode_b_covered"))
        except Exception:
            pass

    stage_timings["precheck_seconds"] = round(time.monotonic() - wf_started, 2)

    # 路线 B：仅在显式开启 prefer_external_api / TK_PREFER_EXTERNAL_API 时切到外部 API 并发，默认保持本机满血旗舰深度
    if run_mode != "voc_only" and not dry_run and prefer_external_api:
        vision_apis = [b for b in ai_analyzer.detect_available_backends() if b.get("kind") == "vision_api"]
        if vision_apis:
            if ex_data is None:
                prep_out = await _run_cmd(
                    sys.executable, os.path.join(SCRIPTS_DIR, "board_queue.py"),
                    "--prepare-one", record_id, "--source-url", source_url, "--lang", "auto", "--defer-frames-upload",
                )
                extract_json = str(_extract_last_json_obj(prep_out)["extract_json"])
            log(f"已显式启用外部视觉 API 路线 B：{vision_apis[0]['name']}")
            dag_out = await _run_cmd(
                sys.executable, AI_ANALYZER_SCRIPT,
                "--extract-json", extract_json, "--video-code", video_code,
                "--parallel-dag", "--sync-record-id", record_id,
                "--out", os.path.join(out_dir, "breakdown.json"),
            )
            return _extract_last_json_obj(dag_out)

    # --- 构造专家运行器（支持在流式进度一就绪时分别点火） ---
    upload_task: Optional[asyncio.Task] = None
    vis_overview_task: Optional[asyncio.Task] = None
    vis_skeleton_task: Optional[asyncio.Task] = None
    dynamic_scripts_task: Optional[asyncio.Task] = None
    text_tasks: Dict[str, asyncio.Task] = {}
    bg_sync_tasks: List[asyncio.Task] = []

    script_schema_item = {
        "type": "object",
        "properties": {
            "title": {"type": "string"}, "angle_type": {"type": "string"},
            "difficulty": {"type": "string"}, "strategy": {"type": "string"},
            "hook_and_caption": {"type": "string"}, "full_storyboard": {"type": "string"},
            "location_and_props": {"type": "string"},
        },
        "required": ["title", "angle_type", "difficulty", "strategy", "hook_and_caption", "full_storyboard", "location_and_props"],
    }
    asset_schema_item = {
        "type": "object",
        "properties": {
            "name": {"type": "string"}, "category": {"type": "string"},
            "methodology_tag": {"type": "string"}, "target_pain_tags": {"type": "array", "items": {"type": "string"}},
            "original_snippet": {"type": "string"}, "why_viral": {"type": "string"},
            "reusable_template": {"type": "string"},
        },
        "required": ["name", "category", "methodology_tag", "target_pain_tags", "original_snippet", "why_viral", "reusable_template"],
    }

    def _build_text_ctx(snap: dict) -> dict:
        video_meta = {k: snap.get(k) for k in (
            "source_url", "platform", "author_handle", "publish_date", "snapshot_date",
            "duration_sec", "play_count", "digg_count", "comment_count", "collect_count",
            "share_count", "engagement_rate", "caption_and_hashtags", "music_title", "shop_anchor", "gaps",
        )}
        video_meta["video_code"] = video_code
        meta_json_str = json.dumps(video_meta, ensure_ascii=False, indent=2)
        transcript_str = _format_transcript(snap, extra_transcript)
        comments_md_raw = str(snap.get("comments_markdown") or "")
        if extra_comments:
            comments_md_raw += "\n\n【人工/外部补充评论】\n" + extra_comments
        raw_voc_comments = _format_raw_comments_for_voc(snap, extra_comments)
        evidence_pack = insight_guardrails.build_structured_evidence_pack(snap, extra_comments)
        return {
            "meta_json_str": meta_json_str,
            "transcript_str": transcript_str,
            "comments_md_raw": comments_md_raw,
            "raw_voc_comments": raw_voc_comments,
            "evidence_pack": evidence_pack,
            "contradiction_digest": evidence_pack["contradiction_digest"],
            "indexed_comments": evidence_pack["indexed_comments_text"] or raw_voc_comments,
        }

    def _launch_text_wave(text_snap: dict, ocr_text: str = "") -> None:
        if text_tasks:
            return
        tctx = _build_text_ctx(text_snap)
        meta_json_str = tctx["meta_json_str"]
        transcript_str = tctx["transcript_str"]
        comments_md_raw = tctx["comments_md_raw"]
        contradiction_digest = tctx["contradiction_digest"]
        indexed_comments = tctx["indexed_comments"]

        async def _job_comments() -> dict:
            schema_cm = {"type": "object", "properties": {"comments_markdown_enriched": {"type": "string"}}, "required": ["comments_markdown_enriched"]}
            prompt_cm = f"""你是「评论双语精编专员」。严禁调用任何工具，直接输出 1 个合法纯 JSON 对象（仅含 `comments_markdown_enriched` 键，不要代码块包裹）。
要求：
1. 严禁修改、删除或重算顶部的 `【评论预清洗统计】...` 和 `【购买意图热词统计】...` 行，必须逐字原样保留在输出最顶部；
2. 紧接输出 5 列高信号评论表：`{sync_feishu.REQUIRED_COMMENTS_HEADER}`（保留原始 `@发言人`、外语原文，第 4 列逐条补全精准简洁中文翻译禁留 `-` 或空，标明真实信号标签如 `痛点共鸣`/`选码追问`/`高赞质疑`/`[But混合评]`）；
3. 若底部存在 `【已过滤低信息评论（留档可恢复）】` 与 `说明：`，必须完整保留在表格下方，且其中**凡含外文文字的条目（非纯表情符号）均须在末尾补注 `（中文：...）`**。

【评论区原声快照】
{comments_md_raw}"""
            try:
                raw_cm = await _run_ark_raw(
                    "评论双语精编专员",
                    prompt_cm,
                    preferred_models=["deepseek-v4-1-flash-261017", "deepseek-v4-1-flash-economy-261017"],
                    tier="fast",
                    json_mode=True,
                    thinking="disabled",
                    timeout_sec=45,
                    timings=agent_timings,
                )
                res_cm = ai_analyzer.extract_json_object(raw_cm)
                if not isinstance(res_cm, dict) or not str(res_cm.get("comments_markdown_enriched") or "").strip():
                    raise ValueError("方舟返回空 comments_markdown_enriched")
            except Exception as exc:
                log(f"⚠️ 火山方舟[评论双语精编专员] 异常，回退 {fast_model}：{exc}")
                res_cm = await _run_agent("评论双语精编专员", fast_model, prompt_cm + "\n\n完成后请调用 `finish` 输出 `comments_markdown_enriched`。", schema_cm)
            c_md = str(res_cm.get("comments_markdown_enriched") or "").strip()
            if c_md:
                await _safe_upsert({"评论区高价值原声摘录": c_md})
            stage_timings["comments_visible_seconds"] = round(time.monotonic() - wf_started, 2)
            return res_cm

        async def _job_audience() -> dict:
            prompt_aud = f"""你是「消费科学受众画像专家」。严禁调用任何工具，直接输出纯 Markdown 正文（不要使用代码块包裹，不要输出寒暄）。

{SHARED_GUARDRAILS}
【同品类/SPU 跨视频参考】
{cross_digest[:700]}

{insight_guardrails.AUDIENCE_CONTRAST_FEWSHOT}

【系统预提炼核心矛盾信号（优先核查转折与追问）】
{contradiction_digest}

【写死输出结构（6 列 CEP 去脑补表）】：
- 精炼原则：聚焦 **3–5 类无重叠核心人群**，每单元格直击实证不堆砌重复例证，全篇总字数严格控制在 **2,800–3,800 字**；
- 首行：`【汇总：提取 X 类受众画像（基于独立实采 Y 条评论，涉及 Z 条 [But混合评]｜信源模式：单视频线索 L1/跨片印证 L2）】`
- 空一行后 6 列表：`{sync_feishu.REQUIRED_VOC_AUDIENCE_HEADER}`
- 第 1 列：`**1. <核心人群简称>**<br>角色：<仅限填：自用买单者|代买决策者|仅使用者|外部影响者|围观吐槽者>`（逐人归因，同人不同场景不拆两群，严禁合并不同人）。
- 第 2 列：每项用 `<br>` 换行；无自述必须写 `性别/年龄：未自述（不推测）`，严禁臆测性别/年龄，严禁出现任何 `@用户名`。
- 第 3 列：`CEP：...<br>情绪：...`；第 4 列：`A1..A5/围观未买`；第 5 列：`[实证]` 或 `原声未提及（待补采 S2/S4）`；第 6 列：`独立X条 / 累计Y赞<br>• 【[N赞]:外语原文;中文翻译】`（每群 1–2 条最高赞精准原声）。
- 末尾空一行附：`🧭 **样本边界提示**：...`。

【视频元数据】
{meta_json_str}
【口播字幕】
{transcript_str}
【带索引全量实采评论池 [Cxx]（严禁脱离本列表编造原话或赞数）】
{indexed_comments[:4800]}"""
            aud_md = await _run_depth_md(
                "消费科学受众画像专家", prompt_aud, "voc_audience_text",
                depth_backend=depth_backend, agy_model=agy_peak_model, agy_effort=agy_effort,
                preferred_agent_type=preferred_agent_type, fallback_model=depth_model,
                timings=agent_timings, timeout_sec=210,
            )
            res_aud = sync_feishu.normalize_breakdown_formatting({"voc_audience_text": aud_md})
            await _safe_upsert(sync_feishu._build_voc_fields({"voc_audience_text": res_aud["voc_audience_text"]}))
            stage_timings["wave1_audience_visible_seconds"] = round(time.monotonic() - wf_started, 2)
            log(f"② 受众画像完成（{stage_timings['wave1_audience_visible_seconds']}s）")
            return res_aud

        async def _job_voc_merged() -> dict:
            prompt_jtbd = f"""你是「JTBD 四力痛点 VOC 专家」。严禁调用任何工具，**只输出第一部分：5 列 JTBD 四力转化洞察表 1（纯 Markdown 正文，严禁输出表 2 / `💡 **底层消费洞察**`，不要代码块包裹，总字数控制在 2,600–3,500 字）**：

{SHARED_GUARDRAILS}
【系统自动配对核心矛盾与 [But混合评]】
{contradiction_digest}

=== 唯一输出部分：5 列 JTBD 四力转化洞察表 1 ===
- 首行：`【汇总：痛点 X 条 / 痒点 X 条 / 爽点 X 条 / 转化阻碍 X 条（含 [But混合评] Z 条｜P0 必改 W 条）】`
- 空一行后 5 列表（聚焦 **5–8 条**高价值不重叠行，优先覆盖高赞痛点与 P0 阻碍）：`{sync_feishu.REQUIRED_VOC_PAIN_HEADER}`
  - 第 1 列限用前缀：`🔴 痛点 · 推力(Push)` / `🟡 痒点 · 拉力(Pull)` / `🟢 爽点 · 验证(Proof)` / `⚠️ 阻碍 · 焦虑(Anxiety)` / `⚠️ 阻碍 · 旧习惯(Habit)`；
  - 第 2 列格式：`P0 必改卡单|P1 提效加分|P2 围观噪音<br>独立X条 / 累计Y赞`；
  - 第 3 列：直击核心诉求/摩擦，精炼不啰嗦（含无自述声明与旧替代说明）；
  - 第 4 列：每条仅挑 1–2 条最关键外语原声，严格写为 `【[N赞]:外语原文;中文翻译】` 或 `【[原片口播]:外语原文;中文翻译】`（含 `[But混合评]` 标记，严禁漏译或出现 `@用户名`）；
  - 第 5 列：明确指出触发点或流失卡点与页面/脚本应对动作。

【口播字幕】
{transcript_str}
【带索引全量实采评论池 [Cxx]（严禁脱离本列表编造原话或赞数）】
{indexed_comments[:4800]}"""

            prompt_insight = f"""你是「L1–L4 底层消费洞察专家」。严禁调用任何工具，**只输出第二部分：4 列底层消费洞察表 2（纯 Markdown 正文，严禁输出表 1 / JTBD 表，不要代码块包裹，总字数控制在 2,400–3,200 字）**：

{SHARED_GUARDRAILS}
【同品类/SPU 跨视频参考记忆】
{cross_digest[:800]}

{insight_guardrails.INSIGHT_CONTRAST_FEWSHOT}

【系统自动配对核心矛盾与 [But混合评]（第 3 列先拆穿浅归因错在哪）】
{contradiction_digest}

=== 唯一输出部分：4 列底层消费洞察表 2 ===
- 首行固定标题：`💡 **底层消费洞察（现象 → 关键推导 → 洞察结论）**`
- 空一行后 4 列表：`{sync_feishu.REQUIRED_VOC_INSIGHT_HEADER}`
  - 产出 **3–4 条**高锋利度独立消费洞察，必须覆盖最高赞矛盾与使用冲突；
  - 第 1 列带 `1. 2.` 序号并 `<br>` 标注 `L1 单视频线索` / `L2 跨视频共识`（仅有 04 表实测结果才可标 `L4`）；
  - 第 2 列写真实 `矛盾行为现象` + 2 条关键双语原声 `【[N赞]:外语原文;中文翻译】`（`<br>` 分行）；
  - 第 3 列“先指出浅归因怎么看错，再用因果链反推底层机制”（绝不复述原话，锋利凝练）；
  - 第 4 列固定分段：`【结论】...<br>【跨片印证/差异】...<br>【待验证假设 / 最小补证】...`（禁用“情绪价值/松弛感/仪式感/重构/赋能”空词）。

【口播字幕】
{transcript_str}
【带索引全量实采评论池 [Cxx]（严禁脱离本列表编造原话或赞数）】
{indexed_comments[:4800]}"""

            async def _run_jtbd() -> str:
                return await _run_depth_md(
                    "JTBD四力痛点VOC专家", prompt_jtbd, "voc_jtbd_md",
                    depth_backend=depth_backend, agy_model=agy_peak_model, agy_effort=agy_effort,
                    preferred_agent_type=preferred_agent_type, fallback_model=depth_model,
                    timings=agent_timings, timeout_sec=210,
                )

            async def _run_insight() -> str:
                return await _run_depth_md(
                    "L1-L4底层消费洞察专家", prompt_insight, "voc_insight_md",
                    depth_backend=depth_backend, agy_model=agy_peak_model, agy_effort=agy_effort,
                    preferred_agent_type=preferred_agent_type, fallback_model=depth_model,
                    timings=agent_timings, timeout_sec=210,
                )

            jtbd_raw, insight_raw = await asyncio.gather(_run_jtbd(), _run_insight())
            jtbd_clean = jtbd_raw.strip()
            for marker in ("💡 **底层消费洞察", "💡", sync_feishu.REQUIRED_VOC_INSIGHT_HEADER):
                cut_pos = jtbd_clean.find(marker)
                if cut_pos > 0:
                    jtbd_clean = jtbd_clean[:cut_pos].strip()

            insight_clean = insight_raw.strip()
            ins_tbl_pos = insight_clean.find(sync_feishu.REQUIRED_VOC_INSIGHT_HEADER)
            if "💡" in insight_clean:
                insight_clean = insight_clean[insight_clean.find("💡") :].strip()
            elif ins_tbl_pos != -1:
                insight_clean = "💡 **底层消费洞察（现象 → 关键推导 → 洞察结论）**\n\n" + insight_clean[ins_tbl_pos:].strip()
            else:
                insight_clean = "💡 **底层消费洞察（现象 → 关键推导 → 洞察结论）**\n\n" + insight_clean

            merged_voc = sync_feishu.normalize_voc_pain_md(f"{jtbd_clean}\n\n{insight_clean}")
            await _safe_upsert(sync_feishu._build_voc_fields({"voc_pain_text": merged_voc}))
            stage_timings["wave1_voc_visible_seconds"] = round(time.monotonic() - wf_started, 2)
            log(f"③ JTBD痛点与L1-L4底层洞察双路并发合并完成（{stage_timings['wave1_voc_visible_seconds']}s）")
            return {"voc_pain_text": merged_voc}

        async def _job_fission() -> dict:
            prompt_3 = f"""你是「三维痛点裂变专家」。严禁调用任何工具，直接按 6 购买驱动轴 × 7 内容载体 × 6 视觉锤输出纯 Markdown 正文（不要代码块包裹）。

{SHARED_GUARDRAILS}
【同品类/SPU 参考】
{cross_digest[:600]}

{insight_guardrails.FISSION_CONTRAST_FEWSHOT}

【系统预提炼核心矛盾线索】
{contradiction_digest}

【写死格式与严格枚举（一字不差，严禁自创名词；全表按证据水位输出 **8–10 条**高密度不重复角度，总字数控制在 3,500–4,400 字）】：
- 顶部两行：
  `【锁定核心母痛点/核心爆点】...`
  `【同题边界与配比】...（按证据水位输出 8–10 条高密度不重复角度，覆盖全 6 大驱动轴，无新证据即停机）`
- 空一行后 5 列表：`{sync_feishu.REQUIRED_FISSION_HEADER}`
  - 第 1 列带序号与购买驱动轴（全表必须全部覆盖这 6 轴）：`痛点直击`、`人群场景`、`机制效果`、`新奇反差`、`情绪向往`、`信任促单`；
  - 第 2 列转化阶段**只能填其中之一**：`获客` / `建信` / `转化`；
  - 第 3 列：`EN：...<br>中：...`（自然无违禁词，含高赞引文须 `【[N赞]:EN;ZH】`）；
  - 第 5 列必须严格以 `【载体：<内容载体>｜视觉锤：<视觉锤>】<br>` 开头：
    - `<内容载体>` 必须精准选一：`产品展演` / `情景实操` / `评图拆解` / `真人口播` / `实景幕后` / `剧情访谈` / `图文轮播`（全表至少覆盖 4 种）；
    - `<视觉锤>` 必须精准选一：`痛点特写` / `对比实测` / `极限拆测` / `质感堆叠` / `反常奇观` / `情绪吸睛`（全表至少覆盖 4 种）。

【视频元数据】
{meta_json_str}
【口播字幕】
{transcript_str}
【带索引全量实采评论池 [Cxx]】
{indexed_comments[:4200]}"""
            fis_md = await _run_depth_md(
                "三维痛点裂变专家", prompt_3, "pain_point_fission_text",
                depth_backend=depth_backend, agy_model=agy_peak_model, agy_effort=agy_effort,
                preferred_agent_type=preferred_agent_type, fallback_model=depth_model,
                timings=agent_timings, timeout_sec=210,
            )
            res3 = sync_feishu.normalize_breakdown_formatting({"pain_point_fission_text": fis_md})
            await _safe_upsert(sync_feishu._build_voc_fields({"pain_point_fission_text": res3["pain_point_fission_text"]}))
            stage_timings["wave1_fission_visible_seconds"] = round(time.monotonic() - wf_started, 2)
            log(f"④ 痛点三维裂变（Neon High）完成（{stage_timings['wave1_fission_visible_seconds']}s）")
            return res3

        lib_grounding = (
            f"【视频编号】{video_code}\n"
            f"【视频元数据与简介】\n{meta_json_str}\n"
            f"【同款历史与04实拍L4反馈】\n{cross_digest[:600]}\n{l4_digest[:400]}\n"
            f"【系统预提炼核心矛盾与防幻觉引文锚点】\n{contradiction_digest}\n"
            f"【原片口播与秒数】\n{transcript_str}\n"
            f"【带索引实采高赞评论池 [Cxx]】\n{indexed_comments[:3600]}"
        )

        async def _job_assets_only() -> dict:
            schema_assets = {
                "type": "object",
                "properties": {"assets": {"type": "array", "items": asset_schema_item}},
                "required": ["assets"],
            }
            p_assets = f"""你是「02 爆点资产严选师」。严禁调用任何工具，直接输出 1 个合法纯 JSON 对象（仅含 `assets` 键，共 **1–3 条**高光可复用爆点元素，禁止 Markdown 代码块外多余文字，换行用 `\\n`，总字数约 2,000–3,000 字）：

{SHARED_GUARDRAILS}

【`assets`（1–3 条高光可复用爆点元素）】：
- 最多 1 条 `骨架结构套路` + 0–2 条高光零件（`前3秒钩子`/`痛点共鸣金句`/`卖点视觉证明(S级镜头)`/`高转化CTA`）；
- 每条含：`name`（`{video_code}-<分类>｜<一句话爆点>`）、`category`、`methodology_tag`、`target_pain_tags`（从 {ALL_PAIN_TAG_OPTIONS} 选 1–3 个数组）、`original_snippet`（**凡含任意英文原文必须紧跟中文翻译，严格写为 `EN：<英文原文>\\n中：<准确中文翻译>`，缺中文会被拦截**）、`why_viral`（`【入选依据】①... + ②... + ③... + ④...｜` 开头并附 `【[N赞]:EN;ZH】` 或 `【[原片口播]:EN;ZH】`）、`reusable_template`（`【可复用模板】\\nEN：...\\n中：...\\n【拍法】...`）。

{lib_grounding}"""
            return await _run_ark_json_with_fallback(
                "02爆点资产严选师",
                p_assets,
                schema_assets,
                preferred_models=["deepseek-v4-pro-ga-260813", "doubao-seed-2-1-pro-260915"],
                tier="strong",
                thinking="disabled",
                ark_timeout=60,
                fallback_agy_model=agy_asset_model,
                fallback_agy_effort=agy_asset_effort,
                depth_backend=depth_backend,
                preferred_agent_type=preferred_agent_type,
                fallback_model=depth_model,
                allow_tools=False,
                timings=agent_timings,
                agy_timeout=90,
            )

        if run_mode == "voc_only":
            text_tasks["aud"] = asyncio.create_task(_job_audience())
            text_tasks["voc"] = asyncio.create_task(_job_voc_merged())
            text_tasks["fission"] = asyncio.create_task(_job_fission())
        else:
            text_tasks["comments"] = asyncio.create_task(_job_comments())
            text_tasks["aud"] = asyncio.create_task(_job_audience())
            text_tasks["voc"] = asyncio.create_task(_job_voc_merged())
            text_tasks["fission"] = asyncio.create_task(_job_fission())
            text_tasks["assets"] = asyncio.create_task(_job_assets_only())

        stage_timings["text_wave_launched_seconds"] = round(time.monotonic() - wf_started, 2)
        wave_msg = (
            "4路 Neon High"
            if run_mode == "voc_only"
            else "4路 Neon High 深度洞察 + 方舟极速评论/02资产"
        )
        log(f"🚀 文本波 {len(text_tasks)} 路（{wave_msg}）已发射（{stage_timings['text_wave_launched_seconds']}s）")

    def _launch_visual_and_frames(frame_snap: dict) -> None:
        nonlocal upload_task, vis_overview_task, vis_skeleton_task, dynamic_scripts_task, frame_paths, contact_sheet, ocr_summary
        frame_paths = [
            os.path.abspath(str(k.get("path") or ""))
            for k in (frame_snap.get("keyframes") or [])
            if isinstance(k, dict) and k.get("path") and os.path.isfile(str(k.get("path")))
        ]
        contact_sheet = str(frame_snap.get("contact_sheet_path") or "")
        ocr_summary = str(frame_snap.get("on_screen_ocr_summary") or "（本片未检出明显屏幕花字）")

        async def _upload_frames_bg() -> None:
            if dry_run or run_mode == "voc_only" or has_frames_in_feishu or not frame_paths:
                return
            try:
                await asyncio.to_thread(sync_feishu.upload_keyframes_to_record, BASE_TOKEN, TBL_01, record_id, frame_paths)
                log(f"后台关键帧附件上传完成（{len(frame_paths)}张，{round(time.monotonic() - wf_started, 2)}s）")
            except Exception as exc:
                log(f"⚠️ 关键帧异步上传警告：{exc}")

        if upload_task is None:
            upload_task = asyncio.create_task(_upload_frames_bg())

        if run_mode == "voc_only" or (vis_overview_task is not None and vis_skeleton_task is not None):
            return

        tctx = _build_text_ctx(frame_snap)
        has_sheet = bool(contact_sheet and os.path.isfile(contact_sheet))
        single_visual_img = contact_sheet if has_sheet else (frame_paths[0] if frame_paths else "")
        img_line = f"- {single_visual_img}" if single_visual_img else "（无可用关键帧图片，严禁编造画面细节）"
        img_read_hint = (
            "请仅调用一次 `read_file` 读取下方 1 张全片拼图（含秒数水印），"
            if single_visual_img
            else "（无拼图可看，严禁调用文件工具，）"
        )
        ark_img_hint = (
            "请仔细观察随请求附带的 1 张全片拼图（含秒数水印），"
            if single_visual_img
            else "（无拼图可看，请仅依据下文 OCR 与口播，严禁编造画面，）"
        )

        schema_visual_overview = {
            "type": "object",
            "properties": {
                "short_title": {"type": "string"}, "short_title_en": {"type": "string"},
                "product_category": {"type": "string"}, "product_spu": {"type": "string"},
                "format_tags": {"type": "array", "items": {"type": "string"}},
                "borrow_strategy": {"type": "string"}, "summary_text": {"type": "string"},
                "issues_text": {"type": "string"},
            },
            "required": [
                "short_title", "short_title_en", "product_category", "product_spu",
                "format_tags", "borrow_strategy", "summary_text", "issues_text",
            ],
        }
        prompt_visual_overview_body = f"""结合 OCR 花字、口播与核心矛盾，一次性输出 1 个合法纯 JSON 对象（仅含以下 8 个键，不含 `skeleton_text`，字符串内换行必须使用 JSON `\\n`，总字数控制在 1,800–2,400 字）：

{SHARED_GUARDRAILS}

【屏幕花字 OCR 参考】
{ocr_summary}

【核心矛盾冲突摘要（issues优先核查真实反例与高赞疑虑）】
{tctx['contradiction_digest']}

【写死 8 键要求】：
1. `short_title`：`10-16字核心卖点与形式中文简称`；`short_title_en`：`Concise English Title`。
2. `product_category` 限选：`赤足鞋`/`厨师鞋`/`勃肯鞋`/`冬季雪地靴`/`夏季拖鞋`/`人字拖`/`其他/跨品类`；`product_spu`；`format_tags` 数组从 `达人测评/素人口播/不露脸POV/情景种草/产品展款/身份推荐/直击人群/直陈痛点/直陈效果/提出疑问/引发好奇/正话反说/塑造情绪` 选。
3. `borrow_strategy`：`【新模板·像素级模仿】...`（≤30天）或 `【旧模板·要素性改编】...`（>30天）。
4. `summary_text`：`【一句话爆量公式与视觉锤】\\n<≤60字一句话>` + `\\n\\n【4T 四力结论速览】\\n` + 4行 `- 吸引力/信任力/诱惑力/行动力 <✅做到了|⚠️做到一半|❌没做到>：<≤25字>`。
5. `issues_text`：标准 3 列表 `{sync_feishu.REQUIRED_ISSUES_HEADER}` + `\\n| --- | --- | --- |\\n` + 2–3行，第1列带 `1. 2. 3.`，第2列附 `【[N赞]:EN;ZH】`/`【[原片口播]:EN;ZH】`，第3列 `文案：...<br>镜头：...`。

【视频元数据】
{tctx['meta_json_str']}
【口播字幕与秒数】
{tctx['transcript_str']}
【带索引高赞评论参考 [Cxx]】
{tctx['indexed_comments'][:2400]}"""

        prompt_visual_overview_ark = f"你是「视觉总评与必改总监」。{ark_img_hint}{prompt_visual_overview_body}"
        prompt_visual_overview_agy = f"你是「视觉总评与必改总监」。{img_read_hint}{prompt_visual_overview_body}\n{img_line}"

        prompt_visual_skeleton = f"""你是「骨架 6 段视觉导演」。{img_read_hint}结合 OCR 花字、口播与核心矛盾，**直接输出纯 Markdown 正文**（不要 JSON 包裹，不要代码块包裹，总字数精炼控制在 **2,600–3,400 字**）：
{img_line}

{SHARED_GUARDRAILS}

【屏幕花字 OCR 参考】
{ocr_summary}

【核心矛盾冲突摘要（第5列短板核查用）】
{tctx['contradiction_digest']}

【写死输出结构（严禁缺漏首行与翻译）】：
1. 顶部两行（必须逐字以以下前缀开头，且外文后必须提供非空中文翻译）：
`【首帧花字标题】原文：<实看拼图首帧真实大字或动态字幕外文原词，若无静态大字写明“无静态大字（仅动态字幕：...）”> / 中文翻译：<准确中文释义与实看说明>`
`【原片简介+话题】原文：<逐字保留元数据中完整外文简介与全部话题标签>\\n中文翻译：<完整准确的中文简介与话题翻译>`

2. 空一行后 6 列表头一字不差：
`{sync_feishu.REQUIRED_SKELETON_HEADER}`
`| :--- | :--- | :--- | :--- | :--- | :--- |`
紧跟 6 行（每单元格精炼 **70–110 字**，单元格内用 `<br>` 分行，严禁用真实换行断表）：
- 第 1 列精确用：`①抓钩`、`②放大`、`③反转`、`④揭示`、`⑤证明`、`⑥行动`（可附秒数区间如 `<br>0–3s`）；
- 第 2 列：`EN：...<br>中：...`；
- 第 3 列：写实看画面景别/动作/道具/花字；
- 第 4 列：骨肉皮 + 4T 优势；
- 第 5 列：短板 + 双语实证 `【[N赞]:EN;ZH】`/`【[原片口播]:EN;ZH】`；
- 第 6 列：`文案：...<br>画面：...`。

【视频元数据（含原片简介与标签）】
{tctx['meta_json_str']}
【口播字幕与秒数】
{tctx['transcript_str']}
【带索引高赞评论参考 [Cxx]】
{tctx['indexed_comments'][:2200]}"""

        async def _job_vis_overview() -> dict:
            req_keys = list(schema_visual_overview["required"])
            try:
                raw_s = await _run_ark_raw(
                    "视觉总评与必改总监(豆包多模态)",
                    prompt_visual_overview_ark,
                    frame_paths=[single_visual_img] if single_visual_img else [],
                    preferred_models=["doubao-seed-2-1-pro-260915", "doubao-seed-2-1-lite-260915"],
                    tier="strong",
                    json_mode=True,
                    thinking="disabled",
                    timeout_sec=65,
                    timings=agent_timings,
                )
                raw_ov = ai_analyzer.extract_json_object(raw_s)
                if not isinstance(raw_ov, dict) or not all(k in raw_ov for k in req_keys):
                    raise ValueError("豆包视觉总评缺少必填键")
            except Exception as exc:
                log(f"⚠️ 豆包多模态[视觉总评与必改总监] 异常，自动回退 Agy({agy_visual_model})：{exc}")
                raw_ov = await _run_depth_json(
                    "视觉总评与必改总监", prompt_visual_overview_agy, schema_visual_overview,
                    depth_backend=depth_backend, agy_model=agy_visual_model, agy_effort=agy_visual_effort,
                    preferred_agent_type=preferred_agent_type, fallback_model=depth_model,
                    allow_tools=bool(single_visual_img), timings=agent_timings, timeout_sec=105,
                )
            res_ov = sync_feishu.normalize_breakdown_formatting(raw_ov)
            analysis_fields = sync_feishu._build_analysis_fields(frame_snap, res_ov, video_code)
            analysis_fields["拆解归档状态"] = "部分可用"
            await _safe_upsert(analysis_fields)
            stage_timings["wave1_visual_visible_seconds"] = round(time.monotonic() - wf_started, 2)
            log(f"①a 豆包视觉总评与必改点亮首屏（{stage_timings['wave1_visual_visible_seconds']}s）")
            return res_ov

        async def _job_vis_skeleton() -> str:
            skel_raw = await _run_depth_md(
                "骨架6段视觉导演", prompt_visual_skeleton, "skeleton_text",
                depth_backend=depth_backend, agy_model=agy_skeleton_model, agy_effort=agy_skeleton_effort,
                preferred_agent_type=preferred_agent_type, fallback_model=depth_model,
                allow_tools=bool(single_visual_img), timings=agent_timings, timeout_sec=110,
            )
            skel_clean = str(sync_feishu.normalize_breakdown_formatting({"skeleton_text": skel_raw}).get("skeleton_text") or skel_raw).strip()
            if skel_clean:
                await _safe_upsert({"骨架6段拆解（优势与不足诊断）": sync_feishu.sanitize_banned(skel_clean)})
            stage_timings["wave1_skeleton_visible_seconds"] = round(time.monotonic() - wf_started, 2)
            log(f"①b 骨架6段视觉导演（Hydrogen Medium）完成（{stage_timings['wave1_skeleton_visible_seconds']}s）")
            return skel_clean

        async def _job_dynamic_scripts_pipeline() -> List[dict]:
            """第 ~55s 视觉+骨架齐备立刻点火：方舟极速动态立项(3–9版) -> 1版1路全并发 Neon High，与 4 路洞察重叠并行！"""
            res_ov_ready, res_skel_ready = await asyncio.gather(vis_overview_task, vis_skeleton_task)  # type: ignore[arg-type]
            stage_timings["script_planner_launched_seconds"] = round(time.monotonic() - wf_started, 2)

            plan_item_schema = {
                "type": "object",
                "properties": {
                    "version_no": {"type": "integer"},
                    "short_name": {"type": "string"},
                    "angle_type": {"type": "string"},
                    "sku_tier": {"type": "string"},
                    "difficulty": {"type": "string"},
                    "keep_anchor": {"type": "string"},
                    "fix_anchor": {"type": "string"},
                    "single_china_set": {"type": "string"},
                },
                "required": [
                    "version_no", "short_name", "angle_type", "sku_tier",
                    "difficulty", "keep_anchor", "fix_anchor", "single_china_set",
                ],
            }
            planner_schema = {
                "type": "object",
                "properties": {
                    "evidence_tier": {"type": "string"},
                    "script_count_reason": {"type": "string"},
                    "plans": {"type": "array", "items": plan_item_schema},
                },
                "required": ["evidence_tier", "script_count_reason", "plans"],
            }

            planner_prompt = f"""你是「循证动态立项总导演」。严禁调用任何工具，直接输出 1 个合法纯 JSON 对象（不要代码块包裹）。
你必须吃透下方原片的【视觉总评】【核心不足必改】【骨架6段实看画面】【全量高赞评论池】与【我方中国国内实拍团队底座】，**按真实证据密度决定本片到底值得拍几版脚本（3–9 版，宁缺毋滥，绝不硬凑 6 版！）**：
- 小样本/痛点单一（有效评论较少或只有 1–2 个独立痛点）：立项 **3–4 版**即停机；
- 常规爆款（有 2–4 个清晰矛盾/人群痛点）：立项 **5–6 版**；
- 高赞多维爆款（评论区存在多个独立高赞痛点、多组 `[But混合评]` 冲突、颜值与价格双线分化等）：立项 **7–9 版**。
- **双锚点立项铁律（无依据严禁立项）**：除 V1 可做原片爆点结构平移外，其余每一版必须同时锚定：① 继承原片哪一处真实爆点（具体秒数/动作/口播）；② 击穿评论区哪一条真实高赞痛点/疑虑（必须摘出对应 `[Cxx]` 或真实原声依据），严禁同义词换皮凑数！
- **选款铁律**：每版 `sku_tier` 必须明确绑定 `$20性价比基础款赤足鞋`（主打低试错/日常跑腿/性价比）或 `$35大牌德训改良款赤足鞋`（主打打破“像水鞋/幼儿鞋很丑”顾虑、大牌德训颜值+宽楦舒适）。
- **整片单一中国大搭景铁律**：每版 `single_china_set` 只设定**一个中国可低成本落地的统一大场景**（公司实景样板间具体布景法，或商场外景避中文招牌法），供整条脚本 6 段拍到底，绝不按分镜乱换大场景！
- `angle_type` 限选：{VALID_SCRIPT_ANGLE_OPTIONS}。
- `difficulty` 优先用 `🟢入门（不露脸·单人手机可拍）` 或 `🟠进阶（多场景/道具对比实测）`（严禁写需要欧美达人正脸出镜的 `🟡常规（真人出镜口播）`，除非极特殊需求）。

{SHARED_GUARDRAILS}
{TEAM_PRODUCTION_CONTEXT}

【原片 4T 总评与核心不足必改】
{res_ov_ready.get('summary_text', '')}
{res_ov_ready.get('issues_text', '')}

【原片骨架 6 段实看拆解】
{res_skel_ready[:3200]}

【04 表同款过往实拍 L4 复盘参考】
{l4_digest[:400]}

【原片口播与秒数】
{tctx['transcript_str']}

【系统预提炼核心矛盾 [But混合评]】
{tctx['contradiction_digest']}

【带索引全量实采高赞评论池 [Cxx]】
{tctx['indexed_comments'][:4200]}"""

            plan_res = await _run_ark_json_with_fallback(
                "循证动态立项总导演",
                planner_prompt,
                planner_schema,
                preferred_models=["deepseek-v4-pro-ga-260813", "doubao-seed-2-1-pro-260915", "deepseek-v4-1-flash-261017"],
                tier="strong",
                thinking="disabled",
                ark_timeout=60,
                fallback_agy_model=agy_asset_model,
                fallback_agy_effort="medium",
                depth_backend=depth_backend,
                preferred_agent_type=preferred_agent_type,
                fallback_model=depth_model,
                allow_tools=False,
                timings=agent_timings,
                agy_timeout=90,
            )
            raw_plans = [p for p in (plan_res.get("plans") or []) if isinstance(p, dict)][:9]
            if len(raw_plans) < 3:
                raw_plans = [
                    {
                        "version_no": 1, "short_name": "原片爆点结构平移·样板间实拍", "angle_type": "①结构平移版",
                        "sku_tier": "$20性价比基础款赤足鞋", "difficulty": "🟢入门（不露脸·单人手机可拍）",
                        "keep_anchor": "复刻原片前3秒最强视觉钩子与6段节奏", "fix_anchor": "补齐评论区最集中的实测证明与选码提醒",
                        "single_china_set": "公司样板间浅色地板铺纯色浅灰地毯+窗边自然侧光，清场无中文包装",
                    },
                    {
                        "version_no": 2, "short_name": "打破水鞋丑偏见·大牌德训颜值反差", "angle_type": "③结果前置·前后对比版",
                        "sku_tier": "$35大牌德训改良款赤足鞋", "difficulty": "🟠进阶（多场景/道具对比实测）",
                        "keep_anchor": "保留原片舒适对比核心卖点", "fix_anchor": "直击评论区嫌赤足鞋丑穿不出门的顾虑",
                        "single_china_set": "公司样板间玄关木纹地板区+纯色全身镜角落，去中化软装",
                    },
                    {
                        "version_no": 3, "short_name": "高赞质疑拆解·手机近距物理实测", "angle_type": "⑥数字与实物实测版",
                        "sku_tier": "$20性价比基础款赤足鞋", "difficulty": "🟢入门（不露脸·单人手机可拍）",
                        "keep_anchor": "承接原片宽楦零落差核心机制", "fix_anchor": "用鞋垫叠放+对折回弹直接回应评论区质疑",
                        "single_china_set": "公司样板间素色茶几/木桌桌面+柔和顶侧光，一景拍全片",
                    },
                ]
            for idx_p, p in enumerate(raw_plans, 1):
                p["version_no"] = idx_p

            stage_timings["script_planner_finished_seconds"] = round(time.monotonic() - wf_started, 2)
            stage_timings["planned_scripts_count"] = len(raw_plans)
            stage_timings["script_count_reason"] = str(plan_res.get("script_count_reason") or "")
            log(f"🧭 动态立项定编完成：{len(raw_plans)} 版（{plan_res.get('evidence_tier', '动态')}｜{stage_timings['script_planner_finished_seconds']}s），立刻 1 版 1 路全并发发射 Neon High！")

            single_location_props_spec = (
                "- `location_and_props`（**整片统一制片单 · 基于整条脚本一次搭完一景拍全片，严格按此 4 行用 JSON `\\n` 分行，让中国无短视频经验新人照抄就能拍**）：\n"
                "  `① 中国本土化整片大搭景与去中化布景：<写清在公司样板间或商场外景怎么一次布好整片大背景：铺什么地板贴/纯色地毯、窗帘灯光怎么打、撤掉哪些中式穿帮物件（中文包装/国产插座/汉字招牌等），一景拍完6段不换场>`\\n"
                "  `② 整片手机机位摆放（小白照摆）：<大白话写清同一大场景内 1–2 个手机支架的离地高度、离鞋距离、镜头朝向，以及各自拍第几镜；手模/脚模全程不露正脸>`\\n"
                "  `③ 整片必备道具清单（国内现成/件数）：<写明本版绑定的 $20性价比基础款 或 $35大牌德训改良款 赤足鞋×数量 + 对标旧鞋/纯色袜/透明软尺等国内现成道具与用途>`\\n"
                "  `④ 整片 BGM 与声音设计（CapCut商用免版权+AI配音）：<写清国际版 CapCut/TikTok CML 商用无版权 BGM 英文检索词与节奏风格、音乐音量压至-20dB、CapCut 美式 AI 配音音色与语速建议、保留哪些鞋底弯折/踩地 ASMR 真实原声与 2–3 个 CapCut 转折音效点>`"
            )

            async def _write_single_script(plan: dict) -> dict:
                vno = int(plan["version_no"])
                role_v = f"V{vno}仿写主笔"
                sku_short = "$35德训款" if "35" in str(plan.get("sku_tier") or "") else "$20基础款"
                p_single = f"""你是「03 表 V{vno} 专属仿写脚本导演」。严禁调用任何工具，直接输出 1 个合法纯 JSON 对象（直接包含以下 7 个键：`title`, `angle_type`, `difficulty`, `strategy`, `hook_and_caption`, `full_storyboard`, `location_and_props`，不要外层包装数组，不要代码块包裹，换行用 `\\n`，总字数精炼在 **1,600–2,300 字**确保极度清晰可执行）。

{SHARED_GUARDRAILS}
{TEAM_PRODUCTION_CONTEXT}

【本版专属立项指令（严格执行，不得跑偏）】：
- `title`：必须以 `{video_code}-V{vno}｜` 开头，格式 `{video_code}-V{vno}｜{plan.get('short_name', '切口简称')}（{sku_short}）`；
- `angle_type`：精准填 `{plan.get('angle_type', '①结构平移版')}`（限选：{VALID_SCRIPT_ANGLE_OPTIONS}）；
- `difficulty`：精准填 `{plan.get('difficulty', '🟢入门（不露脸·单人手机可拍）')}`（限选：`🟢入门（不露脸·单人手机可拍）` / `🟡常规（真人出镜口播）` / `🟠进阶（多场景/道具对比实测）`）；
- 本版绑定主推鞋款：**{plan.get('sku_tier', '$20性价比基础款赤足鞋')}**；
- 必须继承的原片爆点：{plan.get('keep_anchor', '')}；
- 必须击穿的评论真实痛点/漏洞：{plan.get('fix_anchor', '')}；
- 本版唯一整片中国大搭景设定：{plan.get('single_china_set', '')}。

【7 键写死格式要求】：
1. `strategy`：`① 【保留爆点】<明确写继承原片哪秒/哪处爆点 + 为什么选 {sku_short}>\\n② 【修复不足】<直接回应评论痛点与原片短板，必须附真实双语引文 【[N赞]:EN;ZH】 或 【[原片口播]:EN;ZH】>`；
2. `hook_and_caption`：`【首帧大字】\\nEN：<≤8词地道美式大字>\\n中：<中文>\\n\\n【发布简介+话题】\\nEN：<英文简介 + 4~5个精准标签，禁#fyp/#viral>\\n中：<中文对照>`；
3. {single_location_props_spec}
4. `full_storyboard`：**新版 5 列 Markdown 表（中英文口播合并分行在同个单元格！）**，表头必须一字不差使用：
   `{sync_feishu.REQUIRED_STORYBOARD_HEADER}`
   `| :--- | :--- | :--- | :--- | :--- |`
   严格 6 行，第 2 列写明：`①抓钩`、`②放大`、`③反转`、`④揭示`、`⑤证明`、`⑥行动`：
   - 第 3 列（画面动作与小白机位拍法）：基于上方唯一的中国大搭景，**用零经验小白秒懂的大白话**写清“手机摆哪/离鞋多远/手模或脚模怎么动、停几秒”，严禁晦涩摄影术语，全程不露正脸，**6 镜全在同一个大搭景内完成，绝不乱换场**；
   - 第 4 列（中英文口播合并同一格）：必须严格写成 `EN：<≤12词地道美式口播，适配CapCut AI配音，严禁医疗与绝对化违禁词><br>中：<准确中文翻译>`；
   - 第 5 列（屏幕花字与剪辑音效）：写清 CapCut 国际版双语花字与商用无版权音效卡点。

【原片视觉总评与核心不足】
{res_ov_ready.get('summary_text', '')}
{res_ov_ready.get('issues_text', '')}

【原片骨架 6 段实看拆解】
{res_skel_ready[:2600]}

【原片口播与秒数】
{tctx['transcript_str']}

【带索引实采高赞评论池 [Cxx]（引用评论必须逐字核对，严禁编造）】
{tctx['indexed_comments'][:3400]}"""

                sc_obj = await _run_depth_json(
                    role_v,
                    p_single,
                    script_schema_item,
                    depth_backend=depth_backend,
                    agy_model=agy_peak_model,
                    agy_effort=agy_effort,
                    preferred_agent_type=preferred_agent_type,
                    fallback_model=depth_model,
                    allow_tools=False,
                    timings=agent_timings,
                    timeout_sec=190,
                )
                return sc_obj

            scripts_done = await asyncio.gather(*(_write_single_script(p) for p in raw_plans))
            stage_timings["dynamic_scripts_finished_seconds"] = round(time.monotonic() - wf_started, 2)
            log(f"🎬 动态 {len(scripts_done)} 版仿写脚本（1版1路全并发 Neon High）全部完成（{stage_timings['dynamic_scripts_finished_seconds']}s）")
            return list(scripts_done)

        stage_timings["visual_launched_seconds"] = round(time.monotonic() - wf_started, 2)
        if vis_overview_task is None:
            vis_overview_task = asyncio.create_task(_job_vis_overview())
        if vis_skeleton_task is None:
            vis_skeleton_task = asyncio.create_task(_job_vis_skeleton())
        if dynamic_scripts_task is None:
            dynamic_scripts_task = asyncio.create_task(_job_dynamic_scripts_pipeline())
        log(f"🎬 豆包视觉总评 + Hydrogen Medium 骨架6段已并发发射，齐备即自动触发动态立项与1版1路仿写（{stage_timings['visual_launched_seconds']}s）")

    def _schedule_stage_bg_upsert(stage_name: str, snap: dict) -> None:
        if dry_run or run_mode == "voc_only":
            return
        fields: Dict[str, Any] = {}
        if not is_archived_done:
            fields["拆解归档状态"] = "部分可用"
        if stage_name == "metadata":
            if not existing_title or "Pending" in existing_title or "待本机 Orca" in existing_title or "待拆解视频" in existing_title:
                handle = str(snap.get("author_handle") or "@未知账号")
                cap = re.sub(r"#\S+", "", str(snap.get("caption_and_hashtags") or "")).strip()[:28]
                fields["视频编号与标题"] = f"{video_code}｜{handle} {cap or '待拆解视频'} / Pending Breakdown"
            if snap.get("play_count") or snap.get("digg_count") or snap.get("comment_count"):
                fields["播放量+互动量+互动率"] = sync_feishu.format_play_metrics_col(snap)
            cover = str(snap.get("video_cover_url") or "")
            if cover.startswith("https://"):
                fields["原片封面链接"] = cover
            if snap.get("publish_date") and snap.get("publish_date") != snap.get("snapshot_date"):
                fields["发布日期"] = str(snap["publish_date"])
        elif stage_name == "comments" and snap.get("comments_markdown"):
            fields["评论区高价值原声摘录"] = str(snap["comments_markdown"])
        if fields:
            bg_sync_tasks.append(asyncio.create_task(_safe_upsert(fields)))

    # --- 执行：已有完整 ex_data 或 流式启动 extract_video.py ---
    if ex_data is not None:
        stage_timings["metadata_ready_sec"] = 0.0
        stage_timings["comments_ready_sec"] = 0.0
        stage_timings["transcript_ready_sec"] = 0.0
        stage_timings["frames_ready_sec"] = 0.0
        _launch_text_wave(ex_data, str(ex_data.get("on_screen_ocr_summary") or ""))
        _launch_visual_and_frames(ex_data)
    else:
        media_py = board_queue._find_media_python()
        progress_dir = os.path.join(out_dir, f"progress_{os.getpid()}_{time.time_ns()}")
        os.makedirs(progress_dir, exist_ok=True)
        cmd = [media_py, EXTRACT_SCRIPT, source_url, "--out", out_dir, "--frames", "--transcribe", "--lang", "auto", "--progress-dir", progress_dir]
        proc = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.PIPE
        )
        proc_comm_task = asyncio.create_task(proc.communicate())

        seen_stages: Dict[str, dict] = {}
        stage_names = ("metadata", "comments", "transcript", "frames", "complete")
        while not proc_comm_task.done() or any(
            os.path.isfile(os.path.join(progress_dir, f"{st}.json")) and st not in seen_stages
            for st in stage_names
        ):
            for st in stage_names:
                pfile = os.path.join(progress_dir, f"{st}.json")
                if st in seen_stages or not os.path.isfile(pfile):
                    continue
                try:
                    snap = json.load(open(pfile, "r", encoding="utf-8"))
                except Exception:
                    continue
                seen_stages[st] = snap
                now_sec = round(time.monotonic() - wf_started, 2)
                if st != "complete":
                    stage_timings[f"{st}_ready_sec"] = now_sec
                    stage_timings["extract_stage_seconds"][st] = float(snap.get("elapsed_seconds") or now_sec)
                if st in ("metadata", "comments"):
                    _schedule_stage_bg_upsert(st, snap)
                if not text_tasks and (
                    {"metadata", "comments", "transcript"}.issubset(seen_stages.keys())
                    or "complete" in seen_stages
                ):
                    ordered_stages = sorted(
                        seen_stages.values(),
                        key=lambda s: float(s.get("elapsed_seconds") or 0),
                    )
                    merged_text_snap = {}
                    for snap_item in ordered_stages:
                        merged_text_snap.update(snap_item)
                    c_snap = seen_stages.get("comments") or {}
                    for ck in ("comments_summary", "comments_markdown", "purchase_intent_stats", "comment_cleaning"):
                        if c_snap.get(ck):
                            merged_text_snap[ck] = c_snap[ck]
                    t_snap = seen_stages.get("transcript") or {}
                    if (t_snap.get("transcript") or {}).get("ok"):
                        merged_text_snap["transcript"] = t_snap["transcript"]
                    _launch_text_wave(merged_text_snap, str(merged_text_snap.get("on_screen_ocr_summary") or ""))
                if st == "frames" and (vis_overview_task is None or vis_skeleton_task is None):
                    _launch_visual_and_frames(snap)

            if not proc_comm_task.done():
                await asyncio.sleep(0.05)

        _, err_b = await proc_comm_task
        stage_timings["extract_complete_sec"] = round(time.monotonic() - wf_started, 2)
        if proc.returncode != 0 or not os.path.isfile(extract_json):
            raise RuntimeError(f"流式采集失败: {err_b.decode('utf-8', errors='replace')[-600:]}")
        ex_data = json.load(open(extract_json, "r", encoding="utf-8"))

        # 兜底：若某个环节未通过进度文件触发（如无声视频跳过某些阶段），用最终 extract_result.json 立刻补发
        if not text_tasks:
            _launch_text_wave(ex_data, str(ex_data.get("on_screen_ocr_summary") or ""))
        if vis_overview_task is None or vis_skeleton_task is None:
            _launch_visual_and_frames(ex_data)

    phase("Phase 1：并发汇聚全维洞察 + 02/03 资产与确定性规整")

    if run_mode == "voc_only":
        await asyncio.gather(*text_tasks.values())
        if bg_sync_tasks:
            await asyncio.gather(*bg_sync_tasks, return_exceptions=True)
        stage_timings["total_seconds"] = round(time.monotonic() - wf_started, 2)
        return {"ok": True, "mode": "voc_only", "record_id": record_id, "video_code": video_code, "stage_timings": stage_timings}

    ordered_keys = ["comments", "aud", "voc", "fission", "assets"]
    text_res_list, res_ov, res_skel, dynamic_scripts = await asyncio.gather(
        asyncio.gather(*(text_tasks[k] for k in ordered_keys)),
        vis_overview_task,  # type: ignore[arg-type]
        vis_skeleton_task,  # type: ignore[arg-type]
        dynamic_scripts_task,  # type: ignore[arg-type]
    )
    text_res = dict(zip(ordered_keys, text_res_list))
    res_visual = {**res_ov, "skeleton_text": res_skel}

    stage_timings["ai_wave_finished_seconds"] = round(time.monotonic() - wf_started, 2)

    stage2_payload = {
        "voc_audience_text": text_res["aud"]["voc_audience_text"],
        "voc_pain_text": text_res["voc"]["voc_pain_text"],
        "pain_point_fission_text": text_res["fission"]["pain_point_fission_text"],
    }
    with open(os.path.join(out_dir, "stage2_voc.json"), "w", encoding="utf-8") as sf2:
        json.dump(stage2_payload, sf2, ensure_ascii=False, indent=2)

    comments_md_raw = str((ex_data or {}).get("comments_markdown") or "")
    if extra_comments:
        comments_md_raw += "\n\n【人工/外部补充评论】\n" + extra_comments

    full_breakdown = sync_feishu.normalize_breakdown_formatting({
        **res_visual,
        "comments_markdown_enriched": text_res["comments"].get("comments_markdown_enriched") or comments_md_raw,
        **stage2_payload,
        "assets": (text_res["assets"].get("assets") or [])[:3],
        "scripts": list(dynamic_scripts or [])[:9],
    })

    # 结合原始提取数据执行 01 表全字段防幻觉与规范校验 + 最多 2 轮单字段极速靶向自愈（优先方舟 ~10s，回退 Hydrogen Low）
    final_ev_pack = insight_guardrails.build_structured_evidence_pack(ex_data or {}, extra_comments)
    field_repair_specs = [
        ("voc_audience_text", "01表【受众画像洞察】", ("受众画像",)),
        ("voc_pain_text", "01表【痛点/痒点/爽点转化洞察（VOC）】", ("痛点VOC", "痛点/痒点", "底层消费洞察")),
        ("pain_point_fission_text", "01表【核心痛点多维裂变】", ("裂变",)),
        ("issues_text", "01表【核心不足与必改清单】", ("核心不足",)),
        ("skeleton_text", "01表【骨架6段拆解】", ("骨架6段", "01 首帧花字", "02 原片简介")),
    ]
    for _round in range(2):
        errs_01 = (
            sync_feishu.validate_breakdown_schema(full_breakdown, stage="analysis", extract_data=ex_data, extra_comments=extra_comments)
            + sync_feishu.validate_breakdown_schema(full_breakdown, stage="voc", extract_data=ex_data, extra_comments=extra_comments)
        )
        if not errs_01:
            break
        repair_coros = []
        repair_meta = []
        for fkey, flabel, match_tokens in field_repair_specs:
            matched_errs = [e for e in errs_01 if any(tk in e for tk in match_tokens)]
            cur_val = str(full_breakdown.get(fkey) or "").strip()
            if not matched_errs or not cur_val:
                continue
            rprompt = insight_guardrails.build_targeted_repair_prompt(flabel, cur_val, matched_errs, final_ev_pack)
            repair_meta.append((fkey, flabel))
            repair_coros.append(
                _run_ark_md_with_fallback(
                    f"靶向修复:{flabel}",
                    rprompt,
                    fkey,
                    preferred_models=["deepseek-v4-pro-ga-260813", "doubao-seed-2-1-pro-260915"],
                    tier="strong",
                    thinking="disabled",
                    ark_timeout=55,
                    fallback_agy_model=agy_repair_model,
                    fallback_agy_effort=agy_repair_effort,
                    depth_backend=depth_backend,
                    preferred_agent_type=preferred_agent_type,
                    fallback_model=depth_model,
                    timings=agent_timings,
                    agy_timeout=75,
                )
            )
        if not repair_coros:
            break
        log(f"⚠️ 第 {_round + 1} 轮检测到 01 表校验/幻觉瑕疵，触发火山方舟字段级极速靶向修复：{[m[0] for m in repair_meta]}")
        repaired_vals = await asyncio.gather(*repair_coros)
        updated_01_patch: Dict[str, Any] = {}
        for (fkey, _), new_val in zip(repair_meta, repaired_vals):
            if new_val and len(new_val.strip()) >= 40:
                full_breakdown[fkey] = new_val.strip()
        full_breakdown = sync_feishu.normalize_breakdown_formatting(full_breakdown)
        for fkey, _ in repair_meta:
            if fkey in ("voc_audience_text", "voc_pain_text", "pain_point_fission_text"):
                updated_01_patch.update(sync_feishu._build_voc_fields({fkey: full_breakdown.get(fkey, "")}))
            elif fkey == "issues_text":
                updated_01_patch["核心不足与必改清单（评论洞察）"] = full_breakdown.get("issues_text", "")
            elif fkey == "skeleton_text":
                updated_01_patch["骨架6段拆解（优势与不足诊断）"] = full_breakdown.get("skeleton_text", "")
        await _safe_upsert(updated_01_patch)

    # 校验 02/03 剩余边界瑕疵（严格拆分 02 资产与 03 单条脚本局部修复，避免 1 条资产小错拖着全量脚本重写）
    for _lib_round in range(2):
        lib_errs = sync_feishu.validate_breakdown_schema(
            full_breakdown, stage="library", extract_data=ex_data, extra_comments=extra_comments
        )
        if not lib_errs:
            break
        asset_errs = [e for e in lib_errs if "02表" in e]
        script_errs = [e for e in lib_errs if "03表" in e]
        log(f"⚠️ 第 {_lib_round + 1} 轮检测到 02/03 局部瑕疵（02:{len(asset_errs)} / 03:{len(script_errs)}），触发精准定点修复：{lib_errs[:4]}")

        if asset_errs and full_breakdown.get("assets"):
            a_repair_prompt = insight_guardrails.build_targeted_repair_prompt(
                "02表爆点资产",
                json.dumps({"assets": full_breakdown["assets"]}, ensure_ascii=False),
                asset_errs,
                final_ev_pack,
            ) + "\n\n【重要】直接输出 1 个合法纯 JSON 对象 `{assets}`（不要代码块包裹）。"
            a_res = await _run_ark_json_with_fallback(
                f"02资产靶向修复R{_lib_round + 1}",
                a_repair_prompt,
                {"type": "object", "properties": {"assets": {"type": "array", "items": asset_schema_item}}, "required": ["assets"]},
                preferred_models=["deepseek-v4-pro-ga-260813", "doubao-seed-2-1-pro-260915"],
                tier="strong",
                thinking="disabled",
                ark_timeout=55,
                fallback_agy_model=agy_repair_model,
                fallback_agy_effort=agy_repair_effort,
                depth_backend=depth_backend,
                preferred_agent_type=preferred_agent_type,
                fallback_model=depth_model,
                allow_tools=False,
                timings=agent_timings,
                agy_timeout=75,
            )
            full_breakdown["assets"] = (a_res.get("assets") or [])[:3]

        if script_errs and full_breakdown.get("scripts"):
            bad_indices = sorted({
                int(m.group(1)) - 1
                for e in script_errs
                for m in [re.search(r"03表第\s*(\d+)\s*版", e)]
                if m and 0 <= int(m.group(1)) - 1 < len(full_breakdown["scripts"])
            })
            if not bad_indices:
                bad_indices = list(range(len(full_breakdown["scripts"])))

            async def _repair_one_script(sidx: int) -> tuple:
                sc_err_sub = [e for e in script_errs if f"第 {sidx + 1} 版" in e or f"第{sidx + 1}版" in e] or script_errs
                sp = insight_guardrails.build_targeted_repair_prompt(
                    f"03表第{sidx + 1}版仿写脚本",
                    json.dumps(full_breakdown["scripts"][sidx], ensure_ascii=False),
                    sc_err_sub,
                    final_ev_pack,
                ) + "\n\n【重要】直接输出修复后的单个合法纯 JSON 对象（含 7 个键，不要代码块包裹）。"
                fixed = await _run_ark_json_with_fallback(
                    f"03脚本V{sidx + 1}靶向修复R{_lib_round + 1}",
                    sp,
                    script_schema_item,
                    preferred_models=["deepseek-v4-pro-ga-260813", "doubao-seed-2-1-pro-260915"],
                    tier="strong",
                    thinking="disabled",
                    ark_timeout=55,
                    fallback_agy_model=agy_repair_model,
                    fallback_agy_effort=agy_repair_effort,
                    depth_backend=depth_backend,
                    preferred_agent_type=preferred_agent_type,
                    fallback_model=depth_model,
                    allow_tools=False,
                    timings=agent_timings,
                    agy_timeout=75,
                )
                return sidx, fixed

            repaired_pairs = await asyncio.gather(*(_repair_one_script(i) for i in bad_indices))
            for sidx, fixed_sc in repaired_pairs:
                if isinstance(fixed_sc, dict) and fixed_sc.get("full_storyboard"):
                    full_breakdown["scripts"][sidx] = fixed_sc

        full_breakdown = sync_feishu.normalize_breakdown_formatting(full_breakdown)

    with open(os.path.join(out_dir, "breakdown.json"), "w", encoding="utf-8") as bf:
        json.dump(full_breakdown, bf, ensure_ascii=False, indent=2)

    if bg_sync_tasks:
        await asyncio.gather(*bg_sync_tasks, return_exceptions=True)
    if upload_task is not None:
        await upload_task

    if dry_run:
        ca, cs = 0, 0
    else:
        ca, cs = await asyncio.to_thread(
            sync_feishu.sync_library_tables,
            BASE_TOKEN,
            TBL_01,
            TBL_02,
            TBL_03,
            record_id,
            video_code,
            full_breakdown,
            force_assets_scripts=force_rerun,
            replace_existing_scripts=replace_existing_scripts,
        )

    lock_file = os.path.join(out_dir, ".running.lock")
    if os.path.isfile(lock_file):
        try:
            os.remove(lock_file)
        except OSError:
            pass

    stage_timings["total_seconds"] = round(time.monotonic() - wf_started, 2)
    with open(os.path.join(out_dir, "timing_report.json"), "w", encoding="utf-8") as tf:
        json.dump(stage_timings, tf, ensure_ascii=False, indent=2)
    log(f"全部归档完成（01+02[{ca}]+03[{cs}]），总耗时 {stage_timings['total_seconds']}s" + ("｜建议更新06表Mode B" if mode_b_rec else ""))
    return {
        "ok": True,
        "dry_run": dry_run,
        "record_id": record_id,
        "video_code": video_code,
        "assets_count": len(full_breakdown["assets"]),
        "scripts_count": len(full_breakdown["scripts"]),
        "created_assets": ca,
        "created_scripts": cs,
        "mode_b_refresh_recommended": mode_b_rec,
        "stage_timings": stage_timings,
    }


await _main()
