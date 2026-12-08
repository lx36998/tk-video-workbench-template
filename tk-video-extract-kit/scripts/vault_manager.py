#!/usr/bin/env python3
from __future__ import annotations

"""
TK 短视频工作台 — 0-Token 本机实时保险箱、飞书冷热瘦身与 4 级灾备恢复工具

核心能力（全程零 LLM 调用）：
1. 写穿备份 (write-through)：供 sync_feishu.py 在每次写入飞书时同步落盘到本地 SQLite WAL（zlib 高压缩）。
2. 双向压缩与去重归档：关键帧在归档本地 vault/media/ 与上传飞书前均压缩为 640px 轻量 JPEG 并按 SHA-256 去重。
3. 飞书冷热分层 (`--prune-cold-attachments`)：保留最新 N 条热记录关键帧附件，安全清理更老冷记录附件。
4. 全量 0-Token 快照 (`--backup-all`, gzip level=9) 与漂移审计 (`--diff`) + 本地瘦身 (`--compact-vault`)。
5. 4 级秒级灾备恢复：
   - L1 `--restore-records`：单行/单元格精准回填
   - L2 `--restore-table`：单表重建与关联重连
   - L3 `--restore-base`：整库重建 + 跨表 link 映射 + 配置同步
   - L4 `--restore-wiki`：单篇/整库知识库文档还原
"""

import argparse
import contextlib
import datetime
import gzip
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import zlib
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

SCRIPTS_DIR = Path(__file__).resolve().parent
KIT_ROOT = SCRIPTS_DIR.parent
DEFAULT_CONFIG_PATH = KIT_ROOT / "config.json"
DEFAULT_VAULT_DIR = KIT_ROOT / "vault"
DEFAULT_WIKI_SPACE_ID = "YOUR_WIKI_SPACE_ID"
BOARD_CAPABILITIES_DIR = KIT_ROOT.parent / "tk-video-board" / "server" / "capabilities"

TABLE_KEY_ALIASES: Dict[str, str] = {
    "01": "videos",
    "videos": "videos",
    "02": "assets",
    "assets": "assets",
    "03": "scripts",
    "scripts": "scripts",
    "04": "tasks",
    "tasks": "tasks",
    "06": "strategies",
    "strategies": "strategies",
}

CAPABILITY_FILE_MAP: Dict[str, str] = {
    "videos": "tk_bitable_01_videos.json",
    "assets": "tk_bitable_02_assets.json",
    "scripts": "tk_bitable_03_scripts.json",
    "tasks": "tk_bitable_04_tasks.json",
    "strategies": "tk_bitable_06_strategies.json",
}

READONLY_FIELD_TYPES = {"formula", "lookup", "auto_number", "created_at", "updated_at", "created_by", "updated_by", "attachment"}
DEFAULT_MEDIA_MAX_DIM = 640
DEFAULT_MEDIA_QUALITY = 68
_ZL_PREFIX = b"ZL1:"
MD_LINK_RE = re.compile(r"^\[(?P<text>[^\]]*)\]\((?P<url>https?://[^)\s]+)\)$")
VIDEO_CODE_RE = re.compile(r"(?:^|\D)(\d{3,5})(?:\D|$)")
ISO_DT_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})")


def now_iso() -> str:
    return datetime.datetime.now().astimezone().isoformat(timespec="seconds")


def now_stamp() -> str:
    return datetime.datetime.now().strftime("%Y%m%d_%H%M%S")


