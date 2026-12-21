"""Entrypoint for the bundled, loopback-only Magi backend."""

from __future__ import annotations

import argparse
import ctypes
import os
import sys
import threading
import time
from pathlib import Path

import uvicorn

PARENT_PID_ENV = "MAGI_PARENT_PID"
LAUNCHER_PID = os.getppid() if os.name != "nt" else None


def configure_frozen_static_dir() -> None:
    """Point FastAPI's static mount at the frontend inside a PyInstaller bundle."""
    if not getattr(sys, "frozen", False) or os.getenv("MAGI_STATIC_DIR"):
        return
    bundle_dir = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
    static_dir = bundle_dir / "frontend"
    if static_dir.is_dir():
        os.environ["MAGI_STATIC_DIR"] = str(static_dir)


def read_parent_pid(environ: dict[str, str] | None = None) -> int | None:
    values = os.environ if environ is None else environ
    raw = values.get(PARENT_PID_ENV, "")
    try:
        pid = int(raw)
    except (TypeError, ValueError):
        return None
    return pid if pid > 0 else None


def _parent_alive_windows(pid: int) -> bool:
    kernel32 = ctypes.windll.kernel32
    process_query_limited_information = 0x1000
    handle = kernel32.OpenProcess(process_query_limited_information, False, pid)
    if handle:
        kernel32.CloseHandle(handle)
        return True
    error_access_denied = 5
    return ctypes.GetLastError() == error_access_denied


def parent_alive(pid: int) -> bool:
    if os.name == "nt":
        return _parent_alive_windows(pid)
    try:
        os.kill(pid, 0)
    except (ProcessLookupError, OverflowError):
        return False
    except PermissionError:
        return True
    return True


def launcher_parent_changed(launcher_pid: int | None) -> bool:
    """Detect the PyInstaller bootloader disappearing on POSIX systems."""
    return os.name != "nt" and launcher_pid is not None and os.getppid() != launcher_pid


def start_parent_watchdog(
    server: uvicorn.Server,
    parent_pid: int | None,
    interval: float = 0.5,
    launcher_pid: int | None = LAUNCHER_PID,
) -> threading.Thread | None:
    """Ask uvicorn to exit when the desktop process or bootloader has disappeared."""
    if parent_pid is None:
        return None

    def watch() -> None:
        while not server.should_exit:
            if not parent_alive(parent_pid) or launcher_parent_changed(launcher_pid):
                server.should_exit = True
                return
            time.sleep(interval)

    thread = threading.Thread(target=watch, name="magi-parent-watchdog", daemon=True)
    thread.start()
    return thread


def build_server(port: int) -> uvicorn.Server:
    configure_frozen_static_dir()
    from app.main import app

    config = uvicorn.Config(
        app,
        host="127.0.0.1",
        port=port,
        proxy_headers=False,
        log_level="info",
        loop="asyncio",
        http="h11",
        ws="none",
    )
    return uvicorn.Server(config)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run Magi's loopback-only backend.")
    parser.add_argument("--port", type=int, default=8000, help="loopback TCP port to listen on (default: 8000)")
    args = parser.parse_args(argv)
    if not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")
    return args


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    server = build_server(args.port)
    start_parent_watchdog(server, read_parent_pid())
    server.run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
