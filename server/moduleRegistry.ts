import { execFile } from 'node:child_process';
import type { ModuleDef, ModuleField, ModuleSummary } from '../shared/modules.ts';
import { ansibleEnv, resolveAnsibleTool } from './ansibleEnv.ts';

const MAX_BUFFER = 64 * 1024 * 1024;

interface ExecResult {
  stdout: string;
  stderr: string;
}

function runTool(binary: string, args: string[], timeoutMs = 60000): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    execFile(
      binary,
      args,
      {
        env: ansibleEnv(),
        maxBuffer: MAX_BUFFER,
        timeout: timeoutMs,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (error) {
          const enriched = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
          enriched.stdout = stdout ?? '';
          enriched.stderr = stderr ?? '';
          reject(enriched);
          return;
        }
        resolve({ stdout: stdout ?? '', stderr: stderr ?? '' });
      },
    );
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

let summaryCache: ModuleSummary[] | null = null;
let summaryPromise: Promise<ModuleSummary[]> | null = null;
const defCache = new Map<string, ModuleDef>();

function cleanText(input: string, maxLength = 220): string {
  let text = input;
  for (let i = 0; i < 3; i += 1) {
    text = text.replace(/[CVOIMB]\(([^()]*)\)/g, '$1');
  }
  text = text.replace(/`([^`]*)`/g, '$1').replace(/\s+/g, ' ').trim();
  if (text.length > maxLength) text = `${text.slice(0, maxLength - 1)}…`;
  return text;
}

function shortName(name: string): string {
  return name.split('.').pop() ?? name;
}

function categoryFor(name: string): string {
  const parts = name.split('.');
  if (parts.length <= 1) return 'builtin';
  const namespace = parts.slice(0, -1).join('.');
  return namespace === 'ansible.builtin' ? 'builtin' : namespace;
}

function iconFor(name: string): string {
  const value = shortName(name).toLowerCase();
  if (/(package|apt|dnf|yum|pip|gem|rpm_key|apt_key|apt_repository|yum_repository|debconf|dpkg_selections)/.test(value)) return 'package';
  if (/(service|systemd|daemon|reboot|power|shutdown)/.test(value)) return 'refresh';
  if (/(file|copy|template|lineinfile|blockinfile|assemble|stat|find|replace|tempfile|unarchive)/.test(value)) return 'file';
  if (/(user|group|authorized_key|acl)/.test(value)) return 'user';
  if (/(cron|at$|schedule|pause|wait)/.test(value)) return 'clock';
  if (/(hostname|timezone|host|setup|gather_facts|getent|mount_facts|package_facts|service_facts)/.test(value)) return 'host';
  if (/(url|uri|get_url|download|fetch|known_hosts|slurp)/.test(value)) return 'download';
  if (/(git|subversion)/.test(value)) return 'git';
  if (/(ping|assert|debug|meta)/.test(value)) return 'activity';
  if (/(fail|set_stats)/.test(value)) return 'message';
  if (/(command|shell|script|raw|expect)/.test(value)) return 'terminal';
  if (/(dir|folder)/.test(value)) return 'folder';
  return 'terminal';
}

function extractChoices(rawChoices: unknown): unknown[] {
  if (Array.isArray(rawChoices)) return rawChoices;
  if (rawChoices && typeof rawChoices === 'object') return Object.keys(rawChoices as Record<string, unknown>);
  return [];
}

function listElementType(elements: string): 'number' | undefined {
  return ['int', 'integer', 'float'].includes(elements) ? 'number' : undefined;
}

function optionToField(name: string, raw: unknown): ModuleField | null {
  if (!raw || typeof raw !== 'object') return null;
  const opt = raw as Record<string, unknown>;
  const typeRaw = String(opt.type ?? 'str').toLowerCase();
  const choices = extractChoices(opt.choices);
  const hasSuboptions =
    !!opt.suboptions &&
    typeof opt.suboptions === 'object' &&
    Object.keys(opt.suboptions as Record<string, unknown>).length > 0;
  const descriptionRaw = Array.isArray(opt.description)
    ? opt.description.join(' ')
    : typeof opt.description === 'string'
      ? opt.description
      : '';
  const desc = cleanText(descriptionRaw, 190);
  const required = opt.required === true;
  const defaultVal = opt.default;

  let type: ModuleField['type'];
  if (typeRaw === 'bool' || typeRaw === 'boolean') {
    type = 'boolean';
  } else if (choices.length > 0 && typeRaw !== 'list' && typeRaw !== 'dict') {
    type = 'select';
  } else if (typeRaw === 'int' || typeRaw === 'integer' || typeRaw === 'float') {
    type = 'number';
  } else if (typeRaw === 'list') {
    const elements = String(opt.elements ?? '').toLowerCase();
    const simpleElements = ['', 'str', 'string', 'int', 'integer', 'float', 'bool', 'boolean', 'path'];
    if (hasSuboptions || !simpleElements.includes(elements)) type = 'yaml';
    else type = 'list';
  } else if (typeRaw === 'dict' || typeRaw === 'jsonarg' || typeRaw === 'json' || hasSuboptions) {
    type = 'yaml';
  } else {
    type = /^(content|block|body|data|script|command|cmd|msg|message|text|template|config|conf|value|values|line|lines|stdin|free_form)$/i.test(
      name,
    )
      ? 'textarea'
      : 'text';
  }

  const helpParts: string[] = [];
  if (desc) helpParts.push(desc);
  if (defaultVal !== undefined && defaultVal !== null && typeof defaultVal !== 'object') {
    helpParts.push(`default: ${String(defaultVal)}`);
  }
  if (type === 'yaml') helpParts.push('Enter as JSON or YAML');
  else if (type === 'list') helpParts.push('Comma or newline separated (JSON array also works)');
  const help = helpParts.length > 0 ? helpParts.join(' / ').slice(0, 320) : undefined;

  if (type === 'boolean') {
    const defaultValue = defaultVal === true || String(defaultVal).toLowerCase() === 'true';
    return {
      name,
      label: name,
      type,
      ...(required ? { required: true } : {}),
      default: defaultValue,
      omitDefault: true,
      ...(help ? { help } : {}),
    };
  }

  const field: ModuleField = { name, label: name, type };
  if (required) field.required = true;
  if (help) field.help = help;

  if (type === 'select') {
    field.options = choices.map((choice) => {
      const value = typeof choice === 'string' ? choice : String(choice);
      return { value, label: value };
    });
    field.allowEmpty = !required;
    if (required && (typeof defaultVal === 'string' || typeof defaultVal === 'number')) {
      const defaultValue = String(defaultVal);
      if (field.options.some((option) => option.value === defaultValue)) {
        field.default = defaultValue;
      }
    }
  } else if (required && (typeof defaultVal === 'string' || typeof defaultVal === 'number')) {
    field.default = defaultVal;
  }

  if (type === 'list') {
    const elementKind = listElementType(String(opt.elements ?? '').toLowerCase());
    if (elementKind) field.valueType = elementKind;
  }
  if (name === 'free_form') field.freeForm = true;
  if (type === 'textarea') field.rows = 3;
  if (type === 'yaml') field.rows = 4;
  return field;
}

function convertDynamicDef(name: string, entry: unknown): ModuleDef {
  const record = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
  const doc =
    record.doc && typeof record.doc === 'object' ? (record.doc as Record<string, unknown>) : {};
  const options =
    doc.options && typeof doc.options === 'object'
      ? (doc.options as Record<string, unknown>)
      : {};

  const fields: ModuleField[] = [];
  for (const [optionName, option] of Object.entries(options)) {
    // command / shell / script expose both cmd and free_form; cmd is the structured equivalent.
    if (optionName === 'free_form' && 'cmd' in options) continue;
    const field = optionToField(optionName, option);
    if (field) fields.push(field);
  }

  // Free-form only modules (raw / meta): make sure filling the form is meaningful.
  if (name === 'ansible.builtin.shell' || name === 'ansible.builtin.script') {
    const cmd = fields.find((field) => field.name === 'cmd');
    if (cmd) cmd.required = true;
  }
  if (name === 'ansible.builtin.command') {
    const cmd = fields.find((field) => field.name === 'cmd');
    if (cmd) {
      cmd.help = `${cmd.help ?? ''}${cmd.help ? ' / ' : ''}Use cmd or argv (free_form is mapped to cmd)`.trim();
    }
  }

  const priority = [
    'name',
    'path',
    'src',
    'dest',
    'repo',
    'url',
    'key',
    'user',
    'group',
    'state',
    'status',
    'command',
    'cmd',
    'free_form',
    'content',
    'body',
    'block',
    'line',
    'port',
    'service',
    'enabled',
    'mode',
    'owner',
    'update_cache',
    'create',
    'backup',
    'force',
  ];
  const priorityIndex = (fieldName: string): number => {
    const index = priority.indexOf(fieldName);
    return index === -1 ? 1000 : index;
  };
  fields.sort((a, b) => {
    const requiredDiff = Number(b.required === true) - Number(a.required === true);
    if (requiredDiff !== 0) return requiredDiff;
    const priorityDiff = priorityIndex(a.name) - priorityIndex(b.name);
    if (priorityDiff !== 0) return priorityDiff;
    return a.name.localeCompare(b.name);
  });

  const shortDesc = typeof doc.short_description === 'string' ? doc.short_description : '';
  const description = cleanText(shortDesc, 160) || `${shortName(name)} module`;

  return {
    name,
    label: shortName(name),
    description,
    category: categoryFor(name),
    icon: iconFor(name),
    fields,
  };
}

async function loadSummaries(): Promise<ModuleSummary[]> {
  const summaries: ModuleSummary[] = [];
  try {
    const binary = resolveAnsibleTool('ansible-doc', 'ANSIBLE_DOC');
    const { stdout } = await runTool(binary, ['-j', '-l'], 60000);
    const parsed: unknown = JSON.parse(stdout || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>)
        .filter(([name]) => name.startsWith('ansible.builtin.'))
        .sort(([a], [b]) => a.localeCompare(b));
      for (const [name, rawDesc] of entries) {
        const description = typeof rawDesc === 'string' ? cleanText(rawDesc, 160) : '';
        summaries.push({
          name,
          label: shortName(name),
          description,
          category: categoryFor(name),
          icon: iconFor(name),
        });
      }
    }
  } catch (error) {
    console.warn('[modules] Failed to load module list:', errorMessage(error));
  }
  return summaries;
}

export async function getModuleSummaries(): Promise<ModuleSummary[]> {
  if (summaryCache) return summaryCache;
  if (!summaryPromise) {
    summaryPromise = loadSummaries()
      .then((list) => {
        summaryCache = list;
        summaryPromise = null;
        return list;
      })
      .catch((error) => {
        summaryPromise = null;
        throw error;
      });
  }
  return summaryPromise;
}

export async function getModuleDefs(names: string[]): Promise<Record<string, ModuleDef>> {
  const result: Record<string, ModuleDef> = {};
  const missing: string[] = [];
  const unique = [...new Set(names.map((name) => name.trim()).filter(Boolean))];

  for (const name of unique) {
    if (!name.startsWith('ansible.builtin.')) continue;
    const cached = defCache.get(name);
    if (cached) {
      result[name] = cached;
      continue;
    }
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(name)) continue;
    missing.push(name);
  }

  if (missing.length > 0) {
    const binary = resolveAnsibleTool('ansible-doc', 'ANSIBLE_DOC');
    for (let i = 0; i < missing.length; i += 25) {
      const chunk = missing.slice(i, i + 25);
      try {
        const { stdout } = await runTool(binary, ['-j', ...chunk], 60000);
        let parsed: unknown = {};
        try {
          parsed = JSON.parse(stdout || '{}');
        } catch {
          parsed = {};
        }
        if (parsed && typeof parsed === 'object') {
          const entries = parsed as Record<string, unknown>;
          for (const name of chunk) {
            if (!entries[name]) continue;
            const def = convertDynamicDef(name, entries[name]);
            defCache.set(name, def);
            result[name] = def;
          }
        }
      } catch (error) {
        console.warn('[modules] Failed to load module definitions:', errorMessage(error));
      }
    }
  }

  return result;
}
