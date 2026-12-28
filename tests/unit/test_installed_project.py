"""The project install.sh put on this machine, imported at startup (#722).

Operate could reach the runtime install.sh installed only after the user
imported its project by hand, and an import made before an upgrade went
stale (#558). When <prefix>/manifest.json exists, the workbench imports
<prefix>/projects/<profile>/ at startup and re-syncs it on every start; the
proxy reaches the runtime on the port <prefix>/config/runtime.yaml gives.
An install made while the workbench runs is picked up at the next projects
request (anolishq/anolis#962).
"""

from __future__ import annotations

import json
import pathlib
import shutil
from typing import Any

import pytest
import yaml

from anolis_workbench.core import installed_project, launcher, projects
from anolis_workbench.server.routes import operate

FIXTURE = pathlib.Path(__file__).parent.parent / "fixtures" / "imported-profile"
PROFILE = "imported-profile"
PORT = 18123


@pytest.fixture(autouse=True)
def _fresh_signature(monkeypatch: pytest.MonkeyPatch) -> None:
    """Each test starts as a workbench that has not synced yet."""
    monkeypatch.setattr(installed_project, "_last_signature", None)


@pytest.fixture
def prefix(tmp_path: pathlib.Path) -> pathlib.Path:
    """An install prefix as install.sh leaves it."""
    root = tmp_path / "opt-anolis"
    shutil.copytree(FIXTURE, root / "projects" / PROFILE)
    (root / "config").mkdir(parents=True)
    (root / "config" / "runtime.yaml").write_text(
        f"runtime:\n  name: rig\nhttp:\n  enabled: true\n  bind: 0.0.0.0\n  port: {PORT}\n", encoding="utf-8"
    )
    (root / "manifest.json").write_text(
        json.dumps({"schema_version": 1, "profile": PROFILE, "version": "0.6.0", "prefix": str(root)}),
        encoding="utf-8",
    )
    return root


def _meta(name: str) -> dict[str, Any]:
    meta: dict[str, Any] = projects.get_project(name)["meta"]
    return meta


def test_the_installed_project_is_imported_and_marked(prefix: pathlib.Path) -> None:
    assert installed_project.sync(prefix) == PROFILE

    assert PROFILE in [p["name"] for p in projects.list_projects()]
    assert _meta(PROFILE)["installed_from"] == str(prefix)
    assert not projects.is_authored(PROFILE)


def test_a_restart_resyncs_it_from_the_prefix(prefix: pathlib.Path) -> None:
    installed_project.sync(prefix)
    variant = "config/anolis-runtime.bioreactor.manual.yaml"
    upgraded = (prefix / "projects" / PROFILE / variant).read_text(encoding="utf-8") + "# upgraded\n"
    (prefix / "projects" / PROFILE / variant).write_text(upgraded, encoding="utf-8")

    assert installed_project.sync(prefix) == PROFILE

    assert (projects.project_dir(PROFILE) / variant).read_text(encoding="utf-8") == upgraded


def test_it_cannot_be_edited_in_compose(prefix: pathlib.Path) -> None:
    installed_project.sync(prefix)

    with pytest.raises(projects.ReadOnlyProjectError):
        projects.save_project(PROFILE, projects.get_project(PROFILE))


