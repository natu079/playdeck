# Playdeck

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/logo-dark.svg">
  <img alt="Playdeck logo" src="public/logo-light.svg" width="420">
</picture>

Ansible の「管理画面」ではなく、**インベントリ管理と Playbook 作成支援**に絞った小さな Web アプリです。
DB もユーザー管理もスケジューラもありません。ブラウザでホストを登録し、タスクを並べて
Playbook を作り（YAML の直接編集も可）、構文チェック・`--check --diff`・実行まで行えます。

## できること

- **ホスト・グループ管理** — ホストの追加・編集・削除、グループの追加・削除、接続情報（SSH / ローカル、アドレス、ユーザー、ポート、SSH 鍵）
- **インベントリの書き出し** — 内容は `data/inventory.json` に保存し、Ansible 用の `data/inventory.yml` を自動生成
- **接続テスト** — ホストごとに `ansible.builtin.ping` を実行してログを表示
- **Playbook ビルダー** — モジュールを選んでパラメータをフォーム入力し、タスクを並べ替え・複製・削除して Playbook を作成
- **組み込み71モジュールに対応** — `ansible.builtin.*` の全71モジュールを対象に、`ansible-doc` からパラメータのフォームを自動生成
- **YAML の直接編集** — 生成された YAML をそのまま編集するモードも用意。いつでもビルダーに戻せる
- **詳細設定** — タスクごとに `when` / `loop` / `register` / `become` / `delegate_to` / `run_once` / `tags` / `retries` / `delay` / `until` / `changed_when` / `failed_when` / `no_log` / `ignore_errors` を設定可能
- **保存と実行** — `playbooks/<name>.yml` に保存し、構文チェック・チェック実行・実行・中止・履歴表示
- **sudo 対応** — `become` の切り替えと、実行時の sudo パスワード入力（一時ファイルのみ、履歴には残さない）
- **ライト / ダークテーマ** — ヘッダー右の月／太陽アイコンで切り替え（選択はブラウザに保存。未選択時は OS の設定に追従）

## モジュール対応

### 1. 全71モジュールを自動フォーム化

`ansible.builtin.*` の全71モジュールを、`ansible-doc -j` の情報から自動でフォーム化します。
フォームのラベル・説明・ヘルプは英語（Ansible のドキュメントそのまま）です。

- 組み込み71モジュールすべてが検索対象
- 必須項目を先頭に、主要な項目（`name` / `path` / `state` など）を優先して並べ替え
- `choices` は選択肢に、`bool` はチェックボックス、`int` / `float` は数値入力に変換
- リストはカンマ・改行区切り（JSON 配列も可）、辞書やネストしたオプションは JSON / YAML 入力欄に変換
- 任意項目の既定値は YAML に出力せず、Ansible 側の既定値に任せる
- `command` / `shell` / `script` の `free_form` は `cmd` に統合、`raw` / `meta` は free-form 引数として出力
- フォーム定義は必要に応じて `ansible-doc` から取得し、サーバー側でキャッシュ

### 2. YAML 直接編集

ロール・ハンドラー・`import_tasks`・複数 Play・複雑な制御構文など、ビルダーで表現しきれない Playbook は
「YAMLを直接編集」モードでそのまま書けます。追加コレクションを使いたい場合も、手動でインストールすれば YAML から実行できます。

## セットアップ

必要なもの: Node.js 22.13 以上、Python 3（venv が作れること）

```bash
cd playdeck
npm install

# ansible-core をプロジェクト内の .venv に入れる
npm run setup:ansible

# 本番ビルドして起動
npm run build
npm start
```

`http://127.0.0.1:8788` を開く。

### systemd サービスとしてインストール

`install.sh` を実行すると、依存関係のインストール・Ansible セットアップ・ビルド・
systemd unit の登録・起動までまとめて行います。

```bash
cd playdeck
./install.sh
```

- サービスの実行ユーザーは、スクリプトを実行したユーザー（プロジェクトの所有者）になります
- unit ファイルの設置と `systemctl` 操作にだけ `sudo` を使います（パスワードを聞かれる場合があります）
- 既定では `127.0.0.1:8788` で待ち受けます

インストール後の操作:

```bash
systemctl status playdeck
systemctl restart playdeck
systemctl stop playdeck
systemctl start playdeck
journalctl -u playdeck -f
```

ポート・待ち受けアドレスを変える場合:

```bash
./install.sh --port 9000
./install.sh --host 0.0.0.0   # LAN に公開する場合は注意
```

ユーザーサービスとして入れる場合（sudo 不要、`systemctl --user` で管理）:

```bash
./install.sh --user
systemctl --user status playdeck
journalctl --user -u playdeck -f
# ログアウト後も動かす場合
sudo loginctl enable-linger $(id -un)
```

その他:

```bash
./install.sh --dry-run      # 実行内容の確認（変更しない）
./install.sh --print-unit   # 生成される unit ファイルの確認
./install.sh --uninstall    # 停止・unit 削除
./install.sh --uninstall --user
```

### インストール後の更新

