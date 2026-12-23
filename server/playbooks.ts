import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fieldDefault, type ModuleDef } from '../shared/modules.ts';
import { generatePlaybookYaml, isValidPlaybookName, validateTask } from '../shared/playbook.ts';
import type {
  ImportablePlaybook,
  Params,
  Playbook,
  PlaybookRevision,
  PlaybookRevisionSummary,
  PlaybookSummary,
  PlaybookTask,
} from '../shared/types.ts';
import { InputError } from './errors.ts';
import { getInventory } from './inventory.ts';
import { getModuleDefs } from './moduleRegistry.ts';
import { DATA_DIR, PLAYBOOKS_DIR, PLAYBOOKS_JSON } from './paths.ts';

const REVISIONS_FILE = join(DATA_DIR, 'revisions.json');
const MAX_REVISIONS = 20;

async function atomicWrite(path: string, content: string): Promise<void> {
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, content, 'utf8');
  await rename(temp, path);
}

async function loadPlaybooks(): Promise<Playbook[]> {
  try {
    const raw = await readFile(PLAYBOOKS_JSON, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed as Playbook[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[playbooks] Failed to load playbooks.json:', error);
    }
  }
  return [];
}

async function savePlaybooks(entries: Playbook[]): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  await atomicWrite(PLAYBOOKS_JSON, `${JSON.stringify(entries, null, 2)}\n`);
}

export function playbookPath(name: string): string {
  return join(PLAYBOOKS_DIR, `${name}.yml`);
}

export async function writePlaybookFile(playbook: Pick<Playbook, 'name' | 'yaml'>): Promise<void> {
  await mkdir(PLAYBOOKS_DIR, { recursive: true });
  await writeFile(playbookPath(playbook.name), playbook.yaml, 'utf8');
}

function summarize(playbook: Playbook): PlaybookSummary {
  return {
    id: playbook.id,
    name: playbook.name,
    target: playbook.target,
    become: playbook.become,
    mode: playbook.mode,
    taskCount: playbook.tasks.length,
    createdAt: playbook.createdAt,
    updatedAt: playbook.updatedAt,
  };
}

export async function listPlaybooks(): Promise<PlaybookSummary[]> {
  const entries = await loadPlaybooks();
  return entries
    .slice()
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(summarize);
}

export async function getPlaybook(id: string): Promise<Playbook> {
  const entries = await loadPlaybooks();
  const playbook = entries.find((entry) => entry.id === id);
  if (!playbook) throw new InputError('Playbook not found');
  return playbook;
}

// ---------------------------------------------------------------- revisions

type RevisionMap = Record<string, PlaybookRevision[]>;

async function loadRevisionMap(): Promise<RevisionMap> {
  try {
    const raw = await readFile(REVISIONS_FILE, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as RevisionMap;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[revisions] Failed to load revisions.json:', error);
    }
  }
  return {};
}

async function saveRevisionMap(map: RevisionMap): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  await atomicWrite(REVISIONS_FILE, `${JSON.stringify(map, null, 2)}\n`);
}

function revisionOut(rev: Omit<PlaybookRevision, 'id' | 'savedAt'> & { savedAt?: string }): PlaybookRevision {
  return {
    id: randomUUID(),
    savedAt: rev.savedAt ?? new Date().toISOString(),
    name: rev.name,
    target: rev.target,
    become: rev.become,
    vars: rev.vars ?? '',
    mode: rev.mode,
    taskCount: rev.tasks.length,
    tasks: rev.tasks,
    yaml: rev.yaml,
  };
}

function summarizeRevision(rev: PlaybookRevision): PlaybookRevisionSummary {
  return {
    id: rev.id,
    savedAt: rev.savedAt,
    name: rev.name,
    target: rev.target,
    mode: rev.mode,
    taskCount: rev.taskCount,
  };
}

