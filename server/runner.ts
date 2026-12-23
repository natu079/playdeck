import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type {
  HistorySummary,
  Inventory,
  InventoryHost,
  RunKind,
  RunLogChunk,
  RunRecord,
  RunStatus,
  StatusResponse,
} from '../shared/types.ts';
import { ansibleEnv } from './ansibleEnv.ts';
import { InputError } from './errors.ts';
import { findHost, getInventory, writeInventoryYaml } from './inventory.ts';
import { DATA_DIR, HISTORY_FILE, INVENTORY_YAML, ROOT, RUNS_DIR } from './paths.ts';
import { getPlaybook, playbookPath, writePlaybookFile } from './playbooks.ts';
import { defaultSshKeyCandidates, expandHome, startSshAgentWithKeys, type SshAgentSession } from './sshAgent.ts';

const MAX_HISTORY = 200;

const TAG_RE = /^[A-Za-z0-9_.:,\s-]{0,200}$/;

interface ActiveRun {
  id: string;
  kind: RunKind;
  title: string;
  playbookId?: string;
  playbookName?: string;
  hostName?: string;
  status: 'running' | RunStatus;
  exitCode: number | null;
  startedAt: string;
  startedAtMs: number;
  output: RunLogChunk[];
  listeners: Set<ServerResponse>;
  child: ChildProcessWithoutNullStreams | null;
  cancelled: boolean;
  finished: boolean;
  cleanupPaths: string[];
  agent: SshAgentSession | null;
  extraEnv: NodeJS.ProcessEnv;
  error?: string;
}

const activeRuns = new Map<string, ActiveRun>();

// ---------------------------------------------------------------- ansible

interface AnsibleInfo {
  binary: string;
  version: string | null;
}

let cachedAnsible: AnsibleInfo | null = null;
let cachedStatus: StatusResponse | null = null;

function candidateBinaries(): string[] {
  const candidates: string[] = [];
  if (process.env.ANSIBLE_PLAYBOOK) candidates.push(process.env.ANSIBLE_PLAYBOOK);
  const local = join(ROOT, '.venv', 'bin', 'ansible-playbook');
  if (existsSync(local)) candidates.push(local);
  candidates.push('ansible-playbook');
  return [...new Set(candidates)];
}

function findLintStatus(): { available: boolean; binary: string } {
  const candidates: string[] = [];
  if (process.env.ANSIBLE_LINT) candidates.push(process.env.ANSIBLE_LINT);
  const local = join(ROOT, '.venv', 'bin', 'ansible-lint');
  if (existsSync(local)) candidates.push(local);
  candidates.push('ansible-lint');
  const env = { ...process.env, PYTHONWARNINGS: 'ignore', NO_COLOR: '1' };
  for (const binary of candidates) {
    const result = spawnSync(binary, ['--version'], { encoding: 'utf8', env, timeout: 8000 });
    if (!result.error && result.status === 0) return { available: true, binary };
    if (binary.includes('/') && existsSync(binary)) {
      // .venv 内にある実体は存在するが起動できない場合もここで終了
      return { available: false, binary };
    }
  }
  return { available: false, binary: candidates[0] };
}

export function getAnsibleStatus(): StatusResponse {
  if (hasCachedStatus()) return cachedStatus as StatusResponse;
  const lint = findLintStatus();

  if (cachedAnsible) {
    const status: StatusResponse = { ansible: { available: true, ...cachedAnsible }, lint };
    cachedStatus = status;
    return status;
  }

  const env = { ...process.env, PYTHONWARNINGS: 'ignore' };
  const tried: string[] = [];

  for (const binary of candidateBinaries()) {
    tried.push(binary);
    const result = spawnSync(binary, ['--version'], { encoding: 'utf8', env, timeout: 8000 });
    if (result.error || result.status !== 0) continue;
    const stdout = result.stdout ?? '';
    const match = stdout.match(/\[([^\]]+)\]/);
    let version: string | null = null;
    if (match) {
      version = match[1].replace(/^core\s+/i, '').trim();
    } else if (stdout.trim()) {
      version = stdout.split('\n')[0].trim();
    }
    cachedAnsible = { binary, version };
    const status: StatusResponse = { ansible: { available: true, ...cachedAnsible }, lint };
    cachedStatus = status;
    return status;
  }

  const status: StatusResponse = {
    ansible: { available: false, binary: tried[0] ?? 'ansible-playbook', version: null },
    lint,
  };
  cachedStatus = status;
  return status;
}

