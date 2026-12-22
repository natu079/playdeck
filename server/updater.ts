import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type {
  RunLogChunk,
  UpdateCheck,
  UpdateCommit,
  UpdateDoneEvent,
  UpdateJobState,
  UpdateJobSummary,
  VersionInfo,
} from '../shared/types.ts';
import { InputError } from './errors.ts';
import { ROOT } from './paths.ts';
import { hasActiveRuns } from './runner.ts';

const MAX_LOG_CHARS = 200_000;

interface CaptureResult {
  code: number;
  stdout: string;
  stderr: string;
}

function baseEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: 'C' };
  delete env.NODE_ENV;
  return env;
}

function gitEnv(): NodeJS.ProcessEnv {
  return { ...baseEnv(), GIT_TERMINAL_PROMPT: '0' };
}

function capture(
  command: string,
  args: string[],
  timeoutMs = 20000,
  env: NodeJS.ProcessEnv = baseEnv(),
): Promise<CaptureResult> {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';
    let stderr = '';
    let child;
    try {
      child = spawn(command, args, { cwd: ROOT, env });
    } catch (error) {
      resolve({ code: -1, stdout, stderr: error instanceof Error ? error.message : String(error) });
      return;
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, timeoutMs);
    const finish = (result: CaptureResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      finish({ code: -1, stdout, stderr: `${stderr}${error.message}` });
    });
    child.on('close', (code) => {
      finish({ code: code ?? -1, stdout, stderr });
    });
  });
}

function firstLine(text: string): string {
  return text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '') ?? '';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function emptyVersion(): VersionInfo {
  return { branch: null, sha: null, short: null, subject: null, date: null };
}

async function readVersion(): Promise<{ isRepo: boolean; info: VersionInfo; dirty: string[] }> {
  if (!existsSync(join(ROOT, '.git'))) {
    return { isRepo: false, info: emptyVersion(), dirty: [] };
  }

  const [head, branch, status] = await Promise.all([
    capture('git', ['log', '-1', '--format=%H%x00%h%x00%s%x00%cI'], 10000, gitEnv()),
    capture('git', ['rev-parse', '--abbrev-ref', 'HEAD'], 10000, gitEnv()),
    capture('git', ['status', '--porcelain', '--untracked-files=no'], 10000, gitEnv()),
  ]);

  const info = emptyVersion();
  if (head.code === 0) {
    const [sha, short, subject, date] = head.stdout.trim().split('\0');
    info.sha = sha || null;
    info.short = short || null;
    info.subject = subject || null;
    info.date = date || null;
  }
  if (branch.code === 0) {
    const name = branch.stdout.trim();
    info.branch = name === 'HEAD' ? null : name || null;
  }
  const dirty =
    status.code === 0
      ? status.stdout
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => line.replace(/^\S+\s+/, ''))
      : [];

  return { isRepo: info.sha !== null, info, dirty };
}

export async function checkForUpdate(): Promise<UpdateCheck> {
  const checkedAt = new Date().toISOString();
  const { isRepo, info, dirty } = await readVersion();

  if (!isRepo) {
    return {
      git: false,
      current: info,
      behind: 0,
      commits: [],
      dirty: [],
      checkedAt,
      canUpdate: false,
      reason: 'Git リポジトリではないため、Web から更新できません',
    };
  }

  const busy = updateJob !== null && updateJob.status === 'running';
  const finish = (behind: number, commits: UpdateCommit[], error?: string): UpdateCheck => {
    let canUpdate = behind > 0 && dirty.length === 0 && !busy;
    let reason: string | undefined;
    if (error) {
      canUpdate = false;
      reason = error;
    } else if (busy) {
      reason = 'アップデートを実行中です';
    } else if (dirty.length > 0) {
      reason = 'ローカルに未コミットの変更があるため更新できません';
    } else if (behind === 0) {
      reason = '最新です';
    }
    return {
      git: true,
      current: info,
      behind,
      commits,
      dirty,
      checkedAt,
      canUpdate,
      ...(reason ? { reason } : {}),
      ...(error ? { error } : {}),
    };
  };

  const fetched = await capture('git', ['fetch', '--quiet', 'origin'], 30000, gitEnv());
  if (fetched.code !== 0) {
    const message = firstLine(fetched.stderr) || firstLine(fetched.stdout) || 'リモートに接続できません';
    return finish(0, [], `更新情報の取得に失敗しました: ${message}`);
  }

  let upstream = '';
  const upstreamResult = await capture(
    'git',
    ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'],
    10000,
    gitEnv(),
  );
  if (upstreamResult.code === 0) upstream = upstreamResult.stdout.trim();
  if (!upstream) {
    const fallbackBranch = info.branch ?? 'main';
    const remoteRef = `origin/${fallbackBranch}`;
    const exists = await capture('git', ['rev-parse', '--verify', '--quiet', remoteRef], 10000, gitEnv());
    if (exists.code === 0) upstream = remoteRef;
  }
  if (!upstream) {
    return finish(0, [], 'リモートの追跡ブランチが見つかりません');
  }

  const countResult = await capture('git', ['rev-list', '--count', `HEAD..${upstream}`], 10000, gitEnv());
  if (countResult.code !== 0) {
    return finish(0, [], '更新件数の取得に失敗しました');
  }
  const behind = Number(countResult.stdout.trim()) || 0;

  let commits: UpdateCommit[] = [];
  if (behind > 0) {
    const logResult = await capture(
      'git',
      ['log', `HEAD..${upstream}`, '--format=%h%x09%s%x09%an%x09%cI', '-n', '30'],
      10000,
      gitEnv(),
    );
    if (logResult.code === 0) {
      commits = logResult.stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [sha, subject, author, date] = line.split('\t');
          return {
            sha: sha ?? '',
            subject: subject ?? '',
            author: author ?? '',
            date: date ?? '',
          };
        });
    }
  }

  return finish(behind, commits);
}

