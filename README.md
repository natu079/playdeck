# Playdeck

**日本語** | [English](README.en.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/logo-dark.svg">
  <img alt="Playdeck logo" src="public/logo-light.svg" width="420">
</picture>

Ansible のインベントリ管理と Playbook 作成・実行を行うローカル Web アプリです。
ホストを登録し、タスクをフォームで組み立てて（YAML の直接編集も可）、
構文チェック・Lint・`--check --diff`・実行までブラウザで行えます。

## 機能

- **ホスト・グループ管理** — SSH（公開鍵／パスワード認証）・ローカル接続、複数グループ所属、SSH鍵・踏み台（ProxyJump）、ホスト変数・グループ変数、接続テスト
- **インベントリ** — `data/inventory.yml` を自動生成。INI / YAML インベントリのインポートにも対応
- **Playbook** — 一覧・作成・編集・削除。`playbooks/<name>.yml` に保存。既存 YAML のインポート対応
- **対象選択** — すべてのホスト / グループ / 個別ホスト
- **タスクビルダー** — 左にタスク一覧、右に選択中タスクの詳細。追加・並べ替え・複製・削除
- **組み込み71モジュール対応** — `ansible.builtin.*` の全71モジュールを `ansible-doc` から自動フォーム化（ラベル・説明は英語）
- **タスク詳細設定** — `when` / `loop` / `register` / `become` / `delegate_to` / `run_once` / `tags` / `retries` / `delay` / `until` / `changed_when` / `failed_when` / `no_log` / `ignore_errors`
- **YAML 直接編集** — 生成された YAML をそのまま編集可能
- **検証・実行** — 構文チェック／Lint／`--check --diff`／実行／中止、リアルタイムログ、実行履歴
- **実行オプション** — 対象の絞り込み（`--limit`）／タグ（`--tags`・`--skip-tags`）／追加変数（`--extra-vars`）／Vault パスワード
- **認証プロンプト** — sudo パスワード・SSH 鍵パスフレーズ・SSH パスワードが必要なときにダイアログを表示して再実行
- **ホスト鍵確認** — SSH ホストの鍵を取得してフィンガープリント確認後に `~/.ssh/known_hosts` へ登録（推奨鍵のみ既定選択、ほかの鍵は折りたたみ表示、登録済みの鍵は削除可能）
- **結果サマリー** — PLAY RECAP を解析してホストごとの結果を表示
- **ログ操作** — 検索ハイライト・コピー・テキスト保存
- **実行履歴** — 保存・検索・ログ再表示（直近200件保持）
- **変更履歴** — Playbook の保存履歴・差分表示・版の復元
- **テーマ** — ライト／ダーク切り替え（ブラウザに保存）
- **アップデート** — Web 画面またはコマンドから更新

## セットアップ

必要なもの: Node.js 22.13 以上、Python 3（venv が作れること）

### 手動で起動する

```bash
cd playdeck
npm install
npm run setup:ansible
npm run build
npm start
```

`http://127.0.0.1:8788` を開きます。
`.venv/bin/ansible-playbook` が無い場合は PATH 上の `ansible-playbook` を使います（`ANSIBLE_PLAYBOOK=/path/to/ansible-playbook` で指定可）。
`npm run setup:ansible` は可能なら SSH パスワード認証用の `sshpass` も `.tools/bin/` に用意します（単独実行は `bash scripts/setup-sshpass.sh`）。

開発時は API とフロントを同時に起動:

```bash
npm run dev
# API  http://127.0.0.1:8788
# Web  http://127.0.0.1:5180
```

### systemd サービスとしてインストール

`./install.sh` で依存関係のインストール・Ansible（ansible-core / ansible-lint）セットアップ・ビルド・
unit の登録・起動までをまとめて行います。

```bash
cd playdeck
./install.sh
```

- サービスの実行ユーザーは、スクリプトを実行したユーザーになります
- unit の設置と `systemctl` 操作にだけ `sudo` を使います
- 既定では `127.0.0.1:8788` で待ち受けます

インストール後:

```bash
systemctl status playdeck
systemctl restart playdeck
systemctl stop playdeck
journalctl -u playdeck -f
```

主なオプション:

```bash
./install.sh --user              # ユーザーサービス（systemctl --user、sudo 不要）
./install.sh --port 9000         # ポート変更
./install.sh --host 0.0.0.0      # 待ち受けアドレス変更（LAN に公開する場合は注意）
./install.sh --uninstall         # 停止・unit 削除
./install.sh --dry-run           # 実行内容の確認
```

ユーザーサービスでログアウト後も動かす場合:

```bash
sudo loginctl enable-linger $(id -un)
```

### 更新

```bash
./update.sh
```

`git pull --ff-only` → `npm install` → `npm run build` → サービス再起動 をまとめて実行します。

```bash
./update.sh --dry-run   # 実行内容の確認
./update.sh --no-pull   # git pull をスキップして再ビルド
```

#### Web 画面からのアップデート

ヘッダー右上の更新アイコンから、ブラウザ上で確認と適用ができます。
更新があるとアイコンに緑のドットが付き、現在のバージョン・更新件数・コミット一覧を表示します。

制限:

- ローカルに未コミットの変更がある場合、タスク実行中は更新できません
- Git リポジトリでない場合やリモートに接続できない場合は更新できません
- systemd 経由で動かしている場合のみ自動で再起動されます（`npm start` の場合は手動で再起動）

## 使い方

### ホスト

- 「+ ホストを追加」から登録。グループは **複数選択可**
- 接続方式は **SSH** か **ローカル**。SSH のときアドレス・ユーザー・ポート・秘密鍵・踏み台（ProxyJump）を設定
- **SSH 認証** — 公開鍵認証は秘密鍵パスを指定（空欄なら `~/.ssh/id_*` の既定鍵）。パスワード認証のホストは秘密鍵を空欄にし、接続テスト／実行時に表示されるダイアログから SSH パスワードを入力（要 `sshpass`）
- 初回接続の前に **ホスト鍵** を確認して `~/.ssh/known_hosts` へ登録してください。SSH パスワード認証でもホスト鍵の登録が必要です
- **ホスト変数** / **グループ変数**（グループ名横の ✎）を `key: value` の1行形式で編集
- **接続テスト** — `ping`・Python バージョン・（「sudoも確認」チェック時）sudo 可否を確認。sudo や SSH パスワードが必要ならダイアログが表示される（sudo のエラーメッセージが日本語でも判定）
- **ホスト鍵** — SSH ホストの鍵を取得してフィンガープリントを表示します。通常は「推奨」の鍵（ssh-ed25519 など）だけ登録すれば十分です。ほかの鍵は折りたたみから選択でき、登録済みの鍵は「削除」で `~/.ssh/known_hosts` から外せます
- **インポート** — INI / YAML インベントリを貼り付けまたはファイル選択で取り込み（追加・上書き／全置換を選択可）

### Playbook

- 一覧から行を選ぶと編集画面へ進みます。「+ 新規Playbook」で作成
- 編集画面は **左にタスク一覧、右に選択中タスクの詳細**
  - 「+ タスクを追加」からモジュールを検索して追加（`command` / `shell` などは「注意」表示）
  - 並べ替え・複製・削除は右の詳細ヘッダーから
  - 「詳細設定」からタスクオプションを設定
  - 下のプレビューに生成 YAML をリアルタイム表示
- **対象** — すべてのホスト / グループ / 個別ホスト
- **YAMLを直接編集** に切り替えると手動編集可能（ビルダーに戻すと手動編集は破棄）
- **履歴** — 保存履歴の一覧・現在との差分表示・版の復元
- **インポート** — `playbooks/` の未取り込みファイル、または YAML の貼り付け・ファイル選択で取り込み

### 検証・実行

- **構文チェック** — `ansible-playbook --syntax-check`
- **Lint** — `ansible-lint`（未導入時はボタン無効）
- **チェック実行（--check）** — `ansible-playbook --diff --check`。成功後は「この内容で実行」ボタンを表示
- **実行する** — 確認後に `ansible-playbook --diff` を実行
- **実行オプション**（折りたたみ）
  - 対象の絞り込み（`--limit`）: Playbook の対象と重なるホストにだけ有効
  - 実行タグ / 除外タグ: `--tags` / `--skip-tags`
  - 追加変数: YAML / JSON で入力し `--extra-vars @file` として渡す
  - Vault パスワード: `--vault-password-file` 用の一時ファイルを作成（終了時に削除）
- sudo パスワード・SSH 鍵パスフレーズ・SSH パスワードが不足・誤りで失敗した場合、入力ダイアログを表示して同じ操作を再実行（SSH パスワードには `sshpass` が必要）
- ホスト鍵未登録・鍵ファイルの権限不足・`authorized_keys` 未登録などの接続エラーは、ログ上部のメッセージで対処方法を表示
- 実行ログはリアルタイム表示。検索ハイライト・コピー・テキスト保存、中止ボタンあり
- 終了後は PLAY RECAP のサマリーを表示。実行履歴は検索可能で、クリックすると過去ログを再表示

## データとファイル

- `data/` — インベントリ・Playbook 定義・実行履歴・変更履歴（`inventory.json` / `inventory.yml` / `playbooks.json` / `history.json` / `revisions.json`）
- `playbooks/` — 保存した Playbook YAML
- `.runs/` — 実行ごとの一時ファイル
- `.tools/` — setup スクリプトが用意した実行補助ツール（`sshpass` など。Git 管理外）
- `~/.ssh/known_hosts` — ホスト鍵の登録先（SSH ホストのみ）
- `install.sh` / `update.sh` — systemd のインストール・更新スクリプト

## 注意・制限

- ローカル利用向けです。`HOST=0.0.0.0` などで外部公開しないでください
- **ログイン・認証機能は未対応**です（ローカルからの利用を前提としています）
- ビルダーは `ansible.builtin.*` の71モジュールが対象です。コレクションは手動でインストールし、YAML 直接編集で記述してください
- フォームで表現しきれないオプションは JSON / YAML 入力欄または YAML 直接編集を使ってください
- ロール・ハンドラー・複数 Play・`import_tasks` などは YAML 直接編集で対応します
- ホスト変数・グループ変数は `key: value` の1行形式のみ対応です（ネスト構造は YAML 直接編集・インベントリ手動編集が必要）
- インベントリは静的のみ対応です（動的インベントリプラグインには未対応）。`ansible-inventory --list` で展開できる INI / YAML を取り込めます
- `template` を使う場合、テンプレートは `playbooks/` からの相対パスに手動で置いてください
- SSH パスワード認証には `sshpass` が必要です（`npm run setup:ansible` または `bash scripts/setup-sshpass.sh` で `.tools/bin/` に用意。手動なら `sudo apt install sshpass` など）
- 公開鍵認証では、登録した秘密鍵が接続ユーザーの `~/.ssh/authorized_keys` に登録されている必要があります（鍵ファイルの権限は 600 推奨）
- 対象 OS やモジュールの前提条件（Python・権限・接続方式など）は Ansible 本体の仕様に従います
