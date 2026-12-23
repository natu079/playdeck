import { fieldDefault, type ModuleDef, type ModuleField } from './modules.ts';
import type { Params, Playbook, PlaybookTask } from './types.ts';

export type ModuleLookup = (name: string) => ModuleDef | undefined;

export function isValidPlaybookName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name);
}

export function defaultParamsForModule(mod: ModuleDef): Params {
  const params: Params = {};
  for (const field of mod.fields) {
    params[field.name] = fieldDefault(field);
  }
  return params;
}

export function createTask(mod: ModuleDef, id: string): PlaybookTask {
  return {
    id,
    name: mod.label,
    module: mod.name,
    params: defaultParamsForModule(mod),
    when: '',
    loop: '',
    register: '',
    ignoreErrors: false,
    delegateTo: '',
    runOnce: false,
    tags: '',
    retries: '',
    delay: '',
    until: '',
    changedWhen: '',
    failedWhen: '',
    noLog: false,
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
  if (typeof field.default === 'number') return String(field.default);
  return '';
}

function parseListItems(value: string): string[] {
  const trimmed = value.trim();
  if (trimmed === '') return [];
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => (typeof item === 'string' ? item : JSON.stringify(item)));
      }
    } catch {
      // JSON でなければ通常の区切りとして扱う
    }
  }
  return trimmed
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

export function validateTask(task: PlaybookTask, mod: ModuleDef | undefined): string[] {
  const errors: string[] = [];
  if (!task.name || !task.name.trim()) errors.push('Task name is required');

  if (!mod) {
    errors.push(`Definition for module "${task.module}" not found. Check that the collection is installed.`);
    return errors;
  }

  for (const field of mod.fields) {
    if (field.type === 'boolean') continue;
    const value = getFieldValue(field, task.params);
    const text = typeof value === 'string' ? value.trim() : String(value);

    if (text === '') {
      if (field.required) errors.push(`"${field.label}" is required`);
      continue;
    }

    if (field.type === 'select' && field.options) {
      if (!field.options.some((option) => option.value === text)) {
        errors.push(`"${field.label}" has an invalid value`);
      }
    }

    if (field.type === 'number' && !Number.isFinite(Number(text))) {
      errors.push(`"${field.label}" must be a number`);
    }

    if (field.type === 'list' && field.required && parseListItems(text).length === 0) {
      errors.push(`"${field.label}" is required`);
    }

    if (field.absolute && !text.startsWith('/')) {
      errors.push(`"${field.label}" must be an absolute path (starting with /)`);
    }

    if (field.format === 'mode' && !/^[0-7]{3,4}$/.test(text)) {
      errors.push(`"${field.label}" must be a 3- or 4-digit number such as 755`);
    }

    if (mod.name === 'ansible.builtin.get_url' && field.name === 'url' && !/^https?:\/\//i.test(text)) {
      errors.push('"URL" must start with http:// or https://');
    }
  }

  const register = (task.register ?? '').trim();
  if (register && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(register)) {
    errors.push('register variable names may only contain letters, numbers, and _');
  }

  for (const [key, label] of [
    ['retries', 'retries'],
    ['delay', 'delay'],
  ] as const) {
    const raw = (task[key] ?? '').trim();
    if (raw && !/^\d+$/.test(raw)) {
      errors.push(`${label} must be an integer of 0 or more`);
    }
  }

  return errors;
}

function q(value: string): string {
  return JSON.stringify(value);
}

type FormattedValue = { inline: string } | { block: string };

function formatFieldValue(field: ModuleField, raw: string | boolean): FormattedValue | null {
  if (field.type === 'boolean') {
    const value = raw === true;
    if (field.omitDefault && value === (field.default === true)) return null;
    if (field.omitValues?.includes(value)) return null;
    return { inline: value ? 'true' : 'false' };
  }

  const value = typeof raw === 'string' ? raw : String(raw);
  const trimmed = value.trim();
  if (trimmed === '') return null;

  if (field.omitDefault && field.default !== undefined && typeof field.default !== 'boolean') {
    if (String(field.default) === trimmed) return null;
  }
  if (field.omitValues?.some((item) => String(item) === trimmed)) return null;

  if (field.format === 'toggle') {
    if (trimmed === 'yes') return { inline: 'true' };
    if (trimmed === 'no') return { inline: 'false' };
    return null;
  }

  if (field.format === 'mode') {
    const normalized = trimmed.length === 3 ? `0${trimmed}` : trimmed;
    return { inline: q(normalized) };
  }

  if (field.type === 'yaml') {
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        return { inline: JSON.stringify(parsed) };
      } catch {
        // JSON でなければ YAML ブロックとして扱う
      }
    }
    if (trimmed.includes('\n')) return { block: trimmed };
    return { inline: trimmed };
  }

  if (field.type === 'list') {
    if (trimmed.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return { inline: JSON.stringify(parsed) };
      } catch {
        // JSON でなければ通常の区切りとして扱う
      }
    }
    const items = parseListItems(trimmed);
    if (items.length === 0) return null;
    const rendered = items.map((item) =>
      field.valueType === 'number' && Number.isFinite(Number(item)) ? String(Number(item)) : q(item),
    );
    return { inline: `[${rendered.join(', ')}]` };
  }

  if (field.type === 'number') {
    const parsed = Number(trimmed);
    return { inline: Number.isFinite(parsed) ? String(parsed) : q(trimmed) };
  }

  return { inline: q(field.type === 'textarea' ? value : trimmed) };
}

