#!/usr/bin/env python3
from __future__ import annotations

"""
跨平台短视频全量信息提取工具（零硬编码凭证，跨 macOS / Windows / Linux）
支持：
- TikTok：tikwm POST/GET + TikTok 官方 oEmbed + TikTok Web 评论 API（顶级分页+回复）+ tikwm 评论兜底
- YouTube / Instagram / Pinterest：yt-dlp 元数据/公开视频提取
- 可选本地媒体增强：ffmpeg/ffprobe 抽关键帧 + whisper 语音转录口播逐字稿
"""

import argparse
import concurrent.futures
import copy
import datetime
import html as html_lib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

CHROME_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
)


def _find_bin(name: str) -> Optional[str]:
    found = shutil.which(name)
    if found:
        return found
    import glob
    candidates = [
        os.path.join(os.path.dirname(sys.executable), name),
        os.path.expanduser(f"~/.local/bin/{name}"),
        f"/opt/homebrew/bin/{name}",
        f"/usr/local/bin/{name}",
    ] + sorted(glob.glob(os.path.expanduser(f"~/Library/Python/*/bin/{name}")), reverse=True)
    for c in candidates:
        if os.path.isfile(c) and os.access(c, os.X_OK):
            return c
    return None


def http_request_json(
    url: str,
    method: str = "GET",
    headers: Optional[Dict[str, str]] = None,
    data_bytes: Optional[bytes] = None,
    timeout: int = 15,
) -> Tuple[Optional[Any], str]:
    req_headers = {"User-Agent": CHROME_UA, "Accept": "application/json, text/plain, */*"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=data_bytes, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return json.loads(raw), ""
    except urllib.error.HTTPError as e:
        return None, f"HTTP {e.code}: {e.reason}"
    except Exception as e:
        return None, str(e)


def http_download_file(url: str, dest_path: str, referer: str = "https://www.tiktok.com/") -> Tuple[bool, str]:
    """支持 8 路 HTTP Range 并发分片下载，单流限速 CDN 可提速 2–3 倍；不支持 206 时无缝回退单流。"""
    headers = {"User-Agent": CHROME_UA, "Referer": referer}
    try:
        probe_req = urllib.request.Request(url, headers={**headers, "Range": "bytes=0-0"})
        total_bytes = 0
        supports_range = False
        with urllib.request.urlopen(probe_req, timeout=10) as p_resp:
            if p_resp.status == 206:
                cr = str(p_resp.headers.get("Content-Range") or "")
                m_tot = re.search(r"/(\d+)$", cr.strip())
                if m_tot:
                    total_bytes = int(m_tot.group(1))
                    supports_range = total_bytes >= 1_500_000
        if supports_range and total_bytes > 0:
            workers = 8 if total_bytes >= 4_000_000 else 4
            chunk_sz = (total_bytes + workers - 1) // workers

            def _dl_part(idx: int) -> Tuple[int, bytes]:
                s = idx * chunk_sz
                e = min(total_bytes - 1, (idx + 1) * chunk_sz - 1)
                if s > e:
                    return idx, b""
                p_req = urllib.request.Request(url, headers={**headers, "Range": f"bytes={s}-{e}"})
                with urllib.request.urlopen(p_req, timeout=25) as r_part:
                    return idx, r_part.read()

            with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as dl_pool:
                parts = list(dl_pool.map(_dl_part, range(workers)))
            parts.sort(key=lambda x: x[0])
            tmp_dest = dest_path + ".part"
            with open(tmp_dest, "wb") as out_f:
                for _, chunk in parts:
                    out_f.write(chunk)
            if os.path.getsize(tmp_dest) >= 1024:
                os.replace(tmp_dest, dest_path)
                return True, ""
    except Exception:
        pass

    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=35) as resp, open(dest_path, "wb") as out:
            shutil.copyfileobj(resp, out)
        if os.path.getsize(dest_path) < 1024:
            return False, "下载文件过小（<1KB），可能被防盗链拦截"
        return True, ""
    except Exception as e:
        return False, str(e)


def detect_platform(url: str) -> str:
    low = url.lower()
    if "tiktok.com" in low:
        return "TikTok"
    if "youtube.com" in low or "youtu.be" in low:
        return "YouTube"
    if "douyin.com" in low or "iesdouyin.com" in low:
        return "抖音"
    if "instagram.com" in low:
        return "Instagram"
    if "pinterest." in low or "pin.it" in low:
        return "Pinterest"
    if "xiaohongshu.com" in low or "xhslink.com" in low:
        return "小红书"
    return "其他平台"


def parse_tiktok_url_ids(url: str) -> Tuple[str, str]:
    handle_m = re.search(r"/(@[A-Za-z0-9_.]+)", url)
    vid_m = re.search(r"/video/(\d+)", url)
    if not vid_m:
        vid_m = re.search(r"(\d{15,22})", url)
    return (handle_m.group(1) if handle_m else ""), (vid_m.group(1) if vid_m else "")