def canonical_json(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def pack_text(text: str) -> bytes:
    """将大文本用 zlib(level=9) 高压缩后存入 SQLite，极大减少本地 vault.db 占用。"""
    if not text:
        return b""
    return _ZL_PREFIX + zlib.compress(text.encode("utf-8"), level=9)


def unpack_text(val: Any) -> str:
    """兼容读取压缩字节与历史明文文本，保证向后平滑读写。"""
    if val is None:
        return ""
    if isinstance(val, (bytes, bytearray, memoryview)):
        raw = bytes(val)
        if not raw:
            return ""
        if raw.startswith(_ZL_PREFIX):
            return zlib.decompress(raw[len(_ZL_PREFIX):]).decode("utf-8")
        return raw.decode("utf-8")
    return str(val)


def _is_packed(val: Any) -> bool:
    return isinstance(val, (bytes, bytearray, memoryview)) and (len(val) == 0 or bytes(val).startswith(_ZL_PREFIX))


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as rf:
        while True:
            chunk = rf.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def load_config(config_path: Optional[Path] = None) -> Dict[str, Any]:
    path = config_path or DEFAULT_CONFIG_PATH
    with open(path, "r", encoding="utf-8") as rf:
        return json.load(rf)


def resolve_table_id(cfg: Dict[str, Any], table_spec: str) -> Tuple[str, str]:
    """返回 (table_key, table_id)。支持传入 01/videos/tbl...。"""
    tables = cfg.get("tables") or {}
    if table_spec.startswith("tbl"):
        for k, v in tables.items():
            if v == table_spec:
                return k, v
        return table_spec, table_spec
    key = TABLE_KEY_ALIASES.get(table_spec.lower(), table_spec)
    if key in tables:
        return key, tables[key]
    raise KeyError(f"未找到表配置: {table_spec}")


def extract_video_code(fields: Dict[str, Any]) -> str:
    for key in ("视频编号与标题", "关联视频", "关联原视频", "编号", "关联竞品视频编号", "来源视频"):
        val = fields.get(key)
        if not val:
            continue
        if isinstance(val, list):
            val = " ".join(str(x) for x in val)
        m = VIDEO_CODE_RE.search(str(val))
        if m:
            return m.group(1)
    return ""


def _clean_env() -> Dict[str, str]:
    env = dict(os.environ)
    for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
        env.pop(k, None)
    env["LARK_CLI_NO_PROXY"] = "1"
    return env


def run_lark_cli(args: List[str], cwd: Optional[str] = None, timeout: int = 120) -> Dict[str, Any]:
    cmd = ["lark-cli"] + list(args)
    if "--as" not in cmd:
        cmd.extend(["--as", "user"])
    if "--format" not in cmd and "--json" not in cmd:
        cmd.extend(["--format", "json"])
    proc = subprocess.run(
        cmd,
        cwd=cwd,
        env=_clean_env(),
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    stdout = (proc.stdout or "").strip()
    stderr = (proc.stderr or "").strip()
    if proc.returncode != 0:
        raise RuntimeError(f"lark-cli 执行失败 ({proc.returncode}): {' '.join(cmd[:4])} | {stderr or stdout}")
    if not stdout:
        return {"ok": True}
    # 兼容 CLI 头部偶尔出现的提示行（如 "Found N node(s)"）
    json_start = stdout.find("{")
    if json_start == -1:
        raise RuntimeError(f"lark-cli 返回非 JSON 输出: {stdout[:300]}")
    data = json.loads(stdout[json_start:])
    if data.get("ok") is False:
        raise RuntimeError(f"lark-cli 业务报错: {json.dumps(data, ensure_ascii=False)[:400]}")
    return data


def _vault_paths(vault_dir: Optional[str | Path] = None) -> Dict[str, Path]:
    root = Path(vault_dir) if vault_dir else DEFAULT_VAULT_DIR
    return {
        "root": root,
        "db": root / "vault.db",
        "media": root / "media",
        "snapshots": root / "snapshots",
    }


_INITIALIZED_VAULTS: set[str] = set()


@contextlib.contextmanager
def get_conn(vault_dir: Optional[str | Path] = None):
    paths = _vault_paths(vault_dir)
    paths["root"].mkdir(parents=True, exist_ok=True)
    paths["media"].mkdir(parents=True, exist_ok=True)
    paths["snapshots"].mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(paths["db"]), timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout=10000;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_vault(vault_dir: Optional[str | Path] = None) -> Path:
    paths = _vault_paths(vault_dir)
    db_key = str(paths["db"].resolve())
    if db_key in _INITIALIZED_VAULTS and paths["db"].is_file():
        return paths["db"]
    with get_conn(vault_dir) as conn:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS snapshots (
                snapshot_id TEXT PRIMARY KEY,
                created_at TEXT NOT NULL,
                label TEXT,
                base_token TEXT,
                wiki_space_id TEXT,
                gzip_path TEXT NOT NULL,
                summary_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS table_schemas (
                table_key TEXT PRIMARY KEY,
                table_id TEXT NOT NULL,
                table_name TEXT,
                fields_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS records_current (
                table_id TEXT NOT NULL,
                record_id TEXT NOT NULL,
                video_code TEXT,
                fields_json TEXT NOT NULL,
                content_hash TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (table_id, record_id)
            );
            CREATE TABLE IF NOT EXISTS record_revisions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                table_id TEXT NOT NULL,
                record_id TEXT NOT NULL,
                video_code TEXT,
                action TEXT NOT NULL,
                fields_json TEXT NOT NULL,
                content_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_rec_rev_lookup
                ON record_revisions(table_id, record_id, id DESC);
            CREATE INDEX IF NOT EXISTS idx_rec_code_lookup
                ON records_current(table_id, video_code);
            CREATE TABLE IF NOT EXISTS wiki_docs (
                node_token TEXT PRIMARY KEY,
                obj_token TEXT NOT NULL,
                title TEXT,
                revision_id INTEGER,
                xml_content TEXT NOT NULL,
                md_content TEXT,
                content_hash TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS wiki_revisions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                node_token TEXT NOT NULL,
                obj_token TEXT NOT NULL,
                title TEXT,
                revision_id INTEGER,
                xml_content TEXT NOT NULL,
                md_content TEXT,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS media_assets (
                sha256 TEXT NOT NULL,
                record_id TEXT NOT NULL,
                video_code TEXT,
                orig_name TEXT,
                file_token TEXT,
                local_path TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                created_at TEXT NOT NULL,
                PRIMARY KEY (sha256, record_id)
            );
            CREATE INDEX IF NOT EXISTS idx_media_code ON media_assets(video_code);
            """
        )
    _INITIALIZED_VAULTS.add(db_key)
    return paths["db"]


def record_write_through(
    table_id: str,
    record_id: str,
    fields: Dict[str, Any],
    action: str = "upsert",
    vault_dir: Optional[str | Path] = None,
) -> Dict[str, Any]:
    """同步写入飞书后立即写穿本地 SQLite WAL（zlib 压缩，局部字段浅合并，保留历史修订）。"""
    if not table_id or not record_id or not isinstance(fields, dict):
        return {"ok": False, "skipped": True}
    init_vault(vault_dir)
    ts = now_iso()
    with get_conn(vault_dir) as conn:
        row = conn.execute(
            "SELECT fields_json, content_hash, video_code FROM records_current WHERE table_id=? AND record_id=?",
            (table_id, record_id),
        ).fetchone()
        merged: Dict[str, Any] = {}
        if row:
            try:
                merged = json.loads(unpack_text(row["fields_json"]) or "{}") or {}
            except Exception:
                merged = {}
        merged.update(fields)
        code = extract_video_code(merged) or (row["video_code"] if row else "")
        c_json = canonical_json(merged)
        c_hash = sha256_text(c_json)
        c_packed = pack_text(c_json)
        changed = (not row) or (row["content_hash"] != c_hash)
        conn.execute(
            """
            INSERT INTO records_current(table_id, record_id, video_code, fields_json, content_hash, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(table_id, record_id) DO UPDATE SET
                video_code=excluded.video_code,
                fields_json=excluded.fields_json,
                content_hash=excluded.content_hash,
                updated_at=excluded.updated_at
            """,
            (table_id, record_id, code, c_packed, c_hash, ts),
        )
        if changed:
            conn.execute(
                """
                INSERT INTO record_revisions(table_id, record_id, video_code, action, fields_json, content_hash, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (table_id, record_id, code, action, c_packed, c_hash, ts),
            )
    return {"ok": True, "record_id": record_id, "video_code": code, "changed": changed}


def _image_dimensions(path: str) -> Optional[Tuple[int, int]]:
    sips_bin = "/usr/bin/sips"
    if not (os.path.isfile(path) and os.access(sips_bin, os.X_OK)):
        return None
    try:
        out = subprocess.check_output(
            [sips_bin, "-g", "pixelWidth", "-g", "pixelHeight", path],
            text=True,
            stderr=subprocess.DEVNULL,
            timeout=15,
        )
        w = h = 0
        for ln in out.splitlines():
            if "pixelWidth:" in ln:
                w = int(ln.split(":")[-1].strip())
            elif "pixelHeight:" in ln:
                h = int(ln.split(":")[-1].strip())
        if w > 0 and h > 0:
            return w, h
    except Exception:
        return None
    return None


def archive_media_files(
    record_id: str,
    video_code: str,
    frame_paths: Iterable[str],
    file_tokens: Optional[Iterable[str]] = None,
    vault_dir: Optional[str | Path] = None,
    max_dim: int = DEFAULT_MEDIA_MAX_DIM,
    quality: int = DEFAULT_MEDIA_QUALITY,
) -> List[Dict[str, Any]]:
    """先将关键帧压为轻量 640px JPEG，再按压缩后内容 SHA-256 去重归档到 vault/media/，本地绝不囤原图。"""
    init_vault(vault_dir)
    paths = _vault_paths(vault_dir)
    tokens_list = list(file_tokens) if file_tokens is not None else []
    prepared: List[Dict[str, Any]] = []

    with tempfile.TemporaryDirectory() as td:
        for idx, raw_p in enumerate(frame_paths):
            if not raw_p or not os.path.isfile(raw_p):
                continue
            tmp_jpg = os.path.join(td, f"{idx:03d}_compact.jpg")
            compress_image_for_feishu(raw_p, tmp_jpg, max_dim=max_dim, quality=quality)
            digest = sha256_file(tmp_jpg)
            dst = paths["media"] / f"{digest}.jpg"
            if not dst.exists():
                shutil.copy2(tmp_jpg, dst)
            prepared.append({
                "sha256": digest,
                "orig_name": Path(raw_p).name,
                "file_token": tokens_list[idx] if idx < len(tokens_list) else "",
                "local_path": str(dst),
                "size_bytes": dst.stat().st_size,
            })

    ts = now_iso()
    with get_conn(vault_dir) as conn:
        for item in prepared:
            conn.execute(
                """
                INSERT INTO media_assets(sha256, record_id, video_code, orig_name, file_token, local_path, size_bytes, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(sha256, record_id) DO UPDATE SET
                    video_code=CASE WHEN excluded.video_code != '' THEN excluded.video_code ELSE media_assets.video_code END,
                    file_token=CASE WHEN excluded.file_token != '' THEN excluded.file_token ELSE media_assets.file_token END,
                    local_path=excluded.local_path,
                    size_bytes=excluded.size_bytes
                """,
                (
                    item["sha256"],
                    record_id,
                    video_code or "",
                    item["orig_name"],
                    item["file_token"],
                    item["local_path"],
                    item["size_bytes"],
                    ts,
                ),
            )
    return prepared


def compress_image_for_feishu(
    src_path: str,
    dst_path: str,
    max_dim: int = DEFAULT_MEDIA_MAX_DIM,
    quality: int = DEFAULT_MEDIA_QUALITY,
) -> str:
    """使用 macOS 原生 sips 将关键帧缩放到最长边 <=640px、JPEG 68 质量；如原图已是合规小 JPEG 则直拷免越压越大。"""
    Path(dst_path).parent.mkdir(parents=True, exist_ok=True)
    src_is_jpg = Path(src_path).suffix.lower() in {".jpg", ".jpeg"}
    dims = _image_dimensions(src_path)
    src_size = os.path.getsize(src_path) if os.path.isfile(src_path) else 0
    if src_is_jpg and dims and max(dims) <= int(max_dim) and 0 < src_size <= 55_000:
        if os.path.abspath(src_path) != os.path.abspath(dst_path):
            shutil.copy2(src_path, dst_path)
        return dst_path

    sips_bin = "/usr/bin/sips"
    if os.path.isfile(src_path) and os.access(sips_bin, os.X_OK):
        try:
            proc = subprocess.run(
                [
                    sips_bin,
                    "-Z", str(int(max_dim)),
                    "-s", "format", "jpeg",
                    "-s", "formatOptions", str(int(quality)),
                    src_path,
                    "--out", dst_path,
                ],
                capture_output=True,
                text=True,
                timeout=30,
            )
            if proc.returncode == 0 and os.path.isfile(dst_path) and os.path.getsize(dst_path) > 0:
                if src_is_jpg and dims and max(dims) <= int(max_dim) and os.path.getsize(dst_path) >= src_size > 0:
                    shutil.copy2(src_path, dst_path)
                return dst_path
        except Exception:
            pass
    if os.path.abspath(src_path) != os.path.abspath(dst_path):
        shutil.copy2(src_path, dst_path)
    return dst_path


def _parse_record_list_envelope(resp: Dict[str, Any]) -> Tuple[List[Dict[str, Any]], bool]:
    data = resp.get("data") or {}
    if isinstance(data.get("items"), list):
        out = []
        for item in data["items"]:
            rid = str(item.get("record_id") or "")
            if rid:
                out.append({"record_id": rid, "fields": item.get("fields") or {}})
        return out, bool(data.get("has_more"))
    field_names = data.get("fields") or []
    rows = data.get("data") or []
    rids = data.get("record_id_list") or []
    records: List[Dict[str, Any]] = []
    for idx, row_vals in enumerate(rows):
        rid = str(rids[idx] if idx < len(rids) else "")
        if not rid:
            continue
        fields = dict(zip(field_names, row_vals))
        records.append({"record_id": rid, "fields": fields})
    return records, bool(data.get("has_more"))


def fetch_all_tables(base_token: str) -> List[Dict[str, Any]]:
    resp = run_lark_cli(["base", "+table-list", "--base-token", base_token])
    return (resp.get("data") or {}).get("tables") or []


def fetch_all_fields(base_token: str, table_id: str) -> List[Dict[str, Any]]:
    fields: List[Dict[str, Any]] = []
    offset = 0
    while True:
        resp = run_lark_cli([
            "base", "+field-list",
            "--base-token", base_token,
            "--table-id", table_id,
            "--limit", "200",
            "--offset", str(offset),
        ])
        data = resp.get("data") or {}
        batch = data.get("fields") or []
        fields.extend(batch)
        if not data.get("has_more") or not batch:
            break
        offset += len(batch)
    return fields


def fetch_all_records(base_token: str, table_id: str) -> List[Dict[str, Any]]:
    records: List[Dict[str, Any]] = []
    offset = 0
    while True:
        resp = run_lark_cli([
            "base", "+record-list",
            "--base-token", base_token,
            "--table-id", table_id,
            "--limit", "200",
            "--offset", str(offset),
        ])
        batch, has_more = _parse_record_list_envelope(resp)
        records.extend(batch)
        if not has_more or not batch:
            break
        offset += len(batch)
    return records


def fetch_all_wiki_docs(space_id: str) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    nodes_resp = run_lark_cli([
        "wiki", "+node-list",
        "--space-id", space_id,
        "--page-all",
        "--page-size", "50",
        "--page-limit", "20",
    ])
    nodes = (nodes_resp.get("data") or {}).get("nodes") or []
    docs: List[Dict[str, Any]] = []
    for n in nodes:
        if n.get("obj_type") != "docx":
            continue
        obj_token = str(n.get("obj_token") or "")
        if not obj_token:
            continue
        xml_resp = run_lark_cli(["docs", "+fetch", "--doc", obj_token, "--doc-format", "xml", "--detail", "simple"])
        md_resp = run_lark_cli(["docs", "+fetch", "--doc", obj_token, "--doc-format", "markdown"])
        xml_raw = xml_resp.get("data") or {}
        md_raw = md_resp.get("data") or {}
        xml_doc = xml_raw.get("document") if isinstance(xml_raw.get("document"), dict) else xml_raw
        md_doc = md_raw.get("document") if isinstance(md_raw.get("document"), dict) else md_raw
        xml_content = str(xml_doc.get("content") or "")
        md_content = str(md_doc.get("content") or "")
        if not xml_content.strip():
            raise RuntimeError(f"拉取 Wiki 文档 {obj_token} ({n.get('title', '')}) 正文为空，拒绝生成残缺备份")
        docs.append({
            "node_token": str(n.get("node_token") or ""),
            "obj_token": obj_token,
            "parent_node_token": str(n.get("parent_node_token") or ""),
            "title": str(n.get("title") or ""),
            "revision_id": int(xml_doc.get("revision_id") or 0),
            "xml_content": xml_content,
            "md_content": md_content,
            "content_hash": sha256_text(xml_content),
        })
    return nodes, docs


def _download_record_attachments_if_missing(
    base_token: str,
    table_id: str,
    records: List[Dict[str, Any]],
    vault_dir: Optional[str | Path] = None,
) -> int:
    init_vault(vault_dir)
    with get_conn(vault_dir) as conn:
        existing_rows = conn.execute("SELECT DISTINCT record_id FROM media_assets").fetchall()
        archived_rids = {r["record_id"] for r in existing_rows}

    total_new = 0
    for rec in records:
        rid = rec["record_id"]
        fields = rec.get("fields") or {}
        atts = fields.get("原片关键帧截图")
        if not isinstance(atts, list) or not atts:
            continue
        if rid in archived_rids:
            continue
        code = extract_video_code(fields)
        tokens = [str(a.get("file_token") or "") for a in atts if isinstance(a, dict)]
        with tempfile.TemporaryDirectory() as td:
            run_lark_cli([
                "base", "+record-download-attachment",
                "--base-token", base_token,
                "--table-id", table_id,
                "--record-id", rid,
                "--output", ".",
                "--overwrite",
            ], cwd=td)
            dl_files = sorted(str(p) for p in Path(td).iterdir() if p.is_file())
            if dl_files:
                res = archive_media_files(rid, code, dl_files, file_tokens=tokens, vault_dir=vault_dir)
                total_new += len(res)
    return total_new


def backup_all(
    label: str = "manual",
    include_attachments: bool = False,
    wiki_space_id: str = DEFAULT_WIKI_SPACE_ID,
    vault_dir: Optional[str | Path] = None,
    config_path: Optional[Path] = None,
) -> Dict[str, Any]:
    cfg = load_config(config_path)
    base_token = cfg["base_token"]
    table_map: Dict[str, str] = cfg.get("tables") or {}
    init_vault(vault_dir)
    paths = _vault_paths(vault_dir)

    live_tables_meta = {t["id"]: t for t in fetch_all_tables(base_token)}
    snapshot_tables: Dict[str, Any] = {}
    records_by_table: Dict[str, int] = {}
    total_records = 0
    media_archived_count = 0
    ts = now_iso()

    # 1) 纯网络抓取阶段（绝不持有 SQLite 锁）
    for table_key, table_id in table_map.items():
        t_meta = live_tables_meta.get(table_id) or {}
        t_name = str(t_meta.get("name") or table_key)
        fields_schema = fetch_all_fields(base_token, table_id)
        records = fetch_all_records(base_token, table_id)
        snapshot_tables[table_key] = {
            "table_key": table_key,
            "table_id": table_id,
            "table_name": t_name,
            "fields": fields_schema,
            "records": records,
        }
        records_by_table[table_key] = len(records)
        total_records += len(records)

    if include_attachments and "videos" in table_map:
        media_archived_count = _download_record_attachments_if_missing(
            base_token,
            table_map["videos"],
            snapshot_tables["videos"]["records"],
            vault_dir=vault_dir,
        )

    wiki_nodes, wiki_docs = fetch_all_wiki_docs(wiki_space_id)

    # 2) 单次原子写入 SQLite 保险箱
    with get_conn(vault_dir) as conn:
        for table_key, t_data in snapshot_tables.items():
            table_id = t_data["table_id"]
            t_name = t_data["table_name"]
            fields_schema = t_data["fields"]
            records = t_data["records"]
            conn.execute(
                """
                INSERT INTO table_schemas(table_key, table_id, table_name, fields_json, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(table_key) DO UPDATE SET
                    table_id=excluded.table_id,
                    table_name=excluded.table_name,
                    fields_json=excluded.fields_json,
                    updated_at=excluded.updated_at
                """,
                (table_key, table_id, t_name, pack_text(canonical_json(fields_schema)), ts),
            )
            for rec in records:
                rid = rec["record_id"]
                flds = rec["fields"]
                code = extract_video_code(flds)
                f_json = canonical_json(flds)
                c_hash = sha256_text(f_json)
                f_packed = pack_text(f_json)
                prev = conn.execute(
                    "SELECT content_hash FROM records_current WHERE table_id=? AND record_id=?",
                    (table_id, rid),
                ).fetchone()
                conn.execute(
                    """
                    INSERT INTO records_current(table_id, record_id, video_code, fields_json, content_hash, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(table_id, record_id) DO UPDATE SET
                        video_code=excluded.video_code,
                        fields_json=excluded.fields_json,
                        content_hash=excluded.content_hash,
                        updated_at=excluded.updated_at
                    """,
                    (table_id, rid, code, f_packed, c_hash, ts),
                )
                if (not prev) or (prev["content_hash"] != c_hash):
                    conn.execute(
                        """
                        INSERT INTO record_revisions(table_id, record_id, video_code, action, fields_json, content_hash, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                        """,
                        (table_id, rid, code, f"snapshot:{label}", f_packed, c_hash, ts),
                    )

        for doc in wiki_docs:
            prev_w = conn.execute(
                "SELECT content_hash, title FROM wiki_docs WHERE node_token=?",
                (doc["node_token"],),
            ).fetchone()
            xml_packed = pack_text(doc["xml_content"])
            md_packed = pack_text(doc["md_content"])
            conn.execute(
                """
                INSERT INTO wiki_docs(node_token, obj_token, title, revision_id, xml_content, md_content, content_hash, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(node_token) DO UPDATE SET
                    obj_token=excluded.obj_token,
                    title=excluded.title,
                    revision_id=excluded.revision_id,
                    xml_content=excluded.xml_content,
                    md_content=excluded.md_content,
                    content_hash=excluded.content_hash,
                    updated_at=excluded.updated_at
                """,
                (
                    doc["node_token"],
                    doc["obj_token"],
                    doc["title"],
                    doc["revision_id"],
                    xml_packed,
                    md_packed,
                    doc["content_hash"],
                    ts,
                ),
            )
            if (not prev_w) or (prev_w["content_hash"] != doc["content_hash"]) or (prev_w["title"] != doc["title"]):
                conn.execute(
                    """
                    INSERT INTO wiki_revisions(node_token, obj_token, title, revision_id, xml_content, md_content, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        doc["node_token"],
                        doc["obj_token"],
                        doc["title"],
                        doc["revision_id"],
                        xml_packed,
                        md_packed,
                        ts,
                    ),
                )

    safe_label = re.sub(r"[^0-9A-Za-z_-]+", "_", label).strip("_") or "manual"
    stamp = now_stamp()
    snapshot_id = f"snapshot_{stamp}_{safe_label}"
    gz_path = paths["snapshots"] / f"{snapshot_id}.json.gz"
    wiki_total_chars = sum(len(d["xml_content"]) for d in wiki_docs)
    payload = {
        "snapshot_id": snapshot_id,
        "created_at": ts,
        "label": label,
        "base_token": base_token,
        "wiki_space_id": wiki_space_id,
        "tables": snapshot_tables,
        "wiki_nodes": wiki_nodes,
        "wiki_docs": wiki_docs,
    }
    with gzip.open(gz_path, "wt", encoding="utf-8", compresslevel=9) as wf:
        json.dump(payload, wf, ensure_ascii=False, separators=(",", ":"))

    summary = {
        "ok": True,
        "snapshot_id": snapshot_id,
        "created_at": ts,
        "label": label,
        "base_token": base_token,
        "wiki_space_id": wiki_space_id,
        "gzip_path": str(gz_path),
        "gzip_bytes": gz_path.stat().st_size,
        "tables_count": len(snapshot_tables),
        "records_by_table": records_by_table,
        "total_records": total_records,
        "wiki_docs_count": len(wiki_docs),
        "wiki_total_chars": wiki_total_chars,
        "media_archived_count": media_archived_count,
    }
    with get_conn(vault_dir) as conn:
        conn.execute(
            """
            INSERT INTO snapshots(snapshot_id, created_at, label, base_token, wiki_space_id, gzip_path, summary_json)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (snapshot_id, ts, label, base_token, wiki_space_id, str(gz_path), canonical_json(summary)),
        )
    return summary


def load_snapshot_payload(
    snapshot_id: Optional[str] = None,
    vault_dir: Optional[str | Path] = None,
) -> Dict[str, Any]:
    init_vault(vault_dir)
    paths = _vault_paths(vault_dir)
    if snapshot_id:
        cand = Path(snapshot_id)
        if cand.is_file():
            with gzip.open(cand, "rt", encoding="utf-8") as rf:
                return json.load(rf)
        with get_conn(vault_dir) as conn:
            row = conn.execute(
                "SELECT gzip_path FROM snapshots WHERE snapshot_id=? OR label=? ORDER BY created_at DESC LIMIT 1",
                (snapshot_id, snapshot_id),
            ).fetchone()
            if row and Path(row["gzip_path"]).is_file():
                with gzip.open(row["gzip_path"], "rt", encoding="utf-8") as rf:
                    return json.load(rf)
        gz = paths["snapshots"] / f"{snapshot_id}.json.gz"
        if gz.is_file():
            with gzip.open(gz, "rt", encoding="utf-8") as rf:
                return json.load(rf)
        raise FileNotFoundError(f"找不到指定快照: {snapshot_id}")

    with get_conn(vault_dir) as conn:
        row = conn.execute("SELECT gzip_path FROM snapshots ORDER BY created_at DESC LIMIT 1").fetchone()
        if row and Path(row["gzip_path"]).is_file():
            with gzip.open(row["gzip_path"], "rt", encoding="utf-8") as rf:
                return json.load(rf)
    raise FileNotFoundError("保险箱暂无快照，请先执行 --backup-all")


def diff_state(
    expected_tables: Dict[str, Dict[str, Any]],
    live_tables: Dict[str, Dict[str, Any]],
    expected_wiki: List[Dict[str, Any]],
    live_wiki: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """纯函数差异对比：对比多维表格缺失表/缺失行/修改单元格/额外行，及知识库文档缺失或内容变更。"""
    missing_tables: List[str] = []
    missing_records: Dict[str, List[Dict[str, str]]] = {}
    modified_records: Dict[str, List[Dict[str, Any]]] = {}
    extra_live_records: Dict[str, List[str]] = {}

    for t_key, exp_t in expected_tables.items():
        if t_key not in live_tables:
            missing_tables.append(t_key)
            continue
        exp_map = {r["record_id"]: r["fields"] for r in (exp_t.get("records") or [])}
        live_map = {r["record_id"]: r["fields"] for r in (live_tables[t_key].get("records") or [])}

        for rid, flds in exp_map.items():
            if rid not in live_map:
                missing_records.setdefault(t_key, []).append({
                    "record_id": rid,
                    "video_code": extract_video_code(flds),
                })
            else:
                changed_cols = sorted(
                    k for k in (set(flds.keys()) | set(live_map[rid].keys()))
                    if canonical_json(flds.get(k)) != canonical_json(live_map[rid].get(k))
                )
                if changed_cols:
                    modified_records.setdefault(t_key, []).append({
                        "record_id": rid,
                        "video_code": extract_video_code(flds),
                        "changed_fields": changed_cols,
                    })
        for rid in live_map:
            if rid not in exp_map:
                extra_live_records.setdefault(t_key, []).append(rid)

    exp_w_map = {d["node_token"]: d for d in expected_wiki}
    live_w_map = {d["node_token"]: d for d in live_wiki}
    missing_wiki_docs: List[Dict[str, str]] = []
    modified_wiki_docs: List[Dict[str, Any]] = []
    for ntok, edoc in exp_w_map.items():
        if ntok not in live_w_map:
            missing_wiki_docs.append({"node_token": ntok, "title": edoc.get("title", "")})
        else:
            ldoc = live_w_map[ntok]
            if (ldoc.get("content_hash") != edoc.get("content_hash")) or (ldoc.get("title") != edoc.get("title")):
                modified_wiki_docs.append({
                    "node_token": ntok,
                    "expected_title": edoc.get("title", ""),
                    "live_title": ldoc.get("title", ""),
                    "hash_changed": ldoc.get("content_hash") != edoc.get("content_hash"),
                })

    has_diff = any([
        missing_tables,
        missing_records,
        modified_records,
        missing_wiki_docs,
        modified_wiki_docs,
    ])
    return {
        "ok": True,
        "has_diff": bool(has_diff),
        "missing_tables": missing_tables,
        "missing_records": missing_records,
        "modified_records": modified_records,
        "extra_live_records": extra_live_records,
        "missing_wiki_docs": missing_wiki_docs,
        "modified_wiki_docs": modified_wiki_docs,
    }


def compute_diff(
    snapshot_id: Optional[str] = None,
    wiki_space_id: str = DEFAULT_WIKI_SPACE_ID,
    vault_dir: Optional[str | Path] = None,
    config_path: Optional[Path] = None,
) -> Dict[str, Any]:
    snap = load_snapshot_payload(snapshot_id=snapshot_id, vault_dir=vault_dir)
    cfg = load_config(config_path)
    base_token = cfg["base_token"]
    live_table_ids = {t["id"] for t in fetch_all_tables(base_token)}

    live_tables: Dict[str, Dict[str, Any]] = {}
    for t_key, exp_t in (snap.get("tables") or {}).items():
        tid = exp_t["table_id"]
        if tid in live_table_ids:
            live_tables[t_key] = {"table_id": tid, "records": fetch_all_records(base_token, tid)}

    _, live_wiki = fetch_all_wiki_docs(wiki_space_id)
    res = diff_state(
        snap.get("tables") or {},
        live_tables,
        snap.get("wiki_docs") or [],
        live_wiki,
    )
    res["compared_snapshot"] = snap["snapshot_id"]
    return res


def _sort_records_hotness(records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    def _key(rec: Dict[str, Any]) -> Tuple[int, str, str]:
        f = rec.get("fields") or {}
        code = extract_video_code(f)
        code_num = int(code) if code.isdigit() else 0
        pub = str(f.get("发布日期") or "")
        return (code_num, pub, rec.get("record_id", ""))

    return sorted(records, key=_key, reverse=True)


def prune_cold_attachments(
    keep_hot: int = 200,
    apply: bool = False,
    vault_dir: Optional[str | Path] = None,
    config_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """清理超过热水位 (keep_hot) 的冷记录关键帧云端附件，仅在本地确认已有高清晰原图归档后执行。"""
    cfg = load_config(config_path)
    base_token = cfg["base_token"]
    tbl01 = cfg["tables"]["videos"]
    init_vault(vault_dir)
    records = _sort_records_hotness(fetch_all_records(base_token, tbl01))

    hot_records = records[: max(0, int(keep_hot))]
    cold_records = records[max(0, int(keep_hot)):]
    candidates: List[Dict[str, Any]] = []
    for rec in cold_records:
        f = rec.get("fields") or {}
        atts = f.get("原片关键帧截图")
        if isinstance(atts, list) and atts:
            tokens = [str(a.get("file_token") or "") for a in atts if isinstance(a, dict) and a.get("file_token")]
            if tokens:
                candidates.append({
                    "record_id": rec["record_id"],
                    "video_code": extract_video_code(f),
                    "file_tokens": tokens,
                    "total_bytes": sum(int(a.get("size") or 0) for a in atts if isinstance(a, dict)),
                })

    if not apply:
        return {
            "ok": True,
            "dry_run": True,
            "keep_hot": keep_hot,
            "total_01_records": len(records),
            "hot_count": len(hot_records),
            "cold_candidate_records": len(candidates),
            "cold_candidate_attachments": sum(len(c["file_tokens"]) for c in candidates),
            "estimated_freed_bytes": sum(c["total_bytes"] for c in candidates),
            "candidates": candidates,
        }

    # 真实清理前先强制补采冷记录原图到本地 vault/media/，确保 100% 有本地原图兜底
    cand_rids = {c["record_id"] for c in candidates}
    _download_record_attachments_if_missing(
        base_token,
        tbl01,
        [r for r in cold_records if r["record_id"] in cand_rids],
        vault_dir=vault_dir,
    )
    pruned = 0
    for c in candidates:
        with get_conn(vault_dir) as conn:
            has_local = conn.execute(
                "SELECT local_path FROM media_assets WHERE record_id=? LIMIT 1",
                (c["record_id"],),
            ).fetchone()
        if not has_local or not Path(has_local["local_path"]).is_file():
            raise RuntimeError(f"安全阻断：记录 {c['record_id']} 未确认本地备份原图，拒绝清理云端附件")
        args = [
            "base", "+record-remove-attachment",
            "--base-token", base_token,
            "--table-id", tbl01,
            "--record-id", c["record_id"],
            "--field-id", "原片关键帧截图",
            "--yes",
        ]
        for tok in c["file_tokens"]:
            args.extend(["--file-token", tok])
        run_lark_cli(args)
        pruned += 1

    return {
        "ok": True,
        "dry_run": False,
        "pruned_records": pruned,
        "freed_attachments": sum(len(c["file_tokens"]) for c in candidates),
    }


def _clean_value_for_upsert(
    field_name: str,
    value: Any,
    field_meta: Optional[Dict[str, Any]],
    record_id_map: Optional[Dict[str, str]] = None,
) -> Tuple[bool, Any]:
    if value is None:
        return False, None
    ftype = (field_meta or {}).get("type", "text")
    if ftype in READONLY_FIELD_TYPES or field_name == "原片关键帧截图":
        return False, None

    if ftype == "link":
        if not isinstance(value, list):
            return False, None
        remapped = []
        for item in value:
            if isinstance(item, dict) and item.get("id"):
                old_id = str(item["id"])
                new_id = record_id_map.get(old_id, old_id) if record_id_map else old_id
                if new_id:
                    remapped.append({"id": new_id})
        return (True, remapped) if remapped else (False, None)

    if ftype == "datetime" and isinstance(value, str):
        m = ISO_DT_RE.match(value)
        if m:
            return True, f"{m.group(1)} {m.group(2)}"
        return True, value

    if ftype == "text" and isinstance(value, str):
        style = (field_meta or {}).get("style") or {}
        if style.get("type") == "url":
            m = MD_LINK_RE.match(value.strip())
            if m:
                return True, {"link": m.group("url"), "text": m.group("url")}
    return True, value


def _build_upsert_payload(
    fields: Dict[str, Any],
    fields_schema: List[Dict[str, Any]],
    record_id_map: Optional[Dict[str, str]] = None,
    include_links: bool = True,
) -> Dict[str, Any]:
    meta_by_name = {f["name"]: f for f in fields_schema if "name" in f}
    out: Dict[str, Any] = {}
    for k, v in fields.items():
        meta = meta_by_name.get(k)
        if not include_links and (meta or {}).get("type") == "link":
            continue
        keep, clean_v = _clean_value_for_upsert(k, v, meta, record_id_map=record_id_map)
        if keep:
            out[k] = clean_v
    return out


def _convert_field_schema_for_create(
    field: Dict[str, Any],
    table_id_map: Dict[str, str],
) -> Optional[Dict[str, Any]]:
    ftype = field.get("type")
    fname = field.get("name")
    if not fname or not ftype or ftype in {"formula", "lookup", "created_at", "updated_at", "created_by", "updated_by"}:
        return None
    payload: Dict[str, Any] = {"name": fname, "type": ftype}
    if field.get("description"):
        payload["description"] = field["description"]
    if ftype == "text" and isinstance(field.get("style"), dict):
        payload["style"] = field["style"]
    elif ftype in {"number", "datetime", "auto_number"} and isinstance(field.get("style"), dict):
        payload["style"] = field["style"]
    elif ftype == "select":
        payload["multiple"] = bool(field.get("multiple", False))
        opts = field.get("options") or []
        if opts:
            payload["options"] = [{"name": o["name"]} for o in opts if isinstance(o, dict) and o.get("name")]
    elif ftype == "link":
        old_target = str(field.get("link_table") or "")
        new_target = table_id_map.get(old_target)
        if not new_target:
            return None
        payload["link_table"] = new_target
        payload["bidirectional"] = bool(field.get("bidirectional", False))
    return payload


def restore_attachments(
    codes: Optional[List[str]] = None,
    record_ids: Optional[List[str]] = None,
    apply: bool = False,
    vault_dir: Optional[str | Path] = None,
    config_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """L1b: 将本机 vault/media/ 保存的关键帧压缩为 720px 回传至飞书 01 表。"""
    init_vault(vault_dir)
    cfg = load_config(config_path)
    base_token = cfg["base_token"]
    tbl01 = cfg["tables"]["videos"]
    live_recs = fetch_all_records(base_token, tbl01)
    code_to_rid = {extract_video_code(r["fields"]): r["record_id"] for r in live_recs if extract_video_code(r["fields"])}

    target_rids: List[Tuple[str, str]] = []
    if record_ids:
        for rid in record_ids:
            target_rids.append((rid, ""))
    if codes:
        for c in codes:
            if c in code_to_rid:
                target_rids.append((code_to_rid[c], c))

    plan: List[Dict[str, Any]] = []
    with get_conn(vault_dir) as conn:
        for rid, code in target_rids:
            rows = conn.execute(
                "SELECT DISTINCT local_path, orig_name FROM media_assets WHERE record_id=? OR (video_code!='' AND video_code=?)",
                (rid, code),
            ).fetchall()
            local_files = [r["local_path"] for r in rows if Path(r["local_path"]).is_file()]
            if local_files:
                plan.append({"record_id": rid, "video_code": code, "files": local_files})

    if not apply:
        return {"ok": True, "dry_run": True, "targets": plan}

    uploaded = 0
    for item in plan:
        with tempfile.TemporaryDirectory() as td:
            args = [
                "base", "+record-upload-attachment",
                "--base-token", base_token,
                "--table-id", tbl01,
                "--record-id", item["record_id"],
                "--field-id", "原片关键帧截图",
            ]
            for idx, src in enumerate(item["files"], start=1):
                dst = os.path.join(td, f"{idx:02d}_{Path(src).stem[:24]}.jpg")
                compress_image_for_feishu(src, dst)
                args.extend(["--file", f"./{os.path.basename(dst)}"])
            run_lark_cli(args, cwd=td)
            uploaded += len(item["files"])
    return {"ok": True, "dry_run": False, "restored_records": len(plan), "uploaded_files": uploaded}


def compact_vault(
    vault_dir: Optional[str | Path] = None,
    max_dim: int = DEFAULT_MEDIA_MAX_DIM,
    quality: int = DEFAULT_MEDIA_QUALITY,
    keep_revisions: int = 20,
) -> Dict[str, Any]:
    """原地极限瘦身：重压媒体图片并清孤儿、zlib 压缩 SQLite 存量文本、裁剪过旧修订、level=9 重压快照并 VACUUM。"""
    init_vault(vault_dir)
    paths = _vault_paths(vault_dir)

    def _dir_size(d: Path) -> int:
        return sum(f.stat().st_size for f in d.rglob("*") if f.is_file()) if d.is_dir() else 0

    def _db_total_size() -> int:
        return sum(
            (paths["root"] / name).stat().st_size
            for name in ("vault.db", "vault.db-wal", "vault.db-shm")
            if (paths["root"] / name).is_file()
        )

    media_before = _dir_size(paths["media"])
    snap_before = _dir_size(paths["snapshots"])
    db_before = _db_total_size()

    # 1) 压缩存量媒体文件（原 PNG / 高分 JPG -> 640px JPEG 68）并在内存准备更新清单
    media_updates: List[Dict[str, Any]] = []
    with get_conn(vault_dir) as conn:
        rows = conn.execute(
            "SELECT sha256, record_id, video_code, orig_name, file_token, local_path, size_bytes, created_at FROM media_assets"
        ).fetchall()

    with tempfile.TemporaryDirectory() as td:
        for idx, r in enumerate(rows):
            old_p = r["local_path"]
            if not old_p or not os.path.isfile(old_p):
                continue
            tmp_jpg = os.path.join(td, f"{idx:04d}.jpg")
            compress_image_for_feishu(old_p, tmp_jpg, max_dim=max_dim, quality=quality)
            new_sha = sha256_file(tmp_jpg)
            new_dst = paths["media"] / f"{new_sha}.jpg"
            if not new_dst.exists():
                shutil.copy2(tmp_jpg, new_dst)
            media_updates.append({
                "sha256": new_sha,
                "record_id": r["record_id"],
                "video_code": r["video_code"] or "",
                "orig_name": r["orig_name"] or "",
                "file_token": r["file_token"] or "",
                "local_path": str(new_dst),
                "size_bytes": new_dst.stat().st_size,
                "created_at": r["created_at"],
            })

    recompressed_images = len(media_updates)
    packed_db_rows = 0
    pruned_revisions = 0

    with get_conn(vault_dir) as conn:
        if media_updates:
            conn.execute("DELETE FROM media_assets")
            for u in media_updates:
                conn.execute(
                    """
                    INSERT INTO media_assets(sha256, record_id, video_code, orig_name, file_token, local_path, size_bytes, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(sha256, record_id) DO UPDATE SET
                        video_code=CASE WHEN excluded.video_code != '' THEN excluded.video_code ELSE media_assets.video_code END,
                        file_token=CASE WHEN excluded.file_token != '' THEN excluded.file_token ELSE media_assets.file_token END,
                        local_path=excluded.local_path,
                        size_bytes=excluded.size_bytes
                    """,
                    (
                        u["sha256"], u["record_id"], u["video_code"], u["orig_name"],
                        u["file_token"], u["local_path"], u["size_bytes"], u["created_at"],
                    ),
                )

        # 2) 压缩存量明文文本列
        for r in conn.execute("SELECT table_key, fields_json FROM table_schemas").fetchall():
            if not _is_packed(r["fields_json"]):
                conn.execute(
                    "UPDATE table_schemas SET fields_json=? WHERE table_key=?",
                    (pack_text(unpack_text(r["fields_json"])), r["table_key"]),
                )
                packed_db_rows += 1

        for r in conn.execute("SELECT table_id, record_id, fields_json FROM records_current").fetchall():
            if not _is_packed(r["fields_json"]):
                conn.execute(
                    "UPDATE records_current SET fields_json=? WHERE table_id=? AND record_id=?",
                    (pack_text(unpack_text(r["fields_json"])), r["table_id"], r["record_id"]),
                )
                packed_db_rows += 1

        for r in conn.execute("SELECT id, fields_json FROM record_revisions").fetchall():
            if not _is_packed(r["fields_json"]):
                conn.execute(
                    "UPDATE record_revisions SET fields_json=? WHERE id=?",
                    (pack_text(unpack_text(r["fields_json"])), r["id"]),
                )
                packed_db_rows += 1

        for r in conn.execute("SELECT node_token, xml_content, md_content FROM wiki_docs").fetchall():
            if not _is_packed(r["xml_content"]) or not _is_packed(r["md_content"]):
                conn.execute(
                    "UPDATE wiki_docs SET xml_content=?, md_content=? WHERE node_token=?",
                    (pack_text(unpack_text(r["xml_content"])), pack_text(unpack_text(r["md_content"])), r["node_token"]),
                )
                packed_db_rows += 1

        for r in conn.execute("SELECT id, xml_content, md_content FROM wiki_revisions").fetchall():
            if not _is_packed(r["xml_content"]) or not _is_packed(r["md_content"]):
                conn.execute(
                    "UPDATE wiki_revisions SET xml_content=?, md_content=? WHERE id=?",
                    (pack_text(unpack_text(r["xml_content"])), pack_text(unpack_text(r["md_content"])), r["id"]),
                )
                packed_db_rows += 1

        # 3) 对同一记录历史版本超出上限的中间修订进行裁剪（保留最早 1 版 + 最新 N-1 版）
        if keep_revisions > 1:
            pairs = conn.execute("SELECT DISTINCT table_id, record_id FROM record_revisions").fetchall()
            for p in pairs:
                rev_ids = [
                    row["id"] for row in conn.execute(
                        "SELECT id FROM record_revisions WHERE table_id=? AND record_id=? ORDER BY id ASC",
                        (p["table_id"], p["record_id"]),
                    ).fetchall()
                ]
                if len(rev_ids) > keep_revisions:
                    keep_set = {rev_ids[0]} | set(rev_ids[-(keep_revisions - 1):])
                    to_del = [rid for rid in rev_ids if rid not in keep_set]
                    conn.executemany("DELETE FROM record_revisions WHERE id=?", [(x,) for x in to_del])
                    pruned_revisions += len(to_del)

        active_paths = {
            os.path.abspath(row["local_path"])
            for row in conn.execute("SELECT local_path FROM media_assets").fetchall()
        }

    # 删除不再被引用的旧大图 / PNG
    removed_orphan_files = 0
    for f in paths["media"].iterdir():
        if f.is_file() and os.path.abspath(str(f)) not in active_paths:
            f.unlink()
            removed_orphan_files += 1

    # 4) 以 level=9 + 紧凑 JSON 重压历史快照
    recompressed_snapshots = 0
    for gz in sorted(paths["snapshots"].glob("*.json.gz")):
        with gzip.open(gz, "rt", encoding="utf-8") as rf:
            snap_obj = json.load(rf)
        tmp_gz = gz.with_suffix(".gz.tmp")
        with gzip.open(tmp_gz, "wt", encoding="utf-8", compresslevel=9) as wf:
            json.dump(snap_obj, wf, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp_gz, gz)
        recompressed_snapshots += 1

    # 5) 独立无事务连接执行 WAL checkpoint + VACUUM 彻底收缩 vault.db 物理体积
    vconn = sqlite3.connect(str(paths["db"]), isolation_level=None, timeout=30.0)
    try:
        vconn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
        vconn.execute("VACUUM;")
        vconn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
    finally:
        vconn.close()

    media_after = _dir_size(paths["media"])
    snap_after = _dir_size(paths["snapshots"])
    db_after = _db_total_size()
    total_before = media_before + snap_before + db_before
    total_after = media_after + snap_after + db_after
    saved_pct = round((1.0 - (total_after / total_before)) * 100.0, 1) if total_before > 0 else 0.0

    return {
        "ok": True,
        "max_dim": max_dim,
        "quality": quality,
        "recompressed_images": recompressed_images,
        "removed_orphan_files": removed_orphan_files,
        "packed_db_rows": packed_db_rows,
        "pruned_revisions": pruned_revisions,
        "recompressed_snapshots": recompressed_snapshots,
        "media_before_bytes": media_before,
        "media_after_bytes": media_after,
        "db_before_bytes": db_before,
        "db_after_bytes": db_after,
        "snapshots_before_bytes": snap_before,
        "snapshots_after_bytes": snap_after,
        "total_before_bytes": total_before,
        "total_after_bytes": total_after,
        "saved_pct": saved_pct,
    }


def restore_records(
    table_spec: str,
    codes: Optional[List[str]] = None,
    record_ids: Optional[List[str]] = None,
    snapshot_id: Optional[str] = None,
    apply: bool = False,
    vault_dir: Optional[str | Path] = None,
    config_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """L1: 从快照恢复指定表的整行或被篡改单元格（自动过滤只读字段）。"""
    cfg = load_config(config_path)
    table_key, table_id = resolve_table_id(cfg, table_spec)
    base_token = cfg["base_token"]
    snap = load_snapshot_payload(snapshot_id=snapshot_id, vault_dir=vault_dir)
    t_snap = (snap.get("tables") or {}).get(table_key)
    if not t_snap:
        raise KeyError(f"快照 {snap['snapshot_id']} 中不存在表 {table_key}")

    fields_schema = t_snap.get("fields") or []
    snap_records = t_snap.get("records") or []
    code_set = set(codes or [])
    rid_set = set(record_ids or [])

    selected: List[Dict[str, Any]] = []
    for rec in snap_records:
        rid = rec["record_id"]
        vcode = extract_video_code(rec.get("fields") or {})
        if not code_set and not rid_set:
            selected.append(rec)
        elif (rid in rid_set) or (vcode and vcode in code_set):
            selected.append(rec)

    live_rids = {r["record_id"] for r in fetch_all_records(base_token, table_id)}
    plan = [
        {
            "record_id": r["record_id"],
            "video_code": extract_video_code(r.get("fields") or {}),
            "mode": "overwrite_existing" if r["record_id"] in live_rids else "recreate_deleted",
        }
        for r in selected
    ]
    if not apply:
        return {
            "ok": True,
            "level": "L1_records",
            "dry_run": True,
            "snapshot_id": snap["snapshot_id"],
            "table_key": table_key,
            "table_id": table_id,
            "target_count": len(plan),
            "targets": plan,
        }

    restored = 0
    for rec in selected:
        rid = rec["record_id"]
        clean_fields = _build_upsert_payload(rec.get("fields") or {}, fields_schema, include_links=True)
        args = [
            "base", "+record-upsert",
            "--base-token", base_token,
            "--table-id", table_id,
            "--json", json.dumps(clean_fields, ensure_ascii=False),
        ]
        if rid in live_rids:
            args.extend(["--record-id", rid])
        run_lark_cli(args)
        restored += 1

    return {
        "ok": True,
        "level": "L1_records",
        "dry_run": False,
        "snapshot_id": snap["snapshot_id"],
        "table_key": table_key,
        "restored_count": restored,
    }


def _update_config_and_capabilities(
    new_base_token: Optional[str],
    new_table_map: Dict[str, str],
    config_path: Optional[Path] = None,
) -> List[str]:
    updated_files: List[str] = []
    cfg_p = config_path or DEFAULT_CONFIG_PATH
    cfg = load_config(cfg_p)
    if new_base_token:
        cfg["base_token"] = new_base_token
    for k, tid in new_table_map.items():
        cfg.setdefault("tables", {})[k] = tid
    with open(cfg_p, "w", encoding="utf-8") as wf:
        json.dump(cfg, wf, ensure_ascii=False, indent=2)
    updated_files.append(str(cfg_p))

    if BOARD_CAPABILITIES_DIR.is_dir():
        for t_key, tid in new_table_map.items():
            cap_name = CAPABILITY_FILE_MAP.get(t_key)
            if not cap_name:
                continue
            cap_p = BOARD_CAPABILITIES_DIR / cap_name
            if not cap_p.is_file():
                continue
            with open(cap_p, "r", encoding="utf-8") as rf:
                cap = json.load(rf)
            fv = cap.setdefault("formValue", {})
            if new_base_token:
                fv["appToken"] = new_base_token
            fv["tableID"] = tid
            with open(cap_p, "w", encoding="utf-8") as wf:
                json.dump(cap, wf, ensure_ascii=False, indent=2)
            updated_files.append(str(cap_p))
    return updated_files


def restore_table(
    table_spec: str,
    target_base_token: Optional[str] = None,
    snapshot_id: Optional[str] = None,
    update_config: bool = False,
    apply: bool = False,
    vault_dir: Optional[str | Path] = None,
    config_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """L2: 从快照字段 schema 与枚举重建单表并全量导回记录。"""
    cfg = load_config(config_path)
    base_token = target_base_token or cfg["base_token"]
    table_key = TABLE_KEY_ALIASES.get(table_spec.lower(), table_spec)
    snap = load_snapshot_payload(snapshot_id=snapshot_id, vault_dir=vault_dir)
    t_snap = (snap.get("tables") or {}).get(table_key)
    if not t_snap:
        raise KeyError(f"快照 {snap['snapshot_id']} 中不存在表 {table_key}")

    table_id_map = {t["table_id"]: cfg["tables"][k] for k, t in (snap.get("tables") or {}).items() if k in cfg.get("tables", {})}
    create_fields = []
    for f in t_snap.get("fields") or []:
        conv = _convert_field_schema_for_create(f, table_id_map)
        if conv:
            create_fields.append(conv)

    if not apply:
        return {
            "ok": True,
            "level": "L2_table",
            "dry_run": True,
            "snapshot_id": snap["snapshot_id"],
            "target_base_token": base_token,
            "table_key": table_key,
            "table_name": t_snap.get("table_name"),
            "field_count": len(create_fields),
            "record_count": len(t_snap.get("records") or []),
        }

    resp = run_lark_cli([
        "base", "+table-create",
        "--base-token", base_token,
        "--name", str(t_snap.get("table_name") or table_key),
        "--fields", json.dumps(create_fields, ensure_ascii=False),
    ])
    new_tid = str((resp.get("data") or {}).get("table_id") or "")
    if not new_tid:
        raise RuntimeError(f"建表未返回 table_id: {resp}")

    new_records = [
        {"fields": _build_upsert_payload(r.get("fields") or {}, t_snap.get("fields") or [], include_links=True)}
        for r in (t_snap.get("records") or [])
    ]
    imported = 0
    for start in range(0, len(new_records), 100):
        chunk = new_records[start : start + 100]
        with tempfile.TemporaryDirectory() as td:
            jf = os.path.join(td, "batch.json")
            with open(jf, "w", encoding="utf-8") as wf:
                json.dump({"records": chunk}, wf, ensure_ascii=False)
            run_lark_cli([
                "base", "+record-batch-create",
                "--base-token", base_token,
                "--table-id", new_tid,
                "--json", "@./batch.json",
            ], cwd=td)
        imported += len(chunk)

    updated = _update_config_and_capabilities(None, {table_key: new_tid}, config_path=config_path) if update_config else []
    return {
        "ok": True,
        "level": "L2_table",
        "dry_run": False,
        "snapshot_id": snap["snapshot_id"],
        "table_key": table_key,
        "new_table_id": new_tid,
        "imported_records": imported,
        "updated_config_files": updated,
    }


def restore_base(
    base_name: str = "TK短视频素材库（灾备重建）",
    snapshot_id: Optional[str] = None,
    update_config: bool = False,
    apply: bool = False,
    vault_dir: Optional[str | Path] = None,
    config_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """L3: 整库重建（01 -> 02/03/04/06 顺序建表、映射跨表关联 ID、回传可用关键帧）。"""
    snap = load_snapshot_payload(snapshot_id=snapshot_id, vault_dir=vault_dir)
    tables = snap.get("tables") or {}
    order = [k for k in ("videos", "assets", "scripts", "tasks", "strategies") if k in tables]
    if not apply:
        return {
            "ok": True,
            "level": "L3_base",
            "dry_run": True,
            "snapshot_id": snap["snapshot_id"],
            "new_base_name": base_name,
            "table_order": order,
            "total_records": sum(len(tables[k].get("records") or []) for k in order),
        }

    first_key = order[0]
    first_fields = [
        conv for conv in (_convert_field_schema_for_create(f, {}) for f in (tables[first_key].get("fields") or []))
        if conv and conv.get("type") != "link"
    ]
    create_resp = run_lark_cli([
        "base", "+base-create",
        "--name", base_name,
        "--table-name", str(tables[first_key].get("table_name") or first_key),
        "--fields", json.dumps(first_fields, ensure_ascii=False),
        "--time-zone", "Asia/Shanghai",
    ])
    cdata = create_resp.get("data") or {}
    new_base = str(cdata.get("app_token") or cdata.get("base_token") or "")
    new_table_map: Dict[str, str] = {first_key: str(cdata.get("default_table_id") or "")}
    old_to_new_tid = {tables[first_key]["table_id"]: new_table_map[first_key]}

    for k in order[1:]:
        f_list = [
            conv for conv in (_convert_field_schema_for_create(f, old_to_new_tid) for f in (tables[k].get("fields") or []))
            if conv
        ]
        t_resp = run_lark_cli([
            "base", "+table-create",
            "--base-token", new_base,
            "--name", str(tables[k].get("table_name") or k),
            "--fields", json.dumps(f_list, ensure_ascii=False),
        ])
        new_tid = str((t_resp.get("data") or {}).get("table_id") or "")
        new_table_map[k] = new_tid
        old_to_new_tid[tables[k]["table_id"]] = new_tid

    old_to_new_rid: Dict[str, str] = {}
    for k in order:
        new_tid = new_table_map[k]
        schema = tables[k].get("fields") or []
        for rec in tables[k].get("records") or []:
            payload = _build_upsert_payload(rec.get("fields") or {}, schema, record_id_map=old_to_new_rid, include_links=True)
            u_resp = run_lark_cli([
                "base", "+record-upsert",
                "--base-token", new_base,
                "--table-id", new_tid,
                "--json", json.dumps(payload, ensure_ascii=False),
            ])
            new_rid = str(((u_resp.get("data") or {}).get("record") or {}).get("record_id") or (u_resp.get("data") or {}).get("record_id") or "")
            if new_rid:
                old_to_new_rid[rec["record_id"]] = new_rid

    updated = _update_config_and_capabilities(new_base, new_table_map, config_path=config_path) if update_config else []
    return {
        "ok": True,
        "level": "L3_base",
        "dry_run": False,
        "snapshot_id": snap["snapshot_id"],
        "new_base_token": new_base,
        "new_table_map": new_table_map,
        "remapped_records": len(old_to_new_rid),
        "updated_config_files": updated,
    }


def restore_wiki(
    node_token: Optional[str] = None,
    restore_all_docs: bool = False,
    space_id: str = DEFAULT_WIKI_SPACE_ID,
    recreate_space_name: Optional[str] = None,
    snapshot_id: Optional[str] = None,
    apply: bool = False,
    vault_dir: Optional[str | Path] = None,
) -> Dict[str, Any]:
    """L4: 从快照 XML 恢复单篇或全部知识库文档（支持重建新知识空间）。"""
    snap = load_snapshot_payload(snapshot_id=snapshot_id, vault_dir=vault_dir)
    docs = snap.get("wiki_docs") or []
    if node_token and not restore_all_docs:
        targets = [d for d in docs if d.get("node_token") == node_token or d.get("obj_token") == node_token]
    else:
        targets = docs

    if not apply:
        return {
            "ok": True,
            "level": "L4_wiki",
            "dry_run": True,
            "snapshot_id": snap["snapshot_id"],
            "target_space_id": space_id,
            "recreate_space_name": recreate_space_name,
            "docs": [
                {"node_token": d["node_token"], "title": d["title"], "xml_chars": len(d.get("xml_content") or "")}
                for d in targets
            ],
        }

    target_space = space_id
    if recreate_space_name:
        sp_resp = run_lark_cli(["wiki", "+space-create", "--name", recreate_space_name])
        target_space = str(((sp_resp.get("data") or {}).get("space") or {}).get("space_id") or (sp_resp.get("data") or {}).get("space_id") or "")

    restored_docs: List[Dict[str, str]] = []
    for d in targets:
        node_resp = run_lark_cli([
            "wiki", "+node-create",
            "--space-id", target_space,
            "--obj-type", "docx",
            "--title", str(d.get("title") or "恢复文档"),
        ])
        ndata = (node_resp.get("data") or {}).get("node") or (node_resp.get("data") or {})
        new_obj = str(ndata.get("obj_token") or "")
        new_node = str(ndata.get("node_token") or "")
        with tempfile.TemporaryDirectory() as td:
            xf = os.path.join(td, "restore.xml")
            with open(xf, "w", encoding="utf-8") as wf:
                wf.write(d.get("xml_content") or "")
            run_lark_cli([
                "docs", "+update",
                "--doc", new_obj,
                "--command", "overwrite",
                "--content", "@./restore.xml",
            ], cwd=td)
        restored_docs.append({"title": d.get("title", ""), "node_token": new_node, "obj_token": new_obj})

    return {
        "ok": True,
        "level": "L4_wiki",
        "dry_run": False,
        "snapshot_id": snap["snapshot_id"],
        "space_id": target_space,
        "restored_docs": restored_docs,
    }


def _parse_csv_arg(val: Optional[str]) -> Optional[List[str]]:
    if not val:
        return None
    parts = [x.strip() for x in val.split(",") if x.strip()]
    return parts or None


def build_cli() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="TK 短视频工作台 0-Token 本地保险箱与 4 级灾备恢复 CLI")
    p.add_argument("--vault-dir", default=str(DEFAULT_VAULT_DIR), help="保险箱目录路径")
    p.add_argument("--backup-all", action="store_true", help="全量快照 5 张表结构+数据+知识库 XML/MD")
    p.add_argument("--compact-vault", action="store_true", help="原地高压缩清理本地图片、SQLite 文本列与历史快照")
    p.add_argument("--max-dim", type=int, default=DEFAULT_MEDIA_MAX_DIM, help="本地/飞书关键帧图片最大边像素")
    p.add_argument("--quality", type=int, default=DEFAULT_MEDIA_QUALITY, help="JPEG 压缩质量 (1-100)")
    p.add_argument("--keep-revisions", type=int, default=20, help="每条记录保留的最大历史修订条数")
    p.add_argument("--include-attachments", action="store_true", help="联合归档 01 表缺失本地副本的关键帧附件")
    p.add_argument("--label", default="manual", help="快照标签")
    p.add_argument("--diff", action="store_true", help="对比线上飞书数据/知识库与本地最近快照差异")
    p.add_argument("--prune-cold-attachments", action="store_true", help="清理超出热水位冷记录云端附件")
    p.add_argument("--keep-hot", type=int, default=200, help="云端保留关键帧附件的最新热记录条数")
    p.add_argument("--restore-attachments", action="store_true", help="L1b: 回传本机保存的 720px 关键帧到 01 表")
    p.add_argument("--restore-records", action="store_true", help="L1: 恢复被误删/误改的记录行或单元格")
    p.add_argument("--restore-table", action="store_true", help="L2: 从备份 schema 重建整张表")
    p.add_argument("--restore-base", action="store_true", help="L3: 整库重建（含跨表 link 映射）")
    p.add_argument("--restore-wiki", action="store_true", help="L4: 恢复被删知识库文档或重立空间")
    p.add_argument("--table", default="", help="目标表 (01/02/03/04/06/videos/assets/scripts/tasks/strategies/tbl...)")
    p.add_argument("--codes", default="", help="视频编号列表，逗号分隔，如 105,106")
    p.add_argument("--record-ids", default="", help="record_id 列表，逗号分隔")
    p.add_argument("--node-token", default="", help="知识库节点 node_token（不传需配合 --all）")
    p.add_argument("--all", dest="all_docs", action="store_true", help="恢复快照内全部知识库文档")
    p.add_argument("--space-id", default=DEFAULT_WIKI_SPACE_ID, help="目标知识库 space_id")
    p.add_argument("--recreate-space", default="", help="创建全新知识空间名（可选）")
    p.add_argument("--base-token", default="", help="L2 重建表时的目标 base_token")
    p.add_argument("--base-name", default="TK短视频素材库（灾备重建）", help="L3 新建多维表格名称")
    p.add_argument("--snapshot", default="", help="指定 snapshot_id 或 .json.gz 路径")
    p.add_argument("--update-config", action="store_true", help="L2/L3 真实重建后自动写回 config.json 与妙搭 capabilities JSON")
    p.add_argument("--dry-run", action="store_true", help="仅预演输出计划（所有恢复/清理命令默认预演）")
    p.add_argument("--apply", action="store_true", help="确认执行真实写入/清理/重建")
    return p


def main() -> int:
    args = build_cli().parse_args()
    do_apply = bool(args.apply and not args.dry_run)
    snap_arg = args.snapshot or None

    if args.backup_all:
        res = backup_all(
            label=args.label,
            include_attachments=args.include_attachments,
            wiki_space_id=args.space_id,
            vault_dir=args.vault_dir,
        )
    elif args.compact_vault:
        res = compact_vault(
            vault_dir=args.vault_dir,
            max_dim=args.max_dim,
            quality=args.quality,
            keep_revisions=args.keep_revisions,
        )
    elif args.diff:
        res = compute_diff(snapshot_id=snap_arg, wiki_space_id=args.space_id, vault_dir=args.vault_dir)
    elif args.prune_cold_attachments:
        res = prune_cold_attachments(keep_hot=args.keep_hot, apply=do_apply, vault_dir=args.vault_dir)
    elif args.restore_attachments:
        res = restore_attachments(
            codes=_parse_csv_arg(args.codes),
            record_ids=_parse_csv_arg(args.record_ids),
            apply=do_apply,
            vault_dir=args.vault_dir,
        )
    elif args.restore_records:
        if not args.table:
            raise SystemExit("--restore-records 需要指定 --table <01|02|03|04|06>")
        res = restore_records(
            table_spec=args.table,
            codes=_parse_csv_arg(args.codes),
            record_ids=_parse_csv_arg(args.record_ids),
            snapshot_id=snap_arg,
            apply=do_apply,
            vault_dir=args.vault_dir,
        )
    elif args.restore_table:
        if not args.table:
            raise SystemExit("--restore-table 需要指定 --table <01|02|03|04|06>")
        res = restore_table(
            table_spec=args.table,
            target_base_token=args.base_token or None,
            snapshot_id=snap_arg,
            update_config=args.update_config,
            apply=do_apply,
            vault_dir=args.vault_dir,
        )
    elif args.restore_base:
        res = restore_base(
            base_name=args.base_name,
            snapshot_id=snap_arg,
            update_config=args.update_config,
            apply=do_apply,
            vault_dir=args.vault_dir,
        )
    elif args.restore_wiki:
        res = restore_wiki(
            node_token=args.node_token or None,
            restore_all_docs=args.all_docs,
            space_id=args.space_id,
            recreate_space_name=args.recreate_space or None,
            snapshot_id=snap_arg,
            apply=do_apply,
            vault_dir=args.vault_dir,
        )
    else:
        init_vault(args.vault_dir)
        res = {"ok": True, "vault_dir": args.vault_dir, "message": "vault initialized"}

    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
