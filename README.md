# Playdeck

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/logo-dark.svg">
  <img alt="Playdeck logo" src="public/logo-light.svg" width="420">
</picture>

Ansible のインベントリ管理と Playbook 作成・実行を行うローカル Web アプリです。
ホストを登録し、タスクをフォームで組み立てて（YAML の直接編集も可）、
構文チェック・`--check --diff`・実行までブラウザで行えます。

## 機能

- **ホスト・グループ管理** — SSH / ローカル接続、アドレス・ユーザー・ポート・SSH鍵の設定、接続テスト
- **実行対象** — 全体 / グループ / 個別ホストを選択可能
- **インベントリ** — 内容を `data/inventory.json` に保存し、`data/inventory.yml` を自動生成
- **Playbook** — 一覧・作成・編集・削除。`playbooks/<name>.yml` に保存
- **タスクビルダー** — 左にタスク一覧、右に選択中タスクの詳細。追加・並べ替え・複製・削除
- **組み込み71モジュール対応** — `ansible.builtin.*` の全71モジュールを `ansible-doc` から自動フォーム化（ラベル・説明は英語）
- **タスク詳細設定** — `when` / `loop` / `register` / `become` / `delegate_to` / `run_once` / `tags` / `retries` / `delay` / `until` / `changed_when` / `failed_when` / `no_log` / `ignore_errors`
- **YAML 直接編集** — 生成された YAML をそのまま編集可能
- **検証・実行** — 構文チェック／`--check --diff`／実行／中止、リアルタイムログ、実行履歴
- **sudo 対応** — `become` の切り替えと実行時の sudo パスワード入力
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

開発時は API とフロントを同時に起動:

```bash
npm run dev
# API  http://127.0.0.1:8788
# Web  http://127.0.0.1:5180
```

### systemd サービスとしてインストール

`./install.sh` で依存関係のインストール・Ansible セットアップ・ビルド・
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
systemd の user / system は unit ファイルから自動判定します。

```bash
./update.sh --dry-run   # 実行内容の確認
./update.sh --no-pull   # git pull をスキップして再ビルド
```

`git pull --ff-only` がローカルの変更で失敗する場合は、変更を確認するか `--no-pull` を使ってください。
unit の設定（ポート・ユーザーなど）を変更したい場合は、更新後に `./install.sh` を再実行します。

#### Web 画面からのアップデート

ヘッダー右上の更新アイコンから、ブラウザ上で確認と適用ができます。

- 更新があるとアイコンに緑のドットが付く
- 現在のバージョン・更新件数・コミット一覧を表示し、「更新する」で
  `git pull` → `npm install` → `npm run build` → サービス再起動 を実行
- 再起動を検知するとページが自動でリロードされる

制限:

- ローカルに未コミットの変更がある場合、タスク実行中は更新できません
- Git リポジトリでない場合やリモートに接続できない場合は更新できません
- systemd 経由で動かしている場合のみ自動で再起動されます（`npm start` の場合は手動で再起動）

## 使い方

### ホスト

- 左のグループ一覧で絞り込み、「+ ホストを追加」から登録
- 接続方式は **SSH** か **ローカル**。SSH のときだけアドレス・ユーザー・ポート・秘密鍵の欄を表示
- 各ホストの「接続テスト」で `ansible.builtin.ping` を実行し、結果を下のログに表示
- 起動直後は `local` グループに `localhost`（ローカル接続）が1台登録されています

### Playbook

- Playbookタブを開くと一覧が表示され、行を選ぶと編集画面へ進む
- 「+ 新規Playbook」で作成
- 編集画面は **左にタスク一覧、右に選択中タスクの詳細**
  - 「+ タスクを追加」からモジュールを検索して追加
  - 並べ替え・複製・削除は右の詳細ヘッダーから
  - 「詳細設定」からタスクオプションを設定
  - 下のプレビューに生成 YAML をリアルタイム表示
- **YAMLを直接編集** に切り替えると手動編集可能（ビルダーに戻すと手動編集は破棄）
- **対象** は **すべてのホスト / グループ / 個別ホスト** から選択でき、Playbook の `hosts:` になります
- **sudo で実行する（become）** で Playbook に `become: true` を追加
- 「保存」で `playbooks/<name>.yml` に書き出し

### 検証・実行

- **構文チェック** — `ansible-playbook --syntax-check`
- **チェック実行（--check）** — `ansible-playbook --diff --check` で変更内容を確認
- **実行する** — 確認後に `ansible-playbook --diff` を実行
- sudo パスワードが必要な場合は「sudo パスワード」に入力（実行時のみ一時ファイルに保存し、終了時に削除）
- パスワード未入力で sudo の認証に失敗した場合は、ログを検知して **パスワード入力ダイアログ** が表示される。入力すると同じ操作を再実行する
- 実行ログはリアルタイム表示、中止ボタンあり。履歴をクリックすると過去ログを表示

## データとファイル

- `data/` — インベントリ・Playbook 定義・実行履歴（`inventory.json` / `inventory.yml` / `playbooks.json` / `history.json`）
- `playbooks/` — 保存した Playbook YAML
- `.runs/` — 実行ごとの一時ファイル
- `install.sh` / `update.sh` — systemd のインストール・更新スクリプト

## 注意・制限

- ローカル利用向けです。`HOST=0.0.0.0` などで外部公開しないでください
- ビルダーは `ansible.builtin.*` の71モジュールが対象です。コレクションは手動でインストールし、YAML 直接編集で記述してください
- フォームで表現しきれないオプションは JSON / YAML 入力欄または YAML 直接編集を使ってください
- ロール・ハンドラー・複数 Play・`import_tasks` などは YAML 直接編集で対応します
- ホストは1グループに1台の所属です（複数グループ所属・グループ変数は未対応）
- Playbookの対象に指定されているホスト・グループは削除できません
- `template` を使う場合、テンプレートは `playbooks/` からの相対パスに手動で置いてください
- 対象 OS やモジュールの前提条件（Python・権限・接続方式など）は Ansible 本体の仕様に従います
