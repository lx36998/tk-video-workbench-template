#!/usr/bin/env python3
"""
One-click replication script for the TikTok Video Workbench Feishu Base tables,
Miaoda capability schemas, config.json, and local Agent skills.

Usage:
    python3 tk-video-extract-kit/scripts/setup_feishu_tables.py
    python3 tk-video-extract-kit/scripts/setup_feishu_tables.py --base-token <EXISTING_BASE_TOKEN>
    python3 tk-video-extract-kit/scripts/setup_feishu_tables.py --install-skills
"""

from __future__ import annotations

import argparse
import glob
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
KIT_DIR = REPO_ROOT / "tk-video-extract-kit"
BOARD_CAP_DIR = REPO_ROOT / "tk-video-board" / "server" / "capabilities"
SKILLS_SRC_DIR = REPO_ROOT / "skills"

# Mapping from capability filename -> config.json table key & primary field name
TABLE_SPECS = [
    {
        "cap_file": "tk_bitable_01_videos.json",
        "config_key": "01_videos",
        "table_name": "01 竞品爆款拆解表",
        "primary_field": "视频编号与标题",
    },
    {
        "cap_file": "tk_bitable_02_assets.json",
        "config_key": "02_assets",
        "table_name": "02 爆点元素资产库",
        "primary_field": "爆点名称",
    },
    {
        "cap_file": "tk_bitable_03_scripts.json",
        "config_key": "03_scripts",
        "table_name": "03 仿写拍摄脚本库",
        "primary_field": "脚本编号与标题",
    },
    {
        "cap_file": "tk_bitable_04_tasks.json",
        "config_key": "04_tasks",
        "table_name": "04 仿写内容统计表",
        "primary_field": "任务编号与成片名称",
    },
    {
        "cap_file": "tk_bitable_06_strategies.json",
        "config_key": "06_strategies",
        "table_name": "06 同款爆款汇总策略与达人Brief库",
        "primary_field": "策略名称",
    },
    {
        "cap_file": "tk_bitable_07_ai_videos.json",
        "config_key": "07_ai_videos",
        "table_name": "07 AI生视频成品库",
        "primary_field": "任务编号与名称",
    },
]

# Bidirectional link pairs across the 6 tables
# Format: (src_key, src_field_name, dst_key, dst_field_name, bidirectional)
LINK_SPECS = [
    ("01_videos", "沉淀的爆点元素", "02_assets", "来源竞品视频", True),
    ("01_videos", "裂变的仿写脚本", "03_scripts", "来源竞品视频", True),
    ("01_videos", "已拍成片数据", "04_tasks", "对标原爆款", True),
    ("02_assets", "已应用脚本", "03_scripts", "复用的爆点元素", True),
    ("03_scripts", "分发与执行记录", "04_tasks", "对应仿写脚本", True),
    ("07_ai_videos", "来源仿写脚本", "03_scripts", "AI生视频成品", True),
    ("07_ai_videos", "对标原爆款", "01_videos", "AI生视频复刻", True),
]


def run_lark_cli(args: list[str]) -> dict[str, Any]:
    cmd = ["lark-cli", *args, "--as", "user", "--format", "json"]
    env = os.environ.copy()
    for proxy_var in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
        env.pop(proxy_var, None)
    proc = subprocess.run(cmd, capture_output=True, text=True, env=env)
    if proc.returncode != 0:
        raise RuntimeError(
            f"Command failed ({proc.returncode}): {' '.join(cmd)}\n"
            f"STDOUT: {proc.stdout}\nSTDERR: {proc.stderr}"
        )
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"Invalid JSON from lark-cli: {proc.stdout}") from exc


