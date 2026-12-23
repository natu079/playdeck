#!/usr/bin/env bash
set -euo pipefail

SERVICE_NAME="playdeck"
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_DIR"

HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-8788}"
MODE="system"
MODE_SET=0
UNINSTALL=0
UPDATE=0
NO_PULL=0
DRY_RUN=0
PRINT_UNIT=0

usage() {
  cat <<EOF
Usage: ./install.sh [options]

Playdeck を systemd サービスとしてインストール・起動します。

Options:
  --user           ユーザー単位の systemd サービスとしてインストール（sudo 不要）
  --port PORT      待ち受けポート（既定: 8788）
  --host HOST      待ち受けアドレス（既定: 127.0.0.1）
  --uninstall      サービスを停止・削除する
  --update         コード取得・依存更新・ビルド・サービス再起動を行う
  --no-pull        --update 時に git pull をスキップする
  --dry-run        実行せずに予定している操作だけ表示する
  --print-unit     生成される unit ファイルだけを表示する
  -h, --help       このヘルプを表示する
EOF
}

die() {
  echo "Error: $*" >&2
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --user)
      MODE="user"
      MODE_SET=1
      shift
      ;;
    --port)
      [ $# -ge 2 ] || die "--port requires a value"
      PORT="$2"
      shift 2
      ;;
    --host)
      [ $# -ge 2 ] || die "--host requires a value"
      HOST="$2"
      shift 2
      ;;
    --uninstall)
      UNINSTALL=1
      shift
      ;;
    --update)
      UPDATE=1
      shift
      ;;
    --no-pull)
      NO_PULL=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --print-unit)
      PRINT_UNIT=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      usage >&2
      die "unknown option: $1"
      ;;
  esac
done

case "$PORT" in
  ''|*[!0-9]*) die "PORT must be a number: $PORT" ;;
esac
if [ "$PORT" -lt 1 ] || [ "$PORT" -gt 65535 ]; then
  die "PORT must be between 1 and 65535: $PORT"
fi
[ -n "$HOST" ] || die "HOST must not be empty"

if [ "$UPDATE" -eq 1 ] && [ "$UNINSTALL" -eq 1 ]; then
  die "--update and --uninstall cannot be used together"
fi

if [ "$UPDATE" -eq 1 ] && [ "$MODE_SET" -eq 0 ]; then
  if [ -f "/etc/systemd/system/$SERVICE_NAME.service" ]; then
    MODE="system"
  elif [ -f "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$SERVICE_NAME.service" ]; then
    MODE="user"
  else
    die "Playdeck サービスが見つかりません。先に ./install.sh を実行してください。"
  fi
fi

CURRENT_USER="$(id -un)"
if [ "$MODE" = "user" ]; then
  if [ "${EUID:-$(id -u)}" -eq 0 ]; then
    die "--user must be run as a regular user, not root"
  fi
  SERVICE_USER="$CURRENT_USER"
  SERVICE_GROUP="$(id -gn)"
  UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
  UNIT_PATH="$UNIT_DIR/$SERVICE_NAME.service"
  WANTED_BY="default.target"
  SYSTEMCTL=(systemctl --user)
  JOURNALCTL=(journalctl --user -u "$SERVICE_NAME")
else
  if [ "${EUID:-$(id -u)}" -eq 0 ]; then
    SERVICE_USER="${SUDO_USER:-$(stat -c '%U' "$PROJECT_DIR")}"
  else
    SERVICE_USER="$CURRENT_USER"
  fi
  SERVICE_GROUP="$(id -gn "$SERVICE_USER")"
  UNIT_PATH="/etc/systemd/system/$SERVICE_NAME.service"
  WANTED_BY="multi-user.target"
  SYSTEMCTL=(systemctl)
  JOURNALCTL=(journalctl -u "$SERVICE_NAME")
  if [ "${EUID:-$(id -u)}" -ne 0 ] && ! command -v sudo >/dev/null 2>&1; then
    die "sudo is required for a system-wide service. Use --user for a user service."
  fi
fi

SERVICE_HOME="$(getent passwd "$SERVICE_USER" | cut -d: -f6 || true)"
if [ -z "$SERVICE_HOME" ]; then
  SERVICE_HOME="/home/$SERVICE_USER"
fi

run_root() {
  if [ "${EUID:-$(id -u)}" -eq 0 ]; then
    "$@"
  else
    sudo "$@"
  fi
}

as_service_user() {
  if [ "${EUID:-$(id -u)}" -eq 0 ] && [ "$SERVICE_USER" != "root" ]; then
    if command -v sudo >/dev/null 2>&1; then
      sudo -u "$SERVICE_USER" -H -- "$@"
    elif command -v runuser >/dev/null 2>&1; then
      runuser -u "$SERVICE_USER" -- "$@"
    else
      die "cannot switch to service user $SERVICE_USER"
    fi
  else
    "$@"
  fi
}

