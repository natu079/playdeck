import { fieldDefault, findModule, type ModuleField } from './modules.ts';
import type { Params, Playbook, PlaybookTask } from './types.ts';

export function isValidPlaybookName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name);
}

export function defaultParamsForModule(moduleName: string): Params {
  const mod = findModule(moduleName);
  const params: Params = {};
  if (!mod) return params;
  for (const field of mod.fields) {
    params[field.name] = fieldDefault(field);
  }
  return params;
}

export function createTask(moduleName: string, id: string): PlaybookTask {
  const mod = findModule(moduleName);
  return {
    id,
    name: mod?.label ?? moduleName,
    module: moduleName,
    params: defaultParamsForModule(moduleName),
    when: '',
    loop: '',
    register: '',
    ignoreErrors: false,
  };
}

export function getFieldValue(field: ModuleField, params: Params): string | boolean {
  const value = params[field.name];
  if (field.type === 'boolean') {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') return ['true', 'on', '1', 'yes'].includes(value.toLowerCase());
    return field.default === true;
  }
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof field.default === 'string') return field.default;
  return '';
}

function parseList(value: string): string[] {
  return value
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseLoop(value: string): string[] {
  return value
    .split(/\r?\n|,/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function validateTask(task: PlaybookTask): string[] {
  const errors: string[] = [];
  if (!task.name || !task.name.trim()) errors.push('タスク名を入力してください');

  const mod = findModule(task.module);
  if (!mod) {
    errors.push(`未対応のモジュールです: ${task.module}`);
    return errors;
  }

  for (const field of mod.fields) {
    if (field.type === 'boolean') continue;
    const value = getFieldValue(field, task.params);
    const text = typeof value === 'string' ? value.trim() : String(value);

    if (text === '') {
      if (field.required) errors.push(`「${field.label}」を入力してください`);
      continue;
    }

    if (field.type === 'select' && field.options) {
      if (!field.options.some((option) => option.value === text)) {
        errors.push(`「${field.label}」の値が正しくありません`);
      }
    }

    if (field.type === 'number' && !Number.isFinite(Number(text))) {
      errors.push(`「${field.label}」は数値で入力してください`);
    }

    if (field.type === 'list' && field.required && parseList(text).length === 0) {
      errors.push(`「${field.label}」を入力してください`);
    }

    if (field.absolute && !text.startsWith('/')) {
      errors.push(`「${field.label}」は絶対パス（/ で始まる）で入力してください`);
    }

    if (field.format === 'mode' && !/^[0-7]{3,4}$/.test(text)) {
      errors.push(`「${field.label}」は 755 のような数字3〜4桁で入力してください`);
    }

    if (mod.name === 'ansible.builtin.get_url' && field.name === 'url' && !/^https?:\/\//i.test(text)) {
      errors.push('「URL」は http:// または https:// で始まる必要があります');
    }
  }

  const register = (task.register ?? '').trim();
  if (register && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(register)) {
    errors.push('register の変数名は半角英数字と _ で入力してください');
  }

  return errors;
}

function q(value: string): string {
  return JSON.stringify(value);
}

function formatField(field: ModuleField, raw: string | boolean): string | null {
  if (field.type === 'boolean') {
    const value = raw === true;
    if (field.omitValues?.includes(value)) return null;
    return value ? 'true' : 'false';
  }

  const value = typeof raw === 'string' ? raw : String(raw);
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (field.omitValues?.some((item) => String(item) === trimmed)) return null;

  if (field.format === 'toggle') {
    if (trimmed === 'yes') return 'true';
    if (trimmed === 'no') return 'false';
    return null;
  }

  if (field.format === 'mode') {
    const normalized = trimmed.length === 3 ? `0${trimmed}` : trimmed;
    return q(normalized);
  }

  if (field.type === 'list') {
    const items = parseList(trimmed);
    if (items.length === 0) return null;
    return `[${items.map(q).join(', ')}]`;
  }

  if (field.type === 'number') {
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? String(parsed) : q(trimmed);
  }

  return q(field.type === 'textarea' ? value : trimmed);
}

function generateTaskLines(task: PlaybookTask, indent: string): string[] {
  const mod = findModule(task.module);
  if (!mod) return [];

  const lines: string[] = [];
  lines.push(`${indent}- name: ${q(task.name.trim() || mod.label)}`);

  const args: Array<[string, string]> = [];
  for (const field of mod.fields) {
    const formatted = formatField(field, getFieldValue(field, task.params));
    if (formatted !== null) args.push([field.name, formatted]);
  }

  if (args.length === 0) {
    lines.push(`${indent}  ${mod.name}: {}`);
  } else {
    lines.push(`${indent}  ${mod.name}:`);
    for (const [key, value] of args) {
      lines.push(`${indent}    ${key}: ${value}`);
    }
  }

  const when = (task.when ?? '').trim();
  if (when) lines.push(`${indent}  when: ${q(when)}`);

  const loopItems = parseLoop(task.loop ?? '');
  if (loopItems.length > 0) {
    lines.push(`${indent}  loop:`);
    for (const item of loopItems) {
      lines.push(`${indent}    - ${q(item)}`);
    }
  }

  const register = (task.register ?? '').trim();
  if (register) lines.push(`${indent}  register: ${q(register)}`);
  if (task.ignoreErrors) lines.push(`${indent}  ignore_errors: true`);

  return lines;
}

export function generatePlaybookYaml(playbook: Pick<Playbook, 'name' | 'target' | 'become' | 'tasks'>): string {
  const lines: string[] = [];
  lines.push('# Generated by Ansible 作業台');
  lines.push('---');
  lines.push(`- name: ${q(playbook.name || 'playbook')}`);
  lines.push(`  hosts: ${playbook.target || 'all'}`);
  if (playbook.become) lines.push('  become: true');

  if (playbook.tasks.length === 0) {
    lines.push('  tasks: []');
  } else {
    lines.push('  tasks:');
    for (const task of playbook.tasks) {
      lines.push(...generateTaskLines(task, '    '));
    }
  }

  lines.push('');
  return lines.join('\n');
}
