import './style.css';
import type { ModuleDef, ModuleField, ModuleSummary } from '../shared/modules.ts';
import {
  createTask,
  generatePlaybookYaml,
  getFieldValue,
  isValidPlaybookName,
  validateTask,
} from '../shared/playbook.ts';
import type {
  HistorySummary,
  Inventory,
  InventoryHost,
  Playbook,
  PlaybookInput,
  PlaybookMode,
  PlaybookSummary,
  PlaybookTask,
  RunKind,
  RunLogChunk,
  RunRecord,
  RunStatus,
  StatusResponse,
  UpdateCheck,
  UpdateDoneEvent,
  UpdateJobState,
  UpdateJobSummary,
} from '../shared/types.ts';

// ---------------------------------------------------------------- helpers

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`要素が見つかりません: #${id}`);
  return node as T;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const ICONS: Record<string, string> = {
  activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  package:
    '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
  refresh:
    '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
  folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  download:
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  git: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><line x1="6" y1="9" x2="6" y2="21"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  users:
    '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  host: '<rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
  power: '<path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/>',
};

function iconSvg(name: string): string {
  const paths = ICONS[name] ?? ICONS.terminal;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

const STATUS_LABELS: Record<string, string> = {
  success: '成功',
  failed: '失敗',
  cancelled: '中止',
  error: 'エラー',
};

const KIND_LABELS: Record<RunKind, string> = {
  syntax: '構文',
  check: 'チェック',
  apply: '実行',
  ping: '接続テスト',
};

const RUN_TITLES: Record<'syntax' | 'check' | 'apply', string> = {
  syntax: '構文チェック',
  check: 'チェック実行',
  apply: '実行',
};

const EMPTY_PING = 'ホストの「接続テスト」を押すと、ここに結果が表示されます。';
const EMPTY_CONSOLE = '構文チェックや実行の結果がここに表示されます。';

// ---------------------------------------------------------------- elements

const els = {
  ansibleStatus: byId('ansible-status'),
  themeToggle: byId<HTMLButtonElement>('theme-toggle'),
  setupWarning: byId('setup-warning'),
  tabHosts: byId<HTMLButtonElement>('tab-hosts'),
  tabPlaybooks: byId<HTMLButtonElement>('tab-playbooks'),
  viewHosts: byId('view-hosts'),
  viewPlaybooks: byId('view-playbooks'),

  addHostBtn: byId<HTMLButtonElement>('add-host-btn'),
  groupTotal: byId('group-total'),
  groupList: byId('group-list'),
  groupForm: byId<HTMLFormElement>('group-form'),
  groupName: byId<HTMLInputElement>('group-name'),
  groupError: byId('group-error'),
  hostsTitle: byId('hosts-title'),
  hostsCount: byId('hosts-count'),
  hostList: byId('host-list'),

  pingTitle: byId('ping-title'),
  pingBadge: byId('ping-badge'),
  pingCancel: byId<HTMLButtonElement>('ping-cancel'),
  pingOutput: byId('ping-output'),

  pbListScreen: byId('pb-list-screen'),
  pbEditorScreen: byId('pb-editor-screen'),
  newPlaybookBtn: byId<HTMLButtonElement>('new-playbook-btn'),
  playbookList: byId('playbook-list'),
  pbEmpty: byId('pb-empty'),
  pbListHead: byId('pb-list-head'),
  emptyNewBtn: byId<HTMLButtonElement>('empty-new-btn'),
  pbBackBtn: byId<HTMLButtonElement>('pb-back-btn'),
  pbCrumbName: byId('pb-crumb-name'),

  pbName: byId<HTMLInputElement>('pb-name'),
  pbFileName: byId('pb-file-name'),
  pbSaveState: byId('pb-save-state'),
  pbSaveBtn: byId<HTMLButtonElement>('pb-save-btn'),
  pbDeleteBtn: byId<HTMLButtonElement>('pb-delete-btn'),
  pbTarget: byId<HTMLSelectElement>('pb-target'),
  pbBecome: byId<HTMLInputElement>('pb-become'),
  modeBuilderBtn: byId<HTMLButtonElement>('mode-builder-btn'),
  modeYamlBtn: byId<HTMLButtonElement>('mode-yaml-btn'),

  builderPane: byId('builder-pane'),
  addTaskBtn: byId<HTMLButtonElement>('add-task-btn'),
  builderHint: byId('builder-hint'),
  builderWarnings: byId('builder-warnings'),
  taskList: byId('task-list'),
  taskDetail: byId('task-detail'),

  yamlPane: byId('yaml-pane'),
  yamlWarnings: byId('yaml-warnings'),
  yamlEditor: byId<HTMLTextAreaElement>('yaml-editor'),

  runTargetLabel: byId('run-target-label'),
  runPassword: byId<HTMLInputElement>('run-password'),
  syntaxBtn: byId<HTMLButtonElement>('syntax-btn'),
  checkBtn: byId<HTMLButtonElement>('check-btn'),
  applyBtn: byId<HTMLButtonElement>('apply-btn'),
  pbError: byId('pb-error'),

  pbBottomGrid: byId('pb-bottom-grid'),
  previewCard: byId('preview-card'),
  previewWarnings: byId('preview-warnings'),
  yamlPreview: byId('yaml-preview'),
  consoleTitle: byId('console-title'),
  consoleBadge: byId('console-badge'),
  runCancelBtn: byId<HTMLButtonElement>('run-cancel-btn'),
  consoleOutput: byId('console-output'),
  historyList: byId('history-list'),

  hostDialog: byId<HTMLDialogElement>('host-dialog'),
  hostForm: byId<HTMLFormElement>('host-form'),
  hostDialogTitle: byId('host-dialog-title'),
  hostCancelX: byId<HTMLButtonElement>('host-cancel-x'),
  hostName: byId<HTMLInputElement>('host-name'),
  hostGroup: byId<HTMLSelectElement>('host-group'),
  hostConnection: byId<HTMLSelectElement>('host-connection'),
  hostAddress: byId<HTMLInputElement>('host-address'),
  hostUser: byId<HTMLInputElement>('host-user'),
  hostPort: byId<HTMLInputElement>('host-port'),
  hostKeyfile: byId<HTMLInputElement>('host-keyfile'),
  localHint: byId('local-hint'),
  hostError: byId('host-error'),
  hostCancelBtn: byId<HTMLButtonElement>('host-cancel-btn'),
  hostSaveBtn: byId<HTMLButtonElement>('host-save-btn'),

  moduleDialog: byId<HTMLDialogElement>('module-dialog'),
  moduleCloseBtn: byId<HTMLButtonElement>('module-close-btn'),
  moduleSearch: byId<HTMLInputElement>('module-search'),
  moduleList: byId('module-list'),

  toast: byId('toast'),

  updateBtn: byId<HTMLButtonElement>('update-btn'),
  updateDialog: byId<HTMLDialogElement>('update-dialog'),
  updateCloseX: byId<HTMLButtonElement>('update-close-x'),
  updateCloseBtn: byId<HTMLButtonElement>('update-close-btn'),
  updateRecheckBtn: byId<HTMLButtonElement>('update-recheck-btn'),
  updateApplyBtn: byId<HTMLButtonElement>('update-apply-btn'),
  updateCurrent: byId('update-current'),
  updateStatus: byId('update-status'),
  updateCommits: byId('update-commits'),
  updateMessage: byId('update-message'),
  updateProgressWrap: byId('update-progress-wrap'),
  updateStep: byId('update-step'),
  updateBadge: byId('update-badge'),
  updateLog: byId('update-log'),

  sudoDialog: byId<HTMLDialogElement>('sudo-dialog'),
  sudoForm: byId<HTMLFormElement>('sudo-form'),
  sudoCloseX: byId<HTMLButtonElement>('sudo-close-x'),
  sudoCancelBtn: byId<HTMLButtonElement>('sudo-cancel-btn'),
  sudoPassword: byId<HTMLInputElement>('sudo-password'),
  sudoError: byId('sudo-error'),
};

const hostSshFields = Array.from(document.querySelectorAll<HTMLElement>('#host-form .ssh-only'));

// ---------------------------------------------------------------- state

let inventory: Inventory = { groups: [], hosts: [] };
let playbooks: PlaybookSummary[] = [];
let activePlaybook: Playbook | null = null;
let savedSnapshot = '';
let pbScreen: 'list' | 'editor' = 'list';
let selectedTaskId: string | null = null;
let selectedGroup = '__all__';
let editingHostName: string | null = null;

let pingRunning = false;
let pingRunId: string | null = null;
let pingToken: object | null = null;
let pingLogText = '';

let runRunning = false;
let runId: string | null = null;
let runToken: object | null = null;
let runLogText = '';

let history: HistorySummary[] = [];
let toastTimer: number | undefined;

let moduleCatalog: ModuleSummary[] = [];
const moduleDefs = new Map<string, ModuleDef>();

// ---------------------------------------------------------------- modules

function getKnownModule(name: string): ModuleDef | undefined {
  return moduleDefs.get(name);
}

function synthesizeModuleDef(task: PlaybookTask): ModuleDef {
  const fields: ModuleField[] = [];
  for (const [key, value] of Object.entries(task.params)) {
    if (typeof value === 'boolean') {
      fields.push({ name: key, label: key, type: 'boolean', default: false });
    } else if (typeof value === 'string' && value.includes('\n')) {
      fields.push({ name: key, label: key, type: 'textarea', rows: 3 });
    } else {
      fields.push({ name: key, label: key, type: 'text' });
    }
  }
  const short = task.module.split('.').pop() ?? task.module;
  return {
    name: task.module,
    label: short,
    description: 'モジュール定義を取得できませんでした（未インストールのコレクションの可能性があります）',
    category: '未取得',
    icon: 'terminal',
    fields,
  };
}

function moduleForTask(task: PlaybookTask): ModuleDef {
  return getKnownModule(task.module) ?? synthesizeModuleDef(task);
}

function lookupForPlaybook(playbook: Playbook): (name: string) => ModuleDef | undefined {
  const fallback = new Map<string, ModuleDef>();
  for (const task of playbook.tasks) {
    if (getKnownModule(task.module)) continue;
    fallback.set(task.module, synthesizeModuleDef(task));
  }
  return (name) => getKnownModule(name) ?? fallback.get(name);
}

async function ensureModuleDefs(names: string[]): Promise<void> {
  const missing = [...new Set(names)].filter((name) => name && !getKnownModule(name));
  if (missing.length === 0) return;
  try {
    const data = await api<{ modules: Record<string, ModuleDef> }>(
      '/api/modules/batch',
      jsonRequest('POST', { names: missing }),
    );
    for (const [name, def] of Object.entries(data.modules ?? {})) {
      if (def && typeof def === 'object' && Array.isArray(def.fields)) {
        moduleDefs.set(name, def);
      }
    }
  } catch (error) {
    console.error(error);
  }
}

// ---------------------------------------------------------------- theme

const THEME_KEY = 'playdeck-theme';
type ThemeName = 'light' | 'dark';

function currentTheme(): ThemeName {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

function applyTheme(theme: ThemeName): void {
  document.documentElement.setAttribute('data-theme', theme);
  const label = theme === 'dark' ? 'ライトモードに切り替える' : 'ダークモードに切り替える';
  els.themeToggle.setAttribute('aria-label', label);
  els.themeToggle.title = label;
}

function toggleTheme(): void {
  const next: ThemeName = currentTheme() === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // 保存できない環境では無視
  }
}

function initTheme(): void {
  applyTheme(currentTheme());
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener('change', (event) => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'dark' || saved === 'light') return;
    } catch {
      // 無視
    }
    applyTheme(event.matches ? 'dark' : 'light');
  });
}

