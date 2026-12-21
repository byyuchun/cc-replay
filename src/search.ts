import type { ReplayEvent } from './types.js';

export interface SearchHit {
  eventIndex: number;
  label: string;
  snippet: string;
}

function eventHaystack(event: ReplayEvent): string {
  const tools = event.tools.map((tool) => [
    tool.name,
    tool.summary,
    JSON.stringify(tool.input),
    tool.output,
    ...tool.diffs.map((diff) => `${diff.path}\n${diff.patch}`),
  ].join('\n')).join('\n');
  return [event.text, event.thinking, event.model, tools].filter(Boolean).join('\n');
}

function snippet(text: string, terms: string[], radius = 64): string {
  const lower = text.toLowerCase();
  let position = -1;
  for (const term of terms) {
    const index = lower.indexOf(term);
    if (index >= 0 && (position < 0 || index < position)) position = index;
  }
  if (position < 0) return text.slice(0, 140);
  const start = Math.max(0, position - radius);
  const end = Math.min(text.length, position + radius + 50);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`;
}

export function searchEvents(events: ReplayEvent[], query: string, limit = 8): SearchHit[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const hits: SearchHit[] = [];

  for (const event of events) {
    const haystack = eventHaystack(event);
    const lower = haystack.toLowerCase();
    if (!terms.every((term) => lower.includes(term))) continue;
    const firstTool = event.tools[0];
    const label = event.actor === 'user'
      ? 'Prompt'
      : firstTool
        ? `${firstTool.name}${firstTool.diffs[0] ? ` · ${firstTool.diffs[0].path}` : ''}`
        : event.actor === 'system' ? 'System' : event.model ?? 'Assistant';
    hits.push({ eventIndex: event.index, label, snippet: snippet(haystack, terms) });
    if (hits.length >= limit) break;
  }
  return hits;
}
