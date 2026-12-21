import { addUsage, DEFAULT_PRICING, emptyUsage, estimateCost, totalTokens } from './pricing.js';
import { finalizeRedaction, createRedactor } from './redact.js';
import { toolDiffs, toolPath } from './diffs.js';
import type {
  AgentSource,
  FileActivity,
  ParseOptions,
  ReplayEvent,
  ReplaySession,
  TokenUsage,
  ToolCall,
} from './types.js';

type RecordObject = Record<string, any>;

function asRecord(value: unknown): RecordObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as RecordObject) : {};
}

function timestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function textFromContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => {
      if (typeof block === 'string') return block;
      const item = asRecord(block);
      if (typeof item.text === 'string') return item.text;
      if (item.type === 'image' || item.type === 'input_image') return '[image omitted]';
      return '';
    })
    .filter(Boolean)
    .join('\n\n');
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === 'string') return block;
        const item = asRecord(block);
        if (item.type === 'tool_result') return resultText(item.content);
        if (typeof item.text === 'string') return item.text;
        if (item.type === 'image') return '[image omitted]';
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  if (content === undefined || content === null) return '';
  if (typeof content === 'object') return JSON.stringify(content, null, 2);
  return String(content);
}

function parseArguments(value: unknown): unknown {
  if (typeof value !== 'string') return value ?? {};
  try {
    return JSON.parse(value);
  } catch {
    return { input: value };
  }
}

