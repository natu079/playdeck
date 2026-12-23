import './style.css';
import { fieldDefault, moduleCaution, type ModuleDef, type ModuleField, type ModuleSummary } from '../shared/modules.ts';
import {
  createTask,
  generatePlaybookYaml,
  getFieldValue,
  isValidPlaybookName,
  validateTask,
} from '../shared/playbook.ts';
import type {
  HistorySummary,
  ImportablePlaybook,
  Inventory,
  InventoryHost,
  InventoryImportResult,
  KnownHostKey,
  KnownHostScan,
  Playbook,
  PlaybookInput,
  PlaybookMode,
  PlaybookRevision,
  PlaybookRevisionSummary,
  PlaybookSummary,
  PlaybookTask,
  PlaybookYamlParseResult,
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
  if (!node) throw new Error(`Element not found: #${id}`);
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
  success: 'Success',
  failed: 'Failed',
  cancelled: 'Stopped',
  error: 'Error',
};

const KIND_LABELS: Record<RunKind, string> = {
  syntax: 'Syntax',
  lint: 'Lint',
  check: 'Check',
  apply: 'Run',
  ping: 'Connection Test',
};

const RUN_TITLES: Record<'syntax' | 'lint' | 'check' | 'apply', string> = {
  syntax: 'Syntax Check',
  lint: 'Lint',
  check: 'Check Run',
  apply: 'Run',
};

const EMPTY_PING = 'Click "Connection Test" on a host to see the result here.';
const EMPTY_CONSOLE = 'Syntax check and run results will appear here.';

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
  importInventoryBtn: byId<HTMLButtonElement>('import-inventory-btn'),
  groupTotal: byId('group-total'),
  groupList: byId('group-list'),
  groupForm: byId<HTMLFormElement>('group-form'),
  groupName: byId<HTMLInputElement>('group-name'),
  groupError: byId('group-error'),
  hostsTitle: byId('hosts-title'),
  hostsCount: byId('hosts-count'),
  hostList: byId('host-list'),

  pingTitle: byId('ping-title'),
  pingBecomeCheck: byId<HTMLInputElement>('ping-become-check'),
  pingBadge: byId('ping-badge'),
  pingCancel: byId<HTMLButtonElement>('ping-cancel'),
  pingNotice: byId('ping-notice'),
  pingOutput: byId('ping-output'),

  pbListScreen: byId('pb-list-screen'),
  pbEditorScreen: byId('pb-editor-screen'),
  newPlaybookBtn: byId<HTMLButtonElement>('new-playbook-btn'),
  importPlaybookBtn: byId<HTMLButtonElement>('import-playbook-btn'),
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
  pbHistoryBtn: byId<HTMLButtonElement>('pb-history-btn'),
  pbDeleteBtn: byId<HTMLButtonElement>('pb-delete-btn'),
  pbTarget: byId<HTMLSelectElement>('pb-target'),
  pbBecome: byId<HTMLInputElement>('pb-become'),
  pbVarsDetails: byId<HTMLDetailsElement>('pb-vars-details'),
  pbVars: byId<HTMLTextAreaElement>('pb-vars'),
  pbVarsBadge: byId('pb-vars-badge'),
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
  runLimit: byId<HTMLSelectElement>('run-limit'),
  runTags: byId<HTMLInputElement>('run-tags'),
  runSkipTags: byId<HTMLInputElement>('run-skip-tags'),
  runVaultPassword: byId<HTMLInputElement>('run-vault-password'),
  runExtraVars: byId<HTMLTextAreaElement>('run-extra-vars'),
  syntaxBtn: byId<HTMLButtonElement>('syntax-btn'),
  lintBtn: byId<HTMLButtonElement>('lint-btn'),
  checkBtn: byId<HTMLButtonElement>('check-btn'),
  applyBtn: byId<HTMLButtonElement>('apply-btn'),
  pbError: byId('pb-error'),

  pbBottomGrid: byId('pb-bottom-grid'),
  previewCard: byId('preview-card'),
  previewWarnings: byId('preview-warnings'),
  yamlPreview: byId('yaml-preview'),
  consoleTitle: byId('console-title'),
  consoleBadge: byId('console-badge'),
  applyFromCheckBtn: byId<HTMLButtonElement>('apply-from-check-btn'),
  runCancelBtn: byId<HTMLButtonElement>('run-cancel-btn'),
  consoleSearch: byId<HTMLInputElement>('console-search'),
  consoleCopyBtn: byId<HTMLButtonElement>('console-copy-btn'),
  consoleDownloadBtn: byId<HTMLButtonElement>('console-download-btn'),
  runSummary: byId('run-summary'),
  runNotice: byId('run-notice'),
  consoleOutput: byId('console-output'),
  historyList: byId('history-list'),
  historySearch: byId<HTMLInputElement>('history-search'),

  hostDialog: byId<HTMLDialogElement>('host-dialog'),
  hostForm: byId<HTMLFormElement>('host-form'),
  hostDialogTitle: byId('host-dialog-title'),
  hostCancelX: byId<HTMLButtonElement>('host-cancel-x'),
  hostName: byId<HTMLInputElement>('host-name'),
  hostGroups: byId('host-groups'),
  hostConnection: byId<HTMLSelectElement>('host-connection'),
  hostAddress: byId<HTMLInputElement>('host-address'),
  hostUser: byId<HTMLInputElement>('host-user'),
  hostPort: byId<HTMLInputElement>('host-port'),
  hostKeyfile: byId<HTMLInputElement>('host-keyfile'),
  hostProxyJump: byId<HTMLInputElement>('host-proxy-jump'),
  hostVars: byId<HTMLTextAreaElement>('host-vars'),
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
  sudoDialogTitle: byId('sudo-dialog-title'),
  sudoLead: byId('sudo-lead'),
  sudoPasswordLabel: byId('sudo-password-label'),
  sudoHint: byId('sudo-hint'),
  sudoRetryBtn: byId<HTMLButtonElement>('sudo-retry-btn'),

  groupVarsDialog: byId<HTMLDialogElement>('group-vars-dialog'),
  groupVarsForm: byId<HTMLFormElement>('group-vars-form'),
  groupVarsName: byId('group-vars-name'),
  groupVarsText: byId<HTMLTextAreaElement>('group-vars-text'),
  groupVarsError: byId('group-vars-error'),
  groupVarsCloseX: byId<HTMLButtonElement>('group-vars-close-x'),
  groupVarsCancelBtn: byId<HTMLButtonElement>('group-vars-cancel-btn'),
  groupVarsSaveBtn: byId<HTMLButtonElement>('group-vars-save-btn'),

  hostkeyDialog: byId<HTMLDialogElement>('hostkey-dialog'),
  hostkeyTitle: byId('hostkey-title'),
  hostkeyTarget: byId('hostkey-target'),
  hostkeyList: byId('hostkey-list'),
  hostkeyError: byId('hostkey-error'),
  hostkeyCloseX: byId<HTMLButtonElement>('hostkey-close-x'),
  hostkeyCloseBtn: byId<HTMLButtonElement>('hostkey-close-btn'),
  hostkeyTrustBtn: byId<HTMLButtonElement>('hostkey-trust-btn'),

  inventoryImportDialog: byId<HTMLDialogElement>('inventory-import-dialog'),
  inventoryImportForm: byId<HTMLFormElement>('inventory-import-form'),
  inventoryImportFile: byId<HTMLInputElement>('inventory-import-file'),
  inventoryImportText: byId<HTMLTextAreaElement>('inventory-import-text'),
  inventoryImportReplace: byId<HTMLInputElement>('inventory-import-replace'),
  inventoryImportError: byId('inventory-import-error'),
  inventoryImportCloseX: byId<HTMLButtonElement>('inventory-import-close-x'),
  inventoryImportCancelBtn: byId<HTMLButtonElement>('inventory-import-cancel-btn'),
  inventoryImportSubmit: byId<HTMLButtonElement>('inventory-import-submit'),

  playbookImportDialog: byId<HTMLDialogElement>('playbook-import-dialog'),
  playbookImportForm: byId<HTMLFormElement>('playbook-import-form'),
  playbookImportCloseX: byId<HTMLButtonElement>('playbook-import-close-x'),
  playbookImportCancelBtn: byId<HTMLButtonElement>('playbook-import-cancel-btn'),
  importableList: byId('importable-list'),
  importPlaybookName: byId<HTMLInputElement>('import-playbook-name'),
  importPlaybookTarget: byId<HTMLSelectElement>('import-playbook-target'),
  importPlaybookFile: byId<HTMLInputElement>('import-playbook-file'),
  importPlaybookYaml: byId<HTMLTextAreaElement>('import-playbook-yaml'),
  playbookImportError: byId('playbook-import-error'),
  playbookImportSubmit: byId<HTMLButtonElement>('playbook-import-submit'),

  revisionsDialog: byId<HTMLDialogElement>('revisions-dialog'),
  revisionsCloseX: byId<HTMLButtonElement>('revisions-close-x'),
  revisionsCloseBtn: byId<HTMLButtonElement>('revisions-close-btn'),
  revisionsList: byId('revisions-list'),
  revisionsDiffTitle: byId('revisions-diff-title'),
  revisionsDiff: byId('revisions-diff'),
  revisionsRestoreBtn: byId<HTMLButtonElement>('revisions-restore-btn'),
};

const hostSshFields = Array.from(document.querySelectorAll<HTMLElement>('#host-form .ssh-only'));

// ---------------------------------------------------------------- state

let inventory: Inventory = { groups: [], hosts: [] };
let playbooks: PlaybookSummary[] = [];
let activePlaybook: Playbook | null = null;
let savedSnapshot = '';
let pbScreen: 'list' | 'editor' = 'list';
let selectedTaskId: string | null = null;
const revealedTaskSettings = new Set<string>();
let selectedGroup = '__all__';
let editingHostName: string | null = null;

let pingRunning = false;
let pingRunId: string | null = null;
let pingToken: object | null = null;
let pingLogText = '';
let pingBecomePassword = '';
let currentSshPassphrase = '';
let currentSshPassword = '';

let consoleQuery = '';
let historyQuery = '';
let lintAvailable = false;
let runLimitValue = '';
let credentialMode: 'sudo' | 'passphrase' | 'ssh-password' = 'sudo';
let credentialContext:
  | { type: 'playbook'; kind: 'check' | 'apply' }
  | { type: 'ping'; hostName: string }
  | null = null;

