#!/usr/bin/env python3
"""Integration smoke test for the cpa-codex-sentinel native CPA plugin.

Usage:
    python3 scripts/host-smoke.py /path/to/cpa /path/to/plugin.so

Boots a real CLIProxyAPI host against an isolated temporary configuration and
drives the plugin end to end:

  * plugin loads, registers its management route and menu resource
  * the plugin API requires management auth, X-CPA-Plugin-Generation and the
    optional X-CPA-Plugin-SHA256 artifact digest
  * `state` exposes documented keys, opaque account ids and masked names that
    match the host's real priority fields (value, explicit 0, absent/null)
  * a pinned audio-only manual run reaches a local mock Codex SSE upstream
    through the low priority credential (file-backed auth, never a real
    account); the mock answers the beep sequence carried in the probe's
    input_audio audio_url
  * a bad account run records the audio_mismatch verdict and its background
    outbox notification reaches the mock webhook receiver; `notify` posts the
    immediate test sample
  * a running job can be cancelled and plugin state survives a host restart
  * every outbound codex request goes to the local mock (no external traffic)

File-backed codex auths cannot be redirected with a "base_url" field: the host
Codex executor only reads Attributes["base_url"], which file auths never set.
The fixture therefore sets each auth file's official `proxy_url` to the local
mock, which accepts CONNECT chatgpt.com:443, terminates TLS with a throwaway
certificate trusted only by the host child via SSL_CERT_FILE, and answers the
Codex Responses SSE request locally. HTTP(S)_PROXY points at the same local
mock so any other accidental outbound request is recorded and refused instead
of leaving the machine.

Requires python3 and the openssl CLI (certificate generation).
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import html
import http.server
import json
import os
import shutil
import signal
import socket
import ssl
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

MODEL = "gpt-6.3-astra"
DEFAULT_PLUGIN_ID = "cpa-codex-sentinel"
ALLOWED_UPSTREAM_HOSTS = {"chatgpt.com"}
TEST_NOTIFY_ACCOUNT = hashlib.sha256(b"test").hexdigest()

FIXTURES = [
    {"slug": "high", "file": "codex-high.json", "email": "sentinel-high@example.invalid",
     "account_id": "acct-sentinel-high", "priority": 7, "token": "tok-sentinel-high", "answer": "correct"},
    {"slug": "low", "file": "codex-low.json", "email": "sentinel-low@example.invalid",
     "account_id": "acct-sentinel-low", "priority": -5, "token": "tok-sentinel-low", "answer": "correct"},
    {"slug": "zero", "file": "codex-zero.json", "email": "sentinel-zero@example.invalid",
     "account_id": "acct-sentinel-zero", "priority": 0, "token": "tok-sentinel-zero", "answer": "correct"},
    {"slug": "none", "file": "codex-none.json", "email": "sentinel-none@example.invalid",
     "account_id": "acct-sentinel-none", "priority": None, "token": "tok-sentinel-none", "answer": "no_audio"},
]

STARTUP_TIMEOUT = 45.0
HTTP_TIMEOUT = 20.0
JOB_TIMEOUT = 60.0
CANCEL_TIMEOUT = 25.0
CALLBACK_TIMEOUT = 25.0
RELOAD_TIMEOUT = 45.0

STATE_KEYS = ["accounts", "config", "plans", "jobs", "version", "models", "updates", "audit", "notifications", "guard", "can_patch"]
ACCOUNT_KEYS = ["id", "name", "subscription", "priority", "disabled", "cooling", "health", "route", "last_result",
                "last_valid", "first_bad", "recovered", "changed", "bad", "good", "original"]

OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class Report:
    def __init__(self) -> None:
        self.checks: list[tuple[str, str]] = []

    def ok(self, name: str, detail: str = "") -> None:
        self.checks.append(("PASS", name + (f" -- {detail}" if detail else "")))

    def fail(self, name: str, detail: str = "") -> None:
        self.checks.append(("FAIL", name + (f" -- {detail}" if detail else "")))

    def warn(self, name: str, detail: str = "") -> None:
        self.checks.append(("WARN", name + (f" -- {detail}" if detail else "")))

    def info(self, name: str, detail: str = "") -> None:
        self.checks.append(("INFO", name + (f" -- {detail}" if detail else "")))

    def check(self, condition: bool, name: str, ok_detail: str = "", fail_detail: str = "", required: bool = True) -> bool:
        if condition:
            self.ok(name, ok_detail)
            return True
        if required:
            self.fail(name, fail_detail or ok_detail)
        else:
            self.warn(name, fail_detail or ok_detail)
        return False

    @property
    def failures(self) -> int:
        return sum(1 for status, _ in self.checks if status == "FAIL")


def http_request(method: str, url: str, *, headers: dict[str, str] | None = None, body: bytes | None = None,
         json_body: object | None = None, timeout: float = HTTP_TIMEOUT):
    headers = dict(headers or {})
    if json_body is not None:
        body = json.dumps(json_body).encode()
        headers.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=body, method=method.upper())
    for key, value in headers.items():
        req.add_header(key, value)
    try:
        with OPENER.open(req, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as err:
        return err.code, err.read() if err.fp else b""
    except Exception as err:
        return 0, f"__transport_error__:{err}".encode()


def decode_json(raw: bytes):
    if not raw:
        return None
    for candidate in (raw, html.unescape(raw.decode("utf-8", "replace")).encode()):
        try:
            return json.loads(candidate.decode("utf-8"))
        except Exception:
            continue
    return None


def wait_for(predicate, timeout: float, interval: float = 0.25):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(interval)
    return None


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


# ---------------------------------------------------------------------------
# audio challenge decoding
# ---------------------------------------------------------------------------


def wav_sequence(audio_url: str) -> str | None:
    """Recover the beep sequence generated by the plugin's wav() helper."""
    marker = "base64,"
    if not audio_url or marker not in audio_url:
        return None
    try:
        raw = base64.b64decode(audio_url.split(marker, 1)[1])
        idx = raw.find(b"data")
        if raw[:4] != b"RIFF" or idx < 0:
            return None
        size = struct.unpack_from("<I", raw, idx + 4)[0]
        count = size // 2
        pcm = struct.unpack_from(f"<{count}h", raw, idx + 8)
    except Exception:
        return None
    runs: list[int] = []
    active = False
    run = 0
    gap = 0
    for sample in pcm:
        if abs(sample) > 600:
            if not active:
                active, run = True, 0
            run += 1
            gap = 0
        elif active:
            gap += 1
            if gap > 400:
                runs.append(run)
                active, run, gap = False, 0, 0
    if active:
        runs.append(run)
    if not runs:
        return None
    return "".join("L" if n >= 2600 else "S" for n in runs)


# ---------------------------------------------------------------------------
# local mock: CONNECT proxy + TLS Codex SSE upstream + webhook receiver
# ---------------------------------------------------------------------------


