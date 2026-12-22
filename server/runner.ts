import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type {
  HistorySummary,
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

const MAX_HISTORY = 80;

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
  varsPath: string | null;
  error?: string;
}

const activeRuns = new Map<string, ActiveRun>();

// ---------------------------------------------------------------- ansible

interface AnsibleInfo {
  binary: string;
  version: string | null;
}

let cachedAnsible: AnsibleInfo | null = null;

function candidateBinaries(): string[] {
  const candidates: string[] = [];
  if (process.env.ANSIBLE_PLAYBOOK) candidates.push(process.env.ANSIBLE_PLAYBOOK);
  const local = join(ROOT, '.venv', 'bin', 'ansible-playbook');
  if (existsSync(local)) candidates.push(local);
  candidates.push('ansible-playbook');
  return [...new Set(candidates)];
}

export function getAnsibleStatus(): StatusResponse {
  if (cachedAnsible) {
    return { ansible: { available: true, ...cachedAnsible } };
  }

  const env = { ...process.env, PYTHONWARNINGS: 'ignore' };
  const tried: string[] = [];

  for (const binary of candidateBinaries()) {
    tried.push(binary);
    const result = spawnSync(binary, ['--version'], {
      encoding: 'utf8',
      env,
      timeout: 8000,
    });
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
    return { ansible: { available: true, ...cachedAnsible } };
  }

  return {
    ansible: {
      available: false,
      binary: tried[0] ?? 'ansible-playbook',
      version: null,
    },
  };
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
      console.error('[history] 履歴の保存に失敗しました:', error);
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
    varsPath: null,
  };
}

function finalize(run: ActiveRun, status: RunStatus, exitCode: number | null): void {
  if (run.finished) return;
  run.finished = true;
  run.status = status;
  run.exitCode = exitCode;

  const finishedAt = new Date().toISOString();
  const durationMs = Date.now() - run.startedAtMs;

  if (run.varsPath) {
    void unlink(run.varsPath).catch(() => {});
  }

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

function launchRun(run: ActiveRun, binary: string, args: string[], cwd: string): string {
  activeRuns.set(run.id, run);

  const env = ansibleEnv({
    ANSIBLE_NOCOLOR: '1',
    ANSIBLE_PYTHON_INTERPRETER: 'auto_silent',
  });

  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawn(binary, args, { cwd, env });
  } catch (error) {
    const message = `ansible-playbook の起動に失敗しました: ${error instanceof Error ? error.message : String(error)}`;
    run.error = message;
    const chunk: RunLogChunk = { stream: 'stderr', text: `${message}\n` };
    run.output.push(chunk);
    broadcast(run, 'line', chunk);
    finalize(run, 'error', null);
    return run.id;
  }

  run.child = child;
  child.stdin.end();

  const onData = (stream: RunLogChunk['stream']) => (chunk: Buffer) => {
    if (run.finished) return;
    const item: RunLogChunk = { stream, text: chunk.toString('utf8') };
    run.output.push(item);
    broadcast(run, 'line', item);
  };
  child.stdout.on('data', onData('stdout'));
  child.stderr.on('data', onData('stderr'));

  child.on('error', (error) => {
    if (run.finished) return;
    const message = `ansible-playbook の起動に失敗しました: ${error.message}`;
    run.error = message;
    const chunk: RunLogChunk = { stream: 'stderr', text: `${message}\n` };
    run.output.push(chunk);
    broadcast(run, 'line', chunk);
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

function ensureAnsibleAvailable(): AnsibleInfo {
  const ansible = getAnsibleStatus().ansible;
  if (!ansible.available) {
    throw new InputError(
      'ansible-playbook が見つかりません。README のセットアップ手順（bash scripts/setup-ansible.sh）を実行してください。',
    );
  }
  return { binary: ansible.binary, version: ansible.version };
}

async function createPingRun(input: unknown): Promise<{ id: string }> {
  const body = input as Record<string, unknown>;
  const hostName = typeof body.hostName === 'string' ? body.hostName.trim() : '';
  if (!hostName) throw new InputError('ホスト名が指定されていません');

  const inventory = await getInventory();
  const host = findHost(inventory, hostName);
  if (!host) throw new InputError('指定されたホストが見つかりません');

  const ansible = ensureAnsibleAvailable();
  await writeInventoryYaml(inventory);

  const run = makeRun('ping', host.name, { hostName: host.name });
  const dir = join(RUNS_DIR, run.id);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const pingPlaybook = join(dir, 'playbook.yml');
  const yaml = [
    '---',
    `- name: ${JSON.stringify(`接続確認: ${host.name}`)}`,
    '  hosts: all',
    '  gather_facts: false',
    '  tasks:',
    '    - name: ping',
    '      ansible.builtin.ping: {}',
    '',
  ].join('\n');
  await writeFile(pingPlaybook, yaml, { mode: 0o600 });

  const args = ['-i', INVENTORY_YAML, pingPlaybook, '--limit', host.name];
  const id = launchRun(run, ansible.binary, args, dir);
  return { id };
}

async function createPlaybookRun(input: unknown): Promise<{ id: string }> {
  const body = input as Record<string, unknown>;
  const kind = body.kind;
  if (kind !== 'syntax' && kind !== 'check' && kind !== 'apply') {
    throw new InputError('実行種別が不正です');
  }
  const playbookId = typeof body.playbookId === 'string' ? body.playbookId : '';
  if (!playbookId) throw new InputError('Playbook が指定されていません');

  const playbook = await getPlaybook(playbookId);
  const inventory = await getInventory();
  const ansible = ensureAnsibleAvailable();

  await writePlaybookFile(playbook);
  await writeInventoryYaml(inventory);

  const run = makeRun(kind, playbook.name, {
    playbookId: playbook.id,
    playbookName: playbook.name,
  });
  const dir = join(RUNS_DIR, run.id);
  await mkdir(dir, { recursive: true, mode: 0o700 });

  let varsPath: string | null = null;
  const becomePassword = typeof body.becomePassword === 'string' ? body.becomePassword : '';
  if (kind !== 'syntax' && becomePassword !== '') {
    varsPath = join(dir, 'vars.json');
    await writeFile(varsPath, JSON.stringify({ ansible_become_password: becomePassword }), {
      mode: 0o600,
    });
    run.varsPath = varsPath;
  }

  const args = ['-i', INVENTORY_YAML, playbookPath(playbook.name)];
  if (kind === 'syntax') {
    args.push('--syntax-check');
  } else {
    args.push('--diff');
    if (kind === 'check') args.push('--check');
  }
  if (varsPath) args.push('-e', `@${varsPath}`);

  const id = launchRun(run, ansible.binary, args, dir);
  return { id };
}

export async function createRun(input: unknown): Promise<{ id: string }> {
  if (!input || typeof input !== 'object') throw new InputError('リクエストが不正です');
  const kind = (input as Record<string, unknown>).kind;
  if (kind === 'ping') return createPingRun(input);
  if (kind === 'syntax' || kind === 'check' || kind === 'apply') return createPlaybookRun(input);
  throw new InputError('実行種別が不正です');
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
