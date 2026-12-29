#!/usr/bin/env bash
# Deploy parity acceptance (Stage 1 criterion #6, #163):
# a workbench deploy and a direct `install.sh --stage` + `--local` install of
# the SAME config must produce byte-identical results — same /opt/anolis tree
# (contents, owner, mode), same single anolis-runtime.service unit, same
# anolis user + groups.
#
# Runs for real on a Linux host with sudo + systemd (CI runner). Uses the
# sim-quickstart template (no hardware) and --no-start (layout parity, no
# runtime side effects).
set -euo pipefail

PROJECT="parity-check"
PREFIX="/opt/anolis"
case "$(uname -m)" in
    aarch64|arm64) ARCH="arm64" ;;
    x86_64)        ARCH="x86_64" ;;
    *) echo "unsupported arch: $(uname -m)"; exit 1 ;;
esac
WORK=$(mktemp -d)
trap 'rm -rf "${WORK}"' EXIT

log() { echo "==> $*"; }

snapshot() {
    local tag="$1"
    sudo find "${PREFIX}" -type f -exec sha256sum {} \; | sed "s|${PREFIX}/||" | sort \
        > "${WORK}/${tag}.files"
    sudo find "${PREFIX}" -mindepth 1 \( -type f -o -type d \) -printf '%P\t%u:%g\t%m\n' | sort \
        > "${WORK}/${tag}.meta"
    sha256sum /etc/systemd/system/anolis-runtime.service | awk '{print $1}' \
        > "${WORK}/${tag}.unit"
    id anolis > "${WORK}/${tag}.user"
    # Exactly one anolis unit — the canonical single service.
    ls /etc/systemd/system/anolis-*.service > "${WORK}/${tag}.units"
}

# --- Side A: workbench deploy (install.sh --project via deploy_local) -------
log "Side A: anolis-provision install (workbench deploy)"
uv run anolis-provision install --project "${PROJECT}" --template sim-quickstart --no-start
snapshot a

# Both sides derive from ONE config: the workspace project side A authored.
# Since #255 that project IS the canonical artifact set (machine-profile.yaml +
# config/), which is what install.sh consumes directly — there is no
# intermediate document to hand over.
PROJECT_DIR="${HOME}/.anolis/systems/${PROJECT}"
[[ -f "${PROJECT_DIR}/machine-profile.yaml" ]] \
    || { echo "workspace machine-profile.yaml missing"; exit 1; }

# --- Reset the target -------------------------------------------------------
# Side B must run the install.sh side A ran: the release the project pins.
# `latest` compared the workbench against a newer install.sh (#422).
RUNTIME_VERSION=$(uv run python -c \
    'import sys, yaml; print(yaml.safe_load(open(sys.argv[1]))["components"]["runtime"]["version"])' \
    "${PROJECT_DIR}/machine-profile.yaml")
log "Uninstalling (reset target) with install.sh v${RUNTIME_VERSION}"
INSTALL_SH="${WORK}/install.sh"
curl -fsSL -o "${INSTALL_SH}" \
    "https://github.com/anolishq/anolis/releases/download/v${RUNTIME_VERSION}/install.sh"
chmod +x "${INSTALL_SH}"
sudo "${INSTALL_SH}" --uninstall
# From 0.20.0 the install puts a marker in anolis-data, and the uninstall keeps
# that directory for it (anolis#1147). Anything else left behind is a failure.
if [[ -e "${PREFIX}" ]]; then
    LEFT=$(sudo find "${PREFIX}" -mindepth 1 ! -path "${PREFIX}/anolis-data" \
        ! -path "${PREFIX}/anolis-data/runs" ! -path "${PREFIX}/anolis-data/.anolis-store")
    [[ -z "${LEFT}" ]] || { echo "uninstall left behind:"; echo "${LEFT}"; exit 1; }
    sudo rm -rf --one-file-system -- /opt/anolis
fi

# --- Side B: stage an offline bundle from the same config, install it -------
log "Side B: anolis-provision bundle (install.sh --stage) + install.sh --local"
uv run anolis-provision bundle --project "${PROJECT}" \
    --arch "${ARCH}" --out "${WORK}/bundles"
TARBALL=$(ls "${WORK}/bundles/anolis-${PROJECT}-"*.tar.gz)
sudo "${INSTALL_SH}" --local "${TARBALL}" --no-start
snapshot b

# --- Compare -----------------------------------------------------------------
log "Comparing snapshots"
fail=0
for aspect in files meta unit user units; do
    if ! diff -u "${WORK}/a.${aspect}" "${WORK}/b.${aspect}"; then
        echo "PARITY MISMATCH: ${aspect}"
        fail=1
    fi
done

if [[ ${fail} -ne 0 ]]; then
    echo ""
    echo "✗ workbench deploy and install.sh --local diverged"
    exit 1
fi

echo ""
echo "✓ parity: workbench deploy == install.sh --stage/--local"
echo "  $(wc -l < "${WORK}/a.files") files identical (contents, owner, mode)"
