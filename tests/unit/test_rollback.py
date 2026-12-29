"""Unit tests for the rollback module (install.sh --rollback delegation)."""

from __future__ import annotations

from pathlib import Path

import pytest

from anolis_workbench.core import deploy
from anolis_workbench.core import rollback as rollback_module


def test_rollback_success_wraps_run_rollback(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[dict] = []

    def _fake_run_rollback(executor=None, *, prefix, install_sh=None, progress_callback=None):
        calls.append({"executor": executor, "prefix": prefix})
        return "rollback complete"

    monkeypatch.setattr(deploy, "run_rollback", _fake_run_rollback)
    result = rollback_module.rollback(Path("/opt/anolis"))
    assert result.success is True
    assert result.output == "rollback complete"
    assert result.error is None
    assert calls[0]["prefix"] == Path("/opt/anolis")


def test_rollback_failure_surfaces_error(monkeypatch: pytest.MonkeyPatch) -> None:
    def _fake_run_rollback(executor=None, *, prefix, install_sh=None, progress_callback=None):
        raise deploy.DeployError("nothing to roll back: .prev not found")

    monkeypatch.setattr(deploy, "run_rollback", _fake_run_rollback)
    result = rollback_module.rollback(Path("/opt/anolis"))
    assert result.success is False
    assert result.error is not None
    assert "nothing to roll back" in result.error


def test_rollback_carries_an_unverified_install_sh_warning(monkeypatch: pytest.MonkeyPatch) -> None:
    warning = "WARNING: install.sh not verified: anolis v0.1.49 predates install.sh in SHA256SUMS"

    def _fake_run_rollback(executor=None, *, prefix, install_sh=None, progress_callback=None):
        progress_callback("unverified", warning)
        return "rollback complete"

    monkeypatch.setattr(deploy, "run_rollback", _fake_run_rollback)
    result = rollback_module.rollback(Path("/opt/anolis"))
    assert result.success is True
    assert result.warning == warning


def test_rollback_passes_a_given_install_sh_and_reports_which_ran(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[Path | None] = []

    def _fake_run_rollback(executor=None, *, prefix, install_sh=None, progress_callback=None):
        seen.append(install_sh)
        progress_callback("install_sh", "install.sh from /media/bundle/install.sh")
        return "rollback complete"

    monkeypatch.setattr(deploy, "run_rollback", _fake_run_rollback)
    result = rollback_module.rollback(Path("/opt/anolis"), install_sh=Path("/media/bundle/install.sh"))
    assert seen == [Path("/media/bundle/install.sh")]
    assert result.install_sh == "install.sh from /media/bundle/install.sh"


def test_the_rollback_cli_takes_install_sh(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    from anolis_workbench.cli import provision_cli

    seen: list[Path | None] = []

    def _fake_rollback(prefix, *, executor=None, install_sh=None):
        seen.append(install_sh)
        return rollback_module.RollbackResult(success=True, output="done", install_sh=f"install.sh from {install_sh}")

    monkeypatch.setattr(rollback_module, "rollback", _fake_rollback)
    monkeypatch.setattr("sys.argv", ["anolis-provision", "rollback", "--install-sh", "/media/bundle/install.sh"])
    assert provision_cli.main() == 0
    assert seen == [Path("/media/bundle/install.sh")]
    out = capsys.readouterr()
    assert "Script:   install.sh from /media/bundle/install.sh" in out.out
    assert "/media/bundle/install.sh is not checked against a release's SHA256SUMS" in out.err


# What do_rollback of install.sh printed on a temporary prefix, with systemctl and
# the health checks stubbed, so the health lines are not its own words.
def _ok(text: str) -> str:
    return f"\033[0;32m✓ {text}\033[0m"


def _warn(text: str) -> str:
    return f"\033[0;33m⚠ {text}\033[0m"


_END = [
    _ok("restored binaries from .prev/"),
    _ok("restarted anolis-runtime.service"),
    _ok("health: GET /v0/runtime/status OK"),
    _ok("health: run registry available"),
    _ok("health: 1/1 providers AVAILABLE"),
    _ok("rollback complete"),
]
_BINARIES_ONLY = (
    "rollback: restored binaries only; projects/ and config/runtime.yaml are left as the newer install had "
    "them, and may not fit this version"
)
_WHOLE_0_20_0 = [
    "  Rolling back the install in /opt/anolis...",
    "  rollback target: anolis-runtime 0.19.0",
    "  rollback: moved the newer /opt/anolis/projects/demo to /opt/anolis/.prev/meta/removed/projects/demo",
    _ok("restored /opt/anolis/projects/demo from .prev/"),
    "  config: replacing /opt/anolis/config/runtime.yaml; the previous file is at "
    "/opt/anolis/config/runtime.yaml.replaced-20261229T043833Z",
    _ok("restored /opt/anolis/config/runtime.yaml from .prev/"),
    *_END,
]
_OLD_BACKUP_0_20_0 = [
    "  Rolling back the install in /opt/anolis...",
    _warn("rollback target: version unknown (not recorded when this backup was taken)"),
    _warn(
        "rollback target: /opt/anolis/.prev does not match a record of what one version had (an older install.sh "
        "wrote to it, or it was interrupted). It may hold binaries of several versions: none is moved out of "
        "/opt/anolis/bin, and the project and runtime.yaml are not restored"
    ),
    _warn(_BINARIES_ONLY),
    *_END,
]
_0_18_0 = [
    "  Rolling back binaries in /opt/anolis...",
    _warn("rollback target: version unknown (not recorded when this backup was taken)"),
    *_END,
]


def test_rollback_lines_say_what_went_back_and_where_the_rest_is() -> None:
    assert deploy.rollback_lines("\n".join(_WHOLE_0_20_0)) == [
        "  rollback target: anolis-runtime 0.19.0",
        "  rollback: moved the newer /opt/anolis/projects/demo to /opt/anolis/.prev/meta/removed/projects/demo",
        "✓ restored /opt/anolis/projects/demo from .prev/",
        "  config: replacing /opt/anolis/config/runtime.yaml; the previous file is at "
        "/opt/anolis/config/runtime.yaml.replaced-20261229T043833Z",
        "✓ restored /opt/anolis/config/runtime.yaml from .prev/",
        "✓ restored binaries from .prev/",
        "✓ restarted anolis-runtime.service",
    ]


def test_rollback_lines_say_when_only_the_binaries_went_back() -> None:
    lines = deploy.rollback_lines("\n".join(_OLD_BACKUP_0_20_0))
    assert f"⚠ {_BINARIES_ONLY}" in lines
    # 0.18 and earlier do not warn of it, so what they restored has to say it.
    assert deploy.rollback_lines("\n".join(_0_18_0)) == [
        "⚠ rollback target: version unknown (not recorded when this backup was taken)",
        "✓ restored binaries from .prev/",
        "✓ restarted anolis-runtime.service",
    ]


def test_rollback_lines_keep_a_health_warning() -> None:
    output = "\n".join([_ok("restarted anolis-runtime.service"), _warn("health: provider ezo0 is not running")])
    assert deploy.rollback_lines(output)[-1] == "⚠ health: provider ezo0 is not running"


def test_the_rollback_cli_shows_every_line(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    from anolis_workbench.cli import provision_cli

    monkeypatch.setattr(deploy, "run_rollback", lambda *a, **k: "\n".join(_OLD_BACKUP_0_20_0))
    monkeypatch.setattr("sys.argv", ["anolis-provision", "rollback"])
    assert provision_cli.main() == 0
    out = capsys.readouterr().out
    assert _BINARIES_ONLY in out
    assert "rollback complete" in out


def test_home_gets_the_lines_from_api_rollback(monkeypatch: pytest.MonkeyPatch) -> None:
    from anolis_workbench.server import app

    monkeypatch.setattr(deploy, "run_rollback", lambda *a, **k: "\n".join(_OLD_BACKUP_0_20_0))
    replies: list[tuple[int, dict]] = []

    class _Request:
        def _json(self, status: int, body: dict) -> None:
            replies.append((status, body))

    app._Handler._trigger_rollback(_Request())  # type: ignore[arg-type]
    assert replies[0][0] == 200
    assert f"⚠ {_BINARIES_ONLY}" in replies[0][1]["lines"]