def resolve_redirect(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": CHROME_UA})
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            return resp.geturl()
    except Exception:
        return url


def fetch_tiktok_metadata(url: str) -> Dict[str, Any]:
    errors: List[str] = []
    # 1. tikwm POST
    body = urllib.parse.urlencode({"url": url}).encode("utf-8")
    data_post, err_post = http_request_json(
        "https://www.tikwm.com/api/",
        method="POST",
        headers={
            "Content-Type": "application/x-www-form-urlencoded",
            "Origin": "https://www.tikwm.com",
            "Referer": "https://www.tikwm.com/",
        },
        data_bytes=body,
    )
    if isinstance(data_post, dict) and data_post.get("code") == 0 and isinstance(data_post.get("data"), dict):
        return {"ok": True, "route": "tikwm_post", "data": data_post["data"], "errors": errors}
    errors.append(f"tikwm POST failed: {err_post or (data_post.get('msg') if isinstance(data_post, dict) else 'invalid')}")

    # 2. tikwm GET
    get_url = f"https://www.tikwm.com/api/?url={urllib.parse.quote(url, safe='')}"
    data_get, err_get = http_request_json(
        get_url,
        headers={"Referer": "https://www.tikwm.com/"},
    )
    if isinstance(data_get, dict) and data_get.get("code") == 0 and isinstance(data_get.get("data"), dict):
        return {"ok": True, "route": "tikwm_get", "data": data_get["data"], "errors": errors}
    errors.append(f"tikwm GET failed: {err_get or (data_get.get('msg') if isinstance(data_get, dict) else 'invalid')}")

    # 3. TikTok official oEmbed fallback
    oe_url = f"https://www.tiktok.com/oembed?url={urllib.parse.quote(url, safe='')}"
    data_oe, err_oe = http_request_json(oe_url)
    if isinstance(data_oe, dict) and data_oe.get("title"):
        return {"ok": True, "route": "tiktok_oembed", "oembed": data_oe, "errors": errors}
    errors.append(f"oEmbed failed: {err_oe or 'empty'}")

    return {"ok": False, "route": "none", "errors": errors}


def fetch_tiktok_comments(
    url: str,
    video_id: str,
    max_pages: int = 8,
    max_reply_parents: int = 12,
) -> Dict[str, Any]:
    """
    双路获取全部真实评论：
    1) TikTok Web Comment API (顶级分页 50/页 + 高赞回复 /reply/)
    2) tikwm /api/comment/list 兜底（穿透部分 Spark Ad Web 端空列表限制）
    """
    top_comments: List[Dict[str, Any]] = []
    replies_by_cid: Dict[str, List[Dict[str, Any]]] = {}
    platform_total = 0
    route_used = ""
    errors: List[str] = []

    if video_id:
        device_id = f"731{int(time.time() * 1000)}"[:19]
        cursor = 0
        for page in range(max_pages):
            params = urllib.parse.urlencode(
                {
                    "aid": "1988",
                    "app_name": "tiktok_web",
                    "app_language": "en",
                    "browser_language": "en-US",
                    "browser_name": "Mozilla",
                    "browser_online": "true",
                    "browser_platform": "MacIntel",
                    "channel": "tiktok_web",
                    "cookie_enabled": "true",
                    "count": "50",
                    "cursor": str(cursor),
                    "device_id": device_id,
                    "os": "mac",
                    "region": "US",
                    "aweme_id": video_id,
                }
            )
            api_url = f"https://www.tiktok.com/api/comment/list/?{params}"
            res, err = http_request_json(api_url, headers={"Referer": url}, timeout=5)
            if not isinstance(res, dict):
                errors.append(f"tiktok_web page {page}: {err}")
                break
            if isinstance(res.get("total"), int) and res["total"] > platform_total:
                platform_total = res["total"]
            batch = res.get("comments") or []
            if not batch:
                break
            top_comments.extend(batch)
            route_used = "tiktok_web_api"
            if not res.get("has_more"):
                break
            cursor = res.get("cursor", cursor + len(batch))
            time.sleep(0.05)

        # Fetch replies for top engaging parent comments that have replies
        if top_comments and max_reply_parents > 0:
            parents_with_replies = [
                c for c in top_comments if (c.get("reply_comment_total") or 0) > 0 and c.get("cid")
            ]
            parents_with_replies.sort(key=lambda x: x.get("digg_count") or 0, reverse=True)
            def fetch_replies(parent: Dict[str, Any]) -> Tuple[str, List[Dict[str, Any]], str]:
                cid = str(parent["cid"])
                r_params = urllib.parse.urlencode(
                    {
                        "aid": "1988",
                        "app_name": "tiktok_web",
                        "comment_id": cid,
                        "item_id": video_id,
                        "count": "20",
                        "cursor": "0",
                        "device_id": device_id,
                    }
                )
                r_res, r_err = http_request_json(
                    f"https://www.tiktok.com/api/comment/list/reply/?{r_params}",
                    headers={"Referer": url},
                    timeout=6,
                )
                if isinstance(r_res, dict) and isinstance(r_res.get("comments"), list):
                    return cid, r_res["comments"], ""
                return cid, [], r_err or "empty reply response"

            with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
                for cid, replies, reply_error in pool.map(fetch_replies, parents_with_replies[:max_reply_parents]):
                    if replies:
                        replies_by_cid[cid] = replies
                    elif reply_error:
                        errors.append(f"reply {cid}: {reply_error}")

    # Fallback to tikwm comment list (especially useful for Spark Ads where web API returns 0)
    if not top_comments:
        tikwm_c_url = f"https://www.tikwm.com/api/comment/list?url={urllib.parse.quote(url, safe='')}&count=50"
        c_res, c_err = http_request_json(
            tikwm_c_url,
            headers={"Referer": "https://www.tikwm.com/"},
        )
        if isinstance(c_res, dict) and c_res.get("code") == 0:
            cdata = c_res.get("data") or {}
            batch = cdata.get("comments") or []
            if batch:
                top_comments = batch
                route_used = "tikwm_comment_api"
        elif c_err:
            errors.append(f"tikwm_comment: {c_err}")

    # Normalize & deduplicate comments
    seen_ids = set()
    normalized_top: List[Dict[str, Any]] = []
    for c in top_comments:
        cid = str(c.get("cid") or c.get("id") or "")
        if cid and cid in seen_ids:
            continue
        if cid:
            seen_ids.add(cid)
        user = c.get("user") or {}
        uid = str(user.get("unique_id") or "anonymous")
        nick = str(user.get("nickname") or "")
        likes = int(c.get("digg_count") or c.get("likes") or 0)
        text = str(c.get("text") or "").strip()
        reply_cnt = int(c.get("reply_comment_total") or c.get("reply_total") or 0)

        rep_list: List[Dict[str, Any]] = []
        for rep in replies_by_cid.get(cid, []):
            ruser = rep.get("user") or {}
            rep_list.append(
                {
                    "cid": str(rep.get("cid") or ""),
                    "username": str(ruser.get("unique_id") or "anonymous"),
                    "nickname": str(ruser.get("nickname") or ""),
                    "likes": int(rep.get("digg_count") or 0),
                    "text": str(rep.get("text") or "").strip(),
                }
            )

        normalized_top.append(
            {
                "cid": cid,
                "username": uid,
                "nickname": nick,
                "likes": likes,
                "reply_total": reply_cnt,
                "text": text,
                "replies": rep_list,
            }
        )

    normalized_top.sort(key=lambda x: (x["likes"], x["reply_total"]), reverse=True)
    retrieved_replies = sum(len(x["replies"]) for x in normalized_top)
    return {
        "route_used": route_used or "none",
        "platform_total": platform_total,
        "retrieved_top": len(normalized_top),
        "retrieved_replies": retrieved_replies,
        "comments": normalized_top,
        "errors": errors,
    }


def _detect_scene_timestamps(ffmpeg: str, video_path: str, duration: float) -> List[float]:
    """用 ffmpeg 仅解码关键帧做极速转场检测（2秒超时保护）。"""
    try:
        res = subprocess.run(
            [ffmpeg, "-skip_frame", "nokey", "-i", video_path, "-vf", "select='gt(scene,0.28)',showinfo", "-f", "null", "-"],
            capture_output=True,
            text=True,
            timeout=2.5,
        )
        pts_list: List[float] = []
        for m in re.finditer(r"pts_time:(\d+(?:\.\d+)?)", res.stderr or ""):
            val = round(float(m.group(1)), 1)
            if 0.6 <= val <= max(duration - 0.5, 1.0):
                pts_list.append(val)
        return pts_list
    except Exception:
        return []


def build_contact_sheet(frame_entries: List[Dict[str, Any]], dest_path: str, max_width: int = 840) -> str:
    """将多张关键帧拼合成 3 列网格拼图并标注时间戳水印，供多模态与 VOC 专家一图看懂全片。"""
    valid = [f for f in frame_entries if f.get("path") and os.path.isfile(str(f["path"]))]
    if not valid:
        return ""
    try:
        from PIL import Image, ImageDraw
        cols = 3
        cell_w = max_width // cols
        thumbs: List[Tuple[Image.Image, str]] = []
        target_h = 0
        for idx, item in enumerate(valid[:9]):
            im = Image.open(str(item["path"])).convert("RGB")
            w, h = im.size
            ch = int(round(h * (cell_w / max(w, 1))))
            ch = max(120, min(ch, int(cell_w * 1.9)))
            im = im.resize((cell_w, ch), Image.Resampling.BILINEAR)
            if ch > target_h:
                target_h = ch
            thumbs.append((im, f"#{idx + 1} {item.get('sec', 0)}s"))

        rows = (len(thumbs) + cols - 1) // cols
        canvas = Image.new("RGB", (cols * cell_w, rows * target_h), (20, 22, 26))
        draw = ImageDraw.Draw(canvas)
        for i, (im, label) in enumerate(thumbs):
            r, c = divmod(i, cols)
            x, y = c * cell_w, r * target_h
            canvas.paste(im, (x, y))
            draw.rectangle([x + 8, y + 8, x + 8 + len(label) * 8 + 14, y + 32], fill=(0, 0, 0))
            draw.text((x + 14, y + 13), label, fill=(255, 255, 255))
        os.makedirs(os.path.dirname(os.path.abspath(dest_path)), exist_ok=True)
        canvas.save(dest_path, format="JPEG", quality=78, optimize=True)
        return dest_path if os.path.isfile(dest_path) else ""
    except Exception:
        return ""


def extract_onscreen_ocr_vision(frame_entries: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], str]:
    """在 macOS 上并行调用 Apple Vision Fast 引擎提取多语种屏幕花字/贴纸文案（极速零模型下载）。"""
    valid = [f for f in frame_entries if f.get("path") and os.path.isfile(str(f["path"]))]
    if not valid:
        return [], ""
    try:
        import Quartz
        import Vision
    except Exception:
        return [], ""

    def _ocr_one(item: Dict[str, Any]) -> Optional[Tuple[Dict[str, Any], str]]:
        fpath = str(item["path"])
        sec = item.get("sec", 0)
        try:
            req = Vision.VNRecognizeTextRequest.alloc().init()
            req.setRecognitionLevel_(Vision.VNRequestTextRecognitionLevelFast)
            if hasattr(req, "setAutomaticallyDetectsLanguage_"):
                req.setAutomaticallyDetectsLanguage_(True)
            else:
                req.setRecognitionLanguages_(["en-US", "es-ES", "zh-Hans"])
            req.setUsesLanguageCorrection_(True)
            bpath = fpath.encode("utf-8")
            url = Quartz.CFURLCreateFromFileSystemRepresentation(None, bpath, len(bpath), False)
            handler = Vision.VNImageRequestHandler.alloc().initWithURL_options_(url, None)
            ok, _ = handler.performRequests_error_([req], None)
            if not ok:
                return None
            texts: List[str] = []
            for obs in req.results() or []:
                cands = obs.topCandidates_(1)
                if not cands:
                    continue
                txt = str(cands[0].string() or "").strip()
                if len(txt) < 2 or re.fullmatch(r"[\W_0-9]+", txt):
                    continue
                if txt not in texts:
                    texts.append(txt)
            if texts:
                joined = " | ".join(texts[:8])
                return {"sec": sec, "file": item.get("file", ""), "texts": texts[:8]}, joined
        except Exception:
            return None
        return None

    # 抽样前 3 帧 + 中段 + 结尾最多 6 帧并发 OCR，加速同时覆盖黄金前3秒与结尾CTA
    sample = list(valid)
    if len(sample) > 6:
        sample = [sample[0], sample[1], sample[2], sample[len(sample) // 2], sample[-2], sample[-1]]

    records: List[Dict[str, Any]] = []
    seen_norm: set = set()
    summary_parts: List[str] = []
    workers = max(1, min(6, len(sample)))
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ocr_pool:
        for res in ocr_pool.map(_ocr_one, sample):
            if not res:
                continue
            rec_row, joined = res
            records.append(rec_row)
            norm = re.sub(r"\s+", " ", joined).lower()
            if norm not in seen_norm:
                seen_norm.add(norm)
                summary_parts.append(f"- {rec_row['sec']}s 画面文字: {joined}")

    return records, "\n".join(summary_parts)


def extract_frames_ffmpeg(
    video_path: str,
    frames_dir: str,
    duration: float,
    count: int = 5,
    max_width: int = 540,
) -> List[Dict[str, Any]]:
    ffmpeg = _find_bin("ffmpeg")
    if not ffmpeg or not os.path.exists(video_path):
        return []
    os.makedirs(frames_dir, exist_ok=True)
    dur = duration if duration and duration > 1 else 20.0

    # 短视频（<=75s）跳过全片转场扫描直接高并发锚点抽帧，长视频再补充转场扫描
    raw_ts: List[float] = [
        0.4,
        1.5,
        2.8,
        round(min(max(dur * 0.25, 1.0), max(dur - 0.8, 1.0)), 1),
        round(min(max(dur * 0.48, 1.0), max(dur - 0.8, 1.0)), 1),
        round(min(max(dur * 0.72, 1.0), max(dur - 0.8, 1.0)), 1),
        round(max(dur - 0.8, 1.0), 1),
    ]
    if dur > 75:
        raw_ts.extend(_detect_scene_timestamps(ffmpeg, video_path, dur))

    raw_ts = sorted({round(max(0.2, min(t, max(dur - 0.3, 0.5))), 1) for t in raw_ts})
    uniq_ts: List[float] = []
    for t in raw_ts:
        if not uniq_ts or abs(t - uniq_ts[-1]) >= 0.7:
            uniq_ts.append(t)
    # 保证首帧 <= 1.5s 且尾帧接近结尾
    if len(uniq_ts) > 9:
        keep = [uniq_ts[0], uniq_ts[1]]
        mid_pool = uniq_ts[2:-1]
        step = max(len(mid_pool) / 6.0, 1.0)
        for i in range(6):
            idx = min(int(round(i * step)), len(mid_pool) - 1)
            if mid_pool[idx] not in keep:
                keep.append(mid_pool[idx])
        keep.append(uniq_ts[-1])
        uniq_ts = sorted(dict.fromkeys(keep))[:9]

    def _grab_one(idx_sec: Tuple[int, float]) -> Optional[Tuple[int, Dict[str, Any]]]:
        idx, sec = idx_sec
        fname = f"f_all_{idx:02d}_{int(sec)}s.jpg"
        fpath = os.path.join(frames_dir, fname)
        cmd = [
            ffmpeg,
            "-y",
            "-v", "error",
            "-ss", str(sec),
            "-i", video_path,
            "-an", "-sn", "-dn",
            "-frames:v", "1",
            "-vf", f"scale='min({max_width},iw)':-2",
            "-q:v", "5",
            fpath,
        ]
        res = subprocess.run(cmd, capture_output=True, text=True)
        if res.returncode == 0 and os.path.exists(fpath) and os.path.getsize(fpath) > 0:
            return idx, {"file": fname, "path": fpath, "sec": sec}
        return None

    results: List[Tuple[int, Dict[str, Any]]] = []
    workers = max(1, min(7, len(uniq_ts)))
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        for item in pool.map(_grab_one, list(enumerate(uniq_ts))):
            if item is not None:
                results.append(item)

    results.sort(key=lambda x: (x[0], x[1]["sec"]))
    return [item[1] for item in results]


def select_feishu_keyframes(all_frames: List[Dict[str, Any]], frames_dir: str, count: int = 5) -> List[Dict[str, Any]]:
    """从最多 9 帧候选中精选 5 张最具代表性帧另存为 f_00..f_04 供飞书 01 表上传。"""
    if not all_frames:
        return []
    if len(all_frames) <= count:
        picked = list(all_frames)
    else:
        picked = [all_frames[0]]
        if count > 2:
            inner = all_frames[1:-1]
            step = (len(inner) - 1) / float(max(count - 2, 1))
            for i in range(count - 2):
                picked.append(inner[min(int(round(i * step)), len(inner) - 1)])
        picked.append(all_frames[-1])

    selected: List[Dict[str, Any]] = []
    for idx, src in enumerate(picked[:count]):
        sec = src.get("sec", 0)
        fname = f"f_{idx:02d}_{int(sec)}s.jpg"
        fpath = os.path.join(frames_dir, fname)
        try:
            shutil.copy2(str(src["path"]), fpath)
            selected.append({"file": fname, "path": fpath, "sec": sec})
        except Exception:
            selected.append(src)
    return selected


def _parse_caption_ts(ts_str: str) -> float:
    cleaned = ts_str.strip().replace(",", ".")
    parts = cleaned.split(":")
    try:
        if len(parts) == 3:
            return round(int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2]), 1)
        if len(parts) == 2:
            return round(int(parts[0]) * 60 + float(parts[1]), 1)
        return round(float(cleaned), 1)
    except Exception:
        return 0.0


