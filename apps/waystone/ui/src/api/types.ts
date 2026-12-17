// Shapes of the Waystone local API (docs/API.md). Times are Unix milliseconds.

export type Tier = 'pebble' | 'cobble' | 'boulder' | 'summit' | 'tool';
export type Mode = 'speed' | 'balanced' | 'max';
export type Theme = 'system' | 'light' | 'dark';
export type Studio = 'chat' | 'code' | 'research' | 'create';
export type DeviceClass = 'phone' | 'tablet' | 'laptop' | 'desktop' | 'workstation';

export interface Gpu {
  name: string;
  description: string;
  total_mb: number;
  free_mb: number;
}

export interface Hardware {
  os: string;
  os_version: string;
  arch: string;
  cpu_brand: string;
  physical_cores: number;
  logical_cores: number;
  simd: string[];
  ram_total_mb: number;
  ram_available_mb: number;
  gpus: Gpu[];
  battery: { percent: number; charging: boolean } | null;
  disk_free_mb: number;
  mem_bandwidth_gibs: number;
  class: DeviceClass;
}

export interface LoadedInfo {
  model_id: string;
  ctx: number;
  /** Resident memory, including cached pages of the model file the system can reclaim. */
  rss_mb: number | null;
  /** Memory the model holds while loaded: its weights, KV cache and scratch space. Older
   *  servers do not send it. */
  held_mb?: number | null;
  estimate_mb: number;
  idle_s: number;
  busy: boolean;
  load_ms: number;
  embedding: boolean;
}

export interface Settings {
  mode: Mode;
  offline: boolean;
  memory_enabled: boolean;
  ctx_tokens: number | null;
  model_memory_mb: number | null;
  threads: number | null;
  use_gpu: boolean;
  idle_unload_minutes: number;
  battery_aware: boolean;
  run_checks: boolean;
  show_reasoning: boolean;
  theme: Theme;
  onboarded: boolean;
}

/** What this build of Waystone can do. Desktop servers that predate this field can do everything. */
export interface Capabilities {
  /** Where the API runs: the desktop app's server, or inside this browser (the web app). */
  platform: 'desktop' | 'web';
  /** Project folders, Code Studio's coding assistant and approvals. */
  workspaces: boolean;
  run_code: boolean;
  calibration: boolean;
  /** The "Measure speed" action (the web app measures speed from real answers instead). */
  measure: boolean;
  /** The document library, uploads and retrieval. */
  documents: boolean;
  import_model: boolean;
  /** Waypoint capsule export and import. */
  capsules: boolean;
  embeddings: boolean;
  /** Adding a GGUF model from a Hugging Face link (web app). */
  custom_models?: boolean;
  /** Services the user adds that answer over the OpenAI-compatible API (web app). */
  custom_apis?: boolean;
}

/** A service the user added. Its key is never sent back to the page. */
export interface CustomApi {
  id: string;
  name: string;
  base_url: string;
  host: string;
  model: string;
  has_key: boolean;
  created_at: number;
}

export interface HfFileChoice {
  name: string;
  bytes: number;
  sha256: string;
  /** Why it cannot be installed here, when it cannot. */
  problem: string | null;
}

export interface HfListing {
  repo: string;
  /** The commit the files were read at: downloads are pinned to it. */
  revision: string;
  license: string | null;
  files: HfFileChoice[];
}

export interface Status {
  version: string;
  hardware: Hardware;
  engine: { found: boolean; path: string; runtime: string };
  sandbox: { isolation: string; description: string; runs_code: boolean };
  offline: boolean;
  loaded: LoadedInfo[];
  installed: number;
  embeddings: boolean;
  recommended_tier: Tier;
  data_dir: string;
  models_dir: string;
  busy: string[];
  settings: Settings;
  /** Absent from desktop servers: they can do everything. */
  capabilities?: Capabilities;
}

export type DownloadState = 'downloading' | 'verifying' | 'done' | 'failed' | 'cancelled';

export interface DownloadProgress {
  model_id: string;
  state: DownloadState;
  received: number;
  total: number;
  bytes_per_sec: number;
  message: string | null;
}

export interface Assessment {
  fit: 'good' | 'tight' | 'too_big';
  need_mb: number;
  device: 'cpu' | 'gpu';
  est_tps: number;
  tps_is_measured: boolean;
  enough_disk: boolean;
  reason: string;
}

export interface Speed {
  model_id: string;
  gen_tps: number;
  prompt_tps: number;
  load_ms: number;
  rss_mb: number | null;
  /** Memory the model held while measured. Older servers do not send it. */
  held_mb?: number | null;
  ctx: number;
  threads: number;
  measured_at: number;
  /** How many recent answers are behind the figure. */
  samples?: number;
}

