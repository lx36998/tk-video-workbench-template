#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Deterministic validator for tk-painpoint-fission v2.0 outputs.
Validates:
- 6 Conversion Drivers (购买驱动轴)
- 7 Content Formats (内容载体, 6 video + 1 carousel) x 6 Visual Hooks (视觉锤)
- Evidence-tiered dynamic row bounds & stop-on-exhaustion discipline
- Acquisition / Trust / Conversion funnel balance
- Bilingual quote attribution 【[N赞]:EN;ZH】 / 【[原片口播]:EN;ZH】 & zero @handle leak
- Prohibited medical/absolute compliance keywords & near-duplicate hooks
"""

import argparse
import json
import re
import sys
from pathlib import Path

BANNED_WORDS_RE = re.compile(
    r"\b(cure|cures|cured|treat|treats|heal|heals|miracle|best|painfree|pain-free|deforming|deform)\b|100%|#fyp|#viral",
    re.IGNORECASE,
)

REQUIRED_HEADER = (
    "| 编号与维度 | 转化阶段 | 裂变切入角度（中英双语开场钩子） | 对应解决的心理卡点 | 实拍切角与素材提示 |"
)

SIX_DRIVERS = ("痛点直击", "人群场景", "机制效果", "新奇反差", "情绪向往", "信任促单")
LEGACY_FIVE_DIMS = ("人群阶段", "真实场景", "常见误区", "方法策略", "案例复盘")
VALID_STAGES = {"获客", "建信", "转化"}

SEVEN_FORMATS = (
    "产品展演",
    "情景实操",
    "评图拆解",
    "真人口播",
    "实景幕后",
    "剧情访谈",
    "图文轮播",
)

SIX_HOOKS = (
    "痛点特写",
    "对比实测",
    "极限拆测",
    "质感堆叠",
    "反常奇观",
    "情绪吸睛",
)

LEGACY_SIX_PERSPECTIVES = (
    "不露脸POV",
    "真人口播反转",
    "双物对比实测",
    "评论翻牌答疑",
    "场景沉浸跟拍",
    "微距拆解实测",
)

TIER_RANGES = {
    "small": (8, 10),
    "medium": (12, 15),
    "rich": (15, 20),
    "product-bank": (25, 35),
    "auto": (8, 60),
}

CARRIER_HOOK_RE = re.compile(r"【载体[：:]\s*([^｜|】]+?)\s*[｜|]\s*视觉锤[：:]\s*([^】]+?)】")
CITATION_OPEN_RE = re.compile(r"【\[([^\]]*)\]([^】]*)】")
VALID_CITATION_RE = re.compile(r"^(?:\d+赞|原片口播|原片评论|实测)$")
HANDLE_RE = re.compile(r"@[A-Za-z0-9._-]+")


def normalize_hook(text: str) -> str:
    return re.sub(r"[\W_]+", "", text.lower())


def check_bilingual_citations(cleaned: str) -> tuple[list[str], int]:
    """Verify bracketed bilingual citations use 【[N赞]:英文...;中文...】 cleanly."""
    errs: list[str] = []
    valid_count = 0
    for m in CITATION_OPEN_RE.finditer(cleaned):
        tag = m.group(1).strip()
        body = m.group(2).strip()
        if not body.startswith((":", "：")):
            errs.append(f"引文格式错误，方括号后必须紧跟英文冒号 ':'：{m.group(0)[:50]}")
            continue
        payload = body[1:].strip()
        sep = ";" if ";" in payload else ("；" if "；" in payload else None)
        if not sep:
            errs.append(f"引文缺少中英文分号分隔符 ';'：{m.group(0)[:60]}")
            continue
        en_part, zh_part = payload.split(sep, 1)
        if not en_part.strip() or not zh_part.strip():
            errs.append(f"引文英文或中文翻译部分为空：{m.group(0)[:60]}")
            continue
        if not VALID_CITATION_RE.match(tag) and "赞" not in tag and "口播" not in tag:
            errs.append(f"引文标签建议为 [N赞] 或 [原片口播]，当前为 [{tag}]")
            continue
        valid_count += 1
    return errs, valid_count


def validate_fission_text(
    text: str,
    tier: str = "auto",
    expect_count: int = 0,
    require_tags: bool = True,
    allow_handles: bool = False,
    legacy: bool = False,
) -> dict:
    """Validate structured pain-point fission markdown table."""
    errors: list[str] = []
    warnings: list[str] = []
    cleaned = (text or "").strip()

    if not cleaned:
        return {
            "ok": False,
            "tier": tier,
            "legacy": legacy,
            "errors": ["输入内容为空"],
            "warnings": [],
        }

    # 1. Banned compliance terms
    banned_hits = sorted({m.group(0) for m in BANNED_WORDS_RE.finditer(cleaned)})
    if banned_hits:
        errors.append(f"命中跨境违禁/医疗绝对化词: {', '.join(banned_hits)}")

    # 2. Required lock lines
    if "【锁定核心母痛点" not in cleaned:
        errors.append("缺少顶部行：【锁定核心母痛点/核心爆点】...")
    if "【同题边界" not in cleaned:
        errors.append("缺少边界说明行：【同题边界与配比】...")

    # 3. Header check
    if REQUIRED_HEADER not in cleaned:
        errors.append(f"未检测到写死 5 列表头: {REQUIRED_HEADER}")

    # 4. Zero @handle leak check (unless legacy or explicitly allowed)
    if not allow_handles and not legacy:
        leaked_handles = sorted({m.group(0) for m in HANDLE_RE.finditer(cleaned) if m.group(0) != "@账号"})
        if leaked_handles:
            errors.append(f"检测到未脱敏 @账号句柄（分析列须省略 @账号，仅保留于原声总表）: {', '.join(leaked_handles[:8])}")

    # 5. Parse rows
    pipe_lines = [ln.strip() for ln in cleaned.splitlines() if ln.strip().startswith("|")]
    data_rows = [
        ln
        for ln in pipe_lines
        if "编号与维度" not in ln and not re.match(r"^\|\s*-{2,}", ln)
    ]

    row_count = len(data_rows)
    if expect_count > 0:
        if row_count != expect_count:
            errors.append(f"期望 {expect_count} 条裂变切角行，实际解析到 {row_count} 条")
    elif tier in TIER_RANGES:
        lo, hi = TIER_RANGES[tier]
        if not (lo <= row_count <= hi):
            errors.append(
                f"档位 '{tier}' 建议产出 {lo}–{hi} 条真实切角（含停机线），实际为 {row_count} 条"
            )

    active_dims = LEGACY_FIVE_DIMS if legacy else SIX_DRIVERS
    dim_counts = {d: 0 for d in active_dims}
    stage_counts = {s: 0 for s in VALID_STAGES}
    format_counts = {f: 0 for f in (LEGACY_SIX_PERSPECTIVES if legacy else SEVEN_FORMATS)}
    hook_counts = {h: 0 for h in SIX_HOOKS}
    missing_tag_rows = []
    invalid_tag_rows = []
    seen_hooks = {}

    for idx, row in enumerate(data_rows, 1):
        cells = [c.strip() for c in row.strip("|").split("|")]
        if len(cells) != 5:
            errors.append(f"第 {idx} 行列数不等于 5（当前为 {len(cells)} 列）")
            continue

        col_dim, col_stage, col_hook, col_friction, col_shoot = cells

        matched_dim = next((d for d in active_dims if d in col_dim), None)
        if not matched_dim:
            label = "五大标准维度" if legacy else "六大购买驱动轴"
            errors.append(f"第 {idx} 行第1列 '{col_dim}' 未归入{label}")
        else:
            dim_counts[matched_dim] += 1

        if col_stage not in VALID_STAGES:
            errors.append(f"第 {idx} 行转化阶段 '{col_stage}' 非法，仅允许 获客 / 建信 / 转化")
        else:
            stage_counts[col_stage] += 1

        if not col_hook or not col_friction or not col_shoot:
            errors.append(f"第 {idx} 行存在空白单元格")

        if legacy:
            matched_persp = next(
                (p for p in LEGACY_SIX_PERSPECTIVES if f"【拍摄视角：{p}】" in col_shoot or f"【拍摄视角:{p}】" in col_shoot),
                None,
            )
            if matched_persp:
                format_counts[matched_persp] += 1
            else:
                missing_tag_rows.append(idx)
        else:
            m_tag = CARRIER_HOOK_RE.search(col_shoot)
            if not m_tag:
                missing_tag_rows.append(idx)
            else:
                fmt = m_tag.group(1).strip()
                vhook = m_tag.group(2).strip()
                bad_parts = []
                if fmt not in SEVEN_FORMATS:
                    bad_parts.append(f"未知载体 '{fmt}'")
                else:
                    format_counts[fmt] += 1
                if vhook not in SIX_HOOKS:
                    bad_parts.append(f"未知视觉锤 '{vhook}'")
                else:
                    hook_counts[vhook] += 1
                if bad_parts:
                    invalid_tag_rows.append(f"第{idx}行({', '.join(bad_parts)})")

        norm = normalize_hook(col_hook)
        if norm and norm in seen_hooks:
            errors.append(f"第 {idx} 行与第 {seen_hooks[norm]} 行切入角度完全重复")
        elif norm:
            seen_hooks[norm] = idx

    missing_dims = [d for d, cnt in dim_counts.items() if cnt == 0]
    if missing_dims:
        errors.append(f"缺少覆盖维度: {', '.join(missing_dims)}")

    if require_tags and missing_tag_rows:
        if legacy:
            errors.append(
                f"第 {', '.join(map(str, missing_tag_rows))} 行第5列缺少 `【拍摄视角：<视角名>】`"
            )
        else:
            errors.append(
                f"第 {', '.join(map(str, missing_tag_rows))} 行第5列缺少标准前缀 `【载体：<7载之一>｜视觉锤：<6锤之一>】`"
            )
    if invalid_tag_rows:
        errors.append(f"第5列标签枚举不合规: {'; '.join(invalid_tag_rows)}")

    used_formats = [f for f, c in format_counts.items() if c > 0]
    used_hooks = [h for h, c in hook_counts.items() if c > 0]
    if require_tags and row_count >= 8:
        if not legacy and len(used_formats) < 4:
            warnings.append(
                f"当前仅覆盖 {len(used_formats)} 种内容载体（{', '.join(used_formats)}），建议至少混搭 4 种以上提升算法多样性"
            )
        elif legacy and len(used_formats) < 3:
            warnings.append(f"当前仅覆盖 {len(used_formats)} 种视角，建议至少 3 种以上")
        if not legacy and len(used_hooks) < 3:
            warnings.append(
                f"当前仅覆盖 {len(used_hooks)} 类视觉锤（{', '.join(used_hooks)}），建议至少覆盖 3 类以上"
            )

    # 6. Funnel balance check
    if row_count == 10 and expect_count in (0, 10):
        if (
            stage_counts["获客"] != 4
            or stage_counts["建信"] != 3
            or stage_counts["转化"] != 3
        ):
            errors.append(
                f"10写法基准漏斗配比须为 4获客 / 3建信 / 3转化，当前为 "
                f"{stage_counts['获客']}获客 / {stage_counts['建信']}建信 / {stage_counts['转化']}转化"
            )
    elif row_count > 0:
        for st_name in VALID_STAGES:
            if stage_counts[st_name] == 0:
                errors.append(f"漏斗阶段缺少 '{st_name}' 覆盖（须覆盖获客/建信/转化三阶段）")
        acq_ratio = stage_counts["获客"] / row_count
        if not (0.28 <= acq_ratio <= 0.58):
            warnings.append(
                f"获客占比 {acq_ratio:.0%} 偏离建议区间（约 35%–50%），可检查前3秒拉新分配"
            )

    # 7. Bilingual citation format check
    cite_errs, cite_count = ([], 0) if legacy else check_bilingual_citations(cleaned)
    errors.extend(cite_errs)
    if not legacy and cite_count == 0 and "【待补" not in cleaned:
        warnings.append("未检测到 【[N赞]:英文...;中文...】 双语引文，请核实原文评价/口播依据是否已标注双语")

    return {
        "ok": len(errors) == 0,
        "tier": tier,
        "legacy": legacy,
        "errors": errors,
        "warnings": warnings,
        "stats": {
            "row_count": row_count,
            "dimensions": dim_counts,
            "stages": stage_counts,
            "formats": {k: v for k, v in format_counts.items() if v > 0},
            "visual_hooks": {k: v for k, v in hook_counts.items() if v > 0},
            "bilingual_citations": cite_count,
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate tk-painpoint-fission v2.0 output.")
    parser.add_argument("--input", "-i", default="-", help="Markdown file path or '-' for stdin")
    parser.add_argument(
        "--tier",
        choices=["auto", "small", "medium", "rich", "product-bank", "custom"],
        default="auto",
        help="Evidence tier: small(8-10), medium(12-15), rich(15-20), product-bank(25-35), auto(8-60)",
    )
    parser.add_argument(
        "--expect-count",
        type=int,
        default=0,
        help="Exact expected row count (0 uses tier range bounds)",
    )
    parser.add_argument(
        "--no-require-perspectives",
        action="store_true",
        help="Skip format/visual-hook prefix enforcement",
    )
    parser.add_argument(
        "--allow-handles",
        action="store_true",
        help="Allow raw @handle strings inside fission text",
    )
    parser.add_argument(
        "--legacy",
        action="store_true",
        help="Validate against v1.x 5-dimension x 6-perspective schema",
    )
    args = parser.parse_args()

    if args.input == "-":
        raw = sys.stdin.read()
    else:
        raw = Path(args.input).read_text(encoding="utf-8")

    result = validate_fission_text(
        raw,
        tier=args.tier,
        expect_count=args.expect_count,
        require_tags=not args.no_require_perspectives,
        allow_handles=args.allow_handles,
        legacy=args.legacy,
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))
    sys.exit(0 if result["ok"] else 1)


if __name__ == "__main__":
    main()
