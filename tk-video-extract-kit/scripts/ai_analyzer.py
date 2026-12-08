#!/usr/bin/env python3
"""
本地多模态 AI 自动探测与深度拆解引擎（零额外 pip 依赖，纯 Python 标准库）

设计目标：
当任意同事解压本工具包后，本脚本自动探测当前电脑已具备的多模态 AI 能力，
将「真实关键帧截图（最多5张JPG）+ Whisper口播逐字稿 + 全部实采评论 + 写死列规范」
一并送给多模态大模型做「看图+听词+读评论」全维度洞察，并输出通过强格式校验的 breakdown.json。

自动探测优先级（从高到低）：
1. 本地配置/环境变量中的多模态视觉 API（真看图，最稳定、跨平台通用）：
   - GEMINI_API_KEY      -> Google Gemini Vision (默认 gemini-2.5-pro)
   - DASHSCOPE_API_KEY   -> 阿里云通义千问 Qwen-VL (默认 qwen-vl-max)
   - ARK_API_KEY         -> 火山方舟豆包视觉 Doubao-Vision (需配 ARK_VISION_MODEL)
   - OPENAI_API_KEY      -> OpenAI / OpenRouter / Kimi / 硅基流动 / OneAPI 等兼容视觉接口 (默认 gpt-4o)
   - ANTHROPIC_API_KEY   -> Claude Vision API (默认 claude-sonnet-4-20250514)
2. 当前电脑已安装并登录的本地 AI Agent CLI（免另填 API Key）：
   - claude (Claude Code CLI，支持读取本地关键帧图片)
   - gemini (Gemini CLI，支持读取本地文件)
   - codex  (Codex CLI)
3. 若均未配置，给出清晰检测结果与 3 种一键接入方案（配置 .env / 一键安装技能到本机 AI 工具 / 妙搭云端兜底）。
"""

import argparse
import base64
import concurrent.futures
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

KIT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, SCRIPTS_DIR)
import insight_guardrails  # noqa: E402
import sync_feishu  # noqa: E402
import unified_validator  # noqa: E402

SCHEMA_SPEC_PATH = os.path.join(KIT_ROOT, "schemas", "table_schema_spec.md")
ENV_FILE_PATH = os.path.join(KIT_ROOT, ".env")

REQUIRED_SKELETON_HEADER = (
    "| 骨架段落与秒数 | 原片口播稿（英/中） | 原片画面描述 | 为什么爆（骨肉皮·4T优势） | "
    "不足之处（短板+实拍核验） | 我方拍片怎么改（文案+动作） |"
)
REQUIRED_STORYBOARD_HEADER = (
    "| 镜号与秒数 | 骨架段落 | 画面动作与小白机位拍法 | 中英文口播(EN≤12词/AI配音) | 屏幕花字与剪辑音效 |"
)
LEGACY_STORYBOARD_HEADER = (
    "| 镜号与秒数 | 骨架段落 | 画面动作与机位拍法 | 英文口播(≤12词) | 中文翻译 | 屏幕花字与音效 |"
)
REQUIRED_STAGES = ["①抓钩", "②放大", "③反转", "④揭示", "⑤证明", "⑥行动"]
BANNED_RE = re.compile(
    r"\b(cure|cures|cured|treat|treats|heal|heals|miracle|best|painfree|pain-free|deforming|deform)\b|100%|#fyp|#viral",
    re.IGNORECASE,
)


def load_dotenv(path: str = ENV_FILE_PATH) -> Dict[str, str]:
    loaded: Dict[str, str] = {}
    if not os.path.isfile(path):
        return loaded
    try:
        with open(path, "r", encoding="utf-8") as f:
            for raw_line in f:
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                k = k.strip()
                v = v.strip().strip('"').strip("'")
                if k and v and k not in os.environ:
                    os.environ[k] = v
                    loaded[k] = v
    except Exception:
        pass
    return loaded


def detect_available_backends() -> List[Dict[str, Any]]:
    """探测当前电脑所有可用的多模态 AI 后端（按优先级排序）。"""
    load_dotenv()
    backends: List[Dict[str, Any]] = []

    if os.environ.get("GEMINI_API_KEY", "").strip():
        backends.append({
            "id": "api:gemini",
            "kind": "vision_api",
            "name": "Google Gemini 多模态视觉 API",
            "model": os.environ.get("AI_VISION_MODEL") or os.environ.get("GEMINI_MODEL") or "gemini-2.5-pro",
            "multimodal": True,
        })

    if os.environ.get("DASHSCOPE_API_KEY", "").strip():
        backends.append({
            "id": "api:dashscope",
            "kind": "vision_api",
            "name": "阿里云通义千问 Qwen-VL 多模态 API",
            "model": os.environ.get("AI_VISION_MODEL") or os.environ.get("DASHSCOPE_MODEL") or "qwen-vl-max",
            "multimodal": True,
        })

    if os.environ.get("ARK_API_KEY", "").strip() and (
        os.environ.get("ARK_VISION_MODEL", "").strip() or os.environ.get("AI_VISION_MODEL", "").strip()
    ):
        backends.append({
            "id": "api:ark",
            "kind": "vision_api",
            "name": "火山方舟豆包视觉 Doubao-Vision API",
            "model": os.environ.get("ARK_VISION_MODEL") or os.environ.get("AI_VISION_MODEL") or "",
            "multimodal": True,
        })

    if os.environ.get("OPENAI_API_KEY", "").strip():
        base_url = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
        backends.append({
            "id": "api:openai_compat",
            "kind": "vision_api",
            "name": f"OpenAI 兼容多模态 API ({base_url})",
            "model": os.environ.get("AI_VISION_MODEL") or os.environ.get("OPENAI_MODEL") or "gpt-4o",
            "multimodal": True,
        })

    if os.environ.get("ANTHROPIC_API_KEY", "").strip():
        backends.append({
            "id": "api:anthropic",
            "kind": "vision_api",
            "name": "Anthropic Claude 多模态视觉 API",
            "model": os.environ.get("AI_VISION_MODEL") or os.environ.get("ANTHROPIC_MODEL") or "claude-sonnet-4-20250514",
            "multimodal": True,
        })

    for cli_name, label in [
        ("claude", "本机 Claude Code 多模态 CLI"),
        ("gemini", "本机 Gemini CLI"),
        ("codex", "本机 Codex CLI"),
    ]:
        cli_path = shutil.which(cli_name)
        if cli_path:
            backends.append({
                "id": f"cli:{cli_name}",
                "kind": "local_cli",
                "name": f"{label} ({cli_path})",
                "model": cli_name,
                "multimodal": True,
            })

    return backends


