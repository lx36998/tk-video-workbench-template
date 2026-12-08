#!/usr/bin/env python3
"""
看板待拆解队列联动引擎（连接：妙搭看板 -> 飞书 01 表 -> 本机多模态采集 + WorkBuddy / 豆包 / 本地 AI）

核心用途：
当同事在「妙搭看板」点击「+ 收录新视频」并入表后，01 表会产生一条待拆解记录。
本脚本支持：
1. `--list-pending`    : 实时扫描飞书 01 表，列出所有尚未完成多模态深度拆解的新视频
2. `--prepare-pending` : 对所有待拆解视频自动执行全量提取（真实播放互动 + 全部评论 + 5张关键帧 + Whisper口播）
                         并先回填 01 表基础数据与 5 张关键帧截图，同时输出供 WorkBuddy / 豆包 直接执行的任务清单
3. `--process-pending` : 自动提取 + 自动调用本机可用无头多模态 AI 写满 01/02/03 表；若本机仅装了
                         WorkBuddy / 豆包 桌面端，则生成一键接力口令（支持 --open-app 唤起并复制到剪贴板）
4. `--watch`           : 持续监听模式（默认每 20 秒巡检一次飞书 01 表），实现「看板刚导入，本机立刻自动接管处理」
"""

import argparse
import concurrent.futures
import json
import os
import platform
import re
import subprocess
import sys
import time
from typing import Any, Dict, List, Optional

KIT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG_PATH = os.path.join(KIT_ROOT, "config.json")
EXTRACT_SCRIPT = os.path.join(KIT_ROOT, "scripts", "extract_video.py")
AI_SCRIPT = os.path.join(KIT_ROOT, "scripts", "ai_analyzer.py")
SYNC_SCRIPT = os.path.join(KIT_ROOT, "scripts", "sync_feishu.py")

sys.path.insert(0, os.path.join(KIT_ROOT, "scripts"))
import ai_analyzer  # noqa: E402
import sync_feishu  # noqa: E402


