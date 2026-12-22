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
