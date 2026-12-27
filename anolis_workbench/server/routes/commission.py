"""Commission-track HTTP handlers for the Workbench server."""

from __future__ import annotations

import importlib.metadata
import os
import pathlib
import tempfile
import uuid

from anolis_workbench.core import exporter as exporter_module
from anolis_workbench.core import launcher as launcher_module
from anolis_workbench.core import machine_profile
from anolis_workbench.core import projects as projects_module

# Fixed for the life of this server process. An open Operate page compares it
# with the one it first saw, to notice the workbench restarted or was upgraded
# under it (#777).
_INSTANCE = uuid.uuid4().hex


def _package_version() -> str | None:
    try:
        return importlib.metadata.version("anolis-workbench")
    except importlib.metadata.PackageNotFoundError:
        return None


def _reject_imported(handler, name: str, action: str) -> bool:
    """Imported projects are deploy-only in v1 (#226): dev-launch needs
    host-local binary paths that a canonical profile deliberately doesn't carry.

    Keyed on `authored`, NOT on format. A retired system.json project is
    refused first, with how to convert it (anolishq/.github#205).
    """
    try:
        authored = projects_module.is_authored(name)
        legacy = machine_profile.is_legacy_system_dir(projects_module.project_dir(name))
    except FileNotFoundError:
        handler._json(404, {"error": f"Project '{name}' not found"})
        return True
    if legacy:
        # Refused before the imported check, whose advice (Deploy) fails too.
        handler._json(409, {"error": projects_module.LEGACY_SYSTEM_WARNING, "code": "legacy_project"})
        return True
    if not authored:
        handler._json(
            409,
            {
                "error": f"Project '{name}' is an imported machine profile — {action} is not "
                "available for imported projects. Use Deploy (install.sh) instead.",
                "code": "imported_project",
            },
        )
        return True
    return False


def status(handler, *, host: str, port: int) -> None:
    payload = launcher_module.get_status()
    payload["composer"] = {
        "host": host,
        "port": port,
    }
    payload["workbench"] = {
        "version": 1,
        "package_version": _package_version(),
        "instance": _INSTANCE,
        # Set by the desktop shell for the sidecar it spawned, so its readiness
        # check accepts this server and not another workbench on the port.
        "launch_id": os.environ.get("ANOLIS_WORKBENCH_LAUNCH_ID") or None,
    }
    handler._json(200, payload)


def preflight(handler, name: str) -> None:
    err = projects_module.validate_name(name)
    if err:
        handler._json(400, {"error": err})
        return
    if _reject_imported(handler, name, "preflight"):
        return
    try:
        system = projects_module.get_project(name)
    except FileNotFoundError:
        handler._json(404, {"error": f"Project '{name}' not found"})
        return
    project_dir = projects_module.project_dir(name)
    result = launcher_module.preflight(name, system, project_dir)
    handler._json(200, result)


def launch_project(handler, name: str) -> None:
    err = projects_module.validate_name(name)
    if err:
        handler._json(400, {"error": err})
        return
    if _reject_imported(handler, name, "dev-launch"):
        return
    try:
        system = projects_module.get_project(name)
    except FileNotFoundError:
        handler._json(404, {"error": f"Project '{name}' not found"})
        return
    project_dir = projects_module.project_dir(name)
    try:
        launcher_module.launch(name, system, project_dir)
        handler._json(200, {"ok": True})
    except launcher_module.LaunchValidationError as exc:
        handler._json(422, {"error": str(exc), "errors": exc.errors})
    except launcher_module.LaunchConfigError as exc:
        handler._json(422, {"error": str(exc), "code": exc.code})
    except RuntimeError as exc:
        handler._json(409, {"error": str(exc)})
    except Exception as exc:  # noqa: BLE001 - HTTP boundary
        handler._json(500, {"error": str(exc)})


def stop_project(handler, name: str) -> None:
    err = projects_module.validate_name(name)
    if err:
        handler._json(400, {"error": err})
        return
    if _reject_imported(handler, name, "stop"):
        return
    try:
        projects_module.get_project(name)
    except FileNotFoundError:
        handler._json(404, {"error": f"Project '{name}' not found"})
        return
    if launcher_module.get_status()["external"]:
        # stop() cannot reach a runtime it did not launch; it did nothing and
        # this route answered ok (wb#581).
        handler._json(
            409,
            {
                "error": "The running runtime is an installed service, which the workbench did not launch. "
                "Stop it under Deploy to device, or with: sudo systemctl stop anolis-runtime"
            },
        )
        return
    try:
        launcher_module.stop(name)
    except RuntimeError as exc:
        handler._json(409, {"error": str(exc)})
        return
    handler._json(200, {"ok": True})


def restart_project(handler, name: str) -> None:
    err = projects_module.validate_name(name)
    if err:
        handler._json(400, {"error": err})
        return
    if _reject_imported(handler, name, "restart"):
        return
    try:
        projects_module.get_project(name)
    except FileNotFoundError:
        handler._json(404, {"error": f"Project '{name}' not found"})
        return
    project_dir = projects_module.project_dir(name)
    try:
        launcher_module.restart(name, project_dir)
        handler._json(200, {"ok": True})
    except launcher_module.LaunchValidationError as exc:
        handler._json(422, {"error": str(exc), "errors": exc.errors})
    except launcher_module.LaunchConfigError as exc:
        handler._json(422, {"error": str(exc), "code": exc.code})
    except RuntimeError as exc:
        handler._json(409, {"error": str(exc)})
    except Exception as exc:  # noqa: BLE001 - HTTP boundary
        handler._json(500, {"error": str(exc)})


def export_project(handler, name: str) -> None:
    err = projects_module.validate_name(name)
    if err:
        handler._json(400, {"error": err})
        return
    if _reject_imported(handler, name, ".anpkg export"):
        return
    try:
        projects_module.get_project(name)
    except FileNotFoundError:
        handler._json(404, {"error": f"Project '{name}' not found"})
        return

    project_dir = projects_module.project_dir(name)
    filename = f"{name}.anpkg"
    try:
        with tempfile.TemporaryDirectory(prefix="anolis-workbench-export-") as tmp_dir:
            tmp_resolved = pathlib.Path(tmp_dir).resolve()
            # Use a fixed temp filename; the user-visible name is set only in
            # the Content-Disposition header below, keeping user-derived data
            # out of filesystem path operations entirely.
            out_path = tmp_resolved / "package.anpkg"
            exporter_module.build_package(project_dir=project_dir, out_path=out_path)
            payload = out_path.read_bytes()

        # Sanitize filename for embedding in a quoted Content-Disposition header
        # value: strip CR, LF, double-quote and backslash to prevent header
        # injection regardless of upstream validation.
        safe_filename = filename.replace("\r", "").replace("\n", "").replace('"', "").replace("\\", "")

        handler.send_response(200)
        handler.send_header("Content-Type", "application/zip")
        handler.send_header("Content-Disposition", f'attachment; filename="{safe_filename}"')
        handler.send_header("Content-Length", str(len(payload)))
        handler.end_headers()
        handler.wfile.write(payload)
    except exporter_module.ExportError as exc:
        handler._json(400, {"error": str(exc)})
    except Exception as exc:  # noqa: BLE001 - HTTP boundary
        handler._json(500, {"error": str(exc)})


def log_stream(handler, name: str) -> None:
    err = projects_module.validate_name(name)
    if err:
        handler._json(400, {"error": err})
        return
    try:
        projects_module.get_project(name)
    except FileNotFoundError:
        handler._json(404, {"error": f"Project '{name}' not found"})
        return
    launcher_module.handle_log_stream(handler, name)
