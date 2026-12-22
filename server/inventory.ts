import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import type { Inventory, InventoryHost } from '../shared/types.ts';
import { InputError } from './errors.ts';
import { DATA_DIR, INVENTORY_JSON, INVENTORY_YAML } from './paths.ts';

const DEFAULT_INVENTORY: Inventory = {
  groups: [{ name: 'local' }],
  hosts: [{ name: 'localhost', group: 'local', connection: 'local' }],
};

const HOST_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const GROUP_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

function defaultInventory(): Inventory {
  return JSON.parse(JSON.stringify(DEFAULT_INVENTORY)) as Inventory;
}

function isValidInventory(value: unknown): value is Inventory {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (!Array.isArray(candidate.groups) || !Array.isArray(candidate.hosts)) return false;
  const groupsOk = candidate.groups.every(
    (group) =>
      !!group &&
      typeof group === 'object' &&
      typeof (group as Record<string, unknown>).name === 'string',
  );
  if (!groupsOk) return false;
  return candidate.hosts.every((host) => {
    if (!host || typeof host !== 'object') return false;
    const item = host as Record<string, unknown>;
    return (
      typeof item.name === 'string' &&
      typeof item.group === 'string' &&
      (item.connection === 'local' || item.connection === 'ssh')
    );
  });
}

async function atomicWrite(path: string, content: string): Promise<void> {
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, content, 'utf8');
  await rename(temp, path);
}

export async function getInventory(): Promise<Inventory> {
  try {
    const raw = await readFile(INVENTORY_JSON, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (isValidInventory(parsed) && parsed.groups.length > 0) return parsed;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[inventory] inventory.json を読み込めませんでした:', error);
    }
  }
  const inventory = defaultInventory();
  await saveInventory(inventory);
  return inventory;
}

function yamlKey(name: string): string {
  return /^[A-Za-z0-9_.-]+$/.test(name) ? name : JSON.stringify(name);
}

function hostVars(host: InventoryHost): Array<[string, string]> {
  if (host.connection === 'local') {
    return [['ansible_connection', JSON.stringify('local')]];
  }
  const vars: Array<[string, string]> = [
    ['ansible_host', JSON.stringify(host.address || host.name)],
  ];
  if (host.user) vars.push(['ansible_user', JSON.stringify(host.user)]);
  if (host.port) vars.push(['ansible_port', String(host.port)]);
  if (host.keyFile) vars.push(['ansible_ssh_private_key_file', JSON.stringify(host.keyFile)]);
  return vars;
}

export function buildInventoryYaml(inventory: Inventory): string {
  const groups = inventory.groups.filter((group) =>
    inventory.hosts.some((host) => host.group === group.name),
  );
  const lines: string[] = ['all:'];

  if (groups.length === 0) {
    lines.push('  hosts: {}');
    lines.push('');
    return lines.join('\n');
  }

  lines.push('  children:');
  for (const group of groups) {
    lines.push(`    ${yamlKey(group.name)}:`);
    lines.push('      hosts:');
    const hosts = inventory.hosts.filter((host) => host.group === group.name);
    for (const host of hosts) {
      const vars = hostVars(host);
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
  if (!input || typeof input !== 'object') throw new InputError('入力が不正です');
  const rawName = (input as Record<string, unknown>).name;
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (!name) throw new InputError('グループ名を入力してください');
  if (!GROUP_NAME_RE.test(name)) {
    throw new InputError('グループ名は半角英数字と _ で入力してください（先頭は英字または _）');
  }
  const inventory = await getInventory();
  if (inventory.groups.some((group) => group.name === name)) {
    throw new InputError(`グループ「${name}」は既にあります`);
  }
  inventory.groups.push({ name });
  await saveInventory(inventory);
  return inventory;
}

export async function deleteGroup(name: string): Promise<Inventory> {
  const inventory = await getInventory();
  if (!inventory.groups.some((group) => group.name === name)) {
    throw new InputError('グループが見つかりません');
  }
  if (inventory.groups.length <= 1) {
    throw new InputError('最後のグループは削除できません');
  }
  if (inventory.hosts.some((host) => host.group === name)) {
    throw new InputError('ホストが属しているグループは削除できません');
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
  if (!input || typeof input !== 'object') throw new InputError('入力が不正です');
  const body = input as Record<string, unknown>;

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) throw new InputError('ホスト名を入力してください');
  if (!HOST_NAME_RE.test(name)) {
    throw new InputError('ホスト名は半角英数字と . _ - で入力してください');
  }
  if (inventory.hosts.some((host) => host.name === name && host.name !== originalName)) {
    throw new InputError(`ホスト「${name}」は既に登録されています`);
  }

  const group = typeof body.group === 'string' ? body.group.trim() : '';
  if (!inventory.groups.some((item) => item.name === group)) {
    throw new InputError('グループを選択してください');
  }

  const connection = body.connection === 'local' ? 'local' : body.connection === 'ssh' ? 'ssh' : null;
  if (!connection) throw new InputError('接続方式が不正です');

  if (connection === 'local') {
    return { name, group, connection: 'local' };
  }

  const address = optionalText(body.address) ?? name;
  if (/\s/.test(address)) throw new InputError('アドレスに空白は使えません');

  const host: InventoryHost = { name, group, connection, address };

  const user = optionalText(body.user);
  if (user) host.user = user;

  const keyFile = optionalText(body.keyFile);
  if (keyFile) host.keyFile = keyFile;

  if (body.port !== undefined && body.port !== null && body.port !== '') {
    const port = typeof body.port === 'number' ? body.port : Number(String(body.port).trim());
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new InputError('ポートは 1〜65535 の整数で入力してください');
    }
    host.port = port;
  }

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
  if (index < 0) throw new InputError('ホストが見つかりません');
  const host = normalizeHost(input, inventory, originalName);
  inventory.hosts[index] = host;
  await saveInventory(inventory);
  return inventory;
}

export async function deleteHost(name: string): Promise<Inventory> {
  const inventory = await getInventory();
  if (!inventory.hosts.some((host) => host.name === name)) {
    throw new InputError('ホストが見つかりません');
  }
  inventory.hosts = inventory.hosts.filter((host) => host.name !== name);
  await saveInventory(inventory);
  return inventory;
}

export function findHost(inventory: Inventory, name: string): InventoryHost | undefined {
  return inventory.hosts.find((host) => host.name === name);
}
