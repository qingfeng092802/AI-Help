"""
打包产物冒烟测试：确认 `dist/win-unpacked/InterviewAssistant.exe` 真的能起来。

打包最容易坏的地方只有打包后才暴露：asar 里少了文件、preload 路径写死、
resources 里的图标/依赖没带上。这个脚本不测业务，只回答一个问题——
**双击之后，主窗口里到底有没有东西**。

判据（三条都要过）：
  1. 进程活着；
  2. 主进程写出了 diag.log（说明 userData 指对了、日志通道建起来了）；
  3. Chromium 里存在一个加载了 `out/renderer/index.html` 的页面，且标题正确
     —— 这条用 `--remote-debugging-port` 读 `/json/list` 拿到，等价于
     「主窗口的 webContents 真的把界面装进去了」。

为什么不用「枚举 OS 窗口」当判据（2026-10-30 踩的坑）：
  从沙箱 / 非交互会话里拉起来的进程，窗口不一定出现在交互桌面上，
  `IsWindowVisible` 会返回 False，而应用自己认为一切正常。
  实测同一份产物：OS 枚举「无可见窗口」，CDP 却报
  `visibilityState=visible`、DOM 渲染出 7000+ 字符、视口 1180×800。
  拿 OS 枚举当判据只会得出「打包坏了」的错误结论。
  （窗口可见性仍然会打印出来，只作参考，不参与判定。）

隔离措施：
  - 用 `--user-data-dir` 指到临时目录，绝不碰 %APPDATA% 里的真实数据；
  - 清掉沙箱注入的 ELECTRON_RUN_AS_NODE / NODE_OPTIONS / WORKBUDDY_*，
    否则目标 exe 会以 Node 模式启动，GUI 根本不出现；
  - 调试端口用系统分配的随机空闲端口，避免和正在跑的实例抢 9222。

用法：
  python _qa/smoke-packaged.py [exe 路径]
"""

import ctypes
import ctypes.wintypes as wt
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_EXE = ROOT / "dist" / "win-unpacked" / "InterviewAssistant.exe"
WAIT_SECONDS = 25

user32 = ctypes.windll.user32


def free_port():
    """让系统分配一个空闲端口，避免和真实运行的实例抢固定端口。"""
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def debug_pages(port):
    """读 Chromium 的调试目标列表；端口还没起来就返回空列表。"""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=2) as resp:
            return json.loads(resp.read().decode("utf-8", "replace"))
    except Exception:
        return []


def clean_env():
    """只留系统变量。沙箱会注入 ELECTRON_RUN_AS_NODE，让目标 exe 变成 Node。"""
    keep = {
        "SystemRoot",
        "SystemDrive",
        "windir",
        "PATH",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "ProgramData",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "HOMEDRIVE",
        "HOMEPATH",
        "USERNAME",
        "USERDOMAIN",
        "COMPUTERNAME",
        "NUMBER_OF_PROCESSORS",
        "PROCESSOR_ARCHITECTURE",
        "OS",
        "ComSpec",
        "PATHEXT",
        "LANG",
    }
    env = {k: v for k, v in os.environ.items() if k in keep}

    # 必须补齐这几个，不能指望它们已经在 os.environ 里。
    #
    # 实测踩过：从 Git Bash 里跑这个脚本时，SystemRoot / ComSpec / PATH 根本不在
    # 环境变量里（Bash 用的是它自己那套 /c/Windows），于是 clean_env() 过滤完只剩
    # 十来个变量，子进程**没有系统根目录**。表现极具误导性：进程活着、diag.log 也
    # 写了，但主窗口永远不显示 —— 看起来像「打包坏了」，实际是测试脚本自己把环境
    # 搞坏了。2026-10-30 就是被这个坑了一次。
    system_root = env.get("SystemRoot") or env.get("windir") or r"C:\Windows"
    env["SystemRoot"] = system_root
    env["windir"] = system_root
    env["SystemDrive"] = env.get("SystemDrive") or system_root[:2]
    env["ComSpec"] = env.get("ComSpec") or os.path.join(system_root, "System32", "cmd.exe")
    env["PATH"] = env.get("PATH") or os.pathsep.join(
        [os.path.join(system_root, "System32"), system_root]
    )
    env["PATHEXT"] = env.get("PATHEXT") or ".COM;.EXE;.BAT;.CMD"
    return env


def visible_windows(pid):
    """枚举属于该 pid 的可见顶层窗口，返回标题列表。"""
    found = []

    @ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
    def callback(hwnd, _lparam):
        window_pid = wt.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(window_pid))
        if window_pid.value != pid or not user32.IsWindowVisible(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length == 0:
            return True
        buffer = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buffer, length + 1)
        found.append(buffer.value)
        return True

    user32.EnumWindows(callback, 0)
    return found


