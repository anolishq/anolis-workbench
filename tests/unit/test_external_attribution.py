"""A runtime the workbench did not start is named after a project only when
the install ties it to one (#559).

The workbench probed each project's loopback port and named the first project,
by name, whose port answered. Several projects on port 8080 made the header
name the wrong one, and Compose offered to save into it as the running project.
"""

from __future__ import annotations

import json
import pathlib
import shutil

import pytest

from anolis_workbench.core import installed_project, launcher, paths, projects
from anolis_workbench.server.routes import operate

FIXTURE = pathlib.Path(__file__).parent.parent / "fixtures" / "imported-profile"
PROFILE = "imported-profile"
PORT = 18124


@pytest.fixture(autouse=True)
def _fresh(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(installed_project, "_last_signature", None)
    monkeypatch.setattr(launcher, "_candidates", None)
    monkeypatch.delenv("ANOLIS_WORKBENCH_RUNTIME_URL", raising=False)


@pytest.fixture
def installed(tmp_path: pathlib.Path) -> None:
    """The project install.sh installed, on PORT."""
    root = tmp_path / "opt-anolis"
    shutil.copytree(FIXTURE, root / "projects" / PROFILE)
    (root / "config").mkdir(parents=True)
    (root / "config" / "runtime.yaml").write_text(f"http:\n  port: {PORT}\n", encoding="utf-8")
    (root / "manifest.json").write_text(
        json.dumps({"schema_version": 1, "profile": PROFILE, "version": "0.6.0", "prefix": str(root)}),
        encoding="utf-8",
    )
    installed_project.sync(root)


def _answering(monkeypatch: pytest.MonkeyPatch, *ports: int) -> None:
    monkeypatch.setattr(launcher, "_runtime_alive", lambda bind, port, timeout_s=0.5: port in ports)


def test_the_installed_project_is_named_even_after_another_on_its_port(
    installed: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """ "aaa" sorts first and claims the same port; the install says whose it is."""
    real = launcher._external_candidates
    monkeypatch.setattr(launcher, "_external_candidates", lambda: [("aaa", "127.0.0.1", PORT, False), *real()])
    _answering(monkeypatch, PORT)
    found = launcher._discover_external_runtime()
    assert found is not None and found["project"] == PROFILE


def test_a_port_only_one_project_claims_names_that_project(monkeypatch: pytest.MonkeyPatch) -> None:
    """A runtime started by hand, or a tunnel, on a port no other project uses
    is that project's: the port ties it, and Operate stays reachable."""
    monkeypatch.setattr(launcher, "_external_candidates", lambda: [("solo", "127.0.0.1", 8091, False)])
    _answering(monkeypatch, 8091)
    found = launcher._discover_external_runtime()
    assert found is not None and found["project"] == "solo"


def test_localhost_and_127_0_0_1_are_one_port(monkeypatch: pytest.MonkeyPatch) -> None:
    """Two projects on port 8080, one written as localhost: the port is shared,
    so neither is named."""
    docs = {"a": {"bind": "localhost", "port": 8080}, "b": {"bind": "127.0.0.1", "port": 8080}}
    for name in docs:
        (paths.SYSTEMS_ROOT / name).mkdir(parents=True)
    monkeypatch.setattr(projects, "get_project", lambda name: {"name": name})
    monkeypatch.setattr(launcher, "active_runtime_config", lambda doc: {"http": docs[doc["name"]]})
    _answering(monkeypatch, 8080)
    found = launcher._discover_external_runtime()
    assert found is not None and found["project"] is None


def test_an_older_install_of_the_same_prefix_is_not_tied(
    tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Two installs into one prefix leave both projects marked installed_from;
    only the one the prefix's manifest names now is tied to its runtime."""
    root = tmp_path / "opt-anolis"
    (root / "config").mkdir(parents=True)
    (root / "config" / "runtime.yaml").write_text(f"http:\n  port: {PORT}\n", encoding="utf-8")
    for profile in ("aaa-old", "zzz-new"):
        shutil.rmtree(root / "projects", ignore_errors=True)
        shutil.copytree(FIXTURE, root / "projects" / profile)
        (root / "manifest.json").write_text(
            json.dumps({"schema_version": 1, "profile": profile, "version": "0.6.0", "prefix": str(root)}),
            encoding="utf-8",
        )
        monkeypatch.setattr(installed_project, "_last_signature", None)
        installed_project.sync(root)
    monkeypatch.setattr(launcher, "_candidates", None)
    tied = {name for name, _bind, _port, is_tied in launcher._external_candidates() if is_tied}
    assert tied == {"zzz-new"}
    _answering(monkeypatch, PORT)
    found = launcher._discover_external_runtime()
    assert found is not None and found["project"] == "zzz-new"


def test_an_install_imported_as_profile_installed_is_tied(
    tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """When a project of the user's own holds the profile's name, the install
    is imported as `<profile>-installed`; the manifest still names it, so it is
    tied and named (#1044)."""
    root = tmp_path / "opt-anolis"
    shutil.copytree(FIXTURE, root / "projects" / PROFILE)
    (root / "config").mkdir(parents=True)
    (root / "config" / "runtime.yaml").write_text(f"http:\n  port: {PORT}\n", encoding="utf-8")
    (root / "manifest.json").write_text(
        json.dumps({"schema_version": 1, "profile": PROFILE, "version": "0.6.0", "prefix": str(root)}),
        encoding="utf-8",
    )
    monkeypatch.setenv("ANOLIS_IMPORT_ROOTS", str(tmp_path))
    projects.import_project(str(root / "projects" / PROFILE))  # the user's own, by that name
    name = installed_project.sync(root)
    assert name == f"{PROFILE}-installed"
    _answering(monkeypatch, PORT)

    tied = {n for n, _bind, _port, is_tied in launcher._external_candidates() if is_tied}
    found = launcher._discover_external_runtime()

    assert tied == {name}
    assert found is not None and found["project"] == name


def test_an_install_with_no_manifest_is_still_named_as_the_one_claimant(
    installed: None, tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """With no manifest nothing says another install is current, so the
    installed project, the only one on its port, is still named (#1044)."""
    (tmp_path / "opt-anolis" / "manifest.json").unlink()
    _answering(monkeypatch, PORT)

    found = launcher._discover_external_runtime()

    assert found is not None and found["project"] == PROFILE


def test_an_older_install_is_not_named_when_the_current_one_did_not_import(
    tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The manifest names a project that failed to import, so only the older
    install of the prefix claims its port. It is not the install there now, so
    the runtime is reported by its address and not as the older project
    (#1044)."""
    root = tmp_path / "opt-anolis"
    (root / "config").mkdir(parents=True)
    (root / "config" / "runtime.yaml").write_text(f"http:\n  port: {PORT}\n", encoding="utf-8")
    shutil.copytree(FIXTURE, root / "projects" / "aaa-old")
    (root / "manifest.json").write_text(
        json.dumps({"schema_version": 1, "profile": "aaa-old", "version": "0.6.0", "prefix": str(root)}),
        encoding="utf-8",
    )
    installed_project.sync(root)
    # The next install names zzz-new, whose project never imported.
    (root / "manifest.json").write_text(
        json.dumps({"schema_version": 1, "profile": "zzz-new", "version": "0.6.0", "prefix": str(root)}),
        encoding="utf-8",
    )
    monkeypatch.setattr(launcher, "_candidates", None)
    _answering(monkeypatch, PORT)

    found = launcher._discover_external_runtime()

    assert found is not None and found["project"] is None
    assert found["untied_runtime"] == f"http://127.0.0.1:{PORT}"


def test_a_runtime_no_install_ties_to_a_project_is_running_without_a_name(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        launcher,
        "_external_candidates",
        lambda: [("bioreactor-v1-0150", "127.0.0.1", 8080, False), ("sim", "127.0.0.1", 8080, False)],
    )
    _answering(monkeypatch, 8080)
    assert launcher._discover_external_runtime() == {
        "running": True,
        "project": None,
        "pid": None,
        "managed": False,
        "external": True,
        "untied_runtime": "http://127.0.0.1:8080",
    }


def test_status_says_running_with_no_project(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(launcher, "_discover_running_runtime", lambda clean_stale=False: None)
    monkeypatch.setattr(
        launcher, "_external_candidates", lambda: [("sim", "127.0.0.1", 8080, False), ("rig", "127.0.0.1", 8080, False)]
    )
    _answering(monkeypatch, 8080)
    status = launcher.get_status()
    assert (status["running"], status["active_project"], status["external"]) == (True, None, True)
    assert status["untied_runtime"] == "http://127.0.0.1:8080"


def test_operate_reaches_an_untied_runtime_where_it_answered(monkeypatch: pytest.MonkeyPatch) -> None:
    """Its software stop must stay reachable, whatever project it runs."""
    monkeypatch.setattr(
        launcher,
        "get_status",
        lambda: {"running": True, "active_project": None, "external": True, "untied_runtime": "http://127.0.0.1:8080"},
    )
    assert operate._runtime_base() == ("http://127.0.0.1:8080", None, 200)


def test_operate_says_how_to_reach_a_runtime_tied_to_no_project(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(launcher, "get_status", lambda: {"running": True, "active_project": None, "external": True})
    base, error, code = operate._runtime_base()
    assert base is None and code == 503
    assert error is not None and "no project" in error and "ANOLIS_WORKBENCH_RUNTIME_URL" in error


def test_stopping_a_project_names_no_other_when_none_is_tied(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(launcher, "_discover_running_runtime", lambda clean_stale=False: None)
    monkeypatch.setattr(
        launcher, "_external_candidates", lambda: [("sim", "127.0.0.1", 8080, False), ("rig", "127.0.0.1", 8080, False)]
    )
    _answering(monkeypatch, 8080)
    with pytest.raises(RuntimeError) as err:
        launcher.stop("sim")
    assert "None" not in str(err.value)
    assert "not started by the workbench" in str(err.value)
