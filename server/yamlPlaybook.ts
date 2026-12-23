import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { ModuleDef, ModuleField } from '../shared/modules.ts';
import type { Params, PlaybookTask, PlaybookYamlParseResult } from '../shared/types.ts';
import { ansibleEnv, resolveAnsibleTool } from './ansibleEnv.ts';
import { InputError } from './errors.ts';
import { getModuleDefs } from './moduleRegistry.ts';

const MAX_YAML_BYTES = 512 * 1024;

const TASK_SUPPORTED_KEYS = new Set([
  'name',
  'when',
  'loop',
  'with_items',
  'with_list',
  'register',
  'ignore_errors',
  'become',
  'delegate_to',
  'run_once',
  'tags',
  'retries',
  'delay',
  'until',
  'changed_when',
  'failed_when',
  'no_log',
  'args',
]);

const TASK_UNSUPPORTED_KEYS = new Set([
  'action',
  'local_action',
  'vars',
  'environment',
  'notify',
  'listen',
  'block',
  'rescue',
  'always',
  'become_user',
  'become_method',
  'become_flags',
  'become_exe',
  'any_errors_fatal',
  'check_mode',
  'diff',
  'ignore_unreachable',
  'timeout',
  'throttle',
  'delegate_facts',
  'debugger',
  'module_defaults',
  'collections',
  'connection',
  'port',
  'async',
  'poll',
  'first_available_file',
]);

const PLAY_SUPPORTED_KEYS = new Set(['name', 'hosts', 'become', 'vars', 'tasks']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseYamlDocument(yaml: string): Promise<{ data: unknown; playVars?: string }> {
  return new Promise((resolve, reject) => {
    const python = resolveAnsibleTool('python', 'ANSIBLE_PYTHON');
    const script = `import sys, json, yaml
try:
    data = yaml.safe_load(sys.stdin.read())
    payload = {"ok": True, "data": data}
    if isinstance(data, list) and data and isinstance(data[0], dict):
        play = data[0]
        if 'vars' in play:
            play_vars = play.get('vars')
            if isinstance(play_vars, dict) and play_vars:
                payload["play_vars"] = yaml.safe_dump(play_vars, default_flow_style=False, sort_keys=False, allow_unicode=True).rstrip('\\n')
    out = json.dumps(payload, default=str)
except Exception as exc:
    out = json.dumps({"ok": False, "error": str(exc)})
print(out)
`;
    const child = execFile(
      python,
      ['-c', script],
      { env: ansibleEnv(), maxBuffer: 16 * 1024 * 1024, timeout: 15000, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error) {
          const detail = (stderr || stdout || error.message).trim();
          reject(new InputError(`Could not parse YAML: ${detail}`));
          return;
        }
        try {
          const parsed = JSON.parse(stdout || '{}') as {
            ok?: boolean;
            data?: unknown;
            play_vars?: string;
            error?: string;
          };
          if (!parsed.ok) {
            reject(new InputError(`Could not parse YAML: ${parsed.error ?? 'invalid YAML'}`));
            return;
          }
          resolve({ data: parsed.data, ...(parsed.play_vars ? { playVars: parsed.play_vars } : {}) });
        } catch {
          reject(new InputError('Could not parse YAML'));
        }
      },
    );
    child.stdin?.on('error', () => {});
    child.stdin?.end(yaml);
  });
}

function normalizeModuleName(raw: string): string {
  if (raw.startsWith('ansible.builtin.')) return raw;
  if (!raw.includes('.')) return `ansible.builtin.${raw}`;
  throw new InputError(`Module "${raw}" is not supported in Builder mode (only ansible.builtin modules are available).`);
}

function scalarText(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value.trim() === '' ? undefined : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  throw new InputError(`"${label}" must be a scalar value.`);
}

function booleanValue(value: unknown, label: string): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (['true', 'yes', 'on', '1'].includes(lower)) return true;
    if (['false', 'no', 'off', '0'].includes(lower)) return false;
  }
  throw new InputError(`"${label}" must be true or false.`);
}

function normalizeWhen(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => scalarText(item, 'when'))
      .filter((item): item is string => item !== undefined);
    if (parts.length === 0) return undefined;
    return parts.length === 1 ? parts[0] : parts.map((part) => `(${part})`).join(' and ');
  }
  return scalarText(value, 'when');
}