export interface Score {
  kind: string;
  label: string;
  strategy: string;
  n: number;
  passed: number;
  mean_ms: number;
}

export interface ModelView {
  id: string;
  tier: Tier;
  role: 'chat' | 'embed';
  name: string;
  base: string;
  publisher: string;
  packager: string;
  license: string;
  params_b: number;
  active_params_b: number | null;
  quant: string;
  architecture: string;
  context_max: number;
  default_ctx: number;
  kv_bytes_per_token: number;
  capabilities: string[];
  /** For a model in parts: the first part, with `bytes` the size of all of them. */
  file: { repo: string; revision: string; name: string; bytes: number; sha256: string };
  /** A model in parts (web app): each file it downloads. */
  parts?: { repo: string; revision: string; name: string; bytes: number; sha256: string }[];
  /** Web app: runs on the expert-pager engine, its weights read from storage as it writes. */
  engine?: 'pager';
  /** Web app: never chosen for a message unless the user picks it. */
  experimental?: boolean;
  speed_factor: number;
  measured_here: boolean;
  summary: string;
  in_catalog: boolean;
  installed: boolean;
  verified: boolean;
  path: string | null;
  loaded: LoadedInfo | null;
  download: DownloadProgress | null;
  assessment: Assessment;
  speed: Speed | null;
  recommended: boolean;
  source_url: string;
  scores: Score[];
}

/** `stopped`: the user stopped the run; the results so far are kept. */
export type CalibrationState = 'running' | 'done' | 'stopped' | 'failed';

export interface CalibrationRow {
  model_id: string;
  kind: string;
  strategy: string;
  n: number;
  passed: number;
  mean_ms: number;
  measured_at: number;
}

export interface Project {
  id: string;
  name: string;
  instructions: string;
  created_at: number;
  updated_at: number;
}

export interface Conversation {
  id: string;
  project_id: string | null;
  title: string;
  studio: Studio;
  mode: Mode | null;
  pinned_model: string | null;
  workspace_id: string | null;
  summary: string;
  summary_upto: number;
  created_at: number;
  updated_at: number;
}

export interface ToolCall {
  id?: string;
  name: string;
  arguments: string;
}

export interface Message {
  id: string;
  conversation_id: string;
  seq: number;
  role: 'user' | 'assistant';
  content: string;
  reasoning: string;
  tool_calls: ToolCall[];
  tool_call_id: string | null;
  attachments: string[];
  route: RouteCard | null;
  created_at: number;
}

export interface Check {
  name: string;
  passed: boolean;
  detail: string;
}

export interface PlannedRung {
  model_id: string;
  name: string;
  strategy: string;
  think_budget: number;
  repairs: number;
  max_tokens: number;
  p: number;
  evidence: number;
  seconds: number;
}

export interface ConsideredModel {
  model_id: string;
  name: string;
  p: number;
  evidence: number;
  seconds: number;
  fits: boolean;
  chosen: boolean;
  note: string | null;
}

export type StageOutcome = 'accepted' | 'repair' | 'escalate' | 'best_available' | 'skipped' | 'stopped';

export interface Confidence {
  mean_logprob: number;
  min_logprob: number;
  tail_logprob: number;
  tokens: number;
}

export interface Stage {
  model_id: string;
  name: string;
  strategy: string;
  attempt: number;
  think_budget: number;
  load_ms: number;
  ms: number;
  prompt_tokens: number;
  cached_tokens: number;
  completion_tokens: number;
  gen_tps: number;
  prompt_tps: number;
  confidence: Confidence | null;
  checks: Check[];
  outcome: StageOutcome;
  note: string | null;
}

export interface SourceRef {
  n: number;
  document_id: string;
  document: string;
  chunk_id: number;
  cited: boolean;
}

export interface AgentStep {
  tool: string;
  arguments: string;
  result: string;
  ok: boolean;
  /** null: nothing needed approval. */
  approval: null | 'auto' | 'allowed' | 'denied';
  /** What the assistant wrote before using the tool. */
  said?: string;
}

export interface AgentRun {
  steps: AgentStep[];
  changed_files: string[];
  /** Model calls made in this turn. */
  rounds?: number;
  /** The task ended at its step limit rather than by finishing. */
  hit_limit?: boolean;
}

export interface RouteCard {
  kind: string;
  kind_label: string;
  difficulty: 'low' | 'medium' | 'high';
  mode: Mode;
  signals: string[];
  planned: PlannedRung[];
  considered: ConsideredModel[];
  notes: string[];
  expected_p: number;
  expected_seconds: number;
  stages: Stage[];
  answered_by: { model_id: string; name: string; base_model: string; publisher: string } | null;
  verified: boolean | null;
  escalations: number;
  repairs: number;
  total_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  sources: SourceRef[];
  retrieval: string | null;
  dropped_turns: number;
  stopped: boolean;
  local: boolean;
  agent?: AgentRun | null;
  /** False when the request was not classified (the web app): kind_label then comes from the
   *  studio and `difficulty` is a placeholder that should not be shown. Absent means classified. */
  classified?: boolean;
}

