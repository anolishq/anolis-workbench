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