class Mock:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.cert = ""
        self.key = ""
        self.ssl_ctx: ssl.SSLContext | None = None
        self.phase = "startup"
        self.delay_ms = 0.0
        self.connects: list[dict] = []
        self.upstream: list[dict] = []
        self.webhooks: list[dict] = []
        self.refused: list[dict] = []
        self.all_connects: list[dict] = []
        self.all_upstream: list[dict] = []
        self.all_refused: list[dict] = []
        self.sequence = 0
        self.tokens = {f["token"]: f for f in FIXTURES}
        mock = self

        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, fmt, *args):
                return

            def _send(self, status: int, payload: bytes = b"{}", content_type: str = "application/json"):
                self.send_response(status)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def _read_body(self) -> bytes:
                length = int(self.headers.get("Content-Length") or 0)
                return self.rfile.read(length) if length > 0 else b""

            def do_GET(self):
                path = urllib.parse.urlsplit(self.path).path
                if path == "/health":
                    self._send(200, b'{"ok":true}')
                else:
                    self._send(404, b'{"error":"not found"}')

            def do_POST(self):
                path = urllib.parse.urlsplit(self.path).path
                raw = self._read_body()
                if path == "/webhook":
                    parsed = decode_json(raw)
                    with mock.lock:
                        mock.webhooks.append({"time": time.time(), "phase": mock.phase, "json": parsed, "raw": raw.decode("utf-8", "replace")})
                    self._send(200, b'{"ok":true}')
                    return
                if path == "/__control":
                    payload = decode_json(raw) or {}
                    with mock.lock:
                        mock.delay_ms = float(payload.get("delay_ms", 0))
                    self._send(200, b'{"ok":true}')
                    return
                self._send(404, b'{"error":"not found"}')

            def do_CONNECT(self):
                host = self.path.split(":")[0].lower()
                entry = {"time": time.time(), "phase": mock.phase, "target": self.path, "host": host}
                with mock.lock:
                    mock.connects.append(entry)
                    mock.all_connects.append(entry)
                if host not in ALLOWED_UPSTREAM_HOSTS:
                    refused = {"time": time.time(), "phase": mock.phase, "target": self.path}
                    with mock.lock:
                        mock.refused.append(refused)
                        mock.all_refused.append(refused)
                    self._send(502, b'{"error":"unexpected upstream host"}')
                    self.close_connection = True
                    return
                self.wfile.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                self.wfile.flush()
                try:
                    tls = mock.ssl_ctx.wrap_socket(self.connection, server_side=True)
                except Exception:
                    self.close_connection = True
                    return
                try:
                    mock.serve_tls_request(tls, host)
                except Exception:
                    pass
                finally:
                    try:
                        tls.close()
                    except Exception:
                        pass
                self.close_connection = True

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def start(self, cert: str, key: str) -> None:
        self.cert, self.key = cert, key
        self.ssl_ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.ssl_ctx.load_cert_chain(cert, key)
        self.thread.start()

    def stop(self) -> None:
        try:
            self.server.shutdown()
            self.server.server_close()
        except Exception:
            pass

    def reset(self) -> None:
        with self.lock:
            self.connects.clear()
            self.upstream.clear()
            self.webhooks.clear()
            self.refused.clear()

    def snapshot(self, kind: str) -> list[dict]:
        with self.lock:
            return list(getattr(self, kind))

    def set_delay(self, delay_ms: float) -> None:
        with self.lock:
            self.delay_ms = delay_ms

    def serve_tls_request(self, tls: ssl.SSLSocket, host: str) -> None:
        buffer = b""
        while b"\r\n\r\n" not in buffer:
            chunk = tls.recv(65536)
            if not chunk:
                return
            buffer += chunk
        head, _, rest = buffer.partition(b"\r\n\r\n")
        lines = head.decode("latin1").split("\r\n")
        request_line = lines[0]
        parts = request_line.split(" ")
        path = parts[1] if len(parts) > 1 else "/"
        headers: dict[str, str] = {}
        for line in lines[1:]:
            if ":" in line:
                name, value = line.split(":", 1)
                headers[name.strip().lower()] = value.strip()
        length = int(headers.get("content-length") or 0)
        body = rest
        while len(body) < length:
            chunk = tls.recv(min(65536, length - len(body)))
            if not chunk:
                break
            body += chunk
        body = body[:length] if length else body
        parsed = decode_json(body) if body else None
        auth = headers.get("authorization", "")
        token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
        fixture = self.tokens.get(token)
        sequence = None
        has_audio = False
        if isinstance(parsed, dict):
            for item in parsed.get("input") or []:
                if not isinstance(item, dict):
                    continue
                for content in item.get("content") or []:
                    if isinstance(content, dict) and content.get("type") == "input_audio":
                        has_audio = True
                        sequence = wav_sequence(str(content.get("audio_url") or ""))
        model = MODEL
        if isinstance(parsed, dict) and isinstance(parsed.get("model"), str):
            model = parsed["model"]
        entry = {
            "time": time.time(), "phase": self.phase, "host": host, "path": path, "token": token,
            "fixture": fixture["slug"] if fixture else None, "audio": has_audio,
            "sequence": sequence, "model": model, "bytes": len(body),
        }
        with self.lock:
            self.upstream.append(entry)
            self.all_upstream.append(entry)
            delay_ms = self.delay_ms
            self.sequence += 1
            resp_id = f"resp_mock_{self.sequence}"
        if delay_ms > 0:
            time.sleep(delay_ms / 1000.0)
        if not fixture:
            payload = b'{"error":{"message":"no fixture credential","type":"authentication_error"}}'
            tls.sendall(b"HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: "
                        + str(len(payload)).encode() + b"\r\nConnection: close\r\n\r\n" + payload)
            return
        if not has_audio:
            text = "NO_AUDIO"
        elif fixture["answer"] == "no_audio":
            text = "NO_AUDIO"
        else:
            text = sequence or "NO_AUDIO"
        completed = {
            "type": "response.completed",
            "response": {
                "id": resp_id, "object": "response", "status": "completed", "model": model,
                "output": [{"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": text}]}],
                "usage": {"input_tokens": 11, "output_tokens": 2, "total_tokens": 13},
            },
        }
        events = [
            {"type": "response.created", "response": {"id": resp_id, "object": "response", "status": "in_progress", "model": model}},
            {"type": "response.output_text.delta", "item_id": "msg_mock", "output_index": 0, "delta": text[:8]},
            completed,
        ]
        sse = "".join(f"data: {json.dumps(event)}\n\n" for event in events).encode()
        tls.sendall(
            b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nContent-Length: "
            + str(len(sse)).encode() + b"\r\nConnection: close\r\n\r\n" + sse
        )


# ---------------------------------------------------------------------------
# fixture files
# ---------------------------------------------------------------------------


def write_fixture(workspace: str, mock_url: str) -> tuple[str, str, str]:
    auth_dir = os.path.join(workspace, "auths")
    plugin_dir = os.path.join(workspace, "plugins")
    state_dir = os.path.join(workspace, "sentinel-state")
    for path in (auth_dir, plugin_dir, state_dir):
        os.makedirs(path, exist_ok=True)
    for fixture in FIXTURES:
        header = base64.urlsafe_b64encode(b'{"alg":"none","typ":"JWT"}').decode().rstrip("=")
        claims = {
            "email": fixture["email"], "sub": f"sub-{fixture['account_id']}", "exp": 4070908800,
            "https://api.openai.com/auth": {"chatgpt_account_id": fixture["account_id"], "chatgpt_plan_type": "plus"},
        }
        id_token = header + "." + base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip("=") + ".sig"
        document = {
            "type": "codex", "email": fixture["email"], "plan_type": "plus",
            "access_token": fixture["token"], "refresh_token": f"rt-{fixture['token']}", "id_token": id_token,
            "expired": "2099-01-01T00:00:00Z", "account_id": fixture["account_id"], "proxy_url": mock_url,
        }
        if fixture["priority"] is not None:
            document["priority"] = fixture["priority"]
        with open(os.path.join(auth_dir, fixture["file"]), "w", encoding="utf-8") as handle:
            json.dump(document, handle)
    return auth_dir, plugin_dir, state_dir