```bash
./update.sh
# または
./install.sh --update
```

以下をまとめて実行します:

1. `git pull --ff-only`（Git リポジトリの場合）
2. `npm install`
3. `npm run build`
4. サービスの再起動（system / user は unit ファイルから自動判定）

オプション:

```bash
./update.sh --dry-run   # 何をするか確認だけ
./update.sh --no-pull   # git pull をスキップして手元のコードで再ビルド
./update.sh --user      # ユーザーサービスを明示して更新
```

- `git pull --ff-only` がローカルの変更で失敗した場合は、変更を確認するか `--no-pull` を使ってください
- unit ファイルの設定（ポート・ユーザーなど）を変えたい場合は、更新後に `./install.sh` を再実行してください

### Web 画面からのアップデート

ヘッダー右上の更新アイコンから、ブラウザ上でアップデートの確認と適用ができます。

- 起動時にリモート（`origin`）の更新を静かに確認し、更新があればボタンに緑のドットが付く
- 更新アイコンをクリックすると、現在のバージョン・更新件数・コミット一覧を表示
- 「更新する」を押すと次の順に実行し、ログをリアルタイム表示
  1. `git pull --ff-only`
  2. `npm install`
  3. `npm run build`
  4. サービスの再起動（systemd 経由の場合。プロセスが終了して systemd が自動再起動するため `sudo` 不要）
- 再起動を検知するとページが自動でリロードされる

制限・注意:

- Git リポジトリでない場合や、リモートに接続できない場合は更新できません
- ローカルに未コミットの変更がある場合は更新を拒否します
- タスク実行中は更新できません
- systemd サービスとして動かしている場合のみ自動で再起動されます。`npm start` で手動起動している場合は、更新後に手動で再起動してください

開発時は 2 つのサーバーを同時に起動:

```bash
npm run dev
# API  http://127.0.0.1:8788
# Web  http://127.0.0.1:5180
```

### システムの Ansible を使う場合

`.venv/bin/ansible-playbook` が無い場合は PATH 上の `ansible-playbook` を使います。
特定のバイナリを使いたい場合は環境変数で指定できます。

```bash
ANSIBLE_PLAYBOOK=/usr/bin/ansible-playbook npm start
```

## 使い方

### 1. ホストを管理する（ホストタブ）

- 左の「グループ」をクリックすると、右のホスト一覧がそのグループで絞り込まれる
- 「+ ホストを追加」からホストを登録。グループ表示中はそのグループが最初から選ばれる
- 接続方式は **SSH（別のマシンに接続）** か **ローカル（このマシン）**。SSH のときだけ接続情報の欄が表示される
- SSH の項目: アドレス（空欄ならホスト名）、ユーザー名、ポート、SSH 秘密鍵のパス（任意）
- ホスト一覧の列は「ホスト / 接続先」「接続方式」「グループ」「操作」。各ホストの「接続テスト」で疎通確認（`ansible.builtin.ping`）を実行し、結果を下のログに表示
- 起動直後は `local` グループに `localhost`（ローカル接続）が 1 台登録されています

### 2. Playbook を作る（Playbookタブ）

- Playbookタブを開くと **Playbook一覧** が表示される。カードをクリックすると編集画面へ進む
- 「+ 新規Playbook」で作成すると、そのまま編集画面が開く
- 編集画面は **左にタスク一覧、右に選択中タスクの詳細** のレイアウト
  - 左のタスク一覧をクリックすると、右の詳細が切り替わる
  - 「+ タスクを追加」から組み込み71モジュールを検索して追加すると、そのタスクが選択されて詳細が開く
    - モジュールをクリックすると、その場でフォーム定義を読み込んでタスクを追加
  - 並べ替え（↑ ↓）・複製・削除は右の詳細ヘッダーから行う
  - 左の「← Playbook一覧」で一覧に戻る（未保存の変更があれば確認あり）
- **ビルダー**: パラメータをフォーム入力。下のプレビューに YAML がリアルタイム表示される
- **詳細設定**: タスク詳細の「詳細設定」を開くと、`when` / `loop` / `register` / `become` / `delegate_to` / `run_once` / `tags` / `retries` / `delay` / `until` / `changed_when` / `failed_when` / `no_log` / `ignore_errors` を設定できる
- **YAMLを直接編集**: 生成された YAML を直接編集する。ビルダーに戻すと手動編集は破棄されるので確認あり
- **対象グループ**: Playbook の `hosts:` に指定するグループ（または `all`）。実行時はヘッダーではなくここで決まる
- **sudo で実行する（become）**: Playbook に `become: true` を追加
- **保存**: `playbooks/<name>.yml` と `data/playbooks.json` に保存

### 3. 検証・実行する

- **構文チェック** — `ansible-playbook --syntax-check`
- **チェック実行（--check）** — `ansible-playbook --diff --check` で変更内容だけ確認
- **実行する** — 確認ダイアログのあと `ansible-playbook --diff` を実行
- sudo パスワードが必要な場合は「sudo パスワード（任意）」に入力（実行時のみ `.runs/<id>/vars.json` に保存し、終了時に削除）
- 実行ログはリアルタイム表示、中止ボタンあり。履歴をクリックすると過去のログを表示

