#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Deterministic validator for tk-voc-consumer-insight v2.0 outputs.
Validates:
- Mode A (proto-radar / feishu-dual-col) & Mode B (triangulated-bank) + legacy fallback
- 6-col Audience table (strict 5 transaction roles, 5A stage, no demographic stereotyping)
- 5-col VOC JTBD Four Forces table (Push/Pull/Proof/Anxiety/Habit + P0/P1/P2 priority)
- 4-col Underlying Consumer Insights table (L1-L4 evidence tier + pending hypothesis guard on L1)
- Bilingual quote attribution 【[N赞]:EN;ZH】 / 【[原片口播]:EN;ZH】 & zero @handle in feishu-dual-col
- Prohibited medical/absolute compliance keywords & pseudo-insight abstract buzzwords
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

BANNED_WORDS_RE = re.compile(
    r"\b(cure|cures|cured|treat|treats|heal|heals|miracle|best|painfree|pain-free|deforming|deform)\b|100%|#fyp|#viral",
    re.IGNORECASE,
)

PSEUDO_INSIGHT_WORDS = (
    "情绪价值",
    "松弛感",
    "仪式感",
    "自我重构",
    "赋能",
    "极致渴望",
    "精神疗愈",
)

AUDIENCE_HEADER_V2 = (
    "| 人群与交易角色 | 实证特征（有据才记） | 触发情境(CEP)与外显情绪 | 5A认知阶段 | 旧替代/对比方案 | 核心原声证据 |"
)
VOC_HEADER_V2 = (
    "| 信号与JTBD力 | 优先级与声量 | 核心诉求/摩擦详述 | 真实原声依据（双语/But评） | 转化触发/流失机制 |"
)
INSIGHT_HEADER_V2 = (
    "| 洞察主题与证据等级 | 矛盾行为现象（双语引文） | 关键推导（推翻浅归因） | 底层洞察结论与最小补证 |"
)

LEGACY_VOC_BUCKETS = ("🔴", "🟡", "🟢", "⚠️")
VALID_ROLES = ("自用买单者", "代买决策者", "仅使用者", "外部影响者", "围观吐槽者")
VALID_5A = ("A1", "A2", "A3", "A4", "围观未买")
VALID_PRIORITIES = ("P0", "P1", "P2")
VALID_LEVELS = ("L1", "L2", "L3", "L4")

CITATION_OPEN_RE = re.compile(r"【\[([^\]]*)\]([^】]*)】")
VALID_CITATION_RE = re.compile(r"^(?:\d+赞|原片口播|原片评论|实测)$")
HANDLE_RE = re.compile(r"@[A-Za-z0-9._-]+")


def _split_md_row(line: str) -> list[str]:
    return [c.strip() for c in line.strip("|").split("|")]


def check_bilingual_citations(cleaned: str) -> tuple[list[str], int]:
    """Validate 【[N赞]:EN;ZH】 and 【[原片口播]:EN;ZH】 formatting."""
    errs: list[str] = []
    count = 0
    for m in CITATION_OPEN_RE.finditer(cleaned):
        tag = m.group(1).strip()
        body = m.group(2).strip()
        if not body.startswith((":", "：")):
            errs.append(f"引文缺少英文冒号 ':'：{m.group(0)[:55]}")
            continue
        payload = body[1:].strip()
        sep = ";" if ";" in payload else ("；" if "；" in payload else None)
        if not sep:
            errs.append(f"引文缺少中英文分号 ';'：{m.group(0)[:55]}")
            continue
        en_part, zh_part = payload.split(sep, 1)
        if not en_part.strip() or not zh_part.strip():
            errs.append(f"引文英文或中文翻译为空：{m.group(0)[:55]}")
            continue
        if not VALID_CITATION_RE.match(tag) and "赞" not in tag and "口播" not in tag:
            errs.append(f"引文标签须为 [N赞] 或 [原片口播]，当前为 [{tag}]")
            continue
        count += 1
    return errs, count