def load_config() -> Dict[str, Any]:
    with open(CONFIG_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def is_pending_record(rec: Dict[str, Any]) -> bool:
    """判断 01 表某条记录是否处于待多模态拆解状态。"""
    url = str(rec.get("原片链接") or "").strip()
    if not url or "http" not in url:
        return False
    skel = str(rec.get("骨架6段拆解（优势与不足诊断）") or "").strip()
    summary = str(rec.get("为什么能爆（骨肉皮×4T总评）") or "").strip()
    if not skel:
        return True
    if (
        "【自动建档占位】" in summary
        or "【待本机多模态AI拆解】" in summary
        or "【本机 Orca 多模态 AI 拆解中】" in summary
        or "【基础信息" in summary
    ):
        return True
    if "骨架段落与秒数" not in skel or "我方拍片怎么改" not in skel:
        return True
    return False


def extract_clean_url(raw: str) -> str:
    m = re.search(r"https?://[^\s)\]>\"']+", str(raw or ""))
    return m.group(0) if m else ""


def extract_code(title: str) -> str:
    m = re.match(r"^(\d{2,4})", str(title or "").strip())
    return m.group(1) if m else "999"


def is_record_locked(record_id: str, kit_root: str = KIT_ROOT, ttl_seconds: int = 300) -> bool:
    """检查某条视频是否正被实时 Webhook 进程锁住（避免定时补漏撞车）。"""
    if not record_id:
        return False
    lock_path = os.path.join(kit_root, "output", record_id, ".running.lock")
    if not os.path.isfile(lock_path):
        return False
    try:
        with open(lock_path, "r", encoding="utf-8") as lf:
            data = json.load(lf)
        ts = float(data.get("timestamp") or 0)
    except Exception:
        ts = os.path.getmtime(lock_path)
    return (time.time() - ts) < ttl_seconds


def plan_pending_queue(
    rows: List[Dict[str, Any]],
    kit_root: str = KIT_ROOT,
    include_locked: bool = False,
) -> List[Dict[str, Any]]:
    """
    从 01 表全量记录规划严格升序的待拆解队列：
    1. 统计已完成记录的已占序号 used_codes 与 max_code（>=99）；
    2. 收集待拆解记录，严格按 (int(video_code), record_id) 升序排序；
    3. 自动修正并发入表造成的序号撞号（保留先入者原号，后入者顺延为 max_code+1 并标 needs_renumber=True）；
    4. 按 .running.lock 过滤 300 秒内正在执行的记录（先占号后过滤，避免后续条目错拿被占序号）。
    """
    used_codes = set()
    max_code = 99
    raw_pending: List[Dict[str, Any]] = []

    for rec in rows:
        title = str(rec.get("视频编号与标题") or "")
        code_str = extract_code(title)
        m = re.match(r"^(\d{2,4})", title.strip())
        code_num = int(m.group(1)) if m else 999999

        if is_pending_record(rec):
            url = extract_clean_url(str(rec.get("原片链接") or ""))
            if not url:
                continue
            frames = rec.get("原片关键帧截图")
            has_frames = isinstance(frames, list) and len(frames) > 0
            raw_pending.append({
                "record_id": str(rec.get("_record_id") or ""),
                "video_code": code_str,
                "_code_num": code_num,
                "title": title,
                "source_url": url,
                "has_frames": has_frames,
            })
        else:
            if m:
                used_codes.add(code_num)
                if code_num > max_code:
                    max_code = code_num

    raw_pending.sort(key=lambda x: (int(x["_code_num"]), str(x["record_id"])))

    planned: List[Dict[str, Any]] = []
    running_max = max_code
    for item in raw_pending:
        orig_num = int(item.pop("_code_num"))
        if orig_num < 900000 and orig_num not in used_codes:
            assigned_num = orig_num
            needs_renumber = False
        else:
            running_max += 1
            assigned_num = running_max
            needs_renumber = True

        used_codes.add(assigned_num)
        if assigned_num > running_max:
            running_max = assigned_num

        item["assigned_video_code"] = str(assigned_num)
        item["needs_renumber"] = needs_renumber

        locked = is_record_locked(item["record_id"], kit_root=kit_root)
        if locked and not include_locked:
            continue
        item["locked"] = locked
        planned.append(item)

    return planned


def fetch_pending_videos(cfg: Dict[str, Any], include_locked: bool = False) -> List[Dict[str, Any]]:
    rows = sync_feishu.list_table01_records(cfg["base_token"], cfg["tables"]["videos"])
    return plan_pending_queue(rows, kit_root=KIT_ROOT, include_locked=include_locked)


def copy_to_clipboard(text: str) -> bool:
    sys_name = platform.system()
    try:
        if sys_name == "Darwin":
            subprocess.run(["pbcopy"], input=text, text=True, check=True)
            return True
        if sys_name == "Windows":
            subprocess.run(["clip"], input=text, text=True, check=True)
            return True
    except Exception:
        pass
    return False


def open_desktop_ai_app(preferred: str = "") -> Optional[str]:
    apps = ai_analyzer.detect_desktop_ai_apps()
    if not apps:
        return None
    target = apps[0]
    if preferred:
        for a in apps:
            if preferred.lower() in a["id"].lower() or preferred.lower() in a["name"].lower():
                target = a
                break
    try:
        if platform.system() == "Darwin" and target.get("app_path"):
            subprocess.run(["open", target["app_path"]], check=False)
            return target["name"]
        if platform.system() == "Windows" and target.get("app_path"):
            os.startfile(target["app_path"])  # type: ignore[attr-defined]
            return target["name"]
    except Exception:
        pass
    return None


def build_desktop_handoff_prompt(prepared_items: List[Dict[str, Any]]) -> str:
    lines = [
        "请使用已安装的 `tk-breakdown-to-feishu` 技能，对以下已从看板导入并完成本机全量采集的视频进行【多模态看图+口播+评论】深度拆解，并严格按写死规范写满飞书 01/02/03 表：",
        f"- 工具包目录：`{KIT_ROOT}`",
        f"- 写死列规范（必须 100% 遵守）：`{os.path.join(KIT_ROOT, 'schemas', 'table_schema_spec.md')}`",
        "",
        "待拆解视频清单（均已完成元数据、全部评论、5 张关键帧抽帧与口播提取）：",
    ]
    for it in prepared_items:
        lines.append(f"### 序号 {it['video_code']}｜{it['title']}")
        lines.append(f"- 原片链接：{it['source_url']}")
        lines.append(f"- 采集数据 JSON：`{it['extract_json']}`")
        if it.get("frame_paths"):
            lines.append("- 请逐张实看以下 5 张真实关键帧图片（核对首帧花字、画面动作、声画是否一致）：")
            for fp in it["frame_paths"]:
                lines.append(f"  - `{fp}`")
        lines.append(
            f"- 产出 `{it['breakdown_json']}` 后，运行：`python3 \"{SYNC_SCRIPT}\" --extract-json \"{it['extract_json']}\" --breakdown-json \"{it['breakdown_json']}\"` 完成校验并入库 01/02/03 表。"
        )
        lines.append("")
    return "\n".join(lines)


def _find_media_python() -> str:
    """选择同时具备 PIL + Vision + Quartz 的 Python（解决 run_workflow 缺库导致 OCR/拼图静默失败）。"""
    candidates = [sys.executable, "/usr/bin/python3", shutil_which("python3") or ""]
    seen: set = set()
    for py in candidates:
        if not py or py in seen or not os.path.isfile(py):
            continue
        seen.add(py)
        try:
            res = subprocess.run(
                [py, "-c", "import PIL, Vision, Quartz"],
                capture_output=True,
                timeout=3,
            )
            if res.returncode == 0:
                return py
        except Exception:
            continue
    return sys.executable


def prepare_one(
    item: Dict[str, Any],
    lang: str = "auto",
    sync_base_first: bool = True,
    cfg: Optional[Dict[str, Any]] = None,
    defer_frames_upload: bool = False,
) -> Dict[str, Any]:
    cfg = cfg or load_config()
    base_token = cfg["base_token"]
    tbl_01 = cfg["tables"]["videos"]

    vid_match = re.search(r"(\d{10,22})", item["source_url"])
    fallback_folder = f"{item['video_code']}_{vid_match.group(1)}" if vid_match else f"{item['video_code']}_{int(time.time())}"
    folder = str(item.get("record_id") or "").strip() or fallback_folder
    out_dir = os.path.join(KIT_ROOT, "output", folder)
    os.makedirs(out_dir, exist_ok=True)
    extract_json = os.path.join(out_dir, "extract_result.json")
    breakdown_json = os.path.join(out_dir, "breakdown.json")

    media_py = _find_media_python()
    progress_dir = os.path.join(out_dir, f"progress_{os.getpid()}_{time.time_ns()}")
    cmd = [media_py, EXTRACT_SCRIPT, item["source_url"], "--out", out_dir, "--progress-dir", progress_dir]
    if shutil_which("ffmpeg"):
        cmd.append("--frames")
    if (shutil_which("ffmpeg") and (shutil_which("whisper-cli") or shutil_which("whisper"))) or "tiktok.com" in item["source_url"].lower():
        cmd.extend(["--transcribe", "--lang", lang or "auto"])

    print(f"⏳ [队列 {item['video_code']}] 正在全量抓取元数据、全部评论、关键帧与口播：{item['source_url']}", file=sys.stderr)
    started = time.monotonic()
    stage_times: Dict[str, float] = {}
    visible_times: Dict[str, float] = {}
    stage_errors: Dict[str, str] = {}
    seen: set = set()
    stages = ("metadata", "comments", "frames", "transcript")

    def _sync_fields_inproc(stage_name: str, snap_path: str) -> None:
        try:
            with open(snap_path, "r", encoding="utf-8") as sf:
                ex = json.load(sf)
            rid = item["record_id"]
            vcode = item["video_code"]
            fields: Dict[str, Any] = {}
            if not item.get("is_archived_done"):
                fields["拆解归档状态"] = "部分可用"
            if stage_name == "metadata":
                old_title = str(item.get("title") or "")
                if not old_title or "Pending Orca Breakdown" in old_title or "待本机 Orca" in old_title or "待拆解视频" in old_title:
                    handle = str(ex.get("author_handle") or "@未知账号")
                    cap = re.sub(r"#\S+", "", str(ex.get("caption_and_hashtags") or "")).strip()[:28]
                    fields["视频编号与标题"] = f"{vcode}｜{handle} {cap or '待拆解视频'} / Pending Breakdown"
                if ex.get("play_count") or ex.get("digg_count") or ex.get("comment_count"):
                    fields["播放量+互动量+互动率"] = sync_feishu.format_play_metrics_col(ex)
                cover = str(ex.get("video_cover_url") or "")
                if cover.startswith("https://"):
                    fields["原片封面链接"] = cover
                if ex.get("publish_date") and ex.get("publish_date") != ex.get("snapshot_date"):
                    fields["发布日期"] = str(ex["publish_date"])
            elif stage_name == "comments":
                if ex.get("comments_markdown"):
                    fields["评论区高价值原声摘录"] = str(ex["comments_markdown"])
            elif stage_name == "transcript":
                tr = ex.get("transcript") or {}
                if isinstance(tr, dict) and tr.get("ok") and tr.get("full_text"):
                    duration = float(ex.get("duration_sec") or 0)
                    segments = tr.get("segments") or []
                    overrun = any(float(s.get("end") or 0) > duration + 1 for s in segments) if duration else False
                    warning = "⚠️ 口播时间戳超过片长，需人工核对。\n" if overrun else ""
                    lines = [f"{s.get('start', 0)}–{s.get('end', 0)}s: {s.get('text', '')}" for s in segments[:12]]
                    fields["为什么能爆（骨肉皮×4T总评）"] = "【口播已实采·洞察分析中】\n" + warning + ("\n".join(lines) if lines else str(tr["full_text"]))
            elif stage_name == "frames":
                paths = [str(k.get("path") or "") for k in (ex.get("keyframes") or []) if isinstance(k, dict)]
                if paths:
                    sync_feishu.upload_keyframes_to_record(base_token, tbl_01, rid, paths)
            if fields:
                sync_feishu.bitable_upsert_record(base_token, tbl_01, fields, record_id=rid)
            visible_times[stage_name] = round(time.monotonic() - started, 2)
        except Exception as e:
            stage_errors[stage_name] = str(e)[-500:]
            print(f"⚠️ [队列 {item['video_code']}] {stage_name} 阶段回填失败：{stage_errors[stage_name]}", file=sys.stderr)

    sync_futures: List[concurrent.futures.Future] = []
    # 双线程：线程1及时回写文字字段，线程2独立上传关键帧附件，消除 4 次 Python 冷启动与串行排队
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as sync_pool:
        proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL)
        while proc.poll() is None or any(
            os.path.isfile(os.path.join(progress_dir, f"{stage}.json")) and stage not in seen
            for stage in stages
        ):
            for stage in stages:
                snapshot = os.path.join(progress_dir, f"{stage}.json")
                if stage in seen or not os.path.isfile(snapshot):
                    continue
                seen.add(stage)
                with open(snapshot, "r", encoding="utf-8") as stage_file:
                    stage_times[stage] = float(
                        json.load(stage_file).get("elapsed_seconds") or round(time.monotonic() - started, 2)
                    )
                if not sync_base_first or (stage == "frames" and (item.get("has_frames") or defer_frames_upload)):
                    continue
                sync_futures.append(sync_pool.submit(_sync_fields_inproc, stage, snapshot))
            if proc.poll() is None:
                time.sleep(0.08)
        for fut in sync_futures:
            fut.result()

    if proc.returncode != 0 or not os.path.isfile(extract_json):
        raise RuntimeError(f"提取失败：{item['source_url']}")

    with open(extract_json, "r", encoding="utf-8") as ef:
        ex_data = json.load(ef)
    frame_paths = [
        os.path.abspath(str(k.get("path") or ""))
        for k in (ex_data.get("keyframes") or [])
        if isinstance(k, dict) and k.get("path") and os.path.isfile(str(k.get("path")))
    ]

    stage_times["extraction_complete"] = round(time.monotonic() - started, 2)
    try:
        os.remove(os.path.join(out_dir, ".running.lock"))
    except FileNotFoundError:
        pass

    cross_ctx = {"same_spu_count": 1, "mode_b_covered": False, "cross_video_digest": "", "l4_performance_digest": ""}
    try:
        cat = str(item.get("product_category") or "")
        spu = str(item.get("product_spu") or "")
        cross_ctx = sync_feishu.build_cross_video_context(cfg, cat, spu, exclude_record_id=str(item.get("record_id") or ""))
    except Exception:
        pass

    return {
        **item,
        "out_dir": out_dir,
        "extract_json": os.path.abspath(extract_json),
        "breakdown_json": os.path.abspath(breakdown_json),
        "frame_paths": frame_paths,
        "contact_sheet_path": str(ex_data.get("contact_sheet_path") or ""),
        "on_screen_ocr_summary": str(ex_data.get("on_screen_ocr_summary") or ""),
        "purchase_intent_stats": ex_data.get("purchase_intent_stats") or {},
        "cross_video_digest": cross_ctx.get("cross_video_digest", ""),
        "l4_performance_digest": cross_ctx.get("l4_performance_digest", ""),
        "same_spu_count": cross_ctx.get("same_spu_count", 1),
        "mode_b_covered": cross_ctx.get("mode_b_covered", False),
        "stage_seconds": stage_times,
        "stage_visible_seconds": visible_times,
        "stage_errors": stage_errors,
    }