// ---------------------------------------------------------------- update job

let updateJob: UpdateJobState | null = null;
let logChars = 0;
const listeners = new Set<ServerResponse>();

function jobSummary(job: UpdateJobState): UpdateJobSummary {
  return {
    status: job.status,
    step: job.step,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    durationMs: job.durationMs,
    error: job.error,
    restarting: job.restarting,
  };
}

export function getUpdateStatus(): UpdateJobState {
  if (!updateJob) {
    return {
      status: 'idle',
      step: '',
      startedAt: null,
      finishedAt: null,
      durationMs: null,
      error: null,
      restarting: false,
      log: [],
    };
  }
  return updateJob;
}

function writeSse(res: ServerResponse, event: string, data: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    // 切断済み
  }
}

function broadcast(event: string, data: unknown): void {
  for (const res of listeners) writeSse(res, event, data);
}

function appendLog(stream: RunLogChunk['stream'], text: string): void {
  if (!updateJob) return;
  updateJob.log.push({ stream, text });
  logChars += text.length;
  while (logChars > MAX_LOG_CHARS && updateJob.log.length > 1) {
    const removed = updateJob.log.shift();
    if (removed) logChars -= removed.text.length;
  }
  broadcast('line', { stream, text });
}

function publishState(): void {
  if (!updateJob) return;
  broadcast('state', jobSummary(updateJob));
}

function publishDone(): void {
  if (!updateJob) return;
  const payload: UpdateDoneEvent = {
    status: updateJob.status,
    error: updateJob.error,
    restarting: updateJob.restarting,
    durationMs: updateJob.durationMs,
  };
  broadcast('done', payload);
  for (const res of listeners) {
    if (!res.writableEnded) res.end();
  }
  listeners.clear();
}

function streamCommand(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, args, { cwd: ROOT, env });
    } catch (error) {
      appendLog('stderr', `起動に失敗しました: ${errorMessage(error)}\n`);
      resolve(-1);
      return;
    }
    child.stdout?.on('data', (chunk: Buffer) => appendLog('stdout', chunk.toString('utf8')));
    child.stderr?.on('data', (chunk: Buffer) => appendLog('stderr', chunk.toString('utf8')));
    child.on('error', (error) => {
      appendLog('stderr', `起動に失敗しました: ${error.message}\n`);
      resolve(-1);
    });
    child.on('close', (code) => resolve(code ?? -1));
  });
}

function procInfo(pid: number): { name: string; ppid: number } | null {
  try {
    const raw = readFileSync(`/proc/${pid}/status`, 'utf8');
    const name = /^Name:\s*(.+)$/m.exec(raw)?.[1]?.trim() ?? '';
    const ppid = Number(/^PPid:\s*(\d+)$/m.exec(raw)?.[1] ?? 0);
    return { name, ppid };
  } catch {
    return null;
  }
}

