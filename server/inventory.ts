import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import type { Inventory, InventoryHost } from '../shared/types.ts';
import { InputError } from './errors.ts';
import { DATA_DIR, INVENTORY_JSON, INVENTORY_YAML } from './paths.ts';

const DEFAULT_INVENTORY: Inventory = {
  groups: [{ name: 'local' }],
  hosts: [{ name: 'localhost', groups: ['local'], connection: 'local' }],
};

const HOST_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const GROUP_NAME_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const PROXY_JUMP_RE = /^[A-Za-z0-9_.@:,/[\]=~+-]+$/;

export function parseVarLines(raw: string): Array<{ key: string; value: string; line: string }> {
  const result: Array<{ key: string; value: string; line: string }> = [];
  for (const original of raw.split(/\r?\n/)) {
    const line = original.trim();
    if (line === '' || line.startsWith('#')) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(line);
    if (!match) {
      throw new InputError(`Invalid variables format (enter one "key: value" per line): ${line.slice(0, 60)}`);
    }
    result.push({ key: match[1], value: match[2], line });
  }
  return result;
}

export function normalizeVars(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') throw new InputError('Invalid variables format');
  const lines = parseVarLines(raw);
  if (lines.length === 0) return undefined;
  return lines.map((item) => item.line).join('\n');
}

function defaultInventory(): Inventory {
  return JSON.parse(JSON.stringify(DEFAULT_INVENTORY)) as Inventory;
}

function normalizeLoadedInventory(value: unknown): Inventory | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.groups) || !Array.isArray(raw.hosts)) return null;

  const groups: Inventory['groups'] = [];
  for (const group of raw.groups) {
    if (!group || typeof group !== 'object') return null;
    const item = group as Record<string, unknown>;
    if (typeof item.name !== 'string' || item.name.trim() === '') return null;
    const name = item.name.trim();
    if (groups.some((existing) => existing.name === name)) continue;
    let vars: string | undefined;
    if (typeof item.vars === 'string' && item.vars.trim() !== '') {
      try {
        vars = normalizeVars(item.vars);
      } catch {
        vars = undefined;
      }
    }
    groups.push({ name, ...(vars ? { vars } : {}) });
  }
  if (groups.length === 0) return null;

  const hosts: Inventory['hosts'] = [];
  const groupNames = new Set(groups.map((group) => group.name));
  for (const host of raw.hosts) {
    if (!host || typeof host !== 'object') return null;
    const item = host as Record<string, unknown>;
    if (typeof item.name !== 'string' || typeof item.connection !== 'string') return null;
    if (item.connection !== 'local' && item.connection !== 'ssh') return null;

    let groupsForHost: string[] = [];
    if (Array.isArray(item.groups)) {
      groupsForHost = item.groups.filter(
        (entry): entry is string => typeof entry === 'string' && groupNames.has(entry),
      );
    } else if (typeof item.group === 'string' && groupNames.has(item.group)) {
      // 旧データ形式（1ホスト1グループ）からの移行
      groupsForHost = [item.group];
    }
    groupsForHost = [...new Set(groupsForHost)];
    if (groupsForHost.length === 0) groupsForHost = [groups[0].name];

    const normalized: InventoryHost = {
      name: item.name,
      groups: groupsForHost,
      connection: item.connection,
    };
    if (typeof item.address === 'string' && item.address !== '') normalized.address = item.address;
    if (typeof item.user === 'string' && item.user !== '') normalized.user = item.user;
    if (typeof item.port === 'number' && Number.isInteger(item.port)) normalized.port = item.port;
    if (typeof item.keyFile === 'string' && item.keyFile !== '') normalized.keyFile = item.keyFile;
    if (typeof item.proxyJump === 'string' && item.proxyJump !== '') normalized.proxyJump = item.proxyJump;
    if (typeof item.vars === 'string' && item.vars.trim() !== '') {
      try {
        const vars = normalizeVars(item.vars);
        if (vars) normalized.vars = vars;
      } catch {
        // 壊れた変数は無視して読み込む
      }
    }
    hosts.push(normalized);
  }

  return { groups, hosts };
}

async function atomicWrite(path: string, content: string): Promise<void> {
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, content, 'utf8');
  await rename(temp, path);
}

export async function getInventory(): Promise<Inventory> {
  try {
    const raw = await readFile(INVENTORY_JSON, 'utf8');
    const normalized = normalizeLoadedInventory(JSON.parse(raw));
    if (normalized) return normalized;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[inventory] Failed to load inventory.json:', error);
    }
  }
  const inventory = defaultInventory();
  await saveInventory(inventory);
  return inventory;
}