function playbookContentKey(playbook: Pick<Playbook, 'name' | 'target' | 'become' | 'vars' | 'mode' | 'tasks' | 'yaml'>): string {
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

async function pushRevision(playbook: Playbook): Promise<void> {
  const map = await loadRevisionMap();
  const list = map[playbook.id] ?? [];
  const latest = list[list.length - 1];
  if (latest && playbookContentKey(latest) === playbookContentKey(playbook)) return;
  list.push(
    revisionOut({
      name: playbook.name,
      target: playbook.target,
      become: playbook.become,
      vars: playbook.vars ?? '',
      mode: playbook.mode,
      taskCount: playbook.tasks.length,
      tasks: playbook.tasks,
      yaml: playbook.yaml,
    }),
  );
  while (list.length > MAX_REVISIONS) list.shift();
  map[playbook.id] = list;
  await saveRevisionMap(map);
}

export async function listRevisions(id: string): Promise<PlaybookRevisionSummary[]> {
  const entries = await loadPlaybooks();
  if (!entries.some((entry) => entry.id === id)) throw new InputError('Playbook not found');
  const map = await loadRevisionMap();
  const list = map[id] ?? [];
  return list
    .slice()
    .reverse()
    .map(summarizeRevision);
}

export async function getRevision(id: string, revisionId: string): Promise<PlaybookRevision> {
  const map = await loadRevisionMap();
  const revision = (map[id] ?? []).find((item) => item.id === revisionId);
  if (!revision) throw new InputError('Revision not found');
  return revision;
}

export async function restoreRevision(id: string, revisionId: string): Promise<Playbook> {
  const current = await getPlaybook(id);
  const revision = await getRevision(id, revisionId);
  const inventory = await getInventory();
  const targetExists =
    revision.target === 'all' ||
    inventory.groups.some((group) => group.name === revision.target) ||
    inventory.hosts.some((host) => host.name === revision.target);
  return updatePlaybook(id, {
    name: current.name,
    target: targetExists ? revision.target : current.target,
    become: revision.become,
    vars: revision.vars ?? '',
    mode: revision.mode,
    tasks: revision.tasks,
    yaml: revision.yaml,
  });
}

// ---------------------------------------------------------------- import

export function extractHostsFromYaml(yaml: string): string {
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

export async function listImportablePlaybooks(): Promise<ImportablePlaybook[]> {
  const entries = await loadPlaybooks();
  const known = new Set(entries.map((entry) => entry.name));
  let names: string[] = [];
  try {
    names = await readdir(PLAYBOOKS_DIR);
  } catch {
    return [];
  }
  const result: ImportablePlaybook[] = [];
  for (const file of names) {
    if (!/\.ya?ml$/i.test(file)) continue;
    const name = file.replace(/\.ya?ml$/i, '');
    if (!isValidPlaybookName(name) || known.has(name)) continue;
    try {
      const info = await stat(join(PLAYBOOKS_DIR, file));
      if (!info.isFile()) continue;
      const content = await readFile(join(PLAYBOOKS_DIR, file), 'utf8');
      result.push({
        file,
        name,
        hosts: extractHostsFromYaml(content),
        size: info.size,
        modifiedAt: info.mtime.toISOString(),
      });
    } catch {
      // 読めないファイルは無視
    }
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

function validTargetOrAll(target: string, inventory: InventoryLike): string {
  const exists =
    target === 'all' ||
    inventory.groups.some((group) => group.name === target) ||
    inventory.hosts.some((host) => host.name === target);
  return exists ? target : 'all';
}

interface InventoryLike {
  groups: Array<{ name: string }>;
  hosts: Array<{ name: string }>;
}

async function registerImportedPlaybook(input: { name: string; target: string; yaml: string }): Promise<Playbook> {
  const entries = await loadPlaybooks();
  const inventory = await getInventory();
  const name = input.name.trim();
  if (!name) throw new InputError('Playbook name is required');
  if (!isValidPlaybookName(name)) {
    throw new InputError('Playbook name must use letters, numbers, _ and - (max 64 characters)');
  }
  if (entries.some((entry) => entry.name === name)) {
    throw new InputError(`Playbook name "${name}" is already in use`);
  }
  if (input.yaml.length > 512 * 1024) throw new InputError('YAML is too large');
  if (input.yaml.trim() === '') throw new InputError('Enter YAML');
  const yaml = input.yaml.endsWith('\n') ? input.yaml : `${input.yaml}\n`;
  const now = new Date().toISOString();
  const playbook: Playbook = {
    id: randomUUID(),
    name,
    target: validTargetOrAll(input.target, inventory),
    become: /^[ \t]*become:\s*true\s*$/m.test(yaml),
    mode: 'yaml',
    tasks: [],
    yaml,
    createdAt: now,
    updatedAt: now,
  };
  entries.push(playbook);
  await writePlaybookFile(playbook);
  await savePlaybooks(entries);
  return playbook;
}

export async function importPlaybookFile(file: unknown): Promise<Playbook> {
  if (typeof file !== 'string' || file.trim() === '') throw new InputError('File name is not specified');
  const fileName = basename(file.trim());
  const name = fileName.replace(/\.ya?ml$/i, '');
  if (!isValidPlaybookName(name)) throw new InputError('This file name cannot be used as a Playbook name');
  const importable = await listImportablePlaybooks();
  if (!importable.some((item) => item.file === fileName)) {
    throw new InputError('No importable file found (already imported or missing)');
  }
  const yaml = await readFile(join(PLAYBOOKS_DIR, fileName), 'utf8');
  return registerImportedPlaybook({
    name,
    target: extractHostsFromYaml(yaml),
    yaml,
  });
}

export async function importPlaybookContent(input: unknown): Promise<Playbook> {
  if (!input || typeof input !== 'object') throw new InputError('Invalid input');
  const body = input as Record<string, unknown>;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const yaml = typeof body.yaml === 'string' ? body.yaml : '';
  const rawTarget = typeof body.target === 'string' ? body.target.trim() : '';
  const target = rawTarget || extractHostsFromYaml(yaml) || 'all';
  return registerImportedPlaybook({ name, target, yaml });
}

export async function createPlaybook(input?: unknown): Promise<Playbook> {
  const entries = await loadPlaybooks();
  const inventory = await getInventory();

  let requestedName: string | undefined;
  if (input && typeof input === 'object') {
    const raw = (input as Record<string, unknown>).name;
    if (typeof raw === 'string' && raw.trim() !== '') requestedName = raw.trim();
  }

  let name = requestedName;
  if (name) {
    if (!isValidPlaybookName(name)) {
      throw new InputError('Playbook name must use letters, numbers, _ and - (max 64 characters)');
    }
    if (entries.some((entry) => entry.name === name)) {
      throw new InputError(`Playbook name "${name}" is already in use`);
    }
  } else {
    let index = 1;
    while (entries.some((entry) => entry.name === `playbook-${index}`)) index += 1;
    name = `playbook-${index}`;
  }

  const target = inventory.groups[0]?.name ?? 'all';
  const now = new Date().toISOString();
  const tasks: PlaybookTask[] = [];
  const vars = '';
  const playbook: Playbook = {
    id: randomUUID(),
    name,
    target,
    become: false,
    vars,
    mode: 'builder',
    tasks,
    yaml: generatePlaybookYaml({ name, target, become: false, vars, tasks }, () => undefined),
    createdAt: now,
    updatedAt: now,
  };

  entries.push(playbook);
  await writePlaybookFile(playbook);
  await savePlaybooks(entries);
  return playbook;
}

function readOptionalText(input: Record<string, unknown>, key: string): string | undefined {
  const value = input[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function sanitizeTasks(
  raw: unknown,
  defs: Record<string, ModuleDef>,
  strict: boolean,
): PlaybookTask[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new InputError('Invalid task format');

  const tasks: PlaybookTask[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') throw new InputError('Invalid task format');
    const input = item as Record<string, unknown>;
    const moduleName = typeof input.module === 'string' ? input.module : '';
    const mod = defs[moduleName];
    if (!mod && strict) {
      throw new InputError(
        `Unsupported or uninstalled module: ${moduleName || '(unknown)'}`,
      );
    }

    const id = typeof input.id === 'string' && input.id.trim() !== '' ? input.id : randomUUID();
    const name = typeof input.name === 'string' ? input.name : '';
    const rawParams =
      input.params && typeof input.params === 'object'
        ? (input.params as Record<string, unknown>)
        : {};
    const params: Params = {};

    if (mod) {
      for (const field of mod.fields) {
        const value = rawParams[field.name];
        if (value === undefined) {
          params[field.name] = fieldDefault(field);
          continue;
        }
        if (field.type === 'boolean') {
          params[field.name] =
            typeof value === 'boolean'
              ? value
              : typeof value === 'string'
                ? ['true', 'on', '1', 'yes'].includes(value.toLowerCase())
                : field.default === true;
        } else if (typeof value === 'string') {
          params[field.name] = value;
        } else if (typeof value === 'number' || typeof value === 'boolean') {
          params[field.name] = String(value);
        } else {
          params[field.name] = value === null || value === undefined ? '' : JSON.stringify(value);
        }
      }
    } else {
      for (const [key, value] of Object.entries(rawParams)) {
        if (typeof value === 'boolean' || typeof value === 'string') {
          params[key] = value;
        } else if (typeof value === 'number') {
          params[key] = String(value);
        } else if (value !== null && value !== undefined) {
          params[key] = JSON.stringify(value);
        }
      }
    }

    const task: PlaybookTask = { id, name, module: moduleName, params };

    const when = readOptionalText(input, 'when');
    if (when) task.when = when;
    if (typeof input.loop === 'string' && input.loop.trim() !== '') task.loop = input.loop;
    const register = readOptionalText(input, 'register');
    if (register) task.register = register;
    if (input.ignoreErrors === true) task.ignoreErrors = true;

    if (input.become === 'yes' || input.become === 'no') task.become = input.become;
    const delegateTo = readOptionalText(input, 'delegateTo');
    if (delegateTo) task.delegateTo = delegateTo;
    if (input.runOnce === true) task.runOnce = true;
    const tags = readOptionalText(input, 'tags');
    if (tags) task.tags = tags;
    const retries = readOptionalText(input, 'retries');
    if (retries) task.retries = retries;
    const delay = readOptionalText(input, 'delay');
    if (delay) task.delay = delay;
    const until = readOptionalText(input, 'until');
    if (until) task.until = until;
    const changedWhen = readOptionalText(input, 'changedWhen');
    if (changedWhen) task.changedWhen = changedWhen;
    const failedWhen = readOptionalText(input, 'failedWhen');
    if (failedWhen) task.failedWhen = failedWhen;
    if (input.noLog === true) task.noLog = true;

    tasks.push(task);
  }

  return tasks;
}

export async function updatePlaybook(id: string, input: unknown): Promise<Playbook> {
  if (!input || typeof input !== 'object') throw new InputError('Invalid input');
  const body = input as Record<string, unknown>;
  const entries = await loadPlaybooks();
  const index = entries.findIndex((entry) => entry.id === id);
  if (index < 0) throw new InputError('Playbook not found');
  const current = entries[index];

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) throw new InputError('Playbook name is required');
  if (!isValidPlaybookName(name)) {
    throw new InputError('Playbook name must use letters, numbers, _ and - (max 64 characters)');
  }
  if (entries.some((entry) => entry.id !== id && entry.name === name)) {
    throw new InputError(`Playbook name "${name}" is already in use`);
  }

  const target = typeof body.target === 'string' ? body.target.trim() : '';
  const inventory = await getInventory();
  const targetExists =
    target === 'all' ||
    inventory.groups.some((group) => group.name === target) ||
    inventory.hosts.some((host) => host.name === target);
  if (!targetExists) {
    throw new InputError('Target (group or host) does not exist');
  }

  const become = body.become === true;
  const mode = body.mode === 'yaml' ? 'yaml' : body.mode === 'builder' ? 'builder' : null;
  if (!mode) throw new InputError('Invalid edit mode');
  const vars = typeof body.vars === 'string' ? body.vars : mode === 'builder' ? '' : current.vars ?? '';

  let defs: Record<string, ModuleDef> = {};
  if (mode === 'builder' && Array.isArray(body.tasks)) {
    const names = body.tasks
      .map((item) =>
        item && typeof item === 'object' ? (item as Record<string, unknown>).module : '',
      )
      .filter((value): value is string => typeof value === 'string' && value.trim() !== '');
    defs = await getModuleDefs(names);
  }

  const tasks = sanitizeTasks(body.tasks, defs, mode === 'builder');
  if (mode === 'builder') {
    tasks.forEach((task, taskIndex) => {
      const errors = validateTask(task, defs[task.module]);
      if (errors.length > 0) {
        throw new InputError(
          `Task ${taskIndex + 1} (${task.name.trim() || task.module}): ${errors.join(' / ')}`,
        );
      }
    });
  }

  let yaml: string;
  if (mode === 'builder') {
    yaml = generatePlaybookYaml(
      { name, target, become, vars, tasks },
      (moduleName) => defs[moduleName],
    );
  } else {
    if (typeof body.yaml !== 'string') throw new InputError('Enter YAML');
    if (body.yaml.length > 512 * 1024) throw new InputError('YAML is too large');
    yaml = body.yaml.endsWith('\n') ? body.yaml : `${body.yaml}\n`;
  }

  const updated: Playbook = {
    ...current,
    name,
    target,
    become,
    vars,
    mode,
    tasks,
    yaml,
    updatedAt: new Date().toISOString(),
  };

  if (playbookContentKey(current) !== playbookContentKey(updated)) {
    await pushRevision(current);
  }
  entries[index] = updated;
  await writePlaybookFile(updated);
  if (current.name !== name) {
    await unlink(playbookPath(current.name)).catch(() => {});
  }
  await savePlaybooks(entries);
  return updated;
}

export async function deletePlaybook(id: string): Promise<void> {
  const entries = await loadPlaybooks();
  const index = entries.findIndex((entry) => entry.id === id);
  if (index < 0) throw new InputError('Playbook not found');
  const [removed] = entries.splice(index, 1);
  await unlink(playbookPath(removed.name)).catch(() => {});
  await savePlaybooks(entries);
  const map = await loadRevisionMap();
  if (map[id]) {
    delete map[id];
    await saveRevisionMap(map);
  }
}

export async function findPlaybooksUsingTarget(targetName: string): Promise<string[]> {
  const entries = await loadPlaybooks();
  return entries.filter((entry) => entry.target === targetName).map((entry) => entry.name);
}

export async function renamePlaybookTarget(oldName: string, newName: string): Promise<number> {
  const entries = await loadPlaybooks();
  let changed = 0;
  for (const entry of entries) {
    if (entry.target !== oldName) continue;
    entry.target = newName;
    if (entry.mode === 'builder') {
      const names = entry.tasks.map((task) => task.module);
      const defs = await getModuleDefs(names);
      entry.yaml = generatePlaybookYaml(entry, (moduleName) => defs[moduleName]);
    } else {
      entry.yaml = entry.yaml.replace(
        /^(\s*hosts:\s*)(["']?)([^"'#\r\n]+)(\2)(.*)$/m,
        (match, prefix, quote, value, _q, suffix) =>
          value.trim() === oldName ? `${prefix}${quote}${newName}${quote}${suffix}` : match,
      );
    }
    entry.updatedAt = new Date().toISOString();
    await writePlaybookFile(entry);
    changed += 1;
  }
  if (changed > 0) await savePlaybooks(entries);
  return changed;
}
