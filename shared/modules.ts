import type { ParamValue } from './types.ts';

export type ModuleFieldType = 'text' | 'textarea' | 'select' | 'boolean' | 'number' | 'list' | 'yaml';

export interface ModuleFieldOption {
  value: string;
  label: string;
}

export interface ModuleField {
  name: string;
  label: string;
  type: ModuleFieldType;
  required?: boolean;
  default?: ParamValue | number;
  placeholder?: string;
  help?: string;
  options?: ModuleFieldOption[];
  omitValues?: Array<string | boolean>;
  omitDefault?: boolean;
  allowEmpty?: boolean;
  format?: 'mode' | 'toggle';
  absolute?: boolean;
  rows?: number;
}

export interface ModuleDef {
  name: string;
  label: string;
  description: string;
  category: string;
  icon: string;
  fields: ModuleField[];
}

export interface ModuleSummary {
  name: string;
  label: string;
  description: string;
  category: string;
  icon: string;
  curated: boolean;
}

export const CURATED_MODULES: ModuleDef[] = [
  {
    name: 'ansible.builtin.ping',
    label: '疎通確認',
    description: '対象ホストに接続できるか確認します。',
    category: '基本',
    icon: 'activity',
    fields: [],
  },
  {
    name: 'ansible.builtin.debug',
    label: 'デバッグ表示',
    description: 'メッセージや変数の内容を出力します。',
    category: '基本',
    icon: 'message',
    fields: [
      {
        name: 'msg',
        label: '表示するメッセージ',
        type: 'textarea',
        required: true,
        rows: 2,
        placeholder: '確認: {{ inventory_hostname }}',
      },
    ],
  },
  {
    name: 'ansible.builtin.apt',
    label: 'パッケージ操作 (apt)',
    description: 'apt でパッケージをインストール・削除・最新化します。',
    category: 'パッケージ',
    icon: 'package',
    fields: [
      {
        name: 'name',
        label: 'パッケージ名',
        type: 'list',
        required: true,
        placeholder: 'git, curl',
        help: 'カンマまたはスペース区切りで複数指定できます。',
      },
      {
        name: 'state',
        label: '操作',
        type: 'select',
        default: 'present',
        options: [
          { value: 'present', label: 'インストール済みにする' },
          { value: 'latest', label: '最新に更新する' },
          { value: 'absent', label: '削除する' },
        ],
      },
      {
        name: 'update_cache',
        label: 'パッケージ一覧を更新してから実行',
        type: 'boolean',
        default: true,
        omitValues: [false],
      },
    ],
  },
  {
    name: 'ansible.builtin.systemd',
    label: 'サービス操作 (systemd)',
    description: 'systemd サービスの起動・停止・再起動や自動起動を設定します。',
    category: 'サービス',
    icon: 'refresh',
    fields: [
      {
        name: 'name',
        label: 'サービス名',
        type: 'text',
        required: true,
        placeholder: 'nginx',
      },
      {
        name: 'state',
        label: '状態',
        type: 'select',
        default: 'restarted',
        omitValues: ['nochange'],
        options: [
          { value: 'started', label: '起動する' },
          { value: 'restarted', label: '再起動する' },
          { value: 'stopped', label: '停止する' },
          { value: 'reloaded', label: '設定を再読み込みする' },
          { value: 'nochange', label: '変更しない' },
        ],
      },
      {
        name: 'enabled',
        label: '自動起動',
        type: 'select',
        default: 'nochange',
        omitValues: ['nochange'],
        format: 'toggle',
        options: [
          { value: 'nochange', label: '変更しない' },
          { value: 'yes', label: '有効にする' },
          { value: 'no', label: '無効にする' },
        ],
      },
      {
        name: 'daemon_reload',
        label: '設定を再読み込みする (daemon-reload)',
        type: 'boolean',
        default: false,
        omitValues: [false],
      },
    ],
  },
  {
    name: 'ansible.builtin.file',
    label: 'ファイル／ディレクトリ',
    description: 'ファイルやディレクトリの作成・削除・属性変更を行います。',
    category: 'ファイル',
    icon: 'folder',
    fields: [
      {
        name: 'path',
        label: 'パス',
        type: 'text',
        required: true,
        absolute: true,
        placeholder: '/home/user/app',
        help: '絶対パスで指定してください。',
      },
      {
        name: 'state',
        label: '操作',
        type: 'select',
        default: 'directory',
        options: [
          { value: 'directory', label: 'ディレクトリを作成する' },
          { value: 'touch', label: '空ファイルを作成/更新する' },
          { value: 'file', label: 'ファイル（属性のみ変更）' },
          { value: 'absent', label: '削除する' },
        ],
      },
      {
        name: 'mode',
        label: 'パーミッション（任意）',
        type: 'text',
        format: 'mode',
        placeholder: '755',
      },
      {
        name: 'owner',
        label: '所有者（任意）',
        type: 'text',
        placeholder: 'user',
      },
      {
        name: 'group',
        label: 'グループ（任意）',
        type: 'text',
        placeholder: 'group',
      },
    ],
  },
  {
    name: 'ansible.builtin.copy',
    label: 'ファイルを配置',
    description: 'テキスト内容をファイルとして書き込みます。',
    category: 'ファイル',
    icon: 'file',
    fields: [
      {
        name: 'dest',
        label: '保存先パス',
        type: 'text',
        required: true,
        absolute: true,
        placeholder: '/home/user/app/config.txt',
        help: '絶対パスで指定してください。',
      },
      {
        name: 'content',
        label: 'ファイルの中身',
        type: 'textarea',
        required: true,
        rows: 5,
        placeholder: 'ファイルに書き込む内容',
      },
      {
        name: 'mode',
        label: 'パーミッション（任意）',
        type: 'text',
        format: 'mode',
        placeholder: '644',
      },
      {
        name: 'owner',
        label: '所有者（任意）',
        type: 'text',
        placeholder: 'user',
      },
      {
        name: 'backup',
        label: '変更前にバックアップを作る',
        type: 'boolean',
        default: false,
        omitValues: [false],
      },
    ],
  },
  {
    name: 'ansible.builtin.template',
    label: 'テンプレートを配置',
    description: 'Jinja2 テンプレートを展開して配置します。',
    category: 'ファイル',
    icon: 'edit',
    fields: [
      {
        name: 'src',
        label: 'テンプレートファイル',
        type: 'text',
        required: true,
        placeholder: 'templates/app.conf.j2',
        help: 'playbooks/ からの相対パス（例: templates/app.conf.j2）。',
      },
      {
        name: 'dest',
        label: '保存先パス',
        type: 'text',
        required: true,
        absolute: true,
        placeholder: '/home/user/app/app.conf',
      },
      {
        name: 'mode',
        label: 'パーミッション（任意）',
        type: 'text',
        format: 'mode',
        placeholder: '644',
      },
      {
        name: 'owner',
        label: '所有者（任意）',
        type: 'text',
        placeholder: 'user',
      },
    ],
  },
  {
    name: 'ansible.builtin.lineinfile',
    label: '1行を追記／置換',
    description: 'ファイルに1行を追加、または正規表現に一致する行を置き換えます。',
    category: 'ファイル',
    icon: 'edit',
    fields: [
      {
        name: 'path',
        label: '対象ファイル',
        type: 'text',
        required: true,
        absolute: true,
        placeholder: '/home/user/.bashrc',
        help: '絶対パスで指定してください。',
      },
      {
        name: 'line',
        label: '追加・置換する行',
        type: 'textarea',
        required: true,
        rows: 2,
        placeholder: 'export EDITOR=vim',
      },
      {
        name: 'regexp',
        label: '置換対象の正規表現（任意）',
        type: 'text',
        placeholder: '^export EDITOR=',
        help: '一致する行があれば置き換えます。空欄なら追記のみ。',
      },
      {
        name: 'state',
        label: '操作',
        type: 'select',
        default: 'present',
        options: [
          { value: 'present', label: '追加・置換する' },
          { value: 'absent', label: '一致する行を削除する' },
        ],
      },
      {
        name: 'create',
        label: 'ファイルが無ければ作る',
        type: 'boolean',
        default: true,
      },
      {
        name: 'backup',
        label: '変更前にバックアップを作る',
        type: 'boolean',
        default: false,
        omitValues: [false],
      },
    ],
  },
  {
    name: 'ansible.builtin.get_url',
    label: 'URLからダウンロード',
    description: 'URL のファイルを保存先にダウンロードします。',
    category: 'ファイル',
    icon: 'download',
    fields: [
      {
        name: 'url',
        label: 'URL',
        type: 'text',
        required: true,
        placeholder: 'https://example.com/file.tar.gz',
        help: 'http:// または https:// で始まる URL。',
      },
      {
        name: 'dest',
        label: '保存先パス',
        type: 'text',
        required: true,
        absolute: true,
        placeholder: '/home/user/downloads/file.tar.gz',
        help: '親ディレクトリは先に作っておいてください。',
      },
      {
        name: 'mode',
        label: 'パーミッション（任意）',
        type: 'text',
        format: 'mode',
        placeholder: '644',
      },
    ],
  },
  {
    name: 'ansible.builtin.git',
    label: 'Gitリポジトリを取得',
    description: 'リポジトリをクローン、または更新します。',
    category: 'ファイル',
    icon: 'git',
    fields: [
      {
        name: 'repo',
        label: 'リポジトリURL',
        type: 'text',
        required: true,
        placeholder: 'https://github.com/example/repo.git',
      },
      {
        name: 'dest',
        label: '保存先パス',
        type: 'text',
        required: true,
        absolute: true,
        placeholder: '/home/user/app',
      },
      {
        name: 'version',
        label: 'ブランチ・タグ・コミット（任意）',
        type: 'text',
        placeholder: 'main',
      },
      {
        name: 'depth',
        label: '取得履歴の深さ（任意）',
        type: 'number',
        placeholder: '1',
        help: '浅いクローンにしたい場合に指定します。',
      },
      {
        name: 'update',
        label: '既存リポジトリを更新する',
        type: 'boolean',
        default: true,
        omitValues: [true],
      },
    ],
  },
  {
    name: 'ansible.builtin.user',
    label: 'ユーザー',
    description: 'ローカルユーザーを作成・変更・削除します。',
    category: 'ユーザー・グループ',
    icon: 'user',
    fields: [
      {
        name: 'name',
        label: 'ユーザー名',
        type: 'text',
        required: true,
        placeholder: 'deploy',
      },
      {
        name: 'state',
        label: '操作',
        type: 'select',
        default: 'present',
        options: [
          { value: 'present', label: '作成する' },
          { value: 'absent', label: '削除する' },
        ],
      },
      {
        name: 'shell',
        label: 'ログインシェル（任意）',
        type: 'text',
        placeholder: '/bin/bash',
      },
      {
        name: 'groups',
        label: '追加グループ（任意）',
        type: 'list',
        placeholder: 'sudo, docker',
        help: 'カンマまたはスペース区切り。',
      },
      {
        name: 'append',
        label: '既存のグループに追加する',
        type: 'boolean',
        default: false,
        omitValues: [false],
      },
      {
        name: 'create_home',
        label: 'ホームディレクトリを作る',
        type: 'boolean',
        default: true,
        omitValues: [true],
      },
      {
        name: 'system',
        label: 'システムユーザーとして作成する',
        type: 'boolean',
        default: false,
        omitValues: [false],
      },
    ],
  },
  {
    name: 'ansible.builtin.group',
    label: 'グループ',
    description: 'ローカルグループを作成・削除します。',
    category: 'ユーザー・グループ',
    icon: 'users',
    fields: [
      {
        name: 'name',
        label: 'グループ名',
        type: 'text',
        required: true,
        placeholder: 'deploy',
      },
      {
        name: 'state',
        label: '操作',
        type: 'select',
        default: 'present',
        options: [
          { value: 'present', label: '作成する' },
          { value: 'absent', label: '削除する' },
        ],
      },
      {
        name: 'gid',
        label: 'GID（任意）',
        type: 'number',
        placeholder: '1500',
      },
    ],
  },
  {
    name: 'ansible.builtin.command',
    label: 'コマンドを実行',
    description: 'シェルを介さずにコマンドを実行します。',
    category: 'コマンド',
    icon: 'terminal',
    fields: [
      {
        name: 'cmd',
        label: 'コマンド',
        type: 'textarea',
        required: true,
        rows: 3,
        placeholder: 'apt-get update',
        help: 'シェルを介さずに実行します。パイプやリダイレクトは使えません。',
      },
      {
        name: 'chdir',
        label: '作業ディレクトリ（任意）',
        type: 'text',
        absolute: true,
        placeholder: '/home/user/app',
      },
      {
        name: 'creates',
        label: 'このファイルがあれば実行しない（任意）',
        type: 'text',
        placeholder: '/tmp/done',
      },
    ],
  },
  {
    name: 'ansible.builtin.shell',
    label: 'シェルコマンドを実行',
    description: 'シェル経由でコマンドを実行します。',
    category: 'コマンド',
    icon: 'terminal',
    fields: [
      {
        name: 'cmd',
        label: 'コマンド',
        type: 'textarea',
        required: true,
        rows: 3,
        placeholder: 'echo "hello" >> /tmp/hello.txt',
        help: 'シェル経由なので、パイプやリダイレクトも使えます。',
      },
      {
        name: 'chdir',
        label: '作業ディレクトリ（任意）',
        type: 'text',
        absolute: true,
        placeholder: '/home/user/app',
      },
    ],
  },
  {
    name: 'ansible.builtin.cron',
    label: 'cron を登録',
    description: '定期実行ジョブを登録・削除します。',
    category: 'スケジュール',
    icon: 'clock',
    fields: [
      {
        name: 'name',
        label: 'ジョブ名',
        type: 'text',
        required: true,
        placeholder: 'backup',
      },
      {
        name: 'minute',
        label: '分',
        type: 'text',
        required: true,
        default: '*',
        placeholder: '0',
        help: '例: 0（毎時0分）、*/5（5分ごと）',
      },
      {
        name: 'hour',
        label: '時',
        type: 'text',
        required: true,
        default: '*',
        placeholder: '3',
      },
      {
        name: 'day',
        label: '日',
        type: 'text',
        required: true,
        default: '*',
        placeholder: '*',
      },
      {
        name: 'month',
        label: '月',
        type: 'text',
        required: true,
        default: '*',
        placeholder: '*',
      },
      {
        name: 'weekday',
        label: '曜日',
        type: 'text',
        required: true,
        default: '*',
        placeholder: '*',
      },
      {
        name: 'job',
        label: '実行するコマンド',
        type: 'text',
        required: true,
        placeholder: '/home/user/backup.sh',
      },
      {
        name: 'user',
        label: '実行ユーザー（任意）',
        type: 'text',
        placeholder: 'root',
        help: '空欄なら実行時のユーザーになります。',
      },
      {
        name: 'state',
        label: '操作',
        type: 'select',
        default: 'present',
        options: [
          { value: 'present', label: '登録する' },
          { value: 'absent', label: '削除する' },
        ],
      },
    ],
  },
  {
    name: 'ansible.builtin.hostname',
    label: 'ホスト名を設定',
    description: 'ホスト名（hostname）を設定します。',
    category: 'システム',
    icon: 'host',
    fields: [
      {
        name: 'name',
        label: 'ホスト名',
        type: 'text',
        required: true,
        placeholder: 'web-01',
      },
    ],
  },
  {
    name: 'ansible.builtin.reboot',
    label: '再起動',
    description: 'ホストを再起動して復帰を待ちます。',
    category: 'システム',
    icon: 'power',
    fields: [
      {
        name: 'msg',
        label: 'メッセージ（任意）',
        type: 'text',
        placeholder: 'Reboot by Ansible',
      },
      {
        name: 'reboot_timeout',
        label: '復帰待ちタイムアウト秒（任意）',
        type: 'number',
        placeholder: '600',
      },
    ],
  },
];

export const CURATED_MODULE_MAP: ReadonlyMap<string, ModuleDef> = new Map(
  CURATED_MODULES.map((mod) => [mod.name, mod]),
);

export function findCuratedModule(name: string): ModuleDef | undefined {
  return CURATED_MODULE_MAP.get(name);
}

export function fieldDefault(field: ModuleField): ParamValue {
  if (field.type === 'boolean') return field.default === true;
  if (field.type === 'select') {
    if (typeof field.default === 'string') return field.default;
    if (field.required && field.options && field.options.length > 0) {
      return field.options[0].value;
    }
    return '';
  }
  if (typeof field.default === 'string') return field.default;
  if (typeof field.default === 'number') return String(field.default);
  return '';
}
