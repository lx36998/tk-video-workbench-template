#!/usr/bin/env python3
from __future__ import annotations

"""
飞书多维表格同步脚本（基于当前电脑登录员工的 lark-cli 用户态权限）
严格执行：
1. 飞书授权与连接状态校验
2. 自动顺延编号（104、105...）与重复链接防重
3. 先写 01 表基础信息+全部高赞评论 -> 上传关键帧截图附件 -> 再写入 01 深度拆解+VOC / 02 爆点资产 / 03 仿写脚本（自动双向关联）
4. 合规违禁词审查 + 双语标题与全列结构强校验 + 回读核验
"""

import argparse
import concurrent.futures
import copy
import datetime
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import time
from typing import Any, Dict, List, Optional, Tuple

KIT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, SCRIPTS_DIR)
import unified_validator  # noqa: E402

try:
    import vault_manager as _vault_manager  # noqa: E402
except Exception:
    _vault_manager = None

DEFAULT_CONFIG = os.path.join(KIT_ROOT, "config.json")

BANNED_PATTERN = re.compile(
    r"\b(cure|cures|cured|treat|treats|heal|heals|miracle|best|painfree|pain-free|deforming|deform)\b|100%|#fyp|#viral",
    re.IGNORECASE,
)

REQUIRED_SKELETON_HEADER = (
    "| 骨架段落与秒数 | 原片口播稿（英/中） | 原片画面描述 | 为什么爆（骨肉皮·4T优势） | "
    "不足之处（短板+实拍核验） | 我方拍片怎么改（文案+动作） |"
)
REQUIRED_ISSUES_HEADER = (
    "| 竞品核心不足 | 画面/评论实证（去账号名） | 下游脚本必改（文案+镜头） |"
)
REQUIRED_COMMENTS_HEADER = (
    "| 点赞 | 发言人 | 英文/外语原话 | 中文翻译 | 信号类型 |"
)
REQUIRED_VOC_AUDIENCE_HEADER = (
    "| 人群与交易角色 | 实证特征（有据才记） | 触发情境(CEP)与外显情绪 | 5A认知阶段 | 旧替代/对比方案 | 核心原声证据 |"
)
REQUIRED_VOC_PAIN_HEADER = (
    "| 信号与JTBD力 | 优先级与声量 | 核心诉求/摩擦详述 | 真实原声依据（双语/But评） | 转化触发/流失机制 |"
)
REQUIRED_VOC_INSIGHT_HEADER = (
    "| 洞察主题与证据等级 | 矛盾行为现象（双语引文） | 关键推导（推翻浅归因） | 底层洞察结论与最小补证 |"
)
VALID_VOC_ROLES = ("自用买单者", "代买决策者", "仅使用者", "外部影响者", "围观吐槽者")
VALID_VOC_5A = ("A1", "A2", "A3", "A4", "A5", "围观未买")
VALID_JTBD_FORCES = (
    "🔴 痛点 · 推力(Push)",
    "🟡 痒点 · 拉力(Pull)",
    "🟢 爽点 · 验证(Proof)",
    "⚠️ 阻碍 · 焦虑(Anxiety)",
    "⚠️ 阻碍 · 旧习惯(Habit)",
)
VALID_VOC_PRIORITIES = ("P0", "P1", "P2")
VOC_EVIDENCE_LEVELS = ("L1", "L2", "L3", "L4")
PSEUDO_INSIGHT_RE = re.compile(r"情绪价值|松弛感|仪式感|自我重构|赋能|极致渴望|精神疗愈")
REQUIRED_STORYBOARD_HEADER = (
    "| 镜号与秒数 | 骨架段落 | 画面动作与小白机位拍法 | 中英文口播(EN≤12词/AI配音) | 屏幕花字与剪辑音效 |"
)
LEGACY_STORYBOARD_HEADER = (
    "| 镜号与秒数 | 骨架段落 | 画面动作与机位拍法 | 英文口播(≤12词) | 中文翻译 | 屏幕花字与音效 |"
)
REQUIRED_FISSION_HEADER = (
    "| 编号与维度 | 转化阶段 | 裂变切入角度（中英双语开场钩子） | 对应解决的心理卡点 | 实拍切角与素材提示 |"
)
REQUIRED_FISSION_DIMS = (
    "痛点直击",
    "人群场景",
    "机制效果",
    "新奇反差",
    "情绪向往",
    "信任促单",
)
VALID_FISSION_FORMATS = (
    "产品展演",
    "情景实操",
    "评图拆解",
    "真人口播",
    "实景幕后",
    "剧情访谈",
    "图文轮播",
)
VALID_FISSION_HOOKS = (
    "痛点特写",
    "对比实测",
    "极限拆测",
    "质感堆叠",
    "反常奇观",
    "情绪吸睛",
)
VALID_FISSION_STAGES = ("获客", "建信", "转化")
CARRIER_HOOK_RE = re.compile(r"【载体[：:]\s*([^｜|】]+?)\s*[｜|]\s*视觉锤[：:]\s*([^】]+?)】")
CITATION_OPEN_RE = re.compile(r"【\[([^\]]*)\]([^】]*)】")
VALID_CITATION_RE = re.compile(r"^(?:\d+赞|原片口播|原片评论|实测)$")
HANDLE_RE = re.compile(r"@[A-Za-z0-9._-]+")
REQUIRED_STAGES = ("①抓钩", "②放大", "③反转", "④揭示", "⑤证明", "⑥行动")


_PROTECT_BLOCK_RE = re.compile(
    r"(?:\[But混合评\]\s*|\*\*`?\[But混合评\]`?\*\*\s*)?【\[[^\]]+\]\s*[：:]\s*[^】]+】|https?://[^\s<>\]\)|\"']+"
)
_LABEL_BREAK_RE = re.compile(
    r"(?:(?<=<br>)|(?<=[\s；;｜|]))\s*(?=(?:\*{0,2})(?:角色|职业|经验|身体|偏好|需求|关注点|关注|行为|购买对象|购买经历|对象|实证标签|性别/年龄|年龄/具体职业|性别/年龄/职业|触发情境|CEP|外显情绪|情绪|结论|待验证假设|最小补证|肉/4T|骨|肉|皮|EN|中|画面|文案|镜头|场地|机位|道具)(?:\*{0,2})[：:])"
)
_TAG_BREAK_RE = re.compile(
    r"(?<!^)(?<!<br>)[；;｜|\s]*(?=【(?:结论|待验证假设|最小补证|保留爆点|修复不足|停机说明|入选依据|拍法|可复用模板)[^】]*】)"
)
_CIRCLED_BREAK_RE = re.compile(r"(?<!^)(?<!<br>)(?:[；;｜|\s]+)(?=[①②③④⑤⑥⑦⑧⑨⑩])")
_PARENS_NUM_BREAK_RE = re.compile(r"(?<=[\s；;])(?=[1-9]\)\s)")
_ROW_NUM_PREFIX_RE = re.compile(r"^\s*\*{0,2}\d+\s*[.、．]\s*")


