import { execFile } from 'node:child_process';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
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

const KEY_TYPE_PRIORITY = [
  'ssh-ed25519',
  'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521',
  'ssh-rsa',
];

function preferredIdentity(parsed: ParsedScanLine[]): string | null {
  for (const type of KEY_TYPE_PRIORITY) {
    const item = parsed.find((candidate) => candidate.type === type);
    if (item) return identity(item.type, item.key);
  }
  return parsed[0] ? identity(parsed[0].type, parsed[0].key) : null;
}

function hostPatterns(address: string, port: number): Set<string> {
  const patterns = new Set<string>([address, `[${address}]:${port}`]);
  if (port === 22) patterns.add(`[${address}]:22`);
  return patterns;
}

async function scanRawLines(host: InventoryHost): Promise<{ parsed: ParsedScanLine[]; address: string; port: number }> {
  if (host.connection !== 'ssh') {
    throw new InputError('Local connection hosts do not have host keys');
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
    throw new InputError(`Could not fetch host keys${reason ? `: ${reason}` : ''}`);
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
    throw new InputError(`Could not calculate host key fingerprints: ${fingerprint.stderr.trim()}`);
  }
  const lines = fingerprint.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return parsed.map((item, index) => {
    const match = /^(\d+)\s+(\S+)\s+/.exec(lines[index] ?? '');
    return {
      id: identity(item.type, item.key),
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
  const { address, port, keys, parsed } = await scanWith(host);
  return { host: host.name, address, port, keys, preferredId: preferredIdentity(parsed) };
}

export async function trustHostKeys(
  host: InventoryHost,
  selectedIds?: string[],
): Promise<KnownHostScan> {
  const { parsed, trustedSet } = await scanWith(host);
  const knownIds = new Set(parsed.map((item) => identity(item.type, item.key)));
  let wantedIds: Set<string>;
  if (selectedIds === undefined) {
    const preferred = preferredIdentity(parsed);
    wantedIds = new Set(preferred ? [preferred] : []);
  } else {
    wantedIds = new Set(selectedIds);
  }
  if (wantedIds.size === 0) {
    throw new InputError('Select a host key to register');
  }
  for (const id of wantedIds) {
    if (!knownIds.has(id)) {
      throw new InputError('The selected host key does not match the remote host');
    }
  }

  const seen = new Set<string>();
  const additions = parsed.filter((item) => {
    const id = identity(item.type, item.key);
    if (!wantedIds.has(id) || trustedSet.has(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  });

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
  return scanHostKeys(host);
}

export async function removeHostKeys(host: InventoryHost, keyIds: string[]): Promise<KnownHostScan> {
  if (host.connection !== 'ssh') {
    throw new InputError('Local connection hosts do not have host keys');
  }
  const wantedIds = new Set(keyIds.map((id) => id.trim()).filter(Boolean));
  if (wantedIds.size === 0) {
    throw new InputError('Select a host key to remove');
  }
  const address = host.address || host.name;
  const port = host.port || 22;
  const patterns = hostPatterns(address, port);
  const path = knownHostsPath();
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    throw new InputError('Host key not found in known_hosts');
  }

  let removed = 0;
  const kept: string[] = [];
  for (const line of raw.split('\n')) {
    const parsed = parseScanLine(line);
    if (!parsed) {
      kept.push(line);
      continue;
    }
    const matchesHost = parsed.hostField.split(',').some((field) => patterns.has(field));
    if (matchesHost && wantedIds.has(identity(parsed.type, parsed.key))) {
      removed += 1;
      continue;
    }
    kept.push(line);
  }
  if (removed === 0) {
    throw new InputError(
      'Host key not found in known_hosts (remove hashed entries with ssh-keygen -R)',
    );
  }
  let next = kept.join('\n');
  if (next !== '' && !next.endsWith('\n')) next += '\n';
  await writeFile(path, next, { mode: 0o600 });
  return scanHostKeys(host);
}