function yamlKey(name: string): string {
  return /^[A-Za-z0-9_.-]+$/.test(name) ? name : JSON.stringify(name);
}

function hostVars(host: InventoryHost, custom: boolean): Array<[string, string]> {
  const vars = new Map<string, string>();
  if (host.connection === 'local') {
    vars.set('ansible_connection', JSON.stringify('local'));
  } else {
    vars.set('ansible_host', JSON.stringify(host.address || host.name));
    if (host.user) vars.set('ansible_user', JSON.stringify(host.user));
    if (host.port) vars.set('ansible_port', String(host.port));
    if (host.keyFile) vars.set('ansible_ssh_private_key_file', JSON.stringify(host.keyFile));
  }

  const customLines = custom && host.vars ? host.vars.split('\n') : [];
  const customKeys = new Set<string>();
  for (const line of customLines) {
    const normalized = line.trim();
    if (normalized === '' || normalized.startsWith('#')) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(normalized);
    if (!match) continue;
    customKeys.add(match[1]);
    vars.set(match[1], match[2]);
  }

  if (host.connection === 'ssh' && host.proxyJump && !customKeys.has('ansible_ssh_common_args')) {
    vars.set('ansible_ssh_common_args', JSON.stringify(`-o ProxyJump=${host.proxyJump}`));
  }

  return [...vars.entries()];
}

export function buildInventoryYaml(inventory: Inventory): string {
  const lines: string[] = ['all:'];
  if (inventory.groups.length === 0) {
    lines.push('  hosts: {}');
    lines.push('');
    return lines.join('\n');
  }

  lines.push('  children:');
  const definedHosts = new Set<string>();
  for (const group of inventory.groups) {
    lines.push(`    ${yamlKey(group.name)}:`);
    const groupVarLines = group.vars ? group.vars.split('\n').filter((line) => line.trim() !== '') : [];
    if (groupVarLines.length > 0) {
      lines.push('      vars:');
      for (const line of groupVarLines) {
        lines.push(`        ${line.trim()}`);
      }
    }
    const hosts = inventory.hosts.filter((host) => host.groups.includes(group.name));
    if (hosts.length === 0) {
      lines.push('      hosts: {}');
      continue;
    }
    lines.push('      hosts:');
    for (const host of hosts) {
      if (definedHosts.has(host.name)) {
        lines.push(`        ${yamlKey(host.name)}: {}`);
        continue;
      }
      definedHosts.add(host.name);
      const vars = hostVars(host, true);
      if (vars.length === 0) {
        lines.push(`        ${yamlKey(host.name)}: {}`);
        continue;
      }
      lines.push(`        ${yamlKey(host.name)}:`);
      for (const [key, value] of vars) {
        lines.push(`          ${key}: ${value}`);
      }
    }
  }
  lines.push('');
  return lines.join('\n');
}

export async function saveInventory(inventory: Inventory): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  await atomicWrite(INVENTORY_JSON, `${JSON.stringify(inventory, null, 2)}\n`);
  await writeFile(INVENTORY_YAML, buildInventoryYaml(inventory), 'utf8');
}

export async function writeInventoryYaml(inventory: Inventory): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(INVENTORY_YAML, buildInventoryYaml(inventory), 'utf8');
}

export async function addGroup(input: unknown): Promise<Inventory> {
  if (!input || typeof input !== 'object') throw new InputError('Invalid input');
  const body = input as Record<string, unknown>;
  const rawName = body.name;
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (!name) throw new InputError('Group name is required');
  if (!GROUP_NAME_RE.test(name)) {
    throw new InputError('Group name may only contain letters, numbers, _ and - (must start with a letter or _)');
  }
  const inventory = await getInventory();
  if (inventory.groups.some((group) => group.name === name)) {
    throw new InputError(`Group "${name}" already exists`);
  }
  const vars = normalizeVars(body.vars);
  inventory.groups.push({ name, ...(vars ? { vars } : {}) });
  await saveInventory(inventory);
  return inventory;
}

export async function updateGroup(currentName: string, input: unknown): Promise<Inventory> {
  if (!input || typeof input !== 'object') throw new InputError('Invalid input');
  const body = input as Record<string, unknown>;
  const inventory = await getInventory();
  const group = inventory.groups.find((item) => item.name === currentName);
  if (!group) throw new InputError('Group not found');
  const vars = normalizeVars(body.vars);
  if (vars) group.vars = vars;
  else delete group.vars;
  await saveInventory(inventory);
  return inventory;
}

