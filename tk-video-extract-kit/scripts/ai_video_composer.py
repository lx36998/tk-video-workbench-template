#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""本机 24fps AI 分镜合成器（支持 FFmpeg 帧级裁剪拼接 + 字幕烧录 + 可选音轨合成 + 规格检查）。"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import tempfile
import urllib.request
from typing import Any, Dict, List, Optional


def validate_shot_timeline(shots: List[Dict[str, Any]], target_duration_sec: int) -> List[str]:
    errors: List[str] = []
    if not isinstance(shots, list) or not (2 <= len(shots) <= 8):
        errors.append(f"镜头数量必须在 2–8 镜之间，当前为 {len(shots) if isinstance(shots, list) else 0}")
        return errors
    total_keep = 0
    for idx, s in enumerate(shots, 1):
        sf = int(s.get("startFrame") or 0)
        kf = int(s.get("keepFrames") or 0)
        if sf < 0:
            errors.append(f"第 {idx} 镜 startFrame={sf} 不能为负")
        if kf <= 0:
            errors.append(f"第 {idx} 镜 keepFrames={kf} 必须为正整数")
        if sf + kf > 96:
            errors.append(f"第 {idx} 镜 startFrame({sf})+keepFrames({kf})={sf+kf} 超过 4s(96帧) 上限")
        total_keep += kf
    expected = int(target_duration_sec) * 24
    if total_keep != expected:
        errors.append(f"保留帧总和 {total_keep} != 目标时长 {target_duration_sec}s × 24 = {expected}")
    return errors


def _format_srt_time(ms: int) -> str:
    sec = max(0, ms) // 1000
    rem = max(0, ms) % 1000
    return f"{sec // 3600:02d}:{(sec % 3600) // 60:02d}:{sec % 60:02d},{rem:03d}"


def build_srt_from_shots(shots: List[Dict[str, Any]]) -> str:
    cursor_ms = 0
    blocks: List[str] = []
    for idx, s in enumerate(shots, 1):
        kf = max(12, int(s.get("keepFrames") or 48))
        dur_ms = round((kf / 24.0) * 1000)
        start_s = _format_srt_time(cursor_ms)
        end_s = _format_srt_time(cursor_ms + dur_ms)
        cursor_ms += dur_ms
        line = str(s.get("subtitleEn") or s.get("subtitleZh") or f"Shot {idx}").strip()
        blocks.append(f"{idx}\n{start_s} --> {end_s}\n{line}")
    return "\n\n".join(blocks)


def _download_or_copy(src: str, dst: str) -> str:
    if src.startswith("http://") or src.startswith("https://"):
        req = urllib.request.Request(src, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=60) as r, open(dst, "wb") as f:
            f.write(r.read())
        return dst
    if os.path.isfile(src):
        return src
    raise FileNotFoundError(f"找不到分镜素材: {src}")