def write_config(path: str, *, port: int, key: str, auth_dir: str, plugin_dir: str, plugin_id: str) -> None:
    content = f"""# Generated by scripts/host-smoke.py: isolated smoke test configuration.
config-version: 8
server:
  host: "127.0.0.1"
  port: {port}
  server-id: "{uuid.uuid4()}"
management:
  allow-remote: false
  secret-key: "{key}"
  disable-control-panel: true
  disable-auto-update-panel: true
oauth:
  auth-dir: "{auth_dir}"
access:
  api-keys:
    - "sentinel-smoke-client-key"
routing:
  session-affinity: true
  retry:
    request-retry: 0
plugins:
  enabled: true
  dir: "{plugin_dir}"
  configs:
    {plugin_id}:
      enabled: true
      priority: 10
"""
    if os.environ.get('SENTINEL_TEST_SCHEDULER'):
        content += '    scheduler:\n      enabled: true\n      priority: 1\n      auth_id: "codex-high.json"\n'
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(content)


def ensure_cert(directory: str) -> tuple[str, str]:
    cert = os.path.join(directory, "mock-cert.pem")
    key = os.path.join(directory, "mock-key.pem")
    if not (os.path.isfile(cert) and os.path.isfile(key)):
        result = subprocess.run(
            ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-keyout", key, "-out", cert, "-days", "2",
             "-nodes", "-subj", "/CN=chatgpt.com", "-addext", "subjectAltName=DNS:chatgpt.com,DNS:*.chatgpt.com"],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        )
        if result.returncode != 0:
            raise RuntimeError(f"openssl certificate generation failed: {result.stdout[-400:]}")
    return cert, key


# ---------------------------------------------------------------------------
# host process and plugin client
# ---------------------------------------------------------------------------


