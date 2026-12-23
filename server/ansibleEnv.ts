import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { ROOT } from './paths.ts';

export const COLLECTIONS_DIR = join(ROOT, 'collections');

export function ansibleCollectionsPath(): string {
  const existing = process.env.ANSIBLE_COLLECTIONS_PATH;
  if (existing && existing.trim() !== '') {
    return `${COLLECTIONS_DIR}${delimiter}${existing}`;
  }
  return `${COLLECTIONS_DIR}${delimiter}${join(homedir(), '.ansible', 'collections')}`;
}

export function ansibleEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const basePath = process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin';
  return {
    ...process.env,
    PATH: `${join(ROOT, '.tools', 'bin')}${delimiter}${join(ROOT, '.venv', 'bin')}${delimiter}${basePath}`,
    PYTHONWARNINGS: 'ignore',
    ANSIBLE_COLLECTIONS_PATH: ansibleCollectionsPath(),
    ...extra,
  };
}

export function resolveAnsibleTool(tool: string, envVar?: string): string {
  if (envVar && process.env[envVar]) return process.env[envVar] as string;
  const local = join(ROOT, '.venv', 'bin', tool);
  if (existsSync(local)) return local;
  return tool;
}