def test_a_users_own_project_of_that_name_is_kept(
    prefix: pathlib.Path, tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ANOLIS_IMPORT_ROOTS", str(tmp_path))
    projects.import_project(str(prefix / "projects" / PROFILE))  # the user's own import
    before = _meta(PROFILE)

    name = installed_project.sync(prefix)

    assert name is not None and name != PROFILE
    assert _meta(PROFILE) == before, "the user's project was overwritten"
    assert _meta(name)["installed_from"] == str(prefix)


@pytest.mark.parametrize("damage", ["manifest", "runtime config", "project"])
def test_nothing_is_imported_when_the_install_cannot_be_read(prefix: pathlib.Path, damage: str) -> None:
    if damage == "manifest":
        (prefix / "manifest.json").write_text("{not json", encoding="utf-8")
    elif damage == "runtime config":
        (prefix / "config" / "runtime.yaml").unlink()
    else:
        shutil.rmtree(prefix / "projects" / PROFILE)

    assert installed_project.sync(prefix) is None
    assert projects.list_projects() == []


def test_no_manifest_means_no_install(prefix: pathlib.Path) -> None:
    (prefix / "manifest.json").unlink()

    assert installed_project.sync(prefix) is None
    assert projects.list_projects() == []


def test_operate_reaches_it_on_the_installed_configs_port(
    prefix: pathlib.Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    installed_project.sync(prefix)
    probed: list[tuple[str, int]] = []

    def _alive(bind: str, port: int, timeout_s: float = 0.5) -> bool:
        probed.append((bind, port))
        return (bind, port) == ("127.0.0.1", PORT)

    monkeypatch.setattr(launcher, "_runtime_alive", _alive)

    found = launcher._discover_external_runtime()

    assert found is not None and found["project"] == PROFILE and found["external"]
    monkeypatch.delenv("ANOLIS_WORKBENCH_RUNTIME_URL", raising=False)
    monkeypatch.setattr(launcher, "get_status", lambda: {"running": True, "active_project": PROFILE})
    base, error, _ = operate._runtime_base()
    assert (base, error) == (f"http://127.0.0.1:{PORT}", None)


def test_the_server_syncs_it_at_startup(monkeypatch: pytest.MonkeyPatch) -> None:
    from anolis_workbench.server import app as app_module

    synced: list[bool] = []

    class _Server:
        def __init__(self, *args: Any) -> None:
            pass

        def serve_forever(self) -> None:
            raise KeyboardInterrupt

    monkeypatch.setattr(app_module, "verify_environment", lambda: None)
    monkeypatch.setattr(app_module.projects_module, "cleanup_stale_running_files", lambda: None)
    monkeypatch.setattr(installed_project, "sync", lambda *args: synced.append(True))
    monkeypatch.setattr(app_module, "_WorkbenchServer", _Server)

    app_module.main(host="127.0.0.1", port=0, open_browser=False)

    assert synced == [True]


def test_an_unchanged_install_is_not_synced_again(prefix: pathlib.Path, monkeypatch: pytest.MonkeyPatch) -> None:
    installed_project.sync(prefix)
    calls: list[pathlib.Path] = []
    real = projects.sync_installed_project

    def _counting(source: pathlib.Path, name: str, root: pathlib.Path) -> Any:
        calls.append(source)
        return real(source, name, root)

    monkeypatch.setattr(projects, "sync_installed_project", _counting)

    installed_project.sync_if_changed(prefix)

    assert calls == []


def test_an_install_while_running_is_synced_at_the_next_request(prefix: pathlib.Path) -> None:
    installed_project.sync(prefix)
    variant = "config/anolis-runtime.bioreactor.manual.yaml"
    upgraded = (prefix / "projects" / PROFILE / variant).read_text(encoding="utf-8") + "# installed while running\n"
    (prefix / "projects" / PROFILE / variant).write_text(upgraded, encoding="utf-8")

    installed_project.sync_if_changed(prefix)

    assert (projects.project_dir(PROFILE) / variant).read_text(encoding="utf-8") == upgraded


def _edit_installed_profile(prefix: pathlib.Path, edit: Any) -> None:
    path = prefix / "projects" / PROFILE / "machine-profile.yaml"
    profile = yaml.safe_load(path.read_text(encoding="utf-8"))
    edit(profile)
    path.write_text(yaml.safe_dump(profile, sort_keys=False), encoding="utf-8")


def test_a_machine_installed_with_the_old_run_name_keeps_its_project(prefix: pathlib.Path) -> None:
    """operator.experiment is operator.run's name in anolis 0.7.0 and 0.8.0.
    The machine's own runtime takes it; the vendored schema no longer does."""
    run = {"label": "Run", "start": {"mode": "AUTO"}}
    _edit_installed_profile(prefix, lambda profile: profile.update(operator={"experiment": run}))

    assert installed_project.sync(prefix) == PROFILE
    assert installed_project.sync(prefix) == PROFILE  # and at the next start
    assert projects.get_project(PROFILE)["profile"]["operator"] == {"experiment": run}

    # Only the name is forgiven.
    _edit_installed_profile(prefix, lambda profile: profile["operator"]["experiment"].update(nonsense=1))
    with pytest.raises(projects.ImportValidationError):
        projects.sync_installed_project(prefix / "projects" / PROFILE, PROFILE, prefix)


def test_a_refused_sync_leaves_no_outdated_copy_and_logs_why(
    prefix: pathlib.Path, caplog: pytest.LogCaptureFixture
) -> None:
    """Operate would give the live machine the old profile's controls."""
    installed_project.sync(prefix)
    _edit_installed_profile(prefix, lambda profile: profile.update(machine_id=7))

    assert installed_project.sync(prefix) is None

    assert not projects.project_dir(PROFILE).exists()
    assert "machine_id: 7 is not of type 'string'" in caplog.text


def test_a_first_install_while_running_is_imported(prefix: pathlib.Path) -> None:
    manifest = (prefix / "manifest.json").read_text(encoding="utf-8")
    (prefix / "manifest.json").unlink()
    assert installed_project.sync(prefix) is None  # the workbench started before the install

    (prefix / "manifest.json").write_text(manifest, encoding="utf-8")
    installed_project.sync_if_changed(prefix)

    assert PROFILE in [p["name"] for p in projects.list_projects()]


def test_the_projects_routes_check_for_a_new_install(tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import http.client
    import threading

    from anolis_workbench.server import app as app_module

    checked: list[str] = []
    monkeypatch.setattr(installed_project, "sync_if_changed", lambda *args: checked.append("checked"))
    server = app_module._WorkbenchServer(("127.0.0.1", 0), app_module._Handler)
    server.config = app_module.resolve_config("127.0.0.1", 0, False)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = server.server_address[1]
    try:
        for path in ("/api/projects", "/api/projects/absent", "/api/status"):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            conn.request("GET", path, headers={"Host": f"127.0.0.1:{port}"})
            conn.getresponse().read()
            conn.close()
    finally:
        server.shutdown()
        server.server_close()

    assert checked == ["checked", "checked"]


def test_a_change_during_a_sync_is_synced_at_the_next_request(
    prefix: pathlib.Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    variant = prefix / "projects" / PROFILE / "config/anolis-runtime.bioreactor.manual.yaml"
    real = projects.sync_installed_project
    calls: list[int] = []

    def _changed_during(source: pathlib.Path, name: str, root: pathlib.Path) -> Any:
        calls.append(1)
        result = real(source, name, root)
        if len(calls) == 1:  # install.sh writes while the first sync runs
            variant.write_text(variant.read_text(encoding="utf-8") + "# written mid-sync\n", encoding="utf-8")
        return result

    monkeypatch.setattr(projects, "sync_installed_project", _changed_during)
    installed_project.sync(prefix)

    installed_project.sync_if_changed(prefix)

    assert len(calls) == 2
    copied = projects.project_dir(PROFILE) / "config/anolis-runtime.bioreactor.manual.yaml"
    assert copied.read_text(encoding="utf-8").endswith("# written mid-sync\n")


def test_the_default_prefix_is_read_when_called(tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from anolis_workbench.core import paths

    seen: list[pathlib.Path] = []

    def _recording(p: pathlib.Path) -> tuple[tuple[str, int, int], ...]:
        seen.append(p)
        return ()

    monkeypatch.setattr(installed_project, "_signature", _recording)
    monkeypatch.setattr(paths, "DEFAULT_INSTALL_PREFIX", tmp_path / "elsewhere")

    installed_project.sync()
    assert seen == [tmp_path / "elsewhere"]

    seen.clear()
    monkeypatch.setattr(installed_project, "_last_signature", None)
    installed_project.sync_if_changed()  # what the projects routes call
    assert seen and all(p == tmp_path / "elsewhere" for p in seen)