let knownHostDialogHost: string | null = null;
let editingGroupName: string | null = null;
let importablePlaybooks: ImportablePlaybook[] = [];
let revisions: PlaybookRevisionSummary[] = [];
let selectedRevisionId: string | null = null;
let selectedRevision: PlaybookRevision | null = null;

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
    description: 'Could not load the module definition (the collection may not be installed).',
    category: 'Unavailable',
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
  const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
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
    let message = `Request failed (${response.status})`;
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

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function badgeLabel(status: RunStatus, durationMs: number): string {
  return `${STATUS_LABELS[status] ?? status} · ${formatDuration(durationMs)}`;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes}m ${rest}s`;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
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

function escapeWithHighlight(text: string, query: string): string {
  if (!query) return escapeHtml(text);
  const lower = text.toLowerCase();
  const needle = query.toLowerCase();
  let out = '';
  let pos = 0;
  while (true) {
    const index = lower.indexOf(needle, pos);
    if (index < 0) {
      out += escapeHtml(text.slice(pos));
      break;
    }
    out += escapeHtml(text.slice(pos, index));
    out += `<mark class="log-hit">${escapeHtml(text.slice(index, index + needle.length))}</mark>`;
    pos = index + needle.length;
  }
  return out;
}

function renderLog(container: HTMLElement, text: string, emptyMessage: string, query = ''): void {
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
      else if (/^(fatal|failed):/.test(line) || /^FATAL:/.test(line)) cls = 'log-fail';
      else if (/^skipping:/.test(line) || line.includes('...ignoring')) cls = 'log-skip';
      else if (/^PLAY RECAP|^TASK \[|^PLAY \[/.test(line)) cls = 'log-head';
      else if (/^ansible-playbook\[|^ansible\[|^localhost\s+:|^\S+\s+:\s+ok=/.test(line)) cls = 'log-recap';
      else if (/^(ERROR!|\[ERROR\]|WARNING:)/.test(line)) cls = /^WARNING:/.test(line) ? 'log-warn' : 'log-fail';
      else if (/^\+\+\+|^--- /.test(line)) cls = 'log-skip';
      else if (/^\+/.test(line)) cls = 'log-add';
      else if (/^-/.test(line)) cls = 'log-del';

      const escaped = escapeWithHighlight(line, query);
      return cls ? `<span class="${cls}">${escaped}</span>` : escaped;
    })
    .join('\n');

  container.innerHTML = html;
  container.scrollTop = container.scrollHeight;
}

interface RecapRow {
  host: string;
  ok: number;
  changed: number;
  unreachable: number;
  failed: number;
  skipped: number;
  rescued: number;
  ignored: number;
}

function parseRecap(text: string): RecapRow[] {
  const rows: RecapRow[] = [];
  const pattern =
    /^(\S+)\s+:\s+ok=(\d+)\s+changed=(\d+)\s+unreachable=(\d+)\s+failed=(\d+)\s+skipped=(\d+)\s+rescued=(\d+)\s+ignored=(\d+)/gm;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    rows.push({
      host: match[1],
      ok: Number(match[2]),
      changed: Number(match[3]),
      unreachable: Number(match[4]),
      failed: Number(match[5]),
      skipped: Number(match[6]),
      rescued: Number(match[7]),
      ignored: Number(match[8]),
    });
  }
  return rows;
}

function renderRunSummary(logText: string): void {
  const rows = parseRecap(logText);
  if (rows.length === 0) {
    els.runSummary.hidden = true;
    els.runSummary.innerHTML = '';
    return;
  }
  els.runSummary.hidden = false;
  els.runSummary.innerHTML = rows
    .map((row) => {
      const bad = row.failed > 0 || row.unreachable > 0;
      const stats = [
        `<span class="recap-stat ok">ok ${row.ok}</span>`,
        `<span class="recap-stat changed">changed ${row.changed}</span>`,
      ];
      if (row.failed > 0) stats.push(`<span class="recap-stat failed">failed ${row.failed}</span>`);
      if (row.unreachable > 0) stats.push(`<span class="recap-stat unreachable">unreachable ${row.unreachable}</span>`);
      if (row.skipped > 0) stats.push(`<span class="recap-stat">skipped ${row.skipped}</span>`);
      if (row.ignored > 0) stats.push(`<span class="recap-stat">ignored ${row.ignored}</span>`);
      return `<span class="recap-item${bad ? ' has-fail' : ''}"><span class="recap-host">${escapeHtml(row.host)}</span>${stats.join('')}</span>`;
    })
    .join('');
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
  lintAvailable = status.lint?.available === true;
  els.lintBtn.title = lintAvailable
    ? 'Check with ansible-lint'
    : 'ansible-lint not found (.venv/bin/pip install ansible-lint)';
  updateRunButtons();
  if (ansible.available) {
    els.ansibleStatus.className = 'status-pill ok';
    els.ansibleStatus.textContent = ansible.version ? `Ansible core ${ansible.version}` : 'Ansible ready';
    els.ansibleStatus.title = ansible.binary;
    els.setupWarning.hidden = true;
  } else {
    els.ansibleStatus.className = 'status-pill ng';
    els.ansibleStatus.textContent = 'Ansible not found';
    els.ansibleStatus.title = ansible.binary;
    els.setupWarning.hidden = false;
    els.setupWarning.innerHTML =
      'ansible-playbook was not found. Run <code>bash scripts/setup-ansible.sh</code> in the project folder, then restart the server.';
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
  if (activePlaybook) renderRunOptions();
  updateRunTargetLabel();
}

function renderGroups(): void {
  els.groupTotal.textContent = plural(inventory.groups.length, 'group');
  const rows: string[] = [];
  rows.push(`<div class="group-row${selectedGroup === '__all__' ? ' active' : ''}">
    <button type="button" class="group-select" data-select-group="__all__">
      <span class="group-name">All hosts</span>
      <span class="group-count">${inventory.hosts.length}</span>
    </button>
  </div>`);

  for (const group of inventory.groups) {
    const count = inventory.hosts.filter((host) => host.groups.includes(group.name)).length;
    const canDelete = count === 0 && inventory.groups.length > 1;
    const reason =
      count > 0
        ? 'Cannot delete a group that has hosts'
        : inventory.groups.length <= 1
          ? 'Cannot delete the last group'
          : 'Delete group';
    rows.push(`<div class="group-row${selectedGroup === group.name ? ' active' : ''}">
      <button type="button" class="group-select" data-select-group="${escapeHtml(group.name)}">
        <span class="group-name">${escapeHtml(group.name)}</span>
        <span class="group-count">${count}</span>
      </button>
      <button type="button" class="group-edit" data-edit-group-vars="${escapeHtml(group.name)}" title="Edit group variables" aria-label="Edit group variables for ${escapeHtml(group.name)}">✎</button>
      <button type="button" class="group-del" data-delete-group="${escapeHtml(group.name)}" title="${escapeHtml(reason)}" aria-label="Delete ${escapeHtml(group.name)}" ${canDelete ? '' : 'disabled'}>×</button>
    </div>`);
  }
  els.groupList.innerHTML = rows.join('');
}

function renderHosts(): void {
  const filtered =
    selectedGroup === '__all__'
      ? inventory.hosts
      : inventory.hosts.filter((host) => host.groups.includes(selectedGroup));
  els.hostsTitle.textContent = selectedGroup === '__all__' ? 'All Hosts' : `Group: ${selectedGroup}`;
  els.hostsCount.textContent = plural(filtered.length, 'host');

  if (inventory.hosts.length === 0) {
    els.hostList.innerHTML = `<div class="empty-state">
      <p>No hosts yet.</p>
      <button type="button" class="btn primary small" data-empty-add-host>+ Add Host</button>
    </div>`;
    return;
  }
  if (filtered.length === 0) {
    els.hostList.innerHTML = `<div class="empty-state">
      <p>No hosts in group "${escapeHtml(selectedGroup)}".</p>
      <button type="button" class="btn primary small" data-empty-add-host data-preset-group="${escapeHtml(selectedGroup)}">+ Add host to this group</button>
    </div>`;
    return;
  }

  els.hostList.innerHTML = filtered
    .map((host) => {
      const detail =
        host.connection === 'local'
          ? 'localhost (this machine)'
          : `${host.user ? `${host.user}@` : ''}${host.address || host.name}${host.port ? `:${host.port}` : ''}`;
      const keyInfo =
        host.connection === 'ssh' && host.keyFile
          ? `<span class="host-key" title="SSH private key">Key: ${escapeHtml(host.keyFile)}</span>`
          : '';
      const proxyInfo =
        host.connection === 'ssh' && host.proxyJump
          ? `<span class="host-key" title="ProxyJump">Via: ${escapeHtml(host.proxyJump)}</span>`
          : '';
      const hostKeyBtn =
        host.connection === 'ssh'
          ? `<button type="button" class="btn tiny secondary" data-host-action="hostkey" data-host-name="${escapeHtml(host.name)}">Host Keys</button>`
          : '';
      return `<div class="host-row">
        <div class="host-main">
          <div class="host-name">${escapeHtml(host.name)}</div>
          <div class="host-sub"><span>${escapeHtml(detail)}</span>${keyInfo}${proxyInfo}</div>
        </div>
        <span class="conn-badge ${host.connection}">${host.connection === 'local' ? 'Local' : 'SSH'}</span>
        <span class="group-badge">${escapeHtml(host.groups.join(', '))}</span>
        <div class="host-actions">
          <button type="button" class="btn tiny secondary" data-host-action="ping" data-host-name="${escapeHtml(host.name)}" ${pingRunning ? 'disabled' : ''}>Connection Test</button>
          ${hostKeyBtn}
          <button type="button" class="btn tiny secondary" data-host-action="edit" data-host-name="${escapeHtml(host.name)}">Edit</button>
          <button type="button" class="btn tiny danger-ghost" data-host-action="delete" data-host-name="${escapeHtml(host.name)}">Delete</button>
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
  els.hostDialogTitle.textContent = host ? 'Edit Host' : 'Add Host';
  hideHostError();

  const groupNames = inventory.groups.map((group) => group.name);
  const selectedGroups =
    host?.groups ??
    (presetGroup && groupNames.includes(presetGroup)
      ? [presetGroup]
      : groupNames.length > 0
        ? [groupNames[0]]
        : []);
  els.hostGroups.innerHTML = inventory.groups
    .map(
      (group) =>
        `<label class="check"><input type="checkbox" data-host-group value="${escapeHtml(group.name)}" ${selectedGroups.includes(group.name) ? 'checked' : ''} /><span>${escapeHtml(group.name)}</span></label>`,
    )
    .join('');

  els.hostName.value = host?.name ?? '';
  els.hostConnection.value = host?.connection ?? 'ssh';
  els.hostAddress.value = host && host.address && host.address !== host.name ? host.address : '';
  els.hostUser.value = host?.user ?? '';
  els.hostPort.value = host?.port ? String(host.port) : '';
  els.hostKeyfile.value = host?.keyFile ?? '';
  els.hostProxyJump.value = host?.proxyJump ?? '';
  els.hostVars.value = host?.vars ?? '';

  syncHostDialogConnection();
  els.hostDialog.showModal();
  els.hostName.focus();
}

async function startPing(hostName: string): Promise<void> {
  if (pingRunning) {
    showToast('A connection test is already running', 'error');
    return;
  }

  pingRunning = true;
  pingLogText = '';
  pingRunId = null;
  const token = {};
  pingToken = token;
  const checkBecome = els.pingBecomeCheck.checked;

  els.pingTitle.textContent = `Connection Test: ${hostName}`;
  setPingNotice('');
  renderLog(els.pingOutput, '', 'Starting connection test…');
  setBadge(els.pingBadge, 'running', 'Running…');
  els.pingCancel.hidden = false;
  els.pingCancel.disabled = false;
  renderHosts();

  try {
    const { id } = await api<{ id: string }>(
      '/api/runs',
      jsonRequest('POST', {
        kind: 'ping',
        hostName,
        checkBecome,
        becomePassword: checkBecome ? pingBecomePassword : '',
        sshPassphrase: currentSshPassphrase,
        sshPassword: currentSshPassword,
      }),
    );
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
        if (info.status === 'failed' || info.status === 'error') {
          if (requiresBecomePassword(pingLogText) && checkBecome) {
            openCredentialPrompt('sudo', { type: 'ping', hostName });
          } else if (requiresSshPassphrase(pingLogText)) {
            openCredentialPrompt('passphrase', { type: 'ping', hostName });
          } else if (requiresHostKeyTrust(pingLogText)) {
            void openKnownHostDialog(hostName);
          } else {
            handleAuthFailure(pingLogText, { type: 'ping', hostName }, setPingNotice);
          }
        }
      },
      onError: () => {
        if (pingToken !== token) return;
        pingToken = null;
        pingRunId = null;
        pingRunning = false;
        setBadge(els.pingBadge, 'error', 'Connection lost');
        els.pingCancel.hidden = true;
        renderHosts();
      },
    });
  } catch (error) {
    pingToken = null;
    pingRunning = false;
    pingRunId = null;
    els.pingCancel.hidden = true;
    setBadge(els.pingBadge, 'failed', 'Failed to start');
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
    vars: playbook.vars ?? '',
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
  return window.confirm('You have unsaved changes. Discard them and continue?');
}

function refreshDirtyUi(): void {
  if (!activePlaybook) {
    els.pbSaveState.textContent = '';
    return;
  }
  const dirty = isDirty();
  els.pbSaveState.textContent = dirty ? 'Unsaved changes' : 'Saved';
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
  els.lintBtn.disabled = disabled || !lintAvailable;
  els.checkBtn.disabled = disabled;
  els.applyBtn.disabled = disabled;
  if (els.applyFromCheckBtn) {
    els.applyFromCheckBtn.disabled = disabled;
  }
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
      const modeLabel = playbook.mode === 'builder' ? 'Builder' : 'YAML';
      return `<button type="button" class="pb-card" data-playbook-id="${escapeHtml(playbook.id)}">
        <span class="pb-card-main">
          <span class="pb-card-name">${escapeHtml(playbook.name)}</span>
          <span class="pb-card-file">playbooks/${escapeHtml(playbook.name)}.yml</span>
        </span>
        <span class="pb-target">${escapeHtml(playbook.target)}</span>
        <span class="pb-card-meta">${plural(playbook.taskCount, 'task')} · ${modeLabel} · updated ${escapeHtml(formatTime(playbook.updatedAt))}</span>
        <span class="pb-card-open" aria-hidden="true">→</span>
      </button>`;
    })
    .join('');
}

function hostDetail(host: InventoryHost): string {
  return host.connection === 'local'
    ? 'This machine'
    : `${host.user ? `${host.user}@` : ''}${host.address || host.name}${host.port ? `:${host.port}` : ''}`;
}

