"""Rollback: thin wrapper over `install.sh --rollback`.

install.sh backs the prior install up to <prefix>/.prev on each install that
changes it and owns the restore (copy back, chown, restart, health check) — one
provisioning engine for deploy and rollback alike. Works locally or over
SSH via the Executor.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

from anolis_workbench.core import deploy
from anolis_workbench.core.executor import Executor


@dataclass
class RollbackResult:
    """Result of a rollback operation."""

    success: bool
    output: str = ""
    error: str | None = None
    # Set when install.sh ran without a SHA256SUMS line to check it against.
    warning: str | None = None
    # Which install.sh ran, and where it came from (#669).
    install_sh: str | None = None
    # What install.sh restored, moved and warned of, a line each (#1071).
    lines: list[str] = field(default_factory=list)


def rollback(
    prefix: Path,
    *,
    executor: Executor | None = None,
    install_sh: Path | None = None,
) -> RollbackResult:
    """Restore the previous install via install.sh --rollback.

    Args:
        prefix: Install prefix (e.g. /opt/anolis).
        executor: Executor for the target (local default, or SSH).
        install_sh: A local install.sh to run, such as a bundle's (#669).

    Returns:
        RollbackResult; failure details (e.g. no .prev backup) in .error.
    """
    warnings: list[str] = []
    sources: list[str] = []

    def _progress(step: str, detail: str = "") -> None:
        if step == "unverified":
            warnings.append(detail)
        elif step == "install_sh":
            sources.append(detail)

    try:
        output = deploy.run_rollback(executor, prefix=prefix, install_sh=install_sh, progress_callback=_progress)
    except deploy.DeployError as exc:
        return RollbackResult(success=False, error=str(exc), install_sh=sources[0] if sources else None)
    return RollbackResult(
        success=True,
        output=output,
        warning=warnings[0] if warnings else None,
        install_sh=sources[0] if sources else None,
        lines=deploy.rollback_lines(output),
    )