def compose_video_from_job(
    job: Dict[str, Any],
    out_dir: str,
    *,
    audio_path: Optional[str] = None,
    burn_subtitles: bool = True,
) -> Dict[str, Any]:
    shots = job.get("shots") or []
    dur_sec = int(job.get("targetDurationSec") or 15)
    res_tag = str(job.get("resolution") or "720p").lower()
    w, h = (486, 864) if res_tag == "480p" else (720, 1280)

    errs = validate_shot_timeline(shots, dur_sec)
    if errs:
        raise ValueError("时间轴校验失败: " + "; ".join(errs))

    os.makedirs(out_dir, exist_ok=True)
    srt_path = os.path.join(out_dir, "字幕.srt")
    srt_text = str(job.get("srtContent") or "").strip() or build_srt_from_shots(shots)
    with open(srt_path, "w", encoding="utf-8") as sf:
        sf.write(srt_text)

    out_mp4 = os.path.join(out_dir, "成片.mp4")
    cover_jpg = os.path.join(out_dir, "封面帧.jpg")

    with tempfile.TemporaryDirectory() as tmpdir:
        trimmed_files: List[str] = []
        for idx, s in enumerate(shots, 1):
            src_url = str(s.get("selectedVideoUrl") or "").strip()
            if not src_url:
                raise ValueError(f"第 {idx} 镜缺少已选定视频 URL")
            local_in = _download_or_copy(src_url, os.path.join(tmpdir, f"raw_{idx}.mp4"))
            sf_idx = int(s.get("startFrame") or 0)
            kf_cnt = int(s.get("keepFrames") or 48)
            ss_sec = sf_idx / 24.0
            t_sec = kf_cnt / 24.0
            seg_out = os.path.join(tmpdir, f"seg_{idx}.mp4")
            subprocess.run(
                [
                    "ffmpeg", "-y",
                    "-ss", f"{ss_sec:.4f}",
                    "-i", local_in,
                    "-t", f"{t_sec:.4f}",
                    "-vf", f"fps=24,scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2",
                    "-an", "-c:v", "libx264", "-preset", "fast", "-pix_fmt", "yuv420p",
                    seg_out,
                ],
                check=True,
                capture_output=True,
            )
            trimmed_files.append(seg_out)

        concat_txt = os.path.join(tmpdir, "concat.txt")
        with open(concat_txt, "w", encoding="utf-8") as cf:
            for tf in trimmed_files:
                cf.write(f"file '{tf}'\n")

        merged_silent = os.path.join(tmpdir, "merged.mp4")
        subprocess.run(
            ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", concat_txt, "-c", "copy", merged_silent],
            check=True,
            capture_output=True,
        )

        has_sub_filter = False
        if burn_subtitles:
            flt_out = subprocess.run(["ffmpeg", "-filters"], capture_output=True, text=True).stdout
            has_sub_filter = " subtitles " in flt_out

        cmd = ["ffmpeg", "-y", "-i", merged_silent]
        has_audio = bool(audio_path and os.path.isfile(audio_path))
        if has_audio:
            cmd.extend(["-i", audio_path])  # type: ignore[list-item]

        if burn_subtitles and has_sub_filter:
            esc_srt = srt_path.replace("\\", "\\\\").replace(":", "\\:")
            cmd.extend([
                "-vf", f"subtitles='{esc_srt}':force_style='FontSize=14,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=2,MarginV=120'",
                "-c:v", "libx264", "-preset", "fast", "-pix_fmt", "yuv420p",
            ])
        else:
            cmd.extend(["-c:v", "copy"])

        if has_audio:
            cmd.extend(["-c:a", "aac", "-shortest", "-map", "0:v:0", "-map", "1:a:0"])
        else:
            cmd.extend(["-an"])

        cmd.append(out_mp4)
        subprocess.run(cmd, check=True, capture_output=True)

        subprocess.run(
            ["ffmpeg", "-y", "-ss", "0.5", "-i", out_mp4, "-vframes", "1", "-q:v", "2", cover_jpg],
            check=True,
            capture_output=True,
        )

    return {
        "ok": True,
        "out_mp4": out_mp4,
        "srt_path": srt_path,
        "cover_jpg": cover_jpg,
        "subtitles_burned": bool(burn_subtitles and has_sub_filter),
        "width": w,
        "height": h,
        "duration_sec": dur_sec,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="24fps AI 分镜本地合成工具")
    parser.add_argument("--job-json", required=True, help="AiVideoJob JSON 文件路径")
    parser.add_argument("--out-dir", required=True, help="成品输出目录")
    parser.add_argument("--audio", default="", help="可选配乐或旁白音频路径 (MP3/M4A/WAV)")
    parser.add_argument("--no-burn", action="store_true", help="仅导出 MP4 与 .srt，不烧录硬字幕")
    args = parser.parse_args()

    job = json.load(open(args.job_json, "r", encoding="utf-8"))
    res = compose_video_from_job(
        job,
        args.out_dir,
        audio_path=args.audio or None,
        burn_subtitles=not args.no_burn,
    )
    print(json.dumps(res, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
