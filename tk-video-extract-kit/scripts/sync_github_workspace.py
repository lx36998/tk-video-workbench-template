#!/usr/bin/env python3
from __future__ import annotations

"""
TK 短视频工作台 — 一键脱敏同步并推送 GitHub 私有仓库（断额度无缝接力 / 跨 Agent 灾备）

功能：
1. 可选先运行 0-Token `vault_manager.py --backup-all` 刷新最新飞书 5 张表与知识库压缩快照。
2. 将工作台核心资产以“解引用软链接 + 严格脱敏过滤”的方式镜像到 `github-vault/`：
   - `bot-config/`: AGENTS.md / SOUL.md / MEMORY.md / CLAUDE.md / bot.json / memory/
   - `skills/bot-skills/`: bots/1/skills/（实体复制，去掉 .git）
   - `skills/global-gemini-skills/`: ~/.gemini/skills/ 下的短视频/拆解技能
   - `tk-video-extract-kit/`: 完整提取、分析、防幻觉校验与飞书同步工具（不含 .env / vault/media / cache）
   - `tk-video-board/`: 妙搭看板源码 client/server/shared/scripts（不含 .git / .env* / node_modules / dist）
   - `feishu-backup/`: 最新压缩飞书多维表格+知识库快照（latest_snapshot.json.gz + pre_wiki_consolidation 归档）
3. 执行双层密钥扫描（环境真实密钥精确串 + 常见私钥/Token 正则），命中即阻断提交。
4. 自动执行 git add -A && git commit && git push origin main（若有变更）。
"""

import argparse
import datetime
import gzip
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

SCRIPTS_DIR = Path(__file__).resolve().parent
KIT_ROOT = SCRIPTS_DIR.parent
BOT_HOME = KIT_ROOT.parent
GEMINI_SKILLS_DIR = Path.home() / ".gemini" / "skills"
DEFAULT_MIRROR_DIR = BOT_HOME / "github-vault"
SNAPSHOTS_DIR = KIT_ROOT / "vault" / "snapshots"

GLOBAL_GEMINI_SKILL_NAMES = (
    "multi-platform-video-extract",
    "review-analyzer-voc",
    "tk-breakdown-to-feishu",
)

BOT_CONFIG_ITEMS = (
    "AGENTS.md",
    "CLAUDE.md",
    "MEMORY.md",
    "SOUL.md",
    "bot.json",
    "memory",
)

SENSITIVE_ENV_FILES = (
    KIT_ROOT / ".env",
    BOT_HOME / "tk-video-board" / ".env",
    BOT_HOME / "tk-video-board" / ".env.local",
)

SECRET_REGEXES: List[Tuple[str, re.Pattern[str]]] = [
    ("GitHub Token", re.compile(r"\b(?:gho|ghp|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b")),
    ("OpenAI/Ark SK Key", re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b")),
    ("AWS Access Key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("Private Key Header", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----")),
]

SKIP_SCAN_EXTS = {".gz", ".png", ".jpg", ".jpeg", ".webp", ".ico", ".woff", ".woff2", ".pdf", ".pyc"}
FORBIDDEN_FILENAMES = {".env", ".env.local", ".env.production", ".env.development", "CODEBUDDY.local.md"}


def _now_str() -> str:
    return datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _run(cmd: List[str], cwd: Optional[Path] = None, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else None,
        capture_output=True,
        text=True,
        check=check,
    )


def _rsync_dir(src: Path, dst: Path, excludes: List[str], includes: Optional[List[str]] = None) -> None:
    if not src.exists():
        return
    dst.mkdir(parents=True, exist_ok=True)
    cmd = ["rsync", "-aL", "--delete"]
    for inc in (includes or []):
        cmd.extend(["--include", inc])
    for ex in excludes:
        cmd.extend(["--exclude", ex])
    cmd.extend([f"{src}/", f"{dst}/"])
    _run(cmd)


def _load_live_secret_values() -> Set[str]:
    """仅用于内存比对拦截，绝不落盘或打印。"""
    secrets: Set[str] = set()
    sensitive_keys = ("KEY", "SECRET", "TOKEN", "PASSWORD", "DATABASE_URL", "CONNECT_URL")
    for env_file in SENSITIVE_ENV_FILES:
        if not env_file.is_file():
            continue
        for raw_line in env_file.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip().upper()
            v = v.strip().strip('"').strip("'")
            if len(v) >= 12 and any(tag in k for tag in sensitive_keys) and "example" not in v.lower():
                secrets.add(v)
    return secrets