function normalizeLoop(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    throw new InputError('Builder mode only supports a list for "loop".');
  }
  const items: string[] = [];
  for (const item of value) {
    if (item !== null && typeof item === 'object') {
      throw new InputError('Builder mode only supports scalar loop items.');
    }
    const text = String(item ?? '');
    if (text.includes('\n') || text.includes(',')) {
      throw new InputError('Loop items containing commas or newlines are not supported in Builder mode.');
    }
    if (text !== '') items.push(text);
  }
  return items.length > 0 ? items.join('\n') : undefined;
}

function normalizeTags(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) {
    const tags = value
      .map((item) => {
        if (item !== null && typeof item === 'object') {
          throw new InputError('"tags" must contain scalar values.');
        }
        return String(item ?? '').trim();
      })
      .filter(Boolean);
    return tags.length > 0 ? tags.join(', ') : undefined;
  }
  return scalarText(value, 'tags');
}

function normalizeParamValue(field: ModuleField, value: unknown): string | boolean {
  if (field.type === 'boolean') {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      return ['true', 'yes', 'on', '1'].includes(value.trim().toLowerCase());
    }
    if (typeof value === 'number') return value !== 0;
    return field.default === true;
  }
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

interface RawTaskEntry {
  raw: Record<string, unknown>;
  moduleName: string;
  moduleArgs: unknown;
}

function extractRawTask(item: unknown): RawTaskEntry {
  if (!isRecord(item)) throw new InputError('Task must be a mapping.');
  const candidates: string[] = [];
  for (const key of Object.keys(item)) {
    if (TASK_SUPPORTED_KEYS.has(key)) continue;
    if (TASK_UNSUPPORTED_KEYS.has(key) || key.startsWith('with_')) {
      throw new InputError(`"${key}" is not supported in Builder mode.`);
    }
    candidates.push(key);
  }
  if (candidates.length === 0) throw new InputError('No module action found.');
  if (candidates.length > 1) {
    throw new InputError('Multiple module actions are not supported in Builder mode.');
  }
  const moduleKey = candidates[0];
  return {
    raw: item,
    moduleName: normalizeModuleName(moduleKey),
    moduleArgs: item[moduleKey],
  };
}

function convertTask(entry: RawTaskEntry, defs: Record<string, ModuleDef>): PlaybookTask {
  const { raw, moduleName } = entry;
  const mod = defs[moduleName];
  if (!mod) throw new InputError(`Unsupported or uninstalled module: ${moduleName}`);

  let argObj: Record<string, unknown> = {};
  let scalarArg: unknown = undefined;
  if (entry.moduleArgs !== null && entry.moduleArgs !== undefined) {
    if (isRecord(entry.moduleArgs)) {
      argObj = { ...entry.moduleArgs };
    } else if (
      typeof entry.moduleArgs === 'string' ||
      typeof entry.moduleArgs === 'number' ||
      typeof entry.moduleArgs === 'boolean'
    ) {
      scalarArg = entry.moduleArgs;
    } else {
      throw new InputError('Module arguments must be a mapping or a scalar value.');
    }
  }

  if (scalarArg !== undefined) {
    const freeField =
      mod.fields.find((field) => field.freeForm) ??
      mod.fields.find((field) => field.name === 'free_form') ??
      mod.fields.find((field) => field.name === 'cmd');
    if (!freeField) {
      throw new InputError(`Module "${moduleName}" requires a mapping of arguments, not a scalar value.`);
    }
    argObj[freeField.name] = scalarArg;
  }

  if (raw.args !== undefined && raw.args !== null) {
    if (!isRecord(raw.args)) throw new InputError('"args" must be a mapping.');
    argObj = { ...argObj, ...raw.args };
  }

  const fieldsByName = new Map(mod.fields.map((field) => [field.name, field]));
  const params: Params = {};
  for (const [key, value] of Object.entries(argObj)) {
    const field = fieldsByName.get(key);
    if (!field) {
      throw new InputError(
        `Parameter "${key}" is not supported in Builder mode for module "${moduleName}".`,
      );
    }
    params[key] = normalizeParamValue(field, value);
  }

  const task: PlaybookTask = {
    id: randomUUID(),
    name: scalarText(raw.name, 'name') ?? mod.label,
    module: moduleName,
    params,
  };

  const when = normalizeWhen(raw.when);
  if (when) task.when = when;

  const loopKeys = (['loop', 'with_items', 'with_list'] as const).filter(
    (key) => raw[key] !== undefined && raw[key] !== null,
  );
  if (loopKeys.length > 1) {
    throw new InputError('Specify only one of loop, with_items, or with_list.');
  }
  if (loopKeys.length === 1) {
    const loop = normalizeLoop(raw[loopKeys[0]]);
    if (loop) task.loop = loop;
  }

  const register = scalarText(raw.register, 'register');
  if (register) task.register = register;

  if (raw.ignore_errors !== undefined && raw.ignore_errors !== null) {
    if (booleanValue(raw.ignore_errors, 'ignore_errors')) task.ignoreErrors = true;
  }
  if (raw.become !== undefined && raw.become !== null) {
    task.become = booleanValue(raw.become, 'become') ? 'yes' : 'no';
  }
  const delegateTo = scalarText(raw.delegate_to, 'delegate_to');
  if (delegateTo) task.delegateTo = delegateTo;
  if (raw.run_once !== undefined && raw.run_once !== null) {
    if (booleanValue(raw.run_once, 'run_once')) task.runOnce = true;
  }
  const tags = normalizeTags(raw.tags);
  if (tags) task.tags = tags;
  const retries = scalarText(raw.retries, 'retries');
  if (retries) task.retries = retries;
  const delay = scalarText(raw.delay, 'delay');
  if (delay) task.delay = delay;
  const until = scalarText(raw.until, 'until');
  if (until) task.until = until;
  const changedWhen = scalarText(raw.changed_when, 'changed_when');
  if (changedWhen) task.changedWhen = changedWhen;
  const failedWhen = scalarText(raw.failed_when, 'failed_when');
  if (failedWhen) task.failedWhen = failedWhen;
  if (raw.no_log !== undefined && raw.no_log !== null) {
    if (booleanValue(raw.no_log, 'no_log')) task.noLog = true;
  }

  return task;
}