def _parse_caption_segments(raw_body: str, fmt: str = "") -> List[Dict[str, Any]]:
    body = raw_body.strip()
    if not body:
        return []
    # TikTok JSON caption format
    if body.startswith("{") or body.startswith("[") or fmt.lower() == "json":
        try:
            data = json.loads(body)
            utts = data.get("utterances") if isinstance(data, dict) else (data if isinstance(data, list) else [])
            segs: List[Dict[str, Any]] = []
            for u in utts or []:
                if not isinstance(u, dict):
                    continue
                txt = html_lib.unescape(re.sub(r"<[^>]+>", "", str(u.get("text") or ""))).strip()
                if not txt:
                    continue
                st_raw = float(u.get("start_time") or u.get("start") or 0)
                et_raw = float(u.get("end_time") or u.get("end") or 0)
                if st_raw > 1000 or et_raw > 1000:
                    st_raw /= 1000.0
                    et_raw /= 1000.0
                segs.append({"start": round(st_raw, 1), "end": round(et_raw, 1), "text": txt})
            if segs:
                return segs
        except Exception:
            pass

    # WebVTT / SRT cue parser
    ts_re = re.compile(
        r"((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{2,3})\s*-->\s*((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{2,3})"
    )
    segs = []
    cur_start: Optional[float] = None
    cur_end: Optional[float] = None
    cur_lines: List[str] = []

    def _flush() -> None:
        nonlocal cur_start, cur_end, cur_lines
        if cur_start is not None and cur_end is not None and cur_lines:
            joined = html_lib.unescape(re.sub(r"<[^>]+>", "", " ".join(cur_lines)))
            joined = re.sub(r"\s+", " ", joined).strip()
            if joined and (not segs or segs[-1]["text"] != joined):
                segs.append({"start": cur_start, "end": cur_end, "text": joined})
        cur_start = None
        cur_end = None
        cur_lines = []

    for line in body.splitlines():
        s = line.strip()
        if not s:
            _flush()
            continue
        if s.upper().startswith("WEBVTT") or s.startswith("Kind:") or s.startswith("Language:") or s.isdigit():
            continue
        m = ts_re.search(s)
        if m:
            _flush()
            cur_start = _parse_caption_ts(m.group(1))
            cur_end = _parse_caption_ts(m.group(2))
            continue
        if cur_start is not None:
            cur_lines.append(s)
    _flush()
    return segs


def _pick_best_subtitle_track(tracks: List[Dict[str, Any]], lang: str) -> Optional[Dict[str, Any]]:
    raw_lang = (lang or "").strip().lower()
    is_auto = raw_lang in ("", "auto", "detect", "multilingual")
    pref = raw_lang.split("-")[0] if not is_auto else ""
    candidates: List[Tuple[int, Dict[str, Any]]] = []
    for t in tracks:
        if not isinstance(t, dict):
            continue
        url = str(t.get("Url") or t.get("url") or "").strip()
        if not url.startswith("http"):
            continue
        t_lang = str(t.get("LanguageCodeName") or t.get("language") or t.get("languageCode") or "").lower()
        fmt = str(t.get("Format") or t.get("captionFormat") or "").lower()
        score = 0
        if not is_auto and (t_lang.startswith(pref) or (pref == "en" and "eng" in t_lang)):
            score += 10
        if str(t.get("Source") or "").upper() == "ASR":
            score += 4
        if "vtt" in fmt:
            score += 3
        elif "srt" in fmt:
            score += 2
        candidates.append((score, t))
    if not candidates:
        return None
    candidates.sort(key=lambda x: x[0], reverse=True)
    best_score, best_track = candidates[0]
    if not is_auto and best_score < 10 and lang:
        return None
    return best_track


def fetch_tiktok_native_subtitles(
    video_data: Dict[str, Any], resolved_url: str, lang: str = "en"
) -> Dict[str, Any]:
    """优先极速提取 TikTok 原生字幕轨（WebVTT/SRT/JSON），避免不必要的 Whisper 模型冷启动。"""
    tracks: List[Dict[str, Any]] = []
    if isinstance(video_data, dict):
        for k in ("subtitle_infos", "caption_infos"):
            val = video_data.get(k)
            if isinstance(val, list):
                tracks.extend(val)
        cla = video_data.get("cla_info")
        if isinstance(cla, dict) and isinstance(cla.get("caption_infos"), list):
            tracks.extend(cla["caption_infos"])

    if not tracks and resolved_url and "tiktok.com" in resolved_url.lower():
        req = urllib.request.Request(resolved_url, headers={"User-Agent": CHROME_UA})
        try:
            with urllib.request.urlopen(req, timeout=2.5) as resp:
                html_text = resp.read().decode("utf-8", errors="ignore")
            m = re.search(r'<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)</script>', html_text)
            if m:
                obj = json.loads(m.group(1))
                vid_obj = (
                    ((obj.get("__DEFAULT_SCOPE__") or {}).get("webapp.video-detail") or {})
                    .get("itemInfo") or {}
                ).get("itemStruct", {}).get("video") or {}
                for k in ("subtitleInfos",):
                    if isinstance(vid_obj.get(k), list):
                        tracks.extend(vid_obj[k])
                cla_web = vid_obj.get("claInfo")
                if isinstance(cla_web, dict) and isinstance(cla_web.get("captionInfos"), list):
                    tracks.extend(cla_web["captionInfos"])
        except Exception as e:
            return {"ok": False, "reason": f"获取原生字幕页面失败: {e}"}

    best = _pick_best_subtitle_track(tracks, lang)
    if not best:
        return {"ok": False, "reason": "未发现匹配的 TikTok 原生字幕轨"}

    sub_url = str(best.get("Url") or best.get("url") or "").strip()
    fmt = str(best.get("Format") or best.get("captionFormat") or "")
    try:
        req = urllib.request.Request(sub_url, headers={"User-Agent": CHROME_UA, "Referer": "https://www.tiktok.com/"})
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            raw_sub = resp.read().decode("utf-8", errors="replace")
    except Exception as e:
        return {"ok": False, "reason": f"下载原生字幕失败: {e}"}

    segs = _parse_caption_segments(raw_sub, fmt=fmt)
    if not segs:
        return {"ok": False, "reason": "原生字幕内容为空或无法解析"}
    full_text = " ".join(s["text"] for s in segs).strip()
    return {
        "ok": True,
        "source": f"tiktok_native_{fmt or 'vtt'}",
        "language": str(best.get("LanguageCodeName") or best.get("language") or lang),
        "full_text": full_text,
        "segments": segs,
    }


