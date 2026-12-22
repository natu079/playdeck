import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

export const ROOT = resolve(HERE, '..');
export const DATA_DIR = join(ROOT, 'data');
export const RUNS_DIR = join(ROOT, '.runs');
export const PLAYBOOKS_DIR = join(ROOT, 'playbooks');
export const PLAYBOOKS_JSON = join(DATA_DIR, 'playbooks.json');
export const INVENTORY_JSON = join(DATA_DIR, 'inventory.json');
export const INVENTORY_YAML = join(DATA_DIR, 'inventory.yml');
export const HISTORY_FILE = join(DATA_DIR, 'history.json');
