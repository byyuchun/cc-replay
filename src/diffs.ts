import { diffLines } from 'diff';
import type { FileDiff } from './types.js';

function linesOf(value: string): string[] {
  if (!value) return [];
  const withoutFinalNewline = value.endsWith('\n') ? value.slice(0, -1) : value;
  return withoutFinalNewline.split('\n');
}

export function makeTextDiff(
  path: string,
  oldText: string,
  newText: string,
  kind: FileDiff['kind'] = 'edit',
): FileDiff | null {
  if (oldText === newText) return null;
  const parts = diffLines(oldText, newText);
  const body: string[] = [];
  let additions = 0;
  let deletions = 0;

  for (const part of parts) {
    const prefix = part.added ? '+' : part.removed ? '-' : ' ';
    for (const line of linesOf(part.value)) {
      body.push(`${prefix}${line}`);
      if (part.added) additions += 1;
      if (part.removed) deletions += 1;
    }
  }

  return {
    path,
    kind,
    patch: `--- a/${path.replace(/^\.\//, '')}\n+++ b/${path.replace(/^\.\//, '')}\n${body.join('\n')}`,
    additions,
    deletions,
  };
}

/** Extract file edits from the apply_patch heredocs used by Codex shell tools. */
export function parseApplyPatch(command: string): FileDiff[] {
  if (!command.includes('*** Begin Patch')) return [];
  const lines = command.replace(/\r\n/g, '\n').split('\n');
  const patches: FileDiff[] = [];
  let current: { path: string; kind: FileDiff['kind']; body: string[] } | null = null;

  const flush = () => {
    if (!current) return;
    const body = current.body.join('\n');
    const additions = current.body.filter((line) => line.startsWith('+') && !line.startsWith('+++')).length;
    const deletions = current.body.filter((line) => line.startsWith('-') && !line.startsWith('---')).length;
    patches.push({
      path: current.path,
      kind: current.kind,
      patch: `--- a/${current.path.replace(/^\.\//, '')}\n+++ b/${current.path.replace(/^\.\//, '')}\n${body}`,
      additions,
      deletions,
    });
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const update = line.match(/^\*\*\* Update File: (.+)$/);
    const add = line.match(/^\*\*\* Add File: (.+)$/);
    const remove = line.match(/^\*\*\* Delete File: (.+)$/);
    if (update || add || remove) {
      flush();
      const match = update ?? add ?? remove;
      current = {
        path: match![1].trim(),
        kind: add ? 'write' : remove ? 'delete' : 'patch',
        body: [],
      };
      continue;
    }
    if (line.startsWith('*** Move to:')) continue;
    if (line === '*** End Patch' || line === '*** Begin Patch') {
      if (line === '*** End Patch') flush();
      continue;
    }
    if (current && !line.startsWith('*** End of File')) current.body.push(line);
  }
  flush();
  return patches;
}

export function extractCommand(input: unknown): string {
  if (typeof input === 'string') return input;
  if (!input || typeof input !== 'object') return '';
  const record = input as Record<string, unknown>;
  if (typeof record.command === 'string') return record.command;
  if (Array.isArray(record.command)) {
    return record.command.map((part) => String(part)).join('\n');
  }
  return '';
}

export function toolDiffs(name: string, input: unknown): FileDiff[] {
  if (!input || typeof input !== 'object') return [];
  const value = input as Record<string, any>;
  const normalizedName = name.toLowerCase();

  if (normalizedName === 'write' || normalizedName === 'create_file') {
    const path = String(value.file_path ?? value.path ?? 'untitled');
    const content = String(value.content ?? value.file_text ?? '');
    const diff = makeTextDiff(path, '', content, 'write');
    return diff ? [diff] : [];
  }

  if (normalizedName === 'edit' || normalizedName === 'str_replace' || normalizedName === 'str_replace_editor') {
    const path = String(value.file_path ?? value.path ?? 'untitled');
    const oldText = String(value.old_string ?? value.old_str ?? '');
    const newText = String(value.new_string ?? value.new_str ?? '');
    const diff = makeTextDiff(path, oldText, newText, 'edit');
    return diff ? [diff] : [];
  }

  if (normalizedName === 'multiedit' && Array.isArray(value.edits)) {
    const path = String(value.file_path ?? value.path ?? 'untitled');
    return value.edits.flatMap((edit: Record<string, unknown>) => {
      const diff = makeTextDiff(
        path,
        String(edit.old_string ?? ''),
        String(edit.new_string ?? ''),
        'edit',
      );
      return diff ? [diff] : [];
    });
  }

  if (normalizedName === 'apply_patch') {
    return parseApplyPatch(String(value.patch ?? value.input ?? ''));
  }

  const command = extractCommand(value);
  if (command.includes('*** Begin Patch')) return parseApplyPatch(command);
  return [];
}

export function toolPath(name: string, input: unknown): string | null {
  if (!input || typeof input !== 'object') return null;
  const value = input as Record<string, unknown>;
  const path = value.file_path ?? value.path ?? value.filename;
  if (typeof path === 'string' && path && !path.includes('\n')) return path;
  const command = extractCommand(value);
  const patch = command.match(/\*\*\* (?:Update|Add|Delete) File: (.+)/);
  return patch?.[1]?.trim() ?? null;
}
