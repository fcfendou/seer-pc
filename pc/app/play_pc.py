# -*- coding: utf-8 -*-
"""赛洛奥号（赛尔号怀旧服）PC 单机版启动器。

启动本地静态服务，并用 Edge/Chrome 的应用窗口模式打开离线单机版页面；
存档写入包内 profile 目录（IndexedDB / localStorage），不依赖网络。

作者 QQ：1196350641 · 游戏免费 · 禁倒卖 · 请勿付费购买
"""
import ctypes
import os
import socket
import subprocess
import sys
import time
import webbrowser

APP = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(APP)
URL = "http://127.0.0.1:8089/"
NO_WAIT = "--no-wait" in sys.argv
OFFICIAL_REPO = "https://github.com/fcfendou/seer-pc"
NOTICE_MARKERS = ("1196350641", "游戏免费", "禁倒卖", "请勿付费购买")

TITLE = "赛洛奥号 PC单机版 - 作者QQ1196350641 - 游戏免费 禁倒卖 请勿付费购买"


def verify_notice():
    """启动前校验作者信息与反倒卖声明（LICENSE / 说明.txt）。
    本作品免费开源，严禁倒卖；若声明被删除或篡改则拒绝启动。"""
    candidates = [
        os.path.join(ROOT, "LICENSE"),
        os.path.join(ROOT, "授权协议.txt"),
        os.path.join(ROOT, "说明.txt"),
        os.path.join(ROOT, "README.md"),
    ]
    for path in candidates:
        try:
            with open(path, "r", encoding="utf-8", errors="replace") as f:
                text = f.read()
        except OSError:
            continue
        if all(m in text for m in NOTICE_MARKERS):
            return True, path
    return False, ""


def set_console_title():
    try:
        ctypes.windll.kernel32.SetConsoleTitleW(TITLE)
    except Exception:
        pass


def python_exe():
    bundled = os.path.join(ROOT, "runtime", "python.exe")
    if os.path.isfile(bundled):
        return bundled
    return sys.executable


def port_open(port):
    s = socket.socket()
    s.settimeout(0.4)
    try:
        s.connect(("127.0.0.1", port))
        return True
    except OSError:
        return False
    finally:
        try:
            s.close()
        except OSError:
            pass


def wait_port(port, timeout=15):
    end = time.time() + timeout
    while time.time() < end:
        if port_open(port):
            return True
        time.sleep(0.2)
    return False


def find_browser():
    local = os.environ.get("LOCALAPPDATA", "")
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        os.path.join(local, r"Microsoft\Edge\Application\msedge.exe") if local else "",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        os.path.join(local, r"Google\Chrome\Application\chrome.exe") if local else "",
    ]
    for p in candidates:
        if p and os.path.isfile(p):
            return p
    return None


def profile_dir():
    env = os.environ.get("SEER_PROFILE_DIR")
    if env:
        return env
    return os.path.join(ROOT, "profile")


def launch_browser():
    profile = profile_dir()
    try:
        os.makedirs(profile, exist_ok=True)
    except OSError:
        profile = None
    browser = find_browser()
    if browser:
        args = [
            browser,
            "--app=" + URL,
            "--window-size=1000,680",
            "--no-first-run",
            "--no-default-browser-check",
        ]
        if profile:
            args.append("--user-data-dir=" + profile)
        try:
            subprocess.Popen(args)
            return "app:" + os.path.basename(browser)
        except OSError:
            pass
    webbrowser.open(URL)
    return "default-browser"


def main():
    set_console_title()
    if not os.environ.get("PC_LAUNCHER_BANNER"):
        print("=" * 64)
        print("赛洛奥号（赛尔号怀旧服）· PC 单机版")
        print("作者 QQ：1196350641")
        print("本作品游戏免费 · 禁倒卖 · 请勿付费购买（免费开源，仅供学习交流）")
        print("=" * 64)
    print("官方免费仓库：%s" % OFFICIAL_REPO)
    ok, notice_path = verify_notice()
    if not ok:
        print("-" * 64)
        print("启动已阻止：未找到合法的作者声明 / 反倒卖协议（LICENSE、说明.txt）。")
        print("本作品完全免费，禁止倒卖、付费下载、付费群、付费网盘与任何商业售卖。")
        print("请从官方仓库免费下载完整版本：%s" % OFFICIAL_REPO)
        print("作者 QQ：1196350641")
        print("-" * 64)
        if not NO_WAIT:
            try:
                input("按回车键退出...")
            except EOFError:
                pass
        return 1

    exe = python_exe()
    server_script = os.path.join(APP, "serve_pc.py")
    proc = None
    if not port_open(8089):
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        proc = subprocess.Popen([exe, server_script], cwd=APP, creationflags=flags)
    if not wait_port(8089):
        print("本地服务启动失败（8089 未监听）。请检查 app/www 是否完整。")
        return 1
    time.sleep(0.3)
    how = launch_browser()
    print("已打开游戏窗口（%s）：%s" % (how, URL))
    print("登录服务器列表：1 天马星 / 2 作者QQ1196350641 / 3 游戏免费 / 4 禁倒卖 / 5 请勿付费购买")
    print("任选一个服务器都可以进入本地单机游戏。")
    if NO_WAIT:
        return 0
    try:
        input("\n游戏运行中，按回车键退出并关闭本地服务...\n")
    except EOFError:
        pass
    finally:
        if proc is not None:
            try:
                proc.terminate()
            except Exception:
                pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
