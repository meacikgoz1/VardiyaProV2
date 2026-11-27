"""Hafif çözücü sunucusu: yalnız ortools + standart kütüphane, yalnız bu bilgisayardan (127.0.0.1) erişilir.

    python ortools-service/dev_server.py [port] [--log dosya]

Geliştirmede doğrudan, kişisel kurulumda `supervise.pyw` tarafından penceresiz çalıştırılır (bkz.
`solver-service.ps1`). Başka cihazdan erişim yalnız önüne konan bir vekille (ör. `tailscale serve`)
mümkündür. Genel yayın için `server.py` (FastAPI, Dockerfile) kullanılır; ikisi de aynı `lexsolver.py`
modülünü çalıştırır. İstek gövdeleri günlüğe yazılmaz.
"""
import argparse
import json
import logging
import os
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from logging.handlers import RotatingFileHandler

import lexsolver

ROUTES = {"/v3/solve": lexsolver.solve, "/v3/batch": lexsolver.batch}
MAX_BODY = 1_000_000
# Tarayıcıdan yalnız bu bilgisayardaki geliştirme sunucusu çağırabilir (telefon uygulaması CORS kullanmaz)
LOCAL_ORIGIN = re.compile(r"^http://(localhost|127\.0\.0\.1)(:\d+)?$")
log = logging.getLogger("solver")


class Handler(BaseHTTPRequestHandler):
    timeout = 30  # yarım kalan bağlantı iş parçacığını sonsuza dek tutmasın

    def log_message(self, fmt: str, *args: object) -> None:
        log.info("%s %s", self.address_string(), fmt % args)

    def _send(self, code: int, body: object) -> None:
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        origin = self.headers.get("Origin") if getattr(self, "headers", None) else None
        if origin and LOCAL_ORIGIN.match(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self._send(200, {})

    def do_GET(self) -> None:  # noqa: N802
        self._send(200 if self.path == "/health" else 404, {"status": "ok", "service": "vardiyapro-ortools-dev"})

    def do_POST(self) -> None:  # noqa: N802
        fn = ROUTES.get(self.path)
        if not fn:
            return self._send(404, {"detail": "not found"})
        try:
            size = int(self.headers.get("Content-Length") or 0)
            if not 0 < size <= MAX_BODY:
                return self._send(413, {"detail": "bad size"})
            result = fn(json.loads(self.rfile.read(size)))
            log.info("%s %s ms", self.path, result.get("ms", "-"))
            self._send(200, result)
        except (ValueError, KeyError, TypeError, AttributeError, IndexError):
            self._send(422, {"detail": "invalid request"})
        except Exception:  # beklenmeyen hata sunucuyu düşürmesin; günlüğe yazılır
            log.exception("%s failed", self.path)
            self._send(500, {"detail": "solver error"})


class Server(ThreadingHTTPServer):
    # Windows'ta True iken ikinci bir kopya aynı porta bağlanabiliyor
    allow_reuse_address = os.name != "nt"
    daemon_threads = True

    def handle_error(self, request: object, client_address: object) -> None:
        log.warning("connection error from %s: %s", client_address, sys.exc_info()[1])


def setup_logging(path: str = "") -> None:
    """pythonw altında stdout/stderr yoktur (None): günlük dosyaya yazılır, ekrana yazan kod çökmez."""
    handlers: list = []
    if path:
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        handlers.append(RotatingFileHandler(path, maxBytes=1_000_000, backupCount=2, encoding="utf-8"))
    if sys.stderr is not None:
        handlers.append(logging.StreamHandler())
    for name in ("stdout", "stderr"):
        if getattr(sys, name) is None:
            setattr(sys, name, open(os.devnull, "w", encoding="utf-8"))
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", handlers=handlers or [logging.NullHandler()])


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("port", nargs="?", type=int, default=8090)
    parser.add_argument("--log", default="")
    args = parser.parse_args()
    setup_logging(args.log)
    try:
        server = Server(("127.0.0.1", args.port), Handler)
    except OSError:
        log.exception("port %s kullanilamiyor", args.port)
        raise SystemExit(2)
    log.info("listening on http://127.0.0.1:%s", args.port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