function hasCachedStatus(): boolean {
  return cachedStatus !== null;
}

// ---------------------------------------------------------------- history

let historyQueue: Promise<void> = Promise.resolve();

async function readHistoryFile(): Promise<RunRecord[]> {
  try {
    const raw = await readFile(HISTORY_FILE, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed as RunRecord[];
  } catch {
    // 履歴がまだ無い
  }
  return [];
}

function summarize(entry: RunRecord): HistorySummary {
  const summary: HistorySummary = {
    id: entry.id,
    kind: entry.kind,
    title: entry.title,
    status: entry.status,
    exitCode: entry.exitCode,
    startedAt: entry.startedAt,
    finishedAt: entry.finishedAt,
    durationMs: entry.durationMs,
  };
  if (entry.playbookId) summary.playbookId = entry.playbookId;
  if (entry.playbookName) summary.playbookName = entry.playbookName;
  if (entry.hostName) summary.hostName = entry.hostName;
  if (entry.error) summary.error = entry.error;
  return summary;
}

export async function listHistory(): Promise<HistorySummary[]> {
  await historyQueue;
  const entries = await readHistoryFile();
  return entries.map(summarize);
}

export async function readHistoryEntry(id: string): Promise<RunRecord | null> {
  await historyQueue;
  const entries = await readHistoryFile();
  return entries.find((entry) => entry.id === id) ?? null;
}

function appendHistory(entry: RunRecord): void {
  historyQueue = historyQueue
    .then(async () => {
      const entries = await readHistoryFile();
      entries.unshift(entry);
      const trimmed = entries.slice(0, MAX_HISTORY);
      await mkdir(DATA_DIR, { recursive: true });
      const temp = `${HISTORY_FILE}.${process.pid}.tmp`;
      await writeFile(temp, JSON.stringify(trimmed, null, 2), { mode: 0o600 });
      await rename(temp, HISTORY_FILE);
    })
    .catch((error) => {
      console.error('[history] Failed to save history:', error);
    });
}

// ---------------------------------------------------------------- runs

function writeSse(res: ServerResponse, event: string, data: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    // 切断済み
  }
}

function broadcast(run: ActiveRun, event: string, data: unknown): void {
  for (const res of run.listeners) writeSse(res, event, data);
}

function makeRun(
  kind: RunKind,
  title: string,
  meta: { playbookId?: string; playbookName?: string; hostName?: string },
): ActiveRun {
  return {
    id: randomUUID(),
    kind,
    title,
    ...(meta.playbookId ? { playbookId: meta.playbookId } : {}),
    ...(meta.playbookName ? { playbookName: meta.playbookName } : {}),
    ...(meta.hostName ? { hostName: meta.hostName } : {}),
    status: 'running',
    exitCode: null,
    startedAt: new Date().toISOString(),
    startedAtMs: Date.now(),
    output: [],
    listeners: new Set(),
    child: null,
    cancelled: false,
    finished: false,
    cleanupPaths: [],
    agent: null,
    extraEnv: {},
  };
}

function cleanupRunResources(run: ActiveRun): void {
  for (const path of run.cleanupPaths) {
    void unlink(path).catch(() => {});
  }
  run.cleanupPaths = [];
  if (run.agent) {
    const agent = run.agent;
    run.agent = null;
    void agent.cleanup().catch(() => {});
  }
}

function finalize(run: ActiveRun, status: RunStatus, exitCode: number | null): void {
  if (run.finished) return;
  run.finished = true;
  run.status = status;
  run.exitCode = exitCode;

  const finishedAt = new Date().toISOString();
  const durationMs = Date.now() - run.startedAtMs;

  cleanupRunResources(run);

  broadcast(run, 'done', { status, exitCode, durationMs });
  for (const res of run.listeners) {
    if (!res.writableEnded) res.end();
  }
  run.listeners.clear();

  const entry: RunRecord = {
    id: run.id,
    kind: run.kind,
    title: run.title,
    status,
    exitCode,
    startedAt: run.startedAt,
    finishedAt,
    durationMs,
    output: run.output,
  };
  if (run.playbookId) entry.playbookId = run.playbookId;
  if (run.playbookName) entry.playbookName = run.playbookName;
  if (run.hostName) entry.hostName = run.hostName;
  if (run.error) entry.error = run.error;
  appendHistory(entry);
}

function addOutput(run: ActiveRun, stream: RunLogChunk['stream'], text: string): void {
  const item: RunLogChunk = { stream, text };
  run.output.push(item);
  broadcast(run, 'line', item);
}

