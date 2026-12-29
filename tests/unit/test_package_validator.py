"""Tests for package-context validation and replay checks."""

from __future__ import annotations

import hashlib
import pathlib
import shutil
import zipfile
from typing import Callable

import pytest
import yaml

from anolis_workbench.core import canonical, exporter, package_validator


@pytest.fixture()
def make_project(canonical_project: Callable[..., pathlib.Path], tmp_path: pathlib.Path):
    """A canonical project whose exported package carries a redacted token."""

    def _make(_tmp_path: pathlib.Path, name: str) -> pathlib.Path:
        pdir = canonical_project(tmp_path / name, machine_id=name)
        variant = pdir / canonical.variant_relpath(canonical.MANUAL_VARIANT)
        doc = yaml.safe_load(variant.read_text(encoding="utf-8"))
        doc["telemetry"] = {
            "enabled": True,
            "influxdb": {
                "url": "http://localhost:8086",
                "org": "anolis",
                "bucket": "anolis",
                "token": "fixture-secret",
            },
        }
        variant.write_text(yaml.safe_dump(doc, sort_keys=False), encoding="utf-8")
        return pdir

    return _make


def test_validate_package_accepts_valid_archive(make_project, tmp_path: pathlib.Path) -> None:
    project_dir = make_project(tmp_path, "valid-package")
    package_path = tmp_path / "valid-package.anpkg"
    exporter.build_package(project_dir=project_dir, out_path=package_path)
    package_validator.validate_package(package_path)


def test_validate_package_rejects_checksum_drift(make_project, tmp_path: pathlib.Path) -> None:
    project_dir = make_project(tmp_path, "checksum-drift")
    package_path = tmp_path / "checksum-drift.anpkg"
    exporter.build_package(project_dir=project_dir, out_path=package_path)

    extract_dir = tmp_path / "extract"
    with zipfile.ZipFile(package_path, mode="r") as archive:
        archive.extractall(extract_dir)

    runtime_path = extract_dir / "runtime" / "anolis-runtime.yaml"
    runtime_path.write_text(runtime_path.read_text(encoding="utf-8") + "\n# tampered\n", encoding="utf-8")

    with pytest.raises(package_validator.PackageValidationError, match="Checksum mismatch"):
        package_validator.validate_package(extract_dir)


def test_validate_package_rejects_secret_leak_even_with_updated_checksums(make_project, tmp_path: pathlib.Path) -> None:
    project_dir = make_project(tmp_path, "secret-drift")
    package_path = tmp_path / "secret-drift.anpkg"
    exporter.build_package(project_dir=project_dir, out_path=package_path)

    extract_dir = tmp_path / "extract-secret"
    with zipfile.ZipFile(package_path, mode="r") as archive:
        archive.extractall(extract_dir)

    runtime_path = extract_dir / "runtime" / "anolis-runtime.yaml"
    payload = yaml.safe_load(runtime_path.read_text(encoding="utf-8"))
    payload.setdefault("telemetry", {}).setdefault("influxdb", {})["token"] = "reintroduced-secret"
    runtime_path.write_text(yaml.safe_dump(payload, sort_keys=False), encoding="utf-8")
    _recompute_checksums(extract_dir)

    with pytest.raises(package_validator.PackageValidationError, match="Secret-like token value leaked"):
        package_validator.validate_package(extract_dir)


def test_validate_package_rejects_a_password_in_the_influx_url(make_project, tmp_path: pathlib.Path) -> None:
    """Exports before #1068 can hold one, with checksums that match."""
    package_path = tmp_path / "url.anpkg"
    exporter.build_package(project_dir=make_project(tmp_path, "url"), out_path=package_path)
    extract_dir = tmp_path / "extract-url"
    with zipfile.ZipFile(package_path, mode="r") as archive:
        archive.extractall(extract_dir)
    runtime_path = extract_dir / "runtime" / "anolis-runtime.yaml"
    payload = yaml.safe_load(runtime_path.read_text(encoding="utf-8"))
    payload["telemetry"] = {"enabled": True, "influxdb": {"url": "http://user:hunter2@127.0.0.1:8086"}}
    runtime_path.write_text(yaml.safe_dump(payload, sort_keys=False), encoding="utf-8")
    _recompute_checksums(extract_dir)
    with pytest.raises(package_validator.PackageValidationError, match=r"telemetry\.influxdb\.url") as refused:
        package_validator.validate_package(extract_dir)
    assert "hunter2" not in str(refused.value)