def shutil_which(name: str) -> Optional[str]:
    import shutil
    return shutil.which(name)


def process_pending_batch(
    cfg: Dict[str, Any],
    lang: str = "en",
    prepare_only: bool = False,
    open_app: bool = False,
    preferred_app: str = "",
) -> Dict[str, Any]:
    pending = fetch_pending_videos(cfg)
    if not pending:
        return {"ok": True, "pending_count": 0, "processed": [], "handoff_required": []}

    backends = ai_analyzer.detect_available_backends()
    auto_backend = backends[0] if (backends and not prepare_only) else None

    processed: List[Dict[str, Any]] = []
    handoff_list: List[Dict[str, Any]] = []

    for item in pending:
        code_use = item.get("assigned_video_code") or item["video_code"]
        item["video_code"] = code_use
        prep = prepare_one(item, lang=lang, sync_base_first=True)
        if auto_backend:
            print(
                f"🤖 [队列 {code_use}] 自动调用 {auto_backend['name']} 进行多模态拆解...",
                file=sys.stderr,
            )
            ai_res = subprocess.run([
                sys.executable, AI_SCRIPT,
                "--extract-json", prep["extract_json"],
                "--video-code", code_use,
                "--out", prep["breakdown_json"],
            ])
            if ai_res.returncode == 0 and os.path.isfile(prep["breakdown_json"]):
                sync_res = subprocess.run([
                    sys.executable, SYNC_SCRIPT,
                    "--extract-json", prep["extract_json"],
                    "--breakdown-json", prep["breakdown_json"],
                    "--record-id", item["record_id"],
                    "--video-code", code_use,
                    "--skip-frames",
                ])
                if sync_res.returncode == 0:
                    processed.append({**prep, "status": "completed_auto_ai", "backend": auto_backend["name"]})
                    continue
        handoff_list.append(prep)

    result: Dict[str, Any] = {
        "ok": True,
        "pending_count": len(pending),
        "processed": processed,
        "handoff_required": handoff_list,
    }

    if handoff_list:
        prompt_text = build_desktop_handoff_prompt(handoff_list)
        task_prompt_file = os.path.join(KIT_ROOT, "output", "next_desktop_ai_prompt.txt")
        os.makedirs(os.path.dirname(task_prompt_file), exist_ok=True)
        with open(task_prompt_file, "w", encoding="utf-8") as pf:
            pf.write(prompt_text)
        copied = copy_to_clipboard(prompt_text)
        opened_name = open_desktop_ai_app(preferred_app) if open_app else None
        result["handoff_prompt_file"] = task_prompt_file
        result["copied_to_clipboard"] = copied
        result["opened_desktop_app"] = opened_name

    return result