function generateTaskLines(task: PlaybookTask, indent: string, lookup: ModuleLookup): string[] {
  const mod = lookup(task.module);
  const lines: string[] = [];
  lines.push(`${indent}- name: ${q(task.name.trim() || mod?.label || task.module)}`);

  if (!mod) {
    lines.push(`${indent}  ${task.module}: {}`);
  } else {
    const args: Array<{ key: string; formatted: FormattedValue }> = [];
    let freeForm: FormattedValue | null = null;
    for (const field of mod.fields) {
      const formatted = formatFieldValue(field, getFieldValue(field, task.params));
      if (formatted === null) continue;
      if (field.freeForm) {
        freeForm = formatted;
        continue;
      }
      args.push({ key: field.name, formatted });
    }

    const pushArg = (targetLines: string[], arg: { key: string; formatted: FormattedValue }, argIndent: string) => {
      if ('inline' in arg.formatted) {
        targetLines.push(`${argIndent}${arg.key}: ${arg.formatted.inline}`);
      } else {
        targetLines.push(`${argIndent}${arg.key}:`);
        for (const blockLine of arg.formatted.block.split('\n')) {
          targetLines.push(`${argIndent}  ${blockLine}`);
        }
      }
    };

    if (freeForm !== null && 'inline' in freeForm) {
      lines.push(`${indent}  ${mod.name}: ${freeForm.inline}`);
      if (args.length > 0) {
        lines.push(`${indent}  args:`);
        for (const arg of args) pushArg(lines, arg, `${indent}    `);
      }
    } else if (args.length === 0) {
      lines.push(`${indent}  ${mod.name}: {}`);
    } else {
      lines.push(`${indent}  ${mod.name}:`);
      for (const arg of args) pushArg(lines, arg, `${indent}    `);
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

  const delegateTo = (task.delegateTo ?? '').trim();
  if (delegateTo) lines.push(`${indent}  delegate_to: ${q(delegateTo)}`);

  if (task.runOnce) lines.push(`${indent}  run_once: true`);

  if (task.become === 'yes') lines.push(`${indent}  become: true`);
  else if (task.become === 'no') lines.push(`${indent}  become: false`);

  const tags = (task.tags ?? '')
    .split(/[\s,]+/)
    .map((tag) => tag.trim())
    .filter(Boolean);
  if (tags.length > 0) {
    lines.push(`${indent}  tags:`);
    for (const tag of tags) lines.push(`${indent}    - ${q(tag)}`);
  }

  const retries = (task.retries ?? '').trim();
  if (retries) lines.push(`${indent}  retries: ${retries}`);

  const delay = (task.delay ?? '').trim();
  if (delay) lines.push(`${indent}  delay: ${delay}`);

  const until = (task.until ?? '').trim();
  if (until) lines.push(`${indent}  until: ${q(until)}`);

  const changedWhen = (task.changedWhen ?? '').trim();
  if (changedWhen) lines.push(`${indent}  changed_when: ${q(changedWhen)}`);

  const failedWhen = (task.failedWhen ?? '').trim();
  if (failedWhen) lines.push(`${indent}  failed_when: ${q(failedWhen)}`);

  if (task.noLog) lines.push(`${indent}  no_log: true`);

  if (task.ignoreErrors) lines.push(`${indent}  ignore_errors: true`);

  return lines;
}

export function generatePlaybookYaml(
  playbook: Pick<Playbook, 'name' | 'target' | 'become' | 'tasks' | 'vars'>,
  lookup: ModuleLookup,
): string {
  const lines: string[] = [];
  lines.push('# Generated by Ansible Playdeck');
  lines.push('---');
  lines.push(`- name: ${q(playbook.name || 'playbook')}`);
  lines.push(`  hosts: ${playbook.target || 'all'}`);
  if (playbook.become) lines.push('  become: true');

  const varsText = (playbook.vars ?? '').replace(/\r\n/g, '\n');
  const varsLines = varsText.split('\n').filter((line) => line.trim() !== '');
  if (varsLines.length > 0) {
    lines.push('  vars:');
    for (const line of varsLines) lines.push(`    ${line}`);
  }

  if (playbook.tasks.length === 0) {
    lines.push('  tasks: []');
  } else {
    lines.push('  tasks:');
    for (const task of playbook.tasks) {
      lines.push(...generateTaskLines(task, '    ', lookup));
    }
  }

  lines.push('');
  return lines.join('\n');
}
