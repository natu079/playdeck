import type { ParamValue } from './types.ts';

export type ModuleFieldType = 'text' | 'textarea' | 'select' | 'boolean' | 'number' | 'list' | 'yaml';

export interface ModuleFieldOption {
  value: string;
  label: string;
}

export interface ModuleField {
  name: string;
  label: string;
  type: ModuleFieldType;
  required?: boolean;
  default?: ParamValue | number;
  placeholder?: string;
  help?: string;
  options?: ModuleFieldOption[];
  omitValues?: Array<string | boolean>;
  omitDefault?: boolean;
  allowEmpty?: boolean;
  format?: 'mode' | 'toggle';
  absolute?: boolean;
  rows?: number;
  /** Emit as the module's free-form scalar argument (e.g. raw / meta). */
  freeForm?: boolean;
  /** Numeric list elements should not be quoted in YAML. */
  valueType?: 'number';
}

export interface ModuleDef {
  name: string;
  label: string;
  description: string;
  category: string;
  icon: string;
  fields: ModuleField[];
}

export interface ModuleSummary {
  name: string;
  label: string;
  description: string;
  category: string;
  icon: string;
}

export function fieldDefault(field: ModuleField): ParamValue {
  if (field.type === 'boolean') return field.default === true;
  if (field.type === 'select') {
    if (typeof field.default === 'string') return field.default;
    if (field.required && field.options && field.options.length > 0) {
      return field.options[0].value;
    }
    return '';
  }
  if (typeof field.default === 'string') return field.default;
  if (typeof field.default === 'number') return String(field.default);
  return '';
}

const MODULE_CAUTIONS: Record<string, string> = {
  'ansible.builtin.command': 'Not idempotent (often reports changed every time; hard to verify with --check)',
  'ansible.builtin.shell': 'Not idempotent (often reports changed every time; hard to verify with --check)',
  'ansible.builtin.raw': 'Low-level execution with no idempotency control',
  'ansible.builtin.script': 'Runs the script every time (watch for idempotency)',
  'ansible.builtin.reboot': 'Reboots the host (the connection drops temporarily)',
  'ansible.builtin.meta': 'Controls the play execution flow (e.g. end_play)',
  'ansible.builtin.fail': 'Intentionally fails the task',
  'ansible.builtin.pause': 'Pauses execution',
  'ansible.builtin.wait_for': 'Waiting for a condition may take a while',
};

export function moduleCaution(name: string): string | undefined {
  return MODULE_CAUTIONS[name];
}
