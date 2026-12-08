#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""统一 Schema & 合规质量校验器（Single Source of Truth）。

整合：
- 01 表骨架 6 段、必改清单、受众 6 列、VOC 5+4 列、三维裂变 5 列
- 02/03 表爆点与 V1-V6 脚本分镜规范
- 06 表 Mode B 单品裂变总库（20-35条）
- 支持 `--audit-feishu` 在线全表巡检（01/02/03/06）
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import re
import subprocess
import sys
from typing import Any, Dict, List, Optional

KIT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)
import insight_guardrails  # noqa: E402
DEFAULT_CONFIG = os.path.join(KIT_ROOT, "config.json")

BANNED_PATTERN = re.compile(
    r"\b(cure|cures|cured|treat|treats|heal|heals|miracle|best|painfree|pain-free|deforming|deform)\b|100%|#fyp|#viral",
    re.IGNORECASE,
)

REQUIRED_SKELETON_HEADER = (
    "| 骨架段落与秒数 | 原片口播稿（英/中） | 原片画面描述 | 为什么爆（骨肉皮·4T优势） | "
    "不足之处（短板+实拍核验） | 我方拍片怎么改（文案+动作） |"
)
REQUIRED_ISSUES_HEADER = "| 竞品核心不足 | 画面/评论实证（去账号名） | 下游脚本必改（文案+镜头） |"
REQUIRED_VOC_AUDIENCE_HEADER = (
    "| 人群与交易角色 | 实证特征（有据才记） | 触发情境(CEP)与外显情绪 | 5A认知阶段 | 旧替代/对比方案 | 核心原声证据 |"
)
REQUIRED_VOC_PAIN_HEADER = (
    "| 信号与JTBD力 | 优先级与声量 | 核心诉求/摩擦详述 | 真实原声依据（双语/But评） | 转化触发/流失机制 |"
)
REQUIRED_VOC_INSIGHT_HEADER = (
    "| 洞察主题与证据等级 | 矛盾行为现象（双语引文） | 关键推导（推翻浅归因） | 底层洞察结论与最小补证 |"
)
REQUIRED_STORYBOARD_HEADER = (
    "| 镜号与秒数 | 骨架段落 | 画面动作与小白机位拍法 | 中英文口播(EN≤12词/AI配音) | 屏幕花字与剪辑音效 |"
)
LEGACY_STORYBOARD_HEADER = (
    "| 镜号与秒数 | 骨架段落 | 画面动作与机位拍法 | 英文口播(≤12词) | 中文翻译 | 屏幕花字与音效 |"
)
VALID_STORYBOARD_HEADERS = (REQUIRED_STORYBOARD_HEADER, LEGACY_STORYBOARD_HEADER)
REQUIRED_FISSION_HEADER = (
    "| 编号与维度 | 转化阶段 | 裂变切入角度（中英双语开场钩子） | 对应解决的心理卡点 | 实拍切角与素材提示 |"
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

REQUIRED_FISSION_DIMS = ("痛点直击", "人群场景", "机制效果", "新奇反差", "情绪向往", "信任促单")
VALID_FISSION_FORMATS = (
    "产品展演", "情景实操", "评图拆解", "真人口播", "实景幕后", "剧情访谈", "图文轮播"
)
VALID_FISSION_HOOKS = ("痛点特写", "对比实测", "极限拆测", "质感堆叠", "反常奇观", "情绪吸睛")
VALID_FISSION_STAGES = ("获客", "建信", "转化")

CARRIER_HOOK_RE = re.compile(r"【载体[：:]\s*([^｜|】]+?)\s*[｜|]\s*视觉锤[：:]\s*([^】]+?)】")
CITATION_OPEN_RE = re.compile(r"【\[([^\]]*)\]([^】]*)】")
VALID_CITATION_RE = re.compile(r"^(?:\d+赞|原片口播|原片评论|实测|S2[^\]]*)$")
HANDLE_RE = re.compile(r"@[A-Za-z0-9._-]+")
REQUIRED_STAGES = ("①抓钩", "②放大", "③反转", "④揭示", "⑤证明", "⑥行动")
_SEP_LINE_RE = re.compile(r"^\|\s*[-:|\s]+$")
_GENDER_SPECULATION_RE = re.compile(r"性别/年龄[：:]\s*(?:女性|男性|中年|老年|青年|\d+\s*岁)(?!.*自述)")


_ZH_CHAR_RE = re.compile(r"[\u4e00-\u9fff]")
_FOREIGN_LATIN_WORD_RE = re.compile(r"[A-Za-zÀ-ÿ]{3,}")


def _extract_skeleton_section_block(skel: str, marker: str) -> str:
    lines = str(skel or "").splitlines()
    captured: List[str] = []
    capturing = False
    for ln in lines:
        s = ln.strip()
        if not capturing:
            if s.startswith(marker):
                capturing = True
                rest = s[len(marker):].strip()
                if rest:
                    captured.append(rest)
        else:
            if not s or s.startswith("|") or s.startswith("【"):
                break
            captured.append(s)
    return "\n".join(captured).strip()


def check_original_foreign_translations(
    label_prefix: str,
    *,
    skel: str = "",
    comments_md: str = "",
    asset_snippet: str = "",
) -> List[str]:
    """铁律校验：凡从原视频抓取的任意外文原文（首帧花字/简介/评论/02原句）必须附带中文翻译。"""
    errs: List[str] = []
    if skel:
        for marker, name in (("【首帧花字标题】", "01 首帧花字"), ("【原片简介+话题】", "02 原片简介+话题")):
            blk = _extract_skeleton_section_block(skel, marker)
            # 去掉 #话题 与 URL 后判定是否含外文句子或标题词
            blk_clean = re.sub(r"https?://\S+|#\S+", "", blk)
            if len(_FOREIGN_LATIN_WORD_RE.findall(blk_clean)) >= 3 and not _ZH_CHAR_RE.search(blk):
                errs.append(f"{label_prefix} {name} 包含原视频外文原文但缺少中文翻译")

    if comments_md:
        in_filt = False
        for ln in comments_md.splitlines():
            s = ln.strip()
            if "【已过滤低信息评论" in s:
                in_filt = True
                continue
            if in_filt:
                if s.startswith("-"):
                    after_colon = s.split(":", 1)[1] if ":" in s else s
                    if len(re.findall(r"[A-Za-zÀ-ÿ]{2,}", after_colon)) >= 2 and not _ZH_CHAR_RE.search(after_colon):
                        errs.append(f"{label_prefix} 已过滤低信息评论包含外文文字但缺少中文释义：{s[:60]}")
                continue
            if s.startswith("|") and "点赞" not in s and not _SEP_LINE_RE.match(s):
                cells = [c.strip() for c in s.strip("|").split("|")]
                if len(cells) >= 5:
                    orig_txt = cells[2]
                    zh_txt = cells[3]
                    if len(re.findall(r"[A-Za-zÀ-ÿ]{2,}", orig_txt)) >= 2 and (not _ZH_CHAR_RE.search(zh_txt) or zh_txt in ("-", "")):
                        errs.append(f"{label_prefix} 高信号评论外文原话缺少中文翻译：{orig_txt[:40]}")

    if asset_snippet:
        cleaned_snip = re.sub(r"https?://\S+|#\S+", "", asset_snippet)
        if len(_FOREIGN_LATIN_WORD_RE.findall(cleaned_snip)) >= 3 and not _ZH_CHAR_RE.search(asset_snippet):
            errs.append(f"{label_prefix} 原片双语原句包含外文原文但缺少中文翻译")

    return errs


def check_bilingual_citations(text: str, field_label: str) -> List[str]:
    errs: List[str] = []
    for cm in CITATION_OPEN_RE.finditer(text):
        ctag = cm.group(1).strip()
        cbody = cm.group(2).strip()
        if not cbody.startswith((":", "：")):
            errs.append(f"{field_label} 双语引文缺少英文冒号：{cm.group(0)[:50]}")
            continue
        cpayload = cbody[1:].strip()
        csep = ";" if ";" in cpayload else ("；" if "；" in cpayload else None)
        if not csep:
            errs.append(f"{field_label} 双语引文缺少分隔符 ';'：{cm.group(0)[:50]}")
            continue
        cen, czh = cpayload.split(csep, 1)
        if not cen.strip() or not czh.strip():
            errs.append(f"{field_label} 双语引文英文或中文翻译为空：{cm.group(0)[:50]}")
        if not VALID_CITATION_RE.match(ctag) and "赞" not in ctag and "口播" not in ctag:
            errs.append(f"{field_label} 双语引文标签须为 [N赞] 或 [原片口播]，当前为 [{ctag}]")
    return errs


def validate_fission_table(fission: str, label: str = "01表【核心痛点多维裂变（5维10写法）】", allow_product_bank: bool = False) -> List[str]:
    errs: List[str] = []
    cleaned = str(fission or "").strip()
    if not cleaned:
        return errs
    if not allow_product_bank and "【锁定核心母痛点" not in cleaned:
        errs.append(f"{label} 缺少顶部【锁定核心母痛点/核心爆点】")
    if REQUIRED_FISSION_HEADER not in cleaned:
        errs.append(f"{label} 表头不匹配写死 5 列规范：{REQUIRED_FISSION_HEADER}")
        return errs

    dims_hit = {d: 0 for d in REQUIRED_FISSION_DIMS}
    formats_hit = set()
    hooks_hit = set()
    rows = [
        ln.strip()
        for ln in cleaned.splitlines()
        if ln.strip().startswith("|") and "编号与维度" not in ln and not _SEP_LINE_RE.match(ln.strip())
    ]
    for idx, frow in enumerate(rows, 1):
        fcells = [c.strip() for c in frow.strip("|").split("|")]
        if len(fcells) != 5:
            errs.append(f"{label} 第 {idx} 行列数不等于 5（当前为 {len(fcells)} 列）")
            continue
        for fd in REQUIRED_FISSION_DIMS:
            if fd in fcells[0]:
                dims_hit[fd] += 1
        if fcells[1] not in VALID_FISSION_STAGES:
            errs.append(f"{label} 第 {idx} 行转化阶段 '{fcells[1]}' 非法（仅允许 获客/建信/转化）")
        m_ch = CARRIER_HOOK_RE.search(fcells[4])
        if not m_ch:
            errs.append(f"{label} 第 {idx} 行第5列缺少标准前缀 `【载体：<7载>｜视觉锤：<6锤>】`")
        else:
            fmt, vhook = m_ch.group(1).strip(), m_ch.group(2).strip()
            if fmt not in VALID_FISSION_FORMATS:
                errs.append(f"{label} 第 {idx} 行未知内容载体 '{fmt}'")
            else:
                formats_hit.add(fmt)
            if vhook not in VALID_FISSION_HOOKS:
                errs.append(f"{label} 第 {idx} 行未知视觉锤 '{vhook}'")
            else:
                hooks_hit.add(vhook)

    missing_dims = [d for d, c in dims_hit.items() if c == 0]
    if missing_dims:
        errs.append(f"{label} 缺少购买驱动轴：{', '.join(missing_dims)}")
    if rows and len(formats_hit) < 3:
        errs.append(f"{label} 内容载体多样性不足（需至少 3–4 种，当前 {len(formats_hit)} 种）")
    if rows and len(hooks_hit) < 3:
        errs.append(f"{label} 视觉锤多样性不足（需至少 3 种，当前 {len(hooks_hit)} 种）")
    return errs


def validate_breakdown_schema(
    breakdown: Dict[str, Any],
    stage: str = "all",
    extract_data: Optional[Dict[str, Any]] = None,
    extra_comments: str = "",
) -> List[str]:
    """强校验 breakdown.json / 01-03 飞书记录（支持按 stage 局部校验与原声防幻觉回查）。"""
    errors: List[str] = []
    if not isinstance(breakdown, dict):
        return ["breakdown.json 顶层必须为 JSON 对象"]

    check_analysis = stage in ("all", "", "analysis")
    check_voc = stage in ("all", "", "voc")
    check_library = stage in ("all", "", "library")

    if check_analysis:
        short_title = str(breakdown.get("short_title") or "").strip()
        short_title_en = str(breakdown.get("short_title_en") or "").strip()
        if short_title and "/" not in short_title and not short_title_en:
            errors.append("01表【视频编号与标题】须为中英文双语格式：`中文标题 / English Title`")

        summary = str(breakdown.get("summary_text") or "")
        for dim in ("吸引力", "信任力", "诱惑力", "行动力"):
            if dim not in summary:
                errors.append(f"01表【为什么能爆】缺少 4T 维度：{dim}")
        if re.search(r"f_\d+\.jpg", summary):
            errors.append("01表【为什么能爆】禁止出现 f_XX.jpg 帧文件名")
        if BANNED_PATTERN.search(summary):
            errors.append("01表【为什么能爆】命中违禁词")

        skel = str(breakdown.get("skeleton_text") or "")
        if "【首帧花字标题】" not in skel or "【原片简介+话题】" not in skel:
            errors.append("01表【骨架6段拆解】缺少顶部两行【首帧花字标题】或【原片简介+话题】")
        if REQUIRED_SKELETON_HEADER not in skel:
            errors.append(f"01表【骨架6段拆解】表头不匹配写死 6 列规范：{REQUIRED_SKELETON_HEADER}")
        if re.search(r"f_\d+\.jpg", skel):
            errors.append("01表【骨架6段拆解】禁止出现 f_XX.jpg 帧文件名")
        for st in REQUIRED_STAGES:
            if st not in skel:
                errors.append(f"01表【骨架6段拆解】缺少必含段落：{st}")

        issues = str(breakdown.get("issues_text") or "").strip()
        if issues and REQUIRED_ISSUES_HEADER not in issues:
            errors.append(f"01表【核心不足与必改清单】必须使用 3 列 Markdown 表：{REQUIRED_ISSUES_HEADER}")
        errors.extend(check_original_foreign_translations(
            "01表",
            skel=skel,
            comments_md=str(breakdown.get("comments_markdown_enriched") or ""),
        ))
    else:
        summary = ""
        skel = ""
        issues = ""

    if check_voc:
        voc_aud = str(breakdown.get("voc_audience_text") or "").strip()
        if not voc_aud and stage == "voc":
            errors.append("stage=voc 缺少 voc_audience_text")
        if voc_aud:
            if REQUIRED_VOC_AUDIENCE_HEADER not in voc_aud:
                errors.append(f"01表【受众画像洞察】必须使用 v2.0 6 列 Markdown 表：{REQUIRED_VOC_AUDIENCE_HEADER}")
            elif "样本边界提示" not in voc_aud:
                errors.append("01表【受众画像洞察】末尾缺少 `🧭 **样本边界提示**`")
            else:
                aud_rows = [
                    ln.strip()
                    for ln in voc_aud.splitlines()
                    if ln.strip().startswith("|")
                    and "人群与交易角色" not in ln
                    and not _SEP_LINE_RE.match(ln.strip())
                ]
                for idx, arow in enumerate(aud_rows, 1):
                    acells = [c.strip() for c in arow.strip("|").split("|")]
                    if len(acells) != 6:
                        errors.append(f"01表【受众画像洞察】第 {idx} 行列数不等于 6（当前为 {len(acells)} 列）")
                        continue
                    if not any(r in acells[0] for r in VALID_VOC_ROLES):
                        errors.append(f"01表【受众画像洞察】第 {idx} 行第1列缺少 5 类互斥交易角色前缀")
                    if not any(a in acells[3] for a in VALID_VOC_5A):
                        errors.append(f"01表【受众画像洞察】第 {idx} 行第4列缺少 5A 认知阶段")
                    if _GENDER_SPECULATION_RE.search(acells[1]):
                        errors.append(f"01表【受众画像洞察】第 {idx} 行疑似未自述猜测性别/年龄")
            if PSEUDO_INSIGHT_RE.search(voc_aud):
                errors.append("01表【受众画像洞察】含伪洞察空话词")

        voc_pain = str(breakdown.get("voc_pain_text") or "").strip()
        if not voc_pain and stage == "voc":
            errors.append("stage=voc 缺少 voc_pain_text")
        if voc_pain:
            if REQUIRED_VOC_PAIN_HEADER not in voc_pain:
                errors.append(f"01表【痛点/痒点/爽点转化洞察（VOC）】表1必须为 v2.0 5 列表：{REQUIRED_VOC_PAIN_HEADER}")
            if REQUIRED_VOC_INSIGHT_HEADER not in voc_pain:
                errors.append(f"01表【痛点/痒点/爽点转化洞察（VOC）】底层洞察表2必须为 v2.0 4 列表：{REQUIRED_VOC_INSIGHT_HEADER}")
            if REQUIRED_VOC_PAIN_HEADER in voc_pain and REQUIRED_VOC_INSIGHT_HEADER in voc_pain:
                p1_part, p2_part = voc_pain.split(REQUIRED_VOC_INSIGHT_HEADER, 1)
                pain_rows = [
                    ln.strip()
                    for ln in p1_part.splitlines()
                    if ln.strip().startswith("|")
                    and "信号与JTBD力" not in ln
                    and not _SEP_LINE_RE.match(ln.strip())
                ]
                for idx, prow in enumerate(pain_rows, 1):
                    pcells = [c.strip() for c in prow.strip("|").split("|")]
                    if len(pcells) != 5:
                        errors.append(f"01表【痛点VOC表1】第 {idx} 行列数不等于 5（当前为 {len(pcells)} 列）")
                        continue
                    if not any(f in pcells[0] for f in VALID_JTBD_FORCES):
                        errors.append(f"01表【痛点VOC表1】第 {idx} 行第1列须使用 JTBD 四力标准前缀：{pcells[0][:24]}")
                    if not any(pr in pcells[1] for pr in VALID_VOC_PRIORITIES):
                        errors.append(f"01表【痛点VOC表1】第 {idx} 行第2列缺少优先级标签（P0 / P1 / P2）")

                ins_rows = [
                    ln.strip()
                    for ln in p2_part.splitlines()
                    if ln.strip().startswith("|") and not _SEP_LINE_RE.match(ln.strip())
                ]
                for idx, irow in enumerate(ins_rows, 1):
                    icells = [c.strip() for c in irow.strip("|").split("|")]
                    if len(icells) != 4:
                        errors.append(f"01表【底层消费洞察表2】第 {idx} 行列数不等于 4（当前为 {len(icells)} 列）")
                        continue
                    if not any(lv in icells[0] for lv in VOC_EVIDENCE_LEVELS):
                        errors.append(f"01表【底层消费洞察表2】第 {idx} 行第1列缺少证据等级（L1–L4）")
                    if "L1" in icells[0] and "待验证假设" not in icells[3]:
                        errors.append(f"01表【底层消费洞察表2】第 {idx} 行为 L1 单视频线索，第4列必须包含 `待验证假设`")
            if PSEUDO_INSIGHT_RE.search(voc_pain):
                errors.append("01表【痛点VOC洞察】含伪洞察空话词")

        fission = str(breakdown.get("pain_point_fission_text") or "").strip()
        if not fission and stage == "voc":
            errors.append("stage=voc 缺少 pain_point_fission_text")
        errors.extend(validate_fission_table(fission))
    else:
        voc_aud = ""
        voc_pain = ""
        fission = ""

    for field_label, content in (
        ("01表【骨架6段拆解】", skel),
        ("01表【核心不足与必改清单】", issues),
        ("01表【受众画像洞察】", voc_aud),
        ("01表【痛点VOC洞察】", voc_pain),
        ("01表【核心痛点多维裂变】", fission),
    ):
        if not content:
            continue
        if BANNED_PATTERN.search(content):
            hits = sorted({m.group(0) for m in BANNED_PATTERN.finditer(content)})
            errors.append(f"{field_label} 命中违禁词：{', '.join(hits)}")
        leaked = sorted({m.group(0) for m in HANDLE_RE.finditer(content) if m.group(0) != "@账号"})
        if leaked:
            errors.append(f"{field_label} 正文禁止出现 @账号 句柄：{', '.join(leaked[:5])}")
        errors.extend(check_bilingual_citations(content, field_label))

    if check_library:
        assets = breakdown.get("assets") or []
        if stage == "library" and len(assets) < 1:
            errors.append("02表爆点资产 assets 至少需包含 1 条核心资产")
        for a_idx, a in enumerate(assets, 1):
            if isinstance(a, dict):
                joined_a = " ".join(str(a.get(k) or "") for k in ("name", "original_snippet", "why_viral", "reusable_template"))
                if BANNED_PATTERN.search(joined_a):
                    errors.append(f"02表第 {a_idx} 条资产命中违禁词")
                errors.extend(check_original_foreign_translations(
                    f"02表第 {a_idx} 条资产",
                    asset_snippet=str(a.get("original_snippet") or ""),
                ))
        scripts = breakdown.get("scripts") or []
        if stage == "library" and len(scripts) < 2:
            errors.append(f"03表循证动态仿写脚本至少需包含 2 版（建议 3–9 版），当前为 {len(scripts)} 条")
        for sc_idx, sc in enumerate(scripts, 1):
            sb = str((sc or {}).get("full_storyboard") or "")
            has_new_hdr = REQUIRED_STORYBOARD_HEADER in sb
            has_legacy_hdr = LEGACY_STORYBOARD_HEADER in sb
            if not has_new_hdr and not has_legacy_hdr:
                errors.append(f"03表第 {sc_idx} 版脚本【骨架6段完整分镜脚本】表头不匹配写死规范（要求 5 列中英合并表头）")
            for st in REQUIRED_STAGES:
                if st not in sb:
                    errors.append(f"03表第 {sc_idx} 版脚本缺少段落：{st}")
            if has_new_hdr:
                for r_i, ln in enumerate(sb.splitlines(), 1):
                    ls = ln.strip()
                    if not ls.startswith("|") or _SEP_LINE_RE.match(ls) or "镜号与秒数" in ls:
                        continue
                    cols = [c.strip() for c in ls.strip("|").split("|")]
                    if len(cols) == 5:
                        vo_cell = cols[3]
                        if not re.search(r"EN[：:]", vo_cell, re.IGNORECASE) or not re.search(r"中[：:]", vo_cell):
                            errors.append(f"03表第 {sc_idx} 版脚本第 {r_i} 行中英文口播格缺少 `EN：` 或 `中：` 分行对照")
            lp_txt = str((sc or {}).get("location_and_props") or "")
            if has_new_hdr and lp_txt:
                if not re.search(r"BGM|配音|音效|声音|CapCut|商用", lp_txt, re.IGNORECASE):
                    errors.append(f"03表第 {sc_idx} 版脚本【场地机位与道具清单】缺少第 ④ 块整片 BGM 与声音设计（CapCut 商用免版权+AI配音）")
            joined_s = " ".join(str((sc or {}).get(k) or "") for k in ("title", "strategy", "hook_and_caption", "full_storyboard", "location_and_props"))
            if BANNED_PATTERN.search(joined_s):
                errors.append(f"03表第 {sc_idx} 版脚本命中违禁词")

    errors.extend(
        insight_guardrails.verify_citations_against_source(
            breakdown,
            extract_data=extract_data,
            extra_comments=extra_comments,
            stage=stage or "all",
        )
    )

    return errors


def _lark_list_all(base_token: str, table_id: str) -> List[Dict[str, Any]]:
    env = dict(os.environ, LARK_CLI_NO_PROXY="1", LARK_CLI_NO_PROXY_WARN="1", LARKSUITE_CLI_NO_UPDATE_NOTIFIER="1")
    out: List[Dict[str, Any]] = []
    offset = 0
    while True:
        res = subprocess.run(
            ["lark-cli", "base", "+record-list", "--base-token", base_token, "--table-id", table_id, "--limit", "200", "--offset", str(offset), "--as", "user", "--format", "json"],
            env=env, capture_output=True, text=True, check=True,
        )
        data = json.loads(res.stdout).get("data") or {}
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


def audit_feishu_tables(config_path: str = DEFAULT_CONFIG) -> Dict[str, Any]:
    cfg = json.load(open(config_path, "r", encoding="utf-8"))
    base = cfg["base_token"]
    tbls = cfg["tables"]
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        f01 = pool.submit(_lark_list_all, base, tbls["videos"])
        f02 = pool.submit(_lark_list_all, base, tbls["assets"])
        f03 = pool.submit(_lark_list_all, base, tbls["scripts"])
        f06 = pool.submit(_lark_list_all, base, tbls["strategies"])
        r01, r02, r03, r06 = f01.result(), f02.result(), f03.result(), f06.result()

    issues: List[Dict[str, Any]] = []
    warnings: List[Dict[str, Any]] = []

    for r in r01:
        title = str(r.get("视频编号与标题") or r["_record_id"])
        bd = {
            "short_title": title.split(" ", 1)[1] if " " in title else title,
            "summary_text": str(r.get("为什么能爆（骨肉皮×4T总评）") or ""),
            "skeleton_text": str(r.get("骨架6段拆解（优势与不足诊断）") or ""),
            "issues_text": str(r.get("核心不足与必改清单（评论洞察）") or ""),
            "comments_markdown_enriched": str(r.get("评论区高价值原声摘录") or ""),
            "voc_audience_text": str(r.get("受众画像洞察（评论与账号）") or ""),
            "voc_pain_text": str(r.get("痛点/痒点/爽点转化洞察（VOC）") or ""),
            "pain_point_fission_text": str(r.get("核心痛点多维裂变（5维10写法）") or ""),
        }
        errs = validate_breakdown_schema(bd, stage="voc")
        errs_an = validate_breakdown_schema(bd, stage="analysis")
        all_e = errs_an + errs
        if all_e:
            issues.append({"table": "01", "record": title[:48], "record_id": r["_record_id"], "errors": all_e})

    for r in r02:
        name = str(r.get("爆点名称") or r["_record_id"])
        tpl = str(r.get("长期复用模板与拍法") or "")
        snip = str(r.get("原片双语原句或镜头拆解") or "")
        why = str(r.get("为什么爆（骨肉皮/4T依据）") or "")
        e02: List[str] = []
        w02: List[str] = []
        # 复用模板中的英文直接可抄句式严禁违禁词；原声/中文分析里的说明字样降级为提示
        en_tpl_lines = "\n".join(ln for ln in tpl.splitlines() if ln.strip().upper().startswith("EN"))
        if BANNED_PATTERN.search(en_tpl_lines):
            w02.append(f"复用模板EN含敏感建议改写词: {', '.join(sorted({m.group(0) for m in BANNED_PATTERN.finditer(en_tpl_lines)}))}")
        for blk_name, txt in (("原片摘录", snip), ("为什么爆", why)):
            if BANNED_PATTERN.search(txt):
                hits = sorted({m.group(0) for m in BANNED_PATTERN.finditer(txt)})
                w02.append(f"{blk_name}原声或分析中含词汇: {', '.join(hits)}（请确保成片口播已剔除）")
        e02.extend(check_original_foreign_translations(f"02表({name[:24]})", asset_snippet=snip))
        if e02:
            issues.append({"table": "02", "record": name[:48], "record_id": r["_record_id"], "errors": e02})
        if w02:
            warnings.append({"table": "02", "record": name[:48], "record_id": r["_record_id"], "warnings": w02})

    for r in r03:
        title = str(r.get("脚本编号与标题") or r["_record_id"])
        sb = str(r.get("骨架6段完整分镜脚本") or "")
        hc = str(r.get("首帧花字与发布简介话题") or "")
        e03: List[str] = []
        w03: List[str] = []
        is_legacy_5col = "| 骨架段落 | 时长 | 景别与画面动作（摄影照拍） | 英文口播 + 中文翻译 | 烧录花字 |" in sb
        if not is_legacy_5col:
            if not any(hdr in sb for hdr in VALID_STORYBOARD_HEADERS):
                e03.append("03表分镜表头不匹配写死规范（要求 5 列中英合并表头或兼容历史 6 列表头）")
            for st in REQUIRED_STAGES:
                if st not in sb:
                    e03.append(f"03表分镜缺少段落：{st}")
        else:
            w03.append("存量早期 5 列表分镜格式（建议后续复用时按 v2.0 5 栏中英合并规范重排）")
        # 仅检查可拍口播/花字/简介的英文违禁词
        if BANNED_PATTERN.search(hc):
            e03.append(f"首帧与简介命中违禁词: {', '.join(sorted({m.group(0) for m in BANNED_PATTERN.finditer(hc)}))}")
        sb_no_zh_paren = re.sub(r"（[^）]*）", "", sb)
        if BANNED_PATTERN.search(sb_no_zh_paren):
            hits = sorted({m.group(0) for m in BANNED_PATTERN.finditer(sb_no_zh_paren)})
            if is_legacy_5col:
                w03.append(f"旧版脚本英文文案含待替换词: {', '.join(hits)}")
            else:
                e03.append(f"分镜英文文案命中违禁词: {', '.join(hits)}")
        if e03:
            issues.append({"table": "03", "record": title[:48], "record_id": r["_record_id"], "errors": e03})
        if w03:
            warnings.append({"table": "03", "record": title[:48], "record_id": r["_record_id"], "warnings": w03})

    for r in r06:
        sname = str(r.get("策略名称") or "").strip()
        if not sname:
            continue
        e06 = validate_fission_table(str(r.get("单品裂变总库(25-35条)") or ""), label="06表【单品裂变总库】", allow_product_bank=True)
        joined = " ".join(str(r.get(k) or "") for k in ("策略名称", "跨源洞察与冲突对账", "P0必改卡单汇总", "单品裂变总库(25-35条)", "对外达人Brief与禁词卡", "外部信源摘要(S2/S3/S4)"))
        if BANNED_PATTERN.search(joined):
            e06.append(f"06表命中违禁词: {', '.join(sorted({m.group(0) for m in BANNED_PATTERN.finditer(joined)}))}")
        leaked = sorted({m.group(0) for m in HANDLE_RE.finditer(joined) if m.group(0) != "@账号"})
        if leaked:
            e06.append(f"06表正文禁止出现 @账号：{', '.join(leaked[:5])}")
        if e06:
            issues.append({"table": "06", "record": sname[:48], "record_id": r["_record_id"], "errors": e06})

    return {
        "ok": len(issues) == 0,
        "counts": {"01": len(r01), "02": len(r02), "03": len(r03), "06": len(r06)},
        "failed_records": len(issues),
        "warning_records": len(warnings),
        "issues": issues,
        "warnings": warnings,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="统一 Schema 与质量门禁校验器")
    parser.add_argument("--breakdown-json", default="", help="校验本地 breakdown.json")
    parser.add_argument("--extract-json", default="", help="可选：配合 --breakdown-json 传入 extract_result.json 开启引文防幻觉校验")
    parser.add_argument("--stage", default="all", help="校验阶段 all|analysis|voc|library")
    parser.add_argument("--audit-feishu", action="store_true", help="在线全量巡检飞书 01/02/03/06 表")
    parser.add_argument("--config", default=DEFAULT_CONFIG, help="config.json 路径")
    args = parser.parse_args()

    if args.audit_feishu:
        report = audit_feishu_tables(args.config)
        print(json.dumps(report, ensure_ascii=False, indent=2))
        sys.exit(0 if report["ok"] else 1)

    if args.breakdown_json:
        bd = json.load(open(args.breakdown_json, "r", encoding="utf-8"))
        ext_data = json.load(open(args.extract_json, "r", encoding="utf-8")) if (args.extract_json and os.path.isfile(args.extract_json)) else None
        errs = validate_breakdown_schema(bd, stage=args.stage, extract_data=ext_data)
        print(json.dumps({"ok": len(errs) == 0, "errors": errs}, ensure_ascii=False, indent=2))
        sys.exit(0 if not errs else 1)

    parser.print_help()


if __name__ == "__main__":
    main()