def capability_field_to_cli_field(fld: dict[str, Any]) -> dict[str, Any] | None:
    ftype = fld.get("type")
    name = fld.get("name")
    if not name or ftype == 21:  # DuplexLink created in pass 2
        return None
    if ftype == 1:
        return {"name": name, "type": "text"}
    if ftype == 2:
        return {"name": name, "type": "number"}
    if ftype == 3:
        opts = [{"name": v} for v in (fld.get("enumValues") or [])]
        return {"name": name, "type": "select", "multiple": False, "options": opts}
    if ftype == 4:
        opts = [{"name": v} for v in (fld.get("enumValues") or [])]
        return {"name": name, "type": "select", "multiple": True, "options": opts}
    if ftype == 5:
        return {"name": name, "type": "datetime"}
    if ftype == 15:
        return {"name": name, "type": "text", "style": {"type": "url"}}
    if ftype == 17:
        return {"name": name, "type": "attachment"}
    return {"name": name, "type": "text"}


def ordered_non_link_fields(cap_data: dict[str, Any], primary_field: str) -> list[dict[str, Any]]:
    raw_fields = cap_data.get("formValue", {}).get("fields", [])
    converted: list[dict[str, Any]] = []
    primary: dict[str, Any] | None = None
    for fld in raw_fields:
        item = capability_field_to_cli_field(fld)
        if not item:
            continue
        if item["name"] == primary_field:
            primary = item
        else:
            converted.append(item)
    if primary is not None:
        return [primary, *converted]
    return converted


def extract_id(data: dict[str, Any], *keys: str) -> str:
    cur: Any = data
    if "data" in cur and isinstance(cur["data"], dict):
        cur = cur["data"]
    for k in keys:
        if isinstance(cur, dict) and k in cur and cur[k]:
            return str(cur[k])
    for sub in cur.values() if isinstance(cur, dict) else []:
        if isinstance(sub, dict):
            for k in keys:
                if k in sub and sub[k]:
                    return str(sub[k])
    raise KeyError(f"Could not find any of {keys} in response: {data}")


def create_base_if_needed(base_token: str | None, base_name: str, first_table: dict[str, Any], first_fields: list[dict[str, Any]]) -> tuple[str, str | None]:
    if base_token:
        return base_token, None
    print(f"[1/4] Creating new Feishu Base: {base_name} ...")
    res = run_lark_cli([
        "base", "+base-create",
        "--name", base_name,
        "--time-zone", "Asia/Shanghai",
        "--table-name", first_table["table_name"],
        "--fields", json.dumps(first_fields, ensure_ascii=False),
    ])
    new_base = extract_id(res, "app_token", "base_token", "token")
    first_table_id = None
    try:
        first_table_id = extract_id(res, "table_id", "default_table_id", "id")
        if first_table_id == new_base:
            first_table_id = None
    except KeyError:
        first_table_id = None
    print(f"  -> Created Base: {new_base}")
    return new_base, first_table_id


def sync_capability_files(base_token: str, table_ids: dict[str, str]) -> None:
    print("[4/4] Syncing capability JSONs & config.json ...")
    config_tables: dict[str, str] = {}
    for spec in TABLE_SPECS:
        cfg_key = spec["config_key"]
        tbl_id = table_ids[cfg_key]
        config_tables[cfg_key] = tbl_id

        field_res = run_lark_cli([
            "base", "+field-list",
            "--base-token", base_token,
            "--table-id", tbl_id,
        ])
        items = field_res.get("data", {}).get("items") or field_res.get("items") or []
        name_to_id = {
            item.get("field_name") or item.get("name"): item.get("field_id") or item.get("id")
            for item in items
            if item.get("field_name") or item.get("name")
        }

        cap_path = BOARD_CAP_DIR / spec["cap_file"]
        with open(cap_path, "r", encoding="utf-8") as f:
            cap_data = json.load(f)
        fv = cap_data.setdefault("formValue", {})
        fv["appToken"] = base_token
        fv["tableID"] = tbl_id
        for fld in fv.get("fields", []):
            fname = fld.get("name")
            if fname in name_to_id:
                fld["id"] = name_to_id[fname]
        with open(cap_path, "w", encoding="utf-8") as f:
            json.dump(cap_data, f, ensure_ascii=False, indent=2)

    cfg_path = KIT_DIR / "config.json"
    cfg_data: dict[str, Any] = {}
    example_path = KIT_DIR / "config.example.json"
    if example_path.exists():
        with open(example_path, "r", encoding="utf-8") as f:
            cfg_data = json.load(f)
    cfg_data["base_token"] = base_token
    cfg_data["tables"] = config_tables
    with open(cfg_path, "w", encoding="utf-8") as f:
        json.dump(cfg_data, f, ensure_ascii=False, indent=2)
    print(f"  -> Wrote {cfg_path}")