// ---------------------------------------------------------------- shared UI

function showToast(message: string, kind: 'ok' | 'error' = 'ok'): void {
  els.toast.textContent = message;
  els.toast.className = `toast ${kind}`;
  els.toast.hidden = false;
  if (toastTimer !== undefined) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    els.toast.hidden = true;
  }, 3200);
}

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // レスポンスが JSON でない
  }
  if (!response.ok) {
    let message = `リクエストに失敗しました (${response.status})`;
    if (data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string') {
      message = (data as { error: string }).error;
    }
    throw new Error(message);
  }
  return data as T;
}

function jsonRequest(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function setBadge(element: HTMLElement, kind: string, label: string): void {
  element.hidden = label === '';
  element.className = `run-badge ${kind}`.trim();
  element.textContent = label;
}

function badgeLabel(status: RunStatus, durationMs: number): string {
  return `${STATUS_LABELS[status] ?? status}・${formatDuration(durationMs)}`;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}秒`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes}分${rest}秒`;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('ja-JP', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function highlightYaml(yaml: string): string {
  return yaml
    .split('\n')
    .map((line) => {
      const escaped = escapeHtml(line);
      if (escaped.trim() === '---') return `<span class="y-comment">${escaped}</span>`;

      const comment = escaped.match(/^(\s*)(#.*)$/);
      if (comment) return `${comment[1]}<span class="y-comment">${comment[2]}</span>`;

      const pair = escaped.match(/^(\s*)(- )?([A-Za-z0-9_.-]+):(.*)$/);
      if (pair) {
        const [, indent, dash, key, rest] = pair;
        return `${indent}${dash ? '<span class="y-dash">- </span>' : ''}<span class="y-key">${key}</span>:${rest}`;
      }

      const listItem = escaped.match(/^(\s*)(- )(.*)$/);
      if (listItem) return `${listItem[1]}<span class="y-dash">- </span>${listItem[3]}`;
      return escaped;
    })
    .join('\n');
}

function renderLog(container: HTMLElement, text: string, emptyMessage: string): void {
  if (!text) {
    container.innerHTML = `<span class="console-empty">${escapeHtml(emptyMessage)}</span>`;
    return;
  }

  const html = text
    .split('\n')
    .map((line) => {
      let cls = '';
      if (/^ok:/.test(line) || /^ok=\d+/.test(line)) cls = 'log-ok';
      else if (/^changed:/.test(line)) cls = 'log-changed';
      else if (/^(fatal|failed):/.test(line)) cls = 'log-fail';
      else if (/^skipping:/.test(line) || line.includes('...ignoring')) cls = 'log-skip';
      else if (/^PLAY RECAP|^TASK \[|^PLAY \[/.test(line)) cls = 'log-head';
      else if (/^ansible-playbook\[|^ansible\[|^localhost\s+:/.test(line)) cls = 'log-recap';
      else if (/^(ERROR!|\[ERROR\])/.test(line)) cls = 'log-fail';
      else if (/^\+\+\+|^--- /.test(line)) cls = 'log-skip';
      else if (/^\+/.test(line)) cls = 'log-add';
      else if (/^-/.test(line)) cls = 'log-del';

      const escaped = escapeHtml(line);
      return cls ? `<span class="${cls}">${escaped}</span>` : escaped;
    })
    .join('\n');

  container.innerHTML = html;
  container.scrollTop = container.scrollHeight;
}

function openRunStream(
  runIdValue: string,
  handlers: {
    onLine: (chunk: RunLogChunk) => void;
    onDone: (info: { status: RunStatus; exitCode: number | null; durationMs: number }) => void;
    onError: () => void;
  },
): void {
  const source = new EventSource(`/api/runs/${encodeURIComponent(runIdValue)}/stream`);
  source.addEventListener('line', (event) => {
    const chunk = JSON.parse((event as MessageEvent<string>).data) as RunLogChunk;
    handlers.onLine(chunk);
  });
  source.addEventListener('done', (event) => {
    const info = JSON.parse((event as MessageEvent<string>).data) as {
      status: RunStatus;
      exitCode: number | null;
      durationMs: number;
    };
    source.close();
    handlers.onDone(info);
  });
  source.onerror = () => {
    if (source.readyState === EventSource.CLOSED) {
      source.close();
      handlers.onError();
    }
  };
}

function renderStatus(status: StatusResponse): void {
  const ansible = status.ansible;
  if (ansible.available) {
    els.ansibleStatus.className = 'status-pill ok';
    els.ansibleStatus.textContent = ansible.version ? `Ansible core ${ansible.version}` : 'Ansible 準備OK';
    els.ansibleStatus.title = ansible.binary;
    els.setupWarning.hidden = true;
  } else {
    els.ansibleStatus.className = 'status-pill ng';
    els.ansibleStatus.textContent = 'Ansible 未検出';
    els.ansibleStatus.title = ansible.binary;
    els.setupWarning.hidden = false;
    els.setupWarning.innerHTML =
      'ansible-playbook が見つかりません。プロジェクトのフォルダで <code>bash scripts/setup-ansible.sh</code> を実行してから、サーバーを再起動してください。';
  }
}

function switchTab(tab: 'hosts' | 'playbooks'): void {
  els.tabHosts.classList.toggle('active', tab === 'hosts');
  els.tabPlaybooks.classList.toggle('active', tab === 'playbooks');
  els.viewHosts.hidden = tab !== 'hosts';
  els.viewPlaybooks.hidden = tab !== 'playbooks';
}

// ---------------------------------------------------------------- inventory

function renderInventory(): void {
  renderGroups();
  renderHosts();
  renderPlaybookTargetOptions();
  updateRunTargetLabel();
}

function renderGroups(): void {
  els.groupTotal.textContent = `${inventory.groups.length} グループ`;
  const rows: string[] = [];
  rows.push(`<div class="group-row${selectedGroup === '__all__' ? ' active' : ''}">
    <button type="button" class="group-select" data-select-group="__all__">
      <span class="group-name">すべてのホスト</span>
      <span class="group-count">${inventory.hosts.length}</span>
    </button>
  </div>`);

  for (const group of inventory.groups) {
    const count = inventory.hosts.filter((host) => host.group === group.name).length;
    const canDelete = count === 0 && inventory.groups.length > 1;
    const reason =
      count > 0
        ? 'ホストが属しているグループは削除できません'
        : inventory.groups.length <= 1
          ? '最後のグループは削除できません'
          : 'グループを削除';
    rows.push(`<div class="group-row${selectedGroup === group.name ? ' active' : ''}">
      <button type="button" class="group-select" data-select-group="${escapeHtml(group.name)}">
        <span class="group-name">${escapeHtml(group.name)}</span>
        <span class="group-count">${count}</span>
      </button>
      <button type="button" class="group-del" data-delete-group="${escapeHtml(group.name)}" title="${escapeHtml(reason)}" aria-label="${escapeHtml(group.name)} を削除" ${canDelete ? '' : 'disabled'}>×</button>
    </div>`);
  }
  els.groupList.innerHTML = rows.join('');
}

function renderHosts(): void {
  const filtered =
    selectedGroup === '__all__'
      ? inventory.hosts
      : inventory.hosts.filter((host) => host.group === selectedGroup);
  els.hostsTitle.textContent = selectedGroup === '__all__' ? 'すべてのホスト' : `グループ: ${selectedGroup}`;
  els.hostsCount.textContent = `${filtered.length} 台`;

  if (inventory.hosts.length === 0) {
    els.hostList.innerHTML = `<div class="empty-state">
      <p>ホストがまだありません。</p>
      <button type="button" class="btn primary small" data-empty-add-host>+ ホストを追加</button>
    </div>`;
    return;
  }
  if (filtered.length === 0) {
    els.hostList.innerHTML = `<div class="empty-state">
      <p>グループ「${escapeHtml(selectedGroup)}」にホストはありません。</p>
      <button type="button" class="btn primary small" data-empty-add-host data-preset-group="${escapeHtml(selectedGroup)}">+ このグループにホストを追加</button>
    </div>`;
    return;
  }

  els.hostList.innerHTML = filtered
    .map((host) => {
      const detail =
        host.connection === 'local'
          ? 'localhost（このマシン）'
          : `${host.user ? `${host.user}@` : ''}${host.address || host.name}${host.port ? `:${host.port}` : ''}`;
      const keyInfo =
        host.connection === 'ssh' && host.keyFile
          ? `<span class="host-key" title="SSH秘密鍵">鍵: ${escapeHtml(host.keyFile)}</span>`
          : '';
      return `<div class="host-row">
        <div class="host-main">
          <div class="host-name">${escapeHtml(host.name)}</div>
          <div class="host-sub"><span>${escapeHtml(detail)}</span>${keyInfo}</div>
        </div>
        <span class="conn-badge ${host.connection}">${host.connection === 'local' ? 'ローカル' : 'SSH'}</span>
        <span class="group-badge">${escapeHtml(host.group)}</span>
        <div class="host-actions">
          <button type="button" class="btn tiny secondary" data-host-action="ping" data-host-name="${escapeHtml(host.name)}" ${pingRunning ? 'disabled' : ''}>接続テスト</button>
          <button type="button" class="btn tiny secondary" data-host-action="edit" data-host-name="${escapeHtml(host.name)}">編集</button>
          <button type="button" class="btn tiny danger-ghost" data-host-action="delete" data-host-name="${escapeHtml(host.name)}">削除</button>
        </div>
      </div>`;
    })
    .join('');
}

function showGroupError(message: string): void {
  els.groupError.textContent = message;
  els.groupError.hidden = false;
}

function hideGroupError(): void {
  els.groupError.hidden = true;
  els.groupError.textContent = '';
}

function showHostError(message: string): void {
  els.hostError.textContent = message;
  els.hostError.hidden = false;
}

function hideHostError(): void {
  els.hostError.hidden = true;
  els.hostError.textContent = '';
}

function syncHostDialogConnection(): void {
  const local = els.hostConnection.value === 'local';
  for (const field of hostSshFields) field.hidden = local;
  els.localHint.hidden = !local;
}

function openHostDialog(host?: InventoryHost, presetGroup?: string): void {
  editingHostName = host?.name ?? null;
  els.hostDialogTitle.textContent = host ? 'ホストを編集' : 'ホストを追加';
  hideHostError();

  els.hostGroup.innerHTML = inventory.groups
    .map((group) => `<option value="${escapeHtml(group.name)}">${escapeHtml(group.name)}</option>`)
    .join('');

  const groupNames = inventory.groups.map((group) => group.name);
  const selectedGroupName =
    host?.group ?? (presetGroup && groupNames.includes(presetGroup) ? presetGroup : groupNames[0] ?? '');

  els.hostName.value = host?.name ?? '';
  els.hostGroup.value = selectedGroupName;
  els.hostConnection.value = host?.connection ?? 'ssh';
  els.hostAddress.value = host && host.address && host.address !== host.name ? host.address : '';
  els.hostUser.value = host?.user ?? '';
  els.hostPort.value = host?.port ? String(host.port) : '';
  els.hostKeyfile.value = host?.keyFile ?? '';

  syncHostDialogConnection();
  els.hostDialog.showModal();
  els.hostName.focus();
}

async function startPing(hostName: string): Promise<void> {
  if (pingRunning) {
    showToast('接続テストが実行中です', 'error');
    return;
  }

  pingRunning = true;
  pingLogText = '';
  pingRunId = null;
  const token = {};
  pingToken = token;

  els.pingTitle.textContent = `接続テスト: ${hostName}`;
  renderLog(els.pingOutput, '', '接続テストを開始しています…');
  setBadge(els.pingBadge, 'running', '実行中…');
  els.pingCancel.hidden = false;
  els.pingCancel.disabled = false;
  renderHosts();

  try {
    const { id } = await api<{ id: string }>('/api/runs', jsonRequest('POST', { kind: 'ping', hostName }));
    pingRunId = id;
    openRunStream(id, {
      onLine: (chunk) => {
        if (pingToken !== token) return;
        pingLogText += chunk.text;
        renderLog(els.pingOutput, pingLogText, EMPTY_PING);
      },
      onDone: (info) => {
        if (pingToken !== token) return;
        pingToken = null;
        pingRunId = null;
        pingRunning = false;
        setBadge(els.pingBadge, info.status, badgeLabel(info.status, info.durationMs));
        els.pingCancel.hidden = true;
        renderHosts();
        void loadHistory();
      },
      onError: () => {
        if (pingToken !== token) return;
        pingToken = null;
        pingRunId = null;
        pingRunning = false;
        setBadge(els.pingBadge, 'error', '接続が切れました');
        els.pingCancel.hidden = true;
        renderHosts();
      },
    });
  } catch (error) {
    pingToken = null;
    pingRunning = false;
    pingRunId = null;
    els.pingCancel.hidden = true;
    setBadge(els.pingBadge, 'failed', '開始に失敗');
    renderLog(els.pingOutput, `${errorMessage(error)}\n`, EMPTY_PING);
    renderHosts();
    showToast(errorMessage(error), 'error');
  }
}

async function cancelPing(): Promise<void> {
  if (!pingRunId) return;
  els.pingCancel.disabled = true;
  try {
    await api(`/api/runs/${encodeURIComponent(pingRunId)}/cancel`, { method: 'POST' });
  } catch {
    // すでに終了
  }
  window.setTimeout(() => {
    els.pingCancel.disabled = false;
  }, 600);
}

// ---------------------------------------------------------------- playbooks

function snapshotPlaybook(playbook: Playbook): string {
  return JSON.stringify({
    name: playbook.name,
    target: playbook.target,
    become: playbook.become,
    mode: playbook.mode,
    tasks: playbook.tasks,
    yaml: playbook.mode === 'yaml' ? playbook.yaml : '',
  });
}

function isDirty(): boolean {
  return activePlaybook !== null && snapshotPlaybook(activePlaybook) !== savedSnapshot;
}

function confirmDiscardChanges(): boolean {
  if (!isDirty()) return true;
  return window.confirm('未保存の変更があります。破棄して移動しますか？');
}

function refreshDirtyUi(): void {
  if (!activePlaybook) {
    els.pbSaveState.textContent = '';
    return;
  }
  const dirty = isDirty();
  els.pbSaveState.textContent = dirty ? '未保存の変更あり' : '保存済み';
  els.pbSaveState.classList.toggle('dirty', dirty);
  els.pbSaveState.classList.toggle('saved', !dirty);
}

function showPlaybookError(message: string): void {
  els.pbError.textContent = message;
  els.pbError.hidden = false;
}

function hidePlaybookError(): void {
  els.pbError.hidden = true;
  els.pbError.textContent = '';
}

function updateRunButtons(): void {
  const disabled = runRunning || !activePlaybook;
  els.syntaxBtn.disabled = disabled;
  els.checkBtn.disabled = disabled;
  els.applyBtn.disabled = disabled;
}

function updatePlaybookScreens(): void {
  els.pbListScreen.hidden = pbScreen !== 'list';
  els.pbEditorScreen.hidden = pbScreen !== 'editor';
}

function goBackToPlaybookList(): void {
  if (!confirmDiscardChanges()) return;
  pbScreen = 'list';
  activePlaybook = null;
  savedSnapshot = '';
  selectedTaskId = null;
  updatePlaybookScreens();
  renderPlaybookList();
  void refreshPlaybookList();
}

function renderPlaybookList(): void {
  const empty = playbooks.length === 0;
  els.pbEmpty.hidden = !empty;
  els.pbListHead.hidden = empty;
  els.playbookList.hidden = empty;
  if (empty) {
    els.playbookList.innerHTML = '';
    return;
  }
  els.playbookList.innerHTML = playbooks
    .map((playbook) => {
      const modeLabel = playbook.mode === 'builder' ? 'ビルダー' : 'YAML';
      return `<button type="button" class="pb-card" data-playbook-id="${escapeHtml(playbook.id)}">
        <span class="pb-card-main">
          <span class="pb-card-name">${escapeHtml(playbook.name)}</span>
          <span class="pb-card-file">playbooks/${escapeHtml(playbook.name)}.yml</span>
        </span>
        <span class="pb-target">${escapeHtml(playbook.target)}</span>
        <span class="pb-card-meta">${playbook.taskCount} タスク ・ ${modeLabel} ・ ${escapeHtml(formatTime(playbook.updatedAt))} 更新</span>
        <span class="pb-card-open" aria-hidden="true">→</span>
      </button>`;
    })
    .join('');
}

function renderPlaybookTargetOptions(): void {
  const selected = activePlaybook?.target ?? 'all';
  const parts: string[] = ['<option value="all">すべてのホスト (all)</option>'];

  if (inventory.groups.length > 0) {
    parts.push('<optgroup label="グループ">');
    for (const group of inventory.groups) {
      const count = inventory.hosts.filter((host) => host.group === group.name).length;
      parts.push(
        `<option value="${escapeHtml(group.name)}">${escapeHtml(group.name)}（${count}台）</option>`,
      );
    }
    parts.push('</optgroup>');
  }

  if (inventory.hosts.length > 0) {
    parts.push('<optgroup label="ホスト">');
    for (const host of inventory.hosts) {
      const detail =
        host.connection === 'local'
          ? 'このマシン'
          : `${host.user ? `${host.user}@` : ''}${host.address || host.name}${host.port ? `:${host.port}` : ''}`;
      parts.push(
        `<option value="${escapeHtml(host.name)}">${escapeHtml(host.name)}（${escapeHtml(detail)}）</option>`,
      );
    }
    parts.push('</optgroup>');
  }

  const targetExists =
    selected === 'all' ||
    inventory.groups.some((group) => group.name === selected) ||
    inventory.hosts.some((host) => host.name === selected);
  if (!targetExists) {
    parts.push(
      `<option value="${escapeHtml(selected)}">${escapeHtml(selected)}（inventoryにありません）</option>`,
    );
  }
  els.pbTarget.innerHTML = parts.join('');
  els.pbTarget.value = selected;
}

function updateRunTargetLabel(): void {
  const playbook = activePlaybook;
  if (!playbook) {
    els.runTargetLabel.textContent = '—';
    return;
  }
  if (playbook.target === 'all') {
    els.runTargetLabel.textContent = `すべてのホスト (all)（${inventory.hosts.length}台）`;
    return;
  }

  if (inventory.groups.some((group) => group.name === playbook.target)) {
    const hosts = inventory.hosts.filter((host) => host.group === playbook.target);
    const names = hosts.map((host) => host.name).join(', ');
    els.runTargetLabel.textContent = `グループ: ${playbook.target}${hosts.length > 0 ? `（${names}）` : '（ホストなし）'}`;
    return;
  }

  const host = inventory.hosts.find((item) => item.name === playbook.target);
  if (host) {
    const detail =
      host.connection === 'local'
        ? 'このマシン'
        : `${host.user ? `${host.user}@` : ''}${host.address || host.name}${host.port ? `:${host.port}` : ''}`;
    els.runTargetLabel.textContent = `ホスト: ${host.name}（${detail}）`;
    return;
  }

  els.runTargetLabel.textContent = `対象が見つかりません: ${playbook.target}`;
}

function nameWarning(playbook: Playbook): string {
  const errors: string[] = [];
  if (!isValidPlaybookName(playbook.name.trim())) {
    errors.push('Playbook名は半角英数字と _ - で入力してください');
  }
  const targetExists =
    playbook.target === 'all' ||
    inventory.groups.some((group) => group.name === playbook.target) ||
    inventory.hosts.some((host) => host.name === playbook.target);
  if (!targetExists) {
    errors.push('対象（グループまたはホスト）が存在しません');
  }
  return errors.join(' / ');
}

function renderTaskField(task: PlaybookTask, field: ModuleField, taskIndex: number): string {
  const id = `tf-${taskIndex}-${field.name}`;
  const raw = getFieldValue(field, task.params);

  if (field.type === 'boolean') {
    return `<div class="field field-check">
      <label class="check" for="${id}">
        <input type="checkbox" id="${id}" data-param="${escapeHtml(field.name)}" ${raw === true ? 'checked' : ''} />
        <span>${escapeHtml(field.label)}</span>
      </label>
      ${field.help ? `<p class="hint">${escapeHtml(field.help)}</p>` : ''}
    </div>`;
  }

  const value = typeof raw === 'string' ? raw : '';
  const isTextarea = field.type === 'textarea' || field.type === 'yaml';
  const placeholder = escapeHtml(
    field.placeholder ?? (field.type === 'yaml' ? '{"key": "value"} または YAML' : ''),
  );
  const required = field.required ? '<span class="req">必須</span>' : '';
  let control: string;

  if (isTextarea) {
    const rows = field.rows ?? (field.type === 'yaml' ? 4 : 3);
    control = `<textarea id="${id}" data-param="${escapeHtml(field.name)}" rows="${rows}" placeholder="${placeholder}" spellcheck="false">${escapeHtml(value)}</textarea>`;
  } else if (field.type === 'select') {
    const optionsHtml: string[] = [];
    if (field.allowEmpty) {
      optionsHtml.push(`<option value="" ${value === '' ? 'selected' : ''}>（未指定）</option>`);
    }
    for (const option of field.options ?? []) {
      optionsHtml.push(
        `<option value="${escapeHtml(option.value)}" ${option.value === value ? 'selected' : ''}>${escapeHtml(option.label)}</option>`,
      );
    }
    control = `<select id="${id}" data-param="${escapeHtml(field.name)}">${optionsHtml.join('')}</select>`;
  } else {
    control = `<input type="text" id="${id}" data-param="${escapeHtml(field.name)}" value="${escapeHtml(value)}" placeholder="${placeholder}" spellcheck="false" />`;
  }

  const span = isTextarea ? ' span-2' : '';
  return `<div class="field${span}">
    <label for="${id}">${escapeHtml(field.label)}${required}</label>
    ${control}
    ${field.help ? `<p class="hint">${escapeHtml(field.help)}</p>` : ''}
  </div>`;
}

function renderTaskList(): void {
  if (!activePlaybook) return;
  const tasks = activePlaybook.tasks;
  if (tasks.length === 0) {
    els.taskList.innerHTML = '<div class="task-list-empty">タスクがありません</div>';
    return;
  }
  els.taskList.innerHTML = tasks
    .map((task, index) => {
      const mod = moduleForTask(task);
      const hasError = validateTask(task, getKnownModule(task.module)).length > 0;
      const active = task.id === selectedTaskId;
      return `<button type="button" class="task-item${active ? ' active' : ''}" data-task-id="${escapeHtml(task.id)}">
        <span class="task-item-index">${index + 1}</span>
        <span class="task-item-icon">${iconSvg(mod?.icon ?? 'terminal')}</span>
        <span class="task-item-text">
          <span class="task-item-name" data-task-summary>${escapeHtml(task.name || '（無名タスク）')}</span>
          <span class="task-item-module">${escapeHtml(mod?.label ?? task.module)}</span>
        </span>
        <span class="task-item-error" title="要修正" ${hasError ? '' : 'hidden'}>!</span>
      </button>`;
    })
    .join('');
}

function renderTaskDetail(): void {
  if (!activePlaybook) return;
  const tasks = activePlaybook.tasks;
  const index = tasks.findIndex((task) => task.id === selectedTaskId);
  if (index < 0) {
    els.taskDetail.innerHTML = `<div class="task-detail-empty">${
      tasks.length === 0
        ? '左の「+ タスクを追加」から最初のタスクを追加してください。'
        : '左のタスク一覧から編集したいタスクを選択してください。'
    }</div>`;
    return;
  }

  const task = tasks[index];
  const mod = moduleForTask(task);
  const fieldsHtml = mod.fields.map((field) => renderTaskField(task, field, index)).join('');
  const becomeYes = task.become === 'yes' ? 'selected' : '';
  const becomeNo = task.become === 'no' ? 'selected' : '';
  els.taskDetail.innerHTML = `<div class="task-detail-head">
      <div>
        <div class="task-detail-title">タスク ${index + 1}</div>
        <div class="task-detail-module">${escapeHtml(task.module)}</div>
      </div>
      <div class="task-head-actions">
        <button type="button" class="icon-btn" data-task-action="up" title="上へ移動" ${index === 0 ? 'disabled' : ''}>↑ 上へ</button>
        <button type="button" class="icon-btn" data-task-action="down" title="下へ移動" ${index === tasks.length - 1 ? 'disabled' : ''}>↓ 下へ</button>
        <button type="button" class="icon-btn" data-task-action="duplicate" title="複製">複製</button>
        <button type="button" class="icon-btn danger" data-task-action="delete" title="削除">削除</button>
      </div>
    </div>
    <div class="task-detail-body">
      <div class="task-name-row">
        <div class="field">
          <label for="tf-${index}-name">タスク名 <span class="req">必須</span></label>
          <input type="text" id="tf-${index}-name" data-task-name value="${escapeHtml(task.name)}" placeholder="タスクの説明" spellcheck="false" />
        </div>
        <span class="module-chip">${escapeHtml(mod?.label ?? task.module)}</span>
      </div>
      <div class="fields task-fields">${fieldsHtml}</div>
      <details class="task-advanced">
        <summary>詳細設定（条件・ループ・タスクオプション）</summary>
        <div class="fields task-fields">
          <div class="field">
            <label for="tf-${index}-when">when（実行条件）</label>
            <input type="text" id="tf-${index}-when" data-advanced="when" value="${escapeHtml(task.when ?? '')}" placeholder="ansible_os_family == 'Debian'" spellcheck="false" />
          </div>
          <div class="field">
            <label for="tf-${index}-register">register（結果を変数に保存）</label>
            <input type="text" id="tf-${index}-register" data-advanced="register" value="${escapeHtml(task.register ?? '')}" placeholder="result" spellcheck="false" />
          </div>
          <div class="field">
            <label for="tf-${index}-become">become（タスク個別の sudo 切替）</label>
            <select id="tf-${index}-become" data-advanced="become">
              <option value="" ${!task.become ? 'selected' : ''}>Playbook の設定に従う</option>
              <option value="yes" ${becomeYes}>有効にする</option>
              <option value="no" ${becomeNo}>無効にする</option>
            </select>
          </div>
          <div class="field">
            <label for="tf-${index}-delegateTo">delegate_to（別ホストで実行）</label>
            <input type="text" id="tf-${index}-delegateTo" data-advanced="delegateTo" value="${escapeHtml(task.delegateTo ?? '')}" placeholder="localhost" spellcheck="false" />
          </div>
          <div class="field span-2">
            <label for="tf-${index}-loop">loop（繰り返し項目）</label>
            <textarea id="tf-${index}-loop" data-advanced="loop" rows="3" placeholder="1行に1項目。例:&#10;git&#10;curl" spellcheck="false">${escapeHtml(task.loop ?? '')}</textarea>
            <p class="hint">1行に1項目（カンマ区切りも可）。パラメータ内では {{ item }} で参照できます。</p>
          </div>
          <div class="field">
            <label for="tf-${index}-tags">tags（カンマ区切り）</label>
            <input type="text" id="tf-${index}-tags" data-advanced="tags" value="${escapeHtml(task.tags ?? '')}" placeholder="setup, web" spellcheck="false" />
          </div>
          <div class="field">
            <label for="tf-${index}-until">until（成功になる条件）</label>
            <input type="text" id="tf-${index}-until" data-advanced="until" value="${escapeHtml(task.until ?? '')}" placeholder="result.rc == 0" spellcheck="false" />
          </div>
          <div class="field">
            <label for="tf-${index}-retries">retries（再試行回数）</label>
            <input type="text" id="tf-${index}-retries" data-advanced="retries" value="${escapeHtml(task.retries ?? '')}" placeholder="3" inputmode="numeric" spellcheck="false" />
          </div>
          <div class="field">
            <label for="tf-${index}-delay">delay（待機秒）</label>
            <input type="text" id="tf-${index}-delay" data-advanced="delay" value="${escapeHtml(task.delay ?? '')}" placeholder="5" inputmode="numeric" spellcheck="false" />
          </div>
          <div class="field">
            <label for="tf-${index}-changedWhen">changed_when（変更判定）</label>
            <input type="text" id="tf-${index}-changedWhen" data-advanced="changedWhen" value="${escapeHtml(task.changedWhen ?? '')}" placeholder="false" spellcheck="false" />
          </div>
          <div class="field">
            <label for="tf-${index}-failedWhen">failed_when（失敗判定）</label>
            <input type="text" id="tf-${index}-failedWhen" data-advanced="failedWhen" value="${escapeHtml(task.failedWhen ?? '')}" placeholder="false" spellcheck="false" />
          </div>
          <div class="field">
            <label class="check">
              <input type="checkbox" data-advanced="runOnce" ${task.runOnce ? 'checked' : ''} />
              <span>1回だけ実行する (run_once)</span>
            </label>
          </div>
          <div class="field">
            <label class="check">
              <input type="checkbox" data-advanced="noLog" ${task.noLog ? 'checked' : ''} />
              <span>ログに値を出さない (no_log)</span>
            </label>
          </div>
          <div class="field span-2">
            <label class="check">
              <input type="checkbox" data-advanced="ignoreErrors" ${task.ignoreErrors ? 'checked' : ''} />
              <span>エラーを無視する (ignore_errors)</span>
            </label>
          </div>
        </div>
      </details>
      <div class="task-errors" hidden></div>
    </div>`;
}

function renderTasks(): void {
  if (!activePlaybook) return;
  const tasks = activePlaybook.tasks;
  if (!selectedTaskId || !tasks.some((task) => task.id === selectedTaskId)) {
    selectedTaskId = tasks[0]?.id ?? null;
  }
  els.builderHint.textContent =
    tasks.length === 0
      ? '「+ タスクを追加」から最初のタスクを追加してください。'
      : `${tasks.length} 個のタスク`;

  renderTaskList();
  renderTaskDetail();
  updateBuilderValidation();
  updatePreview();
  updateRunTargetLabel();
  refreshDirtyUi();
}

function findTaskItem(taskId: string): HTMLElement | null {
  for (const item of els.taskList.querySelectorAll<HTMLElement>('.task-item')) {
    if (item.dataset.taskId === taskId) return item;
  }
  return null;
}

function updateBuilderValidation(): void {
  if (!activePlaybook || activePlaybook.mode !== 'builder') return;
  const errors: string[] = [];
  const nameError = nameWarning(activePlaybook);
  if (nameError) errors.push(nameError);

  activePlaybook.tasks.forEach((task, index) => {
    const taskErrors = validateTask(task, getKnownModule(task.module));
    for (const error of taskErrors) errors.push(`タスク${index + 1}: ${error}`);
    const item = findTaskItem(task.id);
    if (item) {
      const dot = item.querySelector<HTMLElement>('.task-item-error');
      if (dot) dot.hidden = taskErrors.length === 0;
    }
    if (task.id === selectedTaskId) {
      const box = els.taskDetail.querySelector<HTMLElement>('.task-errors');
      if (box) {
        box.hidden = taskErrors.length === 0;
        box.innerHTML = taskErrors.map((error) => `<div>${escapeHtml(error)}</div>`).join('');
      }
    }
  });

  els.builderWarnings.textContent = errors[0] ?? '';
  els.builderWarnings.title = errors.join('\n');
  els.previewWarnings.textContent = errors.length > 0 ? `要修正: ${errors.length}件` : '';
  els.previewWarnings.title = errors.join('\n');
}

function updatePreview(): void {
  if (!activePlaybook || activePlaybook.mode !== 'builder') return;
  els.yamlPreview.innerHTML = highlightYaml(generatePlaybookYaml(activePlaybook, lookupForPlaybook(activePlaybook)));
}

function afterPlaybookChange(structural = false): void {
  if (!activePlaybook) return;
  els.pbFileName.textContent = activePlaybook.name || '…';
  els.pbCrumbName.textContent = activePlaybook.name || '（無名）';
  if (activePlaybook.mode === 'builder') {
    if (structural) {
      renderTasks();
    } else {
      updateBuilderValidation();
      updatePreview();
      refreshDirtyUi();
    }
  } else {
    els.yamlWarnings.textContent = nameWarning(activePlaybook);
    refreshDirtyUi();
  }
}

function renderEditorAll(): void {
  const playbook = activePlaybook;
  if (!playbook) return;

  els.pbName.value = playbook.name;
  els.pbFileName.textContent = playbook.name || '…';
  els.pbCrumbName.textContent = playbook.name || '（無名）';
  els.pbBecome.checked = playbook.become;
  renderPlaybookTargetOptions();
  els.pbTarget.value = playbook.target;

  const builder = playbook.mode === 'builder';
  els.builderPane.hidden = !builder;
  els.yamlPane.hidden = builder;
  els.previewCard.hidden = !builder;
  els.pbBottomGrid.classList.toggle('single', !builder);
  els.modeBuilderBtn.classList.toggle('active', builder);
  els.modeYamlBtn.classList.toggle('active', !builder);
  els.yamlEditor.value = playbook.yaml;

  if (builder) {
    renderTasks();
  } else {
    els.builderHint.textContent = '';
    els.builderWarnings.textContent = '';
    els.previewWarnings.textContent = '';
    els.yamlWarnings.textContent = nameWarning(playbook);
    updateRunTargetLabel();
    refreshDirtyUi();
  }

  updateRunButtons();
  hidePlaybookError();
}

async function refreshPlaybookList(): Promise<void> {
  try {
    const data = await api<{ playbooks: PlaybookSummary[] }>('/api/playbooks');
    playbooks = data.playbooks;
    renderPlaybookList();
  } catch (error) {
    console.error(error);
  }
}

async function selectPlaybook(id: string, force = false): Promise<void> {
  if (!force && activePlaybook?.id === id && pbScreen === 'editor') return;
  if (!force && !confirmDiscardChanges()) return;
  try {
    const playbook = await api<Playbook>(`/api/playbooks/${encodeURIComponent(id)}`);
    await ensureModuleDefs(playbook.tasks.map((task) => task.module));
    activePlaybook = playbook;
    savedSnapshot = snapshotPlaybook(playbook);
    selectedTaskId = playbook.tasks[0]?.id ?? null;
    pbScreen = 'editor';
    hidePlaybookError();
    updatePlaybookScreens();
    renderEditorAll();
  } catch (error) {
    showToast(errorMessage(error), 'error');
  }
}

async function createNewPlaybook(): Promise<void> {
  if (!confirmDiscardChanges()) return;
  try {
    const created = await api<Playbook>('/api/playbooks', jsonRequest('POST', {}));
    await refreshPlaybookList();
    activePlaybook = created;
    savedSnapshot = snapshotPlaybook(created);
    selectedTaskId = null;
    pbScreen = 'editor';
    hidePlaybookError();
    updatePlaybookScreens();
    renderEditorAll();
    els.pbName.focus();
    els.pbName.select();
  } catch (error) {
    showToast(errorMessage(error), 'error');
  }
}

async function savePlaybook(silent = false): Promise<Playbook | null> {
  if (!activePlaybook) return null;
  hidePlaybookError();
  const playbook = activePlaybook;
  const payload: PlaybookInput = {
    name: playbook.name.trim(),
    target: playbook.target,
    become: playbook.become,
    mode: playbook.mode,
    tasks: playbook.tasks,
    yaml: playbook.mode === 'yaml' ? playbook.yaml : '',
  };

  try {
    const saved = await api<Playbook>(
      `/api/playbooks/${encodeURIComponent(playbook.id)}`,
      jsonRequest('PUT', payload),
    );
    activePlaybook = saved;
    savedSnapshot = snapshotPlaybook(saved);
    els.pbName.value = saved.name;
    els.pbFileName.textContent = saved.name;
    els.pbCrumbName.textContent = saved.name;
    renderPlaybookTargetOptions();
    els.pbTarget.value = saved.target;
    if (saved.mode === 'builder') {
      renderTasks();
    } else {
      els.yamlEditor.value = saved.yaml;
      els.yamlWarnings.textContent = nameWarning(saved);
    }
    refreshDirtyUi();
    updateRunTargetLabel();
    await refreshPlaybookList();
    if (!silent) showToast('保存しました');
    return saved;
  } catch (error) {
    const message = errorMessage(error);
    showPlaybookError(message);
    if (!silent) showToast(message, 'error');
    return null;
  }
}

async function deleteActivePlaybook(): Promise<void> {
  if (!activePlaybook) return;
  if (runRunning) {
    showToast('実行中は削除できません', 'error');
    return;
  }
  const name = activePlaybook.name;
  if (!window.confirm(`Playbook「${name}」を削除しますか？\nplaybooks/${name}.yml も削除されます。`)) return;
  try {
    await api(`/api/playbooks/${encodeURIComponent(activePlaybook.id)}`, { method: 'DELETE' });
    activePlaybook = null;
    savedSnapshot = '';
    selectedTaskId = null;
    pbScreen = 'list';
    await refreshPlaybookList();
    updatePlaybookScreens();
    renderPlaybookList();
    showToast('Playbook を削除しました');
  } catch (error) {
    showToast(errorMessage(error), 'error');
  }
}

function setPlaybookMode(mode: PlaybookMode): void {
  if (!activePlaybook || activePlaybook.mode === mode) return;

  if (mode === 'yaml') {
    activePlaybook.yaml = generatePlaybookYaml(activePlaybook, lookupForPlaybook(activePlaybook));
    activePlaybook.mode = 'yaml';
    renderEditorAll();
    return;
  }

  const generated = generatePlaybookYaml(activePlaybook, lookupForPlaybook(activePlaybook));
  if (activePlaybook.yaml.trim() !== generated.trim()) {
    const confirmed = window.confirm(
      '直接編集した YAML は破棄され、ビルダーの内容に戻ります。よろしいですか？',
    );
    if (!confirmed) return;
  }
  activePlaybook.mode = 'builder';
  activePlaybook.yaml = generated;
  renderEditorAll();
}

function handleTaskFieldEvent(event: Event): void {
  if (!activePlaybook || activePlaybook.mode !== 'builder' || !selectedTaskId) return;
  const target = event.target;
  if (
    !(
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    )
  ) {
    return;
  }
  const task = activePlaybook.tasks.find((item) => item.id === selectedTaskId);
  if (!task) return;

  const paramName = target.dataset.param;
  if (paramName) {
    task.params[paramName] =
      target instanceof HTMLInputElement && target.type === 'checkbox' ? target.checked : target.value;
    afterPlaybookChange(false);
    return;
  }

  if (target.hasAttribute('data-task-name') && target instanceof HTMLInputElement) {
    task.name = target.value;
    const item = findTaskItem(task.id);
    const summary = item?.querySelector<HTMLElement>('[data-task-summary]');
    if (summary) summary.textContent = target.value || '（無名タスク）';
    afterPlaybookChange(false);
    return;
  }

  const advanced = target.dataset.advanced;
  if (!advanced) return;
  const checked = target instanceof HTMLInputElement && target.type === 'checkbox' ? target.checked : false;
  if (advanced === 'when') task.when = target.value;
  else if (advanced === 'loop') task.loop = target.value;
  else if (advanced === 'register') task.register = target.value;
  else if (advanced === 'ignoreErrors') task.ignoreErrors = checked;
  else if (advanced === 'become') {
    if (target.value === 'yes' || target.value === 'no') task.become = target.value;
    else delete task.become;
  } else if (advanced === 'delegateTo') task.delegateTo = target.value;
  else if (advanced === 'runOnce') task.runOnce = checked;
  else if (advanced === 'tags') task.tags = target.value;
  else if (advanced === 'retries') task.retries = target.value;
  else if (advanced === 'delay') task.delay = target.value;
  else if (advanced === 'until') task.until = target.value;
  else if (advanced === 'changedWhen') task.changedWhen = target.value;
  else if (advanced === 'failedWhen') task.failedWhen = target.value;
  else if (advanced === 'noLog') task.noLog = checked;
  afterPlaybookChange(false);
}

function selectTask(taskId: string): void {
  if (!activePlaybook || activePlaybook.mode !== 'builder' || selectedTaskId === taskId) return;
  if (!activePlaybook.tasks.some((task) => task.id === taskId)) return;
  selectedTaskId = taskId;
  renderTasks();
}

function handleTaskActionClick(event: MouseEvent): void {
  if (!activePlaybook || activePlaybook.mode !== 'builder' || !selectedTaskId) return;
  const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-task-action]') : null;
  if (!button) return;
  const tasks = activePlaybook.tasks;
  const index = tasks.findIndex((task) => task.id === selectedTaskId);
  if (index < 0) return;
  const action = button.dataset.taskAction;

  if (action === 'up' && index > 0) {
    [tasks[index - 1], tasks[index]] = [tasks[index], tasks[index - 1]];
    afterPlaybookChange(true);
  } else if (action === 'down' && index < tasks.length - 1) {
    [tasks[index + 1], tasks[index]] = [tasks[index], tasks[index + 1]];
    afterPlaybookChange(true);
  } else if (action === 'duplicate') {
    const copy = JSON.parse(JSON.stringify(tasks[index])) as PlaybookTask;
    copy.id = newId();
    tasks.splice(index + 1, 0, copy);
    selectedTaskId = copy.id;
    afterPlaybookChange(true);
  } else if (action === 'delete') {
    const label = tasks[index].name || '（無名タスク）';
    if (!window.confirm(`タスク「${label}」を削除しますか？`)) return;
    tasks.splice(index, 1);
    selectedTaskId = tasks[index]?.id ?? tasks[index - 1]?.id ?? null;
    afterPlaybookChange(true);
  }
}

function renderModuleList(): void {
  const query = els.moduleSearch.value.trim().toLowerCase();
  const filtered = moduleCatalog.filter((mod) => {
    if (!query) return true;
    return `${mod.label} ${mod.name} ${mod.description} ${mod.category}`.toLowerCase().includes(query);
  });

  if (filtered.length === 0) {
    els.moduleList.innerHTML =
      '<div class="empty-state">該当するモジュールがありません。検索語を変えてください。</div>';
    return;
  }

  const shown = filtered.slice(0, 240);
  const html = shown
    .map(
      (mod) => `<button type="button" class="module-item" data-module-name="${escapeHtml(mod.name)}">
        <span class="module-icon">${iconSvg(mod.icon)}</span>
        <span class="module-text">
          <span class="module-label">${escapeHtml(mod.label)}<span class="module-category">${escapeHtml(mod.category)}</span></span>
          <span class="module-desc">${escapeHtml(mod.description)}</span>
          <span class="module-fqcn">${escapeHtml(mod.name)}</span>
        </span>
      </button>`,
    )
    .join('');
  const more =
    filtered.length > shown.length
      ? `<div class="module-more-note">他 ${filtered.length - shown.length} 件あります。検索で絞り込んでください。</div>`
      : '';
  els.moduleList.innerHTML = html + more;
}

function openModuleDialog(): void {
  if (!activePlaybook || activePlaybook.mode !== 'builder') return;
  els.moduleSearch.value = '';
  renderModuleList();
  els.moduleDialog.showModal();
  els.moduleSearch.focus();
}

const BECOME_PASSWORD_PATTERNS = [
  /interactive authentication is required/i,
  /a password is required/i,
  /missing sudo password/i,
  /no tty present and no askpass program specified/i,
  /incorrect (?:sudo |become )?password/i,
  /sorry, try again/i,
  /3 incorrect password attempts/i,
  /a terminal is required to read the password/i,
  /sudo:.*(?:password|tty)/i,
];

let sudoPromptKind: 'check' | 'apply' | null = null;

function requiresBecomePassword(logText: string): boolean {
  return BECOME_PASSWORD_PATTERNS.some((pattern) => pattern.test(logText));
}

function showSudoError(message: string): void {
  els.sudoError.textContent = message;
  els.sudoError.hidden = false;
}

function hideSudoError(): void {
  els.sudoError.hidden = true;
  els.sudoError.textContent = '';
}

function openSudoPrompt(kind: 'check' | 'apply'): void {
  sudoPromptKind = kind;
  hideSudoError();
  els.sudoPassword.value = '';
  els.sudoDialog.showModal();
}

function closeSudoPrompt(): void {
  sudoPromptKind = null;
  els.sudoPassword.value = '';
  hideSudoError();
  if (els.sudoDialog.open) els.sudoDialog.close();
}

async function runPlaybook(
  kind: 'syntax' | 'check' | 'apply',
  options: { skipConfirm?: boolean } = {},
): Promise<void> {
  if (runRunning || !activePlaybook) return;
  if (kind === 'apply' && !options.skipConfirm) {
    const confirmed = window.confirm(
      `Playbook「${activePlaybook.name}」を実行します。\n対象: ${els.runTargetLabel.textContent}\nよろしいですか？`,
    );
    if (!confirmed) return;
  }

  const saved = await savePlaybook(true);
  if (!saved) return;

  runRunning = true;
  runLogText = '';
  runId = null;
  const token = {};
  runToken = token;

  els.consoleTitle.textContent = `${RUN_TITLES[kind]}: ${saved.name}`;
  renderLog(els.consoleOutput, '', '実行を開始しています…');
  setBadge(els.consoleBadge, 'running', '実行中…');
  els.runCancelBtn.hidden = false;
  els.runCancelBtn.disabled = false;
  updateRunButtons();

  try {
    const { id } = await api<{ id: string }>(
      '/api/runs',
      jsonRequest('POST', {
        kind,
        playbookId: saved.id,
        becomePassword: kind === 'syntax' ? '' : els.runPassword.value,
      }),
    );
    runId = id;
    openRunStream(id, {
      onLine: (chunk) => {
        if (runToken !== token) return;
        runLogText += chunk.text;
        renderLog(els.consoleOutput, runLogText, EMPTY_CONSOLE);
      },
      onDone: (info) => {
        if (runToken !== token) return;
        runToken = null;
        runId = null;
        runRunning = false;
        setBadge(els.consoleBadge, info.status, badgeLabel(info.status, info.durationMs));
        els.runCancelBtn.hidden = true;
        updateRunButtons();
        void loadHistory();
        if (info.status === 'failed' && kind !== 'syntax' && requiresBecomePassword(runLogText)) {
          openSudoPrompt(kind);
        }
      },
      onError: () => {
        if (runToken !== token) return;
        runToken = null;
        runId = null;
        runRunning = false;
        setBadge(els.consoleBadge, 'error', '接続が切れました');
        els.runCancelBtn.hidden = true;
        updateRunButtons();
      },
    });
  } catch (error) {
    runToken = null;
    runRunning = false;
    runId = null;
    els.runCancelBtn.hidden = true;
    updateRunButtons();
    setBadge(els.consoleBadge, 'failed', '開始に失敗');
    renderLog(els.consoleOutput, `${errorMessage(error)}\n`, EMPTY_CONSOLE);
    showPlaybookError(errorMessage(error));
  }
}

async function cancelRun(): Promise<void> {
  if (!runId) return;
  els.runCancelBtn.disabled = true;
  try {
    await api(`/api/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' });
  } catch {
    // すでに終了
  }
  window.setTimeout(() => {
    els.runCancelBtn.disabled = false;
  }, 600);
}

// ---------------------------------------------------------------- history

async function loadHistory(): Promise<void> {
  try {
    const data = await api<{ entries: HistorySummary[] }>('/api/history');
    history = data.entries;
    renderHistory();
  } catch (error) {
    console.error(error);
  }
}

function renderHistory(): void {
  if (history.length === 0) {
    els.historyList.innerHTML = '<div class="history-empty">まだ実行履歴はありません。</div>';
    return;
  }
  els.historyList.innerHTML = history
    .slice(0, 20)
    .map((entry) => {
      const kindLabel = KIND_LABELS[entry.kind] ?? entry.kind;
      return `<button type="button" class="history-item" data-history-id="${escapeHtml(entry.id)}">
        <span class="history-time">${escapeHtml(formatTime(entry.startedAt))}</span>
        <span class="history-title"><span class="history-kind kind-${entry.kind}">${escapeHtml(kindLabel)}</span>${escapeHtml(entry.title)}</span>
        <span class="history-status ${entry.status}">${STATUS_LABELS[entry.status] ?? entry.status}</span>
        <span class="history-duration">${formatDuration(entry.durationMs)}</span>
      </button>`;
    })
    .join('');
}

async function showHistoryEntry(id: string): Promise<void> {
  if (runRunning) {
    showToast('実行中は履歴を開けません', 'error');
    return;
  }
  try {
    const entry = await api<RunRecord>(`/api/history/${encodeURIComponent(id)}`);
    runLogText = entry.output.map((chunk) => chunk.text).join('');
    renderLog(els.consoleOutput, runLogText, 'ログがありません');
    els.consoleTitle.textContent = `履歴: ${entry.title}（${KIND_LABELS[entry.kind] ?? entry.kind}）`;
    setBadge(els.consoleBadge, entry.status, badgeLabel(entry.status, entry.durationMs));
  } catch (error) {
    showToast(errorMessage(error), 'error');
  }
}

// ---------------------------------------------------------------- events

function bindEvents(): void {
  els.tabHosts.addEventListener('click', () => switchTab('hosts'));
  els.tabPlaybooks.addEventListener('click', () => switchTab('playbooks'));

  els.themeToggle.addEventListener('click', () => toggleTheme());

  // ---- hosts
  els.addHostBtn.addEventListener('click', () =>
    openHostDialog(undefined, selectedGroup !== '__all__' ? selectedGroup : undefined),
  );

  els.groupForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void (async () => {
      const name = els.groupName.value.trim();
      if (!name) {
        showGroupError('グループ名を入力してください');
        return;
      }
      try {
        inventory = await api<Inventory>('/api/groups', jsonRequest('POST', { name }));
        els.groupName.value = '';
        hideGroupError();
        renderInventory();
        showToast(`グループ「${name}」を追加しました`);
      } catch (error) {
        showGroupError(errorMessage(error));
      }
    })();
  });

  els.groupList.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const deleteButton = target.closest<HTMLButtonElement>('[data-delete-group]');
    if (deleteButton) {
      const name = deleteButton.dataset.deleteGroup;
      if (!name || deleteButton.disabled) return;
      if (!window.confirm(`グループ「${name}」を削除しますか？`)) return;
      void (async () => {
        try {
          inventory = await api<Inventory>(`/api/groups/${encodeURIComponent(name)}`, {
            method: 'DELETE',
          });
          if (selectedGroup === name) selectedGroup = '__all__';
          hideGroupError();
          renderInventory();
          showToast('グループを削除しました');
        } catch (error) {
          showGroupError(errorMessage(error));
        }
      })();
      return;
    }

    const selectButton = target.closest<HTMLElement>('[data-select-group]');
    if (selectButton) {
      selectedGroup = selectButton.dataset.selectGroup ?? '__all__';
      hideGroupError();
      renderInventory();
    }
  });

  els.hostList.addEventListener('click', (event) => {
    const emptyAdd =
      event.target instanceof Element ? event.target.closest<HTMLElement>('[data-empty-add-host]') : null;
    if (emptyAdd) {
      const preset = emptyAdd.dataset.presetGroup ?? (selectedGroup !== '__all__' ? selectedGroup : undefined);
      openHostDialog(undefined, preset);
      return;
    }

    const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-host-action]') : null;
    if (!button) return;
    const action = button.dataset.hostAction;
    const name = button.dataset.hostName ?? '';
    const host = inventory.hosts.find((item) => item.name === name);
    if (!host) return;

    if (action === 'ping') {
      void startPing(name);
      return;
    }
    if (action === 'edit') {
      openHostDialog(host);
      return;
    }
    if (action === 'delete') {
      if (!window.confirm(`ホスト「${name}」を削除しますか？`)) return;
      void (async () => {
        try {
          inventory = await api<Inventory>(`/api/hosts/${encodeURIComponent(name)}`, {
            method: 'DELETE',
          });
          if (selectedGroup !== '__all__' && !inventory.groups.some((group) => group.name === selectedGroup)) {
            selectedGroup = '__all__';
          }
          renderInventory();
          showToast(`ホスト「${name}」を削除しました`);
        } catch (error) {
          showToast(errorMessage(error), 'error');
        }
      })();
    }
  });

  els.pingCancel.addEventListener('click', () => void cancelPing());

  els.hostConnection.addEventListener('change', () => syncHostDialogConnection());
  els.hostDialog.addEventListener('close', () => hideHostError());
  els.hostDialog.addEventListener('click', (event) => {
    if (event.target === els.hostDialog) els.hostDialog.close();
  });
  els.hostCancelX.addEventListener('click', () => els.hostDialog.close());
  els.hostCancelBtn.addEventListener('click', () => els.hostDialog.close());
  els.hostForm.addEventListener('submit', (event) => {
    event.preventDefault();
    hideHostError();
    void (async () => {
      const payload = {
        name: els.hostName.value.trim(),
        group: els.hostGroup.value,
        connection: els.hostConnection.value,
        address: els.hostAddress.value.trim(),
        user: els.hostUser.value.trim(),
        port: els.hostPort.value.trim(),
        keyFile: els.hostKeyfile.value.trim(),
      };
      if (!payload.name) {
        showHostError('ホスト名を入力してください');
        return;
      }
      try {
        const updated = editingHostName
          ? await api<Inventory>(`/api/hosts/${encodeURIComponent(editingHostName)}`, jsonRequest('PUT', payload))
          : await api<Inventory>('/api/hosts', jsonRequest('POST', payload));
        const wasEditing = editingHostName !== null;
        inventory = updated;
        els.hostDialog.close();
        renderInventory();
        showToast(wasEditing ? 'ホストを更新しました' : 'ホストを追加しました');
      } catch (error) {
        showHostError(errorMessage(error));
      }
    })();
  });

  // ---- playbooks
  els.newPlaybookBtn.addEventListener('click', () => void createNewPlaybook());
  els.emptyNewBtn.addEventListener('click', () => void createNewPlaybook());
  els.pbBackBtn.addEventListener('click', () => goBackToPlaybookList());

  els.playbookList.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-playbook-id]') : null;
    const id = button?.dataset.playbookId;
    if (id) void selectPlaybook(id);
  });

  els.pbName.addEventListener('input', () => {
    if (!activePlaybook) return;
    activePlaybook.name = els.pbName.value;
    afterPlaybookChange(false);
  });

  els.pbTarget.addEventListener('change', () => {
    if (!activePlaybook) return;
    activePlaybook.target = els.pbTarget.value;
    updateRunTargetLabel();
    afterPlaybookChange(false);
  });

  els.pbBecome.addEventListener('change', () => {
    if (!activePlaybook) return;
    activePlaybook.become = els.pbBecome.checked;
    afterPlaybookChange(false);
  });

  els.pbSaveBtn.addEventListener('click', () => void savePlaybook());
  els.pbDeleteBtn.addEventListener('click', () => void deleteActivePlaybook());
  els.modeBuilderBtn.addEventListener('click', () => setPlaybookMode('builder'));
  els.modeYamlBtn.addEventListener('click', () => setPlaybookMode('yaml'));

  els.yamlEditor.addEventListener('input', () => {
    if (!activePlaybook || activePlaybook.mode !== 'yaml') return;
    activePlaybook.yaml = els.yamlEditor.value;
    refreshDirtyUi();
  });

  els.addTaskBtn.addEventListener('click', () => openModuleDialog());
  els.taskList.addEventListener('click', (event) => {
    const item = event.target instanceof Element ? event.target.closest<HTMLElement>('.task-item') : null;
    const taskId = item?.dataset.taskId;
    if (!taskId) return;
    if (item?.classList.contains('active')) return;
    selectTask(taskId);
  });
  els.taskDetail.addEventListener('input', (event) => handleTaskFieldEvent(event));
  els.taskDetail.addEventListener('change', (event) => handleTaskFieldEvent(event));
  els.taskDetail.addEventListener('click', (event) => handleTaskActionClick(event));

  els.moduleSearch.addEventListener('input', () => renderModuleList());
  els.moduleCloseBtn.addEventListener('click', () => els.moduleDialog.close());
  els.moduleDialog.addEventListener('click', (event) => {
    if (event.target === els.moduleDialog) els.moduleDialog.close();
  });
  els.moduleList.addEventListener('click', (event) => {
    const item = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-module-name]') : null;
    const moduleName = item?.dataset.moduleName;
    const playbook = activePlaybook;
    if (!moduleName || !playbook || playbook.mode !== 'builder') return;
    void (async () => {
      try {
        let mod = getKnownModule(moduleName);
        if (!mod) {
          await ensureModuleDefs([moduleName]);
          mod = getKnownModule(moduleName);
        }
        if (!mod) {
          showToast(`モジュール「${moduleName}」の定義を取得できませんでした`, 'error');
          return;
        }
        if (activePlaybook !== playbook || playbook.mode !== 'builder') return;
        const task = createTask(mod, newId());
        playbook.tasks.push(task);
        selectedTaskId = task.id;
        els.moduleDialog.close();
        afterPlaybookChange(true);
      } catch (error) {
        showToast(errorMessage(error), 'error');
      }
    })();
  });

  els.syntaxBtn.addEventListener('click', () => void runPlaybook('syntax'));
  els.checkBtn.addEventListener('click', () => void runPlaybook('check'));
  els.applyBtn.addEventListener('click', () => void runPlaybook('apply'));
  els.runCancelBtn.addEventListener('click', () => void cancelRun());

  els.historyList.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-history-id]') : null;
    const id = button?.dataset.historyId;
    if (id) void showHistoryEntry(id);
  });

  els.updateBtn.addEventListener('click', () => openUpdateDialog());
  els.updateCloseX.addEventListener('click', () => els.updateDialog.close());
  els.updateCloseBtn.addEventListener('click', () => els.updateDialog.close());
  els.updateDialog.addEventListener('click', (event) => {
    if (event.target === els.updateDialog && updateJob?.status !== 'running') els.updateDialog.close();
  });
  els.updateRecheckBtn.addEventListener('click', () => {
    void checkUpdates();
    void loadUpdateStatus();
  });
  els.updateApplyBtn.addEventListener('click', () => void startWebUpdate());

  els.sudoForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const password = els.sudoPassword.value;
    if (password === '') {
      showSudoError('パスワードを入力してください');
      return;
    }
    const kind = sudoPromptKind;
    els.runPassword.value = password;
    closeSudoPrompt();
    if (kind) void runPlaybook(kind, { skipConfirm: true });
  });
  els.sudoCancelBtn.addEventListener('click', () => closeSudoPrompt());
  els.sudoCloseX.addEventListener('click', () => closeSudoPrompt());
  els.sudoDialog.addEventListener('click', (event) => {
    if (event.target === els.sudoDialog) closeSudoPrompt();
  });
  els.sudoDialog.addEventListener('close', () => {
    sudoPromptKind = null;
    els.sudoPassword.value = '';
    hideSudoError();
  });

  window.addEventListener('beforeunload', (event) => {
    if (isDirty()) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}

// ---------------------------------------------------------------- update

let updateCheck: UpdateCheck | null = null;
let updateCheckError = '';
let updateChecking = false;
let updateJob: UpdateJobState | null = null;
let updateStream: EventSource | null = null;
let updateStreamPending = false;
let restartPolling = false;

const IDLE_UPDATE_STATUS: UpdateJobSummary = {
  status: 'idle',
  step: '',
  startedAt: null,
  finishedAt: null,
  durationMs: null,
  error: null,
  restarting: false,
};

function formatVersion(current: UpdateCheck['current'] | undefined): string {
  if (!current || !current.short) return '不明';
  const branch = current.branch ?? 'detached';
  const subject = current.subject ? ` — ${current.subject}` : '';
  return `${branch} @ ${current.short}${subject}`;
}

function updateLogText(): string {
  if (!updateJob) return '';
  return updateJob.log.map((chunk) => chunk.text).join('');
}

function renderUpdateIndicator(): void {
  const available = Boolean(updateCheck && updateCheck.git && updateCheck.behind > 0);
  els.updateBtn.classList.toggle('has-update', available);
  const label = available
    ? `アップデートがあります（${updateCheck?.behind} 件）`
    : 'アップデートを確認';
  els.updateBtn.setAttribute('aria-label', label);
  els.updateBtn.title = label;
}

function renderUpdateDialog(): void {
  const current = updateCheck?.current;
  els.updateCurrent.textContent = formatVersion(current);

  let statusText = '';
  let statusKind = '';
  let message = '';
  let messageKind: 'ok' | 'warn' | 'error' | '' = '';

  const running = updateJob?.status === 'running';
  const jobFailed = updateJob?.status === 'failed';

  if (running) {
    statusText = `更新中: ${updateJob?.step || '準備中'}`;
    statusKind = 'warn';
  } else if (jobFailed) {
    statusText = '更新に失敗しました';
    statusKind = 'err';
    message = updateJob?.error ?? '';
    messageKind = 'error';
  } else if (updateJob?.status === 'success' && updateJob.restarting) {
    statusText = '再起動しています…';
    statusKind = 'warn';
  } else if (updateChecking && !updateCheck) {
    statusText = '確認中…';
  } else if (updateCheckError) {
    statusText = '確認に失敗しました';
    statusKind = 'err';
    message = updateCheckError;
    messageKind = 'error';
  } else if (updateCheck) {
    if (!updateCheck.git) {
      statusText = 'Git リポジトリではありません';
      statusKind = 'warn';
      if (updateCheck.reason) {
        message = updateCheck.reason;
        messageKind = 'warn';
      }
    } else if (updateCheck.error) {
      statusText = '確認に失敗しました';
      statusKind = 'err';
      message = updateCheck.reason ?? updateCheck.error;
      messageKind = 'error';
    } else if (updateCheck.behind === 0) {
      statusText = '最新です';
      statusKind = 'ok';
    } else {
      statusText = `${updateCheck.behind} 件の更新があります`;
      statusKind = 'warn';
      if (updateCheck.dirty.length > 0) {
        message = `ローカルに未コミットの変更があります: ${updateCheck.dirty.join(', ')}`;
        messageKind = 'error';
      } else if (updateCheck.reason) {
        message = updateCheck.reason;
        messageKind = 'warn';
      }
    }
  } else {
    statusText = '確認中…';
  }

  els.updateStatus.textContent = statusText;
  els.updateStatus.className = `update-status ${statusKind}`.trim();

  els.updateMessage.hidden = message === '';
  els.updateMessage.textContent = message;
  els.updateMessage.className = `update-message ${messageKind}`.trim();

  const commits = updateCheck?.commits ?? [];
  if (commits.length > 0 && (updateCheck?.behind ?? 0) > 0) {
    els.updateCommits.hidden = false;
    els.updateCommits.innerHTML = commits
      .map(
        (commit) =>
          `<li><code>${escapeHtml(commit.sha)}</code><span>${escapeHtml(commit.subject)}</span><span class="update-commit-meta">${escapeHtml(commit.author)} · ${escapeHtml(formatTime(commit.date))}</span></li>`,
      )
      .join('');
  } else {
    els.updateCommits.hidden = true;
    els.updateCommits.innerHTML = '';
  }

  const hasProgress = (updateJob && updateJob.status !== 'idle') || updateLogText() !== '';
  els.updateProgressWrap.hidden = !hasProgress;
  if (hasProgress && updateJob) {
    els.updateStep.textContent = updateJob.step || '';
    if (updateJob.status === 'running') setBadge(els.updateBadge, 'running', '更新中…');
    else if (updateJob.status === 'success' && updateJob.restarting) setBadge(els.updateBadge, 'running', '再起動中…');
    else if (updateJob.status === 'success') setBadge(els.updateBadge, 'success', '完了');
    else setBadge(els.updateBadge, 'failed', '失敗');
    renderLog(els.updateLog, updateLogText(), 'ログはまだありません。');
  } else {
    setBadge(els.updateBadge, '', '');
  }

  const restarting = updateJob?.status === 'success' && updateJob.restarting;
  const busy = running || updateChecking || restarting;
  els.updateRecheckBtn.disabled = busy;
  els.updateCloseBtn.disabled = false;
  els.updateApplyBtn.disabled = !updateCheck?.canUpdate || busy;
  els.updateApplyBtn.textContent = running ? '更新中…' : restarting ? '再起動中…' : '更新する';
}

async function checkUpdates(): Promise<void> {
  if (updateChecking) return;
  updateChecking = true;
  updateCheckError = '';
  renderUpdateDialog();
  try {
    const check = await api<UpdateCheck>('/api/update/check');
    updateCheck = check;
  } catch (error) {
    updateCheck = null;
    updateCheckError = errorMessage(error);
  } finally {
    updateChecking = false;
  }
  renderUpdateIndicator();
  renderUpdateDialog();
}

async function silentUpdateCheck(): Promise<void> {
  try {
    const check = await api<UpdateCheck>('/api/update/check');
    updateCheck = check;
    updateCheckError = '';
  } catch {
    // 起動時の静かな確認なので、失敗しても表示しない
    return;
  }
  renderUpdateIndicator();
  if (els.updateDialog.open) renderUpdateDialog();
}

async function loadUpdateStatus(): Promise<void> {
  try {
    const job = await api<UpdateJobState>('/api/update/status');
    if (job.status === 'idle') {
      updateJob = null;
      renderUpdateDialog();
      return;
    }
    if (job.status === 'running') {
      updateJob = { ...job, log: [] };
      renderUpdateDialog();
      subscribeUpdateStream();
      return;
    }
    updateJob = job;
    renderUpdateDialog();
  } catch (error) {
    console.error(error);
  }
}

function subscribeUpdateStream(): void {
  if (updateStream || updateStreamPending) return;
  updateStreamPending = true;
  const source = new EventSource('/api/update/stream');
  updateStream = source;
  updateStreamPending = false;

  source.addEventListener('line', (event) => {
    if (updateStream !== source) return;
    const chunk = JSON.parse((event as MessageEvent<string>).data) as RunLogChunk;
    if (!updateJob) {
      updateJob = { ...IDLE_UPDATE_STATUS, log: [] };
    }
    updateJob.log.push(chunk);
    renderUpdateDialog();
  });

  source.addEventListener('state', (event) => {
    if (updateStream !== source) return;
    const state = JSON.parse((event as MessageEvent<string>).data) as UpdateJobSummary;
    if (state.status === 'idle') return;
    const existingLog = updateJob?.log ?? [];
    updateJob = { ...state, log: existingLog };
    renderUpdateDialog();
  });

  source.addEventListener('done', (event) => {
    if (updateStream !== source) return;
    const done = JSON.parse((event as MessageEvent<string>).data) as UpdateDoneEvent;
    source.close();
    updateStream = null;
    if (updateJob) {
      updateJob = {
        ...updateJob,
        status: done.status,
        error: done.error,
        restarting: done.restarting,
        durationMs: done.durationMs,
      };
    }
    renderUpdateDialog();
    if (done.status === 'success') {
      if (done.restarting) {
        waitForRestart();
      } else {
        showToast('更新が完了しました。再起動すると反映されます');
        void silentUpdateCheck();
      }
    }
  });

  source.onerror = () => {
    if (updateStream !== source) return;
    if (source.readyState === EventSource.CLOSED) {
      updateStream = null;
      // 再起動で接続が切れた可能性がある
      if (updateJob?.status === 'success' && updateJob.restarting) waitForRestart();
    }
  };
}

function waitForRestart(): void {
  if (restartPolling) return;
  restartPolling = true;
  els.updateStatus.textContent = '再起動しています…';
  let attempts = 0;
  const timer = window.setInterval(() => {
    attempts += 1;
    void fetch('/api/status', { cache: 'no-store' })
      .then((response) => {
        if (response.ok) {
          window.clearInterval(timer);
          restartPolling = false;
          window.location.reload();
        }
      })
      .catch(() => {
        // まだ起動していない
      });
    if (attempts > 120) {
      window.clearInterval(timer);
      restartPolling = false;
      showToast('再起動の完了を確認できませんでした。ページを再読み込みしてください', 'error');
    }
  }, 1000);
}

async function startWebUpdate(): Promise<void> {
  if (!updateCheck?.canUpdate) return;
  const confirmed = window.confirm(
    `Playdeck をアップデートします。\n${updateCheck.behind} 件の更新を適用し、サービスを再起動します。よろしいですか？`,
  );
  if (!confirmed) return;

  updateJob = {
    ...IDLE_UPDATE_STATUS,
    status: 'running',
    step: '準備中',
    startedAt: new Date().toISOString(),
    log: [],
  };
  renderUpdateDialog();
  subscribeUpdateStream();
  try {
    await api('/api/update', jsonRequest('POST', {}));
  } catch (error) {
    const message = errorMessage(error);
    if (updateStream) {
      updateStream.close();
      updateStream = null;
    }
    if (updateJob) {
      updateJob = { ...updateJob, status: 'failed', step: '失敗', error: message };
    }
    renderUpdateDialog();
    showToast(message, 'error');
  }
}

function openUpdateDialog(): void {
  if (els.updateDialog.open) return;
  renderUpdateDialog();
  els.updateDialog.showModal();
  if (!updateJob || updateJob.status !== 'running') {
    void checkUpdates();
    void loadUpdateStatus();
  } else if (updateStream) {
    renderUpdateDialog();
  }
}

// ---------------------------------------------------------------- init

async function init(): Promise<void> {
  initTheme();
  bindEvents();
  renderLog(els.pingOutput, '', EMPTY_PING);
  renderLog(els.consoleOutput, '', EMPTY_CONSOLE);

  try {
    const [status, inventoryData, playbooksData, historyData, modulesData] = await Promise.all([
      api<StatusResponse>('/api/status'),
      api<Inventory>('/api/inventory'),
      api<{ playbooks: PlaybookSummary[] }>('/api/playbooks'),
      api<{ entries: HistorySummary[] }>('/api/history'),
      api<{ modules: ModuleSummary[] }>('/api/modules'),
    ]);

    inventory = inventoryData;
    playbooks = playbooksData.playbooks;
    history = historyData.entries;
    moduleCatalog = modulesData.modules;

    renderStatus(status);
    renderInventory();
    renderPlaybookList();
    renderHistory();
    pbScreen = 'list';
    updatePlaybookScreens();
    void silentUpdateCheck();
  } catch (error) {
    console.error(error);
    els.setupWarning.hidden = false;
    els.setupWarning.textContent = 'サーバーに接続できませんでした。アプリが起動しているか確認してください。';
    renderLog(els.pingOutput, '', 'サーバーに接続できませんでした。');
    renderLog(els.consoleOutput, '', 'サーバーに接続できませんでした。');
  }
}

void init();
