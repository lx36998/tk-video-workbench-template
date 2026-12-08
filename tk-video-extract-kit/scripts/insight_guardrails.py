#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""共享消费洞察防幻觉护栏与结构化证据预处理器（Single Source of Truth）。

供 `unified_validator.py`、`parallel_breakdown_workflow.py` 与 `ai_analyzer.py` 共用：
1. 将实采评论/回复/外部评价标准化为带唯一索引 `[C01]`..`[C80]` 的证据包，自动标记 `[But混合评]` 与核心矛盾对；
2. 提供受众、底层洞察与三维裂变的正反强对比 Few-Shot 标杆；
3. 对生成内容中的双语引文执行归一化子串 + 相似度核验，拦截编造原声、篡改句子、虚报赞数与超长英文口播；
4. 生成字段级精准靶向修复提示词。
"""

from __future__ import annotations

import difflib
import re
from typing import Any, Dict, List, Optional, Tuple

_BUT_MIXED_RE = re.compile(
    r"\b(but|however|though|although|except|downside|only issue|wish)\b|但是|不过|就是|可惜|唯独|唯一缺点",
    re.IGNORECASE,
)

_POS_RE = re.compile(
    r"\b(love|great|amazing|comfortable|comfy|perfect|obsessed|recommend|saved|worth|good|nice|awesome|pairs)\b|"
    r"超爱|舒服|好用|推荐|回购|真香|满意",
    re.IGNORECASE,
)
_NEG_RE = re.compile(
    r"\b(hurt|pain|sore|blister|rub|narrow|tight|ugly|return|squeeze|slip|heavy|hard|not for|don'?t|won'?t|bad|cheap|broke|smell|weird)\b|"
    r"磨脚|疼|痛|挤脚|难看|丑|退货|硬|窄|差评|不舒服|不行",
    re.IGNORECASE,
)
_Q_RE = re.compile(
    r"\?|\b(size|sizing|half size|wide|arch|support|wash|rain|waterproof|link|price|where|how long|fit)\b|"
    r"尺码|半码|偏码|足弓|支撑|怎么买|哪里买|多少钱|防水|耐用",
    re.IGNORECASE,
)

_CITATION_RE = re.compile(r"【\[([^\]]+)\]:([^;】\n]+);([^】\n]*)】")
_SEP_ROW_RE = re.compile(r"^\|\s*[-:|\s]+$")
_EN_WORD_RE = re.compile(r"[A-Za-z]+(?:'[A-Za-z]+)?")

AUDIENCE_CONTRAST_FEWSHOT = """【正反标杆对照（受众画像 6 列，必须照优改写）】：
- ❌ 错例（脑补年龄性别+花哨角色+缺CEP）：`1. 25-35岁精致职场宝妈<br>角色：一线职业同侪验证者`｜`女性、中年，注重养生`｜`平时爱逛街`（错因：原声未自述年龄性别却硬猜“女性/25-35岁”；自创非标准角色；无具体触发情境）
- ✅ 正例（零脑补+互斥5角色+具体CEP）：`**1. 久站医疗/服务业实穿人群**<br>角色：自用买单者`｜`职业特征：自述护士(nurse)需应对12h轮班；<br>性别/年龄：未自述（不推测）`｜`CEP：医院12h连续站立换班，对比前掌发烧疲劳与日常短途跑腿；<br>情绪：务实克制+轻微疲惫`｜`A4 已购分化`｜`原声未提及（待补采 S2/S4）`｜`独立2条 / 累计15赞<br>• **[But混合评]** 【[15赞]:Not for 12 hours!!! I'm a nurse... But to run errands, I love them;穿12小时不行！我是护士穿久了脚背疼，但日常跑腿超爱】`"""

INSIGHT_CONTRAST_FEWSHOT = """【正反标杆对照（底层消费洞察 4 列，必须推翻浅归因）】：
- ❌ 错例（同义复述+伪洞察空话）：主题 `追求舒适`｜现象 `很多人评论喜欢很舒服`｜推导 `说明大家都很在意舒适体验和情绪价值`｜结论 `消费者渴望高舒适与松弛感。`（错因：完全没有矛盾对比，把现象换个词再说一遍，堆砌“情绪价值/松弛感”空话）
- ✅ 正例（真矛盾→推翻表面归因→可落地结论+补证）：主题 `长短班分化下的缓震预期错配<br>等级：L1 单视频线索`｜现象 `同一批已购用户日常跑腿给满分，却在医院12小时连续站班场景叫苦；<br>• **[But混合评]** 【[15赞]:Not for 12 hours!!! I'm a nurse and they had my back and feet on fire. But to run errands, I love them;穿12小时不行！我是护士穿久了背和脚烧得疼，但日常跑腿超爱】`｜推导 `表面看似乎是“产品支撑不够好”，实则推翻“全天久站万能鞋”错误卖法：超薄零落差结构本就适合日常步态训练而非水泥地12h无间断站桩，越夸“12h神鞋”退货率越高。`｜`【结论】不能主打12小时轮班全天久站，应聚焦宽脚趾日常通勤与下班换鞋。<br>【跨片印证/差异】L1 单视频首次捕捉到护士人群时长临界点。<br>【待验证假设 / 最小补证】待验证假设：12h久站抱怨是否高于3小时通勤；去 S2 亚马逊2–3星中评核查“hospital/nurse/concrete”退货占比。`"""

FISSION_CONTRAST_FEWSHOT = """【正反标杆对照（6驱×7载×6锤三维裂变，严禁同义词换皮凑数）】：
- ❌ 错例：`痛点直击-1`｜`获客`｜`这款鞋真的很宽很舒服`｜`解决脚疼问题`｜`展示鞋子很软`（错因：缺中英双语钩子、无引文依据、缺 `【载体：...｜视觉锤：...】` 前缀、没有可拍机位动作）
- ✅ 正例：`1. 痛点直击`｜`获客`｜`EN：Stop squeezing your toes into narrow shoes.<br>中：别再把脚趾硬塞进窄鞋头里了`｜`消除宽脚被挤压焦虑 【[15赞]:But to run errands, I love them;但日常跑腿超爱】`｜`【载体：情景实操｜视觉锤：对比实测】<br>机位：地面俯拍脚趾舒展对比；第1–3秒将原鞋鞋垫踩在脚底溢出对比宽楦空间，第4秒无缝一脚蹬穿入。`"""


def _norm_text(s: str) -> str:
    lowered = str(s or "").lower()
    # 去掉所有空白与标点符号，仅保留字母数字汉字及带音标拉丁字母
    return re.sub(r"[^a-z0-9\u00c0-\u024f\u4e00-\u9fff]+", "", lowered)


def _norm_words(s: str) -> List[str]:
    return re.findall(r"[a-z0-9\u00c0-\u024f]+|[\u4e00-\u9fff]", str(s or "").lower())


def _split_comment_items_from_markdown(md: str) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    if not md:
        return items
    for raw_ln in md.splitlines():
        ln = raw_ln.strip()
        if ln.startswith("|") and not _SEP_ROW_RE.match(ln) and "点赞" not in ln:
            cells = [c.strip() for c in ln.strip("|").split("|")]
            if len(cells) >= 3:
                likes_m = re.search(r"(\d+)", cells[0].replace(",", ""))
                likes = int(likes_m.group(1)) if likes_m else 0
                speaker = cells[1]
                text = cells[2]
                if text:
                    items.append({"likes": likes, "speaker": speaker, "text": text, "source": "S1_md"})
        else:
            m = re.match(r"^[-*]\s*\[(\d+)\s*赞\s*\]\s*(@[^:：]+)?[：:]\s*(.+)$", ln)
            if m:
                items.append({
                    "likes": int(m.group(1)),
                    "speaker": (m.group(2) or "anonymous").strip(),
                    "text": m.group(3).strip(),
                    "source": "S1_md",
                })
    return items


def build_structured_evidence_pack(
    extract_data: Dict[str, Any],
    extra_comments: str = "",
) -> Dict[str, Any]:
    """将实采评论、回复、外部评价整理为带 `[Cxx]` 索引、But 混合评与矛盾冲突对的证据包。"""
    raw_items: List[Dict[str, Any]] = []
    cs = (extract_data or {}).get("comments_summary") or {}
    clist = cs.get("comments") or []

    for c in clist:
        if not isinstance(c, dict):
            continue
        txt = str(c.get("text") or "").replace("\n", " ").strip()
        if not txt:
            continue
        raw_items.append({
            "likes": int(c.get("likes") or 0),
            "speaker": str(c.get("username") or "anonymous"),
            "text": txt,
            "source": "S1_top",
        })
        for r in c.get("replies") or []:
            if not isinstance(r, dict):
                continue
            rtxt = str(r.get("text") or "").replace("\n", " ").strip()
            if not rtxt:
                continue
            raw_items.append({
                "likes": int(r.get("likes") or 0),
                "speaker": str(r.get("username") or "anonymous"),
                "text": rtxt,
                "source": "S1_reply",
            })

    if not raw_items:
        raw_items.extend(_split_comment_items_from_markdown(str((extract_data or {}).get("comments_markdown") or "")))

    if extra_comments:
        for line in str(extra_comments).splitlines():
            s = line.strip()
            if not s or s.startswith("【"):
                continue
            likes_m = re.search(r"(\d+)\s*赞", s)
            likes = int(likes_m.group(1)) if likes_m else 0
            cleaned = re.sub(r"^[-*•]\s*", "", s)
            cleaned = re.sub(r"^(\[[^\]]+\]\s*)+", "", cleaned).strip()
            speaker_m = re.match(r"^(@[A-Za-z0-9._-]+)\s*[:：]\s*(.+)$", cleaned)
            speaker = "external"
            if speaker_m:
                speaker = speaker_m.group(1)
                cleaned = speaker_m.group(2).strip()
            if cleaned:
                raw_items.append({
                    "likes": likes,
                    "speaker": speaker,
                    "text": cleaned,
                    "source": "S2_S4_extra",
                })

    # 去重并按赞数降序分配 C01..C80
    seen_norm = set()
    deduped: List[Dict[str, Any]] = []
    for it in sorted(raw_items, key=lambda x: x["likes"], reverse=True):
        nt = _norm_text(it["text"])
        if not nt or nt in seen_norm:
            continue
        seen_norm.add(nt)
        deduped.append(it)

    items: List[Dict[str, Any]] = []
    but_mixed: List[Dict[str, Any]] = []
    positives: List[Dict[str, Any]] = []
    negatives: List[Dict[str, Any]] = []
    questions: List[Dict[str, Any]] = []

    for idx, it in enumerate(deduped[:80], 1):
        cid = f"C{idx:02d}"
        txt = it["text"]
        is_but = bool(_BUT_MIXED_RE.search(txt))
        is_pos = bool(_POS_RE.search(txt))
        is_neg = bool(_NEG_RE.search(txt))
        is_q = bool(_Q_RE.search(txt))
        tags: List[str] = []
        if is_but:
            tags.append("But混合评")
        if is_neg:
            tags.append("痛点/质疑")
        if is_pos:
            tags.append("正向反馈")
        if is_q:
            tags.append("决策追问")
        entry = {
            **it,
            "cid": cid,
            "norm": _norm_text(txt),
            "words": _norm_words(txt),
            "is_but_mixed": is_but,
            "tags": tags or ["一般反馈"],
        }
        items.append(entry)
        if is_but:
            but_mixed.append(entry)
        if is_neg:
            negatives.append(entry)
        if is_pos and not is_neg:
            positives.append(entry)
        if is_q:
            questions.append(entry)

    # 构建口播 + 简介 + OCR 证据文本
    tr = (extract_data or {}).get("transcript") or {}
    tr_lines: List[str] = []
    if isinstance(tr, dict) and tr.get("ok"):
        for seg in tr.get("segments") or []:
            st = str(seg.get("text") or "").strip()
            if st:
                tr_lines.append(f"- {seg.get('start', 0)}–{seg.get('end', 0)}s: {st}")
        if not tr_lines and tr.get("full_text"):
            tr_lines.append(str(tr.get("full_text")))
    caption = str((extract_data or {}).get("caption_and_hashtags") or "").strip()
    ocr = str((extract_data or {}).get("on_screen_ocr_summary") or "").strip()

    source_transcript_parts = []
    if tr_lines:
        source_transcript_parts.append("【口播逐字稿】\n" + "\n".join(tr_lines))
    if caption:
        source_transcript_parts.append("【原片简介与标签】\n" + caption)
    if ocr:
        source_transcript_parts.append("【屏幕花字 OCR】\n" + ocr)
    source_transcript_text = "\n\n".join(source_transcript_parts)

    # 自动生成矛盾冲突对（供强/弱模型快速锚定矛盾现象）
    contradiction_lines: List[str] = []
    if but_mixed:
        for b in but_mixed[:3]:
            contradiction_lines.append(
                f"- 【转折冲突（高价值 [But混合评]）】[{b['cid']}｜{b['likes']}赞] {b['text']}"
            )
    if positives and negatives:
        contradiction_lines.append(
            f"- 【正向预期 vs 负向摩擦】好评代表 [{positives[0]['cid']}｜{positives[0]['likes']}赞]: {positives[0]['text']}  ⇄  "
            f"差评/疑虑 [{negatives[0]['cid']}｜{negatives[0]['likes']}赞]: {negatives[0]['text']}"
        )
    if tr_lines and negatives:
        contradiction_lines.append(
            f"- 【原片承诺 vs 评论反例】原片口播: {tr_lines[0][:120]}  ⇄  "
            f"评论质疑 [{negatives[0]['cid']}｜{negatives[0]['likes']}赞]: {negatives[0]['text']}"
        )
    if questions:
        q_preview = " ｜ ".join(f"[{q['cid']}｜{q['likes']}赞] {q['text'][:80]}" for q in questions[:3])
        contradiction_lines.append(f"- 【未解决转化卡点（高频追问）】{q_preview}")

    if not contradiction_lines:
        contradiction_lines.append("- （样本评论较少或未出现显性对立，请对比口播承诺、画面实拍细节与高频点赞评论发掘潜在认知落差，无证据不得硬凑。）")

    indexed_lines = [
        f"- [{it['cid']}][{it['likes']}赞][{'/'.join(it['tags'])}] @{it['speaker'].lstrip('@')}: {it['text']}"
        for it in items
    ]

    return {
        "items": items,
        "but_mixed": but_mixed,
        "contradiction_digest": "\n".join(contradiction_lines),
        "indexed_comments_text": "\n".join(indexed_lines),
        "source_transcript_text": source_transcript_text,
        "source_oral_raw": "\n".join([
            " ".join(tr_lines),
            str(tr.get("full_text") or "") if isinstance(tr, dict) else "",
            caption,
            ocr,
        ]),
    }


def _match_quote_against_pool(
    quote_orig: str,
    pool_items: List[Dict[str, Any]],
) -> Tuple[float, Optional[Dict[str, Any]], List[Dict[str, Any]]]:
    """返回 (最高匹配分 0..1, 最佳命中项, 全部高匹配项列表)。"""
    raw_chunks = [
        c.strip()
        for c in re.split(r"\.{3,}|…+", quote_orig)
        if len(_norm_text(c)) >= 4
    ]
    norm_full = _norm_text(quote_orig)
    if not norm_full:
        return 0.0, None, []
    if not raw_chunks:
        raw_chunks = [quote_orig]

    best_score = 0.0
    best_item: Optional[Dict[str, Any]] = None
    strong_matches: List[Dict[str, Any]] = []

    for it in pool_items:
        it_norm = it.get("norm") or _norm_text(it.get("text", ""))
        if not it_norm:
            continue

        # 分段子串命中率（兼容 AI 用 "..." 省略长评中间字句）
        chunk_hits = 0
        for ch in raw_chunks:
            nc = _norm_text(ch)
            if not nc:
                continue
            if nc in it_norm or it_norm in nc:
                chunk_hits += 1
        chunk_ratio = chunk_hits / len(raw_chunks) if raw_chunks else 0.0

        # 词集合召回率（防个别拼写/助词微调误杀）
        q_words = set(_norm_words(quote_orig))
        it_words = set(it.get("words") or _norm_words(it.get("text", "")))
        overlap = (len(q_words & it_words) / max(1, len(q_words))) if q_words else 0.0

        seq_ratio = difflib.SequenceMatcher(None, norm_full[:240], it_norm[:240]).ratio()
        score = max(
            1.0 if chunk_ratio >= 0.99 else chunk_ratio * 0.9,
            overlap * 0.85 + seq_ratio * 0.15,
            seq_ratio,
        )

        if score >= 0.55:
            strong_matches.append({**it, "_score": score})
        if score > best_score:
            best_score = score
            best_item = it

    return best_score, best_item, strong_matches


def verify_citations_against_source(
    breakdown: Dict[str, Any],
    extract_data: Optional[Dict[str, Any]],
    extra_comments: str = "",
    stage: str = "all",
) -> List[str]:
    """根据原始提取数据校验引文真实性、赞数一致性与分镜英文口播长度。"""
    errors: List[str] = []
    if not isinstance(breakdown, dict):
        return errors

    check_analysis = stage in ("all", "", "analysis")
    check_voc = stage in ("all", "", "voc")
    check_library = stage in ("all", "", "library")

    # 1) 分镜口播超长检测（不依赖 extract_data）
    if check_library:
        for sc_idx, sc in enumerate(breakdown.get("scripts") or [], 1):
            if not isinstance(sc, dict):
                continue
            sb = str(sc.get("full_storyboard") or "")
            for row_idx, raw_ln in enumerate(sb.splitlines(), 1):
                s = raw_ln.strip()
                if not s.startswith("|") or _SEP_ROW_RE.match(s) or ("镜号与秒数" in s and "口播" in s):
                    continue
                cells = [c.strip() for c in s.strip("|").split("|")]
                if len(cells) >= 4:
                    en_cell = cells[3]
                    # 兼容 v2.0 5列合并单元格（EN：...<br>中：...）：仅抽取英文行做词数校验
                    en_only = re.sub(r"<br\s*/?>", "\n", en_cell, flags=re.IGNORECASE)
                    m_en = re.search(r"EN[：:]\s*([^\n]+)", en_only, re.IGNORECASE)
                    if m_en:
                        en_only = m_en.group(1).strip()
                    else:
                        en_only = re.split(r"中[：:]", en_only)[0].strip()
                    words = _EN_WORD_RE.findall(en_only)
                    if len(words) > 18:
                        errors.append(
                            f"03表第 {sc_idx} 版脚本第 {row_idx} 行英文口播过长（{len(words)} 词 > 18 词上限，要求≤12词口语化短句）：{en_only[:60]}"
                        )

    if not extract_data:
        return errors

    ev_pack = build_structured_evidence_pack(extract_data, extra_comments)
    comment_items = ev_pack["items"]
    oral_raw = ev_pack["source_oral_raw"]
    oral_items = [{"likes": 0, "speaker": "原片", "text": oral_raw, "norm": _norm_text(oral_raw), "words": _norm_words(oral_raw)}]

    fields_to_check: List[Tuple[str, str]] = []
    if check_analysis:
        fields_to_check.extend([
            ("01表【骨架6段拆解】", str(breakdown.get("skeleton_text") or "")),
            ("01表【核心不足与必改清单】", str(breakdown.get("issues_text") or "")),
        ])
    if check_voc:
        fields_to_check.extend([
            ("01表【受众画像洞察】", str(breakdown.get("voc_audience_text") or "")),
            ("01表【痛点VOC洞察】", str(breakdown.get("voc_pain_text") or "")),
            ("01表【核心痛点多维裂变】", str(breakdown.get("pain_point_fission_text") or "")),
        ])
    if check_library:
        for a_idx, asset in enumerate(breakdown.get("assets") or [], 1):
            if isinstance(asset, dict):
                fields_to_check.append((f"02表第{a_idx}条资产", f"{asset.get('original_snippet', '')}\n{asset.get('why_viral', '')}"))
        for s_idx, sc in enumerate(breakdown.get("scripts") or [], 1):
            if isinstance(sc, dict):
                fields_to_check.append((f"03表第{s_idx}版脚本", f"{sc.get('strategy', '')}\n{sc.get('full_storyboard', '')}"))

    seen_err = set()
    for label, content in fields_to_check:
        if not content:
            continue
        for m in _CITATION_RE.finditer(content):
            tag = m.group(1).strip()
            orig_quote = m.group(2).strip()
            if tag.startswith("S2") or tag == "实测" or len(_norm_text(orig_quote)) < 4:
                continue

            if tag in ("原片口播", "原片评论"):
                pool = oral_items + comment_items
                score, best_item, _ = _match_quote_against_pool(orig_quote, pool)
                if score < 0.55 and pool:
                    hint = (best_item or {}).get("text", "")[:50]
                    msg = f"{label} 引文疑似编造/严重篡改 `【[{tag}]:{orig_quote[:48]}】`（最高仅匹配 {score:.2f}，最接近原句：{hint}）"
                    if msg not in seen_err:
                        seen_err.add(msg)
                        errors.append(msg)
                continue

            likes_m = re.match(r"^(\d+)赞$", tag)
            if likes_m and comment_items:
                claimed_likes = int(likes_m.group(1))
                score, best_item, strong_matches = _match_quote_against_pool(orig_quote, comment_items)
                if score < 0.55:
                    hint_txt = f"[{(best_item or {}).get('likes', 0)}赞] {(best_item or {}).get('text', '')[:50]}" if best_item else "无可用评论"
                    msg = f"{label} 评论引文疑似编造/篡改 `【[{tag}]:{orig_quote[:48]}】`（与实采评论最高匹配度 {score:.2f}，最接近：{hint_txt}）"
                    if msg not in seen_err:
                        seen_err.add(msg)
                        errors.append(msg)
                else:
                    # 若有精确子串命中，优先用精确子串对应的评论校验赞数
                    exact_subs = [x for x in strong_matches if float(x.get("_score") or 0) >= 0.99]
                    basis = exact_subs if exact_subs else strong_matches
                    cand_likes = [int(x.get("likes") or 0) for x in basis]
                    if not cand_likes and best_item:
                        cand_likes = [int(best_item.get("likes") or 0)]
                    if cand_likes and all(abs(claimed_likes - real_lk) > max(5, real_lk * 0.25) for real_lk in cand_likes):
                        msg = (
                            f"{label} 引文赞数疑似虚报/错配：引用标注 `[{claimed_likes}赞]`，"
                            f"但匹配实采原声赞数为 {sorted(set(cand_likes))}（{orig_quote[:40]}）"
                        )
                        if msg not in seen_err:
                            seen_err.add(msg)
                            errors.append(msg)

    return errors


def build_targeted_repair_prompt(
    field_label: str,
    current_text: str,
    errors: List[str],
    evidence_pack: Dict[str, Any],
) -> str:
    """构造单字段局部修复提示词，强约束只依据真实 [Cxx] 证据修正报错项。"""
    err_lines = "\n".join(f"- {e}" for e in errors[:10])
    indexed_preview = str(evidence_pack.get("indexed_comments_text") or "")[:4500]
    contradictions = str(evidence_pack.get("contradiction_digest") or "")[:1800]
    oral = str(evidence_pack.get("source_transcript_text") or "")[:1800]
    return (
        f"你是质检与深度洞察修复专家。你的任务是**精准修复 `{field_label}` 中的下列校验错误**，"
        "同时完整保留已经合格的Markdown表头、换行(`<br>`)、深度推理与枚举标签：\n\n"
        f"【必须逐条消除的错误清单】\n{err_lines}\n\n"
        f"【硬性修复规范】\n"
        "1. 若提示引文疑似编造或赞数错配：立即对照下方真实 `[Cxx][N赞]` 实采原声核对逐字原文与真实点赞数 `N`，禁止改动不存在的台词或放大赞数。\n"
        "2. 若提示伪洞察空话/缺待验证假设/脑补性别年龄：替换为具体的物理场景与因果推导，未自述性别年龄写 `性别/年龄：未自述（不推测）`，L1 写明 `待验证假设`。\n"
        "3. 若提示缺少中文翻译、禁用词或表格列错位：补全 `;中文翻译` 并严格对齐列数。\n"
        "4. 直接输出修复后的完整正文或合法 JSON（保持原有输出格式，不要写多余解释）。\n\n"
        f"【当前待修复内容】\n{current_text}\n\n"
        f"【实采矛盾摘要】\n{contradictions}\n\n"
        f"【真实带索引评论证据池（唯一合法引用来源）】\n{indexed_preview}\n\n"
        f"【原片口播/简介/花字真源】\n{oral}"
    )