def test_validate_package_rejects_provider_path_escape(make_project, tmp_path: pathlib.Path) -> None:
    project_dir = make_project(tmp_path, "escape-drift")
    package_path = tmp_path / "escape-drift.anpkg"
    exporter.build_package(project_dir=project_dir, out_path=package_path)

    extract_dir = tmp_path / "extract-escape"
    with zipfile.ZipFile(package_path, mode="r") as archive:
        archive.extractall(extract_dir)

    runtime_path = extract_dir / "runtime" / "anolis-runtime.yaml"
    payload = yaml.safe_load(runtime_path.read_text(encoding="utf-8"))
    payload["providers"][0]["args"] = ["--config", "../../outside.yaml"]
    runtime_path.write_text(yaml.safe_dump(payload, sort_keys=False), encoding="utf-8")
    _recompute_checksums(extract_dir)

    with pytest.raises(package_validator.PackageValidationError, match="path escapes package root"):
        package_validator.validate_package(extract_dir)


def _recompute_checksums(package_root: pathlib.Path) -> None:
    lines: list[str] = []
    for candidate in sorted(package_root.rglob("*")):
        if not candidate.is_file():
            continue
        rel = candidate.relative_to(package_root).as_posix()
        if rel == "meta/checksums.sha256":
            continue
        lines.append(f"{hashlib.sha256(candidate.read_bytes()).hexdigest()}  {rel}")
    (package_root / "meta" / "checksums.sha256").write_text("\n".join(lines) + "\n", encoding="utf-8")


# ---------------------------------------------------------------------------
# An unreadable package is "Validation failed", not a traceback (#674)
# ---------------------------------------------------------------------------


def _run_validate_cli(monkeypatch: pytest.MonkeyPatch, package: pathlib.Path) -> int:
    from anolis_workbench.cli import validate_cli

    monkeypatch.setattr("sys.argv", ["anolis-validate", str(package)])
    return validate_cli.main()


@pytest.mark.parametrize(
    ("rel", "content"),
    [
        ("machine-profile.yaml", b"key: [unclosed"),
        ("machine-profile.yaml", b"key: \xff\xfe"),
        ("meta/provenance.json", b"{not json"),
        ("runtime/anolis-runtime.yaml", b"providers: [unclosed"),
    ],
)
def test_an_unreadable_package_file_fails_validation_naming_the_file(
    make_project,
    tmp_path: pathlib.Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    rel: str,
    content: bytes,
) -> None:
    project_dir = make_project(tmp_path, "unreadable")
    package_path = tmp_path / "unreadable.anpkg"
    exporter.build_package(project_dir=project_dir, out_path=package_path)
    extract_dir = tmp_path / "extract-unreadable"
    with zipfile.ZipFile(package_path, mode="r") as archive:
        archive.extractall(extract_dir)
    (extract_dir / rel).write_bytes(content)
    _recompute_checksums(extract_dir)

    with pytest.raises(package_validator.PackageValidationError, match=rel):
        package_validator.validate_package(extract_dir)
    assert _run_validate_cli(monkeypatch, extract_dir) == 1
    err = capsys.readouterr().err
    assert err.startswith("Validation failed: ") and rel in err


def test_a_checksum_file_that_is_not_utf8_fails_validation(make_project, tmp_path: pathlib.Path) -> None:
    project_dir = make_project(tmp_path, "checksums-utf8")
    package_path = tmp_path / "checksums-utf8.anpkg"
    exporter.build_package(project_dir=project_dir, out_path=package_path)
    extract_dir = tmp_path / "extract-checksums"
    with zipfile.ZipFile(package_path, mode="r") as archive:
        archive.extractall(extract_dir)
    (extract_dir / "meta" / "checksums.sha256").write_bytes(b"\xff\xfe")

    with pytest.raises(package_validator.PackageValidationError, match="meta/checksums.sha256"):
        package_validator.validate_package(extract_dir)


