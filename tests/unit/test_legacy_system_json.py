"""A retired system.json project is listed but refused, never converted (anolishq/.github#205).

Workbench 0.33.x was the last release that converted one to the canonical
layout; this one reads nothing from it and writes nothing to it.
"""

from __future__ import annotations

import json
import pathlib

import pytest

from anolis_workbench.core import deploy, exporter, installer, machine_profile, projects
from anolis_workbench.server.routes import commission

ADVICE = "Open it once with anolis-workbench 0.33.x, which converts it in place"
SYSTEM_JSON = json.dumps({"schema_version": 2, "meta": {"name": "legacy"}}).encode("utf-8")


@pytest.fixture()
def systems_root(monkeypatch: pytest.MonkeyPatch, tmp_path: pathlib.Path) -> pathlib.Path:
    root = tmp_path / "systems"
    root.mkdir()
    monkeypatch.setattr(projects, "SYSTEMS_ROOT", root)
    monkeypatch.setattr("anolis_workbench.core.paths.SYSTEMS_ROOT", root)
    return root


def _snapshot(pdir: pathlib.Path) -> list[tuple[str, bytes]]:
    return sorted((p.relative_to(pdir).as_posix(), p.read_bytes()) for p in pdir.rglob("*") if p.is_file())


def _legacy(systems_root: pathlib.Path, *, beside_profile: bool) -> pathlib.Path:
    pdir = systems_root / "legacy"
    pdir.mkdir()
    (pdir / "system.json").write_bytes(SYSTEM_JSON)
    if beside_profile:
        # What an interrupted conversion left: the profile written, the
        # system.json not yet retired.
        (pdir / machine_profile.PROFILE_FILENAME).write_text("schema_version: 1\n", encoding="utf-8")
    return pdir


@pytest.mark.parametrize("beside_profile", [False, True], ids=["alone", "beside-a-machine-profile"])
def test_a_legacy_project_is_listed_and_opens_degraded_without_being_touched(
    systems_root: pathlib.Path, beside_profile: bool
) -> None:
    pdir = _legacy(systems_root, beside_profile=beside_profile)
    before = _snapshot(pdir)

    listed = [p for p in projects.list_projects() if p["name"] == "legacy"]
    assert len(listed) == 1
    assert listed[0]["format"] == projects.FORMAT_SYSTEM
    assert projects.project_format("legacy") == projects.FORMAT_SYSTEM

    document = projects.get_project("legacy")
    assert document["warnings"] == [projects.LEGACY_SYSTEM_WARNING]
    assert ADVICE in document["warnings"][0]
    assert document["authored"] is False
    assert document["variants"] == {}

    assert _snapshot(pdir) == before
    assert (pdir / "system.json").read_bytes() == SYSTEM_JSON


@pytest.mark.parametrize(
    "sidecar", [None, {"schema_version": 1, "authored": True}], ids=["no-sidecar", "authored-sidecar"]
)
def test_saving_or_duplicating_a_legacy_project_is_refused_with_the_advice(
    systems_root: pathlib.Path, sidecar: dict | None
) -> None:
    """Saving would write the canonical files beside system.json and leave a
    project that still reads as legacy; a copy would be legacy too."""
    projects.create_project_from_template("good", "sim-quickstart")
    document = projects.get_project("good")
    pdir = _legacy(systems_root, beside_profile=False)
    if sidecar is not None:
        (pdir / machine_profile.SIDECAR_NAME).write_text(json.dumps(sidecar), encoding="utf-8")
    before = _snapshot(pdir)

    with pytest.raises(projects.ReadOnlyProjectError, match=ADVICE):
        projects.save_project("legacy", document)
    for editable in (False, True):
        with pytest.raises(projects.ReadOnlyProjectError, match=ADVICE):
            projects.duplicate_project("legacy", f"copy-{editable}", editable=editable)
        assert not (systems_root / f"copy-{editable}").exists()
    assert _snapshot(pdir) == before


def test_a_legacy_project_counts_as_unreadable_when_scanning_pins(systems_root: pathlib.Path) -> None:
    _legacy(systems_root, beside_profile=False)
    assert projects.projects_pinning("sim", "0.0.1") == ([], ["legacy"])


@pytest.mark.parametrize("as_file", [True, False], ids=["the-system-json", "its-directory"])
def test_provisioning_refuses_a_legacy_source_with_the_advice(
    systems_root: pathlib.Path, tmp_path: pathlib.Path, as_file: bool
) -> None:
    source = tmp_path / "old-rig"
    source.mkdir()
    (source / "system.json").write_bytes(SYSTEM_JSON)

    with pytest.raises(FileNotFoundError, match=r"0\.33\.x") as excinfo:
        installer.provision_project(
            "sim-quickstart",
            "rig",
            tmp_path / "prefix",
            system_path=source / "system.json" if as_file else source,
        )

    assert "retired format" in str(excinfo.value)
    assert ADVICE in str(excinfo.value)
    assert not (systems_root / "rig").exists()
    assert sorted(p.name for p in source.iterdir()) == ["system.json"]


def test_a_refused_legacy_source_does_not_replace_an_existing_project_under_force(
    systems_root: pathlib.Path, tmp_path: pathlib.Path
) -> None:
    existing = installer.provision_project("sim-quickstart", "rig", tmp_path / "prefix")
    before = _snapshot(existing)
    source = tmp_path / "old-rig"
    source.mkdir()
    (source / "system.json").write_bytes(SYSTEM_JSON)

    with pytest.raises(FileNotFoundError, match=r"0\.33\.x"):
        installer.provision_project("sim-quickstart", "rig", tmp_path / "prefix", force=True, system_path=source)

    assert _snapshot(existing) == before


def _authored_legacy(systems_root: pathlib.Path, layout: str) -> pathlib.Path:
    """`alone`: only a system.json. `interrupted`: a full canonical project with
    an authored sidecar beside its system.json, what a conversion interrupted
    before its last step left."""
    if layout == "alone":
        return _legacy(systems_root, beside_profile=False)
    projects.create_project_from_template("legacy", "sim-quickstart")
    pdir = systems_root / "legacy"
    assert projects.is_authored("legacy")
    (pdir / "system.json").write_bytes(SYSTEM_JSON)
    return pdir


class _Handler:
    def __init__(self) -> None:
        self.sent: list[tuple[int, dict]] = []

    def _json(self, status: int, body: dict) -> None:
        self.sent.append((status, body))


@pytest.mark.parametrize("layout", ["alone", "interrupted"])
def test_commission_export_and_deploy_refuse_a_legacy_project_with_the_advice(
    systems_root: pathlib.Path, tmp_path: pathlib.Path, layout: str
) -> None:
    """Export, preflight, launch, stop and restart share one gate. It used to
    call such a project imported and send the user to Deploy, which failed."""
    pdir = _authored_legacy(systems_root, layout)
    before = _snapshot(pdir)

    handler = _Handler()
    assert commission._reject_imported(handler, "legacy", ".anpkg export") is True
    assert handler.sent == [(409, {"error": projects.LEGACY_SYSTEM_WARNING, "code": "legacy_project"})]

    with pytest.raises(exporter.ExportError, match=ADVICE):
        exporter.build_package(project_dir=pdir, out_path=tmp_path / "out.anpkg")
    assert not (tmp_path / "out.anpkg").exists()

    with pytest.raises(deploy.DeployError, match=ADVICE):
        deploy.materialize_project_dir(pdir, tmp_path / "stage")

    assert _snapshot(pdir) == before
