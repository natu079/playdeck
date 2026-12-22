export type ParamValue = string | boolean;
export type Params = Record<string, ParamValue>;

export type ConnectionType = 'local' | 'ssh';

export interface InventoryGroup {
  name: string;
}

export interface InventoryHost {
  name: string;
  group: string;
  connection: ConnectionType;
  address?: string;
  user?: string;
  port?: number;
  keyFile?: string;
}

export interface Inventory {
  groups: InventoryGroup[];
  hosts: InventoryHost[];
}

export type PlaybookMode = 'builder' | 'yaml';

export interface PlaybookTask {
  id: string;
  name: string;
  module: string;
  params: Params;
  when?: string;
  loop?: string;
  register?: string;
  ignoreErrors?: boolean;
  become?: 'yes' | 'no';
  delegateTo?: string;
  runOnce?: boolean;
  tags?: string;
  retries?: string;
  delay?: string;
  until?: string;
  changedWhen?: string;
  failedWhen?: string;
  noLog?: boolean;
}

export interface Playbook {
  id: string;
  name: string;
  target: string;
  become: boolean;
  mode: PlaybookMode;
  tasks: PlaybookTask[];
  yaml: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlaybookSummary {
  id: string;
  name: string;
  target: string;
  become: boolean;
  mode: PlaybookMode;
  taskCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlaybookInput {
  name: string;
  target: string;
  become: boolean;
  mode: PlaybookMode;
  tasks: PlaybookTask[];
  yaml: string;
}

export type RunKind = 'syntax' | 'check' | 'apply' | 'ping';
export type RunStatus = 'success' | 'failed' | 'cancelled' | 'error';

export interface RunLogChunk {
  stream: 'stdout' | 'stderr';
  text: string;
}

export interface RunRecord {
  id: string;
  kind: RunKind;
  title: string;
  playbookId?: string;
  playbookName?: string;
  hostName?: string;
  status: RunStatus;
  exitCode: number | null;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  output: RunLogChunk[];
  error?: string;
}

export type HistorySummary = Omit<RunRecord, 'output'>;

export interface StatusResponse {
  ansible: {
    available: boolean;
    binary: string;
    version: string | null;
  };
}