## データとファイル

```
playdeck/
├── index.html            画面
├── src/
│   ├── main.ts           フロントエンド（フレームワークなし）
│   └── style.css         スタイル
├── shared/
│   ├── types.ts          共有の型
│   ├── modules.ts        モジュール定義の型とフィールド既定値
│   └── playbook.ts       入力検証・Playbook YAML 生成（フロントとサーバーで共用）
├── server/
│   ├── index.ts          HTTP サーバー・API・静的配信
│   ├── inventory.ts      ホスト・グループ管理、inventory.yml 生成
│   ├── playbooks.ts      Playbook の保存・検証・ファイル書き出し
│   ├── moduleRegistry.ts ansible-doc による組み込み71モジュールの動的定義
│   ├── ansibleEnv.ts     Ansible 実行環境の解決
│   ├── runner.ts         ansible-playbook 実行・SSE・履歴
│   ├── updater.ts        アップデート確認・適用・SSE
│   ├── paths.ts          パス定義
│   └── errors.ts         入力エラー
├── install.sh            systemd サービスのインストール・更新・削除スクリプト
├── update.sh             インストール後の更新用ラッパー
├── scripts/
│   ├── dev.mjs           開発用の同時起動
│   └── setup-ansible.sh  .venv に ansible-core をセットアップ
├── data/                 実行時に生成（inventory.json / inventory.yml / playbooks.json / history.json）
├── playbooks/            保存した Playbook YAML（実行時に生成・gitignore）
└── .runs/                実行ごとの生成物・一時ファイル（gitignore）
```

### 生成される inventory.yml の例

```yaml
all:
  children:
    local:
      hosts:
        localhost:
          ansible_connection: "local"
    web:
      hosts:
        web1:
          ansible_host: "192.168.1.10"
          ansible_user: "ubuntu"
          ansible_port: 22
          ansible_ssh_private_key_file: "~/.ssh/id_ed25519"
```

ホストは 1 つのグループに属します。SSH はキー認証前提です（鍵パスを指定しない場合は SSH エージェントや既定の鍵を使用）。

## API（参考）

| メソッド | パス | 内容 |
| --- | --- | --- |
| GET | `/api/status` | Ansible の検出状況 |
| GET | `/api/modules` | 利用可能なモジュール一覧（軽量な概要） |
| POST | `/api/modules/batch` | 指定モジュールのフォーム定義を一括取得 |
| GET | `/api/inventory` | インベントリ（グループ・ホスト） |
| POST | `/api/groups` | グループ追加 |
| DELETE | `/api/groups/:name` | グループ削除 |
| POST | `/api/hosts` | ホスト追加 |
| PUT | `/api/hosts/:name` | ホスト更新 |
| DELETE | `/api/hosts/:name` | ホスト削除 |
| GET | `/api/playbooks` | Playbook 一覧 |
| POST | `/api/playbooks` | Playbook 新規作成 |
| GET | `/api/playbooks/:id` | Playbook 取得 |
| PUT | `/api/playbooks/:id` | Playbook 保存（検証・YAML生成・ファイル書き出し） |
| DELETE | `/api/playbooks/:id` | Playbook 削除 |
| POST | `/api/runs` | 実行（`kind`: `ping` / `syntax` / `check` / `apply`） |
| GET | `/api/runs/:id/stream` | 実行ログ（SSE） |
| POST | `/api/runs/:id/cancel` | 実行中止 |
| GET | `/api/history` | 実行履歴一覧 |
| GET | `/api/history/:id` | 実行履歴詳細（ログ含む） |
| GET | `/api/update/check` | アップデート確認（git fetch して比較） |
| GET | `/api/update/status` | アップデートジョブの状態 |
| POST | `/api/update` | アップデート開始 |
| GET | `/api/update/stream` | アップデートログ（SSE） |

## 注意・制限

- ローカル利用向けです。`HOST=0.0.0.0` などで外部公開しないでください
- ビルダーのフォームは `ansible.builtin.*` の組み込み71モジュールをすべて `ansible-doc` から自動生成しています（ラベル・説明は英語）
- コレクションのモジュールはビルダーの対象外です。使いたい場合は手動でコレクションをインストールし、YAML 直接編集で記述してください
- 自由形式の引数や複雑なネスト構造など、フォームで表現しきれないオプションは JSON / YAML 入力欄または YAML 直接編集を使ってください
- ロール・ハンドラー・複数 Play・`import_tasks` などの Playbook 構造はビルダーではなく YAML 直接編集で対応します
- ホストは 1 グループに 1 台の所属です（複数グループ所属やグループ変数は未対応）
- `template` モジュールを使う場合、テンプレートは `playbooks/templates/` など `playbooks/` からの相対パスに置いてください（ファイル管理 UI はありません）
- 対象 OS やモジュールの前提条件（Python・権限・接続方式など）は Ansible 本体の仕様に従います