def scan_mirror_for_secrets(mirror_dir: Path) -> List[str]:
    live_secrets = _load_live_secret_values()
    findings: List[str] = []
    for root, dirs, files in os.walk(mirror_dir):
        dirs[:] = [d for d in dirs if d != ".git"]
        for fname in files:
            fpath = Path(root) / fname
            rel = fpath.relative_to(mirror_dir)
            if fname in FORBIDDEN_FILENAMES or (fname.startswith(".env.") and fname != ".env.example"):
                findings.append(f"禁止敏感文件名: {rel}")
                continue
            if fpath.suffix.lower() in SKIP_SCAN_EXTS:
                continue
            if fpath.stat().st_size > 2_000_000:
                continue
            text = fpath.read_text(encoding="utf-8", errors="ignore")
            for sec in live_secrets:
                if sec in text:
                    findings.append(f"命中本机真实环境变量密钥: {rel}")
                    break
            for label, pat in SECRET_REGEXES:
                if pat.search(text):
                    findings.append(f"命中 {label} 特征: {rel}")
    return findings


def _sync_feishu_snapshots(mirror_dir: Path) -> Dict[str, str]:
    dst_dir = mirror_dir / "feishu-backup"
    dst_dir.mkdir(parents=True, exist_ok=True)
    # 清理旧的快照副本，仅保留 1 份最新快照 + 1 份精简前 5 文档历史基线，控制 Git 仓库体积
    for old_f in dst_dir.glob("*.json.gz"):
        old_f.unlink()

    manifest: Dict[str, object] = {
        "latest_snapshot_created_at": "",
        "snapshots": [],
    }
    if not SNAPSHOTS_DIR.is_dir():
        (dst_dir / "MANIFEST.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        return {"latest": ""}

    all_gz = sorted(SNAPSHOTS_DIR.glob("*.json.gz"), key=lambda p: p.stat().st_mtime)
    selected: List[Tuple[str, Path]] = []
    pre_5docs = [p for p in all_gz if "pre_wiki_consolidation_5docs" in p.name]
    if pre_5docs:
        selected.append(("pre_wiki_consolidation_5docs.json.gz", pre_5docs[-1]))
    if all_gz:
        selected.append(("latest_snapshot.json.gz", all_gz[-1]))

    snap_entries = []
    for target_name, src_path in selected:
        dst_path = dst_dir / target_name
        shutil.copy2(src_path, dst_path)
        meta: Dict[str, object] = {
            "file": target_name,
            "source_name": src_path.name,
            "size_bytes": dst_path.stat().st_size,
        }
        try:
            with gzip.open(dst_path, "rt", encoding="utf-8") as rf:
                data = json.load(rf)
            meta["snapshot_id"] = data.get("snapshot_id", "")
            meta["created_at"] = data.get("created_at", "")
            meta["wiki_docs_count"] = len(data.get("wiki_docs") or [])
            meta["records_by_table"] = {
                k: len((v or {}).get("records") or [])
                for k, v in (data.get("tables") or {}).items()
            }
        except Exception:
            pass
        snap_entries.append(meta)

    manifest["latest_snapshot_created_at"] = str(snap_entries[-1].get("created_at", "")) if snap_entries else ""
    manifest["snapshots"] = snap_entries
    (dst_dir / "MANIFEST.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return {"latest": selected[-1][1].name if selected else ""}


def sync_workspace_to_mirror(mirror_dir: Path) -> Dict[str, object]:
    if not (mirror_dir / ".git").is_dir():
        raise RuntimeError(f"镜像目录尚未初始化 Git 仓库: {mirror_dir}")

    # 1. Bot 配置与记忆
    bot_cfg_dst = mirror_dir / "bot-config"
    bot_cfg_dst.mkdir(parents=True, exist_ok=True)
    for item in BOT_CONFIG_ITEMS:
        src = BOT_HOME / item
        dst = bot_cfg_dst / item
        if src.is_dir():
            _rsync_dir(src, dst, [".git", ".DS_Store", "*.pyc", "__pycache__"])
        elif src.is_file():
            shutil.copy2(src, dst)

    # 2. Bot 全部工作台技能（-L 解引用软链接为实体文件，剔除嵌套 .git）
    _rsync_dir(
        BOT_HOME / "skills",
        mirror_dir / "skills" / "bot-skills",
        [".git", ".DS_Store", "__pycache__", "*.pyc"],
    )

    # 3. 全局 ~/.gemini/skills 中的工作台技能
    global_dst = mirror_dir / "skills" / "global-gemini-skills"
    global_dst.mkdir(parents=True, exist_ok=True)
    for sname in GLOBAL_GEMINI_SKILL_NAMES:
        src_s = GEMINI_SKILLS_DIR / sname
        if src_s.exists():
            _rsync_dir(src_s, global_dst / sname, [".git", ".DS_Store", "__pycache__", "*.pyc"])

    # 4. 提取与飞书同步工具包（绝不同步 .env / cache / output / vault/media / vault/vault.db*，保留 .env.example）
    _rsync_dir(
        KIT_ROOT,
        mirror_dir / "tk-video-extract-kit",
        [
            ".git",
            ".env",
            ".env.*",
            "cache",
            "output",
            "vault",
            "__pycache__",
            "*.pyc",
            ".DS_Store",
        ],
        includes=[".env.example"],
    )

    # 5. 妙搭看板前后端源码（绝不同步 .git / .env* / node_modules / dist / logs）
    _rsync_dir(
        BOT_HOME / "tk-video-board",
        mirror_dir / "tk-video-board",
        [
            ".git",
            ".env",
            ".env.*",
            "node_modules",
            "dist",
            "build",
            "logs",
            ".cache",
            ".playwright-cli",
            ".npm_cache",
            "*.tsbuildinfo",
            ".DS_Store",
        ],
    )

    # 6. 飞书与知识库轻量快照包
    snap_info = _sync_feishu_snapshots(mirror_dir)

    # 7. 密钥安全扫描拦截
    findings = scan_mirror_for_secrets(mirror_dir)
    if findings:
        raise RuntimeError("安全拦截：检测到敏感信息/禁止文件，已中止提交与推送：\n- " + "\n- ".join(findings))

    return {
        "ok": True,
        "mirror_dir": str(mirror_dir),
        "latest_snapshot": snap_info.get("latest", ""),
        "secret_scan_findings": 0,
    }


def git_commit_and_push(
    mirror_dir: Path,
    message: str = "",
    push: bool = True,
    dry_run: bool = False,
) -> Dict[str, object]:
    status_proc = _run(["git", "status", "--porcelain"], cwd=mirror_dir)
    changed_lines = [ln for ln in status_proc.stdout.splitlines() if ln.strip()]
    if not changed_lines:
        # 检查是否本地有尚未推送的 commit
        ahead = 0
        try:
            ahead_proc = _run(["git", "rev-list", "--count", "origin/main..HEAD"], cwd=mirror_dir, check=False)
            if ahead_proc.returncode == 0 and ahead_proc.stdout.strip().isdigit():
                ahead = int(ahead_proc.stdout.strip())
        except Exception:
            ahead = 0
        if ahead > 0 and push and not dry_run:
            _run(["git", "push", "-u", "origin", "main"], cwd=mirror_dir)
            return {"ok": True, "committed": False, "pushed": True, "changed_files": 0, "ahead_pushed": ahead}
        return {"ok": True, "committed": False, "pushed": False, "changed_files": 0, "note": "工作区与 GitHub 远程已完全同步"}

    if dry_run:
        return {"ok": True, "dry_run": True, "changed_files": len(changed_lines), "sample_changes": changed_lines[:20]}

    commit_msg = message.strip() or f"chore(sync): update workbench, skills & context ({_now_str()})"
    _run(["git", "add", "-A"], cwd=mirror_dir)
    _run(["git", "commit", "-m", commit_msg], cwd=mirror_dir)
    sha = _run(["git", "rev-parse", "--short", "HEAD"], cwd=mirror_dir).stdout.strip()

    pushed = False
    if push:
        _run(["git", "push", "-u", "origin", "main"], cwd=mirror_dir)
        pushed = True

    return {
        "ok": True,
        "committed": True,
        "commit_sha": sha,
        "commit_message": commit_msg,
        "pushed": pushed,
        "changed_files": len(changed_lines),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="同步工作台技能、代码、飞书快照与交接上下文到 GitHub 私有仓库")
    parser.add_argument("--mirror-dir", default=str(DEFAULT_MIRROR_DIR), help="本地 Git 镜像目录路径")
    parser.add_argument("-m", "--message", default="", help="Git commit 提交说明")
    parser.add_argument("--refresh-feishu", action="store_true", help="推送前先执行 0-Token vault_manager --backup-all")
    parser.add_argument("--no-push", action="store_true", help="仅同步并提交到本地镜像仓库，不 push")
    parser.add_argument("--dry-run", action="store_true", help="同步并执行密钥扫描后演练展示待提交文件，不实际 commit/push")
    args = parser.parse_args()

    mirror_dir = Path(args.mirror_dir)
    if args.refresh_feishu:
        env = dict(os.environ)
        for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
            env.pop(k, None)
        env["LARK_CLI_NO_PROXY"] = "1"
        subprocess.run(
            [sys.executable, str(SCRIPTS_DIR / "vault_manager.py"), "--backup-all", "--label", "github_sync"],
            env=env,
            check=True,
        )

    sync_res = sync_workspace_to_mirror(mirror_dir)
    git_res = git_commit_and_push(
        mirror_dir=mirror_dir,
        message=args.message,
        push=not args.no_push,
        dry_run=args.dry_run,
    )
    out = {**sync_res, **git_res}
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