function targetExistsInInventory(target: string): boolean {
  return (
    target === 'all' ||
    inventory.groups.some((group) => group.name === target) ||
    inventory.hosts.some((host) => host.name === target)
  );
}

function inventoryTargetOptionsHtml(selected: string, emptyLabel?: string): string {
  const parts: string[] = [];
  if (emptyLabel !== undefined) {
    parts.push(`<option value="">${escapeHtml(emptyLabel)}</option>`);
  }
  parts.push('<option value="all">All hosts (all)</option>');

  if (inventory.groups.length > 0) {
    parts.push('<optgroup label="Groups">');
    for (const group of inventory.groups) {
      const count = inventory.hosts.filter((host) => host.groups.includes(group.name)).length;
      parts.push(
        `<option value="${escapeHtml(group.name)}">${escapeHtml(group.name)} (${plural(count, 'host')})</option>`,
      );
    }
    parts.push('</optgroup>');
  }

  if (inventory.hosts.length > 0) {
    parts.push('<optgroup label="Hosts">');
    for (const host of inventory.hosts) {
      parts.push(
        `<option value="${escapeHtml(host.name)}">${escapeHtml(host.name)} (${escapeHtml(hostDetail(host))})</option>`,
      );
    }
    parts.push('</optgroup>');
  }

  if (selected !== '' && !targetExistsInInventory(selected)) {
    parts.push(
      `<option value="${escapeHtml(selected)}">${escapeHtml(selected)} (not in inventory)</option>`,
    );
  }
  return parts.join('');
}

function renderPlaybookTargetOptions(): void {
  const selected = activePlaybook?.target ?? 'all';
  els.pbTarget.innerHTML = inventoryTargetOptionsHtml(selected);
  els.pbTarget.value = selected;
}

function describeTarget(target: string): string {
  if (target === 'all') {
    return `All hosts (all) (${plural(inventory.hosts.length, 'host')})`;
  }
  if (inventory.groups.some((group) => group.name === target)) {
    const hosts = inventory.hosts.filter((host) => host.groups.includes(target));
    const names = hosts.map((host) => host.name).join(', ');
    return `Group: ${target}${hosts.length > 0 ? ` (${names})` : ' (no hosts)'}`;
  }
  const host = inventory.hosts.find((item) => item.name === target);
  if (host) return `Host: ${host.name} (${hostDetail(host)})`;
  return `Target not found: ${target}`;
}

function renderRunOptions(): void {
  if (!activePlaybook) return;
  if (runLimitValue !== '' && !targetExistsInInventory(runLimitValue)) {
    runLimitValue = '';
  }
  els.runLimit.innerHTML = inventoryTargetOptionsHtml(
    runLimitValue,
    `Do not limit (Playbook target: ${activePlaybook.target})`,
  );
  els.runLimit.value = runLimitValue;
  updateRunTargetLabel();
}

function resetRunOptions(): void {
  runLimitValue = '';
  els.runLimit.value = '';
  els.runTags.value = '';
  els.runSkipTags.value = '';
  els.runExtraVars.value = '';
  els.runVaultPassword.value = '';
  els.runPassword.value = '';
}

function updateRunTargetLabel(): void {
  const playbook = activePlaybook;
  if (!playbook) {
    els.runTargetLabel.textContent = '—';
    return;
  }
  const base = describeTarget(playbook.target);
  els.runTargetLabel.textContent = runLimitValue
    ? `${base} → limit: ${describeTarget(runLimitValue)}`
    : base;
}

function nameWarning(playbook: Playbook): string {
  const errors: string[] = [];
  if (!isValidPlaybookName(playbook.name.trim())) {
    errors.push('Playbook name must use letters, numbers, _ and -');
  }
  if (!targetExistsInInventory(playbook.target)) {
    errors.push('Target (group or host) does not exist');
  }
  return errors.join(' / ');
}

function taskSettingKey(taskId: string, kind: 'param' | 'advanced', name: string): string {
  return `${taskId}:${kind}:${name}`;
}

function isTaskFieldConfigured(task: PlaybookTask, field: ModuleField): boolean {
  if (field.required) return true;
  const raw = task.params[field.name];
  const def = fieldDefault(field);
  if (field.type === 'boolean') {
    return typeof raw === 'boolean' && raw !== (def === true);
  }
  if (raw === undefined || raw === null) return false;
  const text = String(raw);
  if (text.trim() === '') return false;
  if (typeof def === 'string' && text === def) return false;
  return true;
}

function isTaskFieldVisible(task: PlaybookTask, field: ModuleField): boolean {
  return (
    isTaskFieldConfigured(task, field) ||
    revealedTaskSettings.has(taskSettingKey(task.id, 'param', field.name))
  );
}