NODE_BIN="${NODE_BIN:-}"
if [ -z "$NODE_BIN" ]; then
  NODE_BIN="$(as_service_user bash -c 'command -v node' 2>/dev/null || true)"
fi
if [ -z "$NODE_BIN" ]; then
  NODE_BIN="$(command -v node || true)"
fi
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  die "node not found. Install Node.js 22.13+ first."
fi

build_unit() {
  local account_lines=""
  if [ "$MODE" = "system" ]; then
    account_lines="User=${SERVICE_USER}
Group=${SERVICE_GROUP}
"
  fi
  cat <<EOF
[Unit]
Description=Playdeck - Ansible inventory and Playbook workbench
After=network.target

[Service]
Type=simple
${account_lines}WorkingDirectory=${PROJECT_DIR}
Environment=PLAYDECK_SYSTEMD=1
Environment=NODE_ENV=production
Environment=HOST=${HOST}
Environment=PORT=${PORT}
Environment=HOME=${SERVICE_HOME}
Environment=PATH=$(dirname "$NODE_BIN"):/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
ExecStart="${NODE_BIN}" "${PROJECT_DIR}/node_modules/tsx/dist/cli.mjs" "${PROJECT_DIR}/server/index.ts"
Restart=always
RestartSec=3

[Install]
WantedBy=${WANTED_BY}
EOF
}

if [ "$PRINT_UNIT" -eq 1 ]; then
  build_unit
  exit 0
fi

if [ "$UNINSTALL" -eq 1 ]; then
  if [ "$DRY_RUN" -eq 1 ]; then
    if [ "$MODE" = "system" ]; then
      echo "[dry-run] sudo ${SYSTEMCTL[*]} disable --now $SERVICE_NAME"
      echo "[dry-run] sudo rm -f $UNIT_PATH"
      echo "[dry-run] sudo ${SYSTEMCTL[*]} daemon-reload"
    else
      echo "[dry-run] ${SYSTEMCTL[*]} disable --now $SERVICE_NAME"
      echo "[dry-run] rm -f $UNIT_PATH"
      echo "[dry-run] ${SYSTEMCTL[*]} daemon-reload"
    fi
    exit 0
  fi
  if [ "$MODE" = "system" ]; then
    run_root "${SYSTEMCTL[@]}" disable --now "$SERVICE_NAME" 2>/dev/null || true
    run_root rm -f "$UNIT_PATH"
    run_root "${SYSTEMCTL[@]}" daemon-reload 2>/dev/null || true
  else
    "${SYSTEMCTL[@]}" disable --now "$SERVICE_NAME" 2>/dev/null || true
    rm -f "$UNIT_PATH"
    "${SYSTEMCTL[@]}" daemon-reload 2>/dev/null || true
  fi
  echo "Playdeck サービスを削除しました。"
  exit 0
fi

if [ "$UPDATE" -eq 1 ]; then
  if [ ! -f "$UNIT_PATH" ]; then
    die "サービスファイルが見つかりません: $UNIT_PATH"
  fi
  if [ "$DRY_RUN" -eq 1 ]; then
    if [ "$NO_PULL" -eq 0 ] && [ -d "$PROJECT_DIR/.git" ]; then
      echo "[dry-run] git pull --ff-only"
    else
      echo "[dry-run] skip git pull"
    fi
    echo "[dry-run] npm install"
    echo "[dry-run] bash scripts/setup-ansible.sh (if .venv or ansible-lint is missing)"
    echo "[dry-run] npm run build"
    if [ "$MODE" = "system" ]; then
      echo "[dry-run] sudo systemctl restart $SERVICE_NAME.service"
    else
      echo "[dry-run] systemctl --user restart $SERVICE_NAME.service"
    fi
    exit 0
  fi

  echo "[1/4] Updating source code..."
  if [ "$NO_PULL" -eq 0 ]; then
    if [ -d "$PROJECT_DIR/.git" ] && command -v git >/dev/null 2>&1; then
      if ! as_service_user git -C "$PROJECT_DIR" pull --ff-only; then
        die "git pull --ff-only に失敗しました。ローカルの変更を確認するか --no-pull を付けて実行してください。"
      fi
    else
      echo "git リポジトリではないため、ソースの取得はスキップします。"
    fi
  else
    echo "git pull をスキップします。"
  fi

  echo "[2/4] Updating dependencies..."
  as_service_user npm install
  if [ ! -x "$PROJECT_DIR/.venv/bin/ansible-playbook" ] || [ ! -x "$PROJECT_DIR/.venv/bin/ansible-lint" ]; then
    as_service_user bash "$PROJECT_DIR/scripts/setup-ansible.sh"
  elif ! command -v sshpass >/dev/null 2>&1 && [ ! -x "$PROJECT_DIR/.tools/bin/sshpass" ]; then
    as_service_user bash "$PROJECT_DIR/scripts/setup-sshpass.sh" || true
  fi

  echo "[3/4] Building Playdeck..."
  as_service_user npm run build

  echo "[4/4] Restarting service..."
  if [ "$MODE" = "system" ]; then
    run_root systemctl restart "$SERVICE_NAME.service"
  else
    systemctl --user restart "$SERVICE_NAME.service"
  fi

  sleep 1
  "${SYSTEMCTL[@]}" --no-pager --full status "$SERVICE_NAME" || true
  if [ -d "$PROJECT_DIR/.git" ] && command -v git >/dev/null 2>&1; then
    echo
    echo "現在のバージョン: $(git -C "$PROJECT_DIR" log -1 --oneline)"
  fi
  echo "更新が完了しました。"
  exit 0
