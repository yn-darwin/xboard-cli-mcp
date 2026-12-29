#!/usr/bin/env bash
set -euo pipefail

REPO="${XBOARD_CLI_REPO:-yn-darwin/xboard-cli-mcp}"
INSTALL_DIR="${INSTALL_DIR:-$HOME/.local/bin}"
VERSION="${VERSION:-latest}"

OS="$(uname -s)"
ARCH="$(uname -m)"

case "${OS}" in
  Darwin) PLATFORM_OS="darwin" ;;
  Linux)  PLATFORM_OS="linux" ;;
  *)
    echo "Unsupported OS: ${OS}. Download Windows .zip from https://github.com/${REPO}/releases" >&2
    exit 1
    ;;
esac

case "${ARCH}" in
  arm64|aarch64) PLATFORM_ARCH="arm64" ;;
  x86_64|amd64)  PLATFORM_ARCH="x64" ;;
  *)
    echo "Unsupported CPU architecture: ${ARCH}" >&2
    exit 1
    ;;
esac

TARGET="${PLATFORM_OS}-${PLATFORM_ARCH}"

if [ "${VERSION}" = "latest" ]; then
  TAG="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest" | grep -Eo '"tag_name":\s*"[^"]+"' | head -n1 | cut -d'"' -f4)"
else
  TAG="v${VERSION#v}"
fi

if [ -z "${TAG}" ]; then
  echo "Failed to resolve release tag from https://github.com/${REPO}/releases" >&2
  exit 1
fi

ARCHIVE="xboard-cli-${TAG}-${TARGET}.tar.gz"
BASE_DOWNLOAD="https://github.com/${REPO}/releases/download/${TAG}"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

echo "Downloading native Xboard CLIs (${TAG}, ${TARGET})..."
curl -fsSL "${BASE_DOWNLOAD}/${ARCHIVE}" -o "${TMP_DIR}/${ARCHIVE}"

if curl -fsSL "${BASE_DOWNLOAD}/SHA256SUMS.txt" -o "${TMP_DIR}/SHA256SUMS.txt" 2>/dev/null; then
  EXPECTED="$(grep "  ${ARCHIVE}\$" "${TMP_DIR}/SHA256SUMS.txt" | awk '{print $1}')"
  if [ -n "${EXPECTED}" ]; then
    if command -v sha256sum >/dev/null 2>&1; then
      ACTUAL="$(sha256sum "${TMP_DIR}/${ARCHIVE}" | awk '{print $1}')"
    elif command -v shasum >/dev/null 2>&1; then
      ACTUAL="$(shasum -a 256 "${TMP_DIR}/${ARCHIVE}" | awk '{print $1}')"
    else
      ACTUAL="${EXPECTED}"
    fi
    if [ "${ACTUAL}" != "${EXPECTED}" ]; then
      echo "SHA256 checksum mismatch for ${ARCHIVE}!" >&2
      exit 1
    fi
    echo "Verified SHA256 checksum."
  fi
fi

mkdir -p "${INSTALL_DIR}"
tar -xzf "${TMP_DIR}/${ARCHIVE}" -C "${TMP_DIR}"

for bin in xboard-user xboard-admin; do
  if [ -f "${TMP_DIR}/${bin}" ]; then
    rm -f "${INSTALL_DIR}/${bin}"
    install -m 0755 "${TMP_DIR}/${bin}" "${INSTALL_DIR}/${bin}"
    echo "Installed native binary: ${INSTALL_DIR}/${bin}"
  fi
done

echo ""
echo "Done! Ensure ${INSTALL_DIR} is in your PATH."
echo "  User CLI  : xboard-user --help    (MCP over stdio: xboard-user mcp)"
echo "  Admin CLI : xboard-admin --help   (MCP over stdio: xboard-admin mcp)"
