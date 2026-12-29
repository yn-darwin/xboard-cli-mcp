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
  echo "Failed to resolve latest release tag from https://github.com/${REPO}/releases" >&2
  exit 1
fi

ARCHIVE="xboard-cli-mcp-${TAG}-${TARGET}.tar.gz"
DOWNLOAD_URL="https://github.com/${REPO}/releases/download/${TAG}/${ARCHIVE}"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

echo "Downloading ${ARCHIVE} (${TAG}) for ${TARGET}..."
curl -fsSL "${DOWNLOAD_URL}" -o "${TMP_DIR}/${ARCHIVE}"

mkdir -p "${INSTALL_DIR}"
tar -xzf "${TMP_DIR}/${ARCHIVE}" -C "${TMP_DIR}"

for bin in xboard-user xboard-admin xboard-user-mcp xboard-admin-mcp; do
  if [ -f "${TMP_DIR}/${bin}" ]; then
    install -m 0755 "${TMP_DIR}/${bin}" "${INSTALL_DIR}/${bin}"
    echo "Installed ${INSTALL_DIR}/${bin}"
  fi
done

echo ""
echo "Done! Make sure ${INSTALL_DIR} is in your PATH."
echo "Try: xboard-user --help  |  xboard-admin --help"