def _find_ggml_model(model: str = "base") -> Optional[str]:
    script_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    search_dirs = [
        os.path.expanduser("~/.cache/whisper"),
        os.path.join(script_root, "models"),
        "/opt/homebrew/share/whisper-cpp",
        "/usr/local/share/whisper-cpp",
    ]
    min_sizes = {
        "ggml-base.bin": 140_000_000,
        "ggml-small.bin": 450_000_000,
        "ggml-tiny.bin": 70_000_000,
    }
    names = [f"ggml-{model}.bin", "ggml-base.bin", "ggml-small.bin", "ggml-tiny.bin"]
    for d in search_dirs:
        for n in names:
            p = os.path.join(d, n)
            min_bytes = min_sizes.get(n, 20_000_000)
            if os.path.isfile(p) and os.path.getsize(p) >= min_bytes:
                return p
    return None


def transcribe_whisper(video_path: str, out_dir: str, lang: str = "auto", model: str = "base") -> Dict[str, Any]:
    ffmpeg = _find_bin("ffmpeg")
    whisper_cpp = _find_bin("whisper-cli") or _find_bin("whisper-cpp")
    whisper_bin = _find_bin("whisper")
    if not ffmpeg or (not whisper_cpp and not whisper_bin) or not os.path.exists(video_path):
        return {"ok": False, "reason": "缺少 ffmpeg 或 whisper 命令行工具，跳过语音转录"}

    norm_lang = (lang or "").strip().lower()
    is_auto = norm_lang in ("", "auto", "detect", "multilingual")

    wav_path = os.path.join(out_dir, "audio_16k.wav")
    res_aud = subprocess.run(
        [ffmpeg, "-y", "-v", "error", "-i", video_path, "-ar", "16000", "-ac", "1", wav_path],
        capture_output=True,
        text=True,
    )
    if res_aud.returncode != 0 or not os.path.exists(wav_path):
        return {"ok": False, "reason": f"音频提取失败（可能无音轨）：{res_aud.stderr.strip()}"}

    cpp_model = _find_ggml_model(model) if whisper_cpp else None
    cpp_prefix = os.path.join(out_dir, "audio_16k_cpp")
    cpp_json = cpp_prefix + ".json"
    json_out = os.path.join(out_dir, "audio_16k.json")

    try:
        # 1. 优先用 whisper-cpp (Apple Silicon Metal GPU 加速，约 1-2s 完成全片多语种转录)
        if whisper_cpp and cpp_model:
            cmd_cpp = [
                whisper_cpp,
                "-m", cpp_model,
                "-f", wav_path,
                "-l", "auto" if is_auto else norm_lang,
                "-np",
                "-oj",
                "-of", cpp_prefix,
            ]
            res_cpp = subprocess.run(cmd_cpp, capture_output=True, text=True)
            if res_cpp.returncode == 0 and os.path.isfile(cpp_json):
                cdata = json.load(open(cpp_json, "r", encoding="utf-8"))
                raw_tr = cdata.get("transcription") or []
                segs: List[Dict[str, Any]] = []
                for s in raw_tr:
                    txt = str(s.get("text") or "").strip()
                    if not txt:
                        continue
                    off = s.get("offsets") or {}
                    if "from" in off and "to" in off:
                        st_s = round(float(off["from"]) / 1000.0, 1)
                        et_s = round(float(off["to"]) / 1000.0, 1)
                    else:
                        ts = s.get("timestamps") or {}
                        st_s = _parse_caption_ts(str(ts.get("from") or "0"))
                        et_s = _parse_caption_ts(str(ts.get("to") or "0"))
                    segs.append({"start": st_s, "end": et_s, "text": txt})
                detected_lang = str((cdata.get("result") or {}).get("language") or ("auto" if is_auto else norm_lang))
                return {
                    "ok": True,
                    "source": f"whisper_cpp_{os.path.basename(cpp_model).replace('.bin', '')}",
                    "language": detected_lang,
                    "full_text": " ".join(s["text"] for s in segs).strip(),
                    "segments": segs,
                }

        # 2. 回退 PyTorch whisper（支持自动语种检测，不把西/法/德语强锁为 en）
        if not whisper_bin:
            return {"ok": False, "reason": "whisper-cpp 模型缺失且未安装 whisper 回退"}

        effective_model = model
        if norm_lang == "en" and model == "base":
            if os.path.isfile(os.path.expanduser("~/.cache/whisper/base.en.pt")):
                effective_model = "base.en"

        cmd = [
            whisper_bin,
            wav_path,
            "--model",
            effective_model,
            "--fp16",
            "False",
            "--condition_on_previous_text",
            "False",
            "--output_format",
            "json",
            "--output_dir",
            out_dir,
        ]
        if not is_auto:
            cmd.extend(["--language", lang])
        res_w = subprocess.run(cmd, capture_output=True, text=True)
        if res_w.returncode != 0 and effective_model != model:
            cmd[cmd.index(effective_model)] = model
            res_w = subprocess.run(cmd, capture_output=True, text=True)
        if res_w.returncode == 0 and os.path.exists(json_out):
            wdata = json.load(open(json_out, "r", encoding="utf-8"))
            segs = [
                {
                    "start": round(float(s.get("start", 0)), 1),
                    "end": round(float(s.get("end", 0)), 1),
                    "text": str(s.get("text", "")).strip(),
                }
                for s in (wdata.get("segments") or [])
                if str(s.get("text", "")).strip()
            ]
            return {
                "ok": True,
                "source": f"whisper_{effective_model}",
                "language": str(wdata.get("language") or ("auto" if is_auto else lang)),
                "full_text": str(wdata.get("text", "")).strip(),
                "segments": segs,
            }
        return {"ok": False, "reason": res_w.stderr.strip() or "whisper 执行未生成 JSON"}
    finally:
        for tmp_f in (wav_path, json_out, cpp_json):
            if os.path.exists(tmp_f):
                try:
                    os.remove(tmp_f)
                except OSError:
                    pass


def run_ytdlp_metadata(url: str, with_comments: bool = False) -> Tuple[Optional[Dict[str, Any]], str]:
    ytdlp = _find_bin("yt-dlp")
    if not ytdlp:
        return None, "未安装 yt-dlp，请先运行 pip install yt-dlp"
    cmd = [ytdlp, "--skip-download", "--dump-single-json"]
    if with_comments:
        cmd.extend(["--write-comments", "--extractor-args", "youtube:max_comments=80,all,30"])
    cmd.append(url)
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=35)
    except subprocess.TimeoutExpired:
        res = subprocess.run([ytdlp, "--skip-download", "--dump-single-json", url], capture_output=True, text=True, timeout=20)
    if res.returncode != 0:
        return None, (res.stderr or res.stdout or "yt-dlp 提取失败").strip()[:400]
    try:
        return json.loads(res.stdout), ""
    except Exception as e:
        return None, f"解析 yt-dlp 输出失败: {e}"


_VOC_SIGNAL_WORD_RE = re.compile(
    r"\b(?:size|sizing|fit|fits|fitted|wide|narrow|toe|toes|foot|feet|shoe|shoes|"
    r"nurse|nurses|shift|shifts|work|working|walk|walking|stand|standing|arch|"
    r"hurt|hurts|pain|achy|ache|sore|comfy|comfortable|comfort|slip|waterproof|"
    r"wash|washable|ugly|cute|bought|buy|order|ordered|pair|pairs|brand|brands|"
    r"socks?|rock|rocks|hours?|but|however|recommend|returned|return|break|"
    r"quality|sole|cushion|squish|toddler|delivery|shipping|color|width|heavy)\b"
    r"|尺码|码数|宽脚|偏大|偏小|脚趾|护士|久站|上班|走路|舒服|酸痛|脚痛|防水|水洗|显丑|颜值|回头|复购|退货|但是|不过",
    re.IGNORECASE,
)
_ONLY_MENTION_RE = re.compile(r"^(?:@[A-Za-z0-9._-]+\s*)+$")
_ONLY_PRICE_LINK_RE = re.compile(
    r"^(?:where|link\b|url\b|price\b|how much|cost\b|shop\b|cart\b|name of|what brand|drop the link|链接|多少钱|怎么买)[\s?!.,]*$",
    re.IGNORECASE,
)
_GENERIC_SHORT_RE = re.compile(
    r"^(?:nice|cute|love|love it|love these|loved it|wow|amazing|fire|same|facts|real|yes|no|omg|lol|lmao|haha+|period|need|want|so cute|obsessed|slay|yup|same+|me too|following|first|hi|hey)[\s!?.]*$",
    re.IGNORECASE,
)