export async function parsePlaybookYaml(input: unknown): Promise<PlaybookYamlParseResult> {
  if (!input || typeof input !== 'object') throw new InputError('Invalid input');
  const yaml = typeof (input as Record<string, unknown>).yaml === 'string'
    ? ((input as Record<string, unknown>).yaml as string)
    : '';
  if (yaml.trim() === '') throw new InputError('Enter YAML');
  if (yaml.length > MAX_YAML_BYTES) throw new InputError('YAML is too large');

  const { data: doc, playVars } = await parseYamlDocument(yaml);
  if (!Array.isArray(doc) || doc.length === 0) {
    throw new InputError('Playbook YAML must contain a list with one play.');
  }
  if (doc.length > 1) {
    throw new InputError('Builder mode supports only one play per Playbook.');
  }
  const play = doc[0];
  if (!isRecord(play)) throw new InputError('Play must be a mapping.');
  for (const key of Object.keys(play)) {
    if (!PLAY_SUPPORTED_KEYS.has(key)) {
      throw new InputError(`Play-level "${key}" is not supported in Builder mode.`);
    }
  }
  if (typeof play.hosts !== 'string' || play.hosts.trim() === '') {
    throw new InputError('Play must define "hosts".');
  }
  const target = play.hosts.trim();
  const name = scalarText(play.name, 'name');
  const become = play.become === undefined || play.become === null
    ? false
    : booleanValue(play.become, 'become');

  let vars: string | undefined;
  if (play.vars !== undefined && play.vars !== null) {
    if (!isRecord(play.vars)) throw new InputError('Play "vars" must be a mapping.');
    vars = playVars && playVars.trim() !== '' ? playVars : undefined;
  }

  const rawTasks = play.tasks === undefined || play.tasks === null ? [] : play.tasks;
  if (!Array.isArray(rawTasks)) throw new InputError('Play "tasks" must be a list.');

  const entries: RawTaskEntry[] = rawTasks.map((item, index) => {
    try {
      return extractRawTask(item);
    } catch (error) {
      if (error instanceof InputError) {
        throw new InputError(`Task ${index + 1}: ${error.message}`);
      }
      throw error;
    }
  });

  const defs = await getModuleDefs(entries.map((entry) => entry.moduleName));
  const tasks = entries.map((entry, index) => {
    try {
      return convertTask(entry, defs);
    } catch (error) {
      if (error instanceof InputError) {
        throw new InputError(`Task ${index + 1}: ${error.message}`);
      }
      throw error;
    }
  });

  return {
    ...(name ? { name } : {}),
    target,
    become,
    ...(vars ? { vars } : {}),
    tasks,
  };
}