function launchRun(run: ActiveRun, binary: string, args: string[], cwd: string): string {
  activeRuns.set(run.id, run);

  const env = ansibleEnv({
    ANSIBLE_NOCOLOR: '1',
    ANSIBLE_PYTHON_INTERPRETER: 'auto_silent',
    NO_COLOR: '1',
    ...run.extraEnv,
  });

  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawn(binary, args, { cwd, env });
  } catch (error) {
    const message = `Failed to start ${binary}: ${error instanceof Error ? error.message : String(error)}`;
    run.error = message;
    addOutput(run, 'stderr', `${message}\n`);
    finalize(run, 'error', null);
    return run.id;
  }

  run.child = child;
  child.stdin.on('error', () => {});
  child.stdin.end();

  const onData = (stream: RunLogChunk['stream']) => (chunk: Buffer) => {
    if (run.finished) return;
    addOutput(run, stream, chunk.toString('utf8'));
  };
  child.stdout.on('data', onData('stdout'));
  child.stderr.on('data', onData('stderr'));

  child.on('error', (error) => {
    if (run.finished) return;
    const message = `Failed to start ${binary}: ${error.message}`;
    run.error = message;
    addOutput(run, 'stderr', `${message}\n`);
    finalize(run, 'error', null);
  });

  child.on('close', (code) => {
    if (run.cancelled) {
      finalize(run, 'cancelled', code);
    } else if (code === 0) {
      finalize(run, 'success', 0);
    } else {
      finalize(run, 'failed', code);
    }
  });

  return run.id;
}

function failRunBeforeLaunch(run: ActiveRun, message: string): string {
  activeRuns.set(run.id, run);
  run.error = message;
  addOutput(run, 'stderr', `${message}\n`);
  finalize(run, 'failed', null);
  return run.id;
}

function ensureAnsibleAvailable(): AnsibleInfo {
  const ansible = getAnsibleStatus().ansible;
  if (!ansible.available) {
    throw new InputError(
      'ansible-playbook was not found. Run the setup step in the README (bash scripts/setup-ansible.sh).',
    );
  }
  return { binary: ansible.binary, version: ansible.version };
}

function ensureLintAvailable(): string {
  const lint = getAnsibleStatus().lint;
  if (!lint?.available) {
    throw new InputError('ansible-lint not found. Install it with .venv/bin/pip install ansible-lint');
  }
  return lint.binary;
}

function hostsForTarget(inventory: Inventory, target: string): InventoryHost[] {
  if (target === 'all') return inventory.hosts;
  if (inventory.groups.some((group) => group.name === target)) {
    return inventory.hosts.filter((host) => host.groups.includes(target));
  }
  const host = inventory.hosts.find((item) => item.name === target);
  return host ? [host] : [];
}

function sshKeyCandidates(hosts: InventoryHost[]): string[] {
  const keys = [
    ...new Set(
      hosts
        .filter((host) => host.connection === 'ssh' && host.keyFile)
        .map((host) => expandHome(host.keyFile as string))
        .filter((path) => existsSync(path)),
    ),
  ];
  if (keys.length > 0) return keys;
  return defaultSshKeyCandidates();
}

async function prepareSshAgent(run: ActiveRun, passphrase: string, hosts: InventoryHost[], dir: string): Promise<string | null> {
  try {
    const agent = await startSshAgentWithKeys(passphrase, sshKeyCandidates(hosts), dir);
    run.agent = agent;
    return agent.socketPath;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failRunBeforeLaunch(run, `${message}\n`);
    return null;
  }
}

async function writeVarsFile(
  run: ActiveRun,
  dir: string,
  vars: Record<string, string>,
  fileName = 'vars.json',
): Promise<string> {
  const path = join(dir, fileName);
  await writeFile(path, JSON.stringify(vars), { mode: 0o600 });
  run.cleanupPaths.push(path);
  return path;
}