function numberValue(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function claudeUsage(message: RecordObject): TokenUsage {
  const usage = asRecord(message.usage);
  return {
    input: numberValue(usage.input_tokens),
    output: numberValue(usage.output_tokens),
    cacheRead: numberValue(usage.cache_read_input_tokens),
    cacheWrite: numberValue(usage.cache_creation_input_tokens),
  };
}

function codexUsage(info: RecordObject): TokenUsage {
  const input = numberValue(info.input_tokens);
  const cached = numberValue(info.cached_input_tokens);
  return {
    input: Math.max(0, input - cached),
    output: numberValue(info.output_tokens),
    cacheRead: cached,
    cacheWrite: 0,
  };
}

function summarizeTool(name: string, input: unknown): string {
  const value = asRecord(input);
  let summary = '';
  if (typeof value.command === 'string') summary = value.command;
  else if (Array.isArray(value.command)) summary = value.command.join(' ');
  else if (typeof value.file_path === 'string') summary = value.file_path;
  else if (typeof value.path === 'string') summary = value.path;
  else if (typeof value.pattern === 'string') summary = value.pattern;
  else if (typeof value.description === 'string') summary = value.description;
  else if (typeof value.url === 'string') summary = value.url;
  else if (typeof value.prompt === 'string') summary = value.prompt;
  else {
    try {
      summary = JSON.stringify(input);
    } catch {
      summary = String(input);
    }
  }
  summary = summary.replace(/\s+/g, ' ').trim();
  return summary.length > 180 ? `${summary.slice(0, 177)}…` : summary;
}

function looksLikeCodex(record: RecordObject): boolean {
  return ['session_meta', 'response_item', 'event_msg', 'turn_context', 'compacted'].includes(record.type)
    || (record.type === undefined && record.payload !== undefined);
}

function detectSource(records: RecordObject[], explicit?: 'auto' | AgentSource): AgentSource {
  if (explicit && explicit !== 'auto') return explicit;
  const first = records.find((record) => Object.keys(record).length > 0);
  if (!first) throw new Error('The session contains no JSON objects.');
  if (looksLikeCodex(first) || records.some(looksLikeCodex)) return 'codex';
  if (first.message || first.sessionId || first.uuid || first.parentUuid || first.type === 'user' || first.type === 'assistant') {
    return 'claude-code';
  }
  throw new Error('Could not detect the session format. Use --source claude or --source codex.');
}

function discoverProjectRoots(records: RecordObject[]): string[] {
  const roots: string[] = [];
  for (const record of records) {
    if (typeof record.cwd === 'string') roots.push(record.cwd);
    const payload = asRecord(record.payload);
    if (typeof payload.cwd === 'string') roots.push(payload.cwd);
  }
  return roots.filter((root) => root.startsWith('/') || /^[A-Za-z]:\\/.test(root));
}

function cleanTitle(text: string): string {
  const cleaned = text
    .replace(/<[^>]*>/g, ' ')
    .replace(/[`*_#>[\]()!]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 88 ? `${cleaned.slice(0, 85)}…` : cleaned;
}

export function parseJsonl(input: string, options: ParseOptions = {}): ReplaySession {
  if (typeof input !== 'string') throw new TypeError('Session input must be a string.');
  const warnings: string[] = [];
  const records: RecordObject[] = [];
  const lines = input.split(/\r?\n/);

  lines.forEach((line, index) => {
    if (!line.trim()) return;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        records.push(parsed);
      } else {
        warnings.push(`Line ${index + 1}: ignored a non-object JSON value.`);
      }
    } catch {
      warnings.push(`Line ${index + 1}: skipped malformed JSON.`);
    }
  });

  if (!records.length) throw new Error('No valid JSONL records found.');
  const source = detectSource(records, options.source);
  const projectRoots = discoverProjectRoots(records);
  const redactor = createRedactor({
    enabled: options.redact !== false,
    projectRoots,
    homeDir: options.homeDir,
    customPatterns: options.redactPatterns,
  });
  const pricing = { ...DEFAULT_PRICING, ...(options.pricing ?? {}) };

  const events: ReplayEvent[] = [];
  const tools = new Map<string, ToolCall>();
  const pendingResults = new Map<string, { output: string; isError: boolean }>();
  const messageUsage = new Map<string, { model?: string; usage: TokenUsage }>();
  const models = new Set<string>();
  const fileMap = new Map<string, FileActivity>();
  let sessionId = 'local-session';
  let gitBranch: string | undefined;
  let createdAt: string | null = null;
  let endedAt: string | null = null;
  let title = options.title ?? '';
  let currentModel: string | undefined;
  let codexCumulativeUsage: TokenUsage | null = null;
  let codexFallbackUsage = emptyUsage();

  const noteTime = (value: unknown): string | null => {
    const iso = timestamp(value);
    if (!iso) return null;
    if (!createdAt || iso < createdAt) createdAt = iso;
    if (!endedAt || iso > endedAt) endedAt = iso;
    return iso;
  };

  const addModel = (model: unknown): void => {
    if (typeof model === 'string' && model) {
      models.add(model);
      currentModel = model;
    }
  };

  const newEvent = (
    actor: ReplayEvent['actor'],
    time: string | null,
    extras: Partial<ReplayEvent> = {},
  ): ReplayEvent => {
    const event: ReplayEvent = {
      id: `e${events.length + 1}`,
      index: events.length,
      timestamp: time,
      actor,
      text: '',
      tools: [],
      ...extras,
    };
    events.push(event);
    return event;
  };

  const appendText = (event: ReplayEvent, text: string): void => {
    const value = text.trim();
    if (!value) return;
    event.text = event.text ? `${event.text}\n\n${value}` : value;
  };

  const appendThinking = (event: ReplayEvent, text: string): void => {
    const value = text.trim();
    if (!value) return;
    event.thinking = event.thinking ? `${event.thinking}\n\n${value}` : value;
  };

  const applyResult = (id: string, output: string, isError: boolean): void => {
    const tool = tools.get(id);
    if (!tool) {
      pendingResults.set(id, { output, isError });
      return;
    }
    tool.output = output;
    tool.status = isError ? 'error' : 'completed';
  };

  const addTool = (
    event: ReplayEvent,
    id: unknown,
    name: unknown,
    rawInput: unknown,
    time: string | null,
  ): void => {
    const toolId = String(id ?? `tool-${tools.size + 1}`);
    if (tools.has(toolId)) return;
    const toolName = String(name ?? 'tool');
    const input = rawInput ?? {};
    const tool: ToolCall = {
      id: toolId,
      name: toolName,
      input,
      summary: summarizeTool(toolName, input),
      status: 'pending',
      diffs: toolDiffs(toolName, input),
    };
    event.tools.push(tool);
    tools.set(toolId, tool);
    const pending = pendingResults.get(toolId);
    if (pending) {
      tool.output = pending.output;
      tool.status = pending.isError ? 'error' : 'completed';
      pendingResults.delete(toolId);
    }
    noteTime(time);
  };

  if (source === 'claude-code') {
    const messageEvents = new Map<string, ReplayEvent>();

    for (const record of records) {
      const time = noteTime(record.timestamp);
      if (typeof record.sessionId === 'string') sessionId = record.sessionId;
      if (typeof record.gitBranch === 'string') gitBranch = record.gitBranch;
      if (record.type === 'summary' && !title && typeof record.summary === 'string') {
        title = cleanTitle(record.summary);
      }

      const message = asRecord(record.message);
      addModel(message.model);

      if (record.type === 'user') {
        const content = message.content ?? record.content;
        const blocks = Array.isArray(content) ? content.map(asRecord) : [];
        const toolResults = blocks.filter((block) => block.type === 'tool_result');
        for (const result of toolResults) {
          applyResult(
            String(result.tool_use_id ?? ''),
            resultText(result.content),
            Boolean(result.is_error),
          );
        }
        const text = textFromContent(content);
        if (text.trim() && !toolResults.length || text.trim() && blocks.some((block) => block.type === 'text')) {
          const event = newEvent('user', time, { sidechain: Boolean(record.isSidechain) });
          appendText(event, text);
          if (!title) title = cleanTitle(text);
        }
        continue;
      }

      if (record.type === 'assistant') {
        const messageId = typeof message.id === 'string'
          ? `${record.isSidechain ? 'side' : 'main'}:${message.id}`
          : `assistant-${events.length}`;
        let event = messageEvents.get(messageId);
        const blocks = Array.isArray(message.content) ? message.content.map(asRecord) : [];
        const hasContent = blocks.some((block) => ['text', 'thinking', 'tool_use'].includes(String(block.type)));
        const usage = claudeUsage(message);
        if (message.id) {
          const key = messageId;
          const previous = messageUsage.get(key);
          const previousTotal = previous ? totalTokens(previous.usage) : -1;
          if (totalTokens(usage) >= previousTotal) {
            messageUsage.set(key, { model: typeof message.model === 'string' ? message.model : currentModel, usage });
          }
        }

        if (!hasContent) continue;
        if (!event) {
          event = newEvent('assistant', time, {
            model: typeof message.model === 'string' ? message.model : currentModel,
            sidechain: Boolean(record.isSidechain),
          });
          messageEvents.set(messageId, event);
        }
        for (const block of blocks) {
          if (block.type === 'text') appendText(event, String(block.text ?? ''));
          if (block.type === 'thinking') appendThinking(event, String(block.thinking ?? ''));
          if (block.type === 'tool_use') {
            addTool(event, block.id, block.name, block.input, time);
          }
        }
        if (totalTokens(usage) > 0) event.usage = usage;
        continue;
      }

      if (record.type === 'system' && record.subtype === 'error') {
        const text = typeof record.content === 'string' ? record.content : String(record.error ?? '');
        if (text) newEvent('system', time, { text: text.trim() });
      }
    }
  } else {
    for (const record of records) {
      const time = noteTime(record.timestamp);
      if (record.type === 'session_meta') {
        const payload = asRecord(record.payload);
        if (typeof payload.id === 'string') sessionId = payload.id;
        if (typeof payload.git?.branch === 'string') gitBranch = payload.git.branch;
      }
      if (record.type === 'turn_context') addModel(asRecord(record.payload).model);

      if (record.type === 'event_msg') {
        const payload = asRecord(record.payload);
        if (payload.type === 'token_count') {
          const info = asRecord(payload.info);
          if (info.total_token_usage) {
            const next = codexUsage(asRecord(info.total_token_usage));
            if (!codexCumulativeUsage || totalTokens(next) >= totalTokens(codexCumulativeUsage)) {
              codexCumulativeUsage = next;
            }
          } else if (info.last_token_usage) {
            addUsage(codexFallbackUsage, codexUsage(asRecord(info.last_token_usage)));
            const lastEvent = events.at(-1);
            if (lastEvent?.actor === 'assistant') {
              lastEvent.usage = codexUsage(asRecord(info.last_token_usage));
            }
          }
        }
        if (payload.type === 'error' && payload.message) {
          newEvent('system', time, { text: String(payload.message) });
        }
        continue;
      }

      if (record.type !== 'response_item') continue;
      const payload = asRecord(record.payload);
      const payloadType = payload.type;

      if (payloadType === 'message') {
        const role = payload.role === 'user' ? 'user' : payload.role === 'system' ? 'system' : 'assistant';
        const text = textFromContent(payload.content);
        if (!text.trim()) continue;
        if (role === 'user' && /<environment_context>[\s\S]*<\/environment_context>/.test(text)) continue;
        if (role === 'assistant' && events.at(-1)?.actor === 'assistant') {
          appendText(events.at(-1)!, text);
        } else {
          const event = newEvent(role, time, { model: role === 'assistant' ? currentModel : undefined });
          appendText(event, text);
          if (role === 'user' && !title) title = cleanTitle(text);
        }
        continue;
      }

      if (payloadType === 'reasoning') {
        const summary = Array.isArray(payload.summary)
          ? payload.summary.map((part: RecordObject) => String(part.summary_text ?? part.text ?? '')).join('\n')
          : '';
        const content = Array.isArray(payload.content)
          ? payload.content.map((part: RecordObject) => String(part.text ?? part.reasoning_text ?? '')).join('\n')
          : '';
        const reasoning = summary || content;
        if (!reasoning.trim()) continue;
        let event = events.at(-1);
        if (!event || event.actor !== 'assistant') {
          event = newEvent('assistant', time, { model: currentModel });
        }
        appendThinking(event, reasoning);
        continue;
      }

      if (['function_call', 'custom_tool_call', 'local_shell_call'].includes(payloadType)) {
        let name = String(payload.name ?? 'shell');
        let input = parseArguments(payload.arguments ?? payload.input);
        if (payloadType === 'local_shell_call') {
          const action = asRecord(payload.action);
          name = 'shell';
          input = { command: action.command ?? [] };
        }
        let event = events.at(-1);
        if (!event || event.actor !== 'assistant') {
          event = newEvent('assistant', time, { model: currentModel });
        }
        addTool(event, payload.call_id ?? payload.id, name, input, time);
        continue;
      }

      if (payloadType === 'function_call_output') {
        applyResult(String(payload.call_id ?? ''), resultText(payload.output), false);
      }
    }
  }

  for (const tool of tools.values()) {
    const fileSpecificTool = /^(Read|read_file|view_image|Write|Edit|MultiEdit|apply_patch|create_file|str_replace.*)$/i.test(tool.name);
    if (!tool.diffs.length && !fileSpecificTool) continue;
    const path = tool.diffs[0]?.path ?? toolPath(tool.name, tool.input);
    if (!path || path.includes('\n')) continue;
    const activity = fileMap.get(path) ?? {
      path,
      reads: 0,
      writes: 0,
      additions: 0,
      deletions: 0,
    };
    if (/^(Read|read_file|view_image)$/i.test(tool.name)) activity.reads += 1;
    if (tool.diffs.length || /^(Write|Edit|MultiEdit|apply_patch|create_file|str_replace.*)$/i.test(tool.name)) {
      activity.writes += 1;
    }
    for (const diff of tool.diffs) {
      activity.additions += diff.additions;
      activity.deletions += diff.deletions;
    }
    fileMap.set(path, activity);
  }

  const files = [...fileMap.values()].sort((a, b) => {
    const changes = b.additions + b.deletions - a.additions - a.deletions;
    return changes || b.writes - a.writes || a.path.localeCompare(b.path);
  });

  let usageRecords: Array<{ model?: string; usage: TokenUsage }>;
  if (source === 'claude-code') {
    usageRecords = [...messageUsage.values()];
  } else if (codexCumulativeUsage) {
    usageRecords = [{ model: currentModel, usage: codexCumulativeUsage }];
  } else {
    usageRecords = [{ model: currentModel, usage: codexFallbackUsage }];
  }

  const totals = emptyUsage();
  let cost = 0;
  let priced = false;
  const unpricedModels = new Set<string>();
  for (const entry of usageRecords) {
    addUsage(totals, entry.usage);
    const estimate = estimateCost(entry.model, entry.usage, pricing);
    if (estimate === null && totalTokens(entry.usage) > 0) {
      unpricedModels.add(entry.model ?? 'unknown');
    } else if (estimate !== null) {
      cost += estimate;
      priced = true;
    }
  }

  const toolCalls = [...tools.values()];
  const prompts = events.filter((event) => event.actor === 'user').length;
  const session: ReplaySession = {
    schemaVersion: 1,
    id: sessionId,
    title: title || 'Untitled agent session',
    source,
    sourceLabel: source === 'claude-code' ? 'Claude Code' : 'Codex',
    createdAt,
    endedAt,
    gitBranch,
    models: [...models],
    events,
    files,
    stats: {
      events: events.length,
      prompts,
      toolCalls: toolCalls.length,
      toolErrors: toolCalls.filter((tool) => tool.status === 'error').length,
      filesChanged: files.filter((file) => file.writes > 0 || file.additions + file.deletions > 0).length,
      inputTokens: totals.input,
      outputTokens: totals.output,
      cacheReadTokens: totals.cacheRead,
      cacheWriteTokens: totals.cacheWrite,
      totalTokens: totalTokens(totals),
      estimatedCostUsd: priced ? cost : null,
      costComplete: unpricedModels.size === 0,
      durationMs: createdAt && endedAt ? Math.max(0, Date.parse(endedAt) - Date.parse(createdAt)) : null,
    },
    warnings,
    redaction: { enabled: options.redact !== false, replacements: 0 },
  };

  if (!events.length) warnings.push('No conversational events were recognized; usage and metadata may still be available.');
  return finalizeRedaction(session, redactor);
}
