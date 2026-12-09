#!/usr/bin/env python3
"""Check identity routing through a locally cached Caddy image using synthetic data.

Run: OVF_CADDY_TEST_IMAGE=caddy:2-alpine python3 e2e/auth-ingress-check.py
This Linux development fixture never reads provider settings or production data.
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import http.client
import json
import os
import socket
import subprocess
import tempfile
import threading
import time
import uuid
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit


class IdentityFixture(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def reply(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", "0"))).decode()
        payload = json.dumps({
            "method": self.command,
            "path": self.path,
            "body": body,
            "csrf": self.headers.get("X-CSRF-TOKEN"),
            "pwd_csrf": self.headers.get("X-Pwd-Csrf-Token"),
        }).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "public, max-age=300")
        self.send_header("Referrer-Policy", "unsafe-url")
        self.send_header("Set-Cookie", "fixture=verified; Path=/auth/v1; Secure; HttpOnly; SameSite=Lax")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    do_GET = do_POST = do_PUT = do_OPTIONS = do_HEAD = reply


def main():
    image = os.environ.get("OVF_CADDY_TEST_IMAGE", "caddy:2-alpine")
    available = subprocess.run(["docker", "image", "inspect", image], capture_output=True)
    if available.returncode:
        raise SystemExit("Set OVF_CADDY_TEST_IMAGE to an already cached Caddy image; this test does not pull images.")
    root = Path(__file__).resolve().parents[1]
    upstream = ThreadingHTTPServer(("127.0.0.1", 0), IdentityFixture)
    threading.Thread(target=upstream.serve_forever, daemon=True).start()
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    container = "ovf-auth-ingress-" + uuid.uuid4().hex[:12]

    def request(method, path, accept="application/json", body=None):
        client = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
        try:
            client.request(method, path, body=body, headers={
                "Accept": accept,
                "X-CSRF-TOKEN": "fixture-csrf",
                "X-Pwd-Csrf-Token": "fixture-pwd-csrf",
            })
            response = client.getresponse()
            return response.status, dict(response.getheaders()), response.read().decode()
        finally:
            client.close()

    with tempfile.TemporaryDirectory(prefix="ovf-auth-ingress-") as directory:
        work = Path(directory)
        (work / "index.html").write_text("<!doctype html><title>Framework identity fixture</title>")
        (work / "Caddyfile").write_text(
            "{\n admin off\n auto_https off\n}\n" + (root / "deploy/prod/Caddyfile").read_text()
        )
        for version in ("0.38", ""):
            process = subprocess.Popen([
                "docker", "run", "--rm", "--pull=never", "--name", container,
                "--network", "host", "--read-only", "--memory", "96m", "--cpus", "0.5",
                "--tmpfs", "/data", "--tmpfs", "/config",
                "-e", f"OVF_SITE_ADDRESS=http://127.0.0.1:{port}",
                "-e", f"OVF_RAUTHY_EMBEDDED_VERSION={version}",
                "-e", f"OVF_RAUTHY_UPSTREAM=127.0.0.1:{upstream.server_port}",
                "-v", str(work / "Caddyfile") + ":/etc/caddy/Caddyfile:ro",
                "-v", str(work) + ":/srv/www:ro", image,
                "caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile",
            ], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            try:
                for _attempt in range(50):
                    if process.poll() is not None:
                        raise RuntimeError("Caddy exited before the test: " + process.communicate()[1])
                    try:
                        if request("GET", "/")[0] == 200:
                            break
                    except OSError:
                        time.sleep(0.1)
                else:
                    raise RuntimeError("Caddy did not start on its isolated loopback port")
                assert request("GET", "/")[1].get("Referrer-Policy") == "strict-origin-when-cross-origin"
                recovery = "/auth/v1/users/fixture01/reset/" + "A" * 64
                cases = [
                    ("GET", "/auth/v1/providers/callback?code=fixture&state=fixture", "text/html", None, True),
                    ("HEAD", "/auth/v1/providers/callback", "text/html", None, True),
                    ("GET", "/auth/v1/providers/callback?code=fixture&state=fixture&ovf_provider_ui=legacy", "text/html", None, False),
                    ("POST", "/auth/v1/providers/callback", "application/json", '{"code":"fixture"}', False),
                    ("GET", recovery, "text/html", None, True),
                    ("HEAD", recovery, "text/html", None, True),
                    ("GET", recovery, "application/json", None, False),
                    ("PUT", "/auth/v1/users/fixture01/reset", "application/json", '{"password":"synthetic"}', False),
                    ("POST", "/auth/v1/oidc/authorize", "application/json", '{"state":"fixture"}', False),
                    ("GET", "/auth/v1/oidc/authorize?client_id=fixture", "text/html", None, False),
                    ("POST", "/auth/v1/users/register", "application/json", "{}", False),
                    ("POST", "/auth/v1/users/request_reset", "application/json", "{}", False),
                    ("GET", "/auth/v1/.well-known/openid-configuration", "application/json", None, False),
                    ("GET", "/auth/v1/_app/immutable/workers/pow-BqNzXLEp.js", "*/*", None, False),
                ]
                for method, path, accept, body, spa in cases:
                    spa = spa and version == "0.38"
                    upstream_path = path
                    parsed = urlsplit(path)
                    if method in ("GET", "HEAD") and parsed.path == "/auth/v1/providers/callback":
                        params = parse_qsl(parsed.query)
                        if ("ovf_provider_ui", "legacy") in params:
                            upstream_path = urlunsplit(("", "", parsed.path, urlencode([(k, v) for k, v in params if k != "ovf_provider_ui"]), ""))
                    status, headers, data = request(method, path, accept, body)
                    assert status == 200, (method, path, status, data)
                    assert headers.get("Cache-Control") == "no-store", (path, headers)
                    assert headers.get("Referrer-Policy") == "no-referrer", (path, headers)
                    if method != "HEAD":
                        if spa:
                            assert "Framework identity fixture" in data, (path, data)
                        else:
                            assert json.loads(data) == {
                                "method": method, "path": upstream_path, "body": body or "",
                                "csrf": "fixture-csrf", "pwd_csrf": "fixture-pwd-csrf",
                            }, (path, data)
                            assert headers.get("Set-Cookie") == "fixture=verified; Path=/auth/v1; Secure; HttpOnly; SameSite=Lax"
                    print("PASS", method, path.split("?")[0], "=>", "SPA" if spa else "upstream")
                print("Identity ingress cases passed:", len(cases), "embedded:", version or "disabled")
            finally:
                subprocess.run(["docker", "stop", "-t", "2", container], capture_output=True, timeout=5)
                process.communicate(timeout=5)
        upstream.shutdown()
        upstream.server_close()


if __name__ == "__main__":
    main()
