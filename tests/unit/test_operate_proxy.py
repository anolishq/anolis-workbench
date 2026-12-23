"""Unit tests for the operate proxy's remote-runtime override and Bearer auth.

The proxy historically targeted only the locally-launched runtime and
forwarded no Authorization header, so a laptop-hosted workbench received 401
from an auth-enabled device (auth-by-default installs bind 0.0.0.0 with auth
on). ANOLIS_WORKBENCH_RUNTIME_URL / ANOLIS_WORKBENCH_RUNTIME_TOKEN are the
interim remote-operate surface until the device-registry UX
(anolishq/anolis#164).
"""

from __future__ import annotations

import email.message
import http.server
import io
import json
import queue
import socket
import struct
import threading
import time
import urllib.error
import urllib.request
from typing import Any

import pytest

from anolis_workbench.core import workbench_service
from anolis_workbench.server.routes import operate


@pytest.fixture(autouse=True)
def _no_host_token_copy(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Never read this machine's real token copy."""
    monkeypatch.setattr(workbench_service, "RUNTIME_TOKEN_FILE", tmp_path / "absent-token")


@pytest.fixture(autouse=True)
def _no_cached_resolution(monkeypatch: pytest.MonkeyPatch) -> None:
    """Each test resolves the target for itself (wb#754)."""
    monkeypatch.setattr(operate, "_resolved", None)


class _FakeHandler:
    """Just enough of BaseHTTPRequestHandler for proxy_runtime."""

    def __init__(self) -> None:
        self.headers: dict[str, str] = {"Content-Type": "application/json"}
        self.rfile = io.BytesIO(b"")
        self.wfile = io.BytesIO()
        self.sent_status: int | None = None
        self.sent_headers: list[tuple[str, str]] = []
        self.json_payloads: list[tuple[int, dict[str, Any]]] = []

    def send_response(self, status: int) -> None:
        self.sent_status = status

    def send_header(self, key: str, value: str) -> None:
        self.sent_headers.append((key, value))

    def end_headers(self) -> None:
        pass

    def _json(self, status: int, payload: dict[str, Any]) -> None:
        self.json_payloads.append((status, payload))


class _FakeResponse:
    status = 200
    headers: dict[str, str] = {}

    def read(self, *_args: Any) -> bytes:
        return b"{}"

    def __enter__(self) -> "_FakeResponse":
        return self

    def __exit__(self, *_exc: Any) -> None:
        pass


def test_runtime_base_env_override_wins_without_local_runtime(monkeypatch) -> None:
    monkeypatch.setenv("ANOLIS_WORKBENCH_RUNTIME_URL", "http://192.0.2.10:8080/")
    # Local launcher reports nothing running; the override must not care.
    monkeypatch.setattr(operate.launcher_module, "get_status", lambda: {"running": False})

    base, error, status = operate._runtime_base()

    assert base == "http://192.0.2.10:8080"  # trailing slash stripped
    assert error is None
    assert status == 200


def test_runtime_base_without_override_requires_local_runtime(monkeypatch) -> None:
    monkeypatch.delenv("ANOLIS_WORKBENCH_RUNTIME_URL", raising=False)
    monkeypatch.setattr(operate.launcher_module, "get_status", lambda: {"running": False})

    base, error, status = operate._runtime_base()

    assert base is None
    assert status == 503


def test_proxy_attaches_bearer_token_when_configured(monkeypatch) -> None:
    monkeypatch.setenv("ANOLIS_WORKBENCH_RUNTIME_URL", "http://192.0.2.10:8080")
    monkeypatch.setenv("ANOLIS_WORKBENCH_RUNTIME_TOKEN", "sekrit-token")

    captured: dict[str, Any] = {}

    def fake_urlopen(req: urllib.request.Request, timeout: float | None = None):
        captured["url"] = req.full_url
        captured["auth"] = req.get_header("Authorization")
        return _FakeResponse()

    monkeypatch.setattr(operate.urllib.request, "urlopen", fake_urlopen)

    handler = _FakeHandler()
    operate.proxy_runtime(handler, "GET", "/v0/runtime/status")

    assert captured["url"] == "http://192.0.2.10:8080/v0/runtime/status"
    assert captured["auth"] == "Bearer sekrit-token"
    assert handler.sent_status == 200


def test_proxy_sends_no_auth_header_without_token(monkeypatch) -> None:
    monkeypatch.setenv("ANOLIS_WORKBENCH_RUNTIME_URL", "http://192.0.2.10:8080")
    monkeypatch.delenv("ANOLIS_WORKBENCH_RUNTIME_TOKEN", raising=False)

    captured: dict[str, Any] = {}

    def fake_urlopen(req: urllib.request.Request, timeout: float | None = None):
        captured["auth"] = req.get_header("Authorization")
        return _FakeResponse()

    monkeypatch.setattr(operate.urllib.request, "urlopen", fake_urlopen)

    handler = _FakeHandler()
    operate.proxy_runtime(handler, "GET", "/v0/runtime/status")

    assert captured["auth"] is None


def test_runtime_base_targets_the_running_variants_port(monkeypatch) -> None:
    """Operate must proxy to the port the RUNNING variant declares (#255).

    A fixed default here is worse than an error: the launcher still reports the
    runtime as running, so the UI shows a live project and then 502s on every
    call to it.
    """
    monkeypatch.delenv("ANOLIS_WORKBENCH_RUNTIME_URL", raising=False)
    monkeypatch.setattr(operate.launcher_module, "get_status", lambda: {"running": True, "active_project": "rig"})
    monkeypatch.setattr(
        operate.projects_module,
        "get_project",
        lambda name: {
            "format": "machine-profile",
            "authored": True,
            "profile": {"machine_id": "rig", "runtime_profiles": {"manual": "x"}, "providers": {}},
            "variants": {"manual": {"http": {"bind": "127.0.0.1", "port": 8085}}},
            "providers": {},
            "launch": {"variant": "manual"},
        },
    )

    base, error, status = operate._runtime_base()
    assert (base, error, status) == ("http://127.0.0.1:8085", None, 200)


def test_runtime_base_follows_the_launch_variant(monkeypatch) -> None:
    monkeypatch.delenv("ANOLIS_WORKBENCH_RUNTIME_URL", raising=False)
    monkeypatch.setattr(operate.launcher_module, "get_status", lambda: {"running": True, "active_project": "rig"})
    monkeypatch.setattr(
        operate.projects_module,
        "get_project",
        lambda name: {
            "format": "machine-profile",
            "authored": True,
            "profile": {"machine_id": "rig", "runtime_profiles": {}, "providers": {}},
            "variants": {
                "manual": {"http": {"port": 8080}},
                "automation": {"http": {"port": 9090}},
            },
            "providers": {},
            "launch": {"variant": "automation"},
        },
    )

    base, _, _ = operate._runtime_base()
    assert base == "http://127.0.0.1:9090"


class _GoneClient(io.BytesIO):
    """A response stream whose client has disconnected."""

    def __init__(self, error: type[OSError]) -> None:
        super().__init__()
        self.error = error

    def write(self, _data: Any) -> int:
        raise self.error()


class _EventStream(_FakeResponse):
    def __init__(self) -> None:
        self.reads = 0
        self.closed = False

    def read1(self, *_args: Any) -> bytes:
        self.reads += 1
        return b"data: {}\n\n"

    def __exit__(self, *_exc: Any) -> None:
        self.closed = True


@pytest.mark.parametrize("error", [BrokenPipeError, ConnectionResetError, ConnectionAbortedError])
def test_event_stream_ends_quietly_when_the_client_leaves(monkeypatch, error: type[OSError]) -> None:
    """A closed Operate tab must not raise out of the /v0/events proxy, and
    the proxy must stop reading the runtime's stream for it (#468)."""
    monkeypatch.setenv("ANOLIS_WORKBENCH_RUNTIME_URL", "http://192.0.2.10:8080")
    upstream = _EventStream()
    monkeypatch.setattr(operate.urllib.request, "urlopen", lambda req: upstream)

    handler = _FakeHandler()
    handler.wfile = _GoneClient(error)
    operate.proxy_runtime(handler, "GET", "/v0/events")

    assert upstream.reads == 1
    assert upstream.closed


def _upstream_that_stops_mid_stream(reset: bool) -> tuple[int, threading.Thread]:
    """A runtime that sends one chunk of a chunked event stream, then exits
    without the terminating chunk, as a stopped runtime does (#959). With
    `reset`, it resets the connection, as a host that drops off the network."""
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    listener.bind(("127.0.0.1", 0))
    listener.listen(1)

    def serve() -> None:
        with listener:
            conn, _ = listener.accept()
            with conn:
                conn.recv(65536)
                event = b"data: {}\n\n"
                conn.sendall(
                    b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n"
                    + f"{len(event):x}\r\n".encode()
                    + event
                    + b"\r\n"
                )
                if reset:
                    time.sleep(0.2)  # let the proxy read the event first
                    conn.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))

    thread = threading.Thread(target=serve, daemon=True)
    thread.start()
    return listener.getsockname()[1], thread