function renderTaskField(
  task: PlaybookTask,
  field: ModuleField,
  taskIndex: number,
  removable: boolean,
): string {
  const id = `tf-${taskIndex}-${field.name}`;
  const raw = getFieldValue(field, task.params);
  const required = field.required ? '<span class="req">Required</span>' : '';
  const removeBtn = removable
    ? `<button type="button" class="setting-remove" data-remove-param="${escapeHtml(field.name)}" title="Remove setting" aria-label="Remove ${escapeHtml(field.label)} setting">Remove</button>`
    : '';

  if (field.type === 'boolean') {
    return `<div class="field field-check setting-item">
      <div class="field-head field-check-head">
        <div class="setting-label-wrap">
          <label class="check" for="${id}">
            <input type="checkbox" id="${id}" data-param="${escapeHtml(field.name)}" ${raw === true ? 'checked' : ''} />
            <span>${escapeHtml(field.label)}</span>
          </label>
          ${required}
        </div>
        ${removeBtn}
      </div>
      ${field.help ? `<p class="hint">${escapeHtml(field.help)}</p>` : ''}
    </div>`;
  }

  const value = typeof raw === 'string' ? raw : '';
  const isTextarea = field.type === 'textarea' || field.type === 'yaml';
  const placeholder = escapeHtml(
    field.placeholder ?? (field.type === 'yaml' ? '{"key": "value"} or YAML' : ''),
  );
  let control: string;

  if (isTextarea) {
    const rows = field.rows ?? (field.type === 'yaml' ? 4 : 3);
    control = `<textarea id="${id}" data-param="${escapeHtml(field.name)}" rows="${rows}" placeholder="${placeholder}" spellcheck="false">${escapeHtml(value)}</textarea>`;
  } else if (field.type === 'select') {
    const optionsHtml: string[] = [];
    if (field.allowEmpty) {
      optionsHtml.push(`<option value="" ${value === '' ? 'selected' : ''}>(Not set)</option>`);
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
  return `<div class="field setting-item${span}">
    <div class="field-head">
      <div class="setting-label-wrap">
        <label for="${id}">${escapeHtml(field.label)}</label>
        ${required}
      </div>
      ${removeBtn}
    </div>
    ${control}
    ${field.help ? `<p class="hint">${escapeHtml(field.help)}</p>` : ''}
  </div>`;
}

type AdvancedKey =
  | 'when'
  | 'loop'
  | 'register'
  | 'become'
  | 'delegateTo'
  | 'tags'
  | 'until'
  | 'retries'
  | 'delay'
  | 'changedWhen'
  | 'failedWhen'
  | 'runOnce'
  | 'noLog'
  | 'ignoreErrors';

interface AdvancedOptionDef {
  key: AdvancedKey;
  label: string;
  description: string;
  kind: 'text' | 'textarea' | 'select' | 'checkbox';
  placeholder?: string;
  hint?: string;
}

const ADVANCED_OPTIONS: AdvancedOptionDef[] = [
  {
    key: 'when',
    label: 'Run condition (when)',
    description: 'Run this task only when the condition is true',
    kind: 'text',
    placeholder: "ansible_os_family == 'Debian'",
  },
  {
    key: 'loop',
    label: 'Loop items (loop)',
    description: 'Repeat the task for each item',
    kind: 'textarea',
    placeholder: 'One item per line, e.g.\ngit\ncurl',
    hint: 'One item per line (commas also work). Reference {{ item }} inside parameters.',
  },
  {
    key: 'register',
    label: 'Save result to variable (register)',
    description: 'Store the task result in a variable',
    kind: 'text',
    placeholder: 'result',
  },
  {
    key: 'become',
    label: 'Per-task sudo (become)',
    description: 'Override the Playbook sudo setting for this task',
    kind: 'select',
  },
  {
    key: 'delegateTo',
    label: 'Delegate to host (delegate_to)',
    description: 'Run this task on another host',
    kind: 'text',
    placeholder: 'localhost',
  },
  {
    key: 'tags',
    label: 'Tags (comma separated)',
    description: 'Select the task by tag with --tags / --skip-tags',
    kind: 'text',
    placeholder: 'setup, web',
  },
  {
    key: 'until',
    label: 'Retry until condition (until)',
    description: 'Retry until this condition is true',
    kind: 'text',
    placeholder: 'result.rc == 0',
  },
  {
    key: 'retries',
    label: 'Retries (retries)',
    description: 'Number of retry attempts',
    kind: 'text',
    placeholder: '3',
  },
  {
    key: 'delay',
    label: 'Retry delay in seconds (delay)',
    description: 'Seconds to wait between retries',
    kind: 'text',
    placeholder: '5',
  },
  {
    key: 'changedWhen',
    label: 'Changed condition (changed_when)',
    description: 'Custom condition for reporting changed',
    kind: 'text',
    placeholder: 'false',
  },
  {
    key: 'failedWhen',
    label: 'Failed condition (failed_when)',
    description: 'Custom condition for reporting failure',
    kind: 'text',
    placeholder: 'false',
  },
  {
    key: 'runOnce',
    label: 'Run once (run_once)',
    description: 'Run the task only once per play',
    kind: 'checkbox',
  },
  {
    key: 'noLog',
    label: 'Hide values in logs (no_log)',
    description: 'Do not log parameter values',
    kind: 'checkbox',
  },
  {
    key: 'ignoreErrors',
    label: 'Ignore errors (ignore_errors)',
    description: 'Continue even if the task fails',
    kind: 'checkbox',
  },
];

function isAdvancedConfigured(task: PlaybookTask, key: AdvancedKey): boolean {
  switch (key) {
    case 'become':
      return task.become === 'yes' || task.become === 'no';
    case 'runOnce':
      return task.runOnce === true;
    case 'noLog':
      return task.noLog === true;
    case 'ignoreErrors':
      return task.ignoreErrors === true;
    case 'when':
      return (task.when ?? '').trim() !== '';
    case 'loop':
      return (task.loop ?? '').trim() !== '';
    case 'register':
      return (task.register ?? '').trim() !== '';
    case 'delegateTo':
      return (task.delegateTo ?? '').trim() !== '';
    case 'tags':
      return (task.tags ?? '').trim() !== '';
    case 'until':
      return (task.until ?? '').trim() !== '';
    case 'retries':
      return (task.retries ?? '').trim() !== '';
    case 'delay':
      return (task.delay ?? '').trim() !== '';
    case 'changedWhen':
      return (task.changedWhen ?? '').trim() !== '';
    case 'failedWhen':
      return (task.failedWhen ?? '').trim() !== '';
  }
}

function isAdvancedVisible(task: PlaybookTask, key: AdvancedKey): boolean {
  return (
    isAdvancedConfigured(task, key) ||
    revealedTaskSettings.has(taskSettingKey(task.id, 'advanced', key))
  );
}

function renderAdvancedField(task: PlaybookTask, option: AdvancedOptionDef, taskIndex: number): string {
  const id = `tf-${taskIndex}-${option.key}`;
  const removeBtn = `<button type="button" class="setting-remove" data-remove-advanced="${option.key}" title="Remove setting" aria-label="Remove ${escapeHtml(option.label)} setting">Remove</button>`;
  const hint = option.hint ? `<p class="hint">${escapeHtml(option.hint)}</p>` : '';

  if (option.kind === 'checkbox') {
    const checked = task[option.key] === true;
    return `<div class="field field-check setting-item">
      <div class="field-head field-check-head">
        <div class="setting-label-wrap">
          <label class="check" for="${id}">
            <input type="checkbox" id="${id}" data-advanced="${option.key}" ${checked ? 'checked' : ''} />
            <span>${escapeHtml(option.label)}</span>
          </label>
        </div>
        ${removeBtn}
      </div>
      ${hint}
    </div>`;
  }

  if (option.kind === 'select') {
    const value = task.become ?? '';
    return `<div class="field setting-item">
      <div class="field-head">
        <div class="setting-label-wrap">
          <label for="${id}">${escapeHtml(option.label)}</label>
        </div>
        ${removeBtn}
      </div>
      <select id="${id}" data-advanced="${option.key}">
        <option value="" ${value === '' ? 'selected' : ''}>Follow Playbook setting</option>
        <option value="yes" ${value === 'yes' ? 'selected' : ''}>Enable</option>
        <option value="no" ${value === 'no' ? 'selected' : ''}>Disable</option>
      </select>
      ${hint}
    </div>`;
  }

  if (option.kind === 'textarea') {
    const value = (task[option.key] as string | undefined) ?? '';
    return `<div class="field setting-item span-2">
      <div class="field-head">
        <div class="setting-label-wrap">
          <label for="${id}">${escapeHtml(option.label)}</label>
        </div>
        ${removeBtn}
      </div>
      <textarea id="${id}" data-advanced="${option.key}" rows="3" placeholder="${escapeHtml(option.placeholder ?? '')}" spellcheck="false">${escapeHtml(value)}</textarea>
      ${hint}
    </div>`;
  }

  const value = (task[option.key] as string | undefined) ?? '';
  return `<div class="field setting-item">
    <div class="field-head">
      <div class="setting-label-wrap">
        <label for="${id}">${escapeHtml(option.label)}</label>
      </div>
      ${removeBtn}
    </div>
    <input type="text" id="${id}" data-advanced="${option.key}" value="${escapeHtml(value)}" placeholder="${escapeHtml(option.placeholder ?? '')}" spellcheck="false" />
    ${hint}
  </div>`;
}

function renderSettingPicker(
  taskIndex: number,
  kind: 'param' | 'advanced',
  options: Array<{ value: string; label: string; help?: string }>,
): string {
  if (options.length === 0) {
    const label = kind === 'param' ? 'module parameters' : 'advanced settings';
    return `<p class="hint setting-add-done">All ${label} are already shown.</p>`;
  }
  const title = kind === 'param' ? 'Add module parameter' : 'Add advanced setting';
  const attr = kind === 'param' ? 'data-pick-param' : 'data-pick-advanced';
  const list = options
    .map(
      (option) => `<button type="button" class="setting-option" ${attr}="${escapeHtml(option.value)}">
        <span class="setting-option-name">${escapeHtml(option.label)}</span>
        ${option.help ? `<span class="setting-option-help">${escapeHtml(option.help)}</span>` : ''}
      </button>`,
    )
    .join('');
  return `<details class="setting-picker">
    <summary>
      <span class="setting-picker-plus" aria-hidden="true">+</span>
      <span>${title}</span>
      <span class="setting-picker-count">${options.length}</span>
    </summary>
    <div class="setting-picker-body">
      <input type="search" id="tf-${taskIndex}-filter-${kind}" class="setting-picker-search" placeholder="Filter by name or description…" aria-label="Filter ${kind === 'param' ? 'module parameters' : 'advanced settings'}" data-setting-filter="${kind}" autocomplete="off" spellcheck="false" />
      <div class="setting-picker-list">${list}</div>
      <p class="hint setting-picker-empty" hidden>No matching settings.</p>
    </div>
  </details>`;
}

function focusTaskSetting(taskIndex: number, name: string): void {
  const id = `tf-${taskIndex}-${name}`;
  window.requestAnimationFrame(() => {
    const el = document.getElementById(id);
    if (el instanceof HTMLElement) el.focus();
  });
}

function renderTaskList(): void {
  if (!activePlaybook) return;
  const tasks = activePlaybook.tasks;
  if (tasks.length === 0) {
    els.taskList.innerHTML = '<div class="task-list-empty">No tasks</div>';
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
          <span class="task-item-name" data-task-summary>${escapeHtml(task.name || '(Untitled task)')}</span>
          <span class="task-item-module">${escapeHtml(mod?.label ?? task.module)}</span>
        </span>
        <span class="task-item-error" title="Needs fixes" ${hasError ? '' : 'hidden'}>!</span>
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
        ? 'Click "+ Add Task" on the left to add your first task.'
        : 'Select a task from the list on the left to edit it.'
    }</div>`;
    return;
  }

  const task = tasks[index];
  const mod = moduleForTask(task);
  const visibleFields = mod.fields.filter((field) => isTaskFieldVisible(task, field));
  const hiddenFields = mod.fields.filter((field) => !isTaskFieldVisible(task, field));
  const fieldsHtml = visibleFields
    .map((field) => renderTaskField(task, field, index, !field.required))
    .join('');
  const paramPicker = renderSettingPicker(
    index,
    'param',
    hiddenFields.map((field) => ({
      value: field.name,
      label: field.label,
      help: field.help ?? `${field.type} parameter`,
    })),
  );
  const visibleAdvanced = ADVANCED_OPTIONS.filter((option) => isAdvancedVisible(task, option.key));
  const hiddenAdvanced = ADVANCED_OPTIONS.filter((option) => !isAdvancedVisible(task, option.key));
  const advancedHtml = visibleAdvanced
    .map((option) => renderAdvancedField(task, option, index))
    .join('');
  const advancedPicker = renderSettingPicker(
    index,
    'advanced',
    hiddenAdvanced.map((option) => ({
      value: option.key,
      label: option.label,
      help: option.description,
    })),
  );
  const caution = moduleCaution(task.module);
  const cautionHtml = caution
    ? `<div class="task-caution"><strong>Caution:</strong> ${escapeHtml(caution)}</div>`
    : '';

  els.taskDetail.innerHTML = `<div class="task-detail-head">
      <div>
        <div class="task-detail-title">Task ${index + 1}</div>
        <div class="task-detail-module">${escapeHtml(task.module)}</div>
      </div>
      <div class="task-head-actions">
        <button type="button" class="icon-btn" data-task-action="up" title="Move up" ${index === 0 ? 'disabled' : ''}>↑ Up</button>
        <button type="button" class="icon-btn" data-task-action="down" title="Move down" ${index === tasks.length - 1 ? 'disabled' : ''}>↓ Down</button>
        <button type="button" class="icon-btn" data-task-action="duplicate" title="Duplicate">Duplicate</button>
        <button type="button" class="icon-btn danger" data-task-action="delete" title="Delete">Delete</button>
      </div>
    </div>
    <div class="task-detail-body">
      <div class="task-name-row">
        <div class="field">
          <div class="field-head">
            <div class="setting-label-wrap">
              <label for="tf-${index}-name">Task name</label>
              <span class="req">Required</span>
            </div>
          </div>
          <input type="text" id="tf-${index}-name" data-task-name value="${escapeHtml(task.name)}" placeholder="Task description" spellcheck="false" />
        </div>
        <span class="module-chip">${escapeHtml(mod?.label ?? task.module)}</span>
      </div>
      ${cautionHtml}
      <div class="task-settings-section">
        <div class="task-settings-head">
          <div>
            <div class="task-settings-title">Module settings</div>
            <p class="task-settings-desc">Only required parameters and parameters you have added are shown.</p>
          </div>
          <span class="task-settings-count">${visibleFields.length} shown</span>
        </div>
        ${fieldsHtml ? `<div class="fields task-fields">${fieldsHtml}</div>` : '<p class="hint settings-empty">No module settings configured.</p>'}
        ${paramPicker}
      </div>
      <div class="task-settings-section">
        <div class="task-settings-head">
          <div>
            <div class="task-settings-title">Advanced settings</div>
            <p class="task-settings-desc">Optional behavior such as conditions, loops, tags, and retries.</p>
          </div>
          <span class="task-settings-count">${visibleAdvanced.length} configured</span>
        </div>
        ${advancedHtml ? `<div class="fields task-fields">${advancedHtml}</div>` : '<p class="hint settings-empty">No advanced settings configured.</p>'}
        ${advancedPicker}
      </div>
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
      ? 'Click "+ Add Task" to add your first task.'
      : plural(tasks.length, 'task');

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
    for (const error of taskErrors) errors.push(`Task ${index + 1}: ${error}`);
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
  els.previewWarnings.textContent = errors.length > 0 ? `Needs fixes: ${errors.length}` : '';
  els.previewWarnings.title = errors.join('\n');
}

function updatePreview(): void {
  if (!activePlaybook || activePlaybook.mode !== 'builder') return;
  els.yamlPreview.innerHTML = highlightYaml(generatePlaybookYaml(activePlaybook, lookupForPlaybook(activePlaybook)));
}

function afterPlaybookChange(structural = false): void {
  if (!activePlaybook) return;
  if (!runRunning) els.applyFromCheckBtn.hidden = true;
  els.pbFileName.textContent = activePlaybook.name || '…';
  els.pbCrumbName.textContent = activePlaybook.name || '(Untitled)';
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

function updatePlaybookVarsBadge(playbook: Playbook): void {
  const lines = (playbook.vars ?? '')
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim();
      return trimmed !== '' && !trimmed.startsWith('#');
    }).length;
  els.pbVarsBadge.hidden = lines === 0;
  els.pbVarsBadge.textContent = lines > 0 ? plural(lines, 'line') : '';
}

function renderEditorAll(): void {
  const playbook = activePlaybook;
  if (!playbook) return;

  els.pbName.value = playbook.name;
  els.pbFileName.textContent = playbook.name || '…';
  els.pbCrumbName.textContent = playbook.name || '(Untitled)';
  els.pbBecome.checked = playbook.become;
  els.pbVars.value = playbook.vars ?? '';
  els.pbVarsDetails.open = (playbook.vars ?? '').trim() !== '';
  updatePlaybookVarsBadge(playbook);
  renderPlaybookTargetOptions();
  els.pbTarget.value = playbook.target;

  const builder = playbook.mode === 'builder';
  els.pbVarsDetails.hidden = !builder;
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

  renderRunOptions();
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
    resetRunOptions();
    els.applyFromCheckBtn.hidden = true;
    els.runSummary.hidden = true;
    setRunNotice('');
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
    resetRunOptions();
    els.applyFromCheckBtn.hidden = true;
    els.runSummary.hidden = true;
    setRunNotice('');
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
    vars: playbook.vars ?? '',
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
    els.pbVars.value = saved.vars ?? '';
    els.pbVarsDetails.hidden = saved.mode !== 'builder';
    updatePlaybookVarsBadge(saved);
    if (saved.mode === 'builder') {
      renderTasks();
    } else {
      els.yamlEditor.value = saved.yaml;
      els.yamlWarnings.textContent = nameWarning(saved);
    }
    refreshDirtyUi();
    renderRunOptions();
    updateRunTargetLabel();
    await refreshPlaybookList();
    if (!silent) showToast('Saved');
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
    showToast('Cannot delete while a run is in progress', 'error');
    return;
  }
  const name = activePlaybook.name;
  if (!window.confirm(`Delete Playbook "${name}"?\nplaybooks/${name}.yml will also be deleted.`)) return;
  try {
    await api(`/api/playbooks/${encodeURIComponent(activePlaybook.id)}`, { method: 'DELETE' });
    activePlaybook = null;
    savedSnapshot = '';
    selectedTaskId = null;
    pbScreen = 'list';
    resetRunOptions();
    await refreshPlaybookList();
    updatePlaybookScreens();
    renderPlaybookList();
    showToast('Playbook deleted');
  } catch (error) {
    showToast(errorMessage(error), 'error');
  }
}

