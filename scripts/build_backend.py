#!/usr/bin/env python3
"""Build Magi's backend as a single executable for the desktop package.

The script bootstraps an isolated build virtualenv at backend/.venv-standalone,
installs runtime and build requirements there, and writes the executable to
desktop/resources/backend/ for electron-builder to bundle.
"""

from __future__ import annotations

import os
import subprocess
import sys
import venv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT / "backend"
FRONTEND_DIR = ROOT / "frontend"
VENV_DIR = BACKEND_DIR / ".venv-standalone"
OUTPUT_DIR = ROOT / "desktop" / "resources" / "backend"
WORK_DIR = BACKEND_DIR / "build" / "pyinstaller"
BOOTSTRAP_FLAG = "MAGI_BACKEND_BUILD_BOOTSTRAPPED"
EXE_STEM = "magi-backend"


def venv_python() -> Path:
    if os.name == "nt":
        return VENV_DIR / "Scripts" / "python.exe"
    return VENV_DIR / "bin" / "python"


def bootstrap() -> None:
    if os.environ.get(BOOTSTRAP_FLAG) == "1":
        return
    python = venv_python()
    if not python.is_file():
        print(f"creating build virtualenv: {VENV_DIR}")
        venv.EnvBuilder(with_pip=True, clear=False).create(VENV_DIR)
    requirements = [
        str(BACKEND_DIR / "requirements.txt"),
        str(BACKEND_DIR / "requirements-build.txt"),
    ]
    install = [str(python), "-m", "pip", "install", "--disable-pip-version-check"]
    for requirement in requirements:
        install.extend(["-r", requirement])
    subprocess.run(install, check=True)
    env = os.environ.copy()
    env[BOOTSTRAP_FLAG] = "1"
    os.execve(str(python), [str(python), str(Path(__file__).resolve()), *sys.argv[1:]], env)


def build() -> Path:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    add_data = f"{FRONTEND_DIR}{os.pathsep}frontend"
    hidden_imports = [
        "uvicorn.lifespan.on",
        "uvicorn.loops.asyncio",
        "uvicorn.protocols.http.h11_impl",
    ]
    command = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--clean",
        "--noconfirm",
        "--onefile",
        "--name",
        EXE_STEM,
        "--paths",
        str(BACKEND_DIR),
        "--distpath",
        str(OUTPUT_DIR),
        "--workpath",
        str(WORK_DIR),
        "--specpath",
        str(WORK_DIR),
        "--add-data",
        add_data,
    ]
    for hidden_import in hidden_imports:
        command.extend(["--hidden-import", hidden_import])
    command.append(str(BACKEND_DIR / "app" / "standalone.py"))
    subprocess.run(command, check=True, cwd=ROOT)

    suffix = ".exe" if os.name == "nt" else ""
    executable = OUTPUT_DIR / f"{EXE_STEM}{suffix}"
    if not executable.is_file():
        raise RuntimeError(f"PyInstaller finished but {executable} does not exist")
    if os.name != "nt":
        executable.chmod(executable.stat().st_mode | 0o111)
    print(f"built backend executable: {executable}")
    return executable


def main() -> int:
    bootstrap()
    build()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
