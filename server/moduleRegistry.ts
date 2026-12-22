import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import {
  CURATED_MODULES,
  CURATED_MODULE_MAP,
  type ModuleDef,
  type ModuleField,
  type ModuleSummary,
} from '../shared/modules.ts';
import { ansibleEnv, COLLECTIONS_DIR, resolveAnsibleTool } from './ansibleEnv.ts';
import { InputError } from './errors.ts';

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

function namespaceOf(name: string): string {
  const parts = name.split('.');
  return parts.length > 1 ? parts.slice(0, -1).join('.') : '';
}

function categoryFor(name: string): string {
  const namespace = namespaceOf(name);
  if (!namespace || namespace === 'ansible.builtin') return '組み込み';
  return namespace;
}

function iconFor(name: string): string {
  const value = shortName(name).toLowerCase();
  if (/(package|apt|dnf|yum|pip|npm|gem|zypper|pacman|homebrew)/.test(value)) return 'package';
  if (/(service|systemd|daemon|supervisor)/.test(value)) return 'refresh';
  if (/(file|copy|template|lineinfile|blockinfile|assemble|stat|find|replace)/.test(value)) return 'file';
  if (/(user|group|authorized_key|acl)/.test(value)) return 'user';
  if (/(cron|at$|schedule)/.test(value)) return 'clock';
  if (/(reboot|power|shutdown)/.test(value)) return 'power';
  if (/(hostname|timezone|host)/.test(value)) return 'host';
  if (/(url|uri|get_url|download|fetch)/.test(value)) return 'download';
  if (/(git|github)/.test(value)) return 'git';
  if (/(ping|assert|debug|wait)/.test(value)) return 'activity';
  if (/(msg|say|log)/.test(value)) return 'message';
  if (/(command|shell|script|raw|expect)/.test(value)) return 'terminal';
  if (/(dir|folder)/.test(value)) return 'folder';
  return 'terminal';
}

function optionToField(name: string, raw: unknown): ModuleField | null {
  if (!raw || typeof raw !== 'object') return null;
  const opt = raw as Record<string, unknown>;
  const typeRaw = String(opt.type ?? 'str').toLowerCase();
  const choices = Array.isArray(opt.choices) ? opt.choices : [];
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
    type = /^(content|block|body|data|script|command|cmd|msg|message|text|template|config|conf|value|values|line|lines)$/i.test(
      name,
    )
      ? 'textarea'
      : 'text';
  }

  const helpParts: string[] = [];
  if (desc) helpParts.push(desc);
  if (defaultVal !== undefined && defaultVal !== null && typeof defaultVal !== 'object') {
    helpParts.push(`既定: ${String(defaultVal)}`);
  }
  if (type === 'yaml') helpParts.push('JSON または YAML で入力');
  else if (type === 'list') helpParts.push('カンマ・改行区切り（JSON配列も可）');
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
    const field = optionToField(optionName, option);
    if (field) fields.push(field);
  }

  const priority = [
    'name',
    'path',
    'src',
    'dest',
    'url',
    'repo',
    'key',
    'user',
    'group',
    'state',
    'status',
    'command',
    'cmd',
    'content',
    'body',
    'block',
    'line',
    'port',
    'service',
    'enabled',
    'rule',
    'proto',
    'mode',
    'owner',
    'package',
    'packages',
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
  const description = cleanText(shortDesc, 160) || `${shortName(name)} モジュール`;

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
  const summaries: ModuleSummary[] = CURATED_MODULES.map((mod) => ({
    name: mod.name,
    label: mod.label,
    description: mod.description,
    category: mod.category,
    icon: mod.icon,
    curated: true,
  }));
  const curatedNames = new Set(CURATED_MODULES.map((mod) => mod.name));

  try {
    const binary = resolveAnsibleTool('ansible-doc', 'ANSIBLE_DOC');
    const { stdout } = await runTool(binary, ['-j', '-l'], 60000);
    const parsed: unknown = JSON.parse(stdout || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>)
        .filter(([name]) => !curatedNames.has(name))
        .sort(([a], [b]) => a.localeCompare(b));
      for (const [name, rawDesc] of entries) {
        const description = typeof rawDesc === 'string' ? cleanText(rawDesc, 160) : '';
        summaries.push({
          name,
          label: shortName(name),
          description,
          category: categoryFor(name),
          icon: iconFor(name),
          curated: false,
        });
      }
    }
  } catch (error) {
    console.warn('[modules] モジュール一覧の取得に失敗しました:', errorMessage(error));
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
    const curated = CURATED_MODULE_MAP.get(name);
    if (curated) {
      result[name] = curated;
      continue;
    }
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
        console.warn('[modules] モジュール定義の取得に失敗しました:', errorMessage(error));
      }
    }
  }

  return result;
}

export interface CollectionInfo {
  name: string;
  version: string;
}

export async function listCollections(): Promise<CollectionInfo[]> {
  try {
    await mkdir(COLLECTIONS_DIR, { recursive: true });
    const binary = resolveAnsibleTool('ansible-galaxy', 'ANSIBLE_GALAXY');
    const { stdout } = await runTool(binary, ['collection', 'list', '--format', 'json'], 30000);
    const parsed: unknown = JSON.parse(stdout || '{}');
    const found = new Map<string, string>();
    if (parsed && typeof parsed === 'object') {
      for (const value of Object.values(parsed as Record<string, unknown>)) {
        if (!value || typeof value !== 'object') continue;
        for (const [name, info] of Object.entries(value as Record<string, unknown>)) {
          const version =
            info && typeof info === 'object' && typeof (info as Record<string, unknown>).version === 'string'
              ? ((info as Record<string, unknown>).version as string)
              : '';
          found.set(name, version);
        }
      }
    }
    return [...found.entries()]
      .map(([name, version]) => ({ name, version }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    console.warn('[collections] コレクション一覧の取得に失敗しました:', errorMessage(error));
    return [];
  }
}

export function invalidateModuleRegistry(): void {
  summaryCache = null;
  summaryPromise = null;
  defCache.clear();
}

export async function installCollection(input: unknown): Promise<{ output: string; collections: CollectionInfo[] }> {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>).name : '';
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) throw new InputError('コレクション名を入力してください（例: community.general）');
  if (
    name.startsWith('-') ||
    !/^[A-Za-z0-9_][A-Za-z0-9_.-]*(:[A-Za-z0-9_.*<>=!~+-]+)?$/.test(name)
  ) {
    throw new InputError('コレクション名の形式が正しくありません（例: community.general）');
  }
  if (!name.split(':')[0].includes('.')) {
    throw new InputError('「namespace.collection」の形式で入力してください（例: community.general）');
  }

  await mkdir(COLLECTIONS_DIR, { recursive: true });
  const binary = resolveAnsibleTool('ansible-galaxy', 'ANSIBLE_GALAXY');
  try {
    const { stdout, stderr } = await runTool(
      binary,
      ['collection', 'install', name, '-p', COLLECTIONS_DIR],
      180000,
    );
    invalidateModuleRegistry();
    const output = `${stdout}${stderr ? `\n${stderr}` : ''}`.trim();
    return { output, collections: await listCollections() };
  } catch (error) {
    const enriched = error as { stdout?: string; stderr?: string; message?: string };
    const output = `${enriched.stdout ?? ''}${enriched.stderr ? `\n${enriched.stderr}` : ''}`.trim();
    const tail = output
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(-6)
      .join('\n');
    throw new InputError(
      `インストールに失敗しました${tail ? `:\n${tail}` : `: ${enriched.message ?? '不明なエラー'}`}`,
    );
  }
}
