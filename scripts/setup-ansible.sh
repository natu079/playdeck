#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
PYTHON="${PYTHON:-python3}"

if [ ! -x ".venv/bin/python" ]; then
  echo "Creating .venv ..."
  "$PYTHON" -m venv --without-pip .venv
fi

if ! .venv/bin/python -m pip --version >/dev/null 2>&1; then
  echo "Installing pip into .venv ..."
  GET_PIP="$(mktemp)"
  curl -fsSL https://bootstrap.pypa.io/get-pip.py -o "$GET_PIP"
  .venv/bin/python "$GET_PIP" --quiet
  rm -f "$GET_PIP"
fi

echo "Installing ansible-core and ansible-lint into .venv ..."
.venv/bin/python -m pip install --quiet --upgrade ansible-core ansible-lint
PYTHONWARNINGS=ignore .venv/bin/ansible-playbook --version | head -1
echo "Done. ansible-playbook: $(pwd)/.venv/bin/ansible-playbook"
# SSH パスワード認証用の sshpass も可能なら用意しておく（失敗しても続行）
bash scripts/setup-sshpass.sh || echo "Note: SSH password authentication requires sshpass (sudo apt install sshpass)."