def normalize_cell_breaks(cell: str, break_role_only: bool = False) -> str:
    """确定性清洗单元格换行与并列标号，绝不破坏 URL、英文原文、数值或双语引文块。"""
    s = str(cell or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not s:
        return ""
    s = s.replace("\n", "<br>")
    s = re.sub(r"(?:\s*<br\s*/?>\s*)+", "<br>", s, flags=re.IGNORECASE)
    if break_role_only:
        s = re.sub(r"(?<!^)(?<!<br>)\s*(?=(?:\*{0,2})角色(?:\*{0,2})[：:])", "<br>", s)
        return re.sub(r"(?:<br>){2,}", "<br>", s).strip()

    saved: List[str] = []

    def _mask(match: re.Match) -> str:
        idx = len(saved)
        saved.append(match.group(0))
        return f"\x00P{idx}\x00"

    masked = _PROTECT_BLOCK_RE.sub(_mask, s)
    masked = _LABEL_BREAK_RE.sub("<br>", masked)
    masked = _TAG_BREAK_RE.sub("<br>", masked)
    masked = _CIRCLED_BREAK_RE.sub("<br>", masked)
    masked = _PARENS_NUM_BREAK_RE.sub("<br>", masked)
    # 同一标签内分号连接并列短语且非数字缩写时，按语义拆分
    masked = re.sub(
        r"\x00P(\d+)\x00(?:\s*[；;、]\s*|\s+)(?=(?:•\s*)?\x00P\d+\x00)",
        lambda m: f"\x00P{m.group(1)}\x00<br>• ",
        masked,
    )
    masked = re.sub(r"(?:<br>){2,}", "<br>", masked)
    masked = re.sub(r"^(?:<br>)+|(?:<br>)+$", "", masked)

    def _unmask(match: re.Match) -> str:
        return saved[int(match.group(1))]

    restored = re.sub(r"\x00P(\d+)\x00", _unmask, masked)
    restored = re.sub(r"<br>\s*•\s*<br>", "<br>• ", restored)
    restored = re.sub(r"<br>\s*•\s*•\s*", "<br>• ", restored)
    return restored.strip()


def _transform_md_table(
    text: str,
    header_keyword: str,
    expected_cols: int,
    row_fn,
) -> str:
    """对匹配表头的 Markdown 表格逐行规范化；列数不符时不强改以免破坏结构。"""
    lines = str(text or "").splitlines()
    out: List[str] = []
    in_table = False
    row_idx = 0

    for line in lines:
        stripped = line.strip()
        if stripped.startswith("|"):
            if header_keyword in stripped and not in_table:
                in_table = True
                row_idx = 0
                out.append(line)
                continue
            if in_table and re.match(r"^\|\s*[-:|\s]+$", stripped):
                out.append(line)
                continue
            if in_table:
                cells = [c.strip() for c in stripped.strip("|").split("|")]
                if len(cells) == expected_cols:
                    row_idx += 1
                    new_cells = row_fn(row_idx, cells)
                    out.append("| " + " | ".join(new_cells) + " |")
                    continue
        else:
            if in_table and stripped:
                in_table = False
        out.append(line)
    return "\n".join(out)


def normalize_voc_audience_md(text: str) -> str:
    def _fix_row(idx: int, cells: List[str]) -> List[str]:
        c0 = normalize_cell_breaks(cells[0], break_role_only=True)
        # 确保第1列首行有清晰 1. 2. 3. 序号，且拆出 `角色：` 行
        parts0 = c0.split("<br>")
        first = parts0[0].strip()
        if "<br>" not in c0 and " · " in first:
            clean_first = first.strip("* ")
            clean_first = _ROW_NUM_PREFIX_RE.sub("", clean_first).strip()
            if " · " in clean_first:
                role_part, desc_part = clean_first.split(" · ", 1)
                parts0 = [f"**{idx}. {desc_part.strip()}**", f"角色：`{role_part.strip()}`"]
        elif not _ROW_NUM_PREFIX_RE.match(first):
            if first.startswith("**") and first.endswith("**") and len(first) > 4:
                parts0[0] = f"**{idx}. {first[2:-2].strip()}**"
            else:
                parts0[0] = f"**{idx}. {first}**"
        c0_out = "<br>".join(p.strip() for p in parts0 if p.strip())
        c1_out = normalize_cell_breaks(cells[1])
        c2_out = normalize_cell_breaks(cells[2])
        c4_out = normalize_cell_breaks(cells[4])
        c5_raw = normalize_cell_breaks(cells[5])
        # 让 `独立X条 / 累计Y赞` 与第1条引文之间有换行与项目符号
        c5_out = re.sub(
            r"(独立\s*\d+\s*条[^<\n]*赞`?)\s*(?:<br>)?\s*(?!•)(?=【|\[But|\*\*)",
            r"\1<br>• ",
            c5_raw,
        )
        return [c0_out, c1_out, c2_out, cells[3].strip(), c4_out, c5_out]

    return _transform_md_table(text, "人群与交易角色", 6, _fix_row)


def normalize_fission_md(text: str) -> str:
    """规范化 01 表核心痛点多维裂变表第 3 列(EN/中换行)与第 5 列(【载体｜视觉锤】后换行)。"""
    def _fix_row(_idx: int, cells: List[str]) -> List[str]:
        c2 = normalize_cell_breaks(cells[2])
        c3 = normalize_cell_breaks(cells[3])
        c4 = normalize_cell_breaks(cells[4])
        c4 = re.sub(r"(【载体[：:][^】]+】)\s*(?:<br>)?\s*", r"\1<br>", c4)
        c4 = re.sub(r"(?:<br>){2,}", "<br>", c4).strip()
        return [cells[0].strip(), cells[1].strip(), c2, c3, c4]

    return _transform_md_table(text, "编号与维度", 5, _fix_row)


def normalize_hook_caption(text: str) -> str:
    s = str(text or "").replace("\r\n", "\n").replace("<br>", "\n").strip()
    if not s:
        return ""
    s = re.sub(r"(【首帧大字】|【发布简介\+话题】)\s*(?=EN[：:])", r"\1\n", s)
    s = re.sub(r"(?<!\n)\s+(?=EN[：:]|中[：:]|【发布简介)", "\n", s)
    return re.sub(r"\n{3,}", "\n\n", s).strip()


def normalize_asset_fields(asset: Dict[str, Any]) -> Dict[str, Any]:
    a = dict(asset)
    if a.get("original_snippet"):
        snip = str(a["original_snippet"]).replace("\r\n", "\n").strip()
        snip = re.sub(r"(?<!\n)\s+(?=EN[：:]|中[：:]|②|③|④|⑤|⑥)", "\n", snip)
        a["original_snippet"] = snip
    if a.get("why_viral"):
        wv = str(a["why_viral"]).replace("\r\n", "\n").strip()
        wv = re.sub(r"(?<!\n)\s*(?=【骨肉皮/4T】|实证[：:])", "\n", wv)
        a["why_viral"] = wv
    if a.get("reusable_template"):
        rt = str(a["reusable_template"]).replace("\r\n", "\n").strip()
        rt = re.sub(r"(【可复用模板】)\s*(?=EN[：:])", r"\1\n", rt)
        rt = re.sub(r"(?<!\n)\s*(?=EN[：:]|中[：:]|【拍法】)", "\n", rt)
        a["reusable_template"] = rt
    return a


def _restore_outer_table_newlines(text: str) -> str:
    """将误写在 Markdown 表格行之间或段落标题间的 <br> 还原为真实换行，单元格内部 <br> 原样保留。"""
    s = str(text or "").replace("\r\n", "\n").strip()
    if not s:
        return ""
    s = re.sub(r"\|\s*(?:<br\s*/?>\s*)+\|", "|\n|", s, flags=re.IGNORECASE)
    s = re.sub(r"(?:<br\s*/?>\s*)+\|", "\n\n|", s, flags=re.IGNORECASE)
    s = re.sub(
        r"(?:<br\s*/?>\s*)+(?=(?:【原片简介|【4T|\-\s*吸引力|\-\s*信任力|\-\s*诱惑力|\-\s*行动力))",
        "\n",
        s,
        flags=re.IGNORECASE,
    )
    return s


def normalize_issues_md(text: str) -> str:
    text = _restore_outer_table_newlines(text)
    def _fix_row(idx: int, cells: List[str]) -> List[str]:
        c0 = normalize_cell_breaks(cells[0])
        if not _ROW_NUM_PREFIX_RE.match(c0):
            c0 = f"{idx}. {c0}"
        return [c0, normalize_cell_breaks(cells[1]), normalize_cell_breaks(cells[2])]

    return _transform_md_table(text, "竞品核心不足", 3, _fix_row)


_STAGE_INDEX_RE = re.compile(r"^\s*(?:[①1]\s*[.、:：\s]?抓?|[②2]\s*[.、:：\s]?|[③3]\s*[.、:：\s]?|[④4]\s*[.、:：\s]?|[⑤5]\s*[.、:：\s]?|[⑥6]\s*[.、:：\s]?)")


def _normalize_stage_label(idx: int, raw_label: str, total_rows: int = 6) -> str:
    """确定性补全 ①抓钩 ~ ⑥行动 段落名，消除 LLM 略写段落名引发的重试与修复耗时。"""
    s = str(raw_label or "").strip()
    if not s:
        return REQUIRED_STAGES[idx - 1] if 1 <= idx <= 6 else s
    if any(st in s for st in REQUIRED_STAGES):
        return s
    prefix_map = (
        (("①", "1.", "1、", "抓钩", "开场", "钩子"), "①抓钩"),
        (("②", "2.", "2、", "放大", "痛点", "场景痛点"), "②放大"),
        (("③", "3.", "3、", "反转", "反差", "方案", "转折"), "③反转"),
        (("④", "4.", "4、", "揭示", "卖点", "拆解", "揭秘"), "④揭示"),
        (("⑤", "5.", "5、", "证明", "实测", "信任", "背书"), "⑤证明"),
        (("⑥", "6.", "6、", "行动", "收口", "CTA", "引导"), "⑥行动"),
    )
    low = s.lower()
    for keys, target_stage in prefix_map:
        if any(k.lower() in low for k in keys):
            if target_stage in s:
                return s
            cleaned = re.sub(r"^[①②③④⑤⑥]\s*", "", s).strip()
            return f"{target_stage}｜{cleaned}" if cleaned else target_stage
    if total_rows == 6 and 1 <= idx <= 6:
        cleaned = re.sub(r"^[①②③④⑤⑥]\s*", "", s).strip()
        return f"{REQUIRED_STAGES[idx - 1]}｜{cleaned}" if cleaned else REQUIRED_STAGES[idx - 1]
    return s


def normalize_skeleton_md(text: str) -> str:
    text = _restore_outer_table_newlines(text)
    table_rows = [ln for ln in str(text or "").splitlines() if ln.strip().startswith("|") and not re.match(r"^\|\s*[-:|\s]+$", ln.strip()) and "骨架段落与秒数" not in ln]
    total_rows = len(table_rows)

    def _fix_row(idx: int, cells: List[str]) -> List[str]:
        return [
            _normalize_stage_label(idx, cells[0].strip(), total_rows),
            normalize_cell_breaks(cells[1]),
            normalize_cell_breaks(cells[2]),
            normalize_cell_breaks(cells[3]),
            normalize_cell_breaks(cells[4]),
            normalize_cell_breaks(cells[5]),
        ]

    return _transform_md_table(text, "骨架段落与秒数", 6, _fix_row)


def normalize_storyboard_md(text: str) -> str:
    s = _restore_outer_table_newlines(str(text or ""))
    lines = [ln for ln in s.splitlines() if ln.strip().startswith("|") and not re.match(r"^\|\s*[-:|\s]+$", ln.strip()) and "镜号与秒数" not in ln]
    total_rows = len(lines)
    # 自动识别 v2.0 5列中英合并表 vs 历史 6列表
    is_five_col = ("中英文口播" in s) or (
        lines and len([c for c in lines[0].strip().strip("|").split("|")]) == 5
    )

    if is_five_col:
        def _fix_row_5(idx: int, cells: List[str]) -> List[str]:
            c3 = normalize_cell_breaks(cells[3])
            c3 = re.sub(r"(?<!<br>)\s*(?=中[：:])", "<br>", c3)
            c3 = re.sub(r"(?:<br>){2,}", "<br>", c3).strip()
            return [
                cells[0].strip(),
                _normalize_stage_label(idx, cells[1].strip(), total_rows),
                normalize_cell_breaks(cells[2]),
                c3,
                normalize_cell_breaks(cells[4]),
            ]
        return _transform_md_table(s, "镜号与秒数", 5, _fix_row_5)

    def _fix_row_6(idx: int, cells: List[str]) -> List[str]:
        return [
            cells[0].strip(),
            _normalize_stage_label(idx, cells[1].strip(), total_rows),
            normalize_cell_breaks(cells[2]),
            normalize_cell_breaks(cells[3]),
            normalize_cell_breaks(cells[4]),
            normalize_cell_breaks(cells[5]),
        ]

    return _transform_md_table(s, "镜号与秒数", 6, _fix_row_6)


def normalize_voc_pain_md(text: str) -> str:
    def _fix_t1(_idx: int, cells: List[str]) -> List[str]:
        c1 = re.sub(r"(P[012][^\s<]*)\s*(?=独立)", r"\1<br>", cells[1])
        return [
            cells[0].strip(),
            normalize_cell_breaks(c1),
            normalize_cell_breaks(cells[2]),
            normalize_cell_breaks(cells[3]),
            normalize_cell_breaks(cells[4]),
        ]

    def _fix_t2(idx: int, cells: List[str]) -> List[str]:
        c0 = normalize_cell_breaks(cells[0])
        if not _ROW_NUM_PREFIX_RE.match(c0):
            c0 = f"{idx}. {c0}"
        c0 = re.sub(r"\s+(?=`?L[1-4]\b)", "<br>", c0)
        c3 = normalize_cell_breaks(cells[3])
        c3 = re.sub(r"【\s*<br>\s*(?=待验证假设|最小补证)", "【", c3)
        c3 = re.sub(r"(?<!^)(?<!<br>)(?<!【)\s*(?=【?(?:待验证假设|最小补证))", "<br>", c3)
        c3 = re.sub(r"(?:<br>){2,}", "<br>", c3)
        return [
            c0,
            normalize_cell_breaks(cells[1]),
            normalize_cell_breaks(cells[2]),
            c3,
        ]

    step1 = _transform_md_table(text, "信号与JTBD力", 5, _fix_t1)
    return _transform_md_table(step1, "洞察主题与证据等级", 4, _fix_t2)


def normalize_script_strategy(text: str) -> str:
    s = str(text or "").replace("\r\n", "\n").strip()
    if not s:
        return ""
    s = re.sub(r"(?<!\n)\s*(?=【修复不足】)", "\n", s)
    lines = [re.sub(r"^\s*[①②]\s*", "", ln).strip() for ln in s.splitlines() if ln.strip()]
    if len(lines) == 2 and any("保留爆点" in l or "修复不足" in l for l in lines):
        return f"① {lines[0]}\n② {lines[1]}"
    return "\n".join(lines)


def normalize_location_props(text: str) -> str:
    """将整片搭景/机位/道具/BGM声音文本幂等归整为清晰 4 行（向下兼容历史 3 行记录）。"""
    s = str(text or "").replace("\r\n", "\n").replace("\r", "\n")
    s = re.sub(r"<br\s*/?>", "\n", s, flags=re.IGNORECASE).strip()
    if not s:
        return ""
    s = re.sub(r"\s*[｜|]\s*", "\n", s)
    s = re.sub(
        r"(?<!^)(?<![\n①②③④⑤⑥])\s*(?:[；;]\s*|\s+)"
        r"(?=(?:中国本土化整片大搭景(?:与去中化布景)?|整片大搭景|实拍场地(?:与光线)?|场地|"
        r"整片手机机位摆放(?:（小白照摆）)?|机位架设(?:（按镜号分工）)?|机位|"
        r"整片必备道具清单(?:（国内现成/件数）)?|必备道具(?:清单)?(?:（件数\+用途）)?|道具|"
        r"整片\s*BGM\s*与声音设计(?:（CapCut商用免版权\+AI配音）)?|BGM与声音设计|BGM|声音设计)[：:])",
        "\n",
        s,
    )

    is_v2_set = bool(re.search(r"本土化|大搭景|去中化|BGM|CapCut|声音设计|小白照摆", s, re.IGNORECASE))
    buckets: List[List[str]] = [[], [], [], []]
    current_idx = -1
    other_lines: List[str] = []

    p1_re = re.compile(r"^(?:中国本土化整片大搭景(?:与去中化布景)?|整片大搭景|实拍场地(?:与光线)?|场地)[：:]\s*(.*)$")
    p2_re = re.compile(r"^(?:整片手机机位摆放(?:（小白照摆）)?|手机机位(?:摆放)?|机位架设(?:（按镜号分工）)?|机位)[：:]\s*(.*)$")
    p3_re = re.compile(r"^(?:整片必备道具清单(?:（国内现成/件数）)?|必备道具(?:清单)?(?:（件数\+用途）)?|道具)[：:]\s*(.*)$")
    p4_re = re.compile(r"^(?:整片\s*BGM\s*与声音设计(?:（[^）]+）)?|BGM\s*与声音设计|BGM\s*与音效|BGM|声音设计|配音与\s*BGM)[：:]\s*(.*)$", re.IGNORECASE)

    for raw_ln in s.splitlines():
        ln = raw_ln.strip()
        while True:
            cleaned = re.sub(r"^(?:[①②③④⑤⑥⑦⑧⑨⑩]|[•·\-*]+|\d+[.)、])\s*", "", ln).strip()
            if cleaned == ln:
                break
            ln = cleaned
        ln = ln.strip("；;。.·• ")
        if not ln:
            continue

        if m := p1_re.match(ln):
            current_idx = 0
            if m.group(1).strip():
                buckets[0].append(m.group(1).strip().rstrip("；;"))
        elif m := p2_re.match(ln):
            current_idx = 1
            if m.group(1).strip():
                buckets[1].append(m.group(1).strip().rstrip("；;"))
        elif m := p3_re.match(ln):
            current_idx = 2
            if m.group(1).strip():
                buckets[2].append(m.group(1).strip().rstrip("；;"))
        elif m := p4_re.match(ln):
            current_idx = 3
            if m.group(1).strip():
                buckets[3].append(m.group(1).strip().rstrip("；;"))
        elif current_idx >= 0:
            buckets[current_idx].append(ln.rstrip("；;"))
        else:
            other_lines.append(ln)

    if any(buckets):
        labels = (
            (
                "① 中国本土化整片大搭景与去中化布景：",
                "② 整片手机机位摆放（小白照摆）：",
                "③ 整片必备道具清单（国内现成/件数）：",
                "④ 整片 BGM 与声音设计（CapCut商用免版权+AI配音）：",
            )
            if (is_v2_set or buckets[3])
            else (
                "① 实拍场地与光线：",
                "② 机位架设（按镜号分工）：",
                "③ 必备道具清单（件数+用途）：",
                "④ 整片 BGM 与声音设计（CapCut商用免版权+AI配音）：",
            )
        )
        out_lines = []
        for idx, parts in enumerate(buckets):
            if parts:
                joined = "；".join(dict.fromkeys(p for p in parts if p))
                out_lines.append(f"{labels[idx]}{joined}")
        return "\n".join(out_lines)

    markers = ("①", "②", "③", "④")
    if len(other_lines) >= 2:
        return "\n".join(f"{markers[i] if i < len(markers) else '•'} {ln}" for i, ln in enumerate(other_lines))
    return "\n".join(other_lines)


_AD_COPY_REPLACEMENTS: Tuple[Tuple[re.Pattern, str], ...] = (
    (re.compile(r"\bpain-?free\b", re.IGNORECASE), "comfort-first"),
    (re.compile(r"\bdeforming\b", re.IGNORECASE), "squeezing"),
    (re.compile(r"\bdeform\b", re.IGNORECASE), "squeeze"),
    (re.compile(r"\bmiracle\b", re.IGNORECASE), "game-changing"),
    (re.compile(r"\bcures\b", re.IGNORECASE), "supports"),
    (re.compile(r"\bcure\b", re.IGNORECASE), "support"),
    (re.compile(r"\btreats\b", re.IGNORECASE), "supports"),
    (re.compile(r"\btreat\b", re.IGNORECASE), "support"),
    (re.compile(r"\bheals\b", re.IGNORECASE), "soothes"),
    (re.compile(r"\bheal\b", re.IGNORECASE), "soothe"),
    (re.compile(r"\bbest\b", re.IGNORECASE), "top"),
    (re.compile(r"100%"), "truly"),
    (re.compile(r"(?:\s|^)#(?:fyp|viral)\b", re.IGNORECASE), ""),
)


def _preserve_case_sub(pat: re.Pattern, repl: str, text: str) -> str:
    def _fn(m: re.Match) -> str:
        tok = m.group(0)
        if not repl:
            return ""
        if tok.isupper() and len(tok) > 1:
            return repl.upper()
        if tok[0].isupper():
            return repl[0].upper() + repl[1:]
        return repl

    return pat.sub(_fn, text)


def sanitize_ad_copy_banned_words(text: str) -> str:
    """确定性清洗我方生成的可拍/可复用英文文案违禁词，同时保留原声引文块不动。"""
    s = str(text or "")
    if not s or not BANNED_PATTERN.search(s):
        return s

    saved: List[str] = []

    def _mask_quote(m: re.Match) -> str:
        idx = len(saved)
        saved.append(m.group(0))
        return f"\x00Q{idx}\x00"

    masked = CITATION_OPEN_RE.sub(_mask_quote, s)
    for pat, repl in _AD_COPY_REPLACEMENTS:
        masked = _preserve_case_sub(pat, repl, masked)
    masked = re.sub(r"[ \t]{2,}", " ", masked)
    masked = re.sub(r" +([,.!?])", r"\1", masked)

    def _unmask_quote(m: re.Match) -> str:
        return saved[int(m.group(1))]

    return re.sub(r"\x00Q(\d+)\x00", _unmask_quote, masked)


def normalize_breakdown_formatting(breakdown: Dict[str, Any]) -> Dict[str, Any]:
    """写入飞书前自动规范化分行与序号格式，并对可拍/可复用文案确定性洗词。"""
    bd = copy.deepcopy(breakdown)
    if bd.get("summary_text"):
        bd["summary_text"] = _restore_outer_table_newlines(str(bd["summary_text"]))
    if bd.get("skeleton_text"):
        bd["skeleton_text"] = normalize_skeleton_md(str(bd["skeleton_text"]))
    if bd.get("issues_text"):
        bd["issues_text"] = normalize_issues_md(str(bd["issues_text"]))
    if bd.get("voc_audience_text"):
        bd["voc_audience_text"] = normalize_voc_audience_md(str(bd["voc_audience_text"]))
    if bd.get("voc_pain_text"):
        bd["voc_pain_text"] = normalize_voc_pain_md(str(bd["voc_pain_text"]))
    if bd.get("pain_point_fission_text"):
        bd["pain_point_fission_text"] = normalize_fission_md(str(bd["pain_point_fission_text"]))
    if isinstance(bd.get("assets"), list):
        norm_assets = []
        for a in bd["assets"]:
            if isinstance(a, dict):
                na = normalize_asset_fields(a)
                for ak in ("name", "why_viral", "reusable_template"):
                    if na.get(ak):
                        na[ak] = sanitize_ad_copy_banned_words(str(na[ak]))
                norm_assets.append(na)
            else:
                norm_assets.append(a)
        bd["assets"] = norm_assets
    for sc in bd.get("scripts") or []:
        if isinstance(sc, dict):
            if sc.get("title"):
                sc["title"] = sanitize_ad_copy_banned_words(str(sc["title"]))
            if sc.get("strategy"):
                sc["strategy"] = sanitize_ad_copy_banned_words(
                    normalize_script_strategy(str(sc["strategy"]))
                )
            if sc.get("hook_and_caption"):
                sc["hook_and_caption"] = sanitize_ad_copy_banned_words(
                    normalize_hook_caption(str(sc["hook_and_caption"]))
                )
            if sc.get("full_storyboard"):
                sc["full_storyboard"] = sanitize_ad_copy_banned_words(
                    normalize_storyboard_md(str(sc["full_storyboard"]))
                )
            if sc.get("location_and_props"):
                sc["location_and_props"] = sanitize_ad_copy_banned_words(
                    normalize_location_props(str(sc["location_and_props"]))
                )
    return bd


def validate_breakdown_schema(
    breakdown: Dict[str, Any],
    stage: str = "all",
    extract_data: Optional[Dict[str, Any]] = None,
    extra_comments: str = "",
) -> List[str]:
    """统一复用 unified_validator 单一校验器，避免规则漂移。"""
    return unified_validator.validate_breakdown_schema(
        breakdown,
        stage=stage,
        extract_data=extract_data,
        extra_comments=extra_comments,
    )


ASSET_CATEGORIES = {
    "前3秒钩子",
    "痛点共鸣金句",
    "卖点视觉证明(S级镜头)",
    "高转化CTA",
    "可套用句式模板",
    "骨架结构套路",
}

ASSET_METHOD_TAGS = {
    "身份推荐",
    "直击人群",
    "直陈痛点",
    "直陈效果",
    "提出疑问",
    "引发好奇",
    "正话反说(反常识)",
    "塑造情绪",
    "价格利益",
    "动作演示视觉化",
    "对比实验视觉化",
    "场景强化",
}

ASSET_PAIN_TAGS = {
    "久站护士/服务业",
    "宽脚/脚趾挤压",
    "半码选码纠结",
    "嫌赤足鞋丑(水鞋/幼儿鞋)",
    "日常跑腿通勤",
    "旅行暴走",
    "足弓支撑关注",
    "通用痛点/刚需人群",
    "送礼/代买场景",
    "颜值/外观顾虑",
    "尺码/规格纠结",
    "耐用/材质疑虑",
    "性价比/促销触发",
    "高阶对比测评",
}

SCRIPT_ANGLES = {
    "①结构平移版",
    "②痛点放大·真人口播版",
    "③结果前置·前后对比版",
    "④不露脸POV版",
    "⑤反常识纠错版",
    "⑥数字与实物实测版",
    "⑦高赞评论答疑版",
    "⑧多场景快切版",
    "⑨沉浸式开箱上脚版",
}

SCRIPT_DIFFICULTIES = {
    "🟢入门（不露脸·单人手机可拍）",
    "🟡常规（真人出镜口播）",
    "🟠进阶（多场景/道具对比实测）",
}

VIDEO_FORMAT_TAGS = {
    "达人测评",
    "素人口播",
    "不露脸POV",
    "情景种草",
    "产品展款",
    "身份推荐",
    "直击人群",
    "直陈痛点",
    "直陈效果",
    "提出疑问",
    "引发好奇",
    "正话反说",
    "塑造情绪",
}


def _lark_env() -> Dict[str, str]:
    env = os.environ.copy()
    env["LARKSUITE_CLI_NO_UPDATE_NOTIFIER"] = "1"
    env["LARKSUITE_CLI_NO_SKILLS_NOTIFIER"] = "1"
    env["LARK_CLI_NO_PROXY"] = "1"
    env["LARK_CLI_NO_PROXY_WARN"] = "1"
    return env


_TENANT_TOKEN_CACHE: Dict[str, Any] = {"token": "", "expire_at": 0.0}


def _load_feishu_app_creds() -> Tuple[str, str]:
    app_id = os.environ.get("FEISHU_APP_ID", "").strip()
    app_secret = os.environ.get("FEISHU_APP_SECRET", "").strip()
    env_p = os.path.join(KIT_ROOT, ".env")
    if (not app_id or not app_secret) and os.path.isfile(env_p):
        try:
            for ln in open(env_p, "r", encoding="utf-8"):
                s = ln.strip()
                if not s or s.startswith("#") or "=" not in s:
                    continue
                k, v = s.split("=", 1)
                k, v = k.strip(), v.strip().strip('"').strip("'")
                if k == "FEISHU_APP_ID" and not app_id:
                    app_id = v
                elif k == "FEISHU_APP_SECRET" and not app_secret:
                    app_secret = v
        except Exception:
            pass
    return app_id, app_secret


def _get_tenant_access_token() -> Optional[str]:
    """若显式配置 FEISHU_APP_ID/SECRET，走官方 OpenAPI tenant_access_token 直写 (~0.2s)。"""
    now = time.time()
    if _TENANT_TOKEN_CACHE["token"] and now < float(_TENANT_TOKEN_CACHE["expire_at"]) - 60:
        return str(_TENANT_TOKEN_CACHE["token"])
    app_id, app_secret = _load_feishu_app_creds()
    if not app_id or not app_secret:
        return None
    try:
        req = urllib.request.Request(
            "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal",
            data=json.dumps({"app_id": app_id, "app_secret": app_secret}).encode("utf-8"),
            headers={"Content-Type": "application/json; charset=utf-8"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=8) as resp:
            obj = json.loads(resp.read().decode("utf-8"))
        tok = str(obj.get("tenant_access_token") or "")
        if tok:
            _TENANT_TOKEN_CACHE["token"] = tok
            _TENANT_TOKEN_CACHE["expire_at"] = now + float(obj.get("expire") or 7000)
            return tok
    except Exception:
        return None
    return None


def _feishu_http_json(method: str, path: str, body: Optional[Dict[str, Any]] = None) -> Optional[Dict[str, Any]]:
    tok = _get_tenant_access_token()
    if not tok:
        return None
    try:
        req = urllib.request.Request(
            f"https://open.feishu.cn/open-apis{path}",
            data=json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None,
            headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json; charset=utf-8"},
            method=method,
        )
        with urllib.request.urlopen(req, timeout=12) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        if int(data.get("code", -1)) == 0:
            return data
    except Exception:
        return None
    return None


def run_lark_cli(args: List[str], cwd: Optional[str] = None) -> Dict[str, Any]:
    cmd = ["lark-cli"] + args
    res = subprocess.run(cmd, cwd=cwd, env=_lark_env(), capture_output=True, text=True)
    stdout = res.stdout.strip()
    try:
        data = json.loads(stdout)
    except Exception:
        data = {"ok": False, "raw_stdout": stdout, "raw_stderr": res.stderr.strip()}
    if not data.get("ok"):
        raise RuntimeError(f"lark-cli 执行失败 ({' '.join(args[:3])}): {json.dumps(data, ensure_ascii=False)}")
    return data


def check_lark_auth() -> None:
    try:
        res = subprocess.run(["lark-cli", "auth", "status"], env=_lark_env(), capture_output=True, text=True)
        data = json.loads(res.stdout.strip())
        user_id = (data.get("identities") or {}).get("user") or {}
        if user_id.get("status") != "ready" or not user_id.get("available"):
            raise RuntimeError(f"用户态未就绪: {user_id}")
    except Exception as e:
        raise RuntimeError(
            "当前电脑尚未完成 lark-cli 飞书登录或授权已过期。\n"
            "请先在终端运行：lark-cli auth login --recommend\n"
            f"并确认您的飞书账号拥有知识库《gemini》与多维表格《TK短视频素材库 副本》的可编辑权限。\n详情：{e}"
        )


def bitable_get_record(base_token: str, table_id: str, record_id: str) -> Dict[str, Any]:
    """单记录直读（比全表 list 快且免去拉取其他行大文本），返回字段映射字典（含 _record_id）。"""
    res = run_lark_cli([
        "base", "+record-get",
        "--base-token", base_token,
        "--table-id", table_id,
        "--record-id", record_id,
        "--as", "user",
        "--format", "json",
    ])
    data = res.get("data") or {}
    fields = data.get("fields") or []
    rows = data.get("data") or []
    rids = data.get("record_id_list") or []
    if rows:
        rec = dict(zip(fields, rows[0]))
        rec["_record_id"] = str(rids[0] if rids else record_id)
        return rec
    return {}


def _extract_record_id(resp: Any, fallback: str = "") -> str:
    if fallback:
        return fallback
    if not isinstance(resp, dict):
        return ""
    data = resp.get("data") or {}
    if isinstance(data, dict):
        rec = data.get("record")
        if isinstance(rec, dict) and rec.get("record_id"):
            return str(rec["record_id"])
        if data.get("record_id"):
            return str(data["record_id"])
        rids = data.get("record_id_list")
        if isinstance(rids, list) and rids:
            return str(rids[0])
    return ""


def _vault_record_safe(table_id: str, record_id: str, fields: Dict[str, Any], action: str) -> None:
    if _vault_manager is None or not table_id or not record_id or not isinstance(fields, dict):
        return
    try:
        _vault_manager.record_write_through(table_id, record_id, fields, action=action)
    except Exception as exc:
        print(f"[vault] write-through skipped ({table_id}/{record_id}): {exc}", file=sys.stderr)


def bitable_upsert_record(
    base_token: str,
    table_id: str,
    fields: Dict[str, Any],
    record_id: str = "",
) -> Dict[str, Any]:
    action = "update" if record_id else "create"
    if record_id:
        http_res = _feishu_http_json(
            "PUT",
            f"/bitable/v1/apps/{base_token}/tables/{table_id}/records/{record_id}",
            {"fields": fields},
        )
        if http_res is not None:
            res = {"ok": True, "via": "feishu_openapi", "data": http_res.get("data") or {}}
            _vault_record_safe(table_id, _extract_record_id(res, record_id), fields, action=action)
            return res
    else:
        http_res = _feishu_http_json(
            "POST",
            f"/bitable/v1/apps/{base_token}/tables/{table_id}/records",
            {"fields": fields},
        )
        if http_res is not None:
            res = {"ok": True, "via": "feishu_openapi", "data": http_res.get("data") or {}}
            _vault_record_safe(table_id, _extract_record_id(res, record_id), fields, action=action)
            return res

    args = [
        "base", "+record-upsert",
        "--base-token", base_token,
        "--table-id", table_id,
        "--json", json.dumps(fields, ensure_ascii=False),
        "--as", "user",
        "--format", "json",
    ]
    if record_id:
        args.extend(["--record-id", record_id])
    res = run_lark_cli(args)
    _vault_record_safe(table_id, _extract_record_id(res, record_id), fields, action=action)
    return res


def bitable_batch_create(base_token: str, table_id: str, records: List[Dict[str, Any]]) -> int:
    if not records:
        return 0
    http_res = _feishu_http_json(
        "POST",
        f"/bitable/v1/apps/{base_token}/tables/{table_id}/records/batch_create",
        {"records": records},
    )
    if http_res is not None:
        created = (http_res.get("data") or {}).get("records") or []
        for idx, rec in enumerate(records):
            rid = str((created[idx] or {}).get("record_id") or "") if idx < len(created) and isinstance(created[idx], dict) else ""
            if rid:
                _vault_record_safe(table_id, rid, rec.get("fields") or {}, action="batch_create")
        return len(records)
    with tempfile.TemporaryDirectory() as td:
        tmp_f = os.path.join(td, "batch.json")
        with open(tmp_f, "w", encoding="utf-8") as wf:
            json.dump({"records": records}, wf, ensure_ascii=False)
        cli_res = run_lark_cli(
            [
                "base", "+record-batch-create",
                "--base-token", base_token,
                "--table-id", table_id,
                "--json", "@./batch.json",
                "--as", "user", "--format", "json",
            ],
            cwd=td,
        )
        cdata = cli_res.get("data") or {}
        created = cdata.get("records") or []
        rids = cdata.get("record_id_list") or []
        for idx, rec in enumerate(records):
            rid = ""
            if idx < len(created) and isinstance(created[idx], dict):
                rid = str(created[idx].get("record_id") or "")
            elif idx < len(rids):
                rid = str(rids[idx] or "")
            if rid:
                _vault_record_safe(table_id, rid, rec.get("fields") or {}, action="batch_create")
    return len(records)


def build_cross_video_context(
    cfg: Dict[str, Any],
    product_category: str = "",
    product_spu: str = "",
    exclude_record_id: str = "",
    force_refresh: bool = False,
) -> Dict[str, Any]:
    """聚合 01(历史同款)+06(Mode B)+04(真实红线爆苗/哑火)，带 5 分钟本地缓存，支撑 L1→L2 与 L4 闭环。"""
    cache_dir = os.path.join(KIT_ROOT, "cache")
    os.makedirs(cache_dir, exist_ok=True)
    cache_path = os.path.join(cache_dir, "spu_context.json")
    now = time.time()

    raw_snapshot: Optional[Dict[str, Any]] = None
    if not force_refresh and os.path.isfile(cache_path):
        try:
            cached = json.load(open(cache_path, "r", encoding="utf-8"))
            if now - float(cached.get("cached_at") or 0) <= 1800:
                raw_snapshot = cached
        except Exception:
            raw_snapshot = None

    base = cfg["base_token"]
    tbls = cfg["tables"]
    if raw_snapshot is None:
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            f01 = pool.submit(list_table01_records, base, tbls["videos"])
            f04 = pool.submit(list_table01_records, base, tbls["tasks"])
            f06 = pool.submit(list_table01_records, base, tbls["strategies"])
            r01, r04, r06 = f01.result(), f04.result(), f06.result()
        raw_snapshot = {"cached_at": now, "01": r01, "04": r04, "06": r06}
        try:
            with open(cache_path, "w", encoding="utf-8") as cf:
                json.dump(raw_snapshot, cf, ensure_ascii=False)
        except Exception:
            pass

    r01 = raw_snapshot.get("01") or []
    r04 = raw_snapshot.get("04") or []
    r06 = raw_snapshot.get("06") or []

    cat = (product_category or "").strip()
    spu = (product_spu or "").strip()

    peer_videos = []
    for row in r01:
        if str(row.get("_record_id") or "") == exclude_record_id:
            continue
        if str(row.get("拆解归档状态") or "") != "归档完成":
            continue
        rcat = row.get("产品品类")
        rcat_s = rcat[0] if isinstance(rcat, list) and rcat else str(rcat or "")
        rspu_s = str(row.get("产品款(SPU)") or "")
        if spu and rspu_s and spu in rspu_s:
            score = 2
        elif cat and rcat_s == cat:
            score = 1
        elif not cat and not spu:
            score = 1
        else:
            score = 0
        if score > 0:
            peer_videos.append((score, row))

    peer_videos.sort(key=lambda x: x[0], reverse=True)
    digest_lines: List[str] = []
    if peer_videos:
        digest_lines.append(f"【同品类/SPU 已有归档爆款共 {len(peer_videos)} 条（节选前 4 条核心结论）】")
        for _, pr in peer_videos[:4]:
            t = str(pr.get("视频编号与标题") or "")[:44]
            s4 = str(pr.get("为什么能爆（骨肉皮×4T总评）") or "").replace("\n", " ")[:180]
            iss = str(pr.get("核心不足与必改清单（评论洞察）") or "").replace("\n", " ")[:180]
            digest_lines.append(f"- {t} | 4T：{s4} | 必改：{iss}")

    mode_b_covered = False
    for st in r06:
        sname = str(st.get("策略名称") or "").strip()
        if not sname:
            continue
        scat = st.get("产品品类")
        scat_s = scat[0] if isinstance(scat, list) and scat else str(scat or "")
        if (not cat or scat_s == cat) and st.get("跨源洞察与冲突对账"):
            mode_b_covered = True
            digest_lines.append(f"【06表已沉淀联合策略：{sname}】")
            digest_lines.append(str(st.get("跨源洞察与冲突对账") or "")[:600])
            break

    red_hits: List[str] = []
    duds: List[str] = []
    for t in r04:
        status = str(t.get("制作状态") or "")
        if "待领单" in status and not (t.get("新视频播放量") or t.get("第2天互动率(%)")):
            continue
        eng = float(t.get("第2天互动率(%)") or 0)
        ctr = float(t.get("CTR(%)") or 0)
        ctor = float(t.get("转化率(CtoR)(%)") or 0)
        tname = str(t.get("任务编号与成片名称") or "")
        note = str(t.get("拍摄与数据复盘结论") or "")[:100]
        if eng > 1 or ctr > 3 or ctor > 2:
            red_hits.append(f"- 🔥 红线爆苗 {tname}（互动{eng}% / CTR{ctr}% / CtoR{ctor}%）：{note}")
        elif t.get("新视频播放量") is not None and float(t.get("新视频播放量") or 0) < 1000:
            duds.append(f"- ⚠️ 低播放复盘 {tname}（播放{t.get('新视频播放量')}）：{note}")

    l4_lines: List[str] = []
    if red_hits or duds:
        l4_lines.append("【04表实战投放反馈（L4 真实经营验证）】")
        l4_lines.extend(red_hits[:3])
        l4_lines.extend(duds[:2])
    else:
        l4_lines.append("【04表实战投放反馈】暂无真实已发布成片回收数据（当前仅示例行），脚本按 S1/L2 共识执行。")

    return {
        "same_spu_count": len(peer_videos) + 1,
        "mode_b_covered": mode_b_covered,
        "cross_video_digest": "\n".join(digest_lines)[:1800] or "（当前为该品类/SPU 首批首条样本，重点挖掘可验证 L1 假设）",
        "l4_performance_digest": "\n".join(l4_lines)[:900],
    }


def list_table01_records(base_token: str, table_id: str) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    offset = 0
    while True:
        res = run_lark_cli([
            "base", "+record-list", "--base-token", base_token, "--table-id", table_id,
            "--limit", "200", "--offset", str(offset), "--as", "user", "--format", "json",
        ])
        data = res.get("data") or {}
        fields = data.get("fields") or []
        rows = data.get("data") or []
        rids = data.get("record_id_list") or []
        for rid, row in zip(rids, rows):
            rec = dict(zip(fields, row))
            rec["_record_id"] = rid
            out.append(rec)
        if len(rows) < 200:
            break
        offset += len(rows)
    return out


def compute_next_code_and_find_existing(
    records: List[Dict[str, Any]], source_url: str
) -> Tuple[str, Optional[str]]:
    max_code = 99
    matched_rid: Optional[str] = None
    norm_target = source_url.split("?")[0].rstrip("/")

    for rec in records:
        title = str(rec.get("视频编号与标题") or "")
        m = re.match(r"^(\d{2,4})", title.strip())
        if m:
            num = int(m.group(1))
            if num > max_code:
                max_code = num
        link_val = str(rec.get("原片链接") or "")
        if norm_target and norm_target in link_val:
            matched_rid = str(rec.get("_record_id"))
            if m:
                return m.group(1), matched_rid

    return str(max_code + 1), matched_rid


def format_play_metrics_col(ex: Dict[str, Any]) -> str:
    play = int(ex.get("play_count") or 0)
    likes = int(ex.get("digg_count") or 0)
    comm = int(ex.get("comment_count") or 0)
    coll = int(ex.get("collect_count") or 0)
    share = int(ex.get("share_count") or 0)
    eng = likes + comm + coll + share
    rate = str(ex.get("engagement_rate") or "0.00%")
    if play > 0:
        return f"播放 {play:,}｜互动 {eng:,}（赞{likes:,}/评{comm:,}/藏{coll:,}/转{share:,}）｜互动率 {rate}"
    return f"待补充播放与互动数据（{ex.get('snapshot_date') or datetime.datetime.now().strftime('%Y-%m-%d')} 收录）"


def sanitize_banned(text: str) -> str:
    return BANNED_PATTERN.sub("[合规替换]", str(text or "")).strip()


def upload_keyframes_to_record(
    base_token: str, table_id: str, record_id: str, frame_paths: List[str]
) -> int:
    valid_paths = [p for p in frame_paths if p and os.path.isfile(p)]
    if not valid_paths:
        return 0

    if _vault_manager is not None:
        archived: List[Dict[str, Any]] = []
        try:
            archived = _vault_manager.archive_media_files(record_id, "", valid_paths)
        except Exception as exc:
            print(f"[vault] archive_media_files skipped ({record_id}): {exc}", file=sys.stderr)

        src_list = [a["local_path"] for a in archived if a.get("local_path") and os.path.isfile(a["local_path"])]
        with tempfile.TemporaryDirectory() as td:
            args = [
                "base", "+record-upload-attachment",
                "--base-token", base_token,
                "--table-id", table_id,
                "--record-id", record_id,
                "--field-id", "原片关键帧截图",
            ]
            if src_list and len(src_list) == len(valid_paths):
                for idx, local_jpg in enumerate(src_list, start=1):
                    stem = re.sub(r"[^0-9A-Za-z_-]+", "_", os.path.splitext(os.path.basename(valid_paths[idx - 1]))[0])[:24] or f"frame_{idx}"
                    dst = os.path.join(td, f"{idx:02d}_{stem}.jpg")
                    shutil.copy2(local_jpg, dst)
                    args.extend(["--file", f"./{os.path.basename(dst)}"])
            else:
                for idx, p in enumerate(valid_paths, start=1):
                    stem = re.sub(r"[^0-9A-Za-z_-]+", "_", os.path.splitext(os.path.basename(p))[0])[:24] or f"frame_{idx}"
                    dst = os.path.join(td, f"{idx:02d}_{stem}.jpg")
                    _vault_manager.compress_image_for_feishu(p, dst)
                    args.extend(["--file", f"./{os.path.basename(dst)}"])
            args.extend(["--as", "user", "--format", "json"])
            run_lark_cli(args, cwd=td)
            return len(valid_paths)

    # 必须按工作目录 + 相对路径传给 lark-cli（避免 unsafe file path）
    common_dir = os.path.dirname(os.path.abspath(valid_paths[0]))
    args = [
        "base", "+record-upload-attachment",
        "--base-token", base_token,
        "--table-id", table_id,
        "--record-id", record_id,
        "--field-id", "原片关键帧截图",
    ]
    count = 0
    for p in valid_paths:
        ap = os.path.abspath(p)
        rel = os.path.relpath(ap, common_dir)
        if not rel.startswith(".."):
            args.extend(["--file", f"./{rel}" if not rel.startswith(".") else rel])
            count += 1
    if count == 0:
        return 0
    args.extend(["--as", "user", "--format", "json"])
    run_lark_cli(args, cwd=common_dir)
    return count


def _build_full_title(ex: Dict[str, Any], breakdown: Dict[str, Any], video_code: str) -> str:
    author_handle = str(ex.get("author_handle") or "@未知账号").strip()
    if not author_handle.startswith("@"):
        author_handle = f"@{author_handle}"
    short_zh = str(breakdown.get("short_title") or "").strip()
    short_en = str(breakdown.get("short_title_en") or "").strip()
    if short_zh and short_en and "/" not in short_zh:
        short_topic = f"{short_zh} / {short_en}"
    elif short_zh:
        short_topic = short_zh
    else:
        raw_cap = re.sub(r"#\S+", "", str(ex.get("caption_and_hashtags") or "")).strip()
        cap_snippet = raw_cap[:28] or "TikTok Viral Video"
        short_topic = f"待拆解爆款 / {cap_snippet}"
    return f"{video_code}｜{author_handle} {short_topic}"


def _build_analysis_fields(
    ex: Dict[str, Any],
    breakdown: Dict[str, Any],
    video_code: str,
    product_category: str = "",
    product_spu: str = "",
) -> Dict[str, Any]:
    snap_date = str(ex.get("snapshot_date") or datetime.datetime.now().strftime("%Y-%m-%d"))
    likes = int(ex.get("digg_count") or 0)
    comm = int(ex.get("comment_count") or 0)
    coll = int(ex.get("collect_count") or 0)
    share = int(ex.get("share_count") or 0)
    rate = str(ex.get("engagement_rate") or "0.00%")
    strategy_note = breakdown.get("borrow_strategy") or "【待骨肉皮×4T拆解】"
    metrics_strategy = (
        f"{likes:,} 赞 / {comm:,} 评 / {coll:,} 藏 / {share:,} 转 / 互动率 {rate}（{snap_date} 本机实采）｜借鉴策略：{strategy_note}"
        if (likes or comm or ex.get("play_count"))
        else f"待补充互动快照（{snap_date} 本机收录）｜借鉴策略：{strategy_note}"
    )

    fields: Dict[str, Any] = {
        "互动数据与借鉴策略": metrics_strategy,
    }
    if breakdown.get("short_title") or breakdown.get("short_title_en"):
        fields["视频编号与标题"] = _build_full_title(ex, breakdown, video_code)
    if ex.get("play_count") or likes or comm:
        fields["播放量+互动量+互动率"] = format_play_metrics_col(ex)
    if ex.get("publish_date") and ex.get("publish_date") != ex.get("snapshot_date"):
        fields["发布日期"] = str(ex["publish_date"])
    cover = str(ex.get("video_cover_url") or "")
    if cover.startswith("https://"):
        fields["原片封面链接"] = cover

    cat = product_category.strip() or str(breakdown.get("product_category") or "").strip()
    spu = product_spu.strip() or str(breakdown.get("product_spu") or "").strip()
    if cat:
        fields["产品品类"] = cat
    if spu:
        fields["产品款(SPU)"] = spu

    ftags = [t for t in (breakdown.get("format_tags") or []) if t in VIDEO_FORMAT_TAGS]
    if ftags:
        fields["拍摄形式与开头类型"] = ftags

    for k_src, k_dst in (
        ("summary_text", "为什么能爆（骨肉皮×4T总评）"),
        ("skeleton_text", "骨架6段拆解（优势与不足诊断）"),
        ("issues_text", "核心不足与必改清单（评论洞察）"),
    ):
        if breakdown.get(k_src):
            fields[k_dst] = sanitize_banned(str(breakdown[k_src]))

    if breakdown.get("comments_markdown_enriched"):
        fields["评论区高价值原声摘录"] = str(breakdown["comments_markdown_enriched"])

    return fields


def _build_voc_fields(breakdown: Dict[str, Any]) -> Dict[str, Any]:
    fields: Dict[str, Any] = {}
    for k_src, k_dst in (
        ("voc_audience_text", "受众画像洞察（评论与账号）"),
        ("voc_pain_text", "痛点/痒点/爽点转化洞察（VOC）"),
        ("pain_point_fission_text", "核心痛点多维裂变（5维10写法）"),
    ):
        if breakdown.get(k_src):
            fields[k_dst] = sanitize_banned(str(breakdown[k_src]))
    return fields


def sync_library_tables(
    base_token: str,
    tbl_01: str,
    tbl_02: str,
    tbl_03: str,
    record_id_01: str,
    video_code: str,
    breakdown: Dict[str, Any],
    existing_target_row: Optional[Dict[str, Any]] = None,
    force_assets_scripts: bool = False,
    replace_existing_scripts: bool = False,
) -> Tuple[int, int]:
    """单跳读取 01 关联状态，并发批量写入 02 爆点库(1–3条) + 03 循证动态脚本库(3–9版)，回读后置 01 归档完成。"""
    target_row = existing_target_row
    if not isinstance(target_row, dict) or not target_row:
        target_row = bitable_get_record(base_token, tbl_01, record_id_01)

    existing_assets_val = target_row.get("沉淀的爆点元素") if isinstance(target_row, dict) else None
    existing_scripts_val = target_row.get("裂变的仿写脚本") if isinstance(target_row, dict) else None

    existing_asset_cnt = len(existing_assets_val) if isinstance(existing_assets_val, list) else 0
    existing_script_cnt = len(existing_scripts_val) if isinstance(existing_scripts_val, list) else 0

    old_script_ids_to_delete: List[str] = []
    existing_versions: set = set()
    if existing_script_cnt > 0:
        if replace_existing_scripts:
            existing_script_rows = list_table01_records(base_token, tbl_03)
            for row in existing_script_rows:
                links = row.get("来源竞品视频") or []
                if isinstance(links, list) and any(isinstance(lk, dict) and lk.get("id") == record_id_01 for lk in links):
                    if not (row.get("分发与执行记录") or []):
                        rid_old = str(row.get("_record_id") or "")
                        if rid_old:
                            old_script_ids_to_delete.append(rid_old)
        elif not force_assets_scripts:
            existing_script_rows = list_table01_records(base_token, tbl_03)
            for row in existing_script_rows:
                links = row.get("来源竞品视频") or []
                if isinstance(links, list) and any(isinstance(lk, dict) and lk.get("id") == record_id_01 for lk in links):
                    m = re.match(rf"^{re.escape(video_code)}-V(\d+)(?:[｜-]|$)", str(row.get("脚本编号与标题") or ""))
                    if m:
                        existing_versions.add(m.group(1))

    has_enough_assets = existing_asset_cnt >= 1
    assets_list = (breakdown.get("assets") or [])[:3]
    batch_assets: List[Dict[str, Any]] = []
    if assets_list and (force_assets_scripts or not has_enough_assets):
        for a in assets_list:
            a_norm = normalize_asset_fields(a)
            name = str(a_norm.get("name") or "爆点元素")
            if not (name.startswith(f"{video_code}｜") or name.startswith(f"{video_code}-")):
                name = f"{video_code}｜{name}"
            cat = a_norm.get("category") if a_norm.get("category") in ASSET_CATEGORIES else "前3秒钩子"
            mtag = a_norm.get("methodology_tag") if a_norm.get("methodology_tag") in ASSET_METHOD_TAGS else "直陈痛点"
            ptags = [p for p in (a_norm.get("target_pain_tags") or []) if p in ASSET_PAIN_TAGS]
            rec_a: Dict[str, Any] = {
                "爆点名称": name[:80],
                "元素分类": cat,
                "方法论套路标签": mtag,
                "原片双语原句或镜头拆解": sanitize_banned(a_norm.get("original_snippet", "")),
                "为什么爆（骨肉皮/4T依据）": sanitize_banned(a_norm.get("why_viral", "")),
                "长期复用模板与拍法": sanitize_banned(a_norm.get("reusable_template", "")),
                "来源竞品视频": [{"id": record_id_01}],
            }
            if ptags:
                rec_a["适用人群与痛点"] = ptags
            batch_assets.append({"fields": rec_a})

    target_scripts_all = list(breakdown.get("scripts") or [])
    scripts_list = [
        s for s in target_scripts_all
        if force_assets_scripts
        or replace_existing_scripts
        or not (m := re.match(rf"^{re.escape(video_code)}-V(\d+)(?:[｜-]|$)", str(s.get("title") or "")))
        or m.group(1) not in existing_versions
    ]
    batch_scripts: List[Dict[str, Any]] = []
    for s in scripts_list:
        stitle = str(s.get("title") or "仿写脚本")
        if not (stitle.startswith(f"{video_code}｜") or stitle.startswith(f"{video_code}-")):
            stitle = f"{video_code}｜{stitle}"
        angle = s.get("angle_type") if s.get("angle_type") in SCRIPT_ANGLES else "①结构平移版"
        diff = s.get("difficulty") if s.get("difficulty") in SCRIPT_DIFFICULTIES else "🟢入门（不露脸·单人手机可拍）"
        rec_s: Dict[str, Any] = {
            "脚本编号与标题": stitle[:90],
            "版本切口类型": angle,
            "拍摄难度与出镜": diff,
            "本版策略（保爆点+修不足）": sanitize_banned(normalize_script_strategy(str(s.get("strategy") or ""))),
            "首帧花字与发布简介话题": sanitize_banned(normalize_hook_caption(str(s.get("hook_and_caption") or ""))),
            "骨架6段完整分镜脚本": sanitize_banned(s.get("full_storyboard", "")),
            "场地机位与道具清单": sanitize_banned(normalize_location_props(str(s.get("location_and_props") or ""))),
            "来源竞品视频": [{"id": record_id_01}],
        }
        batch_scripts.append({"fields": rec_s})

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        fut_ca = pool.submit(bitable_batch_create, base_token, tbl_02, batch_assets)
        fut_cs = pool.submit(bitable_batch_create, base_token, tbl_03, batch_scripts)
        created_assets = fut_ca.result()
        created_scripts = fut_cs.result()

    if replace_existing_scripts and created_scripts >= 2 and old_script_ids_to_delete:
        for old_rid in old_script_ids_to_delete:
            try:
                run_lark_cli([
                    "base", "+record-delete",
                    "--base-token", base_token,
                    "--table-id", tbl_03,
                    "--record-id", old_rid,
                    "--as", "user",
                    "--yes",
                ])
            except Exception as del_exc:
                print(f"⚠️ 清理旧版脚本 {old_rid} 警告: {del_exc}", file=sys.stderr)

    min_expected_scripts = max(2, min(len(target_scripts_all), 3)) if target_scripts_all else 2
    after_row = bitable_get_record(base_token, tbl_01, record_id_01)
    asset_count = len(after_row.get("沉淀的爆点元素") or []) if isinstance(after_row.get("沉淀的爆点元素"), list) else 0
    script_count = len(after_row.get("裂变的仿写脚本") or []) if isinstance(after_row.get("裂变的仿写脚本"), list) else 0
    if asset_count < 1 or script_count < min_expected_scripts:
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            fut_a_after = pool.submit(list_table01_records, base_token, tbl_02)
            fut_s_after = pool.submit(list_table01_records, base_token, tbl_03)
            assets_after = fut_a_after.result()
            scripts_after = fut_s_after.result()
        def _linked(row: Dict[str, Any]) -> bool:
            links = row.get("来源竞品视频") or []
            return isinstance(links, list) and any(isinstance(lk, dict) and lk.get("id") == record_id_01 for lk in links)
        asset_count = sum(_linked(r) for r in assets_after)
        script_count = sum(_linked(r) for r in scripts_after)
    if asset_count < 1 or script_count < min_expected_scripts:
        raise RuntimeError(
            f"01 分析已写入但归档未齐：02 爆点 {asset_count} 条、03 脚本 {script_count}/{min_expected_scripts}；保持部分可用，可安全重试"
        )
    bitable_upsert_record(base_token, tbl_01, {"拆解归档状态": "归档完成"}, record_id=record_id_01)
    return created_assets, created_scripts


def reformat_existing_records(cfg: Dict[str, Any], dry_run: bool = False) -> Dict[str, Any]:
    """无损规范化飞书 01/02/03 表存量记录的分行与序号格式，并补全已完成记录的归档状态。"""
    base_token = cfg["base_token"]
    tbl_01 = cfg["tables"]["videos"]
    tbl_02 = cfg["tables"]["assets"]
    tbl_03 = cfg["tables"]["scripts"]

    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        f01 = pool.submit(list_table01_records, base_token, tbl_01)
        f02 = pool.submit(list_table01_records, base_token, tbl_02)
        f03 = pool.submit(list_table01_records, base_token, tbl_03)
        rows_01, rows_02, rows_03 = f01.result(), f02.result(), f03.result()

    updated_01: List[str] = []
    updated_02: List[str] = []
    updated_03: List[str] = []

    for rec in rows_01:
        rid = str(rec.get("_record_id") or "")
        if not rid:
            continue
        patch: Dict[str, Any] = {}
        for col, fn in (
            ("骨架6段拆解（优势与不足诊断）", normalize_skeleton_md),
            ("核心不足与必改清单（评论洞察）", normalize_issues_md),
            ("受众画像洞察（评论与账号）", normalize_voc_audience_md),
            ("痛点/痒点/爽点转化洞察（VOC）", normalize_voc_pain_md),
            ("核心痛点多维裂变（5维10写法）", normalize_fission_md),
        ):
            orig = str(rec.get(col) or "")
            if orig.strip():
                fixed = fn(orig)
                if fixed != orig:
                    patch[col] = fixed
        a_cnt = len(rec.get("沉淀的爆点元素") or []) if isinstance(rec.get("沉淀的爆点元素"), list) else 0
        s_cnt = len(rec.get("裂变的仿写脚本") or []) if isinstance(rec.get("裂变的仿写脚本"), list) else 0
        cur_status = str(rec.get("拆解归档状态") or "").strip()
        if a_cnt >= 1 and s_cnt >= 6 and cur_status != "归档完成":
            patch["拆解归档状态"] = "归档完成"
        if patch:
            if not dry_run:
                bitable_upsert_record(base_token, tbl_01, patch, record_id=rid)
            updated_01.append(f"{str(rec.get('视频编号与标题') or rid)[:24]}({','.join(patch.keys())})")

    for rec in rows_02:
        rid = str(rec.get("_record_id") or "")
        if not rid:
            continue
        norm = normalize_asset_fields({
            "original_snippet": rec.get("原片双语原句或镜头拆解") or "",
            "why_viral": rec.get("为什么爆（骨肉皮/4T依据）") or "",
            "reusable_template": rec.get("长期复用模板与拍法") or "",
        })
        patch = {}
        for src_k, dst_k in (
            ("original_snippet", "原片双语原句或镜头拆解"),
            ("why_viral", "为什么爆（骨肉皮/4T依据）"),
            ("reusable_template", "长期复用模板与拍法"),
        ):
            if str(rec.get(dst_k) or "") != norm[src_k]:
                patch[dst_k] = norm[src_k]
        if patch:
            if not dry_run:
                bitable_upsert_record(base_token, tbl_02, patch, record_id=rid)
            updated_02.append(str(rec.get("爆点名称") or rid)[:24])

    for rec in rows_03:
        rid = str(rec.get("_record_id") or "")
        if not rid:
            continue
        patch = {}
        orig_st = str(rec.get("本版策略（保爆点+修不足）") or "")
        if orig_st.strip():
            new_st = normalize_script_strategy(orig_st)
            if new_st != orig_st:
                patch["本版策略（保爆点+修不足）"] = new_st
        orig_hc = str(rec.get("首帧花字与发布简介话题") or "")
        if orig_hc.strip():
            new_hc = normalize_hook_caption(orig_hc)
            if new_hc != orig_hc:
                patch["首帧花字与发布简介话题"] = new_hc
        orig_lp = str(rec.get("场地机位与道具清单") or "")
        if orig_lp.strip():
            new_lp = normalize_location_props(orig_lp)
            if new_lp != orig_lp:
                patch["场地机位与道具清单"] = new_lp
        if patch:
            if not dry_run:
                bitable_upsert_record(base_token, tbl_03, patch, record_id=rid)
            updated_03.append(str(rec.get("脚本编号与标题") or rid)[:24])

    return {
        "ok": True,
        "dry_run": dry_run,
        "updated_01_count": len(updated_01),
        "updated_02_count": len(updated_02),
        "updated_03_count": len(updated_03),
        "updated_01": updated_01,
        "updated_02": updated_02,
        "updated_03": updated_03,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="将短视频提取结果及拆解报告按顺序写入飞书 01/02/03 表")
    parser.add_argument("--extract-json", default="", help="extract_video.py 输出的 extract_result.json 路径")
    parser.add_argument(
        "--stage",
        choices=["metadata", "comments", "frames", "transcript", "complete", "analysis", "voc", "library"],
        default="",
        help="分阶段快速写表（采集快照：metadata/comments/frames/transcript/complete；看板分棒：analysis/voc/library）",
    )
    parser.add_argument("--breakdown-json", default="", help="可选：完整或局部拆解 JSON（含 01分析 / 02爆点 / 03脚本）")
    parser.add_argument("--config", default=DEFAULT_CONFIG, help="config.json 路径")
    parser.add_argument("--record-id", default="", help="可选：直接指定要回填更新的 01 表 record_id（避免短链不一致重复新建）")
    parser.add_argument("--video-code", default="", help="可选：强制指定视频序号前缀（用于顺延修复撞号，如 106）")
    parser.add_argument("--product-category", default="", help="可选：所属产品品类（赤足鞋/厨师鞋/勃肯鞋/冬季雪地靴/夏季拖鞋/人字拖）")
    parser.add_argument("--product-spu", default="", help="可选：所属产品款(SPU)，如 赤足鞋-1388日常宽头款")
    parser.add_argument("--force-new", action="store_true", help="即使同链接已存在也新建记录（默认覆盖更新）")
    parser.add_argument("--force-assets-scripts", action="store_true", help="即使该视频已关联 >=3 条爆点或脚本仍继续追加写入 02/03 表")
    parser.add_argument("--skip-frames", action="store_true", help="跳过上传关键帧附件")
    parser.add_argument("--fast", action="store_true", help="已知 record_id 与 video_code 时跳过前置 auth 检查与 01 全表扫描，压缩写表耗时至 <1.2s")
    parser.add_argument("--reformat-records", action="store_true", help="清洗飞书 01/02/03 表存量记录的分行、编号与已完成归档状态")
    parser.add_argument("--dry-run", action="store_true", help="配合 --reformat-records 使用，仅预演不写库")
    parser.add_argument(
        "--allow-partial-schema",
        action="store_true",
        help="允许放宽写死表头校验（默认严格拦截不符合 100–103 规范的 breakdown.json）",
    )
    args = parser.parse_args()

    with open(args.config, "r", encoding="utf-8") as cf:
        cfg = json.load(cf)

    if args.reformat_records:
        check_lark_auth()
        res_fmt = reformat_existing_records(cfg, dry_run=args.dry_run)
        print(json.dumps(res_fmt, ensure_ascii=False, indent=2))
        return

    if not args.extract_json:
        raise RuntimeError("除 --reformat-records 外，必须提供 --extract-json 参数")

    with open(args.extract_json, "r", encoding="utf-8") as ef:
        ex = json.load(ef)

    breakdown: Dict[str, Any] = {}
    if args.breakdown_json:
        with open(args.breakdown_json, "r", encoding="utf-8") as bf:
            raw_breakdown = json.load(bf)
        breakdown = normalize_breakdown_formatting(raw_breakdown)
        val_stage = args.stage if args.stage in ("analysis", "voc", "library") else "all"
        schema_errs = validate_breakdown_schema(breakdown, stage=val_stage)
        if schema_errs:
            msg = "⚠️ breakdown.json 未通过 100–103 写死列规范校验：\n" + "\n".join(
                f"  - {e}" for e in schema_errs
            )
            if not args.allow_partial_schema:
                raise RuntimeError(
                    msg + "\n请先按 schemas/table_schema_spec.md 修正后再入表（或显式传 --allow-partial-schema）。"
                )
            print(msg, file=sys.stderr)

    fast_mode = bool(args.fast and args.record_id.strip() and args.video_code.strip())
    if not fast_mode:
        check_lark_auth()

    base_token = cfg["base_token"]
    tbl_01 = cfg["tables"]["videos"]
    tbl_02 = cfg["tables"]["assets"]
    tbl_03 = cfg["tables"]["scripts"]

    matched_rid: Optional[str] = args.record_id.strip() or None
    video_code = args.video_code.strip()
    existing_rows: List[Dict[str, Any]] = []

    if not (fast_mode and args.stage):
        existing_rows = list_table01_records(base_token, tbl_01)
        computed_code, computed_rid = compute_next_code_and_find_existing(
            existing_rows, str(ex.get("source_url") or "")
        )
        if matched_rid:
            if not video_code:
                video_code = computed_code
                for rec in existing_rows:
                    if str(rec.get("_record_id") or "") == matched_rid:
                        m = re.match(r"^(\d{2,4})", str(rec.get("视频编号与标题") or "").strip())
                        if m:
                            video_code = m.group(1)
                        break
        elif args.force_new:
            matched_rid = None
            max_c = 99
            for rec in existing_rows:
                m = re.match(r"^(\d{2,4})", str(rec.get("视频编号与标题") or "").strip())
                if m and int(m.group(1)) > max_c:
                    max_c = int(m.group(1))
            if not video_code:
                video_code = str(max_c + 1)
        else:
            matched_rid = computed_rid
            if not video_code:
                video_code = computed_code

    if args.stage:
        if not matched_rid:
            raise RuntimeError("阶段回填必须匹配已有 01 表 record_id；拒绝新建测试或重复业务行")
        current = next((r for r in existing_rows if str(r.get("_record_id") or "") == matched_rid), {})

        if args.stage in ("analysis", "voc", "library"):
            if not breakdown:
                raise RuntimeError(f"--stage {args.stage} 必须同时提供 --breakdown-json")
            if args.stage == "analysis":
                fields = _build_analysis_fields(
                    ex,
                    breakdown,
                    video_code or "999",
                    product_category=args.product_category,
                    product_spu=args.product_spu,
                )
                if str(current.get("拆解归档状态") or "") != "归档完成":
                    fields["拆解归档状态"] = "部分可用"
                bitable_upsert_record(base_token, tbl_01, fields, record_id=matched_rid)
                print(json.dumps({"ok": True, "stage": "analysis", "record_id": matched_rid, "fields": list(fields)}, ensure_ascii=False))
                return
            if args.stage == "voc":
                fields = _build_voc_fields(breakdown)
                if fields:
                    bitable_upsert_record(base_token, tbl_01, fields, record_id=matched_rid)
                print(json.dumps({"ok": True, "stage": "voc", "record_id": matched_rid, "fields": list(fields)}, ensure_ascii=False))
                return
            if args.stage == "library":
                ca, cs = sync_library_tables(
                    base_token,
                    tbl_01,
                    tbl_02,
                    tbl_03,
                    matched_rid,
                    video_code or "999",
                    breakdown,
                    existing_target_row=current or None,
                    force_assets_scripts=args.force_assets_scripts,
                )
                lock_file = os.path.join(os.path.dirname(os.path.abspath(args.extract_json)), ".running.lock")
                if os.path.isfile(lock_file):
                    try:
                        os.remove(lock_file)
                    except OSError:
                        pass
                print(json.dumps({
                    "ok": True,
                    "stage": "library",
                    "record_id": matched_rid,
                    "created_assets": ca,
                    "created_scripts": cs,
                    "archive_status": "归档完成",
                }, ensure_ascii=False))
                return

        fields: Dict[str, Any] = {}
        if args.stage != "complete" and str(current.get("拆解归档状态") or "") != "归档完成":
            fields["拆解归档状态"] = "部分可用"
        if args.stage == "metadata":
            old_title = str(current.get("视频编号与标题") or "")
            if not current or "Pending Orca Breakdown" in old_title or "待本机 Orca" in old_title or "待拆解视频" in old_title:
                handle = str(ex.get("author_handle") or "@未知账号")
                caption = re.sub(r"#\S+", "", str(ex.get("caption_and_hashtags") or "")).strip()[:28]
                fields["视频编号与标题"] = f"{video_code}｜{handle} {caption or '待拆解视频'} / Pending Breakdown"
            if ex.get("play_count") or ex.get("digg_count") or ex.get("comment_count"):
                fields["播放量+互动量+互动率"] = format_play_metrics_col(ex)
            cover = str(ex.get("video_cover_url") or "")
            if cover.startswith("https://"):
                fields["原片封面链接"] = cover
            if ex.get("publish_date") and ex.get("publish_date") != ex.get("snapshot_date"):
                fields["发布日期"] = str(ex["publish_date"])
        elif args.stage == "comments":
            old_comments = str(current.get("评论区高价值原声摘录") or "")
            if not old_comments or "正在由管理员" in old_comments or "正在全量采集" in old_comments:
                if ex.get("comments_markdown"):
                    fields["评论区高价值原声摘录"] = str(ex["comments_markdown"])
        elif args.stage == "transcript":
            old_summary = str(current.get("为什么能爆（骨肉皮×4T总评）") or "")
            tr = ex.get("transcript") or {}
            if isinstance(tr, dict) and tr.get("ok") and tr.get("full_text") and (not old_summary or "拆解中" in old_summary or "待本机" in old_summary or "基础信息" in old_summary):
                duration = float(ex.get("duration_sec") or 0)
                segments = tr.get("segments") or []
                overrun = any(float(s.get("end") or 0) > duration + 1 for s in segments) if duration else False
                warning = "⚠️ 口播时间戳超过片长，需人工核对。\n" if overrun else ""
                lines = [f"{s.get('start', 0)}–{s.get('end', 0)}s: {s.get('text', '')}" for s in segments[:12]]
                fields["为什么能爆（骨肉皮×4T总评）"] = "【口播已实采·洞察分析中】\n" + warning + ("\n".join(lines) if lines else str(tr["full_text"]))
        if fields:
            bitable_upsert_record(base_token, tbl_01, fields, record_id=matched_rid)
        uploaded = 0
        if args.stage == "frames" and not args.skip_frames:
            paths = [str(k.get("path") or "") for k in (ex.get("keyframes") or []) if isinstance(k, dict)]
            if paths:
                uploaded = upload_keyframes_to_record(base_token, tbl_01, matched_rid, paths)
        print(json.dumps({"ok": True, "stage": args.stage, "record_id": matched_rid, "fields": list(fields), "uploaded_frames": uploaded}, ensure_ascii=False))
        return

    snap_date = str(ex.get("snapshot_date") or datetime.datetime.now().strftime("%Y-%m-%d"))
    product_category = args.product_category.strip() or str(breakdown.get("product_category") or "").strip()
    product_spu = args.product_spu.strip() or str(breakdown.get("product_spu") or "").strip()

    # 1. 合并写入 01 表基础数据与可用拆解分析（单次 upsert，避免二次往返延迟）
    base_fields: Dict[str, Any] = {
        "视频编号与标题": _build_full_title(ex, breakdown, video_code),
        "原片链接": str(ex.get("source_url") or ""),
        "发布日期": str(ex.get("publish_date") or snap_date),
        "播放量+互动量+互动率": format_play_metrics_col(ex),
        "评论区高价值原声摘录": str(ex.get("comments_markdown") or "未获取到评论正文"),
    }
    if not matched_rid or str(next((r.get("拆解归档状态") for r in existing_rows if str(r.get("_record_id") or "") == matched_rid), "") or "") != "归档完成":
        base_fields["拆解归档状态"] = "部分可用"
    cover = str(ex.get("video_cover_url") or "")
    if cover.startswith("https://"):
        base_fields["原片封面链接"] = cover
    if product_category:
        base_fields["产品品类"] = product_category
    if product_spu:
        base_fields["产品款(SPU)"] = product_spu

    if breakdown:
        base_fields.update(
            _build_analysis_fields(
                ex,
                breakdown,
                video_code,
                product_category=product_category,
                product_spu=product_spu,
            )
        )
        base_fields.update(_build_voc_fields(breakdown))
    else:
        likes = int(ex.get("digg_count") or 0)
        comm = int(ex.get("comment_count") or 0)
        coll = int(ex.get("collect_count") or 0)
        share = int(ex.get("share_count") or 0)
        rate = str(ex.get("engagement_rate") or "0.00%")
        base_fields["互动数据与借鉴策略"] = (
            f"{likes:,} 赞 / {comm:,} 评 / {coll:,} 藏 / {share:,} 转 / 互动率 {rate}（{snap_date} 本机实采）｜借鉴策略：【待骨肉皮×4T拆解】"
            if (likes or comm or ex.get("play_count"))
            else f"待补充互动快照（{snap_date} 本机收录）｜借鉴策略：【待骨肉皮×4T拆解】"
        )
        base_fields["受众画像洞察（评论与账号）"] = "⏳ 待提炼：基础信息、播放数据与评论已入表。"
        base_fields["痛点/痒点/爽点转化洞察（VOC）"] = "⏳ 待提炼：请基于实采评论与口播提炼痛点/痒点/爽点。"
        base_fields["核心痛点多维裂变（5维10写法）"] = "⏳ 待裂变：将围绕核心母痛点按 6驱×7载×6锤 拆出多组不重样开拍切角。"
        tr = ex.get("transcript") or {}
        if isinstance(tr, dict) and tr.get("ok") and tr.get("full_text"):
            segs = tr.get("segments") or []
            seg_lines = [f"- {s.get('start', 0)}–{s.get('end', 0)}s: {s.get('text', '')}" for s in segs[:12]]
            base_fields["为什么能爆（骨肉皮×4T总评）"] = (
                "【基础信息与口播已入表】请点击看板右上角「✨ 一键补跑 AI 拆解」生成完整骨肉皮×4T、VOC、02 爆点与 03 脚本。\n\n"
                "[自动提取口播原文]\n" + ("\n".join(seg_lines) if seg_lines else str(tr.get("full_text")))
            )
        else:
            base_fields["为什么能爆（骨肉皮×4T总评）"] = "【基础信息已实采入表】请点击看板右上角「✨ 一键补跑 AI 拆解」生成骨肉皮×4T、VOC、02 爆点与 03 脚本。"

    upsert_args = [
        "base", "+record-upsert",
        "--base-token", base_token,
        "--table-id", tbl_01,
        "--json", json.dumps(base_fields, ensure_ascii=False),
        "--as", "user", "--format", "json",
    ]
    if matched_rid:
        upsert_args.extend(["--record-id", matched_rid])

    up_res = run_lark_cli(upsert_args)
    up_data = up_res.get("data") or {}
    rec_obj = up_data.get("record") or {}
    rid_list = rec_obj.get("record_id_list") or up_data.get("record_id_list") or []
    record_id_01 = str(
        up_data.get("record_id")
        or rec_obj.get("record_id")
        or rec_obj.get("id")
        or (rid_list[0] if rid_list else "")
        or matched_rid
        or ""
    )
    if not record_id_01:
        raise RuntimeError(f"01表写入后未拿到 record_id: {up_res}")

    # 2. 上传关键帧截图附件
    uploaded_frames = 0
    if not args.skip_frames:
        kf_paths = [str(k.get("path") or "") for k in (ex.get("keyframes") or []) if isinstance(k, dict)]
        if kf_paths:
            uploaded_frames = upload_keyframes_to_record(base_token, tbl_01, record_id_01, kf_paths)

    # 3. 并发写入 02 爆点库 + 03 脚本库，并发回读验收
    created_assets = 0
    created_scripts = 0
    if breakdown:
        existing_target_row = next(
            (r for r in existing_rows if str(r.get("_record_id") or "") == record_id_01),
            None,
        )
        created_assets, created_scripts = sync_library_tables(
            base_token,
            tbl_01,
            tbl_02,
            tbl_03,
            record_id_01,
            video_code,
            breakdown,
            existing_target_row=existing_target_row,
            force_assets_scripts=args.force_assets_scripts,
        )

    # 写入完成后释放并发处理锁（若存在）
    lock_file = os.path.join(os.path.dirname(os.path.abspath(args.extract_json)), ".running.lock")
    if os.path.isfile(lock_file):
        try:
            os.remove(lock_file)
        except OSError:
            pass

    print(
        json.dumps(
            {
                "ok": True,
                "video_code": video_code,
                "record_id_01": record_id_01,
                "uploaded_frames": uploaded_frames,
                "created_assets": created_assets,
                "created_scripts": created_scripts,
                "board_url": cfg["urls"]["miaoda_board"],
            },
            ensure_ascii=False,
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