async function setPlaybookMode(mode: PlaybookMode): Promise<void> {
  if (!activePlaybook || activePlaybook.mode === mode) return;

  if (mode === 'yaml') {
    activePlaybook.yaml = generatePlaybookYaml(activePlaybook, lookupForPlaybook(activePlaybook));
    activePlaybook.mode = 'yaml';
    renderEditorAll();
    return;
  }

  const playbook = activePlaybook;
  const generated = generatePlaybookYaml(playbook, lookupForPlaybook(playbook));
  if (playbook.yaml.trim() !== generated.trim()) {
    let parsed: PlaybookYamlParseResult;
    try {
      parsed = await api<PlaybookYamlParseResult>(
        '/api/playbooks/parse-yaml',
        jsonRequest('POST', { yaml: playbook.yaml }),
      );
    } catch (error) {
      if (activePlaybook !== playbook) return;
      const message = errorMessage(error);
      showPlaybookError(message);
      showToast(message, 'error');
      return;
    }
    if (activePlaybook !== playbook || playbook.mode !== 'yaml') return;
    await ensureModuleDefs(parsed.tasks.map((task) => task.module));
    if (activePlaybook !== playbook || playbook.mode !== 'yaml') return;

    if (parsed.name !== undefined) playbook.name = parsed.name;
    playbook.target = parsed.target;
    playbook.become = parsed.become;
    playbook.vars = parsed.vars ?? '';
    playbook.tasks = parsed.tasks;
    playbook.mode = 'builder';
    playbook.yaml = '';
    selectedTaskId = parsed.tasks[0]?.id ?? null;
    for (const key of [...revealedTaskSettings]) {
      if (!parsed.tasks.some((task) => key.startsWith(`${task.id}:`))) {
        revealedTaskSettings.delete(key);
      }
    }
    hidePlaybookError();
    els.applyFromCheckBtn.hidden = true;
    renderEditorAll();
    showToast('Converted YAML edits into Builder mode');
    return;
  }

  playbook.mode = 'builder';
  playbook.yaml = generated;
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
  if (target instanceof HTMLInputElement && target.dataset.settingFilter) {
    const picker = target.closest('.setting-picker');
    if (!picker) return;
    const query = target.value.trim().toLowerCase();
    let visible = 0;
    for (const option of picker.querySelectorAll<HTMLElement>('.setting-option')) {
      const match = query === '' || (option.textContent ?? '').toLowerCase().includes(query);
      option.hidden = !match;
      if (match) visible += 1;
    }
    const empty = picker.querySelector<HTMLElement>('.setting-picker-empty');
    if (empty) empty.hidden = visible > 0;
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
    if (summary) summary.textContent = target.value || '(Untitled task)';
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
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const tasks = activePlaybook.tasks;
  const task = tasks.find((item) => item.id === selectedTaskId);
  if (!task) return;

  const pickParamBtn = target.closest<HTMLElement>('[data-pick-param]');
  if (pickParamBtn) {
    const paramName = pickParamBtn.dataset.pickParam;
    if (!paramName) return;
    revealedTaskSettings.add(taskSettingKey(task.id, 'param', paramName));
    renderTaskDetail();
    focusTaskSetting(tasks.indexOf(task), paramName);
    return;
  }

  const pickAdvancedBtn = target.closest<HTMLElement>('[data-pick-advanced]');
  if (pickAdvancedBtn) {
    const key = pickAdvancedBtn.dataset.pickAdvanced as AdvancedKey;
    if (!key || !ADVANCED_OPTIONS.some((option) => option.key === key)) return;
    revealedTaskSettings.add(taskSettingKey(task.id, 'advanced', key));
    renderTaskDetail();
    focusTaskSetting(tasks.indexOf(task), key);
    return;
  }

  const removeParamBtn = target.closest<HTMLElement>('[data-remove-param]');
  if (removeParamBtn) {
    const paramName = removeParamBtn.dataset.removeParam;
    if (!paramName) return;
    const field = moduleForTask(task).fields.find((item) => item.name === paramName);
    if (!field || field.required) return;
    delete task.params[paramName];
    revealedTaskSettings.delete(taskSettingKey(task.id, 'param', paramName));
    afterPlaybookChange(true);
    return;
  }

  const removeAdvancedBtn = target.closest<HTMLElement>('[data-remove-advanced]');
  if (removeAdvancedBtn) {
    const key = removeAdvancedBtn.dataset.removeAdvanced as AdvancedKey;
    if (!ADVANCED_OPTIONS.some((option) => option.key === key)) return;
    switch (key) {
      case 'when':
        task.when = '';
        break;
      case 'loop':
        task.loop = '';
        break;
      case 'register':
        task.register = '';
        break;
      case 'become':
        delete task.become;
        break;
      case 'delegateTo':
        task.delegateTo = '';
        break;
      case 'tags':
        task.tags = '';
        break;
      case 'until':
        task.until = '';
        break;
      case 'retries':
        task.retries = '';
        break;
      case 'delay':
        task.delay = '';
        break;
      case 'changedWhen':
        task.changedWhen = '';
        break;
      case 'failedWhen':
        task.failedWhen = '';
        break;
      case 'runOnce':
        task.runOnce = false;
        break;
      case 'noLog':
        task.noLog = false;
        break;
      case 'ignoreErrors':
        task.ignoreErrors = false;
        break;
    }
    revealedTaskSettings.delete(taskSettingKey(task.id, 'advanced', key));
    afterPlaybookChange(true);
    return;
  }

  const button = target.closest<HTMLElement>('[data-task-action]');
  if (!button) return;
  const index = tasks.findIndex((item) => item.id === selectedTaskId);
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
    const label = tasks[index].name || '(Untitled task)';
    if (!window.confirm(`Delete task "${label}"?`)) return;
    for (const key of [...revealedTaskSettings]) {
      if (key.startsWith(`${tasks[index].id}:`)) revealedTaskSettings.delete(key);
    }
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
      '<div class="empty-state">No matching modules. Try a different search.</div>';
    return;
  }

  const shown = filtered.slice(0, 240);
  const html = shown
    .map((mod) => {
      const caution = moduleCaution(mod.name);
      const cautionBadge = caution
        ? `<span class="module-caution" title="${escapeHtml(caution)}">Caution</span>`
        : '';
      return `<button type="button" class="module-item" data-module-name="${escapeHtml(mod.name)}">
        <span class="module-icon">${iconSvg(mod.icon)}</span>
        <span class="module-text">
          <span class="module-label">${escapeHtml(mod.label)}<span class="module-category">${escapeHtml(mod.category)}</span>${cautionBadge}</span>
          <span class="module-desc">${escapeHtml(mod.description)}</span>
          <span class="module-fqcn">${escapeHtml(mod.name)}</span>
        </span>
      </button>`;
    })
    .join('');
  const more =
    filtered.length > shown.length
      ? `<div class="module-more-note">${plural(filtered.length - shown.length, 'more module')}. Narrow the list with search.</div>`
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
  /sudo:.*パスワード/,
  /パスワードが必要です/,
  /パスワード入力が必要/,
  /[0-9]+ 回間違ったパスワード/,
  /間違ったパスワード/,
];

const SSH_PASSPHRASE_PATTERNS = [
  /Enter passphrase/i,
  /incorrect passphrase/i,
  /bad passphrase/i,
  /Load key .*(?:passphrase|decrypt|invalid format)/i,
  /SSH鍵のパスフレーズ/,
];

const HOSTKEY_PATTERNS = [
  /Host key verification failed/i,
  /No .* host key is known/i,
  /Host key is not known/i,
  /Using a SSH password instead of a key is not possible because Host Key checking/i,
];

const HOSTKEY_CHANGED_PATTERN = /REMOTE HOST IDENTIFICATION HAS CHANGED|Host key for .* has changed/i;
const SSH_PASSWORD_PROMPT_PATTERN =
  /Permission denied \([^)]*(?:password|keyboard-interactive)[^)]*\)|Invalid\/incorrect (?:username\/)?password|Permission denied, please try again/i;
const SSHPASS_MISSING_PATTERN = /must install the sshpass program|sshpass (?:is )?not (?:found|installed)|sshpass: command not found/i;
const PUBKEY_DENIED_PATTERN = /Permission denied \([^)]*publickey[^)]*\)/i;
const KEY_FILE_WARNING_PATTERN =
  /UNPROTECTED PRIVATE KEY FILE|Permissions .* are too open|Load key .*: Permission denied|Load key .*: No such file or directory|Could not resolve hostname|No such file or directory.*IdentityFile/i;

function setRunNotice(message: string): void {
  els.runNotice.textContent = message;
  els.runNotice.hidden = message === '';
}

function setPingNotice(message: string): void {
  els.pingNotice.textContent = message;
  els.pingNotice.hidden = message === '';
}

function requiresBecomePassword(logText: string): boolean {
  return BECOME_PASSWORD_PATTERNS.some((pattern) => pattern.test(logText));
}

function requiresSshPassphrase(logText: string): boolean {
  return SSH_PASSPHRASE_PATTERNS.some((pattern) => pattern.test(logText));
}

function requiresHostKeyTrust(logText: string): boolean {
  return HOSTKEY_PATTERNS.some((pattern) => pattern.test(logText)) && !HOSTKEY_CHANGED_PATTERN.test(logText);
}

function showCredentialError(message: string): void {
  els.sudoError.textContent = message;
  els.sudoError.hidden = false;
}

function hideCredentialError(): void {
  els.sudoError.hidden = true;
  els.sudoError.textContent = '';
}

function openCredentialPrompt(
  mode: 'sudo' | 'passphrase' | 'ssh-password',
  context: NonNullable<typeof credentialContext>,
): void {
  credentialMode = mode;
  credentialContext = context;
  hideCredentialError();
  els.sudoPassword.value = '';
  if (mode === 'sudo') {
    els.sudoDialogTitle.textContent = 'sudo Password Required';
    els.sudoLead.textContent =
      'sudo authentication failed. Enter the password to retry the same operation.';
    els.sudoPasswordLabel.textContent = 'sudo Password';
    els.sudoHint.textContent =
      'The password is stored in a temporary file only for the run and deleted when it finishes. It is not saved in history.';
    els.sudoRetryBtn.textContent = 'Retry with Password';
    els.sudoPassword.placeholder = 'Password';
  } else if (mode === 'passphrase') {
    els.sudoDialogTitle.textContent = 'SSH Key Passphrase Required';
    els.sudoLead.textContent =
      'Failed to decrypt the SSH private key. Enter the passphrase to retry the same operation.';
    els.sudoPasswordLabel.textContent = 'SSH Key Passphrase';
    els.sudoHint.textContent =
      'The passphrase is passed only to a temporary ssh-agent for the run and discarded when it finishes. It is not saved in history.';
    els.sudoRetryBtn.textContent = 'Retry with Passphrase';
    els.sudoPassword.placeholder = 'Passphrase';
  } else {
    els.sudoDialogTitle.textContent = 'SSH Password Required';
    els.sudoLead.textContent =
      'SSH authentication failed. Enter the password to retry the same operation.';
    els.sudoPasswordLabel.textContent = 'SSH Password (remote user)';
    els.sudoHint.textContent =
      'The password is stored in a temporary file only for the run and deleted when it finishes. It is not saved in history (requires sshpass).';
    els.sudoRetryBtn.textContent = 'Retry with Password';
    els.sudoPassword.placeholder = 'Password';
  }
  els.sudoDialog.showModal();
}

function closeCredentialPrompt(): void {
  credentialContext = null;
  els.sudoPassword.value = '';
  hideCredentialError();
  if (els.sudoDialog.open) els.sudoDialog.close();
}

function handleAuthFailure(
  logText: string,
  context: NonNullable<typeof credentialContext>,
  setNotice: (message: string) => void,
): boolean {
  if (requiresBecomePassword(logText)) {
    openCredentialPrompt('sudo', context);
    return true;
  }
  if (requiresSshPassphrase(logText)) {
    openCredentialPrompt('passphrase', context);
    return true;
  }
  if (SSHPASS_MISSING_PATTERN.test(logText)) {
    setNotice(
      'SSH password authentication requires sshpass. Install it in the Playdeck environment with "sudo apt install sshpass" or "bash scripts/setup-sshpass.sh".',
    );
    return true;
  }
  if (SSH_PASSWORD_PROMPT_PATTERN.test(logText)) {
    openCredentialPrompt('ssh-password', context);
    return true;
  }
  if (HOSTKEY_CHANGED_PATTERN.test(logText)) {
    setNotice(
      'The host key has changed since it was last recorded (does not match the existing known_hosts entry). Verify the host key and update known_hosts.',
    );
    return true;
  }
  if (requiresHostKeyTrust(logText)) {
    setNotice(
      'The host key is not trusted yet. Open "Host Keys" from the Hosts tab, verify the fingerprint, and register it.',
    );
    return true;
  }
  if (KEY_FILE_WARNING_PATTERN.test(logText)) {
    setNotice(
      'Could not read the SSH private key. Check that the "SSH private key path" is correct and readable by the user running Playdeck (permissions 600 recommended).',
    );
    return true;
  }
  if (PUBKEY_DENIED_PATTERN.test(logText)) {
    setNotice(
      'SSH public key authentication failed. Check the host\'s "SSH private key path", the key file permissions (600), and the remote user\'s ~/.ssh/authorized_keys. Hosts that allow password authentication can also connect with an SSH password.',
    );
    return true;
  }
  return false;
}