@pytest.mark.parametrize("reset", [False, True], ids=["closed", "reset"])
def test_event_stream_ends_quietly_when_the_runtime_stops_mid_stream(monkeypatch, reset: bool) -> None:
    """A runtime that stops mid-stream leaves the chunked response unfinished;
    the proxy ends the browser's stream as on a clean end, without raising."""
    port, upstream = _upstream_that_stops_mid_stream(reset)
    monkeypatch.setenv("ANOLIS_WORKBENCH_RUNTIME_URL", f"http://127.0.0.1:{port}")
    handler = _FakeHandler()

    operate.proxy_runtime(handler, "GET", "/v0/events")

    upstream.join(timeout=5)
    assert not upstream.is_alive()
    assert handler.sent_status == 200
    assert handler.wfile.getvalue() == b"data: {}\n\n"
    assert getattr(handler, "close_connection", False) is True


# install --workbench-service copies the local runtime's token into a file
# the workbench reads; the value below is obviously fake.
_CRED_TOKEN = "fake-credential-token-0000"


def _proxied_auth(monkeypatch: pytest.MonkeyPatch) -> str | None:
    captured: dict[str, Any] = {}

    def fake_urlopen(req: urllib.request.Request, timeout: float | None = None):
        captured["auth"] = req.get_header("Authorization")
        return _FakeResponse()

    monkeypatch.setattr(operate.urllib.request, "urlopen", fake_urlopen)
    operate.proxy_runtime(_FakeHandler(), "GET", "/v0/runtime/status")
    auth: str | None = captured["auth"]
    return auth