def detect_desktop_ai_apps() -> List[Dict[str, str]]:
    """探测本机已安装的多模态桌面 AI 客户端（重点支持 WorkBuddy 与 豆包）。"""
    import platform
    sys_name = platform.system()
    home = os.path.expanduser("~")
    found: List[Dict[str, str]] = []

    if sys_name == "Darwin":
        candidates = [
            ("workbuddy", "WorkBuddy 客户端", "/Applications/WorkBuddy.app", os.path.join(home, ".workbuddy")),
            ("doubao", "豆包客户端 (Doubao)", "/Applications/Doubao.app", os.path.join(home, "Library", "Application Support", "Doubao")),
            ("doubao_cn", "豆包客户端", "/Applications/豆包.app", os.path.join(home, "Doubao")),
            ("orca", "Orca / Antigravity", "/Applications/Orca.app", os.path.join(home, ".orca")),
            ("cursor", "Cursor", "/Applications/Cursor.app", os.path.join(home, ".cursor")),
        ]
        seen = set()
        for cid, name, app_path, data_dir in candidates:
            key = "doubao" if cid.startswith("doubao") else cid
            if key in seen:
                continue
            if os.path.isdir(app_path) or os.path.isdir(data_dir):
                seen.add(key)
                found.append({
                    "id": key,
                    "name": name,
                    "app_path": app_path if os.path.isdir(app_path) else "",
                    "data_dir": data_dir if os.path.isdir(data_dir) else "",
                })
    elif sys_name == "Windows":
        local_app = os.environ.get("LOCALAPPDATA", os.path.join(home, "AppData", "Local"))
        roaming_app = os.environ.get("APPDATA", os.path.join(home, "AppData", "Roaming"))
        win_candidates = [
            ("workbuddy", "WorkBuddy 客户端", [
                os.path.join(local_app, "Programs", "WorkBuddy", "WorkBuddy.exe"),
                os.path.join(local_app, "WorkBuddy", "WorkBuddy.exe"),
            ], os.path.join(home, ".workbuddy")),
            ("doubao", "豆包客户端 (Doubao)", [
                os.path.join(local_app, "Doubao", "Doubao.exe"),
                os.path.join(local_app, "Programs", "Doubao", "Doubao.exe"),
            ], os.path.join(local_app, "Doubao")),
            ("cursor", "Cursor", [
                os.path.join(local_app, "Programs", "cursor", "Cursor.exe"),
            ], os.path.join(roaming_app, "Cursor")),
        ]
        for cid, name, exes, data_dir in win_candidates:
            exe_hit = next((p for p in exes if os.path.isfile(p)), "")
            if exe_hit or os.path.isdir(data_dir):
                found.append({
                    "id": cid,
                    "name": name,
                    "app_path": exe_hit,
                    "data_dir": data_dir if os.path.isdir(data_dir) else "",
                })
    return found


def detect_skill_hosts() -> List[Dict[str, str]]:
    """探测本机已安装的 AI 客户端技能目录（重点覆盖 WorkBuddy 与 豆包）。"""
    import platform
    home = os.path.expanduser("~")
    sys_name = platform.system()
    candidates: List[Tuple[str, str, bool]] = [
        ("WorkBuddy 客户端技能目录", os.path.join(home, ".workbuddy", "skills"), os.path.isdir(os.path.join(home, ".workbuddy")) or os.path.isdir("/Applications/WorkBuddy.app")),
        ("CodeBuddy / WorkBuddy CLI", os.path.join(home, ".codebuddy", "skills"), os.path.isdir(os.path.join(home, ".codebuddy"))),
        ("豆包用户技能目录", os.path.join(home, "Doubao", "skills"), os.path.isdir(os.path.join(home, "Doubao")) or os.path.isdir("/Applications/Doubao.app")),
        ("Antigravity / 通用 Agent", os.path.join(home, ".agents", "skills"), os.path.isdir(os.path.join(home, ".agents"))),
        ("Antigravity CLI 全局", os.path.join(home, ".gemini", "antigravity-cli", "skills"), os.path.isdir(os.path.join(home, ".gemini", "antigravity-cli"))),
        ("Gemini / Antigravity 全局", os.path.join(home, ".gemini", "skills"), os.path.isdir(os.path.join(home, ".gemini"))),
        ("Claude Code", os.path.join(home, ".claude", "skills"), os.path.isdir(os.path.join(home, ".claude"))),
        ("Codex", os.path.join(home, ".codex", "skills"), os.path.isdir(os.path.join(home, ".codex"))),
        ("Cursor", os.path.join(home, ".cursor", "skills"), os.path.isdir(os.path.join(home, ".cursor"))),
    ]
    if sys_name == "Darwin":
        doubao_agent = os.path.join(home, "Library", "Application Support", "Doubao", "Default", ".doubao", "agent_mode", "workspace", ".skills")
        candidates.insert(3, ("豆包 Agent 模式技能目录", doubao_agent, os.path.isdir(os.path.dirname(doubao_agent)) or os.path.isdir(doubao_agent)))
    elif sys_name == "Windows":
        local_app = os.environ.get("LOCALAPPDATA", os.path.join(home, "AppData", "Local"))
        doubao_win = os.path.join(local_app, "Doubao", "User Data", "Default", ".doubao", "agent_mode", "workspace", ".skills")
        candidates.insert(3, ("豆包 Agent 模式技能目录", doubao_win, os.path.isdir(os.path.dirname(doubao_win)) or os.path.isdir(doubao_win)))

    found: List[Dict[str, str]] = []
    seen_dirs = set()
    for label, target, exists_hint in candidates:
        if target in seen_dirs:
            continue
        if exists_hint or os.path.isdir(target):
            seen_dirs.add(target)
            found.append({"label": label, "dir": target})
    return found


def install_skills_to_local_ai() -> List[str]:
    """将工具包内 3 套完整技能复制安装到本机已探测到的 WorkBuddy / 豆包 / AI 工具目录，并自动写入当前解压绝对路径。"""
    src_root = os.path.join(KIT_ROOT, "skills")
    hosts = detect_skill_hosts()
    if not hosts:
        default_dir = os.path.join(os.path.expanduser("~"), ".agents", "skills")
        hosts = [{"label": "通用 Agent 技能目录", "dir": default_dir}]

    installed: List[str] = []
    skill_names = [
        d for d in os.listdir(src_root)
        if os.path.isdir(os.path.join(src_root, d))
    ]
    for h in hosts:
        dst_base = h["dir"]
        os.makedirs(dst_base, exist_ok=True)
        for sname in skill_names:
            src_s = os.path.join(src_root, sname)
            dst_s = os.path.join(dst_base, sname)
            if os.path.islink(dst_s):
                os.unlink(dst_s)
            elif os.path.isdir(dst_s):
                shutil.rmtree(dst_s)
            shutil.copytree(src_s, dst_s)
            # 动态将 SKILL.md 中的 {{KIT_ROOT}} 替换为当前电脑解压后的真实绝对路径
            for root_dir, _, files in os.walk(dst_s):
                for fn in files:
                    if fn.endswith(".md"):
                        fpath = os.path.join(root_dir, fn)
                        try:
                            with open(fpath, "r", encoding="utf-8") as rf:
                                txt = rf.read()
                            if "{{KIT_ROOT}}" in txt:
                                with open(fpath, "w", encoding="utf-8") as wf:
                                    wf.write(txt.replace("{{KIT_ROOT}}", KIT_ROOT))
                        except Exception:
                            pass
        installed.append(f"{h['label']} -> {dst_base} ({', '.join(skill_names)})")
    return installed


def encode_image_b64(path: str) -> Optional[str]:
    if not path or not os.path.isfile(path):
        return None
    with open(path, "rb") as f:
        return base64.b64encode(f.read()).decode("ascii")


