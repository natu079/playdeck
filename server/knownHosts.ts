import { execFile } from 'node:child_process';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { InventoryHost, KnownHostKey, KnownHostScan } from '../shared/types.ts';
import { InputError } from './errors.ts';

export function knownHostsPath(): string {
  return process.env.PLAYDECK_KNOWN_HOSTS || join(homedir(), '.ssh', 'known_hosts');
}

function runCapture(
  command: string,
  args: string[],
  timeoutMs = 10000,
  input?: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = execFile(
      command,
      args,
      { timeout: timeoutMs, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          const code =
            typeof (error as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
              ? (error as unknown as { code: number }).code
              : 1;
          resolve({ code, stdout: stdout ?? '', stderr: stderr || error.message });
          return;
        }
        resolve({ code: 0, stdout: stdout ?? '', stderr: stderr ?? '' });
      },
    );
    if (child.stdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(input ?? '');
    }
  });
}

interface ParsedScanLine {
  line: string;
  hostField: string;
  type: string;
  key: string;
}

function parseScanLine(line: string): ParsedScanLine | null {
  const trimmed = line.trim();
  if (trimmed === '' || trimmed.startsWith('#')) return null;
  const parts = trimmed.split(/\s+/);
  if (parts.length < 3) return null;
  return { line: trimmed, hostField: parts[0], type: parts[1], key: parts[2] };
}

function identity(type: string, key: string): string {
  return `${type} ${key}`;
}

async function scanRawLines(host: InventoryHost): Promise<{ parsed: ParsedScanLine[]; address: string; port: number }> {
  if (host.connection !== 'ssh') {
    throw new InputError('ローカル接続のホストにはホスト鍵がありません');
  }
  const address = host.address || host.name;
  const port = host.port || 22;
  const result = await runCapture('ssh-keyscan', ['-T', '5', '-p', String(port), address], 12000);
  const parsed = result.stdout
    .split('\n')
    .map(parseScanLine)
    .filter((line): line is ParsedScanLine => line !== null);
  if (parsed.length === 0) {
    const reason = result.stderr
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(-2)
      .join(' / ');
    throw new InputError(`ホスト鍵を取得できませんでした${reason ? `: ${reason}` : ''}`);
  }
  return { parsed, address, port };
}

async function computeKeys(parsed: ParsedScanLine[]): Promise<KnownHostKey[]> {
  const fingerprint = await runCapture(
    'ssh-keygen',
    ['-lf', '-'],
    5000,
    `${parsed.map((item) => `${item.hostField} ${item.type} ${item.key}`).join('\n')}\n`,
  );
  if (fingerprint.code !== 0) {
    throw new InputError(`ホスト鍵のフィンガープリントを計算できませんでした: ${fingerprint.stderr.trim()}`);
  }
  const lines = fingerprint.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return parsed.map((item, index) => {
    const match = /^(\d+)\s+(\S+)\s+/.exec(lines[index] ?? '');
    return {
      type: item.type,
      fingerprint: match?.[2] ?? '',
      bits: match?.[1] ?? '',
      trusted: false,
    };
  });
}

async function trustedIdentitySet(address: string, port: number): Promise<Set<string>> {
  const pattern = port !== 22 ? `[${address}]:${port}` : address;
  const path = knownHostsPath();
  // ファイルが無い場合は ssh-keygen が失敗するだけ
  const result = await runCapture('ssh-keygen', ['-F', pattern, '-f', path], 5000);
  const set = new Set<string>();
  if (result.code !== 0) return set;
  for (const line of result.stdout.split('\n')) {
    const parsed = parseScanLine(line);
    if (parsed) set.add(identity(parsed.type, parsed.key));
  }
  return set;
}

async function scanWith(host: InventoryHost): Promise<{
  address: string;
  port: number;
  parsed: ParsedScanLine[];
  keys: KnownHostKey[];
  trustedSet: Set<string>;
}> {
  const { parsed, address, port } = await scanRawLines(host);
  const keys = await computeKeys(parsed);
  const trustedSet = await trustedIdentitySet(address, port);
  keys.forEach((key, index) => {
    const item = parsed[index];
    key.trusted = item ? trustedSet.has(identity(item.type, item.key)) : false;
  });
  return { address, port, parsed, keys, trustedSet };
}

export async function scanHostKeys(host: InventoryHost): Promise<KnownHostScan> {
  const { address, port, keys } = await scanWith(host);
  return { host: host.name, address, port, keys };
}

export async function trustHostKeys(host: InventoryHost): Promise<KnownHostScan> {
  const { address, port, parsed, keys, trustedSet } = await scanWith(host);
  const additions = parsed.filter((item) => !trustedSet.has(identity(item.type, item.key)));
  const path = knownHostsPath();
  if (additions.length > 0) {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    let prefix = '';
    try {
      const raw = await readFile(path, 'utf8');
      if (raw.length > 0 && !raw.endsWith('\n')) prefix = '\n';
    } catch {
      // 新規作成
    }
    await appendFile(path, `${prefix}${additions.map((item) => item.line).join('\n')}\n`, {
      mode: 0o600,
    });
  }
  for (const key of keys) key.trusted = true;
  return { host: host.name, address, port, keys };
}
