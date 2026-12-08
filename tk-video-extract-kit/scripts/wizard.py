#!/usr/bin/env python3
"""
零命令行同事专用的交互式启动向导（v1.3 · WorkBuddy / 豆包 零 API Key 自动识别 + 看板联动版）
功能：
1. 自动检测 python3 / lark-cli / ffmpeg / yt-dlp / whisper 可用性
2. 自动识别本机已安装的 WorkBuddy、豆包客户端（及 Antigravity/Claude/Codex/Cursor），
   首次启动零配置自动将 3 套完整技能 + 写死列规范 + 当前解压路径注入对应客户端技能目录！
3. 自动检测飞书 lark-cli 登录状态，未登录时引导扫码授权一次
4. 支持【看板实时监听模式】：在妙搭看板点击收录新视频后，本机自动全量抓评论+抽5帧+转口播并联动 WorkBuddy / 豆包 多模态看图写满 01/02/03 表！
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from typing import Any, Dict, List, Optional

KIT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG_PATH = os.path.join(KIT_ROOT, "config.json")
EXTRACT_SCRIPT = os.path.join(KIT_ROOT, "scripts", "extract_video.py")
AI_SCRIPT = os.path.join(KIT_ROOT, "scripts", "ai_analyzer.py")
QUEUE_SCRIPT = os.path.join(KIT_ROOT, "scripts", "board_queue.py")
SYNC_SCRIPT = os.path.join(KIT_ROOT, "scripts", "sync_feishu.py")

sys.path.insert(0, os.path.join(KIT_ROOT, "scripts"))
import ai_analyzer  # noqa: E402


def load_config() -> Dict[str, Any]:
    with open(CONFIG_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def check_tools() -> Dict[str, Optional[str]]:
    return {
        "python3": sys.executable,
        "lark-cli": shutil.which("lark-cli"),
        "ffmpeg": shutil.which("ffmpeg"),
        "ffprobe": shutil.which("ffprobe"),
        "yt-dlp": shutil.which("yt-dlp"),
        "whisper": shutil.which("whisper"),
    }


def get_lark_user_status() -> Dict[str, str]:
    if not shutil.which("lark-cli"):
        return {"status": "missing_cli", "userName": "", "hint": "未检测到 lark-cli"}
    env = os.environ.copy()
    env["LARKSUITE_CLI_NO_UPDATE_NOTIFIER"] = "1"
    env["LARKSUITE_CLI_NO_SKILLS_NOTIFIER"] = "1"
    env["LARK_CLI_NO_PROXY_WARN"] = "1"
    try:
        res = subprocess.run(["lark-cli", "auth", "status"], env=env, capture_output=True, text=True)
        data = json.loads(res.stdout.strip())
        user = (data.get("identities") or {}).get("user") or {}
        if user.get("status") == "ready" and user.get("available"):
            return {
                "status": "ready",
                "userName": str(user.get("userName") or "已登录用户"),
                "hint": "",
            }
        return {
            "status": "not_logged_in",
            "userName": "",
            "hint": str(user.get("message") or "未完成飞书用户授权"),
        }
    except Exception as e:
        return {"status": "not_logged_in", "userName": "", "hint": str(e)}


def predict_next_code(cfg: Dict[str, Any]) -> str:
    try:
        env = os.environ.copy()
        env["LARKSUITE_CLI_NO_UPDATE_NOTIFIER"] = "1"
        env["LARKSUITE_CLI_NO_SKILLS_NOTIFIER"] = "1"
        env["LARK_CLI_NO_PROXY_WARN"] = "1"
        res = subprocess.run(
            [
                "lark-cli", "base", "+record-list",
                "--base-token", cfg["base_token"],
                "--table-id", cfg["tables"]["videos"],
                "--page-size", "100",
                "--as", "user", "--format", "json",
            ],
            env=env, capture_output=True, text=True, timeout=20,
        )
        d = json.loads(res.stdout.strip()).get("data") or {}
        fields = d.get("fields") or []
        rows = d.get("data") or []
        idx = fields.index("视频编号与标题")
        max_c = 99
        for r in rows:
            m = re.match(r"^(\d{2,4})", str(r[idx] or "").strip())
            if m and int(m.group(1)) > max_c:
                max_c = int(m.group(1))
        return str(max_c + 1)
    except Exception:
        return "105"


def ensure_lark_login_interactive() -> bool:
    st = get_lark_user_status()
    if st["status"] == "ready":
        print(f"  [OK] 飞书已登录：{st['userName']}")
        return True
    if st["status"] == "missing_cli":
        print("\n⚠️ 未检测到飞书官方工具 `lark-cli`！")
        print("请先安装 lark-cli 后再运行本向导（详见 README.md）。\n")
        return False

    print(f"\n🔐 检测到本电脑尚未登录飞书（{st['hint']}）。")
    ans = input("是否现在弹出飞书扫码登录窗口？（直接回车 = 是，输入 n 跳过）[Y/n]: ").strip().lower()
    if ans == "n":
        return False

    print("\n👉 正在调用 `lark-cli auth login --recommend`，请在浏览器/扫码页面完成本人飞书授权...\n")
    env = os.environ.copy()
    env["LARKSUITE_CLI_NO_UPDATE_NOTIFIER"] = "1"
    env["LARKSUITE_CLI_NO_SKILLS_NOTIFIER"] = "1"
    subprocess.run(["lark-cli", "auth", "login", "--recommend"], env=env)

    st_after = get_lark_user_status()
    if st_after["status"] == "ready":
        print(f"\n✅ 飞书登录成功：{st_after['userName']}\n")
        return True
    print("\n⚠️ 飞书登录未完成，稍后可重新双击运行完成登录。\n")
    return False


def print_banner(
    tools: Dict[str, Optional[str]],
    desktop_apps: List[Dict[str, str]],
    backends: List[Dict[str, Any]],
    cfg: Dict[str, Any],
) -> None:
    urls = cfg.get("urls") or {}
    board_url = urls.get("miaoda_board", "") if isinstance(urls, dict) else ""
    print("=" * 72)
    print("  🎬 TK 爆款短视频多模态拆解工作台向导（v1.3 · WorkBuddy / 豆包 免Key版）")
    print("=" * 72)
    print("1) 基础工具自检：")
    for k, path in tools.items():
        mark = "OK  " if path else "缺失"
        desc = path if path else ("可选：需抽帧/转录时安装" if k in ("ffmpeg", "ffprobe", "yt-dlp", "whisper") else "必装")
        print(f"  [{mark}] {k:<9s} -> {desc}")

    print("\n2) 本机多模态 AI 客户端自动识别（免 API Key）：")
    if desktop_apps:
        for app in desktop_apps:
            print(f"  [已识别] {app['name']} -> {app['app_path'] or app['data_dir']}")
    else:
        print("  [未检测到] 未找到 WorkBuddy / 豆包 客户端")

    if backends:
        print("\n3) 本机无头自动拆解引擎（可选）：")
        for b in backends:
            print(f"  [已就绪] {b['name']}（模型：{b['model']}）")

    if board_url:
        print(f"\n📌 妙搭实时看板入口：{board_url}")
    print("-" * 72)


def run_menu(
    tools: Dict[str, Optional[str]],
    desktop_apps: List[Dict[str, str]],
    backends: List[Dict[str, Any]],
    has_lark: bool,
    cfg: Dict[str, Any],
) -> bool:
    print("\n请选择要执行的操作：")
    if has_lark:
        print("  [1] ⭐ 开启「妙搭看板队列监听」（推荐！看板一点收录 → 本机自动抽5帧+抓评论+唤起 WorkBuddy/豆包 看图写三表）")
        print("  [2] 🔄 立即处理一次看板里所有「待拆解」视频（手动点一次处理全部待拆解队列）")
        print("  [3] 🔗 直接粘贴一条短视频链接 → 本机全量采集并拆解入表")
    print("  [4] 🛠️ 重新将 3 套完整技能（含写死列规范）同步安装到本机 WorkBuddy / 豆包")
    print("  [q] 退出")

    default_choice = "1" if has_lark else "4"
    choice = input(f"\n请输入选项 [默认 {default_choice}]：").strip().lower() or default_choice
    if choice in ("q", "quit", "exit"):
        return False

    if choice == "4":
        installed = ai_analyzer.install_skills_to_local_ai()
        print("\n✅ 已完成零配置技能注入：")
        for line in installed:
            print(f"   - {line}")
        print("\n👉 使用方法（零 API Key）：")
        print("   打开 WorkBuddy 或 豆包客户端，直接发送：")
        print("   「用 tk-breakdown-to-feishu 技能，拆解看板里所有待拆解的新视频」")
        print("   （或直接发一条 TikTok 链接让它拆解入飞书表！）")
        return True

    if choice == "1" and has_lark:
        prefer = desktop_apps[0]["id"] if desktop_apps else ""
        cmd = [sys.executable, QUEUE_SCRIPT, "--watch", "--open-app"]
        if prefer:
            cmd.extend(["--prefer-app", prefer])
        subprocess.run(cmd)
        return True

    if choice == "2" and has_lark:
        prefer = desktop_apps[0]["id"] if desktop_apps else ""
        cmd = [sys.executable, QUEUE_SCRIPT, "--process-pending", "--open-app"]
        if prefer:
            cmd.extend(["--prefer-app", prefer])
        subprocess.run(cmd)
        return True

    if choice == "3" and has_lark:
        raw_url = input("\n🔗 请粘贴公开短视频链接：\n> ").strip()
        if not re.match(r"^https?://", raw_url, re.IGNORECASE):
            print("❌ 链接格式无效，必须以 http:// 或 https:// 开头。")
            return True
        can_media = bool(tools.get("ffmpeg"))
        can_whisper = bool(tools.get("ffmpeg") and tools.get("whisper"))
        vid_match = re.search(r"(\d{10,22})", raw_url)
        folder_name = vid_match.group(1) if vid_match else f"video_{int(time.time())}"
        out_dir = os.path.join(KIT_ROOT, "output", folder_name)
        os.makedirs(out_dir, exist_ok=True)

        extract_cmd: List[str] = [sys.executable, EXTRACT_SCRIPT, raw_url, "--out", out_dir]
        if can_media:
            extract_cmd.append("--frames")
        if can_whisper:
            lang = input("口播语言（英文 en / 中文 zh，默认 en）：").strip() or "en"
            extract_cmd.extend(["--transcribe", "--lang", lang])

        print("\n⏳ [1/3] 正在全量提取元数据、全部评论、5 张关键帧与口播...")
        ex_res = subprocess.run(extract_cmd)
        extract_json = os.path.join(out_dir, "extract_result.json")
        if ex_res.returncode != 0 or not os.path.isfile(extract_json):
            print("❌ 提取失败，请检查网络或上方报错。")
            return True

        breakdown_json = ""
        if backends:
            next_code = predict_next_code(cfg)
            breakdown_json = os.path.join(out_dir, "breakdown.json")
            print(f"\n🤖 [2/3] 正在自动调用 {backends[0]['name']} 看图拆解（拟编号 {next_code}）...")
            ai_res = subprocess.run([
                sys.executable, AI_SCRIPT,
                "--extract-json", extract_json,
                "--video-code", next_code,
                "--out", breakdown_json,
            ])
            if ai_res.returncode != 0 or not os.path.isfile(breakdown_json):
                breakdown_json = ""

        print("\n📤 [3/3] 正在写入飞书多维表格...")
        sync_cmd = [sys.executable, SYNC_SCRIPT, "--extract-json", extract_json]
        if breakdown_json:
            sync_cmd.extend(["--breakdown-json", breakdown_json])
        subprocess.run(sync_cmd)

        if not breakdown_json and desktop_apps:
            # 生成 WorkBuddy / 豆包 接力指令并复制剪贴板
            import board_queue
            with open(extract_json, "r", encoding="utf-8") as ef:
                ex_data = json.load(ef)
            fpaths = [os.path.abspath(str(k.get("path") or "")) for k in (ex_data.get("keyframes") or []) if isinstance(k, dict) and k.get("path")]
            next_code = predict_next_code(cfg)
            prompt_txt = board_queue.build_desktop_handoff_prompt([{
                "video_code": next_code,
                "title": str(ex_data.get("author_handle") or "新视频"),
                "source_url": raw_url,
                "extract_json": os.path.abspath(extract_json),
                "breakdown_json": os.path.abspath(os.path.join(out_dir, "breakdown.json")),
                "frame_paths": fpaths,
            }])
            copied = board_queue.copy_to_clipboard(prompt_txt)
            opened = board_queue.open_desktop_ai_app(desktop_apps[0]["id"])
            print(f"\n✨ 基础数据+全部评论+5张截图已入 01 表！")
            if copied:
                print(f"📋 已自动复制多模态拆解指令到剪贴板，并唤起 {opened or desktop_apps[0]['name']}：")
                print("   直接按 ⌘V（或 Ctrl+V）回车，WorkBuddy / 豆包 就会亲眼看 5 张图并写满 01/02/03 三表！")
        return True

    print("❌ 无效选项，请重新输入。")
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description="TK 爆款短视频多模态拆解工作台向导 v1.3")
    parser.add_argument("--check-only", action="store_true", help="仅做环境与 WorkBuddy/豆包 自动识别自检并退出")
    parser.add_argument("--install-skills", action="store_true", help="一键安装 3 套技能到本机 WorkBuddy / 豆包 / AI 客户端")
    parser.add_argument("--watch", action="store_true", help="直接进入看板队列实时监听模式")
    args = parser.parse_args()

    if args.install_skills:
        installed = ai_analyzer.install_skills_to_local_ai()
        for line in installed:
            print(f"[OK] 已安装技能：{line}")
        return

    cfg = load_config()
    tools = check_tools()
    desktop_apps = ai_analyzer.detect_desktop_ai_apps()
    backends = ai_analyzer.detect_available_backends()
    print_banner(tools, desktop_apps, backends, cfg)

    if args.check_only:
        st = get_lark_user_status()
        print(f"飞书授权自检结果：{st['status']} ({st['userName'] or st['hint']})")
        return

    # 首次交互启动自动将最新技能 + 当前解压路径注入 WorkBuddy / 豆包，真正做到解压零配置
    if desktop_apps:
        try:
            installed = ai_analyzer.install_skills_to_local_ai()
            print(f"✨ 已自动完成零配置技能注入（同步至 {len(installed)} 个本机 AI 客户端目录，含 WorkBuddy / 豆包）！")
        except Exception as e:
            print(f"⚠️ 自动注入技能时出现警告：{e}")

    has_lark = ensure_lark_login_interactive()
    if args.watch and has_lark:
        prefer = desktop_apps[0]["id"] if desktop_apps else ""
        cmd = [sys.executable, QUEUE_SCRIPT, "--watch", "--open-app"]
        if prefer:
            cmd.extend(["--prefer-app", prefer])
        subprocess.run(cmd)
        return

    while True:
        should_continue = run_menu(tools, desktop_apps, backends, has_lark, cfg)
        if not should_continue:
            break
    print("\n感谢使用，再见！")


if __name__ == "__main__":
    main()