def _strip_noise_symbols(text: str) -> str:
    kept_chars = [ch for ch in text if ch.isalnum() or ("\u4e00" <= ch <= "\u9fff")]
    return "".join(kept_chars).strip()


def clean_comments_for_voc(comments: List[Dict[str, Any]]) -> Dict[str, Any]:
    """规则预清洗评论：高信号留存，低信息水评可逆归档。"""
    kept: List[Dict[str, Any]] = []
    filtered: List[Dict[str, Any]] = []

    for item in comments:
        if not isinstance(item, dict):
            continue
        txt = str(item.get("text") or "").strip()
        if not txt:
            continue
        likes = int(item.get("likes") or 0)
        reps = item.get("replies") or []

        # 高赞、带实质回复或含具体场景/商品/转折信号词，一律保护保留
        has_signal = likes >= 2 or len(reps) > 0 or bool(_VOC_SIGNAL_WORD_RE.search(txt))
        reason = ""
        if not has_signal:
            alnum_core = _strip_noise_symbols(txt)
            if not alnum_core:
                reason = "纯表情符号"
            elif _ONLY_MENTION_RE.match(txt):
                reason = "纯@艾特互动"
            elif _ONLY_PRICE_LINK_RE.match(txt) or (
                len(txt) <= 28
                and re.search(r"\b(?:link|price|how much)\b", txt, re.IGNORECASE)
                and not _VOC_SIGNAL_WORD_RE.search(txt)
            ):
                reason = "仅问链接价格"
            elif _GENERIC_SHORT_RE.match(txt) or (len(txt) <= 12 and not any(c.isdigit() for c in txt)):
                reason = "单字泛赞/水评"

        if reason:
            f_item = dict(item)
            f_item["filter_reason"] = reason
            filtered.append(f_item)
        else:
            kept.append(item)

    raw_count = len(kept) + len(filtered)
    kept_count = len(kept)
    filtered_count = len(filtered)
    noise_ratio = round((filtered_count / raw_count) * 100, 1) if raw_count > 0 else 0.0
    return {
        "raw_count": raw_count,
        "kept_count": kept_count,
        "filtered_count": filtered_count,
        "noise_ratio": noise_ratio,
        "kept_comments": kept,
        "filtered_comments": filtered,
    }


_INTENT_BUCKETS = {
    "price_link": ("问链接/价格", re.compile(r"\b(?:link|price|how much|cost|cart|where to buy|where did you get|shop|discount|coupon)\b|链接|多少钱|怎么买|优惠", re.IGNORECASE)),
    "sizing_fit": ("问尺码/半码/偏码", re.compile(r"\b(?:size|sizing|half size|true to size|wide|width|narrow|fit|fits|exchange|return)\b|\b\d+(?:\.5)?\s*(?:wide|w)?\b|尺码|半码|偏大|偏小|宽脚", re.IGNORECASE)),
    "comfort_support": ("问舒适/足弓/场景边界", re.compile(r"\b(?:arch|support|stand|standing|walk|walking|hours?|shift|nurse|teacher|work|hurt|pain|rock|rocks|blister|heel|cushion)\b|足弓|久站|上班|护士|老师|磨脚|硌", re.IGNORECASE)),
    "style_color": ("问外观/配色/材质", re.compile(r"\b(?:color|colors|brown|black|floral|leopard|pattern|ugly|cute|swim|toddler|clown|leather|pu|waterproof|wash)\b|颜色|配色|外观|丑|可爱|水鞋|真皮|防水", re.IGNORECASE)),
}


def compute_purchase_intent_stats(comments: List[Dict[str, Any]]) -> Dict[str, Any]:
    """在噪音过滤前统计全量实采评论与回复的 4 类高购买意图计数与占比。"""
    flat_texts: List[str] = []
    for c in comments:
        if not isinstance(c, dict):
            continue
        t = str(c.get("text") or "").strip()
        if t:
            flat_texts.append(t)
        for r in c.get("replies") or []:
            rt = str((r or {}).get("text") or "").strip()
            if rt:
                flat_texts.append(rt)

    total = len(flat_texts)
    buckets: Dict[str, Dict[str, Any]] = {}
    for key, (label, pat) in _INTENT_BUCKETS.items():
        cnt = sum(1 for txt in flat_texts if pat.search(txt))
        pct = round((cnt / total) * 100, 1) if total > 0 else 0.0
        buckets[key] = {"label": label, "count": cnt, "pct": pct}

    summary_parts = [f"{v['label']} {v['count']}条({v['pct']}%)" for v in buckets.values()]
    summary_line = (
        f"【购买意图热词统计】基于 {total} 条实采原声（含回复）：" + "｜".join(summary_parts)
        if total > 0
        else "【购买意图热词统计】暂无足够样本"
    )
    return {"total_utterances": total, "buckets": buckets, "summary_line": summary_line}