async function createPingRun(input: unknown): Promise<{ id: string }> {
  const body = input as Record<string, unknown>;
  const hostName = typeof body.hostName === 'string' ? body.hostName.trim() : '';
  if (!hostName) throw new InputError('Host name is not specified');
  const checkBecome = body.checkBecome === true;
  const becomePassword = typeof body.becomePassword === 'string' ? body.becomePassword : '';
  const sshPassphrase = typeof body.sshPassphrase === 'string' ? body.sshPassphrase : '';
  const sshPassword = typeof body.sshPassword === 'string' ? body.sshPassword : '';

  const inventory = await getInventory();
  const host = findHost(inventory, hostName);
  if (!host) throw new InputError('Specified host not found');

  const ansible = ensureAnsibleAvailable();
  await writeInventoryYaml(inventory);

  const run = makeRun('ping', host.name, { hostName: host.name });
  const dir = join(RUNS_DIR, run.id);
  await mkdir(dir, { recursive: true, mode: 0o700 });

  const tasks = [
    '    - name: ping',
    '      ansible.builtin.ping: {}',
    '    - name: Check Python',
    '      ansible.builtin.shell:',
    '        cmd: "python3 --version 2>&1 || python --version 2>&1 || true"',
    '      register: python_check',
    '      changed_when: false',
    '    - name: Show Python version',
    '      ansible.builtin.debug:',
    '        msg: "Python: {{ python_check.stdout | default(\'Not found\') }}"',
  ];
  if (checkBecome) {
    tasks.push(
      '    - name: Check sudo (become)',
      '      ansible.builtin.command:',
      '        cmd: "true"',
      '      become: true',
      '      changed_when: false',
    );
  }
  const yaml = [
    '---',
    `- name: ${JSON.stringify(`Connection Test: ${host.name}`)}`,
    '  hosts: all',
    '  gather_facts: false',
    '  tasks:',
    ...tasks,
    '',
  ].join('\n');
  const pingPlaybook = join(dir, 'playbook.yml');
  await writeFile(pingPlaybook, yaml, { mode: 0o600 });

  let socketPath: string | null = null;
  if (sshPassphrase !== '') {
    socketPath = await prepareSshAgent(run, sshPassphrase, [host], dir);
    if (socketPath === null) return { id: run.id };
    run.extraEnv.SSH_AUTH_SOCK = socketPath;
  }

  const args = ['-i', INVENTORY_YAML, pingPlaybook, '--limit', host.name];
  if (checkBecome && becomePassword !== '') {
    const varsPath = await writeVarsFile(run, dir, { ansible_become_password: becomePassword });
    args.push('-e', `@${varsPath}`);
  }
  if (sshPassword !== '') {
    const sshVarsPath = await writeVarsFile(
      run,
      dir,
      { ansible_password: sshPassword, ansible_ssh_pass: sshPassword },
      'ssh_vars.json',
    );
    args.push('-e', `@${sshVarsPath}`);
  }
  const id = launchRun(run, ansible.binary, args, dir);
  return { id };
}

function validateLimit(value: unknown, inventory: Inventory): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw new InputError('Invalid target limit');
  const limit = value.trim();
  if (limit === '') return undefined;
  const exists =
    limit === 'all' ||
    inventory.groups.some((group) => group.name === limit) ||
    inventory.hosts.some((host) => host.name === limit);
  if (!exists) throw new InputError('Target limit (group or host) does not exist');
  return limit;
}

function validateTags(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new InputError(`Invalid ${label}`);
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  if (!TAG_RE.test(trimmed)) throw new InputError(`${label} may only contain letters, numbers, _ . : , -`);
  return trimmed;
}

