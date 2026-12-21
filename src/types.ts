export type AgentSource = 'claude-code' | 'codex';
export type EventActor = 'user' | 'assistant' | 'system';
export type ToolStatus = 'completed' | 'error' | 'pending';

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface FileDiff {
  path: string;
  kind: 'edit' | 'write' | 'delete' | 'patch';
  patch: string;
  additions: number;
  deletions: number;
}

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
  summary: string;
  output?: string;
  status: ToolStatus;
  diffs: FileDiff[];
}

export interface ReplayEvent {
  id: string;
  index: number;
  timestamp: string | null;
  actor: EventActor;
  text: string;
  thinking?: string;
  tools: ToolCall[];
  model?: string;
  usage?: TokenUsage;
  sidechain?: boolean;
}

export interface FileActivity {
  path: string;
  reads: number;
  writes: number;
  additions: number;
  deletions: number;
}

export interface SessionStats {
  events: number;
  prompts: number;
  toolCalls: number;
  toolErrors: number;
  filesChanged: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
  costComplete: boolean;
  durationMs: number | null;
}

export interface ReplaySession {
  schemaVersion: 1;
  id: string;
  title: string;
  source: AgentSource;
  sourceLabel: string;
  createdAt: string | null;
  endedAt: string | null;
  gitBranch?: string;
  models: string[];
  events: ReplayEvent[];
  files: FileActivity[];
  stats: SessionStats;
  warnings: string[];
  synthetic?: boolean;
  redaction: {
    enabled: boolean;
    replacements: number;
  };
}

export interface ParseOptions {
  source?: 'auto' | AgentSource;
  redact?: boolean;
  homeDir?: string;
  title?: string;
  pricing?: PricingTable;
  redactPatterns?: string[];
}

export interface Price {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
}

export type PricingTable = Record<string, Price>;