def merge_comments_by_cid(
    existing_comments: List[Dict[str, Any]], incoming_comments: List[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    """按 cid（或 username+文本前缀）持久化合并历史与新采评论，消除平台抽样漂移。"""
    def _ckey(item: Dict[str, Any]) -> str:
        cid = str(item.get("cid") or "").strip()
        if cid:
            return f"cid:{cid}"
        uname = str(item.get("username") or "anonymous").strip().lower()
        txt = re.sub(r"\s+", " ", str(item.get("text") or "").strip().lower())[:60]
        return f"ut:{uname}:{txt}"

    merged: Dict[str, Dict[str, Any]] = {}
    for item in list(existing_comments or []) + list(incoming_comments or []):
        if not isinstance(item, dict) or not str(item.get("text") or "").strip():
            continue
        k = _ckey(item)
        if k not in merged:
            merged[k] = copy.deepcopy(item)
            continue
        cur = merged[k]
        cur["likes"] = max(int(cur.get("likes") or 0), int(item.get("likes") or 0))
        cur["reply_total"] = max(int(cur.get("reply_total") or 0), int(item.get("reply_total") or 0))
        if len(str(item.get("text") or "")) > len(str(cur.get("text") or "")):
            cur["text"] = item["text"]
        rep_map: Dict[str, Dict[str, Any]] = {}
        for rep in list(cur.get("replies") or []) + list(item.get("replies") or []):
            if not isinstance(rep, dict) or not str(rep.get("text") or "").strip():
                continue
            rk = _ckey(rep)
            if rk not in rep_map or int(rep.get("likes") or 0) > int(rep_map[rk].get("likes") or 0):
                rep_map[rk] = copy.deepcopy(rep)
        reps_sorted = sorted(rep_map.values(), key=lambda x: int(x.get("likes") or 0), reverse=True)
        cur["replies"] = reps_sorted

    out = list(merged.values())
    out.sort(key=lambda x: (int(x.get("likes") or 0), int(x.get("reply_total") or 0), len(x.get("replies") or [])), reverse=True)
    return out


def parse_extra_comments_file(file_path: str) -> List[Dict[str, Any]]:
    """读取人工/浏览器导出的 JSON 或纯文本评论，转换为标准结构供合并分析。"""
    if not file_path or not os.path.isfile(file_path):
        return []
    raw = open(file_path, "r", encoding="utf-8", errors="replace").read().strip()
    if not raw:
        return []
    try:
        data = json.loads(raw)
        if isinstance(data, list):
            out = []
            for idx, item in enumerate(data):
                if isinstance(item, dict) and str(item.get("text") or "").strip():
                    out.append({
                        "cid": str(item.get("cid") or f"extra_{idx}"),
                        "username": str(item.get("username") or "manual"),
                        "nickname": str(item.get("nickname") or ""),
                        "likes": int(item.get("likes") or 0),
                        "reply_total": len(item.get("replies") or []),
                        "text": str(item.get("text") or "").strip(),
                        "replies": item.get("replies") or [],
                    })
                elif isinstance(item, str) and item.strip():
                    out.append({"cid": f"extra_{idx}", "username": "manual", "likes": 0, "reply_total": 0, "text": item.strip(), "replies": []})
            return out
    except Exception:
        pass
    out_lines: List[Dict[str, Any]] = []
    for idx, ln in enumerate(raw.splitlines()):
        txt = ln.strip().lstrip("-• ").strip()
        if len(txt) >= 3:
            out_lines.append({"cid": f"extra_ln_{idx}", "username": "manual", "likes": 0, "reply_total": 0, "text": txt, "replies": []})
    return out_lines


def build_comments_markdown(
    comments_info: Dict[str, Any],
    max_rows: int = 25,
    cleaning: Optional[Dict[str, Any]] = None,
    intent_stats: Optional[Dict[str, Any]] = None,
) -> str:
    clist = comments_info.get("comments") or []
    ptotal = comments_info.get("platform_total") or len(clist)
    rtop = comments_info.get("retrieved_top") or 0
    rrep = comments_info.get("retrieved_replies") or 0
    if not clist:
        return f"平台显示总评论约 {ptotal} 条，当前免登录接口未返回评论正文（请勿编造，可使用手机端查看或补充）。"

    clean_res = cleaning if cleaning is not None else clean_comments_for_voc(clist)
    intent_res = intent_stats if intent_stats is not None else compute_purchase_intent_stats(clist)
    kept_list = clean_res.get("kept_comments") or []
    filtered_list = clean_res.get("filtered_comments") or []
    raw_cnt = clean_res.get("raw_count", len(clist))
    kept_cnt = clean_res.get("kept_count", len(kept_list))
    filt_cnt = clean_res.get("filtered_count", len(filtered_list))
    noise_ratio = clean_res.get("noise_ratio", 0.0)

    display_list = kept_list if kept_list else clist
    lines = [
        f"【评论预清洗统计】实采原始 {raw_cnt} 条｜高信号留存 {kept_cnt} 条｜过滤低信息水评 {filt_cnt} 条（噪音比 {noise_ratio}%｜支持看板一键展开恢复）",
        str(intent_res.get("summary_line") or ""),
        "",
        "| 点赞 | 发言人 | 评论原文（含热评回复） | 信号类型 |",
        "| --- | --- | --- | --- |",
    ]
    for item in display_list[:max_rows]:
        likes = item.get("likes", 0)
        uname = str(item.get("username", "anonymous")).replace("|", "｜")
        txt = str(item.get("text", "")).replace("|", "｜").replace("\n", " ").strip()
        if not txt:
            continue
        rep_str = ""
        reps = sorted(item.get("replies") or [], key=lambda x: int((x or {}).get("likes") or 0), reverse=True)
        if reps:
            rep_chunks = []
            for rep in reps[:5]:
                rep_txt = str((rep or {}).get("text") or "")[:140].replace("|", "｜").replace("\n", " ").strip()
                if rep_txt:
                    rlikes = int((rep or {}).get("likes") or 0)
                    ruser = str((rep or {}).get("username") or "user")
                    rep_chunks.append(f"[{rlikes}赞]@{ruser}: {rep_txt}")
            if rep_chunks:
                rep_str = " 〔↳ 回复：" + " / ".join(rep_chunks) + "〕"
        lines.append(f"| {likes} | @{uname} | {txt}{rep_str} | 实采原声待标注 |")

    lines.append("")
    lines.append(
        f"说明：平台标称总评 {ptotal} 条；本次通过 `{comments_info.get('route_used')}` 实采顶级评论 {rtop} 条 + 回复 {rrep} 条（高信号留存 {kept_cnt} 条，按点赞降序展示前 {min(len(display_list), max_rows)} 条）。"
    )
    if filtered_list:
        lines.append("")
        lines.append("【已过滤低信息评论（可逆留档）】")
        for fitem in filtered_list[:50]:
            flikes = fitem.get("likes", 0)
            funame = str(fitem.get("username", "anonymous")).replace("|", "｜")
            freason = str(fitem.get("filter_reason") or "低信息噪音")
            ftxt = str(fitem.get("text") or "").replace("|", "｜").replace("\n", " ").strip()
            lines.append(f"- [点赞{flikes}｜{freason}] @{funame}: {ftxt}")
    return "\n".join(ln for ln in lines if ln is not None)


def main() -> None:
    run_started = time.monotonic()
    parser = argparse.ArgumentParser(description="多平台短视频全量提取工具（元数据+全部评论+视频+抽帧+转录）")
    parser.add_argument("url", help="公开视频链接（TikTok / YouTube / Instagram / Pinterest / 抖音 / 小红书）")
    parser.add_argument("--out", default="", help="输出目录（默认 ./output/<video_id>）")
    parser.add_argument("--download", action="store_true", help="下载视频文件到本地输出目录")
    parser.add_argument("--frames", action="store_true", help="自动下载并抽取 5 张关键帧（隐含下载临时视频）")
    parser.add_argument("--transcribe", action="store_true", help="调用 whisper 转录口播逐字稿（隐含下载）")
    parser.add_argument("--lang", default="auto", help="Whisper 转录语言（auto 自动检测或 en/zh，默认 auto）")
    parser.add_argument("--whisper-model", default="base", help="Whisper 模型名（默认 base）")
    parser.add_argument("--max-comment-pages", type=int, default=8, help="TikTok 评论最多翻页数（每页50条）")
    parser.add_argument("--extra-comments-file", default="", help="附加本地 JSON 或逐行文本评论文件（用于抖音/小红书或人工补充合并）")
    parser.add_argument("--progress-dir", default="", help="原子写入各阶段采集快照")
    args = parser.parse_args()

    raw_url = args.url.strip()
    resolved_url = resolve_redirect(raw_url) if any(k in raw_url for k in ["vm.tiktok.com", "vt.tiktok.com", "v.douyin.com", "xhslink.com", "pin.it"]) else raw_url
    platform = detect_platform(resolved_url)
    snapshot_date = datetime.datetime.now().strftime("%Y-%m-%d")

    url_handle, vid = parse_tiktok_url_ids(resolved_url)
    out_dir = args.out or os.path.join(".", "output", vid or f"video_{int(time.time())}")
    os.makedirs(out_dir, exist_ok=True)
    existing_comments: List[Dict[str, Any]] = []
    prev_json_path = os.path.join(out_dir, "extract_result.json")
    if os.path.isfile(prev_json_path):
        try:
            prev_obj = json.load(open(prev_json_path, "r", encoding="utf-8"))
            existing_comments = list((prev_obj.get("comments_summary") or {}).get("comments") or [])
        except Exception:
            existing_comments = []
    extra_file_comments = parse_extra_comments_file(args.extra_comments_file) if args.extra_comments_file else []

    lock_path = os.path.join(out_dir, ".running.lock")
    try:
        with open(lock_path, "w", encoding="utf-8") as lf:
            json.dump({"timestamp": time.time(), "pid": os.getpid(), "url": raw_url}, lf)
    except OSError:
        pass

    result: Dict[str, Any] = {
        "source_url": raw_url,
        "resolved_url": resolved_url,
        "platform": platform,
        "snapshot_date": snapshot_date,
        "video_id": vid,
        "author_handle": url_handle or "@未知账号",
        "author_nickname": "",
        "follower_count": "未获取：TikTok 等平台无免鉴权粉丝数接口，需打开主页人工核对",
        "publish_date": snapshot_date,
        "publish_timestamp_ms": int(time.time() * 1000),
        "duration_sec": 0,
        "play_count": 0,
        "digg_count": 0,
        "comment_count": 0,
        "collect_count": 0,
        "share_count": 0,
        "engagement_total": 0,
        "engagement_rate": "0.00%",
        "caption_and_hashtags": "",
        "music_title": "",
        "video_download_url": "",
        "video_cover_url": "",
        "video_file_path": "",
        "comments_summary": {},
        "comment_cleaning": {},
        "purchase_intent_stats": {},
        "comments_markdown": "",
        "transcript": {"ok": False, "reason": "未启用 --transcribe"},
        "keyframes": [],
        "keyframes_all": [],
        "contact_sheet_path": "",
        "on_screen_ocr": [],
        "on_screen_ocr_summary": "",
        "shop_anchor": {},
        "gaps": [],
    }

    result_lock = threading.Lock()

    def _finalize_frames(all_frames: List[Dict[str, Any]]) -> None:
        frames_dir_local = os.path.join(out_dir, "frames")
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as fp_pool:
            f_pick = fp_pool.submit(select_feishu_keyframes, all_frames, frames_dir_local, 5)
            f_sheet = fp_pool.submit(build_contact_sheet, all_frames, os.path.join(out_dir, "frames_contact_sheet.jpg"))
            f_ocr = fp_pool.submit(extract_onscreen_ocr_vision, all_frames)
            feishu_5 = f_pick.result()
            sheet_path = f_sheet.result()
            ocr_rows, ocr_sum = f_ocr.result()
        with result_lock:
            result["keyframes_all"] = all_frames
            result["keyframes"] = feishu_5
            result["contact_sheet_path"] = sheet_path
            result["on_screen_ocr"] = ocr_rows
            result["on_screen_ocr_summary"] = ocr_sum

    def publish(stage: str) -> None:
        if not args.progress_dir:
            return
        os.makedirs(args.progress_dir, exist_ok=True)
        with result_lock:
            snapshot = copy.deepcopy(result)
        snapshot["progress_stage"] = stage
        snapshot["progress_at"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        snapshot["elapsed_seconds"] = round(time.monotonic() - run_started, 2)
        path = os.path.join(args.progress_dir, f"{stage}.json")
        temp = path + ".tmp"
        with open(temp, "w", encoding="utf-8") as f:
            json.dump(snapshot, f, ensure_ascii=False, indent=2)
        os.replace(temp, path)

    def set_comments(c_info: Dict[str, Any]) -> None:
        merged_list = merge_comments_by_cid(
            existing_comments + extra_file_comments,
            list(c_info.get("comments") or []),
        )
        merged_info = dict(c_info)
        merged_info["comments"] = merged_list
        merged_info["retrieved_top"] = len(merged_list)
        merged_info["retrieved_replies"] = sum(len(x.get("replies") or []) for x in merged_list)
        if existing_comments and merged_list:
            merged_info["merged_with_history"] = True
        cleaning_res = clean_comments_for_voc(merged_list)
        intent_res = compute_purchase_intent_stats(merged_list)
        with result_lock:
            if not merged_info.get("platform_total") and result["comment_count"]:
                merged_info["platform_total"] = result["comment_count"]
            result["comments_summary"] = merged_info
            result["purchase_intent_stats"] = intent_res
            result["comment_cleaning"] = {
                "raw_count": cleaning_res["raw_count"],
                "kept_count": cleaning_res["kept_count"],
                "filtered_count": cleaning_res["filtered_count"],
                "noise_ratio": cleaning_res["noise_ratio"],
                "filtered_comments": [
                    {"username": fc.get("username", "anonymous"), "likes": fc.get("likes", 0),
                     "text": fc.get("text", ""), "filter_reason": fc.get("filter_reason", "")}
                    for fc in cleaning_res["filtered_comments"]
                ],
            }
            result["comments_markdown"] = build_comments_markdown(
                merged_info, cleaning=cleaning_res, intent_stats=intent_res
            )
            if not merged_list:
                result["gaps"].append("评论正文未抓取到，可能受平台限制或该视频无评论")
        publish("comments")

    need_media = args.download or args.frames or args.transcribe
    tmp_video = os.path.join(out_dir, f"{platform}_{vid or 'video'}.mp4")
    downloaded_pre = False
    pre_dl_err = ""
    transcript_handled = False
    frames_handled = False
    media_pool: Optional[concurrent.futures.ThreadPoolExecutor] = None
    media_frame_future: Optional[concurrent.futures.Future] = None
    media_transcript_future: Optional[concurrent.futures.Future] = None

    if platform == "TikTok":
        meta_raw_data: Dict[str, Any] = {}
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as net_pool:
            fut_meta = net_pool.submit(fetch_tiktok_metadata, resolved_url)
            fut_comments = (
                net_pool.submit(fetch_tiktok_comments, resolved_url, vid, args.max_comment_pages)
                if vid
                else None
            )
            fut_sub = (
                net_pool.submit(fetch_tiktok_native_subtitles, {}, resolved_url, args.lang)
                if args.transcribe
                else None
            )

            meta_res = fut_meta.result()
            route = meta_res.get("route")
            with result_lock:
                if route in ("tikwm_post", "tikwm_get"):
                    meta_raw_data = meta_res["data"]
                    d = meta_raw_data
                    author = d.get("author") or {}
                    uid = author.get("unique_id") or url_handle.lstrip("@")
                    result["video_id"] = str(d.get("id") or vid)
                    result["author_handle"] = f"@{uid}" if uid else "@未知账号"
                    result["author_nickname"] = str(author.get("nickname") or "")
                    ctime = int(d.get("create_time") or 0)
                    if ctime > 0:
                        result["publish_timestamp_ms"] = ctime * 1000
                        result["publish_date"] = datetime.datetime.fromtimestamp(ctime).strftime("%Y-%m-%d")
                    result["duration_sec"] = d.get("duration") or 0
                    result["play_count"] = int(d.get("play_count") or 0)
                    result["digg_count"] = int(d.get("digg_count") or 0)
                    result["comment_count"] = int(d.get("comment_count") or 0)
                    result["collect_count"] = int(d.get("collect_count") or 0)
                    result["share_count"] = int(d.get("share_count") or 0)
                    result["caption_and_hashtags"] = str(d.get("title") or "").strip()
                    result["music_title"] = str((d.get("music_info") or {}).get("title") or "")
                    result["video_download_url"] = str(d.get("play") or d.get("wmplay") or "")
                    result["video_cover_url"] = str(d.get("cover") or d.get("origin_cover") or "")
                    anchors_raw = d.get("anchors") or d.get("commerce_info") or {}
                    if anchors_raw:
                        result["shop_anchor"] = anchors_raw if isinstance(anchors_raw, dict) else {"anchors": anchors_raw}
                elif route == "tiktok_oembed":
                    oe = meta_res["oembed"]
                    uid = str(oe.get("author_unique_id") or oe.get("author_name") or url_handle.lstrip("@"))
                    result["author_handle"] = f"@{uid}"
                    result["caption_and_hashtags"] = str(oe.get("title") or "").strip()
                    result["gaps"].append(f"播放/互动数未获取：{'; '.join(meta_res.get('errors', []))}")
                else:
                    result["gaps"].append(f"TikTok 元数据失败：{'; '.join(meta_res.get('errors', []))}")

                if result["play_count"] > 0:
                    early_engagement = (
                        result["digg_count"]
                        + result["comment_count"]
                        + result["collect_count"]
                        + result["share_count"]
                    )
                    result["engagement_total"] = early_engagement
                    result["engagement_rate"] = f"{early_engagement / result['play_count'] * 100:.2f}%"
            publish("metadata")

            target_vid = result["video_id"] or vid
            if fut_comments is None:
                fut_comments = net_pool.submit(
                    fetch_tiktok_comments, resolved_url, target_vid, args.max_comment_pages
                )

            fut_dl = (
                net_pool.submit(http_download_file, result["video_download_url"], tmp_video)
                if need_media and result["video_download_url"]
                else None
            )

            # 若 tikwm 元数据已携带字幕轨信息，立即并行抢解析，不必干等网页 HTML 超时
            fut_sub_meta = (
                net_pool.submit(fetch_tiktok_native_subtitles, meta_raw_data, "", args.lang)
                if args.transcribe and meta_raw_data and any(meta_raw_data.get(k) for k in ("subtitle_infos", "caption_infos", "cla_info"))
                else None
            )

            media_pool = concurrent.futures.ThreadPoolExecutor(max_workers=2)
            dl_done = False
            sub_done_failed = False

            def _maybe_start_whisper() -> None:
                nonlocal media_transcript_future
                if (
                    args.transcribe
                    and not transcript_handled
                    and media_transcript_future is None
                    and dl_done
                    and downloaded_pre
                ):
                    media_transcript_future = media_pool.submit(
                        transcribe_whisper, tmp_video, out_dir, args.lang, args.whisper_model
                    )
                    def _on_tr(fut: concurrent.futures.Future) -> None:
                        nonlocal transcript_handled
                        res_tr = fut.result()
                        if not transcript_handled and (res_tr.get("ok") or not (result.get("transcript") or {}).get("ok")):
                            with result_lock:
                                result["transcript"] = res_tr
                            if res_tr.get("ok"):
                                transcript_handled = True
                            publish("transcript")
                    media_transcript_future.add_done_callback(_on_tr)

            active_net_futs = [f for f in (fut_dl, fut_sub_meta, fut_sub, fut_comments) if f is not None]
            for completed in concurrent.futures.as_completed(active_net_futs):
                if completed is fut_dl:
                    dl_done = True
                    downloaded_pre, pre_dl_err = completed.result()
                    if downloaded_pre:
                        if args.frames and not frames_handled and media_frame_future is None:
                            media_frame_future = media_pool.submit(
                                extract_frames_ffmpeg,
                                tmp_video,
                                os.path.join(out_dir, "frames"),
                                float(result["duration_sec"] or 20.0),
                                5,
                            )
                            def _on_fr(fut: concurrent.futures.Future) -> None:
                                nonlocal frames_handled
                                res_fr = fut.result()
                                _finalize_frames(res_fr)
                                frames_handled = True
                                publish("frames")
                            media_frame_future.add_done_callback(_on_fr)
                        _maybe_start_whisper()
                elif completed is fut_sub_meta:
                    sub_meta_res = completed.result()
                    if sub_meta_res.get("ok") and not transcript_handled:
                        with result_lock:
                            result["transcript"] = sub_meta_res
                        transcript_handled = True
                        publish("transcript")
                elif completed is fut_sub:
                    sub_res = completed.result()
                    if not sub_res.get("ok") and meta_raw_data and fut_sub_meta is None:
                        sub_res = fetch_tiktok_native_subtitles(meta_raw_data, "", args.lang)
                    if sub_res.get("ok") and not transcript_handled:
                        with result_lock:
                            result["transcript"] = sub_res
                        transcript_handled = True
                        publish("transcript")
                    elif not transcript_handled:
                        sub_done_failed = True
                        _maybe_start_whisper()
                elif completed is fut_comments:
                    set_comments(completed.result())

            if media_frame_future:
                media_frame_future.result()
            if media_transcript_future:
                media_transcript_future.result()
            media_pool.shutdown(wait=True)
            if not args.download and os.path.exists(tmp_video):
                try:
                    os.remove(tmp_video)
                    result["video_file_path"] = "(仅临时处理，已完成抽帧/转录并清理)"
                except OSError:
                    pass
            # TikTok 分支已全量并发完成帧与转录，跳过末尾冗余 media_pool 等待
            media_pool = None

    elif platform in ("YouTube", "Instagram", "Pinterest"):
        ydata, yerr = run_ytdlp_metadata(resolved_url, with_comments=(platform == "YouTube"))
        if ydata:
            result["video_id"] = str(ydata.get("id") or vid)
            uid = str(ydata.get("uploader_id") or ydata.get("uploader") or "")
            result["author_handle"] = uid if uid.startswith("@") else f"@{uid}" if uid else "@未知账号"
            result["author_nickname"] = str(ydata.get("uploader") or "")
            udate = str(ydata.get("upload_date") or "")
            if len(udate) == 8:
                result["publish_date"] = f"{udate[:4]}-{udate[4:6]}-{udate[6:]}"
                dt = datetime.datetime.strptime(result["publish_date"], "%Y-%m-%d")
                result["publish_timestamp_ms"] = int(dt.timestamp() * 1000)
            result["duration_sec"] = ydata.get("duration") or 0
            result["play_count"] = int(ydata.get("view_count") or 0)
            result["digg_count"] = int(ydata.get("like_count") or 0)
            result["comment_count"] = int(ydata.get("comment_count") or 0)
            result["caption_and_hashtags"] = str(ydata.get("title") or "") + "\n" + str(ydata.get("description") or "")[:500]
            if str(ydata.get("thumbnail") or "").startswith("http"):
                result["video_cover_url"] = str(ydata["thumbnail"])

            # 解析 YouTube 自动/人工字幕轨（如 available）
            if args.transcribe and isinstance(ydata.get("subtitles") or ydata.get("automatic_captions"), dict):
                sub_dict = (ydata.get("subtitles") or {}).get(args.lang) or (ydata.get("automatic_captions") or {}).get(args.lang) or []
                vtt_entry = next((s for s in sub_dict if isinstance(s, dict) and s.get("ext") in ("vtt", "srt") and s.get("url")), None)
                if vtt_entry:
                    try:
                        req_s = urllib.request.Request(str(vtt_entry["url"]), headers={"User-Agent": CHROME_UA})
                        with urllib.request.urlopen(req_s, timeout=5) as rs:
                            raw_vtt = rs.read().decode("utf-8", errors="replace")
                        segs = _parse_caption_segments(raw_vtt, fmt=str(vtt_entry.get("ext") or "vtt"))
                        if segs:
                            result["transcript"] = {
                                "ok": True,
                                "source": f"{platform.lower()}_caption_{vtt_entry.get('ext')}",
                                "language": args.lang,
                                "full_text": " ".join(s["text"] for s in segs).strip(),
                                "segments": segs,
                            }
                            transcript_handled = True
                    except Exception:
                        pass

            # 解析 yt-dlp 抓回的真实评论
            raw_yc = ydata.get("comments") or []
            if isinstance(raw_yc, list) and raw_yc:
                parsed_top: Dict[str, Dict[str, Any]] = {}
                pending_reps: List[Tuple[str, Dict[str, Any]]] = []
                for yc in raw_yc:
                    if not isinstance(yc, dict):
                        continue
                    cid = str(yc.get("id") or "")
                    parent = str(yc.get("parent") or "root")
                    node = {
                        "cid": cid,
                        "username": str(yc.get("author") or "anonymous").lstrip("@"),
                        "nickname": str(yc.get("author") or ""),
                        "likes": int(yc.get("like_count") or 0),
                        "reply_total": 0,
                        "text": str(yc.get("text") or "").strip(),
                        "replies": [],
                    }
                    if not node["text"]:
                        continue
                    if parent == "root" or not parent:
                        parsed_top[cid or str(len(parsed_top))] = node
                    else:
                        pending_reps.append((parent, node))
                for p_id, rnode in pending_reps:
                    if p_id in parsed_top:
                        parsed_top[p_id]["replies"].append(rnode)
                        parsed_top[p_id]["reply_total"] += 1
                top_list = sorted(parsed_top.values(), key=lambda x: x["likes"], reverse=True)
                set_comments({
                    "route_used": f"ytdlp_{platform.lower()}_comments",
                    "platform_total": result["comment_count"] or len(top_list),
                    "retrieved_top": len(top_list),
                    "retrieved_replies": sum(len(x["replies"]) for x in top_list),
                    "comments": top_list,
                    "errors": [],
                })
            elif existing_comments or extra_file_comments:
                set_comments({"route_used": "local_merged_extra", "platform_total": result["comment_count"], "comments": [], "errors": []})
            else:
                result["comments_markdown"] = f"该平台（{platform}）公开元数据未附带全量评论流，可通过 `--extra-comments-file` 传入导出的评论或人工查看补充。"
                result["gaps"].append(f"{platform} 全量评论需 API Key 或人工读取")
        else:
            result["gaps"].append(f"{platform} yt-dlp 元数据失败：{yerr}")
    else:
        if existing_comments or extra_file_comments:
            set_comments({"route_used": "local_merged_extra", "platform_total": 0, "comments": [], "errors": []})
        else:
            result["gaps"].append(f"{platform} 无公开免登录自动化 API（严禁绕过登录/验证码），建议使用 Ego Lite 浏览器打开原链接后通过 `--extra-comments-file` 或看板导入补充")
            result["comments_markdown"] = f"当前平台（{platform}）未走免登录公开 API 拉取评论，请在浏览器确认或导入评论后补充。"

    if platform != "TikTok":
        publish("metadata")
        if not result.get("comments_summary"):
            publish("comments")
        if transcript_handled:
            publish("transcript")

    # Engagement calculation
    with result_lock:
        eng_total = result["digg_count"] + result["comment_count"] + result["collect_count"] + result["share_count"]
        result["engagement_total"] = eng_total
        if result["play_count"] > 0:
            result["engagement_rate"] = f"{(eng_total / result['play_count']) * 100:.2f}%"

    # Media Download -> Keyframes -> Whisper（抽帧与转录并行执行；若 TikTok 原生字幕已命中则跳过 Whisper）
    if need_media:
        downloaded = downloaded_pre
        if not downloaded and result["video_download_url"]:
            if pre_dl_err:
                result["gaps"].append(f"play 直链下载失败：{pre_dl_err}")
            else:
                ok_dl, dl_err = http_download_file(result["video_download_url"], tmp_video)
                if ok_dl:
                    downloaded = True
                else:
                    result["gaps"].append(f"play 直链下载失败：{dl_err}")
        if not downloaded and not (frames_handled and transcript_handled):
            ytdlp = _find_bin("yt-dlp")
            if ytdlp:
                res_yd = subprocess.run(
                    [ytdlp, "-f", "mp4/best", "-o", tmp_video, resolved_url],
                    capture_output=True,
                    text=True,
                )
                if res_yd.returncode == 0 and os.path.exists(tmp_video):
                    downloaded = True
                else:
                    result["gaps"].append(f"yt-dlp 下载视频失败：{res_yd.stderr[:240]}")

        if downloaded:
            result["video_file_path"] = tmp_video
            frames_dir = os.path.join(out_dir, "frames")
            need_frames_run = args.frames and not frames_handled and media_frame_future is None
            need_tr_run = args.transcribe and not transcript_handled and media_transcript_future is None
            if media_pool is not None:
                if media_frame_future:
                    media_frame_future.result()
                if media_transcript_future:
                    media_transcript_future.result()
                media_pool.shutdown(wait=True)
            if need_frames_run and need_tr_run:
                with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                    fut_frames = pool.submit(
                        extract_frames_ffmpeg,
                        tmp_video,
                        frames_dir,
                        float(result["duration_sec"] or 20.0),
                        5,
                    )
                    fut_tr = pool.submit(
                        transcribe_whisper,
                        tmp_video,
                        out_dir,
                        args.lang,
                        args.whisper_model,
                    )
                    for future in concurrent.futures.as_completed((fut_frames, fut_tr)):
                        if future is fut_frames:
                            _finalize_frames(future.result())
                            publish("frames")
                        else:
                            result["transcript"] = future.result()
                            publish("transcript")
            elif need_frames_run:
                _finalize_frames(
                    extract_frames_ffmpeg(
                        tmp_video, frames_dir, float(result["duration_sec"] or 20.0), count=5
                    )
                )
                publish("frames")
            elif need_tr_run:
                result["transcript"] = transcribe_whisper(
                    tmp_video, out_dir, lang=args.lang, model=args.whisper_model
                )
                publish("transcript")
            if not args.download and os.path.exists(tmp_video):
                try:
                    os.remove(tmp_video)
                    result["video_file_path"] = "(仅临时处理，已完成抽帧/转录并清理)"
                except OSError:
                    pass
        elif media_pool is not None:
            media_pool.shutdown(wait=True)

    duration = float(result.get("duration_sec") or 0)
    transcript = result.get("transcript") or {}
    if duration > 0 and isinstance(transcript, dict):
        overrun = [s for s in transcript.get("segments") or [] if float(s.get("end") or 0) > duration + 1]
        if overrun:
            result["gaps"].append(f"口播时间戳超过片长：{len(overrun)} 段，最大结束 {max(float(s.get('end') or 0) for s in overrun):.1f}s > {duration:.1f}s；须人工核对")
    publish("complete")
    json_path = os.path.join(out_dir, "extract_result.json")
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)

    print(json.dumps({
        "ok": True,
        "output_json": os.path.abspath(json_path),
        "platform": platform,
        "author": result["author_handle"],
        "video_id": result["video_id"],
        "play_count": result["play_count"],
        "engagement_total": result["engagement_total"],
        "engagement_rate": result["engagement_rate"],
        "comments_retrieved_top": result["comments_summary"].get("retrieved_top", 0),
        "comments_retrieved_replies": result["comments_summary"].get("retrieved_replies", 0),
        "keyframes_count": len(result["keyframes"]),
        "keyframes_all_count": len(result["keyframes_all"]),
        "contact_sheet_path": result["contact_sheet_path"],
        "ocr_lines_count": len(result["on_screen_ocr"]),
        "transcript_ok": result["transcript"].get("ok", False),
        "gaps": result["gaps"],
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
