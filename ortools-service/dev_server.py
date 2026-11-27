"""Geliştirme sunucusu: yalnız ortools + standart kütüphane, yalnız bu bilgisayardan erişilir.

    python ortools-service/dev_server.py [port]
    EXPO_PUBLIC_SOLVER_URL=http://localhost:8090

Yayın için `server.py` (FastAPI, Dockerfile) kullanılır; ikisi de aynı `lexsolver.py` modülünü çalıştırır.
"""
import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import lexsolver

ROUTES = {"/v3/solve": lexsolver.solve, "/v3/batch": lexsolver.batch}
MAX_BODY = 1_000_000


class Handler(BaseHTTPRequestHandler):
    def _send(self, code: int, body: object) -> None:
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*")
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
            self._send(200, fn(json.loads(self.rfile.read(size))))
        except (ValueError, KeyError, TypeError, AttributeError, IndexError):
            self._send(422, {"detail": "invalid request"})


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8090
    print(f"http://127.0.0.1:{port}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
