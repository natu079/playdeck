import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function expandHome(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/')) return join(homedir(), path.slice(2));
  return path;
}

export function defaultSshKeyCandidates(): string[] {
  const sshDir = join(homedir(), '.ssh');
  return ['id_ed25519', 'id_ecdsa', 'id_rsa', 'id_dsa']
    .map((name) => join(sshDir, name))
    .filter((path) => existsSync(path));
}

function execTool(
  command: string,
  args: string[],
  timeoutMs: number,
  extraEnv: NodeJS.ProcessEnv = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        timeout: timeoutMs,
        encoding: 'utf8',
        env: { ...process.env, ...extraEnv },
        maxBuffer: 4 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) {
          const code =
            typeof (error as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
              ? ((error as unknown as { code: number }).code)
              : 1;
          resolve({ code, stdout: stdout ?? '', stderr: stderr || error.message });
          return;
        }
        resolve({ code: 0, stdout: stdout ?? '', stderr: stderr ?? '' });
      },
    );
  });
}

function firstLine(text: string): string {
  return text
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean) ?? '';
}

export interface SshAgentSession {
  socketPath: string;
  agentPid: number | null;
  cleanup: () => Promise<void>;
}

export async function startSshAgentWithKeys(
  passphrase: string,
  keyFiles: string[],
  dir: string,
): Promise<SshAgentSession> {
  const candidates = [...new Set(keyFiles.map(expandHome))].filter((path) => existsSync(path));
  if (candidates.length === 0) {
    throw new Error('SSH private key not found (check the host private key path or provide ~/.ssh/id_*)');
  }

  await mkdir(dir, { recursive: true, mode: 0o700 });
  const socketPath = join(dir, 'agent.sock');
  const passFile = join(dir, 'passphrase');
  const askpass = join(dir, 'askpass.sh');
  await unlink(socketPath).catch(() => {});

  await writeFile(passFile, `${passphrase}\n`, { mode: 0o600 });
  await writeFile(askpass, '#!/bin/sh\ncat "$PLAYDECK_ASKPASS_FILE"\n', { mode: 0o700 });

  let agentPid: number | null = null;
  const cleanup = async () => {
    if (agentPid) {
      try {
        process.kill(agentPid, 'SIGTERM');
      } catch {
        // すでに終了
      }
    }
    await Promise.all([
      unlink(socketPath).catch(() => {}),
      unlink(passFile).catch(() => {}),
      unlink(askpass).catch(() => {}),
    ]);
  };

  const agent = await execTool('ssh-agent', ['-a', socketPath], 5000);
  if (agent.code !== 0) {
    await cleanup();
    throw new Error(`Could not start ssh-agent: ${firstLine(agent.stderr) || firstLine(agent.stdout)}`);
  }
  const pidMatch = /SSH_AGENT_PID=(\d+)/.exec(agent.stdout);
  agentPid = pidMatch ? Number(pidMatch[1]) : null;

  const askEnv: NodeJS.ProcessEnv = {
    SSH_AUTH_SOCK: socketPath,
    SSH_ASKPASS: askpass,
    SSH_ASKPASS_REQUIRE: 'force',
    DISPLAY: ':0',
    PLAYDECK_ASKPASS_FILE: passFile,
  };

  let added = 0;
  let lastError = '';
  for (const key of candidates) {
    const result = await execTool('ssh-add', [key], 6000, askEnv);
    if (result.code === 0) {
      added += 1;
    } else {
      lastError = firstLine(result.stderr) || firstLine(result.stdout);
    }
  }

  if (added === 0) {
    await cleanup();
    throw new Error(
      `The SSH key passphrase is incorrect or the key could not be loaded${lastError ? `: ${lastError}` : ''}`,
    );
  }

  return { socketPath, agentPid, cleanup };
}