async function runPlaybook(
  kind: 'syntax' | 'lint' | 'check' | 'apply',
  options: { skipConfirm?: boolean } = {},
): Promise<void> {
  if (runRunning || !activePlaybook) return;
  if (kind === 'apply' && !options.skipConfirm) {
    const confirmed = window.confirm(
      `Run Playbook "${activePlaybook.name}"?\nTarget: ${els.runTargetLabel.textContent}\nContinue?`,
    );
    if (!confirmed) return;
  }

  const saved = await savePlaybook(true);
  if (!saved) return;

  runRunning = true;
  runLogText = '';
  runId = null;
  consoleQuery = '';
  els.consoleSearch.value = '';
  const token = {};
  runToken = token;

  els.consoleTitle.textContent = `${RUN_TITLES[kind]}: ${saved.name}`;
  renderLog(els.consoleOutput, '', 'Starting run…');
  els.runSummary.hidden = true;
  setRunNotice('');
  els.applyFromCheckBtn.hidden = true;
  setBadge(els.consoleBadge, 'running', 'Running…');
  els.runCancelBtn.hidden = false;
  els.runCancelBtn.disabled = false;
  updateRunButtons();

  const payload: Record<string, unknown> = { kind, playbookId: saved.id };
  if (kind === 'check' || kind === 'apply') {
    payload.becomePassword = els.runPassword.value;
    payload.limit = runLimitValue;
    payload.tags = els.runTags.value.trim();
    payload.skipTags = els.runSkipTags.value.trim();
    payload.extraVars = els.runExtraVars.value;
    payload.vaultPassword = els.runVaultPassword.value;
    payload.sshPassphrase = currentSshPassphrase;
    payload.sshPassword = currentSshPassword;
  }

  try {
    const { id } = await api<{ id: string }>('/api/runs', jsonRequest('POST', payload));
    runId = id;
    openRunStream(id, {
      onLine: (chunk) => {
        if (runToken !== token) return;
        runLogText += chunk.text;
        renderLog(els.consoleOutput, runLogText, EMPTY_CONSOLE, consoleQuery);
      },
      onDone: (info) => {
        if (runToken !== token) return;
        runToken = null;
        runId = null;
        runRunning = false;
        setBadge(els.consoleBadge, info.status, badgeLabel(info.status, info.durationMs));
        els.runCancelBtn.hidden = true;
        updateRunButtons();
        renderRunSummary(runLogText);
        void loadHistory();
        if (kind === 'check' && info.status === 'success') {
          els.applyFromCheckBtn.hidden = false;
        }
        if ((info.status === 'failed' || info.status === 'error') && (kind === 'check' || kind === 'apply')) {
          handleAuthFailure(runLogText, { type: 'playbook', kind }, setRunNotice);
        }
      },
      onError: () => {
        if (runToken !== token) return;
        runToken = null;
        runId = null;
        runRunning = false;
        setBadge(els.consoleBadge, 'error', 'Connection lost');
        els.runCancelBtn.hidden = true;
        updateRunButtons();
        renderRunSummary(runLogText);
      },
    });
  } catch (error) {
    runToken = null;
    runRunning = false;
    runId = null;
    els.runCancelBtn.hidden = true;
    updateRunButtons();
    setBadge(els.consoleBadge, 'failed', 'Failed to start');
    renderLog(els.consoleOutput, `${errorMessage(error)}\n`, EMPTY_CONSOLE, consoleQuery);
    els.runSummary.hidden = true;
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

async function copyConsoleLog(): Promise<void> {
  if (!runLogText) {
    showToast('No log to copy', 'error');
    return;
  }
  try {
    await navigator.clipboard.writeText(runLogText);
    showToast('Log copied');
  } catch {
    const area = document.createElement('textarea');
    area.value = runLogText;
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
      showToast('Log copied');
    } catch {
      showToast('Could not copy', 'error');
    }
    area.remove();
  }
}

function downloadConsoleLog(): void {
  if (!runLogText) {
    showToast('No log to save', 'error');
    return;
  }
  const blob = new Blob([runLogText], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  link.href = url;
  link.download = `playdeck-log-${stamp}.txt`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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
    els.historyList.innerHTML = '<div class="history-empty">No run history yet.</div>';
    return;
  }
  const query = historyQuery.trim().toLowerCase();
  const filtered = history.filter((entry) => {
    if (!query) return true;
    const kindLabel = KIND_LABELS[entry.kind] ?? entry.kind;
    const statusLabel = STATUS_LABELS[entry.status] ?? entry.status;
    const text = `${entry.title} ${kindLabel} ${statusLabel} ${entry.playbookName ?? ''} ${entry.hostName ?? ''}`.toLowerCase();
    return text.includes(query);
  });
  if (filtered.length === 0) {
    els.historyList.innerHTML = '<div class="history-empty">No matching runs.</div>';
    return;
  }
  els.historyList.innerHTML = filtered
    .slice(0, 200)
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
    showToast('Cannot open history while a run is in progress', 'error');
    return;
  }
  try {
    const entry = await api<RunRecord>(`/api/history/${encodeURIComponent(id)}`);
    runLogText = entry.output.map((chunk) => chunk.text).join('');
    els.applyFromCheckBtn.hidden = true;
    setRunNotice('');
    renderLog(els.consoleOutput, runLogText, 'No log', consoleQuery);
    renderRunSummary(runLogText);
    els.consoleTitle.textContent = `History: ${entry.title} (${KIND_LABELS[entry.kind] ?? entry.kind})`;
    setBadge(els.consoleBadge, entry.status, badgeLabel(entry.status, entry.durationMs));
  } catch (error) {
    showToast(errorMessage(error), 'error');
  }
}

// ---------------------------------------------------------------- group vars / known hosts

function openGroupVarsDialog(groupName: string): void {
  const group = inventory.groups.find((item) => item.name === groupName);
  if (!group) return;
  editingGroupName = groupName;
  els.groupVarsName.textContent = groupName;
  els.groupVarsText.value = group.vars ?? '';
  els.groupVarsError.hidden = true;
  els.groupVarsError.textContent = '';
  els.groupVarsDialog.showModal();
  els.groupVarsText.focus();
}

async function saveGroupVars(): Promise<void> {
  if (!editingGroupName) return;
  try {
    const updated = await api<Inventory>(
      `/api/groups/${encodeURIComponent(editingGroupName)}`,
      jsonRequest('PUT', { vars: els.groupVarsText.value }),
    );
    inventory = updated;
    const name = editingGroupName;
    els.groupVarsDialog.close();
    editingGroupName = null;
    renderInventory();
    showToast(`Saved variables for group "${name}"`);
  } catch (error) {
    els.groupVarsError.textContent = errorMessage(error);
    els.groupVarsError.hidden = false;
  }
}

const HOSTKEY_TYPE_ORDER = [
  'ssh-ed25519',
  'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521',
  'ssh-rsa',
];

function hostKeyOrder(key: KnownHostKey, preferredId: string | null): number {
  if (key.id === preferredId) return -1;
  const index = HOSTKEY_TYPE_ORDER.indexOf(key.type);
  return index === -1 ? HOSTKEY_TYPE_ORDER.length : index;
}

function renderHostKeyItem(
  key: KnownHostKey,
  preferredId: string | null,
  checkedByDefault: boolean,
): string {
  const isPreferred = key.id === preferredId;
  const control = key.trusted
    ? ''
    : `<input type="checkbox" class="hostkey-check" data-hostkey-check="${escapeHtml(key.id)}"${checkedByDefault ? ' checked' : ''} aria-label="Register ${escapeHtml(key.type)}" />`;
  const removeBtn = key.trusted
    ? `<div class="hostkey-item-actions"><button type="button" class="btn tiny secondary danger-ghost" data-hostkey-remove="${escapeHtml(key.id)}">Delete</button></div>`
    : '';
  return `<div class="hostkey-item${key.trusted ? ' is-trusted' : ''}">
    <div class="hostkey-head">
      <label class="hostkey-label">
        ${control}
        <span class="hostkey-type">${escapeHtml(key.type)}</span>
        ${isPreferred ? '<span class="hostkey-rec">Recommended</span>' : ''}
      </label>
      ${key.trusted ? '<span class="hostkey-state trusted">Registered</span>' : '<span class="hostkey-state untrusted">Not registered</span>'}
    </div>
    <div class="hostkey-fp">${escapeHtml(key.fingerprint)}</div>
    ${removeBtn}
  </div>`;
}

function syncHostkeyTrustButton(): void {
  const boxes = Array.from(els.hostkeyList.querySelectorAll<HTMLInputElement>('.hostkey-check'));
  if (boxes.length === 0) {
    els.hostkeyTrustBtn.disabled = true;
    els.hostkeyTrustBtn.textContent = 'Registered';
    return;
  }
  const selected = boxes.filter((box) => box.checked).length;
  els.hostkeyTrustBtn.disabled = selected === 0;
  els.hostkeyTrustBtn.textContent =
    selected === 0 ? 'Choose a key to register' : `Register selected keys (${selected})`;
}

function renderKnownHostScan(scan: KnownHostScan): void {
  els.hostkeyTitle.textContent = `Host Key Verification: ${scan.host}`;
  els.hostkeyTarget.textContent = `${scan.address}:${scan.port}`;
  els.hostkeyError.hidden = true;
  if (scan.keys.length === 0) {
    els.hostkeyList.innerHTML = '<p class="hint">Could not fetch host keys.</p>';
    els.hostkeyTrustBtn.disabled = true;
    els.hostkeyTrustBtn.textContent = 'Cannot register';
    return;
  }
  const sorted = [...scan.keys].sort(
    (a, b) =>
      hostKeyOrder(a, scan.preferredId) - hostKeyOrder(b, scan.preferredId) ||
      a.type.localeCompare(b.type),
  );
  const primary = sorted[0];
  const visible = sorted.filter(
    (key, index) => index === 0 || key.trusted || key.id === scan.preferredId,
  );
  const hidden = sorted.filter((key) => !visible.includes(key));
  const visibleHtml = visible
    .map((key) =>
      renderHostKeyItem(key, scan.preferredId, key.id === (scan.preferredId ?? primary?.id ?? key.id)),
    )
    .join('');
  const hiddenHtml = hidden.length
    ? `<details class="hostkey-more">
        <summary>Show other keys (${hidden.length})</summary>
        <div class="hostkey-more-list">${hidden
          .map((key) => renderHostKeyItem(key, scan.preferredId, false))
          .join('')}</div>
      </details>`
    : '';
  els.hostkeyList.innerHTML = `${visibleHtml}${hiddenHtml}`;
  syncHostkeyTrustButton();
}

async function openKnownHostDialog(hostName: string): Promise<void> {
  knownHostDialogHost = hostName;
  els.hostkeyTitle.textContent = `Host Key Verification: ${hostName}`;
  els.hostkeyTarget.textContent = '';
  els.hostkeyList.innerHTML = '<p class="hint">Fetching host keys…</p>';
  els.hostkeyError.hidden = true;
  els.hostkeyTrustBtn.disabled = true;
  els.hostkeyTrustBtn.textContent = 'Checking…';
  if (!els.hostkeyDialog.open) els.hostkeyDialog.showModal();
  try {
    const scan = await api<KnownHostScan>(`/api/hosts/${encodeURIComponent(hostName)}/known-host`);
    if (knownHostDialogHost !== hostName) return;
    renderKnownHostScan(scan);
  } catch (error) {
    if (knownHostDialogHost !== hostName) return;
    els.hostkeyList.innerHTML = '';
    els.hostkeyError.textContent = errorMessage(error);
    els.hostkeyError.hidden = false;
    els.hostkeyTrustBtn.disabled = true;
    els.hostkeyTrustBtn.textContent = 'Cannot register';
  }
}

async function trustKnownHosts(): Promise<void> {
  const hostName = knownHostDialogHost;
  if (!hostName) return;
  const keys = Array.from(
    els.hostkeyList.querySelectorAll<HTMLInputElement>('.hostkey-check:checked'),
  )
    .map((box) => box.dataset.hostkeyCheck ?? '')
    .filter(Boolean);
  if (keys.length === 0) return;
  els.hostkeyTrustBtn.disabled = true;
  els.hostkeyError.hidden = true;
  try {
    const scan = await api<KnownHostScan>(
      `/api/hosts/${encodeURIComponent(hostName)}/known-host`,
      jsonRequest('POST', { keys }),
    );
    renderKnownHostScan(scan);
    showToast(
      keys.length === 1
        ? 'Host key registered in ~/.ssh/known_hosts'
        : `Registered ${keys.length} host keys in ~/.ssh/known_hosts`,
    );
    els.hostkeyDialog.close();
    knownHostDialogHost = null;
    void startPing(hostName);
  } catch (error) {
    els.hostkeyError.textContent = errorMessage(error);
    els.hostkeyError.hidden = false;
    syncHostkeyTrustButton();
  }
}

