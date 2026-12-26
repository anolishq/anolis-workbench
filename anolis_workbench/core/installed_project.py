"""The project install.sh put on this machine, imported at startup (#722).

install.sh leaves <prefix>/manifest.json, naming the installed profile, a copy
of that profile at <prefix>/projects/<profile>/, and the runtime config it runs
at <prefix>/config/runtime.yaml. When the manifest exists, the workbench
imports that profile as a read-only project marked `installed_from` <prefix>,
and re-syncs it on every start, so Operate reaches the installed runtime with
no import by hand and the copy never goes stale (#558). An install made while
the workbench runs is picked up too: `sync_if_changed` re-syncs when the
installed files differ from what the last sync saw (anolishq/anolis#962).
"""

from __future__ import annotations

import json
import logging
import pathlib
import threading

import yaml

from anolis_workbench.core import paths as paths_module
from anolis_workbench.core import projects as projects_module

logger = logging.getLogger(__name__)

# install.sh's DEFAULT_PORT, which its health probe uses when runtime.yaml
# sets no http.port.
DEFAULT_RUNTIME_PORT = 8080

# What the last sync saw of the install, so a request can tell whether an
# install has run since; guarded because the server answers on many threads.
_last_signature: tuple[tuple[str, int, int], ...] | None = None
_signature_lock = threading.Lock()


def _signature(prefix: pathlib.Path) -> tuple[tuple[str, int, int], ...]:
    """Path, mtime and size of each file install.sh writes that the import
    reads: the manifest, the runtime config and every file under projects/."""
    files = [prefix / "manifest.json", prefix / "config" / "runtime.yaml"]
    projects_root = prefix / "projects"
    if projects_root.is_dir():
        files.extend(path for path in projects_root.rglob("*") if path.is_file())
    entries = []
    for path in files:
        try:
            stat = path.stat()
        except OSError:
            continue
        entries.append((str(path.relative_to(prefix)), stat.st_mtime_ns, stat.st_size))
    return tuple(sorted(entries))


def sync_if_changed(prefix: pathlib.Path | None = None) -> None:
    """Re-sync the installed project when its files changed since the last
    sync, as after an install.sh run while the workbench was up."""
    if prefix is None:
        prefix = paths_module.DEFAULT_INSTALL_PREFIX
    with _signature_lock:
        if _signature(prefix) == _last_signature:
            return
        sync(prefix)


def installed_runtime_port(prefix: pathlib.Path) -> int | None:
    """The http.port of <prefix>/config/runtime.yaml, as install.sh's health
    probe reads it: DEFAULT_RUNTIME_PORT when unset. None when the file cannot
    be read as a mapping."""
    try:
        doc = yaml.safe_load((prefix / "config" / "runtime.yaml").read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, yaml.YAMLError):
        return None
    if not isinstance(doc, dict):
        return None
    http = doc.get("http")
    port = http.get("port") if isinstance(http, dict) else None
    if isinstance(port, int) and not isinstance(port, bool) and 0 < port < 65536:
        return port
    return DEFAULT_RUNTIME_PORT


def _installed_profile(prefix: pathlib.Path) -> str | None:
    try:
        manifest = json.loads((prefix / "manifest.json").read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        logger.warning("installed project: %s/manifest.json cannot be read (%s); nothing imported", prefix, exc)
        return None
    profile = manifest.get("profile") if isinstance(manifest, dict) else None
    if not isinstance(profile, str) or projects_module.validate_name(profile):
        logger.warning("installed project: %s/manifest.json names no usable profile; nothing imported", prefix)
        return None
    return profile


def is_current(name: str, prefix: pathlib.Path) -> bool:
    """Whether project `name` is the one the prefix's manifest names now. An
    earlier install into the same prefix keeps its installed_from mark (#559)."""
    profile = _installed_profile(prefix)
    return profile is not None and name in (profile, f"{profile}-installed")


def is_superseded(name: str, prefix: pathlib.Path) -> bool:
    """Whether the prefix's manifest names a project other than `name`, so an
    earlier install of `name` no longer owns the prefix's runtime. False when
    no manifest can be read: then nothing says which install is current."""
    profile = _installed_profile(prefix)
    return profile is not None and name not in (profile, f"{profile}-installed")


def _project_name(profile: str) -> str | None:
    """`profile`, or `<profile>-installed` when a project of the user's own
    holds that name; None when both are taken by projects that are not ours."""
    for name in (profile, f"{profile}-installed"):
        if not projects_module.project_dir(name).exists() or projects_module.installed_from(name) is not None:
            return name
    return None


def sync(prefix: pathlib.Path | None = None) -> str | None:
    """Import or re-sync the installed project; its name, or None (logged why).

    The prefix defaults to paths.DEFAULT_INSTALL_PREFIX, read at call time so a
    test can point it elsewhere."""
    global _last_signature
    if prefix is None:
        prefix = paths_module.DEFAULT_INSTALL_PREFIX
    # Taken first, so a change made while this sync runs is seen next time.
    _last_signature = _signature(prefix)
    if not (prefix / "manifest.json").is_file():
        return None
    profile = _installed_profile(prefix)
    if profile is None:
        return None
    source = prefix / "projects" / profile
    if not (source / "machine-profile.yaml").is_file():
        logger.warning("installed project: %s has no machine-profile.yaml; nothing imported", source)
        return None
    if installed_runtime_port(prefix) is None:
        logger.warning("installed project: %s/config/runtime.yaml cannot be read; nothing imported", prefix)
        return None
    name = _project_name(profile)
    if name is None:
        logger.warning(
            "installed project: projects '%s' and '%s-installed' are both the user's own; nothing imported",
            profile,
            profile,
        )
        return None
    try:
        projects_module.sync_installed_project(source, name, prefix)
    except (OSError, ValueError) as exc:
        logger.warning("installed project: %s not imported (%s)", source, exc)
        return None
    if name != profile:
        logger.info("installed project: imported as '%s'; '%s' is a project of your own", name, profile)
    return name
