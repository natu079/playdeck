#!/usr/bin/env bash
set -euo pipefail

# SSH パスワード認証に使う sshpass をプロジェクト内 .tools/bin に用意する（sudo 不要）。
# すでに PATH 上に sshpass がある場合は何もしない。
cd "$(dirname "$0")/.."
BIN_DIR="$PWD/.tools/bin"

if command -v sshpass >/dev/null 2>&1; then
  echo "sshpass is already available: $(command -v sshpass)"
  exit 0
fi
if [ -x "$BIN_DIR/sshpass" ]; then
  echo "sshpass is already available: $BIN_DIR/sshpass"
  exit 0
fi

if command -v apt-get >/dev/null 2>&1 && command -v dpkg-deb >/dev/null 2>&1; then
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT
  echo "Downloading sshpass package..."
  if (cd "$TMP_DIR" && apt-get download sshpass >/dev/null 2>&1); then
    DEB="$(ls "$TMP_DIR"/sshpass_*.deb 2>/dev/null | head -n 1 || true)"
    if [ -n "$DEB" ]; then
      dpkg-deb -x "$DEB" "$TMP_DIR/extract"
      BIN="$(find "$TMP_DIR/extract" -type f -name sshpass | head -n 1 || true)"
      if [ -n "$BIN" ]; then
        mkdir -p "$BIN_DIR"
        cp "$BIN" "$BIN_DIR/sshpass"
        chmod +x "$BIN_DIR/sshpass"
        echo "Installed: $BIN_DIR/sshpass"
        "$BIN_DIR/sshpass" -V | head -n 1 || true
        exit 0
      fi
    fi
  fi
fi

echo "sshpass を自動で用意できませんでした。SSH パスワード認証を使うには sshpass をインストールしてください（例: sudo apt install sshpass）。" >&2
exit 1
