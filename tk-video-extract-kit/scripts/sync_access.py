#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""飞书知识库成员 → 妙搭看板白名单（specific）双端权限同步工具。

用法：
  1. 预览同步（不修改线上）：
     python3 sync_access.py --dry-run
  2. 将飞书知识库成员名单同步为妙搭看板白名单（在知识库增删人后执行）：
     python3 sync_access.py --sync
  3. 一键给指定 open_id 同时授权知识库(member)与妙搭看板：
     python3 sync_access.py --grant ou_xxx
  4. 一键从知识库与妙搭看板同时移除指定 open_id：
     python3 sync_access.py --revoke ou_xxx
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from typing import Any, Dict, List

APP_ID = "YOUR_MIAODA_APP_ID"
WIKI_SPACE_ID = "YOUR_WIKI_SPACE_ID"
OWNER_OPEN_ID = "YOUR_OWNER_OPEN_ID"


def _lark_env() -> Dict[str, str]:
    env = dict(os.environ)
    for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy"):
        env.pop(k, None)
    env["LARK_CLI_NO_PROXY"] = "1"
    env["LARK_CLI_NO_PROXY_WARN"] = "1"
    env["LARKSUITE_CLI_NO_UPDATE_NOTIFIER"] = "1"
    return env


def _run_lark(args: List[str]) -> Dict[str, Any]:
    res = subprocess.run(
        ["lark-cli", *args],
        env=_lark_env(),
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode != 0:
        raise RuntimeError(f"lark-cli {' '.join(args[:3])} 失败: {res.stderr.strip() or res.stdout.strip()}")
    return json.loads(res.stdout)


def list_wiki_member_open_ids() -> List[str]:
    data = _run_lark([
        "wiki", "+member-list",
        "--space-id", WIKI_SPACE_ID,
        "--as", "user",
        "--format", "json",
    ])
    members = (data.get("data") or {}).get("members") or []
    ids = [
        str(m.get("member_id")).strip()
        for m in members
        if str(m.get("member_type") or "") == "openid" and str(m.get("member_id") or "").strip()
    ]
    if OWNER_OPEN_ID not in ids:
        ids.insert(0, OWNER_OPEN_ID)
    return list(dict.fromkeys(ids))


def sync_wiki_to_miaoda(dry_run: bool = False) -> Dict[str, Any]:
    open_ids = list_wiki_member_open_ids()
    targets = [{"type": "user", "id": oid} for oid in open_ids]
    cmd = [
        "apps", "+access-scope-set",
        "--app-id", APP_ID,
        "--scope", "specific",
        "--targets", json.dumps(targets, ensure_ascii=False),
        "--as", "user",
        "--format", "json",
    ]
    if dry_run:
        cmd.append("--dry-run")
        res = subprocess.run(["lark-cli", *cmd], env=_lark_env(), capture_output=True, text=True, check=False)
        return {
            "ok": res.returncode == 0,
            "dry_run": True,
            "wiki_space_id": WIKI_SPACE_ID,
            "app_id": APP_ID,
            "synced_open_ids": open_ids,
            "preview": res.stdout.strip(),
        }
    out = _run_lark(cmd)
    return {
        "ok": bool(out.get("ok")),
        "dry_run": False,
        "wiki_space_id": WIKI_SPACE_ID,
        "app_id": APP_ID,
        "synced_open_ids": open_ids,
    }


def grant_user(open_id: str, role: str = "member", dry_run: bool = False) -> Dict[str, Any]:
    oid = open_id.strip()
    if not oid.startswith("ou_"):
        raise ValueError("open_id 必须以 ou_ 开头")
    if not dry_run:
        _run_lark([
            "wiki", "+member-add",
            "--space-id", WIKI_SPACE_ID,
            "--member-type", "openid",
            "--member-id", oid,
            "--role", role,
            "--as", "user",
            "--format", "json",
        ])
    return sync_wiki_to_miaoda(dry_run=dry_run)


def revoke_user(open_id: str, dry_run: bool = False) -> Dict[str, Any]:
    oid = open_id.strip()
    if oid == OWNER_OPEN_ID:
        raise ValueError("禁止移除所有者本人权限")
    if not dry_run:
        _run_lark([
            "wiki", "+member-remove",
            "--space-id", WIKI_SPACE_ID,
            "--member-type", "openid",
            "--member-id", oid,
            "--as", "user",
            "--yes",
            "--format", "json",
        ])
    return sync_wiki_to_miaoda(dry_run=dry_run)


def main() -> None:
    parser = argparse.ArgumentParser(description="同步飞书知识库成员到妙搭看板 specific 白名单")
    parser.add_argument("--sync", action="store_true", help="将当前知识库成员同步至妙搭看板白名单")
    parser.add_argument("--grant", default="", help="一键给指定 open_id 同时授权知识库与妙搭看板")
    parser.add_argument("--revoke", default="", help="一键从知识库与妙搭看板同时移除指定 open_id")
    parser.add_argument("--role", default="member", choices=["member", "admin"], help="授权知识库角色（默认 member 可编辑）")
    parser.add_argument("--dry-run", action="store_true", help="仅预览不实际写入")
    args = parser.parse_args()

    if args.grant:
        res = grant_user(args.grant, role=args.role, dry_run=args.dry_run)
    elif args.revoke:
        res = revoke_user(args.revoke, dry_run=args.dry_run)
    else:
        res = sync_wiki_to_miaoda(dry_run=args.dry_run or (not args.sync))
    print(json.dumps(res, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