function runningUnderSystemd(): boolean {
  if (process.env.PLAYDECK_SYSTEMD === '1') return true;
  // INVOCATION_ID は端末側にも漏れることがあるので、親プロセスが systemd かを直接見る
  // ユニット経由: server(node) -> tsx(node) -> systemd の順に親が並ぶ
  let pid: number | null = process.ppid;
  for (let depth = 0; depth < 2 && pid && pid > 1; depth += 1) {
    const info = procInfo(pid);
    if (!info) break;
    if (info.name.startsWith('systemd')) return true;
    pid = info.ppid;
  }
  return false;
}

async function runUpdateJob(): Promise<void> {
  if (!updateJob) return;
  const startedAt = Date.now();
  const steps: Array<{ label: string; command: string; args: string[]; env?: NodeJS.ProcessEnv }> = [
    { label: 'git pull --ff-only', command: 'git', args: ['pull', '--ff-only'], env: gitEnv() },
    {
      label: 'npm install',
      command: 'npm',
      args: ['install', '--include=dev', '--no-audit', '--no-fund'],
    },
    { label: 'npm run build', command: 'npm', args: ['run', 'build'] },
  ];

  if (!existsSync(join(ROOT, '.venv', 'bin', 'ansible-lint')) || !existsSync(join(ROOT, '.venv', 'bin', 'ansible-playbook'))) {
    steps.splice(2, 0, {
      label: 'scripts/setup-ansible.sh',
      command: 'bash',
      args: ['scripts/setup-ansible.sh'],
    });
  }

  try {
    for (const step of steps) {
      updateJob.step = step.label;
      publishState();
      appendLog('stdout', `\n$ ${step.command} ${step.args.join(' ')}\n`);
      const code = await streamCommand(step.command, step.args, step.env ?? baseEnv());
      if (code !== 0) {
        throw new Error(`${step.label} が失敗しました (exit ${code})`);
      }
    }

    updateJob.status = 'success';
    updateJob.step = '完了';
    updateJob.restarting = runningUnderSystemd();
    updateJob.finishedAt = new Date().toISOString();
    updateJob.durationMs = Date.now() - startedAt;
    publishState();
    publishDone();

    if (updateJob.restarting) {
      appendLog('stdout', '\nサービスを再起動しています…\n');
      setTimeout(() => {
        for (const res of listeners) {
          try {
            res.end();
          } catch {
            // 無視
          }
        }
        listeners.clear();
        // systemd の Restart=always / on-failure で再起動させる
        process.exit(1);
      }, 600);
    }
  } catch (error) {
    const message = errorMessage(error);
    updateJob.status = 'failed';
    updateJob.error = message;
    updateJob.step = '失敗';
    updateJob.finishedAt = new Date().toISOString();
    updateJob.durationMs = Date.now() - startedAt;
    appendLog('stderr', `\nエラー: ${message}\n`);
    publishState();
    publishDone();
  }
}

export async function startUpdate(): Promise<{ ok: true }> {
  if (updateJob && updateJob.status === 'running') {
    throw new InputError('アップデートは既に実行中です');
  }
  if (!existsSync(join(ROOT, '.git'))) {
    throw new InputError('Git リポジトリではないため、Web からは更新できません');
  }
  if (hasActiveRuns()) {
    throw new InputError('タスクが実行中のためアップデートできません。完了してから再試行してください');
  }

  const status = await capture('git', ['status', '--porcelain', '--untracked-files=no'], 10000, gitEnv());
  if (status.code === 0 && status.stdout.trim() !== '') {
    throw new InputError('ローカルに未コミットの変更があるため更新できません');
  }

  updateJob = {
    status: 'running',
    step: '準備中',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    durationMs: null,
    error: null,
    restarting: false,
    log: [],
  };
  logChars = 0;
  publishState();
  void runUpdateJob();
  return { ok: true };
}

export function streamUpdate(req: IncomingMessage, res: ServerResponse): void {
  const finished = updateJob !== null && updateJob.status !== 'running';
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: finished ? 'close' : 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');

  if (updateJob) {
    for (const chunk of updateJob.log) writeSse(res, 'line', chunk);
    writeSse(res, 'state', jobSummary(updateJob));
    if (finished) {
      const payload: UpdateDoneEvent = {
        status: updateJob.status,
        error: updateJob.error,
        restarting: updateJob.restarting,
        durationMs: updateJob.durationMs,
      };
      writeSse(res, 'done', payload);
      res.end();
      return;
    }
  } else {
    writeSse(res, 'state', getUpdateStatus());
  }

  listeners.add(res);
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(': ping\n\n');
  }, 15000);

  const cleanup = () => {
    clearInterval(heartbeat);
    listeners.delete(res);
  };
  res.on('close', cleanup);
  req.on('close', cleanup);
}
