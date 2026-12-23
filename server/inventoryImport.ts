import { execFile } from 'node:child_process';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Inventory, InventoryGroup, InventoryHost, InventoryImportResult } from '../shared/types.ts';
import { ansibleEnv, resolveAnsibleTool } from './ansibleEnv.ts';
import { InputError } from './errors.ts';
import { getInventory, saveInventory } from './inventory.ts';
import { ROOT } from './paths.ts';

const MAX_IMPORT_BYTES = 512 * 1024;
const GROUP_NAME_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const VAR_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function yamlScalar(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function varsToText(vars: Record<string, unknown>): string | undefined {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(vars)) {
    if (!VAR_KEY_RE.test(key)) continue;
    if (value === undefined) continue;
    lines.push(`${key}: ${yamlScalar(value)}`);
  }
  return lines.length > 0 ? lines.join('\n') : undefined;
}

function runInventoryList(content: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const dir = join(ROOT, '.runs');
    const tempPath = join(dir, `inventory-import-${process.pid}-${Date.now()}.yml`);
    const binary = resolveAnsibleTool('ansible-inventory', 'ANSIBLE_INVENTORY');
    void (async () => {
      try {
        await mkdir(dir, { recursive: true });
        await writeFile(tempPath, content, { mode: 0o600 });
        execFile(
          binary,
          ['-i', tempPath, '--list'],
          { env: ansibleEnv(), maxBuffer: 16 * 1024 * 1024, timeout: 30000, encoding: 'utf8' },
          (error, stdout, stderr) => {
            void unlink(tempPath).catch(() => {});
            if (error) {
              const detail = `${stderr || ''}${stdout || ''}`
                .split('\n')
                .map((line) => line.trim())
                .filter(Boolean)
                .slice(-3)
                .join('\n');
              reject(new InputError(`Could not parse inventory: ${detail || error.message}`));
              return;
            }
            try {
              resolve(JSON.parse(stdout));
            } catch {
              reject(new InputError('Could not read the inventory content'));
            }
          },
        );
      } catch (error) {
        void unlink(tempPath).catch(() => {});
        reject(new InputError(`Could not parse inventory: ${error instanceof Error ? error.message : String(error)}`));
      }
    })();
  });
}

async function extractGroupVars(content: string): Promise<Record<string, Record<string, unknown>>> {
  const vars: Record<string, Record<string, unknown>> = {};
  if (content.trimStart().startsWith('[')) {
    let current: string | null = null;
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line === '' || line.startsWith('#') || line.startsWith(';')) continue;
      if (line.startsWith('[') && line.endsWith(']')) {
        const name = line.slice(1, -1).trim();
        current = name.endsWith(':vars') ? name.slice(0, -5).trim() : null;
        if (current) vars[current] = vars[current] ?? {};
        continue;
      }
      if (!current) continue;
      const eq = line.indexOf('=');
      if (eq < 1) continue;
      const key = line.slice(0, eq).trim();
      let value: unknown = line.slice(eq + 1).trim();
      if (typeof value === 'string' && value.length >= 2) {
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
          value = value.slice(1, -1);
        }
      }
      vars[current][key] = value;
    }
    return vars;
  }

  // YAML は .venv の PyYAML でグループ変数だけ取り出す
  const python = resolveAnsibleTool('python', 'ANSIBLE_PYTHON');
  const script = `import sys, json, yaml
try:
    data = yaml.safe_load(sys.stdin.read())
except Exception:
    print('{}')
    sys.exit(0)
out = {}
def walk(children):
    if not isinstance(children, dict):
        return
    for name, group in children.items():
        if not isinstance(group, dict):
            continue
        gv = group.get('vars')
        if isinstance(gv, dict):
            out[name] = gv
        walk(group.get('children'))
if isinstance(data, dict) and isinstance(data.get('all'), dict):
    walk(data['all'].get('children'))
print(json.dumps(out, default=str))
`;
  return new Promise((resolve) => {
    execFile(
      python,
      ['-c', script],
      { env: ansibleEnv(), maxBuffer: 4 * 1024 * 1024, timeout: 15000, encoding: 'utf8' },
      (error, stdout) => {
        if (error) {
          resolve({});
          return;
        }
        try {
          const parsed: unknown = JSON.parse(stdout || '{}');
          resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, Record<string, unknown>>) : {});
        } catch {
          resolve({});
        }
      },
    ).stdin?.end(content);
  });
}