def build_prompt(extract_data: Dict[str, Any], video_code: str, frame_paths: List[str], include_paths: bool = False) -> str:
    spec_text = ""
    if os.path.isfile(SCHEMA_SPEC_PATH):
        with open(SCHEMA_SPEC_PATH, "r", encoding="utf-8") as sf:
            spec_text = sf.read()

    tr = extract_data.get("transcript") or {}
    if isinstance(tr, dict) and tr.get("ok"):
        segs = tr.get("segments") or []
        transcript_text = "\n".join(
            f"- {s.get('start', 0)}–{s.get('end', 0)}s: {s.get('text', '')}" for s in segs
        ) or str(tr.get("full_text") or "")
    else:
        transcript_text = "（本机未执行 Whisper 转录或视频无语音口播，严禁编造未听到的台词）"

    frame_note = ""
    if frame_paths:
        if include_paths:
            frame_note = "请务必先用读图工具逐张查看以下真实关键帧图片，再核对声画是否一致、屏幕烧录花字与画面道具动作：\n" + "\n".join(
                f"- {os.path.abspath(p)}" for p in frame_paths
            )
        else:
            frame_note = f"本次请求已随消息附上 {len(frame_paths)} 张按时间顺序抽取的真实关键帧截图（" + ", ".join(
                os.path.basename(p) for p in frame_paths
            ) + "），请逐张细看画面动作、道具、烧录花字与声画一致性！"
    else:
        frame_note = "（本次未提供关键帧截图，严禁编造未看到的画面细节，须明确标注“未提供画面帧”）"

    video_summary = {
        "video_code": video_code,
        "source_url": extract_data.get("source_url"),
        "platform": extract_data.get("platform"),
        "author_handle": extract_data.get("author_handle"),
        "author_nickname": extract_data.get("author_nickname"),
        "publish_date": extract_data.get("publish_date"),
        "duration_sec": extract_data.get("duration_sec"),
        "caption_and_hashtags": extract_data.get("caption_and_hashtags"),
        "music_title": extract_data.get("music_title"),
        "play_count": extract_data.get("play_count"),
        "digg_count": extract_data.get("digg_count"),
        "comment_count": extract_data.get("comment_count"),
        "collect_count": extract_data.get("collect_count"),
        "share_count": extract_data.get("share_count"),
        "engagement_rate": extract_data.get("engagement_rate"),
        "snapshot_date": extract_data.get("snapshot_date"),
    }

    comments_md = str(extract_data.get("comments_markdown") or "未获取到评论正文")
    if len(comments_md) > 12000:
        comments_md = comments_md[:12000] + "\n...(评论过长已截断)"

    return f"""你是团队首席 TikTok 爆款视频多模态拆解总监（精通文案骨肉皮原理、4T四力模型、骨架6段脚本与 review-analyzer-skill 评论 VOC 洞察）。

你的任务：结合下面提供的【真实关键帧截图】+【元数据】+【Whisper 口播逐字稿】+【全部实采评论】，严格按照《全列写死输出规范》输出 1 个**纯 JSON 对象**（禁止在 JSON 外写多余说明文字）。

{frame_note}

=== 强制遵守的全列写死输出规范 ===
{spec_text}

=== 待拆解视频真实数据（编号前缀：{video_code}） ===
【元数据 JSON】
{json.dumps(video_summary, ensure_ascii=False, indent=2)}

【Whisper 口播逐字稿（带秒数）】
{transcript_text}

【实采评论区原声】
{comments_md}

=== 最终检查清单（输出 JSON 前必须自检） ===
1. `skeleton_text` 顶部两行必须以 `【首帧花字标题】` 和 `【原片简介+话题】` 开头；下方表格表头必须一字不差为：
   `{REQUIRED_SKELETON_HEADER}`
   且必须包含 `①抓钩`、`②放大`、`③反转`、`④揭示`、`⑤证明`、`⑥行动` 共 6 行（缺失标 `【缺段】`）。
2. `assets` 严选 1–3 条核心爆点（最多 1 个骨架 + 2 个高光零件），名称均以 `{video_code}-` 开头；`scripts` 必须正好 6 条（V1–V6），标题均以 `{video_code}-V` 开头，且每条 `full_storyboard` 表头必须一字不差为：
   `{REQUIRED_STORYBOARD_HEADER}`
3. 严禁出现医疗或绝对化词（cure/treat/heal/miracle/best/painfree/deforming/100%）与 #fyp/#viral。
4. **原视频外文必带中文翻译铁律**：凡从原视频抓取的任意外文原文（首帧花字、原片简介+话题、原片口播、评论区高信号表及已过滤留档中的外文文字），必须紧随附带中文翻译（`原文：... / 中文翻译：...` 或 `中文：`）；仅针对原视频抓取原文生效。
5. 只返回合法 JSON 对象，键名严格遵循规范中的 breakdown.json 契约。
"""


def extract_json_object(raw_text: str) -> Dict[str, Any]:
    cleaned = raw_text.strip()
    m = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, re.IGNORECASE)
    if m:
        cleaned = m.group(1).strip()
    first = cleaned.find("{")
    last = cleaned.rfind("}")
    if first >= 0 and last > first:
        cleaned = cleaned[first : last + 1]
    return json.loads(cleaned)


def validate_breakdown_dict(bd: Dict[str, Any]) -> Tuple[bool, List[str]]:
    errors: List[str] = []
    if not isinstance(bd, dict):
        return False, ["顶层结构不是 JSON 对象"]

    summary = str(bd.get("summary_text") or "")
    for dim in ("吸引力", "信任力", "诱惑力", "行动力"):
        if dim not in summary:
            errors.append(f"01表为什么能爆缺少 4T 维度：{dim}")

    skel = str(bd.get("skeleton_text") or "")
    if "【首帧花字标题】" not in skel or "【原片简介+话题】" not in skel:
        errors.append("01表骨架6段拆解缺少顶部两行【首帧花字标题】或【原片简介+话题】")
    if REQUIRED_SKELETON_HEADER not in skel:
        errors.append(f"01表骨架6段拆解表头不符合写死规范，必须为：{REQUIRED_SKELETON_HEADER}")
    for st in REQUIRED_STAGES:
        if st not in skel:
            errors.append(f"01表骨架6段拆解缺少必含段落行：{st}")

    for req_field in ("issues_text", "voc_audience_text", "voc_pain_text"):
        if not str(bd.get(req_field) or "").strip():
            errors.append(f"缺少必填字段：{req_field}")

    assets = bd.get("assets") or []
    if not isinstance(assets, list) or len(assets) < 1:
        errors.append("02表爆点资产 assets 至少需包含 1–3 条核心爆点")

    scripts = bd.get("scripts") or []
    if not isinstance(scripts, list) or len(scripts) < 6:
        errors.append("03表仿写脚本 scripts 数量不足（要求 6 版 V1–V6）")
    else:
        for idx, sc in enumerate(scripts, 1):
            sb = str((sc or {}).get("full_storyboard") or "")
            if REQUIRED_STORYBOARD_HEADER not in sb:
                errors.append(f"03表第 {idx} 版脚本分镜表头不符合写死 6 列规范")

    return len(errors) == 0, errors


def http_post_json(url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: int = 180) -> Dict[str, Any]:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    # 国内直连 API（火山方舟 / 百炼 / 智谱等）绕过海外代理，避免绕路北美导致读超时
    is_cn_direct = any(dom in url.lower() for dom in ("volces.com", "volcengine.com", "aliyuncs.com", "bigmodel.cn"))
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({})) if is_cn_direct else urllib.request.build_opener()
    try:
        with opener.open(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="ignore")[:600]
        raise RuntimeError(f"HTTP {e.code}: {err_body}")


def call_openai_compat_vision(
    base_url: str,
    api_key: str,
    model: str,
    prompt: str,
    frame_paths: List[str],
    json_mode: bool = False,
    thinking: Optional[str] = None,
    timeout: int = 120,
) -> str:
    content: List[Dict[str, Any]] = [{"type": "text", "text": prompt}]
    for p in frame_paths[:5]:
        b64 = encode_image_b64(p)
        if b64:
            content.append({
                "type": "image_url",
                "image_url": {"url": f"data:image/jpeg;base64,{b64}"},
            })
    endpoint = base_url.rstrip("/")
    if not endpoint.endswith("/chat/completions"):
        endpoint += "/chat/completions"
    # Kimi K3 强制要求 temperature=1.0（思考）或 0.6（非思考），其余模型用 0.35 保稳定
    temp = 0.35
    if str(model or "").lower().startswith("kimi-k3"):
        temp = 0.6 if thinking == "disabled" else 1.0
    payload: Dict[str, Any] = {
        "model": model,
        "messages": [{"role": "user", "content": content}],
        "temperature": temp,
    }
    if thinking in ("disabled", "enabled"):
        payload["thinking"] = {"type": thinking}
    if json_mode:
        payload["response_format"] = {"type": "json_object"}
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    try:
        res = http_post_json(endpoint, headers, payload, timeout=timeout)
    except RuntimeError as exc:
        err_s = str(exc)
        if "HTTP 400" in err_s and (json_mode or "thinking" in payload):
            payload.pop("response_format", None)
            if "thinking" in err_s.lower():
                payload.pop("thinking", None)
            res = http_post_json(endpoint, headers, payload, timeout=timeout)
        else:
            raise
    choices = res.get("choices") or []
    if not choices:
        raise RuntimeError(f"API 返回为空: {str(res)[:300]}")
    msg = (choices[0].get("message") or {}).get("content")
    if isinstance(msg, list):
        return "".join(str(x.get("text") or "") for x in msg if isinstance(x, dict))
    return str(msg or "")