async function createPlaybookRun(input: unknown): Promise<{ id: string }> {
  const body = input as Record<string, unknown>;
  const kind = body.kind;
  if (kind !== 'syntax' && kind !== 'lint' && kind !== 'check' && kind !== 'apply') {
    throw new InputError('Invalid run kind');
  }
  const playbookId = typeof body.playbookId === 'string' ? body.playbookId : '';
  if (!playbookId) throw new InputError('Playbook is not specified');

  const playbook = await getPlaybook(playbookId);
  const inventory = await getInventory();
  const ansible = ensureAnsibleAvailable();
  const lintBinary = kind === 'lint' ? ensureLintAvailable() : null;

  const limit = validateLimit(body.limit, inventory);
  const tags = validateTags(body.tags, 'Run tags');
  const skipTags = validateTags(body.skipTags, 'Skip tags');
  const becomePassword = typeof body.becomePassword === 'string' ? body.becomePassword : '';
  const vaultPassword = typeof body.vaultPassword === 'string' ? body.vaultPassword : '';
  const sshPassphrase = typeof body.sshPassphrase === 'string' ? body.sshPassphrase : '';
  const sshPassword = typeof body.sshPassword === 'string' ? body.sshPassword : '';
  const extraVarsRaw = typeof body.extraVars === 'string' ? body.extraVars : '';
  if (extraVarsRaw.length > 64 * 1024) throw new InputError('Extra vars are too large (max 64KB)');

  await writePlaybookFile(playbook);
  await writeInventoryYaml(inventory);

  const run = makeRun(kind, playbook.name, {
    playbookId: playbook.id,
    playbookName: playbook.name,
  });
  const dir = join(RUNS_DIR, run.id);
  await mkdir(dir, { recursive: true, mode: 0o700 });

  const fileArgs: string[] = ['-i', INVENTORY_YAML, playbookPath(playbook.name)];

  if (kind === 'lint') {
    const args = ['--nocolor', playbookPath(playbook.name)];
    const id = launchRun(run, lintBinary as string, args, ROOT);
    return { id };
  }

  if (kind === 'syntax') {
    const args = [...fileArgs, '--syntax-check'];
    const id = launchRun(run, ansible.binary, args, dir);
    return { id };
  }

  if (sshPassphrase !== '') {
    const targetHosts = hostsForTarget(inventory, limit ?? playbook.target);
    const hosts = targetHosts.length > 0 ? targetHosts : inventory.hosts;
    const socketPath = await prepareSshAgent(run, sshPassphrase, hosts, dir);
    if (socketPath === null) return { id: run.id };
    run.extraEnv.SSH_AUTH_SOCK = socketPath;
  }

  const args = [...fileArgs, '--diff'];
  if (kind === 'check') args.push('--check');
  if (limit) args.push('--limit', limit);
  if (tags) args.push('--tags', tags);
  if (skipTags) args.push('--skip-tags', skipTags);

  if (becomePassword !== '') {
    const varsPath = await writeVarsFile(run, dir, { ansible_become_password: becomePassword });
    args.push('-e', `@${varsPath}`);
  }
  if (sshPassword !== '') {
    const sshVarsPath = await writeVarsFile(
      run,
      dir,
      { ansible_password: sshPassword, ansible_ssh_pass: sshPassword },
      'ssh_vars.json',
    );
    args.push('-e', `@${sshVarsPath}`);
  }
  if (extraVarsRaw.trim() !== '') {
    const extraPath = join(dir, 'extra_vars.yml');
    await writeFile(extraPath, extraVarsRaw.endsWith('\n') ? extraVarsRaw : `${extraVarsRaw}\n`, {
      mode: 0o600,
    });
    run.cleanupPaths.push(extraPath);
    args.push('-e', `@${extraPath}`);
  }
  if (vaultPassword !== '') {
    const vaultPath = join(dir, 'vault-pass.txt');
    await writeFile(vaultPath, `${vaultPassword}\n`, { mode: 0o600 });
    run.cleanupPaths.push(vaultPath);
    args.push('--vault-password-file', vaultPath);
  }

  const id = launchRun(run, ansible.binary, args, dir);
  return { id };
}

export async function createRun(input: unknown): Promise<{ id: string }> {
  if (!input || typeof input !== 'object') throw new InputError('Invalid request');
  const kind = (input as Record<string, unknown>).kind;
  if (kind === 'ping') return createPingRun(input);
  if (kind === 'syntax' || kind === 'lint' || kind === 'check' || kind === 'apply') {
    return createPlaybookRun(input);
  }
  throw new InputError('Invalid run kind');
}

export function streamRun(id: string, req: IncomingMessage, res: ServerResponse): boolean {
  const run = activeRuns.get(id);
  if (!run) return false;

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');

  for (const chunk of run.output) {
    writeSse(res, 'line', chunk);
  }

  if (run.finished) {
    writeSse(res, 'done', {
      status: run.status,
      exitCode: run.exitCode,
      durationMs: Date.now() - run.startedAtMs,
    });
    res.end();
    return true;
  }

  run.listeners.add(res);
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(': ping\n\n');
  }, 15000);

  const cleanup = () => {
    clearInterval(heartbeat);
    run.listeners.delete(res);
  };
  res.on('close', cleanup);
  req.on('close', cleanup);
  return true;
}

export function hasActiveRuns(): boolean {
  for (const run of activeRuns.values()) {
    if (!run.finished) return true;
  }
  return false;
}

export function cancelRun(id: string): boolean {
  const run = activeRuns.get(id);
  if (!run || run.finished || !run.child) return false;
  run.cancelled = true;
  run.child.kill('SIGTERM');
  const timer = setTimeout(() => {
    if (!run.finished && run.child) run.child.kill('SIGKILL');
  }, 3000);
  timer.unref();
  return true;
}