def main() -> None:
    parser = argparse.ArgumentParser(description="妙搭看板待拆解队列联动引擎（自动对接本机多模态 AI / WorkBuddy / 豆包）")
    parser.add_argument("--has-pending", action="store_true", help="检查是否存在未锁定的待拆解视频（有则 exit 0，无则 exit 1；供 Orca --precheck 使用）")
    parser.add_argument("--include-locked", action="store_true", help="包含 .running.lock 正在处理中的记录")
    parser.add_argument("--list-pending", action="store_true", help="按 assigned_video_code 升序列出飞书 01 表中所有待拆解视频")
    parser.add_argument("--prepare-one", default="", metavar="RECORD_ID", help="Webhook 单条实际入口：按 record_id 校验来源后渐进采集与回填")
    parser.add_argument("--defer-frames-upload", action="store_true", help="提取完成立刻返回，关键帧上传交给下游工作流异步并发")
    parser.add_argument("--source-url", default="", help="--prepare-one 的预期来源链接，用于防错写")
    parser.add_argument("--prepare-pending", action="store_true", help="仅做本机全量采集并生成 WorkBuddy/豆包 接力任务")
    parser.add_argument("--process-pending", action="store_true", help="全量采集 + 优先自动无头 AI 拆解，无无头引擎时生成桌面端接力")
    parser.add_argument("--watch", action="store_true", help="持续监听妙搭看板新导入视频（每 20 秒巡检一次）")
    parser.add_argument("--interval", type=int, default=20, help="--watch 模式巡检间隔秒数（默认 20）")
    parser.add_argument("--lang", default="auto", help="Whisper 口播语言（auto 自动检测或 en/zh，默认 auto）")
    parser.add_argument("--open-app", action="store_true", help="需要桌面端接力时自动唤起 WorkBuddy 或 豆包 客户端")
    parser.add_argument("--prefer-app", default="", help="优先唤起的桌面客户端名称（workbuddy 或 doubao）")
    args = parser.parse_args()

    cfg = load_config()
    if not args.prepare_one and not args.has_pending:
        sync_feishu.check_lark_auth()

    if args.has_pending:
        items = fetch_pending_videos(cfg, include_locked=args.include_locked)
        if items:
            first = items[0]
            print(f"PENDING={len(items)} NEXT={first['assigned_video_code']}:{first['record_id']}")
            sys.exit(0)
        print("PENDING=0")
        sys.exit(1)

    if args.list_pending:
        items = fetch_pending_videos(cfg, include_locked=args.include_locked)
        print(json.dumps({"ok": True, "count": len(items), "pending": items}, ensure_ascii=False, indent=2))
        return

    if args.prepare_one:
        row = sync_feishu.bitable_get_record(cfg["base_token"], cfg["tables"]["videos"], args.prepare_one)
        if not row:
            raise RuntimeError("record_id 不在 01 表，拒绝新建业务行")
        source_url = extract_clean_url(str(row.get("原片链接") or ""))
        req_url = args.source_url.strip()
        if not source_url or (
            source_url.rstrip("/") != req_url.rstrip("/")
            and source_url.split("?")[0].rstrip("/") != req_url.split("?")[0].rstrip("/")
        ):
            raise RuntimeError("Webhook 来源链接与 01 表原片链接不一致，拒绝采集与回填")
        archive_status = str(row.get("拆解归档状态") or "")
        if archive_status == "归档完成" or (archive_status != "部分可用" and not is_pending_record(row)):
            print(json.dumps({"ok": True, "already_archived": True, "record_id": args.prepare_one}, ensure_ascii=False))
            return
        title_str = str(row.get("视频编号与标题") or "")
        vcode = extract_code(title_str)
        if vcode == "999":
            all_rows = sync_feishu.list_table01_records(cfg["base_token"], cfg["tables"]["videos"])
            vcode, _ = sync_feishu.compute_next_code_and_find_existing(all_rows, source_url)
        cached_extract = os.path.join(KIT_ROOT, "output", args.prepare_one, "extract_result.json")
        if os.path.isfile(cached_extract):
            with open(cached_extract, "r", encoding="utf-8") as cached_file:
                cached_data = json.load(cached_file)
            frames = [
                str(k.get("path") or "")
                for k in (cached_data.get("keyframes") or [])
                if isinstance(k, dict) and os.path.isfile(str(k.get("path") or ""))
            ]
            if (
                str(cached_data.get("source_url") or "").split("?")[0].rstrip("/")
                == source_url.split("?")[0].rstrip("/")
                and (frames or not shutil_which("ffmpeg"))
            ):
                print(
                    json.dumps(
                        {
                            "ok": True,
                            "cached_complete_extract": True,
                            "record_id": args.prepare_one,
                            "assigned_video_code": vcode,
                            "extract_json": cached_extract,
                            "frame_paths": frames,
                            "breakdown_json": os.path.join(KIT_ROOT, "output", args.prepare_one, "breakdown.json"),
                        },
                        ensure_ascii=False,
                    )
                )
                return
        item = {
            "record_id": args.prepare_one,
            "source_url": source_url,
            "video_code": vcode,
            "assigned_video_code": vcode,
            "has_frames": bool(row.get("原片关键帧截图")),
            "title": title_str,
            "is_archived_done": archive_status == "归档完成",
        }
        prepared = prepare_one(
            item,
            lang=args.lang,
            sync_base_first=True,
            cfg=cfg,
            defer_frames_upload=args.defer_frames_upload,
        )
        print(json.dumps({"ok": True, **prepared}, ensure_ascii=False, indent=2))
        return

    if args.watch:
        print(f"👀 已启动看板队列实时监听（每 {args.interval} 秒巡检一次飞书 01 表，按 Ctrl+C 退出）...")
        print("👉 现在只要在妙搭看板点击「+ 收录新视频」并入队，本机就会自动抓取 5 张关键帧 + 全部评论 + 口播并触发多模态 AI！")
        seen_handoff: set = set()
        while True:
            try:
                pending = fetch_pending_videos(cfg)
                fresh = [p for p in pending if p["record_id"] not in seen_handoff]
                if fresh:
                    res = process_pending_batch(
                        cfg,
                        lang=args.lang,
                        prepare_only=args.prepare_pending,
                        open_app=args.open_app,
                        preferred_app=args.prefer_app,
                    )
                    for h in res.get("handoff_required") or []:
                        seen_handoff.add(h["record_id"])
                    if res.get("processed"):
                        print(f"✅ 已全自动完成 {len(res['processed'])} 条视频的多模态拆解并写满 01+02+03 表！")
                    if res.get("handoff_required"):
                        print(
                            f"📋 已为 {len(res['handoff_required'])} 条新视频完成全量抽帧与全部评论入表！"
                            f"接力指令已复制到剪贴板（文件：{res.get('handoff_prompt_file')}），"
                            "在 WorkBuddy / 豆包 窗口直接 ⌘V（或 Ctrl+V）回车即可完成看图拆解写三表！"
                        )
            except KeyboardInterrupt:
                print("\n已停止看板队列监听。")
                break
            except Exception as e:
                print(f"⚠️ 本轮巡检异常（将在下轮重试）：{e}", file=sys.stderr)
            time.sleep(max(5, args.interval))
        return

    res = process_pending_batch(
        cfg,
        lang=args.lang,
        prepare_only=args.prepare_pending,
        open_app=args.open_app,
        preferred_app=args.prefer_app,
    )
    print(json.dumps(res, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