def install_skills() -> None:
    target_dirs = [
        Path.home() / ".agents" / "skills",
        Path.home() / ".gemini" / "skills",
    ]
    for skill_dir in sorted(SKILLS_SRC_DIR.iterdir()):
        if not skill_dir.is_dir():
            continue
        for troot in target_dirs:
            troot.mkdir(parents=True, exist_ok=True)
            dst = troot / skill_dir.name
            if dst.exists():
                shutil.rmtree(dst)
            shutil.copytree(skill_dir, dst)
            print(f"  -> Installed skill {skill_dir.name} -> {dst}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Replicate Feishu Base tables & workbench config")
    parser.add_argument("--base-token", help="Use an existing Feishu Base token instead of creating a new Base")
    parser.add_argument("--base-name", default="TikTok爆款拆解与仿写工作台", help="Name for the new Feishu Base")
    parser.add_argument("--install-skills", action="store_true", help="Copy the 5 core skills to ~/.agents/skills and ~/.gemini/skills")
    args = parser.parse_args()

    caps: dict[str, dict[str, Any]] = {}
    for spec in TABLE_SPECS:
        with open(BOARD_CAP_DIR / spec["cap_file"], "r", encoding="utf-8") as f:
            caps[spec["config_key"]] = json.load(f)

    first_spec = TABLE_SPECS[0]
    first_fields = ordered_non_link_fields(caps[first_spec["config_key"]], first_spec["primary_field"])
    base_token, first_tbl_id = create_base_if_needed(args.base_token, args.base_name, first_spec, first_fields)

    table_ids: dict[str, str] = {}
    if first_tbl_id:
        table_ids[first_spec["config_key"]] = first_tbl_id

    print("[2/4] Creating 6 Feishu Bitable tables ...")
    for spec in TABLE_SPECS:
        key = spec["config_key"]
        if key in table_ids:
            print(f"  -> {spec['table_name']} ({table_ids[key]}) [already created]")
            continue
        fields = ordered_non_link_fields(caps[key], spec["primary_field"])
        res = run_lark_cli([
            "base", "+table-create",
            "--base-token", base_token,
            "--name", spec["table_name"],
            "--fields", json.dumps(fields, ensure_ascii=False),
        ])
        tbl_id = extract_id(res, "table_id", "id")
        table_ids[key] = tbl_id
        print(f"  -> {spec['table_name']} ({tbl_id})")

    print("[3/4] Creating bidirectional link fields ...")
    for src_key, src_field, dst_key, dst_field, bidir in LINK_SPECS:
        payload: dict[str, Any] = {
            "name": src_field,
            "type": "link",
            "link_table": table_ids[dst_key],
            "bidirectional": bidir,
        }
        if bidir:
            payload["bidirectional_link_field_name"] = dst_field
        try:
            run_lark_cli([
                "base", "+field-create",
                "--base-token", base_token,
                "--table-id", table_ids[src_key],
                "--json", json.dumps(payload, ensure_ascii=False),
            ])
            print(f"  -> Linked {src_key}.{src_field} <-> {dst_key}.{dst_field}")
        except RuntimeError as exc:
            print(f"  [WARN] Link {src_key}.{src_field} skipped/failed: {exc}", file=sys.stderr)

    sync_capability_files(base_token, table_ids)

    if args.install_skills:
        print("[+] Installing 5 core skills ...")
        install_skills()

    print("\nDone! Replication complete.")
    print(f"  Feishu Base URL: https://feishu.cn/base/{base_token}")
    print(f"  Config file:     {KIT_DIR / 'config.json'}")
    print("  Next: copy tk-video-extract-kit/.env.example -> .env and fill ARK_API_KEY, then start tk-video-board.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