async function removeKnownHostKey(keyId: string): Promise<void> {
  const hostName = knownHostDialogHost;
  if (!hostName) return;
  const button = Array.from(
    els.hostkeyList.querySelectorAll<HTMLButtonElement>('[data-hostkey-remove]'),
  ).find((item) => item.dataset.hostkeyRemove === keyId);
  if (button) button.disabled = true;
  els.hostkeyError.hidden = true;
  try {
    const scan = await api<KnownHostScan>(
      `/api/hosts/${encodeURIComponent(hostName)}/known-host`,
      jsonRequest('DELETE', { keys: [keyId] }),
    );
    if (knownHostDialogHost !== hostName) return;
    renderKnownHostScan(scan);
    showToast('Host key removed from ~/.ssh/known_hosts');
  } catch (error) {
    if (knownHostDialogHost !== hostName) return;
    els.hostkeyError.textContent = errorMessage(error);
    els.hostkeyError.hidden = false;
    if (button) button.disabled = false;
  }
}

function closeKnownHostDialog(): void {
  knownHostDialogHost = null;
  if (els.hostkeyDialog.open) els.hostkeyDialog.close();
}

// ---------------------------------------------------------------- inventory import

function showInventoryImportError(message: string): void {
  els.inventoryImportError.textContent = message;
  els.inventoryImportError.hidden = false;
}

function openInventoryImportDialog(): void {
  els.inventoryImportText.value = '';
  els.inventoryImportFile.value = '';
  els.inventoryImportReplace.checked = false;
  els.inventoryImportError.hidden = true;
  els.inventoryImportError.textContent = '';
  els.inventoryImportDialog.showModal();
}

async function submitInventoryImport(event: Event): Promise<void> {
  event.preventDefault();
  els.inventoryImportError.hidden = true;
  const content = els.inventoryImportText.value.trim();
  if (!content) {
    showInventoryImportError('Paste inventory content or choose a file');
    return;
  }
  els.inventoryImportSubmit.disabled = true;
  try {
    const result = await api<InventoryImportResult>(
      '/api/inventory/import',
      jsonRequest('POST', { content, replace: els.inventoryImportReplace.checked }),
    );
    inventory = result.inventory;
    els.inventoryImportDialog.close();
    renderInventory();
    showToast(`Imported (${plural(result.imported.groups, 'group')} / ${plural(result.imported.hosts, 'host')})`);
  } catch (error) {
    showInventoryImportError(errorMessage(error));
  } finally {
    els.inventoryImportSubmit.disabled = false;
  }
}

// ---------------------------------------------------------------- playbook import

function showPlaybookImportError(message: string): void {
  els.playbookImportError.textContent = message;
  els.playbookImportError.hidden = false;
}

function extractHostsTarget(yaml: string): string {
  const match = /^\s*hosts:\s*([^#\r\n]+)/m.exec(yaml);
  if (!match) return '';
  let value = match[1].trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

function syncImportTargetFromYaml(): void {
  const target = extractHostsTarget(els.importPlaybookYaml.value);
  if (target && targetExistsInInventory(target)) els.importPlaybookTarget.value = target;
}

function renderImportableList(): void {
  if (importablePlaybooks.length === 0) {
    els.importableList.innerHTML = '<p class="hint">No unimported files.</p>';
    return;
  }
  els.importableList.innerHTML = importablePlaybooks
    .map(
      (item) => `<div class="importable-item">
        <span class="importable-info">
          <span class="importable-name">${escapeHtml(item.name)}</span>
          <span class="importable-meta">${escapeHtml(item.file)}${item.hosts ? ` · hosts: ${escapeHtml(item.hosts)}` : ''} · ${Math.ceil(item.size / 1024) || 1}KB</span>
        </span>
        <button type="button" class="btn tiny secondary" data-import-file="${escapeHtml(item.file)}">Import</button>
      </div>`,
    )
    .join('');
}

async function loadImportablePlaybooks(): Promise<void> {
  try {
    const data = await api<{ files: ImportablePlaybook[] }>('/api/playbooks/importable');
    importablePlaybooks = data.files;
  } catch (error) {
    importablePlaybooks = [];
    console.error(error);
  }
  renderImportableList();
}

async function openPlaybookImportDialog(): Promise<void> {
  els.playbookImportError.hidden = true;
  els.importPlaybookName.value = '';
  els.importPlaybookYaml.value = '';
  els.importPlaybookFile.value = '';
  els.importPlaybookTarget.innerHTML = inventoryTargetOptionsHtml('all');
  els.importPlaybookTarget.value = 'all';
  els.importableList.innerHTML = '<p class="hint">Loading…</p>';
  els.playbookImportDialog.showModal();
  await loadImportablePlaybooks();
}

async function importPlaybookByFile(file: string): Promise<void> {
  try {
    const created = await api<Playbook>(
      '/api/playbooks/import',
      jsonRequest('POST', { file }),
    );
    els.playbookImportDialog.close();
    await refreshPlaybookList();
    await selectPlaybook(created.id, true);
    showToast(`Imported Playbook "${created.name}"`);
  } catch (error) {
    showPlaybookImportError(errorMessage(error));
  }
}

async function submitPlaybookImport(event: Event): Promise<void> {
  event.preventDefault();
  els.playbookImportError.hidden = true;
  const name = els.importPlaybookName.value.trim();
  const yaml = els.importPlaybookYaml.value;
  if (!name) {
    showPlaybookImportError('Playbook name is required');
    return;
  }
  if (!yaml.trim()) {
    showPlaybookImportError('Enter YAML or choose a file');
    return;
  }
  els.playbookImportSubmit.disabled = true;
  try {
    const created = await api<Playbook>(
      '/api/playbooks/import',
      jsonRequest('POST', { name, target: els.importPlaybookTarget.value, yaml }),
    );
    els.playbookImportDialog.close();
    await refreshPlaybookList();
    await selectPlaybook(created.id, true);
    showToast(`Imported Playbook "${created.name}"`);
  } catch (error) {
    showPlaybookImportError(errorMessage(error));
  } finally {
    els.playbookImportSubmit.disabled = false;
  }
}

// ---------------------------------------------------------------- revisions

function playbookYamlForDiff(playbook: Playbook): string {
  if (playbook.mode === 'builder') {
    return generatePlaybookYaml(playbook, lookupForPlaybook(playbook));
  }
  return playbook.yaml;
}

interface DiffOp {
  kind: 'same' | 'add' | 'del';
  text: string;
}

function diffLines(oldText: string, newText: string): DiffOp[] {
  const a = oldText.replace(/\n$/, '').split('\n');
  const b = newText.replace(/\n$/, '').split('\n');
  const n = a.length;
  const m = b.length;
  if (n * m > 1_500_000) {
    return [
      ...a.map((text) => ({ kind: 'del' as const, text })),
      ...b.map((text) => ({ kind: 'add' as const, text })),
    ];
  }
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ kind: 'same', text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: 'del', text: a[i] });
      i += 1;
    } else {
      ops.push({ kind: 'add', text: b[j] });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ kind: 'del', text: a[i] });
    i += 1;
  }
  while (j < m) {
    ops.push({ kind: 'add', text: b[j] });
    j += 1;
  }
  return ops;
}

function renderRevisionsList(): void {
  if (revisions.length === 0) {
    els.revisionsList.innerHTML = '<p class="hint revisions-empty">No revision history yet (saved on each save).</p>';
    return;
  }
  els.revisionsList.innerHTML = revisions
    .map((rev) => {
      const active = rev.id === selectedRevisionId;
      return `<button type="button" class="revision-item${active ? ' active' : ''}" data-revision-id="${escapeHtml(rev.id)}">
        <span class="revision-time">${escapeHtml(formatTime(rev.savedAt))}</span>
        <span class="revision-meta">${plural(rev.taskCount, 'task')} · ${rev.mode === 'builder' ? 'Builder' : 'YAML'} · ${escapeHtml(rev.target)}</span>
      </button>`;
    })
    .join('');
}

function renderRevisionDiff(): void {
  if (!selectedRevision) {
    els.revisionsDiffTitle.textContent = 'Select a revision';
    els.revisionsDiff.textContent = '';
    els.revisionsRestoreBtn.disabled = true;
    return;
  }
  const currentYaml = activePlaybook ? playbookYamlForDiff(activePlaybook) : '';
  const revisionYaml = selectedRevision.yaml;
  const ops = diffLines(currentYaml, revisionYaml);
  let changed = 0;
  const html = ops
    .map((op) => {
      if (op.kind === 'same') return `<span class="diff-line diff-same">  ${escapeHtml(op.text)}</span>`;
      changed += 1;
      const prefix = op.kind === 'add' ? '+' : '-';
      return `<span class="diff-line diff-${op.kind}">${prefix} ${escapeHtml(op.text)}</span>`;
    })
    .join('');
  els.revisionsDiffTitle.textContent = `Diff to the revision from ${escapeHtml(formatTime(selectedRevision.savedAt))} (current → this revision)`;
  els.revisionsDiffTitle.innerHTML = `Diff to the revision from ${formatTime(selectedRevision.savedAt)} (current → this revision)${changed === 0 ? ' — no differences' : ''}`;
  els.revisionsDiff.innerHTML = html || '<span class="hint">No differences</span>';
  els.revisionsRestoreBtn.disabled = false;
}

async function selectRevision(id: string): Promise<void> {
  selectedRevisionId = id;
  renderRevisionsList();
  els.revisionsRestoreBtn.disabled = true;
  try {
    const rev = await api<PlaybookRevision>(
      `/api/playbooks/${encodeURIComponent(activePlaybook?.id ?? '')}/revisions/${encodeURIComponent(id)}`,
    );
    if (selectedRevisionId !== id) return;
    selectedRevision = rev;
    renderRevisionDiff();
  } catch (error) {
    showToast(errorMessage(error), 'error');
  }
}

async function openRevisionsDialog(): Promise<void> {
  if (!activePlaybook) return;
  revisions = [];
  selectedRevision = null;
  selectedRevisionId = null;
  els.revisionsDiffTitle.textContent = 'Loading…';
  els.revisionsDiff.textContent = '';
  els.revisionsRestoreBtn.disabled = true;
  els.revisionsList.innerHTML = '<p class="hint revisions-empty">Loading…</p>';
  els.revisionsDialog.showModal();
  try {
    const data = await api<{ revisions: PlaybookRevisionSummary[] }>(
      `/api/playbooks/${encodeURIComponent(activePlaybook.id)}/revisions`,
    );
    revisions = data.revisions;
    renderRevisionsList();
    if (revisions.length > 0) await selectRevision(revisions[0].id);
    else renderRevisionDiff();
  } catch (error) {
    showToast(errorMessage(error), 'error');
  }
}