def call_gemini_vision(api_key: str, model: str, prompt: str, frame_paths: List[str]) -> str:
    parts: List[Dict[str, Any]] = [{"text": prompt}]
    for p in frame_paths[:5]:
        b64 = encode_image_b64(p)
        if b64:
            parts.append({"inline_data": {"mime_type": "image/jpeg", "data": b64}})
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload = {
        "contents": [{"parts": parts}],
        "generationConfig": {"temperature": 0.35, "responseMimeType": "application/json"},
    }
    res = http_post_json(url, {"Content-Type": "application/json"}, payload)
    cands = res.get("candidates") or []
    if not cands:
        raise RuntimeError(f"Gemini 返回为空: {str(res)[:300]}")
    out_parts = ((cands[0].get("content") or {}).get("parts")) or []
    return "".join(str(p.get("text") or "") for p in out_parts if isinstance(p, dict))


def call_anthropic_vision(api_key: str, model: str, prompt: str, frame_paths: List[str]) -> str:
    content: List[Dict[str, Any]] = []
    for p in frame_paths[:5]:
        b64 = encode_image_b64(p)
        if b64:
            content.append({
                "type": "image",
                "source": {"type": "base64", "media_type": "image/jpeg", "data": b64},
            })
    content.append({"type": "text", "text": prompt})
    res = http_post_json(
        "https://api.anthropic.com/v1/messages",
        {
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
        },
        {"model": model, "max_tokens": 8192, "temperature": 0.35, "messages": [{"role": "user", "content": content}]},
    )
    blocks = res.get("content") or []
    return "".join(str(b.get("text") or "") for b in blocks if isinstance(b, dict) and b.get("type") == "text")


def call_local_cli(cli_id: str, prompt: str) -> str:
    cli = cli_id.split(":", 1)[1]
    if cli == "claude":
        cmd = ["claude", "-p", prompt]
    elif cli == "gemini":
        cmd = ["gemini", "-p", prompt]
    elif cli == "codex":
        cmd = ["codex", "exec", prompt]
    else:
        raise RuntimeError(f"暂不支持自动非交互调用的本地 CLI: {cli}")

    res = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    if res.returncode != 0:
        raise RuntimeError(f"{cli} CLI 执行失败 (code={res.returncode}): {res.stderr[:400]}")
    return res.stdout


DEFAULT_ARK_VISION_FREE_MODELS = [
    "doubao-seed-2-1-pro-260915",
    "doubao-seed-2-1-lite-260915",
    "doubao-seed-evolving",
    "doubao-seed-2-1-turbo-260628",
    "glm-5-4-261123",
    "doubao-seed-2-0-lite-260428",
]
DEFAULT_ARK_STRONG_TEXT_FREE_MODELS = [
    "deepseek-v4-pro-ga-260813",
    "doubao-seed-2-1-pro-260915",
    "glm-5-4-261123",
    "deepseek-v4-1-flash-261017",
    "doubao-seed-evolving",
    "doubao-seed-2-1-lite-260915",
]
DEFAULT_ARK_FAST_TEXT_FREE_MODELS = [
    "deepseek-v4-1-flash-261017",
    "deepseek-v4-1-flash-economy-261017",
    "glm-5-3-flash-260828",
    "doubao-seed-2-1-lite-260915",
    "deepseek-v4-flash-ga-260731",
    "doubao-seed-2-1-pro-260915",
    "deepseek-v4-pro-ga-260813",
    "glm-5-4-261123",
]
DEFAULT_ARK_TEXT_FREE_MODELS = DEFAULT_ARK_STRONG_TEXT_FREE_MODELS
_ARK_EXHAUSTED_CACHE = os.path.join(KIT_ROOT, "cache", "ark_exhausted_models.json")
_ARK_QUOTA_ERR_RE = re.compile(
    r"(?:QuotaExceeded|FreeQuota|SetLimitExceeded|Arrearage|ModelNotOpen|AccessDenied|RateLimit|insufficient|exhausted|HTTP\s*(?:402|403|429))",
    re.IGNORECASE,
)


def _load_ark_exhausted(ttl_seconds: int = 86400) -> Dict[str, float]:
    if not os.path.isfile(_ARK_EXHAUSTED_CACHE):
        return {}
    try:
        raw = json.load(open(_ARK_EXHAUSTED_CACHE, "r", encoding="utf-8"))
        now = time.time()
        return {k: float(v) for k, v in raw.items() if now - float(v) < ttl_seconds}
    except Exception:
        return {}


def _mark_ark_exhausted(model_id: str) -> None:
    try:
        os.makedirs(os.path.dirname(_ARK_EXHAUSTED_CACHE), exist_ok=True)
        cur = _load_ark_exhausted()
        cur[model_id] = time.time()
        with open(_ARK_EXHAUSTED_CACHE, "w", encoding="utf-8") as f:
            json.dump(cur, f, ensure_ascii=False, indent=2)
    except Exception:
        pass


def _resolve_ark_model_pool(primary_model: str, has_frames: bool, tier: str = "strong") -> List[str]:
    """按视觉/纯文本及 strong/fast 档位构建火山方舟免费模型调度池。"""
    if has_frames:
        raw_vis = os.environ.get("ARK_VISION_FALLBACK_MODELS", "").strip()
        pool = [m.strip() for m in raw_vis.split(",") if m.strip()] if raw_vis else list(DEFAULT_ARK_VISION_FREE_MODELS)
        if primary_model and primary_model not in pool:
            pool.insert(0, primary_model)
        return pool

    tier_norm = (tier or "strong").strip().lower()
    if tier_norm == "fast":
        raw_fast = os.environ.get("ARK_FAST_TEXT_MODELS", "").strip()
        base_fast = [m.strip() for m in raw_fast.split(",") if m.strip()] if raw_fast else list(DEFAULT_ARK_FAST_TEXT_FREE_MODELS)
        raw_all = os.environ.get("ARK_TEXT_FALLBACK_MODELS", "").strip()
        extra = [m.strip() for m in raw_all.split(",") if m.strip()] if raw_all else []
        pool = list(dict.fromkeys(base_fast + extra))
        return pool

    raw_strong = os.environ.get("ARK_STRONG_TEXT_MODELS", "").strip()
    if raw_strong:
        pool = [m.strip() for m in raw_strong.split(",") if m.strip()]
    else:
        raw_all = os.environ.get("ARK_TEXT_FALLBACK_MODELS", "").strip()
        env_pool = [m.strip() for m in raw_all.split(",") if m.strip()] if raw_all else []
        pool = list(dict.fromkeys((env_pool if env_pool else []) + DEFAULT_ARK_STRONG_TEXT_FREE_MODELS))
    if primary_model and primary_model not in pool:
        pool.insert(0, primary_model)
    return pool


