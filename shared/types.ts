export type ParamValue = string | boolean;
export type Params = Record<string, ParamValue>;

export type ConnectionType = 'local' | 'ssh';

export interface InventoryGroup {
  name: string;
  /** Raw YAML lines: "key: value" (one per line). */
  vars?: string;
}

export interface InventoryHost {
  name: string;
  groups: string[];
  connection: ConnectionType;
  address?: string;
  user?: string;
  port?: number;
  keyFile?: string;
  proxyJump?: string;
  /** Raw YAML lines: "key: value" (one per line). */
  vars?: string;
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
  /** Play-level vars as a YAML mapping body (builder mode). */
  vars?: string;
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
  vars?: string;
  mode: PlaybookMode;
  tasks: PlaybookTask[];
  yaml: string;
}

export interface PlaybookYamlParseResult {
  name?: string;
  target: string;
  become: boolean;
  vars?: string;
  tasks: PlaybookTask[];
}

export interface PlaybookRevisionSummary {
  id: string;
  savedAt: string;
  name: string;
  target: string;
  mode: PlaybookMode;
  taskCount: number;
}

export interface PlaybookRevision extends PlaybookRevisionSummary {
  become: boolean;
  vars?: string;
  tasks: PlaybookTask[];
  yaml: string;
}

export type RunKind = 'syntax' | 'lint' | 'check' | 'apply' | 'ping';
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
  lint?: {
    available: boolean;
    binary: string;
  };
}

export interface VersionInfo {
  version: string | null;
  branch: string | null;
  sha: string | null;
  short: string | null;
  subject: string | null;
  date: string | null;
}

export interface UpdateCheck {
  git: boolean;
  current: VersionInfo;
  behind: number;
  dirty: string[];
  checkedAt: string;
  canUpdate: boolean;
  reason?: string;
  error?: string;
}

export type UpdateJobStatus = 'idle' | 'running' | 'success' | 'failed';

export interface UpdateJobSummary {
  status: UpdateJobStatus;
  step: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  error: string | null;
  restarting: boolean;
}

export interface UpdateJobState extends UpdateJobSummary {
  log: RunLogChunk[];
}

export interface UpdateDoneEvent {
  status: UpdateJobStatus;
  error: string | null;
  restarting: boolean;
  durationMs: number | null;
}

export interface KnownHostKey {
  id: string;
  type: string;
  fingerprint: string;
  bits: string;
  trusted: boolean;
}

export interface KnownHostScan {
  host: string;
  address: string;
  port: number;
  keys: KnownHostKey[];
  preferredId: string | null;
}

export interface ImportablePlaybook {
  file: string;
  name: string;
  hosts: string;
  size: number;
  modifiedAt: string;
}

export interface InventoryImportResult {
  inventory: Inventory;
  imported: { groups: number; hosts: number };
}

export interface LintStatus {
  available: boolean;
  binary: string;
}