fi

if [ "$DRY_RUN" -eq 1 ]; then
  echo "[dry-run] setup: npm install (if needed), bash scripts/setup-ansible.sh (if needed), npm run build"
  echo "[dry-run] write $UNIT_PATH"
  if [ "$MODE" = "system" ]; then
    echo "[dry-run] sudo install -m 644 <unit> $UNIT_PATH"
    echo "[dry-run] sudo systemctl daemon-reload"
    echo "[dry-run] sudo systemctl enable --now $SERVICE_NAME.service"
  else
    echo "[dry-run] mkdir -p $UNIT_DIR"
    echo "[dry-run] install -m 644 <unit> $UNIT_PATH"
    echo "[dry-run] systemctl --user daemon-reload"
    echo "[dry-run] systemctl --user enable --now $SERVICE_NAME.service"
  fi
  echo
  build_unit
  exit 0
fi

echo "[1/3] Checking dependencies..."
if [ ! -d "$PROJECT_DIR/node_modules" ] || [ "$PROJECT_DIR/package-lock.json" -nt "$PROJECT_DIR/node_modules/.package-lock.json" ]; then
  as_service_user npm install
fi
if [ ! -x "$PROJECT_DIR/.venv/bin/ansible-playbook" ]; then
  as_service_user bash "$PROJECT_DIR/scripts/setup-ansible.sh"
fi

echo "[2/3] Building Playdeck..."
as_service_user npm run build

if [ ! -f "$PROJECT_DIR/node_modules/tsx/dist/cli.mjs" ]; then
  die "tsx not found after npm install"
fi

echo "[3/3] Installing systemd service..."
TMP_UNIT="$(mktemp)"
trap 'rm -f "$TMP_UNIT"' EXIT
build_unit > "$TMP_UNIT"

if [ "$MODE" = "system" ]; then
  run_root install -m 644 "$TMP_UNIT" "$UNIT_PATH"
  run_root systemctl daemon-reload
  run_root systemctl enable --now "$SERVICE_NAME.service"
else
  mkdir -p "$UNIT_DIR"
  install -m 644 "$TMP_UNIT" "$UNIT_PATH"
  systemctl --user daemon-reload
  systemctl --user enable --now "$SERVICE_NAME.service"
fi

sleep 1
"${SYSTEMCTL[@]}" --no-pager --full status "$SERVICE_NAME" || true

DISPLAY_HOST="$HOST"
if [ "$DISPLAY_HOST" = "0.0.0.0" ] || [ "$DISPLAY_HOST" = "::" ]; then
  DISPLAY_HOST="127.0.0.1"
fi

echo
echo "Playdeck をインストールして起動しました。"
echo "  URL: http://${DISPLAY_HOST}:${PORT}"
echo
echo "操作コマンド:"
if [ "$MODE" = "user" ]; then
  echo "  systemctl --user status playdeck"
  echo "  systemctl --user restart playdeck"
  echo "  systemctl --user stop playdeck"
  echo "  journalctl --user -u playdeck -f"
  echo "  ./install.sh --uninstall --user"
  if command -v loginctl >/dev/null 2>&1; then
    if [ "$(loginctl show-user "$SERVICE_USER" -p Linger --value 2>/dev/null || true)" != "yes" ]; then
      echo
      echo "ログアウト後もサービスを動かすには:"
      echo "  sudo loginctl enable-linger $SERVICE_USER"
    fi
  fi
else
  echo "  systemctl status playdeck"
  echo "  systemctl restart playdeck"
  echo "  systemctl stop playdeck"
  echo "  journalctl -u playdeck -f"
  echo "  ./install.sh --uninstall"
fi