def call_ark_with_free_fallback(
    base_url: str,
    api_key: str,
    primary_model: str,
    prompt: str,
    frame_paths: List[str],
    *,
    tier: str = "strong",
    json_mode: bool = False,
    thinking: Optional[str] = None,
    timeout: int = 120,
    preferred_models: Optional[List[str]] = None,
) -> str:
    """火山方舟免费模型池分级调度（支持显式 thinking 开关与优先模型列表），额度耗尽自动切换。"""
    is_vision = bool(frame_paths)
    pool = _resolve_ark_model_pool(primary_model, is_vision, tier=tier)
    # 剔除默认池中温度不兼容的 kimi-k3，避免无效 400 重试
    pool = [m for m in pool if not m.lower().startswith("kimi-k3")]
    if preferred_models:
        pool = list(dict.fromkeys(list(preferred_models) + pool))

    auto_switch = os.environ.get("ARK_FREE_AUTO_SWITCH", "true").strip().lower() not in ("0", "false", "no")
    exhausted = _load_ark_exhausted() if auto_switch else {}
    ordered = [m for m in pool if m not in exhausted] + [m for m in pool if m in exhausted]
    if not auto_switch:
        ordered = [ordered[0]]

    last_err: Optional[Exception] = None
    for idx, mid in enumerate(ordered):
        try:
            return call_openai_compat_vision(
                base_url,
                api_key,
                mid,
                prompt,
                frame_paths,
                json_mode=json_mode,
                thinking=thinking,
                timeout=timeout,
            )
        except Exception as exc:
            last_err = exc
            err_s = str(exc)
            if auto_switch and _ARK_QUOTA_ERR_RE.search(err_s) and idx + 1 < len(ordered):
                _mark_ark_exhausted(mid)
                print(
                    f"⚠️ 火山方舟模型 `{mid}` 免费额度/限流受限，自动切换至下一个免费模型 `{ordered[idx + 1]}`",
                    file=sys.stderr,
                )
                continue
            raise
    raise last_err or RuntimeError("火山方舟免费模型池全部不可用")


def call_vision_backend(
    backend: Dict[str, Any],
    prompt: str,
    frame_paths: List[str],
    *,
    tier: str = "strong",
    json_mode: bool = False,
) -> str:
    """统一分派多模态 API 或本地 CLI 调用（供单次模式与并发 DAG 共用）。"""
    bid = backend["id"]
    model = str(backend["model"])
    if bid == "api:gemini":
        return call_gemini_vision(os.environ["GEMINI_API_KEY"].strip(), model, prompt, frame_paths)
    if bid == "api:dashscope":
        return call_openai_compat_vision(
            os.environ.get("DASHSCOPE_BASE_URL", "https://dashscope.aliyuncs.com/compatible-mode/v1"),
            os.environ["DASHSCOPE_API_KEY"].strip(),
            model,
            prompt,
            frame_paths,
            json_mode=json_mode,
        )
    if bid == "api:ark":
        return call_ark_with_free_fallback(
            os.environ.get("ARK_BASE_URL", "https://ark.cn-beijing.volces.com/api/v3"),
            os.environ["ARK_API_KEY"].strip(),
            model,
            prompt,
            frame_paths,
            tier=tier,
            json_mode=json_mode,
        )
    if bid == "api:openai_compat":
        return call_openai_compat_vision(
            os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1"),
            os.environ["OPENAI_API_KEY"].strip(),
            model,
            prompt,
            frame_paths,
            json_mode=json_mode,
        )
    if bid == "api:anthropic":
        return call_anthropic_vision(os.environ["ANTHROPIC_API_KEY"].strip(), model, prompt, frame_paths)
    if bid.startswith("cli:"):
        return call_local_cli(bid, prompt)
    raise RuntimeError(f"未知后端: {bid}")


def run_backend(backend: Dict[str, Any], extract_data: Dict[str, Any], video_code: str, frame_paths: List[str]) -> str:
    include_paths = backend["id"].startswith("cli:")
    return call_vision_backend(backend, build_prompt(extract_data, video_code, frame_paths, include_paths=include_paths), frame_paths)


def _sync_stage_fast(extract_json_path: str, breakdown_json_path: str, stage: str, record_id: str, video_code: str) -> None:
    if not record_id:
        return
    sync_script = os.path.join(SCRIPTS_DIR, "sync_feishu.py")
    cmd = [
        sys.executable,
        sync_script,
        "--extract-json",
        extract_json_path,
        "--breakdown-json",
        breakdown_json_path,
        "--stage",
        stage,
        "--record-id",
        record_id,
        "--video-code",
        video_code,
        "--fast",
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"stage={stage} 写表失败：{res.stderr[-600:] or res.stdout[-600:]}")


