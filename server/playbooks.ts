import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fieldDefault, findModule } from '../shared/modules.ts';
import { generatePlaybookYaml, isValidPlaybookName, validateTask } from '../shared/playbook.ts';
import type {
  Params,
  Playbook,
  PlaybookSummary,
  PlaybookTask,
} from '../shared/types.ts';
import { InputError } from './errors.ts';
import { getInventory } from './inventory.ts';
import { DATA_DIR, PLAYBOOKS_DIR, PLAYBOOKS_JSON } from './paths.ts';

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
      console.warn('[playbooks] playbooks.json を読み込めませんでした:', error);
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
  if (!playbook) throw new InputError('Playbook が見つかりません');
  return playbook;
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
      throw new InputError('Playbook名は半角英数字と _ - で入力してください（64文字まで）');
    }
    if (entries.some((entry) => entry.name === name)) {
      throw new InputError(`Playbook名「${name}」は既に使われています`);
    }
  } else {
    let index = 1;
    while (entries.some((entry) => entry.name === `playbook-${index}`)) index += 1;
    name = `playbook-${index}`;
  }

  const target = inventory.groups[0]?.name ?? 'all';
  const now = new Date().toISOString();
  const tasks: PlaybookTask[] = [];
  const playbook: Playbook = {
    id: randomUUID(),
    name,
    target,
    become: false,
    mode: 'builder',
    tasks,
    yaml: generatePlaybookYaml({ name, target, become: false, tasks }),
    createdAt: now,
    updatedAt: now,
  };

  entries.push(playbook);
  await writePlaybookFile(playbook);
  await savePlaybooks(entries);
  return playbook;
}

function sanitizeTasks(raw: unknown): PlaybookTask[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new InputError('タスクの形式が不正です');

  const tasks: PlaybookTask[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') throw new InputError('タスクの形式が不正です');
    const input = item as Record<string, unknown>;
    const moduleName = typeof input.module === 'string' ? input.module : '';
    const mod = findModule(moduleName);
    if (!mod) throw new InputError(`未対応のモジュールです: ${moduleName || '(不明)'}`);

    const id = typeof input.id === 'string' && input.id.trim() !== '' ? input.id : randomUUID();
    const name = typeof input.name === 'string' ? input.name : '';
    const rawParams =
      input.params && typeof input.params === 'object'
        ? (input.params as Record<string, unknown>)
        : {};
    const params: Params = {};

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
        params[field.name] = '';
      }
    }

    const task: PlaybookTask = { id, name, module: moduleName, params };
    if (typeof input.when === 'string' && input.when.trim() !== '') task.when = input.when.trim();
    if (typeof input.loop === 'string' && input.loop.trim() !== '') task.loop = input.loop;
    if (typeof input.register === 'string' && input.register.trim() !== '') {
      task.register = input.register.trim();
    }
    if (input.ignoreErrors === true) task.ignoreErrors = true;
    tasks.push(task);
  }

  return tasks;
}

export async function updatePlaybook(id: string, input: unknown): Promise<Playbook> {
  if (!input || typeof input !== 'object') throw new InputError('入力が不正です');
  const body = input as Record<string, unknown>;
  const entries = await loadPlaybooks();
  const index = entries.findIndex((entry) => entry.id === id);
  if (index < 0) throw new InputError('Playbook が見つかりません');
  const current = entries[index];

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) throw new InputError('Playbook名を入力してください');
  if (!isValidPlaybookName(name)) {
    throw new InputError('Playbook名は半角英数字と _ - で入力してください（64文字まで）');
  }
  if (entries.some((entry) => entry.id !== id && entry.name === name)) {
    throw new InputError(`Playbook名「${name}」は既に使われています`);
  }

  const target = typeof body.target === 'string' ? body.target.trim() : '';
  const inventory = await getInventory();
  if (target !== 'all' && !inventory.groups.some((group) => group.name === target)) {
    throw new InputError('対象グループが存在しません');
  }

  const become = body.become === true;
  const mode = body.mode === 'yaml' ? 'yaml' : body.mode === 'builder' ? 'builder' : null;
  if (!mode) throw new InputError('編集モードが不正です');

  const tasks = sanitizeTasks(body.tasks);
  if (mode === 'builder') {
    tasks.forEach((task, taskIndex) => {
      const errors = validateTask(task);
      if (errors.length > 0) {
        throw new InputError(
          `タスク ${taskIndex + 1}（${task.name.trim() || task.module}）: ${errors.join(' / ')}`,
        );
      }
    });
  }

  let yaml: string;
  if (mode === 'builder') {
    yaml = generatePlaybookYaml({ name, target, become, tasks });
  } else {
    if (typeof body.yaml !== 'string') throw new InputError('YAML を入力してください');
    if (body.yaml.length > 512 * 1024) throw new InputError('YAML が大きすぎます');
    yaml = body.yaml.endsWith('\n') ? body.yaml : `${body.yaml}\n`;
  }

  const updated: Playbook = {
    ...current,
    name,
    target,
    become,
    mode,
    tasks,
    yaml,
    updatedAt: new Date().toISOString(),
  };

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
  if (index < 0) throw new InputError('Playbook が見つかりません');
  const [removed] = entries.splice(index, 1);
  await unlink(playbookPath(removed.name)).catch(() => {});
  await savePlaybooks(entries);
}

export async function findPlaybooksUsingGroup(groupName: string): Promise<string[]> {
  const entries = await loadPlaybooks();
  return entries.filter((entry) => entry.target === groupName).map((entry) => entry.name);
}