export async function deleteGroup(name: string): Promise<Inventory> {
  const inventory = await getInventory();
  if (!inventory.groups.some((group) => group.name === name)) {
    throw new InputError('Group not found');
  }
  if (inventory.groups.length <= 1) {
    throw new InputError('Cannot delete the last group');
  }
  if (inventory.hosts.some((host) => host.groups.includes(name))) {
    throw new InputError('Cannot delete a group that has hosts');
  }
  inventory.groups = inventory.groups.filter((group) => group.name !== name);
  await saveInventory(inventory);
  return inventory;
}

function optionalText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function normalizeHost(
  input: unknown,
  inventory: Inventory,
  originalName?: string,
): InventoryHost {
  if (!input || typeof input !== 'object') throw new InputError('Invalid input');
  const body = input as Record<string, unknown>;

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) throw new InputError('Host name is required');
  if (!HOST_NAME_RE.test(name)) {
    throw new InputError('Host name may only contain letters, numbers, ., _ and -');
  }
  if (inventory.hosts.some((host) => host.name === name && host.name !== originalName)) {
    throw new InputError(`Host "${name}" is already registered`);
  }

  const groupNames = new Set(inventory.groups.map((group) => group.name));
  let rawGroups: unknown = body.groups;
  if (!Array.isArray(rawGroups) && typeof body.group === 'string') rawGroups = [body.group];
  const groups = Array.isArray(rawGroups)
    ? [
        ...new Set(
          rawGroups
            .filter((entry): entry is string => typeof entry === 'string')
            .map((entry) => entry.trim())
            .filter((entry) => entry !== ''),
        ),
      ]
    : [];
  if (groups.length === 0) throw new InputError('Select at least one group');
  if (groups.some((group) => !groupNames.has(group))) {
    throw new InputError('A selected group does not exist');
  }

  const connection =
    body.connection === 'local' ? 'local' : body.connection === 'ssh' ? 'ssh' : null;
  if (!connection) throw new InputError('Invalid connection type');

  const vars = normalizeVars(body.vars);

  if (connection === 'local') {
    return { name, groups, connection: 'local', ...(vars ? { vars } : {}) };
  }

  const address = optionalText(body.address) ?? name;
  if (/\s/.test(address)) throw new InputError('Address cannot contain spaces');

  const host: InventoryHost = { name, groups, connection, address };
  const user = optionalText(body.user);
  if (user) host.user = user;
  const keyFile = optionalText(body.keyFile);
  if (keyFile) host.keyFile = keyFile;

  const proxyJump = optionalText(body.proxyJump);
  if (proxyJump) {
    if (!PROXY_JUMP_RE.test(proxyJump)) {
      throw new InputError('Jump host (ProxyJump) must use the user@host:port format (no spaces)');
    }
    host.proxyJump = proxyJump;
  }

  if (body.port !== undefined && body.port !== null && body.port !== '') {
    const port = typeof body.port === 'number' ? body.port : Number(String(body.port).trim());
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new InputError('Port must be an integer from 1 to 65535');
    }
    host.port = port;
  }
  if (vars) host.vars = vars;

  return host;
}

export async function addHost(input: unknown): Promise<Inventory> {
  const inventory = await getInventory();
  const host = normalizeHost(input, inventory);
  inventory.hosts.push(host);
  await saveInventory(inventory);
  return inventory;
}

export async function updateHost(originalName: string, input: unknown): Promise<Inventory> {
  const inventory = await getInventory();
  const index = inventory.hosts.findIndex((host) => host.name === originalName);
  if (index < 0) throw new InputError('Host not found');
  const host = normalizeHost(input, inventory, originalName);
  inventory.hosts[index] = host;
  await saveInventory(inventory);
  return inventory;
}

export async function deleteHost(name: string): Promise<Inventory> {
  const inventory = await getInventory();
  if (!inventory.hosts.some((host) => host.name === name)) {
    throw new InputError('Host not found');
  }
  inventory.hosts = inventory.hosts.filter((host) => host.name !== name);
  await saveInventory(inventory);
  return inventory;
}

export function findHost(inventory: Inventory, name: string): InventoryHost | undefined {
  return inventory.hosts.find((host) => host.name === name);
}

export function replaceInventory(inventory: Inventory): Promise<void> {
  return saveInventory(inventory);
}