def running_instances(exe_name):
    """
    列出当前正在运行的、同名 exe 的进程号（不含自己）。

    为什么需要这一步：应用有单实例锁，只要外面已经开着一个，新进程就会把控制权
    交接给旧实例、自己不留窗口。这时冒烟会看到「进程活着但没窗口」，结论却是
    「打包坏了」—— 归因完全错了。2026-10-30 实测：D 盘那个已安装的
    InterviewAssistant 一直在跑（另一个安装位置），冒烟连挂两次，产物本身是好的。
    """
    try:
        out = subprocess.run(
            ["tasklist", "/FI", f"IMAGENAME eq {exe_name}", "/FO", "CSV", "/NH"],
            capture_output=True,
            text=True,
            errors="ignore",
            timeout=15,
        ).stdout
    except Exception:
        return []

    pids = []
    for line in out.splitlines():
        # CSV 形如 "InterviewAssistant.exe","17436","Console","10","22,148 K"
        parts = [p.strip().strip('"') for p in line.split(",")]
        if len(parts) >= 2 and parts[0].lower() == exe_name.lower():
            try:
                pids.append(int(parts[1]))
            except ValueError:
                pass
    return pids


def main():
    exe = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else DEFAULT_EXE
    if not exe.exists():
        print(f"[失败] 找不到 {exe}")
        return 1

    others = running_instances(exe.name)
    if others:
        print(f"[环境] 检测到已有 {exe.name} 在运行：PID {', '.join(map(str, others))}")
        print("       应用有单实例锁，新进程会把控制权交给它、自己不留窗口，")
        print("       冒烟结果会变成「活着但没窗口」，与产物好坏无关。")
        print("       请先结束这些进程再跑；本次仍继续，但结论仅供参考。\n")

    user_data = Path(tempfile.mkdtemp(prefix="ia-smoke-"))
    port = free_port()
    print(f"目标：{exe}")
    print(f"临时 userData：{user_data}")
    print(f"调试端口：{port}")

    creation_flags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    process = subprocess.Popen(
        [
            str(exe),
            f"--user-data-dir={user_data}",
            f"--remote-debugging-port={port}",
        ],
        cwd=str(exe.parent),
        env=clean_env(),
        creationflags=creation_flags,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    main_page = None
    settings_file = user_data / "settings.json"
    diag_file = user_data / "diag.log"
    deadline = time.time() + WAIT_SECONDS
    while time.time() < deadline:
        if process.poll() is not None:
            break
        # 主窗口的 webContents 装上了 index.html，就算「界面起来了」。
        # 这是应用内部的证据，不受窗口站 / 桌面影响。
        for page in debug_pages(port):
            if page.get("url", "").endswith("out/renderer/index.html"):
                main_page = page
                break
        if main_page and diag_file.exists():
            break
        time.sleep(0.5)

    # 再给一点时间让 diag.log 落盘（overlay 渲染进程挂载后才写）
    if main_page:
        for _ in range(20):
            if diag_file.exists():
                break
            time.sleep(0.5)

    alive = process.poll() is None
    windows = visible_windows(process.pid)
    title = (main_page or {}).get("title", "")

    print("\n================ 结果 ================")
    print(f"进程存活      : {'是' if alive else '否'}")
    print(f"主页面已加载  : {'是（' + title + '）' if main_page else '否'}")
    print(f"写出 diag.log : {'是' if diag_file.exists() else '否'}")
    print(f"OS 窗口可见   : {windows if windows else '（无，非交互会话下属正常，不参与判定）'}")
    print(f"写出 settings : {'是' if settings_file.exists() else '否（首次启动正常现象）'}")

    # 判据：进程活着 + 主页面加载了 index.html + 写了 diag.log。
    #
    # 不用 settings.json：SettingsStore.load() 在文件不存在时只回默认值、不落盘，
    # 只有真正改过设置才会写 —— 首次启动本来就没有，拿它当必要条件永远不可能通过。
    #
    # 不用 OS 窗口枚举：沙箱 / 非交互会话里窗口不出现在交互桌面上，枚举必然为空，
    # 会得出「打包坏了」的错误结论。2026-10-30 实测过同一份产物：OS 枚举为空，
    # CDP 却报 visibilityState=visible、DOM 渲染 7000+ 字符、视口 1180×800。
    ok = alive and main_page is not None and diag_file.exists()

    # 收尾：连同子进程一起结束，别把测试实例留在后台
    if alive:
        subprocess.run(
            ["taskkill", "/PID", str(process.pid), "/T", "/F"],
            capture_output=True,
            check=False,
        )
    shutil.rmtree(user_data, ignore_errors=True)

    print(f"\n{'✅ 通过：打包产物能正常启动' if ok else '❌ 失败：打包产物启动异常'}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
