"""Çözücü sunucusunu penceresiz çalıştırır ve çökerse yeniden başlatır (Windows, pythonw).

    pythonw supervise.pyw [port]

Günlükler: %LOCALAPPDATA%/VardiyaPro/solver/ (sunucu: server.log, bu dosya: supervisor.log).
Aynı port için ikinci bir kopya hemen kapanır. Kurma/durdurma: solver-service.ps1
"""
import ctypes
import logging
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
from dev_server import setup_logging  # noqa: E402

LOG_DIR = os.path.join(os.environ.get("LOCALAPPDATA") or HERE, "VardiyaPro", "solver")
MAX_WAIT = 30


def main() -> None:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8090
    setup_logging(os.path.join(LOG_DIR, "supervisor.log"))
    log = logging.getLogger("supervisor")
    if os.name == "nt":
        mutex = ctypes.windll.kernel32.CreateMutexW(None, False, f"VardiyaProSolver{port}")
        if not mutex or ctypes.windll.kernel32.GetLastError() == 183:  # ERROR_ALREADY_EXISTS
            log.info("zaten calisiyor (port %s)", port)
            return
    python = os.path.join(os.path.dirname(sys.executable), "pythonw.exe")
    python = python if os.path.exists(python) else sys.executable
    wait = 1
    while True:
        started = time.monotonic()
        try:
            child = subprocess.Popen(
                [python, os.path.join(HERE, "dev_server.py"), str(port), "--log", os.path.join(LOG_DIR, "server.log")],
                cwd=HERE,
                env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            log.info("sunucu basladi, pid %s", child.pid)
            code = child.wait()
            log.warning("sunucu kapandi (kod %s)", code)
        except OSError:
            log.exception("sunucu baslatilamadi")
        # Uzun süre ayakta kaldıysa hemen, art arda çöküyorsa giderek daha seyrek yeniden başlat
        wait = 1 if time.monotonic() - started > 60 else min(MAX_WAIT, wait * 2)
        time.sleep(wait)


if __name__ == "__main__":
    main()