class Host:
    def __init__(self, binary: str, config_path: str, log_path: str, env: dict[str, str]) -> None:
        self.binary, self.config_path, self.log_path, self.env = binary, config_path, log_path, env
        self.proc: subprocess.Popen | None = None
        self.log = None

    def start(self) -> None:
        self.log = open(self.log_path, "ab", buffering=0)
        self.proc = subprocess.Popen(
            [self.binary, "-config", self.config_path, "-local-model"],
            env=self.env, stdout=self.log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
            start_new_session=True,
        )

    def alive(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def stop(self) -> None:
        if self.proc is None:
            return
        if self.proc.poll() is None:
            try:
                self.proc.send_signal(signal.SIGTERM)
            except Exception:
                pass
            deadline = time.monotonic() + 15
            while time.monotonic() < deadline and self.proc.poll() is None:
                time.sleep(0.1)
            if self.proc.poll() is None:
                try:
                    self.proc.kill()
                except Exception:
                    pass
                self.proc.wait(timeout=5)
        if self.log is not None:
            try:
                self.log.close()
            except Exception:
                pass
            self.log = None
        self.proc = None

    def log_tail(self, lines: int = 30) -> str:
        try:
            with open(self.log_path, "r", encoding="utf-8", errors="replace") as handle:
                return "".join(handle.readlines()[-lines:])
        except Exception:
            return ""


class Client:
    def __init__(self, base_url: str, key: str, plugin_id: str) -> None:
        self.base_url = base_url.rstrip("/")
        self.key = key
        self.plugin_id = plugin_id
        self.meta: dict = {}
        self.generation: int | None = None
        self.sha = ""
        self.route = ""
        self.routes: list = []
        self.menus: list = []

    def refresh(self) -> tuple[int, dict | None]:
        status, raw = http_request("GET", self.base_url + "/v8/management/plugins", headers={"Authorization": f"Bearer {self.key}"})
        payload = decode_json(raw)
        if status == 200 and isinstance(payload, dict):
            for entry in payload.get("plugins") or []:
                if isinstance(entry, dict) and entry.get("id") == self.plugin_id:
                    self.meta = entry
                    self.routes = entry.get("management_routes") or []
                    self.menus = entry.get("menus") or []
                    self.generation = entry.get("runtime_generation")
                    self.sha = str(entry.get("artifact_sha256") or "")
                    self.route = ""
                    for item in self.routes:
                        if isinstance(item, dict) and str(item.get("method", "")).upper() == "POST" and str(item.get("path", "")).endswith("/api"):
                            subpath = str(item["path"])
                            if subpath.startswith("/v0/management"):
                                subpath = subpath[len("/v0/management"):]
                            self.route = f"/v8/management/plugin-routes/{self.plugin_id}{subpath}"
                    if not self.route:
                        self.route = f"/v8/management/plugin-routes/{self.plugin_id}/sentinel/api"
                    return status, payload
        return status, payload if isinstance(payload, dict) else None

    def post(self, payload: object, *, auth: bool = True, generation: bool = True, sha: bool = True,
             key: str | None = None, timeout: float = HTTP_TIMEOUT):
        headers = {"Content-Type": "application/json"}
        if auth:
            headers["Authorization"] = f"Bearer {key if key is not None else self.key}"
        if generation and self.generation:
            headers["X-CPA-Plugin-Generation"] = str(self.generation)
        if sha and self.sha:
            headers["X-CPA-Plugin-SHA256"] = self.sha
        status, raw = http_request("POST", self.base_url + self.route, headers=headers, body=json.dumps(payload).encode(), timeout=timeout)
        return status, decode_json(raw), raw

    def api(self, payload: object, *, timeout: float = HTTP_TIMEOUT):
        status, body, raw = self.post(payload, timeout=timeout)
        if status == 409 and isinstance(body, dict) and body.get("error") == "plugin_generation_mismatch":
            self.refresh()
            status, body, raw = self.post(payload, timeout=timeout)
        return status, body, raw

    def management(self, method: str, path: str, *, key: str | None | bool = True):
        headers = {}
        if key is True:
            headers["Authorization"] = f"Bearer {self.key}"
        elif isinstance(key, str):
            headers["Authorization"] = f"Bearer {key}"
        status, raw = http_request(method, self.base_url + path, headers=headers)
        return status, decode_json(raw), raw


# ---------------------------------------------------------------------------
# derived helpers
# ---------------------------------------------------------------------------


def digest_id(file_id: str, auth_index: str, email: str, account_id: str) -> str:
    seed = "\x00".join([file_id, auth_index, email.lower(), account_id])
    return hashlib.sha256(seed.encode()).hexdigest()[:32]


def masked_name(email: str, opaque_id: str) -> str:
    label = email.split("@", 1)[0]
    return f"{label[:2]}*** · {opaque_id[:6]}"


def run_job(client: Client, report: Report, label: str, ids: list[str], test: dict, apply: bool, timeout: float = JOB_TIMEOUT) -> str | None:
    status, body, raw = client.api({"op": "run", "ids": ids, "test": test, "apply": apply})
    if status != 200 or not isinstance(body, dict) or not body.get("id"):
        report.fail(f"{label} run accepted", f"status={status} body={raw[:300].decode('utf-8', 'replace')}")
        return None
    job_id = str(body["id"])
    report.ok(f"{label} run accepted", f"job={job_id}")

    def terminal():
        _, payload, _ = client.api({"op": "jobs"})
        if not isinstance(payload, dict):
            return None
        for job in payload.get("jobs") or []:
            if isinstance(job, dict) and str(job.get("id")) == job_id and str(job.get("status")) != "running":
                return job
        return None

    job = wait_for(terminal, timeout)
    if not isinstance(job, dict):
        report.fail(f"{label} job completes", f"no terminal state within {timeout:.0f}s for {job_id}")
        return job_id
    report.ok(f"{label} job completes", f"status={job.get('status')} done={job.get('done')}/{job.get('total')} failed={job.get('failed')}")
    return job_id


def history_rows(client: Client) -> list[dict]:
    _, payload, _ = client.api({"op": "history", "limit": 100})
    if isinstance(payload, dict) and isinstance(payload.get("rows"), list):
        return [row for row in payload["rows"] if isinstance(row, dict)]
    return []


def row_for(rows: list[dict], account_id: str) -> dict | None:
    for row in rows:
        if str(row.get("account")) == account_id:
            return row
    return None


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------


def main() -> int:
    parser = argparse.ArgumentParser(description="CPA host integration smoke test for cpa-codex-sentinel.")
    parser.add_argument("host_binary", help="path to the built cpa host binary")
    parser.add_argument("plugin_so", help="path to the built plugin shared library")
    parser.add_argument("--plugin-id", default=os.environ.get("CPA_SENTINEL_PLUGIN_ID", ""), help="override the plugin id")
    parser.add_argument("--keep", action="store_true", help="keep the temporary workspace")
    args = parser.parse_args()

    report = Report()
    host_binary = os.path.abspath(args.host_binary)
    plugin_so = os.path.abspath(args.plugin_so)
    plugin_id = args.plugin_id or os.path.splitext(os.path.basename(plugin_so))[0]
    if not os.path.isfile(host_binary) or not os.access(host_binary, os.X_OK):
        print(f"host binary is missing or not executable: {host_binary}", file=sys.stderr)
        return 2
    if not os.path.isfile(plugin_so):
        print(f"plugin shared library is missing: {plugin_so}", file=sys.stderr)
        return 2

    workspace = tempfile.mkdtemp(prefix="cpa-sentinel-smoke-")
    mock = Mock()
    host: Host | None = None
    exit_code = 1
    try:
        cert, key = ensure_cert(workspace)
        mock.start(cert, key)
        auth_dir, plugin_dir, state_dir = write_fixture(workspace, mock.url)
        if scheduler := os.environ.get('SENTINEL_TEST_SCHEDULER'):
            shutil.copy2(scheduler, os.path.join(plugin_dir, 'scheduler.so'))
        shutil.copy2(plugin_so, os.path.join(plugin_dir, f"{plugin_id}.so"))
        plugin_sha = hashlib.sha256(open(os.path.join(plugin_dir, f"{plugin_id}.so"), "rb").read()).hexdigest()
        management_key = "sentinel-smoke-" + uuid.uuid4().hex[:16]
        host_port = free_port()
        config_path = os.path.join(workspace, "config.yaml")
        write_config(config_path, port=host_port, key=management_key, auth_dir=auth_dir, plugin_dir=plugin_dir, plugin_id=plugin_id)

        env = dict(os.environ)
        env.update({
            "CODEX_SENTINEL_DIR": state_dir,
            "CODEX_SENTINEL_MANAGEMENT_URL": f"http://127.0.0.1:{host_port}",
            "CODEX_SENTINEL_MANAGEMENT_KEY": management_key,
            "CODEX_SENTINEL_WEBHOOK": f"{mock.url}/webhook",
            "SSL_CERT_FILE": cert,
            "HTTP_PROXY": mock.url,
            "HTTPS_PROXY": mock.url,
            "NO_PROXY": "127.0.0.1,localhost",
            "no_proxy": "127.0.0.1,localhost",
        })
        host_log = os.path.join(workspace, "host.log")
        host = Host(host_binary, config_path, host_log, env)
        client = Client(f"http://127.0.0.1:{host_port}", management_key, plugin_id)

        print(f"host binary : {host_binary}")
        print(f"plugin .so  : {plugin_so} (id={plugin_id})")
        print(f"workspace   : {workspace}")
        print(f"mock local  : {mock.url} (CONNECT chatgpt.com:443, TLS + SSE + /webhook)")
        print("", flush=True)

        host.start()

        def registered():
            if not host.alive():
                return "dead"
            status, _ = client.refresh()
            return True if status == 200 and client.meta.get("registered") else None

        ready = wait_for(registered, STARTUP_TIMEOUT, 0.4)
        if ready != True:
            report.fail("host starts and registers plugin", f"exit={host.proc.poll() if host.proc else None} log:\n{host.log_tail()}")
            return 1
        report.ok("host starts and registers plugin",
                  f"registered={client.meta.get('registered')} enabled={client.meta.get('enabled')} effective_enabled={client.meta.get('effective_enabled')}")

        # ---- registration surface ---------------------------------------
        report.check(client.meta.get("registered") is True and client.meta.get("effective_enabled") is True,
                     "plugin is registered and enabled", f"registered={client.meta.get('registered')} effective_enabled={client.meta.get('effective_enabled')}",
                     f"registered={client.meta.get('registered')} effective_enabled={client.meta.get('effective_enabled')}")
        report.check(not client.meta.get("fused"), "plugin is not fused", "fused=false", "fused=true")
        report.check(client.sha == plugin_sha, "artifact_sha256 matches the copied plugin library", client.sha, f"host={client.sha} file={plugin_sha}")
        report.check(isinstance(client.generation, int) and client.generation > 0, "runtime_generation is positive", str(client.generation), str(client.generation))
        report.check(any(isinstance(menu, dict) and str(menu.get("path", "")).endswith("/index.html") for menu in client.menus),
                     "plugin menu resource is registered", f"menus={json.dumps(client.menus, ensure_ascii=False)}",
                     f"menus={json.dumps(client.menus, ensure_ascii=False)} (expected an index.html resource)")
        for menu in client.menus:
            if isinstance(menu, dict) and isinstance(menu.get("path"), str):
                status, raw = http_request("GET", client.base_url + menu["path"])
                report.check(status == 200, f"menu resource {menu['path']} reachable without management key",
                             f"status={status} bytes={len(raw)}", f"status={status}")
        report.check(any(isinstance(route, dict) and str(route.get("path")) == "/v0/management/sentinel/api" for route in client.routes),
                     "management route registered as POST /sentinel/api", f"management_routes={json.dumps(client.routes)}",
                     f"management_routes={json.dumps(client.routes)}")

        # ---- authenticated command access -------------------------------
        doc_status, _, _ = client.management("POST", f"/v8/management/plugins/{plugin_id}/api", key=True)
        report.info("/v8/management/plugins/<id>/api probe", f"status={doc_status} (not a host route; plugin-routes is)")
        status, _, _ = client.management("GET", "/v8/management/plugins", key=False)
        report.check(status == 401, "management API rejects unauthenticated request", f"status={status}", f"status={status}")
        status, _, _ = client.management("GET", "/v8/management/plugins", key="wrong-key")
        report.check(status == 401, "management API rejects wrong key", f"status={status}", f"status={status}")
        status, _ = http_request("GET", client.base_url + "/v8/management/plugins", headers={"X-Management-Key": management_key})
        report.check(status == 200, "management API accepts X-Management-Key header", f"status={status}", f"status={status}")
        status, _, raw = client.post({"op": "state"}, auth=False)
        report.check(status == 401, "plugin API rejects unauthenticated request", f"status={status}", f"status={status} body={raw[:160].decode('utf-8', 'replace')}")
        status, _, raw = client.post({"op": "state"}, key="wrong-key")
        report.check(status == 401, "plugin API rejects wrong management key", f"status={status}", f"status={status}")
        status, body, raw = client.post({"op": "state"}, generation=False)
        report.check(status == 400 and isinstance(body, dict) and body.get("error") == "missing_plugin_generation",
                     "plugin API requires X-CPA-Plugin-Generation", f"status={status} error={body.get('error') if isinstance(body, dict) else None}",
                     f"status={status} body={raw[:160].decode('utf-8', 'replace')}")
        status, body, raw = client.post({"op": "state"}, sha=False)
        report.check(status == 200, "plugin API accepts auth + generation without optional SHA-256", f"status={status}", f"status={status} body={raw[:160].decode('utf-8', 'replace')}")
        saved_sha = client.sha
        client.sha = "0" * 64
        status, body, raw = client.post({"op": "state"})
        client.sha = saved_sha
        report.check(status == 409 and isinstance(body, dict) and str(body.get("error", "")).endswith("artifact_mismatch"),
                     "plugin API rejects wrong X-CPA-Plugin-SHA256", f"status={status} error={body.get('error') if isinstance(body, dict) else None}",
                     f"status={status} body={raw[:160].decode('utf-8', 'replace')}")

        if scheduler:
            status, registry, _ = client.management('GET', '/v8/management/plugins')
            active = status == 200 and any(p.get('id') == 'scheduler' and p.get('registered') for p in registry['plugins'])
            report.check(active, 'official scheduler registered alongside Sentinel', 'configured to prefer high', 'scheduler missing')
        # ---- host priority semantics + plugin account identity ----------
        status, creds, _ = client.management("GET", "/v8/management/credentials")
        files = {str(item.get("id")): item for item in (creds.get("files") or []) if isinstance(item, dict)} if isinstance(creds, dict) else {}
        report.check(status == 200 and all(f["file"] in files for f in FIXTURES),
                     "host lists the synthetic codex auth files", f"files={sorted(files)}", f"files={sorted(files)} status={status}")
        for file_name, want in (("codex-high.json", 7), ("codex-low.json", -5), ("codex-zero.json", 0), ("codex-none.json", "<absent>")):
            observed = files.get(file_name, {}).get("priority", "<absent>") if isinstance(files.get(file_name), dict) else "<missing>"
            report.check(observed == want, f"host credentials priority for {file_name}",
                         f"priority={json.dumps(observed)}", f"priority={json.dumps(observed)} expected {json.dumps(want)}")

        indexes = {name: str(cred.get("auth_index") or "") for name, cred in files.items()}
        expected = {}
        for fixture in FIXTURES:
            opaque = digest_id(fixture["file"], indexes.get(fixture["file"], ""), fixture["email"], fixture["account_id"])
            expected[fixture["slug"]] = {"id": opaque, "name": masked_name(fixture["email"], opaque)}

        status, state, raw = client.api({"op": "state"})
        report.check(status == 200 and isinstance(state, dict), "op=state returns JSON", f"status={status}", f"status={status} body={raw[:200].decode('utf-8', 'replace')}")
        if not isinstance(state, dict):
            return 1
        missing = [name for name in STATE_KEYS if name not in state]
        report.check(not missing, "op=state returns documented keys", f"keys={sorted(state)}", f"missing={missing}")
        report.check(state.get("can_patch") is True, "can_patch reflects configured management env", f"can_patch={state.get('can_patch')}", f"can_patch={state.get('can_patch')}")
        report.check(state.get("guard") == "", "guard is empty when not auto paused", repr(state.get("guard")), repr(state.get("guard")))
        report.check(isinstance(state.get("models"), list), "models is a list", f"count={len(state.get('models') or [])}", repr(state.get("models")))

        accounts = [account for account in (state.get("accounts") or []) if isinstance(account, dict)]
        by_id = {str(account.get("id")): account for account in accounts}
        for slug, want in expected.items():
            report.check(want["id"] in by_id, f"state lists account for {slug} with opaque sha256 id", f"id={want['id']} name={want['name']}",
                         f"expected id={want['id']} name={want['name']}; observed={[(a.get('id'), a.get('name')) for a in accounts]}")
        if not all(want["id"] in by_id for want in expected.values()):
            return 1
        report.check(all(want["name"] == by_id[want["id"]].get("name") for want in expected.values()),
                     "account names are masked with id prefix", f"names={[by_id[w['id']].get('name') for w in expected.values()]}",
                     f"names={[by_id[w['id']].get('name') for w in expected.values()]} expected={[w['name'] for w in expected.values()]}")
        report.check(all(all(key in by_id[w["id"]] for key in ACCOUNT_KEYS) for w in expected.values()),
                     "account entries expose documented keys", "all keys present", "some account keys missing")
        for slug, want_priority, want_present in (("high", 7, True), ("low", -5, True), ("zero", 0, True), ("none", 0, False)):
            account = by_id[expected[slug]["id"]]
            report.check(
                account.get("priority") == want_priority
                and account.get("priority_present") is want_present
                and account.get("route") == "unmanaged"
                and account.get("original") is None
                and account.get("present") is False,
                f"plugin account priority semantics for {slug}",
                f"priority={account.get('priority')} priority_present={account.get('priority_present')} route={account.get('route')} "
                f"original={account.get('original')} present={account.get('present')}",
                f"priority={account.get('priority')} priority_present={account.get('priority_present')} route={account.get('route')} "
                f"original={account.get('original')} present={account.get('present')} "
                f"(expected priority={want_priority}, priority_present={want_present}, route=unmanaged, original=null, present=false)",
            )
        report.info("priority absent/null semantics",
                    "host /v8/management/credentials omits an absent priority and keeps explicit 0; "
                    "host.auth.list Priority is a plain int (omitempty), so the plugin reports 0 for absent and explicit 0 "
                    "and exposes priority_present from the raw host.auth.get JSON; ownership original/present stay null/false while unmanaged")
        report.check(all(by_id[w["id"]].get("subscription") == "plus" for w in expected.values()),
                     "account subscription comes from the plan_type fixture", "plus", f"{[by_id[w['id']].get('subscription') for w in expected.values()]}")

        # ---- config: enable manual audio runs and alert notifications ----
        base_config = state.get("config") if isinstance(state.get("config"), dict) else {}

        def build_config(action: str) -> dict:
            value = dict(base_config)
            value.update({
                "test": {"mode": "adaptive", "audio_model": MODEL, "model": MODEL, "audio_count": 1, "rounds": 1},
                "audio_models": [MODEL], "policy_model": MODEL, "aliases": {},
                "action": action, "allow_audio": True, "allow_manual": True, "allow_version": True,
                "concurrency": 2, "timeout": 30, "budget": 0, "period": 12, "gap": 0,
                "threshold": 0.8, "min_samples": 2, "bad_count": 1, "good_count": 2, "priority": -100,
                "max_percent": 50, "exclude": [], "retention": 90, "cooldown": 60, "paused": False,
                "webhook": True, "bark": False, "telegram": False, "online": False,
            })
            return value

        config = build_config("alert")
        status, body, raw = client.api({"op": "config", "config": config})
        report.check(status == 200 and isinstance(body, dict) and body.get("ok") is True,
                     "op=config saves the complete config", f"status={status} body={json.dumps(body)[:160]}",
                     f"status={status} body={raw[:240].decode('utf-8', 'replace')}")
        _, state, _ = client.api({"op": "state"})
        saved = state.get("config") if isinstance(state, dict) and isinstance(state.get("config"), dict) else {}
        report.check(saved.get("action") == "alert" and saved.get("webhook") is True and MODEL in (saved.get("audio_models") or []),
                     "op=state reflects saved config", f"action={saved.get('action')} webhook={saved.get('webhook')} audio_models={saved.get('audio_models')}",
                     f"action={saved.get('action')} webhook={saved.get('webhook')} audio_models={saved.get('audio_models')}")

        audio_test = {"mode": "audio_only", "audio_model": MODEL, "model": MODEL, "audio_count": 1, "rounds": 1}
        low_id, none_id, high_id, zero_id = (expected[s]["id"] for s in ("low", "none", "high", "zero"))

        # ---- pinned audio run: low priority credential -------------------
        mock.phase = "pinned-low"
        mock.reset()
        run_job(client, report, "pinned-low audio", [low_id], audio_test, False)
        rows = history_rows(client)
        low_row = row_for(rows, low_id)
        if not report.check(low_row is not None, "pinned-low result recorded", f"result id={low_row.get('id') if low_row else None}", "no history row for the low account"):
            pass
        else:
            report.check(low_row.get("verdict") == "matched" and low_row.get("audio") == "correct",
                         "pinned-low audio verdict is matched/correct", f"verdict={low_row.get('verdict')} audio={low_row.get('audio')}",
                         f"verdict={low_row.get('verdict')} audio={low_row.get('audio')} error={low_row.get('error')} reason={low_row.get('reason')}")
            report.check(low_row.get("mode") == "audio_only" and low_row.get("model") == MODEL and low_row.get("actual") == MODEL,
                         "pinned-low result records model/actual/mode", f"mode={low_row.get('mode')} model={low_row.get('model')} actual={low_row.get('actual')}",
                         f"mode={low_row.get('mode')} model={low_row.get('model')} actual={low_row.get('actual')}")
            report.check(low_row.get("priority_before") == -5 and low_row.get("priority_after") == -5,
                         "pinned-low result keeps real priority -5 with apply=false", f"before={low_row.get('priority_before')} after={low_row.get('priority_after')}",
                         f"before={low_row.get('priority_before')} after={low_row.get('priority_after')}")

        hits = mock.snapshot("upstream")
        low_hits = [hit for hit in hits if hit["fixture"] == "low"]
        report.check(bool(low_hits), "mock Codex upstream hit by the low priority file credential",
                     f"hits={len(low_hits)} token={low_hits[0]['token'] if low_hits else ''} path={low_hits[0]['path'] if low_hits else ''}",
                     f"no upstream hit with tok-sentinel-low; fixtures hit={[h['fixture'] for h in hits]}")
        report.check(any(hit["audio"] and hit["sequence"] for hit in low_hits),
                     "probe carries input_audio.audio_url WAV challenge", f"sequence={low_hits[0]['sequence'] if low_hits else None}",
                     "no input_audio audio_url data:audio/wav payload observed in the probe body")
        report.check(not any(hit["fixture"] == "high" for hit in hits), "pinned run does not touch the high priority credential",
                     f"fixtures hit={sorted({h['fixture'] for h in hits})}", f"high credential was hit: {[h['fixture'] for h in hits]}")
        connects = {c["host"] for c in mock.snapshot("connects")}
        report.check(connects <= ALLOWED_UPSTREAM_HOSTS, "pinned run only connects to chatgpt.com through the local mock",
                     f"hosts={sorted(connects)}", f"unexpected CONNECT targets={sorted(connects - ALLOWED_UPSTREAM_HOSTS)}")

        # ---- absent priority credential turns bad (NO_AUDIO) -------------
        mock.phase = "probe-none"
        mock.reset()
        run_job(client, report, "probe-none audio", [none_id], audio_test, False)
        rows = history_rows(client)
        none_row = row_for(rows, none_id)
        if report.check(none_row is not None, "probe-none result recorded", f"result id={none_row.get('id') if none_row else None}", "no history row for the absent-priority account"):
            report.check(none_row.get("verdict") == "audio_mismatch" and none_row.get("audio") == "unheard",
                         "probe-none records audio_mismatch/unheard", f"verdict={none_row.get('verdict')} audio={none_row.get('audio')}",
                         f"verdict={none_row.get('verdict')} audio={none_row.get('audio')} error={none_row.get('error')}")
            report.check(none_row.get("priority_before") == 0 and none_row.get("priority_after") == 0,
                         "absent host priority reports 0 in results (host.auth.list cannot distinguish absent/0)",
                         f"before={none_row.get('priority_before')} after={none_row.get('priority_after')}",
                         f"before={none_row.get('priority_before')} after={none_row.get('priority_after')}")
        report.check(any(hit["fixture"] == "none" for hit in mock.snapshot("upstream")),
                     "mock upstream hit by the absent-priority file credential", f"hits={[h['fixture'] for h in mock.snapshot('upstream')]}",
                     "no upstream hit for tok-sentinel-none")

        # ---- background callback sample ---------------------------------
        mock.phase = "alert-run"
        mock.reset()
        run_job(client, report, "alert/bad run", [none_id], audio_test, True)

        def background_event():
            for hook in mock.snapshot("webhooks"):
                payload = hook.get("json")
                if isinstance(payload, dict) and payload.get("event") == "confirmed_anomaly" and payload.get("account") == none_id:
                    return hook
            return None

        hook = wait_for(background_event, CALLBACK_TIMEOUT, 0.4)
        if hook:
            payload = hook["json"]
            report.ok("background outbox notification reaches the webhook receiver",
                      f"event={payload.get('event')} account={payload.get('account')} message={payload.get('message')!r}")
        else:
            report.fail("background outbox notification reaches the webhook receiver",
                        f"no confirmed_anomaly webhook within {CALLBACK_TIMEOUT:.0f}s; received={[h.get('json') for h in mock.snapshot('webhooks')]}")
        _, state, _ = client.api({"op": "state"})
        notifications = state.get("notifications") if isinstance(state, dict) else None
        notif_events = [entry.get("event") for entry in (notifications or []) if isinstance(entry, dict)]
        report.check("confirmed_anomaly" in notif_events, "state.notifications records the background delivery",
                     f"events={notif_events[:6]}", f"events={notif_events[:6]}")
        _, state, _ = client.api({"op": "state"})
        accounts_after = {str(a.get("id")): a for a in (state.get("accounts") or []) if isinstance(a, dict)} if isinstance(state, dict) else {}
        none_state = accounts_after.get(none_id, {})
        report.check(none_state.get("health") == "degraded", "bad account becomes degraded after applied anomalies",
                     f"health={none_state.get('health')} bad={none_state.get('bad')} last_result={none_state.get('last_result')}",
                     f"health={none_state.get('health')} bad={none_state.get('bad')} last_result={none_state.get('last_result')}")

        # ---- notify test sample ------------------------------------------
        mock.phase = "notify-test"
        before = len(mock.snapshot("webhooks"))
        status, body, raw = client.api({"op": "notify", "channel": "webhook"})
        report.check(status == 200 and isinstance(body, dict) and body.get("ok") is True,
                     "op=notify webhook accepted", f"status={status} body={json.dumps(body)[:120]}", f"status={status} body={raw[:200].decode('utf-8', 'replace')}")
        test_hooks = [h for h in mock.snapshot("webhooks")[before:] if isinstance(h.get("json"), dict) and h["json"].get("event") == "test"]
        report.check(bool(test_hooks), "notify posts the immediate test callback sample",
                     f"payload={json.dumps(test_hooks[-1]['json'])[:200] if test_hooks else ''}",
                     f"no webhook with event=test; received={[h.get('json') for h in mock.snapshot('webhooks')[before:]]}")
        if test_hooks:
            report.check(test_hooks[-1]["json"].get("account") == TEST_NOTIFY_ACCOUNT, "notify test sample uses the opaque test account hash",
                         test_hooks[-1]["json"].get("account"), str(test_hooks[-1]["json"].get("account")))

        # ---- auto adjustment on the no-priority credential + restore ----
        status, body, raw = client.api({"op": "config", "config": build_config("auto")})
        report.check(status == 200 and isinstance(body, dict) and body.get("ok") is True,
                     "op=config switches action to auto", f"status={status}", f"status={status} body={raw[:200].decode('utf-8', 'replace')}")
        none_file_path = os.path.join(auth_dir, "codex-none.json")
        with open(none_file_path, "r", encoding="utf-8") as handle:
            file_before_adjust = json.load(handle)
        mock.phase = "auto-demote"
        mock.reset()
        run_job(client, report, "auto demote run", [none_id], audio_test, True)

        def host_priority_of(file_name: str):
            _, creds, _ = client.management("GET", "/v8/management/credentials")
            items = {str(item.get("id")): item for item in (creds.get("files") or []) if isinstance(item, dict)} if isinstance(creds, dict) else {}
            return items.get(file_name, {}).get("priority", "<absent>"), items.get(file_name, {})

        demoted_priority = wait_for(lambda: -100 if host_priority_of("codex-none.json")[0] == -100 else None, 12.0, 0.4)
        report.check(demoted_priority == -100, "auto adjustment patches host priority to -100",
                     f"codex-none.json host priority={host_priority_of('codex-none.json')[0]}",
                     f"codex-none.json host priority={host_priority_of('codex-none.json')[0]} (expected the configured -100)")
        with open(none_file_path, "r", encoding="utf-8") as handle:
            file_after_demote = json.load(handle)
        report.check(file_after_demote.get("priority") == -100, "auto adjustment writes priority into the auth file",
                     f"file priority={file_after_demote.get('priority')}", f"file priority={file_after_demote.get('priority')}")
        report.check({k: v for k, v in file_after_demote.items() if k != "priority"} == {k: v for k, v in file_before_adjust.items() if k != "priority"},
                     "demotion leaves every other OAuth field unchanged",
                     f"fields={sorted(file_after_demote)}", f"before={file_before_adjust} after={file_after_demote}")
        _, state_demoted, _ = client.api({"op": "state"})
        accounts_demoted = {str(a.get("id")): a for a in (state_demoted.get("accounts") or []) if isinstance(a, dict)} if isinstance(state_demoted, dict) else {}
        demoted_account = accounts_demoted.get(none_id, {})
        report.check(demoted_account.get("priority") == -100
                     and demoted_account.get("route") == "demoted"
                     and demoted_account.get("original") is None
                     and demoted_account.get("present") is False
                     and demoted_account.get("priority_present") is True,
                     "demoted no-priority account reports priority -100, ownership original null/present false",
                     f"priority={demoted_account.get('priority')} route={demoted_account.get('route')} original={demoted_account.get('original')} "
                     f"present={demoted_account.get('present')} priority_present={demoted_account.get('priority_present')}",
                     f"priority={demoted_account.get('priority')} route={demoted_account.get('route')} original={demoted_account.get('original')} "
                     f"present={demoted_account.get('present')} priority_present={demoted_account.get('priority_present')} "
                     f"(expected priority=-100, route=demoted, original=null, present=false, priority_present=true)")
        report.check(any(hit["fixture"] == "none" for hit in mock.snapshot("upstream")),
                     "auto demote run probes the no-priority credential through the mock", f"hits={[h['fixture'] for h in mock.snapshot('upstream')]}",
                     "no mock upstream hit during the auto demote run")
        demoted_hook = wait_for(lambda: next((h for h in mock.snapshot("webhooks") if isinstance(h.get("json"), dict) and h["json"].get("event") == "demoted"), None), CALLBACK_TIMEOUT, 0.4)
        report.check(demoted_hook is not None, "demotion enqueues a background webhook callback",
                     f"payload={json.dumps(demoted_hook.get('json'))[:200] if demoted_hook else ''}",
                     f"no demoted webhook within {CALLBACK_TIMEOUT:.0f}s; received={[h.get('json') for h in mock.snapshot('webhooks')]}")

        status, body, raw = client.api({"op": "restore", "id": none_id})
        report.check(status == 200 and isinstance(body, dict) and body.get("ok") is True,
                     "op=restore accepted for the demoted account", f"status={status} body={json.dumps(body)[:120]}",
                     f"status={status} body={raw[:200].decode('utf-8', 'replace')}")
        restored = wait_for(lambda: host_priority_of("codex-none.json")[0] == "<absent>", 12.0, 0.4)
        report.check(bool(restored), "restore clears the absent priority in the host API",
                     f"codex-none.json host priority={host_priority_of('codex-none.json')[0]}",
                     f"codex-none.json host priority={host_priority_of('codex-none.json')[0]} (expected absent)")
        with open(none_file_path, "r", encoding="utf-8") as handle:
            file_after_restore = json.load(handle)
        report.check(file_after_restore.get("priority") in (None, "<absent>"),
                     "restore writes null/absent priority back to the auth file", f"file priority={file_after_restore.get('priority', '<absent>')}",
                     f"file priority={file_after_restore.get('priority', '<absent>')}")
        report.check({k: v for k, v in file_after_restore.items() if k != "priority"} == {k: v for k, v in file_before_adjust.items() if k != "priority"},
                     "restore leaves every other OAuth field unchanged",
                     f"fields={sorted(file_after_restore)}", f"before={file_before_adjust} after={file_after_restore}")
        _, state_restored, _ = client.api({"op": "state"})
        accounts_restored = {str(a.get("id")): a for a in (state_restored.get("accounts") or []) if isinstance(a, dict)} if isinstance(state_restored, dict) else {}
        restored_account = accounts_restored.get(none_id, {})
        report.check(restored_account.get("priority") == 0
                     and restored_account.get("route") == "restored"
                     and restored_account.get("original") is None
                     and restored_account.get("priority_present") is False,
                     "restored no-priority account is back to priority 0 with priority_present false",
                     f"priority={restored_account.get('priority')} route={restored_account.get('route')} original={restored_account.get('original')} "
                     f"priority_present={restored_account.get('priority_present')}",
                     f"priority={restored_account.get('priority')} route={restored_account.get('route')} original={restored_account.get('original')} "
                     f"priority_present={restored_account.get('priority_present')}")

        # ---- cancel a running job ---------------------------------------
        mock.set_delay(1200)
        mock.phase = "cancel"
        mock.reset()
        cancel_test = {"mode": "audio_only", "audio_model": MODEL, "model": MODEL, "audio_count": 1, "rounds": 3}
        status, body, raw = client.api({"op": "run", "ids": [low_id], "test": cancel_test, "apply": False})
        if report.check(status == 200 and isinstance(body, dict) and body.get("id"), "cancel test run accepted",
                        f"job={body.get('id') if isinstance(body, dict) else None}", f"status={status} body={raw[:200].decode('utf-8', 'replace')}"):
            job_id = str(body["id"])
            status, cbody, craw = client.api({"op": "cancel", "id": job_id})
            report.check(status == 200 and isinstance(cbody, dict) and cbody.get("ok") is True, "op=cancel accepts the running job",
                         f"status={status} body={json.dumps(cbody)[:120]}", f"status={status} body={craw[:200].decode('utf-8', 'replace')}")

            def cancelled():
                _, payload, _ = client.api({"op": "jobs"})
                if not isinstance(payload, dict):
                    return None
                for job in payload.get("jobs") or []:
                    if isinstance(job, dict) and str(job.get("id")) == job_id and str(job.get("status")) != "running":
                        return job
                return None

            job = wait_for(cancelled, CANCEL_TIMEOUT)
            report.check(isinstance(job, dict) and job.get("status") == "cancelled", "cancelled job reaches cancelled state",
                         f"status={job.get('status') if isinstance(job, dict) else None} done={job.get('done') if isinstance(job, dict) else None}",
                         f"terminal job={job}")
            unknown_status, unknown_body, _ = client.api({"op": "cancel", "id": "job-does-not-exist"})
            report.check(unknown_status != 200, "op=cancel rejects an unknown job id", f"status={unknown_status} error={unknown_body.get('error') if isinstance(unknown_body, dict) else None}",
                         f"status={unknown_status} body={unknown_body}")
        mock.set_delay(0)
        mock.phase = "other"

        # On restart do not invoke the plugin UI until a detached worker has
        # opened a real model stream and the mock upstream saw its credential.
        scheduled = dict(build_config('auto'), on_start=True)
        status, _, _ = client.api({'op': 'config', 'config': scheduled})
        assert status == 200
        status, payload, _ = client.api({'op':'plan', 'plan': {
            'name':'startup', 'test':audio_test, 'include':[zero_id], 'enabled':True,
            'interval':120, 'retest':60, 'zone':'UTC', 'missed':'once', 'jitter':0,
        }})
        assert status == 200 and payload['id']
        # ---- reload: restart host with the same state directory ---------
        _, state_before, _ = client.api({"op": "state"})
        rows_before = history_rows(client)
        notifications_before = len((state_before or {}).get("notifications") or []) if isinstance(state_before, dict) else 0
        generation_before = client.generation
        host.stop()
        mock.phase = 'startup-plan'
        mock.reset()
        host.start()
        observed = wait_for(lambda: mock.snapshot('upstream'), 12.0, 0.2) or []
        report.check([h['fixture'] for h in observed] == ['zero'],
                     'detached persisted plan reaches selected credential without a browser',
                     'only the explicit-zero file was probed', str([h['fixture'] for h in observed]))

        def registered_again():
            if not host.alive():
                return "dead"
            status, _ = client.refresh()
            return True if status == 200 and client.meta.get("registered") else None

        again = wait_for(registered_again, RELOAD_TIMEOUT, 0.4)
        if again != True:
            report.fail("host restart re-registers plugin", f"exit={host.proc.poll() if host.proc else None} log:\n{host.log_tail()}")
        else:
            report.ok("host restart re-registers plugin", f"runtime_generation {generation_before} -> {client.generation}")
            status, state_after, raw = client.api({"op": "state"})
            report.check(status == 200 and isinstance(state_after, dict), "plugin API answers after reload", f"status={status}", f"status={status} body={raw[:160].decode('utf-8', 'replace')}")
            if isinstance(state_after, dict):
                ids_after = {str(a.get("id")) for a in (state_after.get("accounts") or []) if isinstance(a, dict)}
                report.check(ids_after >= {w["id"] for w in expected.values()}, "plugin state lists every account after reload",
                             f"accounts={len(ids_after)}", f"missing={sorted({w['id'] for w in expected.values()} - ids_after)}")
                cfg_after = state_after.get("config") if isinstance(state_after.get("config"), dict) else {}
                report.check(cfg_after.get("action") == "auto" and cfg_after.get("webhook") is True and MODEL in (cfg_after.get("audio_models") or []),
                             "saved config survives reload", f"action={cfg_after.get('action')} webhook={cfg_after.get('webhook')} audio_models={cfg_after.get('audio_models')}",
                             f"config after reload={json.dumps(cfg_after)[:240]}")
                rows_after = history_rows(client)
                report.check(len(rows_after) >= len(rows_before) and len(rows_before) > 0, "result history survives reload",
                             f"rows {len(rows_before)} -> {len(rows_after)}", f"rows {len(rows_before)} -> {len(rows_after)}")
                notifications_after = len(state_after.get("notifications") or [])
                report.check(notifications_after >= notifications_before, "notification audit survives reload",
                             f"notifications {notifications_before} -> {notifications_after}", f"notifications {notifications_before} -> {notifications_after}")

        scheduled_rows = wait_for(lambda: [r for r in history_rows(client) if r.get('source') == 'plan'], 5.0, 0.3) or []
        report.check(len(scheduled_rows)==1 and scheduled_rows[0].get('account')==zero_id and scheduled_rows[0].get('audio')=='correct',
                     'one successful startup run persisted', 'exactly one result', str(scheduled_rows)[:220])
        # ---- traffic audit ---------------------------------------------
        upstream = mock.snapshot("all_upstream")
        connects = mock.snapshot("all_connects")
        refused = mock.snapshot("all_refused")
        unexpected = sorted({c["host"] for c in connects} - ALLOWED_UPSTREAM_HOSTS)
        tokens_seen = sorted({hit["token"] for hit in upstream})
        phases = sorted({hit["phase"] for hit in upstream})
        report.check(set(tokens_seen) <= {f["token"] for f in FIXTURES},
                     "every upstream request used a fixture credential", f"tokens={tokens_seen} phases={phases}",
                     f"non-fixture token seen: {tokens_seen}")
        report.check(all(hit["host"] in ALLOWED_UPSTREAM_HOSTS for hit in upstream),
                     "every served upstream request came through the local mock", f"requests={len(upstream)}",
                     f"hosts={sorted({hit['host'] for hit in upstream})}")
        report.info("traffic audit",
                    f"codex requests={len(upstream)} tokens={tokens_seen} connects={sorted({c['target'] for c in connects})}; "
                    f"non-mock hosts refused locally={len(refused)} {unexpected} (host background version checks only, nothing forwarded)")

    except Exception as err:
        import traceback
        if os.environ.get("CPA_SMOKE_TRACE"):
            traceback.print_exc()
        report.fail("smoke test completed without unexpected errors", f"{type(err).__name__}: {err}")
    finally:
        if host is not None and host.alive():
            host.stop()
        mock.stop()
        print("", flush=True)
        for status, text in report.checks:
            print(f"[{status}] {text}", flush=True)
        failures = report.failures
        warnings = sum(1 for status, _ in report.checks if status == "WARN")
        kept = ""
        if failures or args.keep:
            kept = f" (workspace kept at {workspace})"
        else:
            shutil.rmtree(workspace, ignore_errors=True)
        print("", flush=True)
        print(f"summary: {failures} failed, {warnings} warnings{kept}", flush=True)
        exit_code = 1 if failures else 0
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