def test_an_archive_that_is_not_a_zip_fails_validation(
    tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    corrupt = tmp_path / "corrupt.anpkg"
    corrupt.write_bytes(b"not a zip at all")

    with pytest.raises(package_validator.PackageValidationError, match="corrupt.anpkg"):
        package_validator.validate_package(corrupt)
    assert _run_validate_cli(monkeypatch, corrupt) == 1
    assert capsys.readouterr().err.startswith("Validation failed: ")


def _zip_with_patched_entry(path: pathlib.Path, *, flag_bits: int = 0, method: int | None = None) -> None:
    """A one-entry zip, with its local and central headers patched: flag_bits
    ORed into the general-purpose flags, and the compression method set."""
    import struct
    import zipfile

    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("machine-profile.yaml", "schema_version: 1\n")
    data = bytearray(path.read_bytes())
    for signature, flags_at, method_at in ((b"PK\x03\x04", 6, 8), (b"PK\x01\x02", 8, 10)):
        at = data.find(signature)
        assert at >= 0
        flags = struct.unpack_from("<H", data, at + flags_at)[0] | flag_bits
        struct.pack_into("<H", data, at + flags_at, flags)
        if method is not None:
            struct.pack_into("<H", data, at + method_at, method)
    path.write_bytes(bytes(data))


@pytest.mark.parametrize(
    ("label", "flag_bits", "method"),
    [("encrypted", 0x1, None), ("unsupported compression", 0, 99)],
)
def test_an_archive_python_cannot_extract_fails_validation(
    label: str,
    flag_bits: int,
    method: int | None,
    tmp_path: pathlib.Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Review of #903: an encrypted entry or an unsupported compression method
    raised RuntimeError or NotImplementedError, a traceback from the CLI."""
    archive = tmp_path / "odd.anpkg"
    _zip_with_patched_entry(archive, flag_bits=flag_bits, method=method)

    with pytest.raises(package_validator.PackageValidationError, match="odd.anpkg could not be read"):
        package_validator.validate_package(archive)
    assert _run_validate_cli(monkeypatch, archive) == 1
    assert capsys.readouterr().err.startswith("Validation failed: ")


# ---------------------------------------------------------------------------
# A package carries each provider command as the deploy token (#666)
# ---------------------------------------------------------------------------


def _export_sim_quickstart(tmp_path: pathlib.Path) -> pathlib.Path:
    from importlib import resources

    template = pathlib.Path(str(resources.files("anolis_workbench") / "templates" / "sim-quickstart"))
    project_dir = tmp_path / "sim"
    shutil.copytree(template, project_dir)
    package = tmp_path / "sim.anpkg"
    exporter.build_package(project_dir=project_dir, out_path=package)
    return package


def test_an_exported_package_carries_the_provider_deploy_token(tmp_path: pathlib.Path) -> None:
    package = _export_sim_quickstart(tmp_path)
    with zipfile.ZipFile(package) as archive:
        runtime = yaml.safe_load(archive.read("runtime/anolis-runtime.yaml"))
    commands = [p["command"] for p in runtime["providers"]]
    assert commands == [canonical.provider_command_token("sim")]
    package_validator.validate_package(package)


@pytest.mark.parametrize(
    "command",
    ["/usr/local/bin/anolis-provider-sim", "anolis-provider-sim", "../anolis-provider-sim/build/x/anolis-provider-ezo"],
)
def test_a_provider_command_that_is_not_a_deploy_token_fails_validation(tmp_path: pathlib.Path, command: str) -> None:
    package = _export_sim_quickstart(tmp_path)
    extract = tmp_path / "extract"
    with zipfile.ZipFile(package) as archive:
        archive.extractall(extract)
    runtime_path = extract / "runtime" / "anolis-runtime.yaml"
    runtime = yaml.safe_load(runtime_path.read_text(encoding="utf-8"))
    runtime["providers"][0]["command"] = command
    runtime_path.write_text(yaml.safe_dump(runtime, sort_keys=False), encoding="utf-8")
    _recompute_checksums(extract)

    with pytest.raises(package_validator.PackageValidationError, match="not a canonical deploy token"):
        package_validator.validate_package(extract)


# ---------------------------------------------------------------------------
# The behaviour tree is named relative to the runtime config (anolishq/.github#205)
# ---------------------------------------------------------------------------


def _export_with_tree(make_project, tmp_path: pathlib.Path) -> pathlib.Path:
    """An exported package whose manual variant runs behaviors/local.xml, extracted."""
    project_dir = make_project(tmp_path, "with-tree")
    (project_dir / "behaviors").mkdir(exist_ok=True)
    (project_dir / "behaviors" / "local.xml").write_bytes(b"<root/>")
    variant = project_dir / canonical.variant_relpath(canonical.MANUAL_VARIANT)
    doc = yaml.safe_load(variant.read_text(encoding="utf-8"))
    doc["automation"] = {"enabled": True, "behavior_tree": "behaviors/local.xml"}
    variant.write_text(yaml.safe_dump(doc, sort_keys=False), encoding="utf-8")
    package = tmp_path / "with-tree.anpkg"
    exporter.build_package(project_dir=project_dir, out_path=package)
    extract = tmp_path / "extract-tree"
    with zipfile.ZipFile(package) as archive:
        archive.extractall(extract)
    return extract


def _set_tree(extract: pathlib.Path, value: str) -> None:
    runtime_path = extract / "runtime" / "anolis-runtime.yaml"
    runtime = yaml.safe_load(runtime_path.read_text(encoding="utf-8"))
    runtime["automation"]["behavior_tree"] = value
    runtime_path.write_text(yaml.safe_dump(runtime, sort_keys=False), encoding="utf-8")
    _recompute_checksums(extract)


def test_a_tree_named_relative_to_the_runtime_config_validates(make_project, tmp_path: pathlib.Path) -> None:
    extract = _export_with_tree(make_project, tmp_path)
    runtime = yaml.safe_load((extract / "runtime" / "anolis-runtime.yaml").read_text(encoding="utf-8"))
    assert runtime["automation"]["behavior_tree"] == "behaviors/local.xml"
    assert (extract / "runtime" / runtime["automation"]["behavior_tree"]).is_file()
    package_validator.validate_package(extract)


def test_a_stored_package_naming_its_tree_from_the_package_root_still_validates(
    make_project, tmp_path: pathlib.Path
) -> None:
    """Workbench 0.33.4 and earlier wrote runtime/behaviors/<file>.xml."""
    extract = _export_with_tree(make_project, tmp_path)
    _set_tree(extract, "runtime/behaviors/local.xml")
    package_validator.validate_package(extract)


def test_the_retired_operator_experiment_key_fails_validation_naming_the_new_one(
    make_project, tmp_path: pathlib.Path
) -> None:
    extract = _export_with_tree(make_project, tmp_path)
    profile_path = extract / "machine-profile.yaml"
    profile = yaml.safe_load(profile_path.read_text(encoding="utf-8"))
    profile["operator"] = {"experiment": {"label": "Run"}}
    profile_path.write_text(yaml.safe_dump(profile, sort_keys=False), encoding="utf-8")
    _recompute_checksums(extract)
    with pytest.raises(package_validator.PackageValidationError, match=r"use operator\.run$"):
        package_validator.validate_package(extract)


@pytest.mark.parametrize("beside", [False, True], ids=["alone", "beside-behavior-tree"])
def test_the_retired_behavior_tree_path_key_fails_validation(
    make_project, tmp_path: pathlib.Path, beside: bool
) -> None:
    """The runtime refuses automation.behavior_tree_path (anolishq/anolis#1102),
    so a package carrying it would not start. The message names the new key,
    which the schema's own error does not."""
    extract = _export_with_tree(make_project, tmp_path)
    runtime_path = extract / "runtime" / "anolis-runtime.yaml"
    runtime = yaml.safe_load(runtime_path.read_text(encoding="utf-8"))
    if not beside:
        del runtime["automation"]["behavior_tree"]
    runtime["automation"]["behavior_tree_path"] = "behaviors/local.xml"
    runtime_path.write_text(yaml.safe_dump(runtime, sort_keys=False), encoding="utf-8")
    _recompute_checksums(extract)
    with pytest.raises(package_validator.PackageValidationError, match=r"use automation\.behavior_tree$"):
        package_validator.validate_package(extract)


@pytest.mark.parametrize(
    ("value", "message"),
    [
        ("../machine-profile.yaml", "must resolve under runtime/behaviors/"),
        ("behaviors/ghost.xml", "referenced file not found"),
        ("../../outside.xml", "path escapes package root"),
    ],
)
def test_a_tree_outside_runtime_behaviors_fails_validation(
    make_project, tmp_path: pathlib.Path, value: str, message: str
) -> None:
    extract = _export_with_tree(make_project, tmp_path)
    _set_tree(extract, value)
    with pytest.raises(package_validator.PackageValidationError, match=message):
        package_validator.validate_package(extract)