export interface MemoryItem {
  id: string;
  project_id: string | null;
  text: string;
  source: string;
  enabled: boolean;
  created_at: number;
  updated_at: number;
}

export interface DocumentInfo {
  id: string;
  project_id: string | null;
  conversation_id: string | null;
  name: string;
  kind: string;
  bytes: number;
  sha256: string;
  chars: number;
  chunk_count: number;
  created_at: number;
}

export interface DocumentChunk {
  id: number;
  ord: number;
  text: string;
}

export interface Passage {
  n: number;
  document_id: string;
  document: string;
  chunk_id: number;
  text: string;
  score: number;
}

export interface RetrieveResult {
  method: string;
  passages: Passage[];
}

export interface SearchHit {
  message_id: string;
  conversation_id: string;
  conversation_title: string;
  role: 'user' | 'assistant';
  snippet: string;
  created_at: number;
}

export interface ConversationDetail {
  conversation: Conversation;
  messages: Message[];
  attachments: DocumentInfo[];
  busy: boolean;
}

export interface Workspace {
  id: string;
  path: string;
  name: string;
  auto_edit: boolean;
  allowed_commands: string[];
  created_at: number;
}

export interface TreeEntry {
  path: string;
  name: string;
  dir: boolean;
  bytes: number;
}

export interface WorkspaceFile {
  path: string;
  text: string;
  bytes: number;
  truncated: boolean;
  language: string;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timed_out: boolean;
  truncated: boolean;
  duration_ms: number;
  isolation: string;
}

export interface GitStatus {
  is_repo: boolean;
  branch: string | null;
  /** state: modified | added | deleted | renamed | untracked | conflict */
  files: { path: string; state: string }[];
  diff: string;
  truncated?: boolean;
}

export interface Approval {
  id: string;
  conversation_id: string;
  workspace_id: string;
  kind: 'edit' | 'run';
  title: string;
  path: string | null;
  diff: string | null;
  command: string | null;
  destructive: boolean;
  reason: string;
}

export type ApprovalDecision = 'allow' | 'deny' | 'allow_always';
/** How a request ended: the user's decision, or withdrawn because the task was stopped. */
export type ApprovalOutcome = ApprovalDecision | 'withdrawn';

export interface EgressRow {
  id: number;
  ts: number;
  purpose: string;
  host: string;
  path: string;
  allowed: boolean;
  status: number | null;
  bytes_received: number;
}

export interface AuditRow {
  id: number;
  ts: number;
  kind: string;
  summary: string;
  decision: string;
}

export interface Privacy {
  offline: boolean;
  egress: EgressRow[];
  audit: AuditRow[];
  statement: string[];
}

export interface TurnRequest {
  text: string;
  attachments?: string[];
  mode?: Mode;
  model?: string;
  regenerate?: boolean;
  edit_seq?: number | null;
  use_library?: boolean | null;
  agent?: boolean;
}

/** Events of one turn, in the order the server sends them. */
export type TurnEvent =
  | { type: 'user'; message: Message }
  | { type: 'retrieved'; method: string; passages: number; documents: string[] }
  | { type: 'plan'; card: RouteCard }
  | { type: 'loading'; model_id: string; name: string }
  | { type: 'stage'; index: number; model_id: string; name: string; strategy: string; attempt: number }
  | { type: 'reasoning'; text: string }
  | { type: 'text'; text: string }
  | { type: 'reset'; reason: string }
  | { type: 'check'; check: Check }
  | { type: 'tool_call'; name: string; arguments: string }
  | { type: 'tool_result'; name: string; result: string }
  | { type: 'approval'; request: Approval }
  | { type: 'approval_resolved'; id: string; decision: ApprovalOutcome }
  | { type: 'done'; message: Message | null; conversation: Conversation }
  | { type: 'error'; code: string; message: string };

/** Application-wide events from GET /api/events. */
export type AppEvent =
  | { type: 'download'; progress: DownloadProgress }
  | { type: 'model'; event: 'loading' | 'loaded' | 'unloaded' | 'failed'; model_id: string; load_ms?: number; reason?: string; message?: string }
  | { type: 'models_changed' }
  | { type: 'settings_changed' }
  | { type: 'indexed'; embedded: number }
  | { type: 'conversation_changed'; id: string }
  | { type: 'calibration'; model_id: string; done: number; total: number; state: CalibrationState; message?: string | null }
  | { type: 'approval'; request: Approval }
  | { type: 'approval_resolved'; id: string; decision: ApprovalOutcome };
