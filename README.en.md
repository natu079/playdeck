# Playdeck

**English** | [日本語](README.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/logo-dark.svg">
  <img alt="Playdeck logo" src="public/logo-light.svg" width="420">
</picture>

A local web app for managing Ansible inventories and writing and running playbooks.
Register hosts, assemble tasks through forms (or edit YAML directly), and run syntax checks,
linting, `--check --diff`, and playbooks from your browser.

## Features

- **Host and group management** — SSH (public key / password authentication) and local connections, multiple groups per host, SSH keys, jump hosts (ProxyJump), host variables and group variables, connection tests
- **Inventory** — Generates `data/inventory.yml` automatically. Also imports INI / YAML inventories
- **Playbooks** — List, create, edit, and delete. Saved to `playbooks/<name>.yml`. Imports existing YAML files
- **Target selection** — All hosts / group / individual host
- **Task builder** — Task list on the left, details for the selected task on the right. Add, reorder, duplicate, and delete tasks
- **All 71 builtin modules** — Auto-generated forms for every `ansible.builtin.*` module using `ansible-doc` (labels and help in English)
- **Advanced task settings** — `when` / `loop` / `register` / `become` / `delegate_to` / `run_once` / `tags` / `retries` / `delay` / `until` / `changed_when` / `failed_when` / `no_log` / `ignore_errors`
- **Direct YAML editing** — Edit the generated YAML directly
- **Verification and execution** — Syntax check / lint / `--check --diff` / run / cancel, live logs, run history
- **Run options** — Limit targets (`--limit`), tags (`--tags` / `--skip-tags`), extra vars (`--extra-vars`), Vault password
- **Credential prompts** — Shows a dialog to enter a sudo password, SSH key passphrase, or SSH password when needed and retries
- **Host key verification** — Fetches SSH host keys, shows fingerprints, and adds trusted keys to `~/.ssh/known_hosts` (preferred key selected by default, other keys collapsed, trusted keys can be removed)
- **Result summary** — Parses PLAY RECAP and shows per-host results
- **Log tools** — Search highlighting, copy, and save to text
- **Run history** — Saved, searchable, and click to reopen past logs (keeps the last 200 runs)
- **Change history** — Saved revisions of playbooks, diff against the current version, and restore old versions
- **Theme** — Light / dark toggle (saved in the browser)
- **Updates** — Update from the web UI or a command

## Setup

Requirements: Node.js 22.13 or newer, Python 3 (able to create virtual environments)

### Run manually

```bash
cd playdeck
npm install
npm run setup:ansible
npm run build
npm start
```

Open `http://127.0.0.1:8788`.
If `.venv/bin/ansible-playbook` is not available, Playdeck uses `ansible-playbook` from `PATH` (or set `ANSIBLE_PLAYBOOK=/path/to/ansible-playbook`).
`npm run setup:ansible` also prepares `sshpass` in `.tools/bin/` for SSH password authentication when possible (run `bash scripts/setup-sshpass.sh` separately).

For development, start the API and frontend together:

```bash
npm run dev
# API  http://127.0.0.1:8788
# Web  http://127.0.0.1:5180
```

### Install as a systemd service

`./install.sh` installs dependencies, sets up Ansible (ansible-core / ansible-lint), builds the app,
registers the systemd unit, and starts it.

```bash
cd playdeck
./install.sh
```

- The service runs as the user who runs the script.
- `sudo` is only used to install the unit file and run `systemctl`.
- Listens on `127.0.0.1:8788` by default.

After installation:

```bash
systemctl status playdeck
systemctl restart playdeck
systemctl stop playdeck
journalctl -u playdeck -f
```

Main options:

```bash
./install.sh --user              # user service (systemctl --user, no sudo)
./install.sh --port 9000         # change port
./install.sh --host 0.0.0.0      # change bind address (be careful exposing to LAN)
./install.sh --uninstall         # stop service and remove unit
./install.sh --dry-run           # print what would be done
```

To keep a user service running after logout:

```bash
sudo loginctl enable-linger $(id -un)
```

### Updating

```bash
./update.sh
```

Runs `git pull --ff-only` → `npm install` → `npm run build` → service restart.

```bash
./update.sh --dry-run   # show what would be done
./update.sh --no-pull   # skip git pull and rebuild local code
```

#### Updating from the web UI

Use the update icon at the top right of the header to check and apply updates from the browser.
When an update is available, a green dot appears on the icon, and the dialog shows the current
version, number of updates, and commit list.

Limitations:

- Updates are blocked when there are uncommitted local changes or while a task is running.
- Updates are not possible if the project is not a Git repository or the remote cannot be reached.
- Automatic restart only happens when running as a systemd service (with `npm start`, restart manually).

## Usage

> The UI labels are currently in Japanese; button names below are given in English for readability.

### Hosts

- Add hosts with "+ Add host". Multiple groups can be selected.
- Connection type is **SSH** or **Local**. For SSH, set address, user, port, private key, and jump host (ProxyJump).
- **SSH authentication** — For public key authentication, set the private key path (leave empty to use the default `~/.ssh/id_*` keys). For password-authenticated hosts, leave the key empty and enter the SSH password in the dialog shown during connection tests / runs (requires `sshpass`).
- Before the first connection, open **Host key**, verify the fingerprint, and add it to `~/.ssh/known_hosts`. SSH password authentication also requires a trusted host key.
- Edit **host variables** and **group variables** (✎ next to the group name) as one `key: value` per line.
- **Connection test** — Runs `ping`, shows the Python version, and (when "sudoも確認" is checked) checks sudo availability. If a sudo or SSH password is needed, a dialog appears (localized sudo error messages such as Japanese are detected as well).
- **Host key** — Fetches the SSH host keys and shows their fingerprints. Usually registering only the "recommended" key (such as ssh-ed25519) is enough. Other keys can be selected from the collapsed list, and trusted keys can be removed from `~/.ssh/known_hosts` with "削除".
- **Import** — Paste or choose an INI / YAML inventory file (merge/overwrite or replace everything).

### Playbooks

- Select a row in the list to open the editor. Create a new one with "+ New Playbook".
- The editor has a **task list on the left** and **details for the selected task on the right**.
  - Use "+ Add task" to search and add a module (`command` / `shell` etc. show a caution badge).
  - Reorder, duplicate, and delete from the detail header.
  - Set task options under "Advanced settings".
  - The generated YAML is shown live in the preview below.
- **Target** — All hosts / group / individual host.
- Switch to **Edit YAML directly** to edit by hand (switching back to the builder discards manual edits).
- **History** — List saved revisions, diff against the current version, and restore old versions.
- **Import** — Import unimported files from `playbooks/`, or paste/select YAML content.

### Validation and execution

- **Syntax check** — `ansible-playbook --syntax-check`
- **Lint** — `ansible-lint` (button is disabled if not installed)
- **Check run (--check)** — `ansible-playbook --diff --check`. After success, an "Apply this result" button appears.
- **Run** — After confirmation, runs `ansible-playbook --diff`.
- **Run options** (collapsible)
  - Limit targets (`--limit`): only applies to hosts that overlap the playbook's target
  - Run tags / skip tags: `--tags` / `--skip-tags`
  - Extra vars: enter YAML / JSON, passed via `--extra-vars @file`
  - Vault password: creates a temporary file for `--vault-password-file` (deleted after the run)
- If a run fails because a sudo password, SSH key passphrase, or SSH password is missing or wrong, a dialog appears and the operation is retried (SSH passwords require `sshpass`).
- Connection errors such as an untrusted host key, unsafe key file permissions, or a key missing from `authorized_keys` show a hint above the log.
- Logs stream live. Search highlighting, copy, save to text, and cancel are available.
- After completion, a PLAY RECAP summary is shown. Run history is searchable; click an entry to reopen its log.

## Data and files

- `data/` — inventory, playbook definitions, run history, revisions (`inventory.json` / `inventory.yml` / `playbooks.json` / `history.json` / `revisions.json`)
- `playbooks/` — saved Playbook YAML files
- `.runs/` — temporary files for each run
- `.tools/` — helper tools prepared by the setup scripts (such as `sshpass`; not tracked by Git)
- `~/.ssh/known_hosts` — where trusted host keys are stored (SSH hosts only)
- `install.sh` / `update.sh` — systemd install and update scripts

## Caveats and limitations

- Intended for local use. Do not expose it externally with `HOST=0.0.0.0` and similar settings.
- **Login and authentication are not implemented** (designed for local use).
- The builder supports the 71 `ansible.builtin.*` modules. For collection modules, install them manually and use direct YAML editing.
- Options that cannot be represented in forms should be entered via JSON / YAML fields or direct YAML editing.
- Roles, handlers, multiple plays, `import_tasks`, etc. are handled through direct YAML editing.
- Host and group variables only support one `key: value` per line (nested structures require direct YAML editing).
- Only static inventories are supported (dynamic inventory plugins are not supported). INI / YAML inventories that `ansible-inventory --list` can parse can be imported.
- When using `template`, place template files manually under `playbooks/` and reference them with relative paths.
- SSH password authentication requires `sshpass` (prepared in `.tools/bin/` by `npm run setup:ansible` or `bash scripts/setup-sshpass.sh`; alternatively install it manually, e.g. `sudo apt install sshpass`).
- With public key authentication, the configured private key must be registered in the target user's `~/.ssh/authorized_keys` (file permissions of 600 are recommended).
- Target OS and module prerequisites (Python, privileges, connection methods, etc.) follow Ansible's own requirements.