function parseImported(raw: unknown, extractedGroupVars: Record<string, Record<string, unknown>> = {}): Inventory {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new InputError('Could not read the inventory');
  }
  const data = raw as Record<string, unknown>;
  const meta =
    data._meta && typeof data._meta === 'object' ? (data._meta as Record<string, unknown>) : {};
  const hostvars =
    meta.hostvars && typeof meta.hostvars === 'object'
      ? (meta.hostvars as Record<string, Record<string, unknown>>)
      : {};

  const rawGroups = Object.entries(data).filter(
    ([key]) => key !== 'all' && key !== '_meta',
  );

  const groups: InventoryGroup[] = [];
  const groupVarKeys = new Set<string>();
  for (const [name, value] of rawGroups) {
    if (!GROUP_NAME_RE.test(name)) continue;
    const group = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
    const fromRaw =
      group.vars && typeof group.vars === 'object' ? (group.vars as Record<string, unknown>) : {};
    const extracted = extractedGroupVars[name];
    const varsObj =
      extracted && Object.keys(extracted).length > 0 ? extracted : fromRaw;
    for (const key of Object.keys(varsObj)) groupVarKeys.add(key);
    const vars = varsToText(varsObj);
    groups.push({ name, ...(vars ? { vars } : {}) });
  }

  const groupNames = new Set(groups.map((group) => group.name));
  const hostGroups = new Map<string, string[]>();
  for (const [name, value] of rawGroups) {
    if (!groupNames.has(name)) continue;
    const group = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
    const hosts = Array.isArray(group.hosts) ? group.hosts : [];
    for (const hostName of hosts) {
      if (typeof hostName !== 'string') continue;
      const list = hostGroups.get(hostName) ?? [];
      if (!list.includes(name)) list.push(name);
      hostGroups.set(hostName, list);
    }
  }

  const allHostNames = new Set<string>(Object.keys(hostvars));
  for (const name of hostGroups.keys()) allHostNames.add(name);
  if (allHostNames.size === 0) throw new InputError('No hosts found in the inventory');

  // グループ変数がホスト変数にも展開されている場合があるので、同じキーはホスト変数から除く
  const groupVarsByName = new Map<string, Record<string, unknown>>();
  for (const [name, value] of rawGroups) {
    if (!groupNames.has(name)) continue;
    const group = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
    const extracted = extractedGroupVars[name];
    if (extracted && Object.keys(extracted).length > 0) {
      groupVarsByName.set(name, extracted);
    } else if (group.vars && typeof group.vars === 'object') {
      groupVarsByName.set(name, group.vars as Record<string, unknown>);
    }
  }

  const hosts: InventoryHost[] = [];
  for (const name of [...allHostNames].sort((a, b) => a.localeCompare(b))) {
    const hv = hostvars[name] && typeof hostvars[name] === 'object' ? { ...hostvars[name] } : {};
    let hostGroupList = hostGroups.get(name) ?? [];
    if (hostGroupList.length === 0 && !groups.some((group) => group.name === 'ungrouped')) {
      groups.push({ name: 'ungrouped' });
      groupNames.add('ungrouped');
    }
    if (hostGroupList.length === 0) hostGroupList = ['ungrouped'];

    const connection = hv.ansible_connection === 'local' ? 'local' : 'ssh';
    const host: InventoryHost = { name, groups: hostGroupList, connection };

    if (connection === 'ssh') {
      if (typeof hv.ansible_host === 'string' && hv.ansible_host.trim() !== '') {
        host.address = hv.ansible_host.trim();
      }
      if (typeof hv.ansible_user === 'string' && hv.ansible_user.trim() !== '') {
        host.user = hv.ansible_user.trim();
      }
      const portRaw = hv.ansible_port;
      const port = typeof portRaw === 'number' ? portRaw : typeof portRaw === 'string' ? Number(portRaw) : NaN;
      if (Number.isInteger(port) && port >= 1 && port <= 65535) host.port = port;
      if (typeof hv.ansible_ssh_private_key_file === 'string' && hv.ansible_ssh_private_key_file.trim() !== '') {
        host.keyFile = hv.ansible_ssh_private_key_file.trim();
      }
      if (typeof hv.ansible_ssh_common_args === 'string') {
        const match = /^(?:-o\s+)?ProxyJump=([^\s]+)$/.exec(hv.ansible_ssh_common_args.trim());
        if (match) {
          host.proxyJump = match[1];
        }
      }
    }

    const consumed = new Set([
      'ansible_connection',
      'ansible_host',
      'ansible_user',
      'ansible_port',
      'ansible_ssh_private_key_file',
    ]);
    if (host.proxyJump) consumed.add('ansible_ssh_common_args');

    // グループ変数として扱ったキーを除く
    const groupValues: Array<Record<string, unknown>> = [];
    for (const groupName of hostGroupList) {
      const gv = groupVarsByName.get(groupName);
      if (gv) groupValues.push(gv);
    }
    const remaining: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(hv)) {
      if (consumed.has(key)) continue;
      if (groupVarKeys.has(key)) {
        const sameAsGroup = groupValues.some(
          (gv) => key in gv && JSON.stringify(gv[key]) === JSON.stringify(value),
        );
        if (sameAsGroup) continue;
      }
      remaining[key] = value;
    }
    const vars = varsToText(remaining);
    if (vars) host.vars = vars;
    hosts.push(host);
  }

  return { groups, hosts };
}

export async function importInventory(content: unknown, replace: unknown): Promise<InventoryImportResult> {
  if (typeof content !== 'string' || content.trim() === '') {
    throw new InputError('Enter inventory content');
  }
  if (Buffer.byteLength(content, 'utf8') > MAX_IMPORT_BYTES) {
    throw new InputError('Inventory content is too large (max 512KB)');
  }
  const [rawInventory, groupVars] = await Promise.all([
    runInventoryList(content),
    extractGroupVars(content),
  ]);
  const parsed = parseImported(rawInventory, groupVars);
  const counts = { groups: parsed.groups.length, hosts: parsed.hosts.length };
  if (replace === true) {
    await saveInventory(parsed);
    return { inventory: parsed, imported: counts };
  }

  const existing = await getInventory();
  const groupMap = new Map(existing.groups.map((group) => [group.name, group]));
  for (const group of parsed.groups) {
    const current = groupMap.get(group.name);
    if (current) {
      if (group.vars) current.vars = group.vars;
    } else {
      const created: InventoryGroup = { ...group };
      existing.groups.push(created);
      groupMap.set(created.name, created);
    }
  }
  const hostMap = new Map(existing.hosts.map((host) => [host.name, host]));
  for (const host of parsed.hosts) {
    const current = hostMap.get(host.name);
    if (current) {
      const index = existing.hosts.indexOf(current);
      existing.hosts[index] = host;
    } else {
      existing.hosts.push(host);
    }
  }
  await saveInventory(existing);
  return { inventory: existing, imported: counts };
}