def _parse_table_after_header(lines: list[str], header: str) -> tuple[bool, list[list[str]], list[str]]:
    """Find table rows immediately following exact header line."""
    errs: list[str] = []
    expected_cols = len(_split_md_row(header))
    for i, ln in enumerate(lines):
        if ln.strip() == header:
            rows: list[list[str]] = []
            for j in range(i + 1, len(lines)):
                cur = lines[j].strip()
                if not cur.startswith("|"):
                    if not cur:
                        break
                    continue
                if re.match(r"^\|\s*[-:|\s]+$", cur):
                    continue
                cells = _split_md_row(cur)
                if len(cells) != expected_cols:
                    errs.append(
                        f"表格 '{header[:20]}...' 第 {len(rows) + 1} 数据行列数为 {len(cells)}，期望 {expected_cols} 列"
                    )
                else:
                    rows.append(cells)
            return True, rows, errs
    return False, [], errs


def validate_voc_text(
    text: str,
    mode: str = "auto",
    allow_handles: bool | None = None,
    legacy: bool = False,
) -> dict:
    """Validate v2.0 (6+5+4 col) or legacy VOC insight output."""
    errors: list[str] = []
    warnings: list[str] = []
    cleaned = (text or "").strip()

    if not cleaned:
        return {
            "ok": False,
            "mode": mode,
            "legacy": legacy,
            "errors": ["输入内容为空"],
            "warnings": [],
        }

    # 1. Banned compliance terms
    banned_hits = sorted({m.group(0) for m in BANNED_WORDS_RE.finditer(cleaned)})
    if banned_hits:
        errors.append(f"命中跨境违禁/医疗绝对化词: {', '.join(banned_hits)}")

    # 2. Pseudo-insight buzzwords (warning)
    hit_buzz = [w for w in PSEUDO_INSIGHT_WORDS if w in cleaned]
    if hit_buzz:
        warnings.append(f"检测到抽象空话，建议改为具体动作/处境/取舍: {', '.join(hit_buzz)}")

    # 3. Legacy check path
    if legacy:
        if "【汇总：" not in cleaned:
            errors.append("缺少首行统计标识【汇总：...】")
        if not any(kw in cleaned for kw in ("真实使用者", "买单决策者", "围观吐槽者", "角色边界")):
            errors.append("缺少角色边界识别")
        if "🧭" not in cleaned and "样本边界" not in cleaned:
            errors.append("缺少样本边界提示（🧭 样本边界提示）")
        missing_buckets = [b for b in LEGACY_VOC_BUCKETS if b not in cleaned]
        if missing_buckets:
            errors.append(f"缺少 VOC 转化模块标记: {' '.join(missing_buckets)}")
        if "💡" not in cleaned and "底层消费洞察" not in cleaned:
            errors.append("缺少【💡 底层消费洞察】穿透层")
        return {
            "ok": len(errors) == 0,
            "mode": mode,
            "legacy": True,
            "errors": errors,
            "warnings": warnings,
        }

    # Auto-detect mode
    detected_mode = mode
    if mode == "auto":
        if "跨信源冲突对账" in cleaned or "S2" in cleaned and "S3" in cleaned and "S5" in cleaned:
            detected_mode = "triangulated-bank"
        elif AUDIENCE_HEADER_V2 in cleaned or VOC_HEADER_V2 in cleaned:
            detected_mode = "feishu-dual-col"
        else:
            detected_mode = "proto-radar"

    if allow_handles is None:
        allow_handles = detected_mode != "feishu-dual-col"

    # 4. Handle leak check in Feishu mode
    if not allow_handles:
        leaked = sorted({m.group(0) for m in HANDLE_RE.finditer(cleaned) if m.group(0) != "@账号"})
        if leaked:
            errors.append(
                f"检测到未脱敏 @账号 句柄（feishu-dual-col 模式须省略 @账号，仅保留于原声总表）: {', '.join(leaked[:6])}"
            )

    # 5. Summary & boundary markers
    has_aud = AUDIENCE_HEADER_V2 in cleaned or "受众画像" in cleaned or "人群与交易角色" in cleaned
    has_voc = VOC_HEADER_V2 in cleaned or "痛点" in cleaned or "信号与JTBD力" in cleaned

    if "【汇总：" not in cleaned:
        errors.append("缺少顶部【汇总：...】统计行")

    lines = cleaned.splitlines()

    if has_aud:
        found_aud, aud_rows, aud_col_errs = _parse_table_after_header(lines, AUDIENCE_HEADER_V2)
        errors.extend(aud_col_errs)
        if not found_aud:
            errors.append(f"受众画像表缺少 v2.0 标准 6 列表头: {AUDIENCE_HEADER_V2}")
        else:
            if not aud_rows:
                errors.append("受众画像 6 列表数据行为空")
            for idx, cells in enumerate(aud_rows, 1):
                if not any(r in cells[0] for r in VALID_ROLES):
                    errors.append(
                        f"受众画像第 {idx} 行角色 '{cells[0][:24]}' 未使用标准 5 角色枚举（{'/'.join(VALID_ROLES)}）"
                    )
                if not any(st in cells[3] for st in VALID_5A):
                    errors.append(
                        f"受众画像第 {idx} 行第 4 列 '{cells[3][:20]}' 缺少 5A 阶段标识（A1/A2/A3/A4/围观未买）"
                    )
                if "[实证]" not in cells[4] and "未提及" not in cells[4]:
                    warnings.append(
                        f"受众画像第 {idx} 行第 5 列（旧替代方案）建议明确标注 '[实证]' 或 '原声未提及'"
                    )
        if "🧭" not in cleaned and "样本边界" not in cleaned:
            errors.append("受众画像末尾缺少 `🧭 样本边界提示`")

    if has_voc:
        found_voc, voc_rows, voc_col_errs = _parse_table_after_header(lines, VOC_HEADER_V2)
        errors.extend(voc_col_errs)
        if not found_voc:
            errors.append(f"VOC 转化表缺少 v2.0 标准 5 列表头: {VOC_HEADER_V2}")
        else:
            missing_buckets = [b for b in LEGACY_VOC_BUCKETS if b not in cleaned]
            if missing_buckets:
                errors.append(f"缺少 VOC 四色力标识: {' '.join(missing_buckets)}")
            for idx, cells in enumerate(voc_rows, 1):
                if not any(p in cells[1] for p in VALID_PRIORITIES):
                    errors.append(
                        f"VOC 表第 {idx} 行第 2 列缺少优先级标识（P0/P1/P2）"
                    )

        found_ins, ins_rows, ins_col_errs = _parse_table_after_header(lines, INSIGHT_HEADER_V2)
        errors.extend(ins_col_errs)
        if "💡" not in cleaned or not found_ins:
            errors.append(f"缺少 `💡 底层消费洞察` 或 v2.0 标准 4 列表头: {INSIGHT_HEADER_V2}")
        elif ins_rows:
            for idx, cells in enumerate(ins_rows, 1):
                if not any(lv in cells[0] for lv in VALID_LEVELS):
                    errors.append(f"底层洞察第 {idx} 行第 1 列缺少证据等级（L1/L2/L3/L4）")
                if "L1" in cells[0] and "待验证假设" not in cells[3]:
                    errors.append(f"底层洞察第 {idx} 行标为 L1 单视频线索，第 4 列必须显式包含 `待验证假设`")

    if detected_mode == "triangulated-bank":
        if "跨信源冲突对账" not in cleaned:
            errors.append("模式 B（triangulated-bank）必须包含「⚖️ 跨信源冲突对账」表")

    # 6. Bilingual citations check
    cite_errs, cite_cnt = check_bilingual_citations(cleaned)
    errors.extend(cite_errs)
    if cite_cnt == 0:
        warnings.append("未检测到 【[N赞]:英文...;中文...】 双语引文，请核实是否按要求附原声双语")

    return {
        "ok": len(errors) == 0,
        "mode": detected_mode,
        "legacy": False,
        "errors": errors,
        "warnings": warnings,
        "stats": {
            "char_count": len(cleaned),
            "bilingual_citations": cite_cnt,
            "has_but_hybrid_marker": "But混合评" in cleaned,
            "mentions_hypothesis_guard": "待验证假设" in cleaned,
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate tk-voc-consumer-insight v2.0 output.")
    parser.add_argument("--input", "-i", default="-", help="Markdown/text file path or '-' for stdin")
    parser.add_argument(
        "--mode",
        choices=["auto", "proto-radar", "triangulated-bank", "feishu-dual-col"],
        default="auto",
        help="Validation mode",
    )
    parser.add_argument("--allow-handles", action="store_true", help="Allow @handle strings")
    parser.add_argument("--legacy", action="store_true", help="Validate against v1.x schema")
    args = parser.parse_args()

    raw = sys.stdin.read() if args.input == "-" else Path(args.input).read_text(encoding="utf-8")
    result = validate_voc_text(
        raw,
        mode=args.mode,
        allow_handles=True if args.allow_handles else None,
        legacy=args.legacy,
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))
    sys.exit(0 if result["ok"] else 1)


if __name__ == "__main__":
    main()