async function restoreSelectedRevision(): Promise<void> {
  if (!activePlaybook || !selectedRevisionId) return;
  const message = isDirty()
    ? 'Unsaved changes will be discarded and the selected revision will be restored. Continue?'
    : 'Restore the selected revision?';
  if (!window.confirm(message)) return;
  try {
    const updated = await api<Playbook>(
      `/api/playbooks/${encodeURIComponent(activePlaybook.id)}/revisions/${encodeURIComponent(selectedRevisionId)}/restore`,
      jsonRequest('POST', {}),
    );
    els.revisionsDialog.close();
    await selectPlaybook(updated.id, true);
    showToast('Restored the selected revision');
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
  els.importInventoryBtn.addEventListener('click', () => openInventoryImportDialog());
  els.inventoryImportForm.addEventListener('submit', (event) => void submitInventoryImport(event));
  els.inventoryImportFile.addEventListener('change', () => {
    const file = els.inventoryImportFile.files?.[0];
    if (!file) return;
    void file.text().then((text) => {
      els.inventoryImportText.value = text;
    });
  });
  els.inventoryImportCloseX.addEventListener('click', () => els.inventoryImportDialog.close());
  els.inventoryImportCancelBtn.addEventListener('click', () => els.inventoryImportDialog.close());

  els.groupVarsForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void saveGroupVars();
  });
  els.groupVarsCloseX.addEventListener('click', () => els.groupVarsDialog.close());
  els.groupVarsCancelBtn.addEventListener('click', () => els.groupVarsDialog.close());
  els.groupVarsDialog.addEventListener('close', () => {
    editingGroupName = null;
  });

  els.groupForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void (async () => {
      const name = els.groupName.value.trim();
      if (!name) {
        showGroupError('Group name is required');
        return;
      }
      try {
        inventory = await api<Inventory>('/api/groups', jsonRequest('POST', { name }));
        els.groupName.value = '';
        hideGroupError();
        renderInventory();
        showToast(`Added group "${name}"`);
      } catch (error) {
        showGroupError(errorMessage(error));
      }
    })();
  });

  els.groupList.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const editButton = target.closest<HTMLElement>('[data-edit-group-vars]');
    if (editButton) {
      const name = editButton.dataset.editGroupVars;
      if (name) openGroupVarsDialog(name);
      return;
    }

    const deleteButton = target.closest<HTMLButtonElement>('[data-delete-group]');
    if (deleteButton) {
      const name = deleteButton.dataset.deleteGroup;
      if (!name || deleteButton.disabled) return;
      if (!window.confirm(`Delete group "${name}"?`)) return;
      void (async () => {
        try {
          inventory = await api<Inventory>(`/api/groups/${encodeURIComponent(name)}`, {
            method: 'DELETE',
          });
          if (selectedGroup === name) selectedGroup = '__all__';
          hideGroupError();
          renderInventory();
          showToast('Group deleted');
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
    if (action === 'hostkey') {
      void openKnownHostDialog(name);
      return;
    }
    if (action === 'edit') {
      openHostDialog(host);
      return;
    }
    if (action === 'delete') {
      if (!window.confirm(`Delete host "${name}"?`)) return;
      void (async () => {
        try {
          inventory = await api<Inventory>(`/api/hosts/${encodeURIComponent(name)}`, {
            method: 'DELETE',
          });
          if (selectedGroup !== '__all__' && !inventory.groups.some((group) => group.name === selectedGroup)) {
            selectedGroup = '__all__';
          }
          renderInventory();
          showToast(`Deleted host "${name}"`);
        } catch (error) {
          showToast(errorMessage(error), 'error');
        }
      })();
    }
  });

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
      const groups = Array.from(
        els.hostGroups.querySelectorAll<HTMLInputElement>('input[data-host-group]:checked'),
      ).map((input) => input.value);
      const payload = {
        name: els.hostName.value.trim(),
        groups,
        connection: els.hostConnection.value,
        address: els.hostAddress.value.trim(),
        user: els.hostUser.value.trim(),
        port: els.hostPort.value.trim(),
        keyFile: els.hostKeyfile.value.trim(),
        proxyJump: els.hostProxyJump.value.trim(),
        vars: els.hostVars.value,
      };
      if (!payload.name) {
        showHostError('Host name is required');
        return;
      }
      if (groups.length === 0) {
        showHostError('Select at least one group');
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
        showToast(wasEditing ? 'Host updated' : 'Host added');
      } catch (error) {
        showHostError(errorMessage(error));
      }
    })();
  });

  // ---- playbooks
  els.newPlaybookBtn.addEventListener('click', () => void createNewPlaybook());
  els.emptyNewBtn.addEventListener('click', () => void createNewPlaybook());
  els.pbBackBtn.addEventListener('click', () => goBackToPlaybookList());
  els.importPlaybookBtn.addEventListener('click', () => void openPlaybookImportDialog());
  els.playbookImportForm.addEventListener('submit', (event) => void submitPlaybookImport(event));
  els.playbookImportCloseX.addEventListener('click', () => els.playbookImportDialog.close());
  els.playbookImportCancelBtn.addEventListener('click', () => els.playbookImportDialog.close());
  els.importableList.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-import-file]') : null;
    const file = button?.dataset.importFile;
    if (file) void importPlaybookByFile(file);
  });
  els.importPlaybookFile.addEventListener('change', () => {
    const file = els.importPlaybookFile.files?.[0];
    if (!file) return;
    void file.text().then((text) => {
      els.importPlaybookYaml.value = text;
      if (els.importPlaybookName.value.trim() === '') {
        els.importPlaybookName.value = file.name.replace(/\.ya?ml$/i, '');
      }
      syncImportTargetFromYaml();
    });
  });
  els.importPlaybookYaml.addEventListener('input', () => syncImportTargetFromYaml());

  els.pbHistoryBtn.addEventListener('click', () => void openRevisionsDialog());
  els.revisionsCloseX.addEventListener('click', () => els.revisionsDialog.close());
  els.revisionsCloseBtn.addEventListener('click', () => els.revisionsDialog.close());
  els.revisionsList.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-revision-id]') : null;
    const id = button?.dataset.revisionId;
    if (id) void selectRevision(id);
  });
  els.revisionsRestoreBtn.addEventListener('click', () => void restoreSelectedRevision());

  // ---- hosts key dialog / ping
  els.hostkeyCloseX.addEventListener('click', () => closeKnownHostDialog());
  els.hostkeyCloseBtn.addEventListener('click', () => closeKnownHostDialog());
  els.hostkeyDialog.addEventListener('click', (event) => {
    if (event.target === els.hostkeyDialog) closeKnownHostDialog();
  });
  els.hostkeyTrustBtn.addEventListener('click', () => void trustKnownHosts());
  els.hostkeyList.addEventListener('change', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.classList.contains('hostkey-check')) {
      syncHostkeyTrustButton();
    }
  });
  els.hostkeyList.addEventListener('click', (event) => {
    const button =
      event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>('[data-hostkey-remove]')
        : null;
    const keyId = button?.dataset.hostkeyRemove;
    if (!button || !keyId || button.disabled) return;
    const type =
      button.closest('.hostkey-item')?.querySelector('.hostkey-type')?.textContent ?? 'Host key';
    if (!window.confirm(`Delete ${type} from ~/.ssh/known_hosts?`)) return;
    void removeKnownHostKey(keyId);
  });
  els.pingCancel.addEventListener('click', () => void cancelPing());

  // ---- run options / console tools
  els.runLimit.addEventListener('change', () => {
    runLimitValue = els.runLimit.value;
    updateRunTargetLabel();
  });
  els.consoleSearch.addEventListener('input', () => {
    consoleQuery = els.consoleSearch.value.trim();
    renderLog(els.consoleOutput, runLogText, EMPTY_CONSOLE, consoleQuery);
  });
  els.consoleCopyBtn.addEventListener('click', () => void copyConsoleLog());
  els.consoleDownloadBtn.addEventListener('click', () => downloadConsoleLog());
  els.applyFromCheckBtn.addEventListener('click', () => void runPlaybook('apply'));
  els.historySearch.addEventListener('input', () => {
    historyQuery = els.historySearch.value;
    renderHistory();
  });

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

  els.pbVars.addEventListener('input', () => {
    if (!activePlaybook || activePlaybook.mode !== 'builder') return;
    activePlaybook.vars = els.pbVars.value;
    updatePlaybookVarsBadge(activePlaybook);
    afterPlaybookChange(false);
  });

  els.pbSaveBtn.addEventListener('click', () => void savePlaybook());
  els.pbDeleteBtn.addEventListener('click', () => void deleteActivePlaybook());
  els.modeBuilderBtn.addEventListener('click', () => void setPlaybookMode('builder'));
  els.modeYamlBtn.addEventListener('click', () => void setPlaybookMode('yaml'));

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
          showToast(`Could not load the definition for module "${moduleName}"`, 'error');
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
  els.lintBtn.addEventListener('click', () => void runPlaybook('lint'));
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
    const value = els.sudoPassword.value;
    if (value === '') {
      showCredentialError(credentialMode === 'passphrase' ? 'Enter the passphrase' : 'Enter the password');
      return;
    }
    const mode = credentialMode;
    const context = credentialContext;
    if (mode === 'sudo') {
      if (context?.type === 'ping') pingBecomePassword = value;
      else els.runPassword.value = value;
    } else if (mode === 'passphrase') {
      currentSshPassphrase = value;
    } else {
      currentSshPassword = value;
    }
    closeCredentialPrompt();
    if (context?.type === 'ping') void startPing(context.hostName);
    else if (context?.type === 'playbook') void runPlaybook(context.kind, { skipConfirm: true });
  });
  els.sudoCancelBtn.addEventListener('click', () => closeCredentialPrompt());
  els.sudoCloseX.addEventListener('click', () => closeCredentialPrompt());
  els.sudoDialog.addEventListener('click', (event) => {
    if (event.target === els.sudoDialog) closeCredentialPrompt();
  });
  els.sudoDialog.addEventListener('close', () => {
    credentialContext = null;
    els.sudoPassword.value = '';
    hideCredentialError();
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
  if (!current) return 'Unknown';
  const parts: string[] = [];
  if (current.version) parts.push(`v${current.version}`);
  if (current.short) parts.push(`(${current.short})`);
  return parts.join(' ') || 'Unknown';
}

function updateLogText(): string {
  if (!updateJob) return '';
  return updateJob.log.map((chunk) => chunk.text).join('');
}

function renderUpdateIndicator(): void {
  const available = Boolean(updateCheck && updateCheck.git && updateCheck.behind > 0);
  els.updateBtn.classList.toggle('has-update', available);
  const label = available
    ? `Updates available (${updateCheck?.behind})`
    : 'Check for updates';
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
    statusText = `Updating: ${updateJob?.step || 'Preparing'}`;
    statusKind = 'warn';
  } else if (jobFailed) {
    statusText = 'Update failed';
    statusKind = 'err';
    message = updateJob?.error ?? '';
    messageKind = 'error';
  } else if (updateJob?.status === 'success' && updateJob.restarting) {
    statusText = 'Restarting…';
    statusKind = 'warn';
  } else if (updateChecking && !updateCheck) {
    statusText = 'Checking…';
  } else if (updateCheckError) {
    statusText = 'Check failed';
    statusKind = 'err';
    message = updateCheckError;
    messageKind = 'error';
  } else if (updateCheck) {
    if (!updateCheck.git) {
      statusText = 'Not a Git repository';
      statusKind = 'warn';
      if (updateCheck.reason) {
        message = updateCheck.reason;
        messageKind = 'warn';
      }
    } else if (updateCheck.error) {
      statusText = 'Check failed';
      statusKind = 'err';
      message = updateCheck.reason ?? updateCheck.error;
      messageKind = 'error';
    } else if (updateCheck.behind === 0) {
      statusText = 'Up to date';
      statusKind = 'ok';
    } else {
      statusText = `${plural(updateCheck.behind, 'update')} available`;
      statusKind = 'warn';
      if (updateCheck.dirty.length > 0) {
        message = `Uncommitted local changes: ${updateCheck.dirty.join(', ')}`;
        messageKind = 'error';
      } else if (updateCheck.reason) {
        message = updateCheck.reason;
        messageKind = 'warn';
      }
    }
  } else {
    statusText = 'Checking…';
  }

  els.updateStatus.textContent = statusText;
  els.updateStatus.className = `update-status ${statusKind}`.trim();

  els.updateMessage.hidden = message === '';
  els.updateMessage.textContent = message;
  els.updateMessage.className = `update-message ${messageKind}`.trim();

  const hasProgress = (updateJob && updateJob.status !== 'idle') || updateLogText() !== '';
  els.updateProgressWrap.hidden = !hasProgress;
  if (hasProgress && updateJob) {
    els.updateStep.textContent = updateJob.step || '';
    if (updateJob.status === 'running') setBadge(els.updateBadge, 'running', 'Updating…');
    else if (updateJob.status === 'success' && updateJob.restarting) setBadge(els.updateBadge, 'running', 'Restarting…');
    else if (updateJob.status === 'success') setBadge(els.updateBadge, 'success', 'Done');
    else setBadge(els.updateBadge, 'failed', 'Failed');
    renderLog(els.updateLog, updateLogText(), 'No log yet.');
  } else {
    setBadge(els.updateBadge, '', '');
  }

  const restarting = updateJob?.status === 'success' && updateJob.restarting;
  const busy = running || updateChecking || restarting;
  els.updateRecheckBtn.disabled = busy;
  els.updateCloseBtn.disabled = false;
  els.updateApplyBtn.disabled = !updateCheck?.canUpdate || busy;
  els.updateApplyBtn.textContent = running
    ? 'Updating…'
    : restarting
      ? 'Restarting…'
      : 'Update Now';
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
        showToast('Update complete. Restart to apply it.');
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
  els.updateStatus.textContent = 'Restarting…';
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
      showToast('Could not confirm the restart. Reload the page.', 'error');
    }
  }, 1000);
}

async function startWebUpdate(): Promise<void> {
  if (!updateCheck?.canUpdate) return;
  const confirmed = window.confirm(
    `Update Playdeck?\n${updateCheck.behind} updates will be applied and the service restarted. Continue?`,
  );
  if (!confirmed) return;

  updateJob = {
    ...IDLE_UPDATE_STATUS,
    status: 'running',
    step: 'Preparing',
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
      updateJob = { ...updateJob, status: 'failed', step: 'Failed', error: message };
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
    els.setupWarning.textContent = 'Could not connect to the server. Check that the app is running.';
    renderLog(els.pingOutput, '', 'Could not connect to the server.');
    renderLog(els.consoleOutput, '', 'Could not connect to the server.');
  }
}

void init();