@pytest.fixture
def credential(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    copy = tmp_path / "workbench-runtime-token"
    copy.write_text(_CRED_TOKEN + "\n", encoding="utf-8")
    monkeypatch.setattr(workbench_service, "RUNTIME_TOKEN_FILE", copy)
    monkeypatch.delenv("ANOLIS_WORKBENCH_RUNTIME_TOKEN", raising=False)


def _local_runtime(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ANOLIS_WORKBENCH_RUNTIME_URL", raising=False)
    monkeypatch.setattr(operate, "_runtime_base", lambda: ("http://127.0.0.1:8080", None, 200))


def test_proxy_sends_the_credential_token_to_the_local_runtime(credential: None, monkeypatch) -> None:
    _local_runtime(monkeypatch)
    assert _proxied_auth(monkeypatch) == f"Bearer {_CRED_TOKEN}"


def test_an_explicit_token_wins_over_the_credential(credential: None, monkeypatch) -> None:
    _local_runtime(monkeypatch)
    monkeypatch.setenv("ANOLIS_WORKBENCH_RUNTIME_TOKEN", "explicit-fake-token")
    assert _proxied_auth(monkeypatch) == "Bearer explicit-fake-token"


def test_the_credential_token_never_goes_to_a_remote_override(credential: None, monkeypatch) -> None:
    monkeypatch.setenv("ANOLIS_WORKBENCH_RUNTIME_URL", "http://192.0.2.10:8080")
    assert _proxied_auth(monkeypatch) is None


def test_the_credential_token_never_goes_to_a_loopback_override(credential: None, monkeypatch) -> None:
    """A loopback override may be an ssh tunnel to another machine, so the
    override rule holds even where the host check alone would pass."""
    monkeypatch.setenv("ANOLIS_WORKBENCH_RUNTIME_URL", "http://127.0.0.1:18080")
    assert _proxied_auth(monkeypatch) is None


def test_no_credential_sends_no_token(monkeypatch) -> None:
    _local_runtime(monkeypatch)
    monkeypatch.delenv("ANOLIS_WORKBENCH_RUNTIME_TOKEN", raising=False)
    assert _proxied_auth(monkeypatch) is None


# ---------------------------------------------------------------------------
# The credential token goes only to this machine, whatever a project's
# http.bind says.
# ---------------------------------------------------------------------------


def _project_bind(monkeypatch: pytest.MonkeyPatch, bind: object) -> None:
    """The launcher reports a running project whose runtime binds `bind`."""
    monkeypatch.delenv("ANOLIS_WORKBENCH_RUNTIME_URL", raising=False)
    monkeypatch.setattr(operate.launcher_module, "get_status", lambda: {"running": True, "active_project": "p"})
    monkeypatch.setattr(operate.projects_module, "get_project", lambda name: {})
    monkeypatch.setattr(
        operate.launcher_module, "active_runtime_config", lambda system: {"http": {"bind": bind, "port": 8080}}
    )


@pytest.mark.parametrize(
    "bind",
    [
        "user@evil.example",
        "127.0.0.1@evil.example",
        "evil.example/x",
        "evil.example#x",
        "evil.example?x",
        "127.0.0.1:9999",
        "evil.example:80",
        "[::1]:80",
        "[127.0.0.1]",
        "[evil.example]",
        " 127.0.0.1",
        "127.0.0.1\n",
    ],
)
def test_a_bind_that_is_not_a_bare_address_is_refused(bind: str, monkeypatch) -> None:
    _project_bind(monkeypatch, bind)
    assert operate._runtime_base() == (None, "Runtime bind address is invalid", 500)


@pytest.mark.parametrize(
    ("bind", "base"),
    [
        ("127.0.0.1", "http://127.0.0.1:8080"),
        ("localhost", "http://localhost:8080"),
        ("0.0.0.0", "http://0.0.0.0:8080"),
        ("::1", "http://[::1]:8080"),
        ("[::1]", "http://[::1]:8080"),
        ("runtime.local", "http://runtime.local:8080"),
        ("", "http://127.0.0.1:8080"),
    ],
)
def test_a_bare_bind_builds_the_target(bind: str, base: str, monkeypatch) -> None:
    _project_bind(monkeypatch, bind)
    assert operate._runtime_base() == (base, None, 200)


def test_a_refused_bind_never_reaches_the_network(credential: None, monkeypatch) -> None:
    _project_bind(monkeypatch, "user@evil.example")

    def no_urlopen(*args: Any, **kwargs: Any) -> Any:
        raise AssertionError("the proxy must not connect")

    monkeypatch.setattr(operate.urllib.request, "urlopen", no_urlopen)
    handler = _FakeHandler()
    operate.proxy_runtime(handler, "GET", "/v0/runtime/status")
    assert handler.json_payloads == [(500, {"error": "Runtime bind address is invalid"})]


@pytest.mark.parametrize(
    "base",
    [
        "http://user@evil.example:80",
        "http://127.0.0.1@evil.example:80",
        "http://evil.example:8080",
        "http://localhost.evil.example:8080",
        "http://127.0.0.1.evil.example:8080",
        "http://192.0.2.10:8080",
        "http://[2001:db8::1]:8080",
        "http://[::ffff:192.0.2.10]:8080",
        "http://[fe80::1]:8080",
    ],
)
def test_the_credential_token_never_goes_to_another_host(base: str, credential: None, monkeypatch) -> None:
    monkeypatch.delenv("ANOLIS_WORKBENCH_RUNTIME_URL", raising=False)
    assert operate.runtime_token(base) == ""


@pytest.mark.parametrize(
    "base",
    [
        "http://127.0.0.1:8080",
        "http://127.5.6.7:8080",
        "http://localhost:8080",
        "http://[::1]:8080",
        "http://0.0.0.0:8080",
        "http://[::]:8080",
    ],
)
def test_the_credential_token_goes_to_this_machine(base: str, credential: None, monkeypatch) -> None:
    monkeypatch.delenv("ANOLIS_WORKBENCH_RUNTIME_URL", raising=False)
    assert operate.runtime_token(base) == _CRED_TOKEN


# ---------------------------------------------------------------------------
# A software stop goes to the last resolved target without reading a project
# (#612).
# ---------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def _no_remembered_target(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(operate, "_last_target", None)


def _running_on(monkeypatch: pytest.MonkeyPatch, port: int) -> None:
    monkeypatch.delenv("ANOLIS_WORKBENCH_RUNTIME_URL", raising=False)
    monkeypatch.setattr(operate.launcher_module, "get_status", lambda: {"running": True, "active_project": "rig"})
    monkeypatch.setattr(operate.projects_module, "get_project", lambda name: {})
    monkeypatch.setattr(
        operate.launcher_module, "active_runtime_config", lambda system: {"http": {"bind": "127.0.0.1", "port": port}}
    )


def _no_lookup(*_args: Any) -> Any:
    raise AssertionError("the stop route looked the runtime up")


def _forbid_lookups(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(operate.launcher_module, "get_status", _no_lookup)
    monkeypatch.setattr(operate.projects_module, "get_project", _no_lookup)
    monkeypatch.setattr(operate.projects_module.canonical, "read_project", _no_lookup)


def _recording_urlopen(monkeypatch: pytest.MonkeyPatch, refuse: tuple[str, ...] = ()) -> list[str]:
    urls: list[str] = []

    def fake_urlopen(req: urllib.request.Request, timeout: float | None = None):
        urls.append(req.full_url)
        if req.full_url.startswith(refuse):
            raise urllib.error.URLError(ConnectionRefusedError(111, "Connection refused"))
        return _FakeResponse()

    monkeypatch.setattr(operate.urllib.request, "urlopen", fake_urlopen)
    return urls


def test_a_stop_reads_no_project(monkeypatch) -> None:
    _running_on(monkeypatch, 8085)
    assert operate._runtime_base()[0] == "http://127.0.0.1:8085"  # an Operate poll
    _forbid_lookups(monkeypatch)
    urls = _recording_urlopen(monkeypatch)

    handler = _FakeHandler()
    operate.proxy_runtime(handler, "POST", "/v0/estop")

    assert urls == ["http://127.0.0.1:8085/v0/estop"]
    assert handler.sent_status == 200


def test_a_stop_before_any_poll_resolves_the_target(monkeypatch) -> None:
    _running_on(monkeypatch, 8085)
    urls = _recording_urlopen(monkeypatch)

    operate.proxy_runtime(_FakeHandler(), "POST", "/v0/estop")

    assert urls == ["http://127.0.0.1:8085/v0/estop"]


def test_a_stop_resolves_afresh_when_the_last_target_is_gone(monkeypatch) -> None:
    _running_on(monkeypatch, 8085)
    operate._runtime_base()
    _running_on(monkeypatch, 8086)  # another project now runs
    urls = _recording_urlopen(monkeypatch, refuse=("http://127.0.0.1:8085",))

    handler = _FakeHandler()
    operate.proxy_runtime(handler, "POST", "/v0/estop")

    assert urls == ["http://127.0.0.1:8085/v0/estop", "http://127.0.0.1:8086/v0/estop"]
    assert handler.sent_status == 200


def test_a_stop_with_nothing_running_reports_it(monkeypatch) -> None:
    _running_on(monkeypatch, 8085)
    operate._runtime_base()
    monkeypatch.setattr(operate.launcher_module, "get_status", lambda: {"running": False})
    urls = _recording_urlopen(monkeypatch, refuse=("http://127.0.0.1:8085",))

    handler = _FakeHandler()
    operate.proxy_runtime(handler, "POST", "/v0/estop")

    assert urls == ["http://127.0.0.1:8085/v0/estop"]
    assert handler.json_payloads == [(503, {"error": "Runtime is not running"})]


def test_a_stop_at_an_unchanged_target_that_refuses_is_a_502(monkeypatch) -> None:
    _running_on(monkeypatch, 8085)
    operate._runtime_base()
    urls = _recording_urlopen(monkeypatch, refuse=("http://127.0.0.1:8085",))

    handler = _FakeHandler()
    operate.proxy_runtime(handler, "POST", "/v0/estop")

    assert urls == ["http://127.0.0.1:8085/v0/estop"]
    assert [status for status, _ in handler.json_payloads] == [502]


def test_a_stop_follows_the_override(monkeypatch) -> None:
    _running_on(monkeypatch, 8085)
    operate._runtime_base()
    monkeypatch.setenv("ANOLIS_WORKBENCH_RUNTIME_URL", "http://192.0.2.10:8080")
    urls = _recording_urlopen(monkeypatch)

    operate.proxy_runtime(_FakeHandler(), "POST", "/v0/estop")

    assert urls == ["http://192.0.2.10:8080/v0/estop"]


@pytest.mark.parametrize(("method", "path"), [("GET", "/v0/runtime/status"), ("POST", "/v0/estop/clear")])
def test_other_requests_resolve_the_target_each_time(method: str, path: str, monkeypatch) -> None:
    _running_on(monkeypatch, 8085)
    operate._runtime_base()
    monkeypatch.setattr(operate.launcher_module, "get_status", lambda: {"running": False})
    urls = _recording_urlopen(monkeypatch)

    handler = _FakeHandler()
    operate.proxy_runtime(handler, method, path)

    assert urls == []
    assert handler.json_payloads == [(503, {"error": "Runtime is not running"})]


# ---------------------------------------------------------------------------
# /v0/events forwards each event as it arrives, and lets the runtime's stream
# go once the client has (#616). Real sockets: the fault was in how
# http.client reads a chunked stream, which a fake response can't show.
# ---------------------------------------------------------------------------


class _ChunkedEvents(http.server.BaseHTTPRequestHandler):
    """A runtime's /v0/events, chunked as cpp-httplib sends it. The test
    paces it through the server's `send_next` queue, one event per item."""

    protocol_version = "HTTP/1.1"

    def do_GET(self) -> None:  # noqa: N802
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        state = self.server.state  # type: ignore[attr-defined]
        try:
            while True:
                seq = state["send_next"].get(timeout=10)
                if seq is None:
                    return
                event = f'event: state_update\ndata: {{"seq": {seq}}}\n\n'.encode()
                # Recorded before the write: the client can read the event
                # before this thread runs again.
                state["sent"].append(seq)
                self.wfile.write(f"{len(event):x}\r\n".encode() + event + b"\r\n")
                self.wfile.flush()
                # Has the proxy closed its end? A peek at a closed socket is b"".
                time.sleep(0.05)
                self.connection.setblocking(False)
                try:
                    if self.connection.recv(1, socket.MSG_PEEK) == b"":
                        state["upstream_closed_after"] = seq
                        return
                except BlockingIOError:
                    pass
                finally:
                    self.connection.setblocking(True)
                state["checked"] = seq
        except (OSError, queue.Empty):
            return

    def log_message(self, *_args: Any) -> None:
        pass


class _ProxyHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        operate.proxy_runtime(self, "GET", self.path)

    def _json(self, status: int, payload: dict[str, Any]) -> None:
        raise AssertionError((status, payload))

    def log_message(self, *_args: Any) -> None:
        pass


@pytest.fixture
def event_stream(monkeypatch: pytest.MonkeyPatch):
    """A client socket reading /v0/events through proxy_runtime, and the
    runtime's state: its `send_next` queue and the events it `sent`."""
    state: dict[str, Any] = {"send_next": queue.Queue(), "sent": [], "checked": 0, "upstream_closed_after": None}
    runtime = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _ChunkedEvents)
    runtime.state = state  # type: ignore[attr-defined]
    proxy = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _ProxyHandler)
    for server in (runtime, proxy):
        threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("ANOLIS_WORKBENCH_RUNTIME_URL", f"http://127.0.0.1:{runtime.server_address[1]}")

    client = socket.create_connection(("127.0.0.1", proxy.server_address[1]), timeout=3)
    client.sendall(b"GET /v0/events HTTP/1.1\r\nHost: workbench\r\nAccept: text/event-stream\r\n\r\n")
    try:
        yield client, state
    finally:
        state["send_next"].put(None)
        client.close()
        for server in (runtime, proxy):
            server.shutdown()
            server.server_close()


def _read_until(client: socket.socket, marker: bytes) -> bytes:
    received = b""
    while marker not in received:
        data = client.recv(65536)  # the socket's 3 s timeout fails a stalled stream
        if not data:
            raise AssertionError(f"stream ended before {marker!r}")
        received += data
    return received


def test_each_event_reaches_the_client_before_the_next_is_sent(event_stream) -> None:
    client, state = event_stream
    for seq in (1, 2, 3):
        state["send_next"].put(seq)
        _read_until(client, f'"seq": {seq}}}'.encode())
        assert state["sent"] == list(range(1, seq + 1))


def test_the_runtime_stream_closes_within_two_events_of_the_client_leaving(event_stream) -> None:
    client, state = event_stream
    state["send_next"].put(1)
    deadline = time.monotonic() + 2
    while state["checked"] < 1 and time.monotonic() < deadline:
        time.sleep(0.01)
    assert state["sent"] == [1]  # the proxy holds the runtime's stream open

    client.close()
    for seq in range(2, 12):
        state["send_next"].put(seq)
        deadline = time.monotonic() + 2
        while state["checked"] < seq and state["upstream_closed_after"] is None and time.monotonic() < deadline:
            time.sleep(0.01)
        if state["upstream_closed_after"] is not None:
            break

    assert state["upstream_closed_after"] is not None, f"upstream still open after events {state['sent']}"
    assert state["upstream_closed_after"] <= 3  # event 1, then at most two after the close


# ---------------------------------------------------------------------------
# A 401 from the runtime says what to run (#722)
# ---------------------------------------------------------------------------


def _runtime_answers(monkeypatch: pytest.MonkeyPatch, code: int, body: bytes) -> None:
    monkeypatch.setenv("ANOLIS_WORKBENCH_RUNTIME_URL", "http://127.0.0.1:8080")

    def fake_urlopen(req: urllib.request.Request, timeout: float | None = None):
        headers = email.message.Message()
        headers["Content-Type"] = "application/json"
        raise urllib.error.HTTPError(req.full_url, code, "refused", headers, io.BytesIO(body))

    monkeypatch.setattr(operate.urllib.request, "urlopen", fake_urlopen)


_RUNTIME_401 = b'{"status": {"code": "UNAUTHENTICATED", "message": "unauthorized"}}'


def _proxied_error(handler: _FakeHandler) -> dict[str, Any]:
    payload: dict[str, Any] = json.loads(handler.wfile.getvalue())
    return payload


def test_a_401_with_no_token_says_how_to_install_one(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ANOLIS_WORKBENCH_RUNTIME_TOKEN", raising=False)
    _runtime_answers(monkeypatch, 401, _RUNTIME_401)
    handler = _FakeHandler()

    operate.proxy_runtime(handler, "POST", "/v0/mode")

    assert handler.sent_status == 401
    message = _proxied_error(handler)["status"]["message"]
    assert "anolis-provision workbench-service" in message
    assert "no token" in message


def test_a_401_with_a_token_says_how_to_refresh_it(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ANOLIS_WORKBENCH_RUNTIME_TOKEN", "stale-token")
    _runtime_answers(monkeypatch, 401, _RUNTIME_401)
    handler = _FakeHandler()

    operate.proxy_runtime(handler, "GET", "/v0/runtime/status")

    assert handler.sent_status == 401
    message = _proxied_error(handler)["status"]["message"]
    assert "anolis-provision workbench-service" in message
    assert "refused" in message
    assert "stale-token" not in message


def test_another_runtime_error_passes_through_unchanged(monkeypatch: pytest.MonkeyPatch) -> None:
    body = b'{"status": {"code": "FAILED_PRECONDITION", "message": "mode change refused"}}'
    _runtime_answers(monkeypatch, 409, body)
    handler = _FakeHandler()

    operate.proxy_runtime(handler, "POST", "/v0/mode")

    assert handler.sent_status == 409
    assert handler.wfile.getvalue() == body