def run_parallel_dag(
    backend: Dict[str, Any],
    extract_data: Dict[str, Any],
    video_code: str,
    frame_paths: List[str],
    out_path: str,
    extract_json_path: str = "",
    sync_record_id: str = "",
) -> Dict[str, Any]:
    """路线 B：两波 4+2 事件驱动并发 API 调用（Visual+JTBD 就绪即发 Wave 2）+ OCR/拼图/L2/L4 上下文注入。"""
    t0 = time.monotonic()
    out_dir = os.path.dirname(os.path.abspath(out_path))
    os.makedirs(out_dir, exist_ok=True)
    include_paths = backend["id"].startswith("cli:")

    tr = extract_data.get("transcript") or {}
    segs = tr.get("segments") or [] if isinstance(tr, dict) and tr.get("ok") else []
    transcript_text = "\n".join(f"- {s.get('start', 0)}–{s.get('end', 0)}s: {s.get('text', '')}" for s in segs) or str((tr or {}).get("full_text") or "（无语音口播）")
    cs = extract_data.get("comments_summary") or {}
    clist = cs.get("comments") or []
    intent_line = str((extract_data.get("purchase_intent_stats") or {}).get("summary_line") or "")
    raw_comments_lines = [
        f"平台总评 {cs.get('platform_total') or extract_data.get('comment_count') or 0}｜实采顶级 {len(clist)}｜回复 {cs.get('retrieved_replies') or 0}"
    ]
    if intent_line:
        raw_comments_lines.append(intent_line)
    for c in clist:
        raw_comments_lines.append(f"- [{c.get('likes', 0)}赞] @{c.get('username', 'anonymous')}: {str(c.get('text') or '').strip()}")
        for r in c.get("replies") or []:
            raw_comments_lines.append(f"  ↳ [{r.get('likes', 0)}赞] @{r.get('username', 'anonymous')}: {str(r.get('text') or '').strip()}")
    raw_comments_str = "\n".join(raw_comments_lines)
    comments_md = str(extract_data.get("comments_markdown") or "")[:12000]
    ocr_summary = str(extract_data.get("on_screen_ocr_summary") or "（无明显屏幕花字）")
    contact_sheet = str(extract_data.get("contact_sheet_path") or "")
    sheet_for_voc = [contact_sheet] if contact_sheet and os.path.isfile(contact_sheet) else []

    cross_ctx = {"cross_video_digest": "", "l4_performance_digest": ""}
    try:
        cfg = json.load(open(os.path.join(KIT_ROOT, "config.json"), "r", encoding="utf-8"))
        cross_ctx = sync_feishu.build_cross_video_context(cfg, exclude_record_id=sync_record_id)
    except Exception:
        pass
    cross_digest = cross_ctx.get("cross_video_digest", "")
    l4_digest = cross_ctx.get("l4_performance_digest", "")

    meta_json = json.dumps({
        k: extract_data.get(k)
        for k in (
            "source_url", "platform", "author_handle", "publish_date", "snapshot_date",
            "duration_sec", "play_count", "digg_count", "comment_count", "collect_count",
            "share_count", "engagement_rate", "caption_and_hashtags", "music_title", "shop_anchor",
        )
    }, ensure_ascii=False, indent=2)

    ev_pack = insight_guardrails.build_structured_evidence_pack(extract_data)
    contradiction_digest = ev_pack["contradiction_digest"]
    indexed_comments_str = ev_pack["indexed_comments_text"] or raw_comments_str

    guard = (
        "【零编造与合规铁律】禁 cure/treat/heal/miracle/best/painfree/deforming/100%/#fyp/#viral；"
        "分析正文禁 `@账号` 与 `f_XX.jpg`/`frames_contact_sheet.jpg`；引文一律标 `【[N赞]:EN;ZH】` 或 `【[原片口播]:EN;ZH】`（严禁脱离下文 `[Cxx]` 证据池篡改原话或虚报赞数）；"
        "凡从原视频抓取的任意外文原文（首帧花字、原片简介+话题、口播、评论高信号及留档水评文字）必须附带中文翻译；"
        "并列标签与引文用 `<br>` 分行；只输出合法 JSON。"
    )

    visual_imgs = (sheet_for_voc + frame_paths)[:6]
    p1_visual = (
        f"你是原片视觉拉片总监。实看所附 {len(visual_imgs)} 张画面与全片拼图并结合 OCR 花字，输出 JSON 键："
        "short_title, short_title_en, product_category, product_spu, format_tags, borrow_strategy, summary_text, skeleton_text, issues_text, comments_markdown_enriched。\n"
        f"{guard}\n- product_category 限选 赤足鞋/厨师鞋/勃肯鞋/冬季雪地靴/夏季拖鞋/人字拖/其他/跨品类。\n"
        f"- skeleton_text 顶部必有 `【首帧花字标题】` 与 `【原片简介+话题】` 及 6 列表头 `{REQUIRED_SKELETON_HEADER}` 与 ①抓钩~⑥行动 6 行。\n"
        f"- issues_text 为 3 列表 `| 竞品核心不足 | 画面/评论实证（去账号名） | 下游脚本必改（文案+镜头） |` 并加 1. 2. 序号。\n"
        f"\n【系统预提炼核心矛盾】\n{contradiction_digest}"
        f"\n【屏幕花字 OCR】\n{ocr_summary}"
        + (("\n帧路径：\n" + "\n".join(visual_imgs)) if include_paths else "")
        + f"\n【元数据】\n{meta_json}\n【口播】\n{transcript_text}\n【评论快照】\n{comments_md}"
    )
    p1_aud = (
        "你是消费科学受众画像专家。结合所附全片拼图、矛盾冲突与带索引评论（逐人归因），输出 JSON 键：voc_audience_text。\n"
        f"{guard}\n- voc_audience_text 含汇总行 + 6 列表 `| 人群与交易角色 | 实证特征（有据才记） | 触发情境(CEP)与外显情绪 | 5A认知阶段 | 旧替代/对比方案 | 核心原声证据 |`（第1列带 `**1. ...**<br>角色：...` 限5类标准角色：自用买单者/代买决策者/仅使用者/外部影响者/围观吐槽者；无自述写 `性别/年龄：未自述（不推测）`）+ 末尾 `🧭 **样本边界提示**`。\n"
        f"{insight_guardrails.AUDIENCE_CONTRAST_FEWSHOT}\n"
        f"【系统预提炼核心矛盾与[But混合评]】\n{contradiction_digest}\n"
        f"【屏幕花字 OCR】\n{ocr_summary}\n【跨片参考】\n{cross_digest[:900]}\n【元数据】\n{meta_json}\n【口播】\n{transcript_text}\n【带索引全量评论 [Cxx]】\n{indexed_comments_str[:5500]}"
    )
    p1_jtbd = (
        "你是 JTBD 四力痛点/痒点/爽点分类专家（专注 表 1，不写底层洞察表 2）。输出 JSON 键：voc_pain_table1, p0_summary_for_scripts。\n"
        f"{guard}\n- `voc_pain_table1` 为汇总行 `【汇总：痛点 X 条 / 痒点 X 条 / 爽点 X 条 / 转化阻碍 X 条（含 [But混合评] Z 条｜P0 必改 W 条）】` + 5 列 JTBD 表 `{unified_validator.REQUIRED_VOC_PAIN_HEADER}`（第 1 列仅用 `🔴 痛点 · 推力(Push)` / `🟡 痒点 · 拉力(Pull)` / `🟢 爽点 · 验证(Proof)` / `⚠️ 阻碍 · 焦虑(Anxiety)` / `⚠️ 阻碍 · 旧习惯(Habit)`；第 2 列 `P0 必改卡单|P1 提效加分|P2 围观噪音<br>独立X条 / 累计Y赞`；第 4 列严格用 `【[N赞]:EN;ZH】` 含 `[But混合评]`）。\n"
        "- `p0_summary_for_scripts` 提炼 2–4 条 P0 必改卡单要点给脚本主笔。\n"
        f"【系统预提炼 [But混合评] 与矛盾焦点】\n{contradiction_digest}\n"
        f"【屏幕花字 OCR】\n{ocr_summary}\n【跨片参考】\n{cross_digest[:900]}\n【元数据】\n{meta_json}\n【口播】\n{transcript_text}\n【带索引全量评论 [Cxx]】\n{indexed_comments_str[:5500]}"
    )
    p1_insight = (
        "你是底层消费洞察与反常识推理专家（专注 4 列 L1–L4 表 2）。严格按照「矛盾行为现象 → 关键推导（推翻浅归因）→ 底层洞察结论与最小补证」输出 JSON 键：voc_insight_table2。\n"
        f"{guard}\n- 首行 `💡 **底层消费洞察（现象 → 关键推导 → 洞察结论）**` + 4 列表 `{unified_validator.REQUIRED_VOC_INSIGHT_HEADER}`。\n"
        "- 产出 3–4 条高锋利度洞察：第 1 列带序号 `1. 2.` 并标 `L1 单视频线索` / `L2 跨视频共识`；第 3 列必须点破表面归因错在哪；第 4 列写 `【结论】...<br>【跨片印证/差异】...<br>【待验证假设 / 最小补证】...`（L1 必须含 `待验证假设` 并指明去 S2/S3/S4/S5 补证；严禁 `情绪价值/松弛感/仪式感/自我重构/赋能` 空话）。\n"
        f"{insight_guardrails.INSIGHT_CONTRAST_FEWSHOT}\n"
        f"【系统自动配对的核心矛盾冲突】\n{contradiction_digest}\n"
        f"【跨片记忆】\n{cross_digest}\n【屏幕花字与口播】\n{ocr_summary}\n{transcript_text}\n【带索引全量评论 [Cxx]】\n{indexed_comments_str[:5500]}"
    )
    p1_fission = (
        "你是三维痛点裂变专家。严格按 6 购买驱动轴 × 7 内容载体 × 6 视觉锤输出 JSON 键：pain_point_fission_text。\n"
        f"{guard}\n- 顶部两行 `【锁定核心母痛点/核心爆点】...` + `【同题边界与配比】...`；空行后 5 列表 `| 编号与维度 | 转化阶段 | 裂变切入角度（中英双语开场钩子） | 对应解决的心理卡点 | 实拍切角与素材提示 |`（8–20条，覆盖6驱，阶段仅 `获客`/`建信`/`转化`，第5列前缀 `【载体：X｜视觉锤：Y】` 严格从7载×6锤精准词选一，无新证据即停机）。\n"
        f"{insight_guardrails.FISSION_CONTRAST_FEWSHOT}\n"
        f"【系统预提炼核心矛盾线索】\n{contradiction_digest}\n"
        f"【屏幕花字 OCR】\n{ocr_summary}\n【跨片参考】\n{cross_digest[:900]}\n【元数据】\n{meta_json}\n【口播】\n{transcript_text}\n【带索引全量评论 [Cxx]】\n{indexed_comments_str[:5500]}"
    )

    def _validate_aud_node(obj: Dict[str, Any]) -> List[str]:
        val = str(obj.get("voc_audience_text") or "").strip()
        if not val:
            return ["缺少 voc_audience_text"]
        errs = unified_validator.validate_breakdown_schema({"voc_audience_text": val}, stage="voc", extract_data=extract_data)
        return [e for e in errs if "voc_pain_text" not in e and "pain_point_fission_text" not in e]

    def _validate_jtbd_node(obj: Dict[str, Any]) -> List[str]:
        t1 = str(obj.get("voc_pain_table1") or "").strip()
        if not t1:
            return ["缺少 voc_pain_table1"]
        errs: List[str] = []
        if unified_validator.REQUIRED_VOC_PAIN_HEADER not in t1:
            errs.append(f"表1缺少标准表头：{unified_validator.REQUIRED_VOC_PAIN_HEADER}")
        if unified_validator.BANNED_PATTERN.search(t1):
            errs.append("表1命中违禁词")
        if unified_validator.HANDLE_RE.search(t1):
            errs.append("表1正文禁止出现 @账号")
        errs.extend(unified_validator.check_bilingual_citations(t1, "01表【痛点VOC表1】"))
        errs.extend(insight_guardrails.verify_citations_against_source({"voc_pain_text": t1}, extract_data, stage="voc"))
        return errs

    def _validate_insight_node(obj: Dict[str, Any]) -> List[str]:
        t2 = str(obj.get("voc_insight_table2") or "").strip()
        if not t2:
            return ["缺少 voc_insight_table2"]
        errs: List[str] = []
        if unified_validator.REQUIRED_VOC_INSIGHT_HEADER not in t2:
            errs.append(f"表2缺少标准表头：{unified_validator.REQUIRED_VOC_INSIGHT_HEADER}")
        if unified_validator.PSEUDO_INSIGHT_RE.search(t2):
            errs.append("底层洞察表2含伪洞察空话词（禁用 情绪价值/松弛感/仪式感/自我重构/赋能）")
        if unified_validator.BANNED_PATTERN.search(t2):
            errs.append("底层洞察表2命中违禁词")
        if unified_validator.HANDLE_RE.search(t2):
            errs.append("底层洞察表2正文禁止出现 @账号")
        for idx, irow in enumerate(
            [ln.strip() for ln in t2.splitlines() if ln.strip().startswith("|") and "洞察主题与证据等级" not in ln and not unified_validator._SEP_LINE_RE.match(ln.strip())],
            1,
        ):
            icells = [c.strip() for c in irow.strip("|").split("|")]
            if len(icells) != 4:
                errs.append(f"底层洞察表2第 {idx} 行列数不等于 4")
                continue
            if not any(lv in icells[0] for lv in unified_validator.VOC_EVIDENCE_LEVELS):
                errs.append(f"底层洞察表2第 {idx} 行缺少 L1-L4 等级")
            if "L1" in icells[0] and "待验证假设" not in icells[3]:
                errs.append(f"底层洞察表2第 {idx} 行为 L1 线索，第4列必须含 `待验证假设`")
        errs.extend(unified_validator.check_bilingual_citations(t2, "01表【底层消费洞察】"))
        errs.extend(insight_guardrails.verify_citations_against_source({"voc_pain_text": t2}, extract_data, stage="voc"))
        return errs

    def _validate_fission_node(obj: Dict[str, Any]) -> List[str]:
        fis = str(obj.get("pain_point_fission_text") or "").strip()
        if not fis:
            return ["缺少 pain_point_fission_text"]
        errs = unified_validator.validate_fission_table(fis)
        if unified_validator.BANNED_PATTERN.search(fis):
            errs.append("三维裂变命中违禁词")
        if unified_validator.HANDLE_RE.search(fis):
            errs.append("三维裂变正文禁止出现 @账号")
        errs.extend(unified_validator.check_bilingual_citations(fis, "01表【痛点裂变】"))
        errs.extend(insight_guardrails.verify_citations_against_source({"pain_point_fission_text": fis}, extract_data, stage="voc"))
        return errs

    def _validate_library_subset(min_scripts: int, check_assets: bool) -> Any:
        def _fn(obj: Dict[str, Any]) -> List[str]:
            payload = {
                "assets": obj.get("assets") or [],
                "scripts": obj.get("scripts") or [],
            }
            errs = unified_validator.validate_breakdown_schema(payload, stage="library", extract_data=extract_data)
            filtered: List[str] = []
            for e in errs:
                if not check_assets and "assets 至少" in e:
                    continue
                if "需包含 6 版 V1–V6" in e:
                    continue
                filtered.append(e)
            if len(payload["scripts"]) < min_scripts:
                filtered.append(f"当前脚本分支需产出 {min_scripts} 条，实际仅 {len(payload['scripts'])} 条")
            return filtered
        return _fn

    def _call_json(
        prompt_txt: str,
        frames: List[str],
        *,
        field_label: str = "",
        stage_tag: str = "",
        tier: str = "strong",
        validator_fn: Any = None,
    ) -> Dict[str, Any]:
        raw = call_vision_backend(backend, prompt_txt, frames, tier=tier, json_mode=True)
        obj = sync_feishu.normalize_breakdown_formatting(extract_json_object(raw))
        for _attempt in range(2):
            if validator_fn is not None:
                errs = validator_fn(obj)
            elif stage_tag:
                errs = unified_validator.validate_breakdown_schema(obj, stage=stage_tag, extract_data=extract_data)
            else:
                errs = []
            if not errs:
                break
            repair_prompt = insight_guardrails.build_targeted_repair_prompt(
                field_label or stage_tag or "JSON结果",
                json.dumps(obj, ensure_ascii=False),
                errs,
                ev_pack,
            ) + "\n\n【重要】只返回修复后的完整合法 JSON。"
            raw_fix = call_vision_backend(backend, repair_prompt, frames, tier=tier, json_mode=True)
            obj = sync_feishu.normalize_breakdown_formatting(extract_json_object(raw_fix))
        return obj

    def _do_visual() -> Dict[str, Any]:
        res = _call_json(
            p1_visual,
            visual_imgs,
            field_label="01表【视觉总评/骨架/核心不足】",
            stage_tag="analysis",
            tier="strong",
        )
        if sync_record_id and extract_json_path:
            s1_path = os.path.join(out_dir, "stage1_analysis.json")
            with open(s1_path, "w", encoding="utf-8") as f:
                json.dump(res, f, ensure_ascii=False, indent=2)
            _sync_stage_fast(extract_json_path, s1_path, "analysis", sync_record_id, video_code)
        return res

    with concurrent.futures.ThreadPoolExecutor(max_workers=7) as pool:
        f_vis = pool.submit(_do_visual)
        f_aud = pool.submit(_call_json, p1_aud, sheet_for_voc, field_label="01表【受众画像洞察】", tier="strong", validator_fn=_validate_aud_node)
        f_jtbd = pool.submit(_call_json, p1_jtbd, sheet_for_voc, field_label="01表【痛点VOC表1】", tier="strong", validator_fn=_validate_jtbd_node)
        f_insight = pool.submit(_call_json, p1_insight, sheet_for_voc, field_label="01表【底层消费洞察表2】", tier="strong", validator_fn=_validate_insight_node)
        f_fis = pool.submit(_call_json, p1_fission, sheet_for_voc, field_label="01表【核心痛点多维裂变】", tier="strong", validator_fn=_validate_fission_node)

        # 事件驱动：Visual + JTBD + 底层洞察 就绪即发射 Wave 2
        res_vis = f_vis.result()
        res_jtbd = f_jtbd.result()
        res_insight = f_insight.result()

        t1_md = str(res_jtbd.get("voc_pain_table1") or "").strip()
        t2_md = str(res_insight.get("voc_insight_table2") or "").strip()
        if t2_md and "💡" not in t2_md:
            t2_md = "💡 **底层消费洞察（现象 → 关键推导 → 洞察结论）**\n\n" + t2_md
        merged_voc_pain = sync_feishu.normalize_voc_pain_md(f"{t1_md}\n\n{t2_md}".strip())

        grounded = (
            f"编号：{video_code}\n【4T总评】\n{res_vis.get('summary_text', '')}\n"
            f"【核心不足必改】\n{res_vis.get('issues_text', '')}\n"
            f"【P0痛点】\n{res_jtbd.get('p0_summary_for_scripts', '')}\n"
            f"【底层洞察】\n{t2_md[:1200]}\n"
            f"{l4_digest}\n"
            f"【系统核心矛盾】\n{contradiction_digest}\n"
            f"【口播】\n{transcript_text}\n【高赞原声 [Cxx]】\n{indexed_comments_str[:3200]}"
        )
        all_tags_str = "/".join(sorted(sync_feishu.ASSET_PAIN_TAGS))
        p2_a = (
            f"你是爆点与V1-V3脚本主笔。输出 JSON 键：assets（严选1-3条，最多1骨架+2零件，why_viral 以 `【入选依据】①+②+③+④｜` 开头并附真实引文，target_pain_tags 限选 {all_tags_str}）"
            f"与 scripts（{video_code}-V1~V3，表头 `{REQUIRED_STORYBOARD_HEADER}` 固定6行 ①抓钩~⑥行动，英文口播≤12词）。\n{guard}\n{grounded}"
        )
        p2_b = (
            f"你是V4-V6脚本主笔。输出 JSON 键：scripts（{video_code}-V4~V6，依次为 ④不露脸POV版 / ⑤反常识纠错版 / ⑥数字与实物实测版，表头 `{REQUIRED_STORYBOARD_HEADER}` 固定6行 ①抓钩~⑥行动，英文口播≤12词）。\n{guard}\n{grounded}"
        )
        f_4a = pool.submit(_call_json, p2_a, [], field_label="02爆点资产与V1-V3", tier="strong", validator_fn=_validate_library_subset(3, True))
        f_4b = pool.submit(_call_json, p2_b, [], field_label="03脚本V4-V6", tier="fast", validator_fn=_validate_library_subset(3, False))

        res_aud = f_aud.result()
        res_fis = f_fis.result()
        stage2_obj = {
            "voc_audience_text": res_aud.get("voc_audience_text", ""),
            "voc_pain_text": merged_voc_pain,
            "pain_point_fission_text": res_fis.get("pain_point_fission_text", ""),
        }
        if sync_record_id and extract_json_path:
            s2_path = os.path.join(out_dir, "stage2_voc.json")
            with open(s2_path, "w", encoding="utf-8") as f:
                json.dump(stage2_obj, f, ensure_ascii=False, indent=2)
            _sync_stage_fast(extract_json_path, s2_path, "voc", sync_record_id, video_code)

        res_4a = f_4a.result()
        res_4b = f_4b.result()

    full_bd = sync_feishu.normalize_breakdown_formatting({
        **res_vis,
        **stage2_obj,
        "assets": (res_4a.get("assets") or [])[:3],
        "scripts": list(res_4a.get("scripts") or []) + list(res_4b.get("scripts") or []),
    })
    with open(out_path, "w", encoding="utf-8") as of:
        json.dump(full_bd, of, ensure_ascii=False, indent=2)

    if sync_record_id and extract_json_path:
        _sync_stage_fast(extract_json_path, out_path, "library", sync_record_id, video_code)

    ok_s, warns_s = validate_breakdown_dict(full_bd)
    return {
        "ok": True,
        "mode": "parallel_dag_api_v2",
        "backend": backend,
        "elapsed_seconds": round(time.monotonic() - t0, 2),
        "schema_valid": ok_s,
        "schema_warnings": warns_s,
        "breakdown_json": out_path,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="自动探测本机多模态 AI 并按写死列规范生成 breakdown.json")
    parser.add_argument("--detect-only", action="store_true", help="仅探测本机可用的多模态 AI 引擎与本地 AI 客户端技能目录")
    parser.add_argument("--install-skills", action="store_true", help="一键把工具包内 3 套技能安装到本机已安装的 AI 客户端目录")
    parser.add_argument("--extract-json", default="", help="extract_video.py 生成的 extract_result.json 路径")
    parser.add_argument("--video-code", default="999", help="视频编号前缀（如 105）")
    parser.add_argument("--out", default="", help="输出 breakdown.json 路径（默认保存在 extract_result.json 同目录）")
    parser.add_argument("--backend", default="", help="可选：指定后端 ID（如 api:dashscope / api:gemini / cli:claude）")
    parser.add_argument("--parallel-dag", action="store_true", help="启用路线 B 5 路两波并发 API 拆解模式")
    parser.add_argument("--sync-record-id", default="", help="配合 --parallel-dag 使用：各波完成后立即写回飞书 01/02/03 表")
    args = parser.parse_args()

    if args.install_skills:
        installed = install_skills_to_local_ai()
        print(json.dumps({"ok": True, "installed": installed}, ensure_ascii=False, indent=2))
        return

    backends = detect_available_backends()
    skill_hosts = detect_skill_hosts()

    if args.detect_only:
        desktop_apps = detect_desktop_ai_apps()
        print(json.dumps({
            "ok": True,
            "has_multimodal_ai": len(backends) > 0 or len(desktop_apps) > 0,
            "has_headless_ai": len(backends) > 0,
            "desktop_ai_apps": desktop_apps,
            "backends": backends,
            "skill_hosts": skill_hosts,
            "env_file": ENV_FILE_PATH,
            "env_exists": os.path.isfile(ENV_FILE_PATH),
        }, ensure_ascii=False, indent=2))
        return

    if not args.extract_json or not os.path.isfile(args.extract_json):
        print(json.dumps({"ok": False, "error": "必须提供有效的 --extract-json 文件路径"}, ensure_ascii=False))
        sys.exit(1)

    if not backends:
        print(json.dumps({
            "ok": False,
            "error": "未检测到本机多模态 AI（未配置 .env 视觉 API Key，且未安装 claude/gemini/codex 本地 CLI）。请复制 .env.example 为 .env 并填入任意一个视觉模型 Key（如千问 Qwen-VL / 豆包视觉 / Gemini / OpenAI 兼容），或运行 --install-skills 接入本机 AI 对话工具。",
        }, ensure_ascii=False, indent=2))
        sys.exit(2)

    chosen = backends[0]
    if args.backend:
        matched = [b for b in backends if b["id"] == args.backend]
        if not matched:
            raise RuntimeError(f"指定的后端 {args.backend} 不可用，当前可用：{[b['id'] for b in backends]}")
        chosen = matched[0]

    with open(args.extract_json, "r", encoding="utf-8") as ef:
        extract_data = json.load(ef)

    frame_paths = [
        str(k.get("path") or "")
        for k in (extract_data.get("keyframes") or [])
        if isinstance(k, dict) and k.get("path") and os.path.isfile(str(k.get("path")))
    ]
    out_path = args.out or os.path.join(os.path.dirname(os.path.abspath(args.extract_json)), "breakdown.json")

    if args.parallel_dag:
        res_dag = run_parallel_dag(
            chosen,
            extract_data,
            args.video_code,
            frame_paths,
            out_path,
            extract_json_path=args.extract_json,
            sync_record_id=args.sync_record_id.strip(),
        )
        print(json.dumps(res_dag, ensure_ascii=False, indent=2))
        return

    print(f"🤖 正在调用多模态 AI：{chosen['name']}（模型：{chosen['model']}，附带关键帧 {len(frame_paths)} 张）...", file=sys.stderr)
    raw_output = run_backend(chosen, extract_data, args.video_code, frame_paths)
    breakdown = sync_feishu.normalize_breakdown_formatting(extract_json_object(raw_output))

    ok_schema, schema_errors = validate_breakdown_dict(breakdown)
    if not ok_schema:
        print(f"⚠️ 首次输出存在 {len(schema_errors)} 处格式偏差，正在自动纠偏重试...", file=sys.stderr)
        fix_prompt = (
            build_prompt(extract_data, args.video_code, frame_paths, include_paths=chosen["id"].startswith("cli:"))
            + "\n\n【上次输出未通过格式校验，请立刻修复以下每一项并重新输出完整合法 JSON】：\n"
            + "\n".join(f"- {e}" for e in schema_errors)
        )
        raw_output = call_vision_backend(chosen, fix_prompt, frame_paths)
        breakdown = sync_feishu.normalize_breakdown_formatting(extract_json_object(raw_output))
        ok_schema, schema_errors = validate_breakdown_dict(breakdown)

    with open(out_path, "w", encoding="utf-8") as of:
        json.dump(breakdown, of, ensure_ascii=False, indent=2)

    print(json.dumps({
        "ok": True,
        "backend": chosen,
        "keyframes_used": len(frame_paths),
        "schema_valid": ok_schema,
        "schema_warnings": schema_errors,
        "breakdown_json": out_path,
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
