import type { ReplayEvent, ReplaySession, ToolCall } from './types.js';
import { escapeHtml, formatClock, formatCost, formatDate, formatDuration, formatTokens, truncate } from './format.js';
import { renderMarkdown } from './markdown.js';
import { extractCommand } from './diffs.js';
import { icon } from './icons.js';
import { searchEvents } from './search.js';
import { parseJsonl } from './parser.js';
import { replayDocument } from './template.js';

const dataNode = document.getElementById('session-data');
if (!dataNode?.textContent) throw new Error('Missing embedded replay data.');
let session = JSON.parse(dataNode.textContent) as ReplaySession;
document.title = `${session.title} · cc-replay`;

type Filter = 'all' | 'prompts' | 'tools' | 'files' | 'errors';
const eventElements = new Map<number, HTMLElement>();
let currentIndex = 0;
let playing = false;
let playbackTimer: ReturnType<typeof setTimeout> | undefined;
let playbackSpeed = 1;
let suppressScrollSpyUntil = 0;
let filter: Filter = 'all';
let searchHits: ReturnType<typeof searchEvents> = [];
let activeSearchHit = 0;
let redactNextImport = true;
let customRedactionPatterns: string[] = [];
let toastTimer: ReturnType<typeof setTimeout> | undefined;

function renderDiff(patch: string): string {
  const rows: string[] = [];
  let oldLine = 1;
  let newLine = 1;

  for (const line of patch.split('\n')) {
    if (line.startsWith('--- ') || line.startsWith('+++ ')) continue;
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      rows.push(`<div class="diff-line diff-hunk"><span class="line-old"></span><span class="line-new"></span><code>${escapeHtml(line)}</code></div>`);
      continue;
    }
    const prefix = line[0] ?? ' ';
    const code = line.slice(1);
    let oldNumber = '';
    let newNumber = '';
    let kind = 'diff-context';
    if (prefix === '+') {
      newNumber = String(newLine++);
      kind = 'diff-add';
    } else if (prefix === '-') {
      oldNumber = String(oldLine++);
      kind = 'diff-del';
    } else if (prefix === '@') {
      rows.push(`<div class="diff-line diff-hunk"><span></span><span></span><code>${escapeHtml(line)}</code></div>`);
      continue;
    } else {
      oldNumber = String(oldLine++);
      newNumber = String(newLine++);
    }
    rows.push(`<div class="diff-line ${kind}"><span class="line-old">${oldNumber}</span><span class="line-new">${newNumber}</span><code>${escapeHtml(code)}</code></div>`);
  }
  return rows.join('');
}

function toolIcon(tool: ToolCall): string {
  if (tool.name === 'Bash' || tool.name === 'shell') return 'terminal';
  if (tool.diffs.length || /Edit|Write|apply_patch/i.test(tool.name)) return 'edit';
  return 'chevron';
}

function renderTool(tool: ToolCall): string {
  const command = extractCommand(tool.input);
  const commandBlock = command && !tool.diffs.length && /Bash|shell|exec/i.test(tool.name)
    ? `<div class="tool-command"><span>$</span><pre>${escapeHtml(truncate(command, 4000))}</pre></div>`
    : '';
  const input = escapeHtml(truncate(JSON.stringify(tool.input, null, 2), 8000));
  const output = tool.output
    ? `<details class="tool-output"${tool.status === 'error' ? ' open' : ''}><summary>Terminal output <span>${formatTokens(Math.ceil(tool.output.length / 4))} estimated tokens</span></summary><pre>${escapeHtml(truncate(tool.output))}</pre></details>`
    : '<div class="tool-pending">Waiting for result…</div>';
  const diffs = tool.diffs.map((diff) => `
    <div class="file-diff" data-path="${escapeHtml(diff.path)}">
      <div class="diff-head"><span>${icon('file', 13)} ${escapeHtml(diff.path)}</span><span class="diff-counts"><b>+${diff.additions}</b> <i>−${diff.deletions}</i></span></div>
      <div class="diff-body">${renderDiff(diff.patch)}</div>
    </div>`).join('');
  const status = tool.status === 'completed' ? `${icon('check', 11)} done` : tool.status === 'error' ? `${icon('x', 11)} error` : tool.status;

  return `<article class="tool-card ${tool.status === 'error' ? 'tool-error' : ''}">
    <div class="tool-head">
      <span class="tool-glyph">${icon(toolIcon(tool), 13)}</span>
      <strong>${escapeHtml(tool.name)}</strong>
      <span class="tool-summary">${escapeHtml(tool.summary)}</span>
      <span class="tool-status ${tool.status}">${status}</span>
    </div>
    ${commandBlock}
    ${diffs}
    ${output}
    <details class="tool-input"><summary>Tool input</summary><pre>${input}</pre></details>
  </article>`;
}

function renderEvent(event: ReplayEvent): string {
  const actorLabel = event.actor === 'user'
    ? 'Prompt'
    : event.actor === 'system'
      ? 'System'
      : event.model ?? 'Assistant';
  const thinking = event.thinking
    ? `<details class="thinking"><summary><span class="thinking-spark">✦</span> Thought process</summary><div class="markdown">${renderMarkdown(event.thinking)}</div></details>`
    : '';
  const text = event.text ? `<div class="message-body markdown">${renderMarkdown(event.text)}</div>` : '';
  const tools = event.tools.map(renderTool).join('');
  const classes = [
    'event',
    `event-${event.actor}`,
    event.tools.length ? 'has-tools' : '',
    event.tools.some((tool) => tool.diffs.length) ? 'has-files' : '',
    event.tools.some((tool) => tool.status === 'error') ? 'has-errors' : '',
  ].filter(Boolean).join(' ');

  return `<article class="${classes}" id="${event.id}" data-event-index="${event.index}">
    <div class="event-rail"><span class="event-dot"></span><time>${escapeHtml(formatClock(event.timestamp))}</time></div>
    <div class="event-content">
      <div class="event-label">
        <span>${escapeHtml(actorLabel)}</span>
        ${event.sidechain ? '<span class="subagent-badge">subagent</span>' : ''}
        <a class="event-anchor" href="#${event.id}" aria-label="Link to this event" title="Link to this event">${icon('link', 12)}</a>
      </div>
      ${text}${thinking}${tools}
    </div>
  </article>`;
}

function renderStat(label: string, value: string, hint = ''): string {
  return `<div class="stat"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong>${hint ? `<small>${escapeHtml(hint)}</small>` : ''}</div>`;
}

function renderTokenChart(): string {
  const responses = session.events
    .filter((event) => event.usage && event.usage.input + event.usage.output + event.usage.cacheRead + event.usage.cacheWrite > 0)
    .map((event) => ({ event, usage: event.usage!, total: event.usage!.input + event.usage!.output + event.usage!.cacheRead + event.usage!.cacheWrite }));
  if (!responses.length) return '<p class="empty-note">No token usage was recorded.</p>';
  const max = Math.max(...responses.map((response) => response.total));
  const bars = responses.map(({ event, usage, total }) => {
    const height = Math.max(5, Math.round((total / max) * 100));
    const label = `${formatTokens(total)} tokens · ${formatTokens(usage.input)} input · ${formatTokens(usage.output)} output · ${formatTokens(usage.cacheRead + usage.cacheWrite)} cache`;
    return `<button class="token-column" data-event-index="${event.index}" aria-label="Go to event ${event.index + 1}: ${escapeHtml(label)}">
      <span class="token-bar" style="height:${height}%"></span>
    </button>`;
  }).join('');
  const rows = responses.map(({ event, usage, total }) => `<tr data-event-index="${event.index}"><td>${event.index + 1}</td><td>${formatTokens(usage.input)}</td><td>${formatTokens(usage.output)}</td><td>${formatTokens(usage.cacheRead + usage.cacheWrite)}</td><td>${formatTokens(total)}</td></tr>`).join('');

  return `<div class="token-chart" aria-label="Tokens per model response; select a bar to jump to its event">${bars}</div>
    <details class="token-table"><summary>Token table</summary><table><thead><tr><th>#</th><th>In</th><th>Out</th><th>Cache</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table></details>`;
}

function renderInsights(): string {
  const stats = session.stats;
  const cacheTokens = stats.cacheReadTokens + stats.cacheWriteTokens;
  const composition = [
    { label: 'Input', value: stats.inputTokens, className: 'series-input' },
    { label: 'Output', value: stats.outputTokens, className: 'series-output' },
    { label: 'Cache', value: cacheTokens, className: 'series-cache' },
  ].filter((segment) => segment.value > 0);
  const totalForBar = Math.max(1, stats.totalTokens);
  const segments = composition.map((segment) => `<span class="composition-segment ${segment.className}" style="width:${(segment.value / totalForBar) * 100}%" title="${segment.label}: ${segment.value}"></span>`).join('');
  const legend = composition.map((segment) => `<div class="legend-row"><span><i class="legend-swatch ${segment.className}"></i>${segment.label}</span><strong>${formatTokens(segment.value)}</strong></div>`).join('');
  const files = session.files.map((file) => `<button class="file-row" data-path="${escapeHtml(file.path)}" title="Jump to ${escapeHtml(file.path)}">
    <span class="file-path">${escapeHtml(file.path)}</span>
    <span class="file-nums">${file.additions ? `<b>+${file.additions}</b>` : ''}${file.deletions ? `<i>−${file.deletions}</i>` : ''}${!file.additions && !file.deletions && file.reads ? '<span>read</span>' : ''}</span>
  </button>`).join('');

  return `<aside class="insights" aria-label="Session insights">
    <section class="panel cost-panel">
      <div class="panel-title">Estimated cost <span class="info-tip" title="Static public list prices per million tokens; not an invoice.">i</span></div>
      <div class="cost-value">${formatCost(stats.estimatedCostUsd, stats.costComplete)}</div>
      <p>${stats.costComplete ? 'Public list-price estimate' : 'Partial estimate; some models are unpriced'}</p>
    </section>
    <section class="panel tokens-panel">
      <div class="panel-title">Token usage <span>${formatTokens(stats.totalTokens)} total</span></div>
      <div class="composition-bar" aria-hidden="true">${segments}</div>
      <div class="token-legend">${legend}</div>
      <div class="stat-grid secondary-stats">
        ${renderStat('Cache read', formatTokens(stats.cacheReadTokens))}
        ${renderStat('Cache write', formatTokens(stats.cacheWriteTokens))}
      </div>
      <div class="chart-title">Tokens per response</div>
      ${renderTokenChart()}
    </section>
    <section class="panel files-panel"><div class="panel-title">File activity <span>${stats.filesChanged} changed</span></div>${files || '<p class="empty-note">No file edits detected.</p>'}</section>
    <section class="panel session-panel">
      <div class="panel-title">Session</div>
      <dl><div><dt>Duration</dt><dd>${formatDuration(stats.durationMs)}</dd></div><div><dt>Prompts</dt><dd>${stats.prompts}</dd></div><div><dt>Tool errors</dt><dd class="${stats.toolErrors ? 'error-text' : ''}">${stats.toolErrors}</dd></div></dl>
      <div class="model-list">${session.models.map((model) => `<span>${escapeHtml(model)}</span>`).join('') || '<span>Unknown model</span>'}</div>
    </section>
    ${session.warnings.length ? `<section class="panel warnings"><div class="panel-title">Import warnings</div>${session.warnings.map((warning) => `<p>${escapeHtml(warning)}</p>`).join('')}</section>` : ''}
    <div class="offline-note">${icon('shield', 13)} Offline HTML · no network requests</div>
  </aside>`;
}

function timelineTicks(): string {
  const count = session.events.length;
  if (!count) return '';
  return session.events.map((event) => {
    const position = count === 1 ? 0 : (event.index / (count - 1)) * 100;
    const kind = event.tools.some((tool) => tool.status === 'error')
      ? 'tick-error'
      : event.tools.some((tool) => tool.diffs.length)
        ? 'tick-file'
        : event.tools.length ? 'tick-tool' : `tick-${event.actor}`;
    return `<span class="timeline-tick ${kind}" style="left:${position}%" title="${event.index + 1}. ${escapeHtml(event.actor)}"></span>`;
  }).join('');
}

function render(): void {
  const root = document.getElementById('app')!;
  const stats = session.stats;
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  root.innerHTML = `<div class="app-shell">
    <header class="topbar">
      <div class="brand"><span class="brand-mark">›</span><span>cc-replay</span></div>
      <div class="source-badges"><span class="source-badge">${escapeHtml(session.sourceLabel)}</span>
      ${session.synthetic ? '<span class="demo-badge">Synthetic sample</span>' : ''}</div>
      <div class="session-heading"><h1>${escapeHtml(session.title)}</h1><p>${icon('clock', 11)} ${escapeHtml(formatDate(session.createdAt))}${session.gitBranch ? ` <span class="meta-separator">·</span> ${icon('branch', 11)} <span class="branch">${escapeHtml(session.gitBranch)}</span>` : ''}</p></div>
      <div class="top-actions">
        <div class="searchbox" role="search">
          ${icon('search', 15)}
          <input id="search-input" type="search" placeholder="Search session" autocomplete="off" aria-label="Search prompts, tools and diffs" aria-controls="search-results" aria-expanded="false">
          <kbd>${isMac ? '⌘' : 'Ctrl'} K</kbd>
          <div id="search-results" class="search-results" hidden></div>
        </div>
        <button id="open-log" class="secondary-button" aria-label="Open a local session log">${icon('upload', 14)} <span>Open log</span></button>
        <button id="export-html" class="icon-button" aria-label="Download standalone HTML" title="Download standalone HTML">${icon('download', 16)}</button>
        <button id="privacy-button" class="privacy-badge" aria-label="Privacy and redaction settings" title="Privacy and redaction settings">${icon(session.redaction.enabled ? 'shield' : 'x', 13)} <span class="privacy-label">${session.redaction.enabled ? 'Redacted' : 'Unredacted'}</span></button>
        <button id="help-button" class="icon-button" aria-label="Keyboard shortcuts" title="Keyboard shortcuts">${icon('keyboard', 16)}</button>
        <button id="theme-toggle" class="icon-button" aria-label="Toggle color theme" title="Toggle theme">${icon(document.documentElement.dataset.theme === 'light' ? 'moon' : 'sun', 16)}</button>
      </div>
    </header>
    <main class="workspace">
      <section class="transcript-column" aria-label="Session transcript">
        <div class="transcript-toolbar">
          <div class="filter-chips" role="group" aria-label="Filter events">
            ${(['all', 'prompts', 'tools', 'files', 'errors'] as Filter[]).map((value) => `<button class="filter-chip${value === filter ? ' active' : ''}" data-filter="${value}" aria-pressed="${value === filter}">${value === 'all' ? `All <span>${stats.events}</span>` : value === 'prompts' ? `Prompts <span>${stats.prompts}</span>` : value === 'tools' ? `Tools <span>${stats.toolCalls}</span>` : value === 'files' ? `Files <span>${stats.filesChanged}</span>` : `Errors <span>${stats.toolErrors}</span>`}</button>`).join('')}
          </div>
          <span id="filter-count" class="filter-count"></span>
        </div>
        <div id="replay-feed">${session.events.map(renderEvent).join('')}</div>
        <div id="filter-empty" class="filter-empty" hidden><span>◇</span><h2>No matching events</h2><p>Try another filter or reset to the full timeline.</p><button id="reset-filter" class="primary-button">Show all events</button></div>
      </section>
      ${renderInsights()}
    </main>
    <footer class="replay-dock" aria-label="Session playback">
      <div class="transport">
        <button id="jump-start" class="transport-button" aria-label="Jump to first event" title="First event">${icon('back', 17)}</button>
        <button id="play-toggle" class="play-button" aria-label="Play replay" title="Play / pause (Space)">${icon('play', 18)}</button>
        <button id="jump-end" class="transport-button" aria-label="Jump to last event" title="Last event">${icon('forward', 17)}</button>
        <button id="speed-toggle" class="speed-button" aria-label="Playback speed" title="Change playback speed">1×</button>
      </div>
      <div class="timeline-main">
        <div class="timeline-readout"><span id="current-label">Session start</span><time id="current-time"></time></div>
        <div class="scrubber" id="scrubber">
          <div class="timeline-ticks">${timelineTicks()}</div>
          <input id="timeline-range" type="range" min="0" max="${Math.max(0, session.events.length - 1)}" step="1" value="0" aria-label="Scrub through session events" aria-valuetext="Event 1 of ${session.events.length}">
        </div>
      </div>
      <div class="event-counter"><strong id="event-position">01</strong><span>/ ${String(session.events.length).padStart(2, '0')}</span></div>
    </footer>
    <div id="chart-tooltip" class="chart-tooltip" hidden></div>
    <dialog id="shortcuts-dialog" class="shortcuts-dialog">
      <div class="dialog-head"><h2>Keyboard shortcuts</h2><button id="close-help" class="icon-button" aria-label="Close shortcuts">${icon('x', 16)}</button></div>
      <dl><div><dt><kbd>Space</kbd></dt><dd>Play or pause</dd></div><div><dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>Previous or next event</dd></div><div><dt><kbd>⌘/Ctrl K</kbd></dt><dd>Search the session</dd></div><div><dt><kbd>/</kbd></dt><dd>Focus search</dd></div><div><dt><kbd>?</kbd></dt><dd>Show this help</dd></div></dl>
      <p>Your transcript never leaves this file. Search and playback run entirely in your browser.</p>
    </dialog>
    <dialog id="privacy-dialog" class="shortcuts-dialog privacy-dialog">
      <div class="dialog-head"><h2>Privacy before import</h2><button id="close-privacy" class="icon-button" aria-label="Close privacy settings">${icon('x', 16)}</button></div>
      <p class="dialog-intro">Files opened here are parsed in this tab and never uploaded. These settings apply to the next session you open or drop here.</p>
      <label class="check-row"><input id="browser-redact" type="checkbox" checked> <span><strong>Scrub secrets and absolute paths</strong><small>Common credentials become labels; project paths are made relative when possible.</small></span></label>
      <label class="custom-pattern-label" for="custom-patterns">Additional terms or JavaScript regular expressions <small>One per line. Useful for company names, customer names or internal domains.</small></label>
      <textarea id="custom-patterns" rows="4" spellcheck="false" placeholder="acme-corp&#10;customer-name"></textarea>
      <p class="privacy-caveat">Redaction is defense in depth. Review the replay before publishing, and keep the original unredacted file private.</p>
      <div class="dialog-actions"><button id="save-privacy" class="primary-button">Save settings</button></div>
    </dialog>
    <input id="local-file" type="file" accept=".jsonl,.json,.txt" hidden>
    <div id="drop-overlay" class="drop-overlay" hidden><div>${icon('upload', 30)}<strong>Drop a session to replay</strong><span>Claude Code or Codex JSONL · processed locally</span></div></div>
    <div id="toast" class="toast" role="status" hidden></div>
  </div>`;

  session.events.forEach((event) => {
    const element = document.getElementById(event.id);
    if (element) eventElements.set(event.index, element);
  });
}

function visibleIndices(): number[] {
  return session.events
    .filter((event) => {
      if (filter === 'prompts') return event.actor === 'user';
      if (filter === 'tools') return event.tools.length > 0;
      if (filter === 'files') return event.tools.some((tool) => tool.diffs.length > 0);
      if (filter === 'errors') return event.tools.some((tool) => tool.status === 'error') || event.actor === 'system';
      return true;
    })
    .map((event) => event.index);
}

function eventDescription(index: number): string {
  const event = session.events[index];
  if (!event) return 'Session complete';
  const tool = event.tools[0];
  if (tool) return `${tool.name}${tool.diffs[0] ? ` · ${tool.diffs[0].path}` : ''}`;
  if (event.actor === 'user') return event.text.replace(/\s+/g, ' ').slice(0, 72) || 'Prompt';
  if (event.thinking && !event.text) return 'Thought process';
  return event.text.replace(/\s+/g, ' ').slice(0, 72) || (event.actor === 'system' ? 'System event' : 'Assistant update');
}

function updateTimeline(index: number): void {
  currentIndex = Math.max(0, Math.min(index, session.events.length - 1));
  eventElements.forEach((element, eventIndex) => {
    element.classList.toggle('is-current', eventIndex === currentIndex);
    element.classList.toggle('is-past', eventIndex < currentIndex);
  });
  const range = document.getElementById('timeline-range') as HTMLInputElement | null;
  const scrubber = document.getElementById('scrubber');
  if (range) {
    range.value = String(currentIndex);
    range.setAttribute('aria-valuetext', `Event ${currentIndex + 1} of ${session.events.length}: ${eventDescription(currentIndex)}`);
  }
  scrubber?.style.setProperty('--progress', `${session.events.length <= 1 ? 100 : (currentIndex / (session.events.length - 1)) * 100}%`);
  const position = document.getElementById('event-position');
  if (position) position.textContent = String(currentIndex + 1).padStart(2, '0');
  const label = document.getElementById('current-label');
  if (label) label.textContent = eventDescription(currentIndex);
  const time = document.getElementById('current-time');
  if (time) time.textContent = formatClock(session.events[currentIndex]?.timestamp ?? null);
  if (location.hash !== `#${session.events[currentIndex]?.id}`) {
    try { history.replaceState(null, '', `#${session.events[currentIndex]?.id}`); } catch { /* file URLs may restrict history */ }
  }
}

function scrollToCurrent(smooth = true): void {
  const element = eventElements.get(currentIndex);
  if (!element || element.hidden) return;
  suppressScrollSpyUntil = performance.now() + 700;
  const top = element.getBoundingClientRect().top + window.scrollY - 126;
  window.scrollTo({ top: Math.max(0, top), behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' });
}

function selectEvent(index: number, options: { scroll?: boolean; smooth?: boolean } = {}): void {
  if (!session.events.length) return;
  updateTimeline(index);
  if (options.scroll) scrollToCurrent(options.smooth !== false);
}

function stopPlayback(): void {
  playing = false;
  if (playbackTimer) clearTimeout(playbackTimer);
  playbackTimer = undefined;
  const button = document.getElementById('play-toggle');
  if (button) {
    button.innerHTML = icon('play', 18);
    button.setAttribute('aria-label', 'Play replay');
  }
  document.body.classList.remove('is-playing');
}

function nextVisibleIndex(direction: 1 | -1): number | null {
  const indices = visibleIndices();
  const position = indices.indexOf(currentIndex);
  if (position < 0) return direction > 0 ? indices[0] ?? null : indices.at(-1) ?? null;
  return indices[position + direction] ?? null;
}

function schedulePlayback(): void {
  if (!playing) return;
  const next = nextVisibleIndex(1);
  if (next === null) { stopPlayback(); return; }
  const current = session.events[currentIndex];
  const following = session.events[next];
  const currentTime = current?.timestamp ? Date.parse(current.timestamp) : Number.NaN;
  const nextTime = following?.timestamp ? Date.parse(following.timestamp) : Number.NaN;
  const realDelta = Number.isFinite(currentTime) && Number.isFinite(nextTime) ? nextTime - currentTime : 1400;
  const delay = Math.min(2400, Math.max(550, realDelta / 14)) / playbackSpeed;
  playbackTimer = setTimeout(() => {
    selectEvent(next, { scroll: true });
    schedulePlayback();
  }, delay);
}

function startPlayback(): void {
  if (!session.events.length) return;
  const next = nextVisibleIndex(1);
  if (next === null || currentIndex === session.events.length - 1) {
    const first = visibleIndices()[0] ?? 0;
    selectEvent(first, { scroll: true });
  }
  playing = true;
  const button = document.getElementById('play-toggle');
  if (button) {
    button.innerHTML = icon('pause', 18);
    button.setAttribute('aria-label', 'Pause replay');
  }
  document.body.classList.add('is-playing');
  schedulePlayback();
}

function togglePlayback(): void {
  if (playing) stopPlayback();
  else startPlayback();
}

function setFilter(nextFilter: Filter, shouldScroll = true): void {
  filter = nextFilter;
  document.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((button) => {
    const active = button.dataset.filter === filter;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  const indices = visibleIndices();
  session.events.forEach((event) => {
    const element = eventElements.get(event.index);
    if (element) element.hidden = !indices.includes(event.index);
  });
  const empty = document.getElementById('filter-empty');
  if (empty) empty.hidden = indices.length > 0;
  const count = document.getElementById('filter-count');
  if (count) count.textContent = filter === 'all' ? `${session.stats.events} events` : `${indices.length} shown`;
  if (indices.length && !indices.includes(currentIndex)) {
    selectEvent(indices[0], { scroll: shouldScroll });
  }
}

function highlightSnippet(text: string, query: string): string {
  const terms = query.trim().split(/\s+/).filter(Boolean).map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!terms.length) return escapeHtml(text);
  const pattern = new RegExp(`(${terms.join('|')})`, 'ig');
  return text.split(pattern).map((part, index) => index % 2 === 1 ? `<mark>${escapeHtml(part)}</mark>` : escapeHtml(part)).join('');
}

function closeSearch(): void {
  const results = document.getElementById('search-results');
  const input = document.getElementById('search-input') as HTMLInputElement | null;
  if (results) results.hidden = true;
  input?.setAttribute('aria-expanded', 'false');
}

function renderSearch(): void {
  const input = document.getElementById('search-input') as HTMLInputElement;
  const results = document.getElementById('search-results')!;
  const query = input.value;
  searchHits = searchEvents(session.events, query);
  activeSearchHit = 0;
  if (!query.trim()) { closeSearch(); return; }
  results.hidden = false;
  input.setAttribute('aria-expanded', 'true');
  if (!searchHits.length) {
    results.innerHTML = '<div class="search-empty">No prompts, thoughts, tools or diffs match.</div>';
    return;
  }
  results.innerHTML = searchHits.map((hit, index) => `<button class="search-result${index === activeSearchHit ? ' active' : ''}" data-result-index="${index}" role="option" aria-selected="${index === activeSearchHit}">
    <span class="search-result-top"><b>${escapeHtml(hit.label)}</b><em>Event ${hit.eventIndex + 1}</em></span>
    <span class="search-snippet">${highlightSnippet(hit.snippet, query)}</span>
  </button>`).join('');
}

function chooseSearchHit(index: number): void {
  const hit = searchHits[index];
  if (!hit) return;
  const input = document.getElementById('search-input') as HTMLInputElement;
  closeSearch();
  input.blur();
  setFilter('all', false);
  selectEvent(hit.eventIndex, { scroll: true });
}

function positionChartTooltip(target: HTMLElement): void {
  const tooltip = document.getElementById('chart-tooltip')!;
  const event = session.events[Number(target.dataset.eventIndex)];
  if (!event?.usage) return;
  const usage = event.usage;
  tooltip.innerHTML = `<strong>Event ${event.index + 1}</strong><span>${formatTokens(usage.input)} input · ${formatTokens(usage.output)} output</span><span>${formatTokens(usage.cacheRead + usage.cacheWrite)} cache tokens</span>`;
  tooltip.hidden = false;
  const rect = target.getBoundingClientRect();
  const tooltipRect = tooltip.getBoundingClientRect();
  const left = Math.max(8, Math.min(window.innerWidth - tooltipRect.width - 8, rect.left + rect.width / 2 - tooltipRect.width / 2));
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${Math.max(8, rect.top - tooltipRect.height - 8)}px`;
}

function bindEvents(): void {
  document.getElementById('play-toggle')?.addEventListener('click', togglePlayback);
  document.getElementById('jump-start')?.addEventListener('click', () => { stopPlayback(); selectEvent(visibleIndices()[0] ?? 0, { scroll: true }); });
  document.getElementById('jump-end')?.addEventListener('click', () => { stopPlayback(); selectEvent(visibleIndices().at(-1) ?? session.events.length - 1, { scroll: true }); });
  document.getElementById('speed-toggle')?.addEventListener('click', (event) => {
    playbackSpeed = playbackSpeed === 1 ? 2 : playbackSpeed === 2 ? 4 : 1;
    (event.currentTarget as HTMLButtonElement).textContent = `${playbackSpeed}×`;
  });
  const range = document.getElementById('timeline-range') as HTMLInputElement;
  range?.addEventListener('pointerdown', stopPlayback);
  range?.addEventListener('input', () => {
    stopPlayback();
    const index = Number(range.value);
    if (eventElements.get(index)?.hidden) setFilter('all', false);
    selectEvent(index, { scroll: true, smooth: false });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((button) => {
    button.addEventListener('click', () => { stopPlayback(); setFilter(button.dataset.filter as Filter); });
  });
  document.getElementById('reset-filter')?.addEventListener('click', () => setFilter('all'));

  document.querySelectorAll<HTMLButtonElement>('.file-row').forEach((row) => {
    row.addEventListener('click', () => {
      const path = row.dataset.path;
      const toolEvent = session.events.find((event) => event.tools.some((tool) => tool.diffs.some((diff) => diff.path === path)));
      if (!toolEvent) return;
      setFilter('all', false);
      stopPlayback();
      selectEvent(toolEvent.index, { scroll: true });
      requestAnimationFrame(() => {
        const diff = [...document.querySelectorAll<HTMLElement>('.file-diff')].find((node) => node.dataset.path === path);
        diff?.classList.remove('diff-flash');
        void diff?.offsetWidth;
        diff?.classList.add('diff-flash');
      });
    });
  });

  document.querySelectorAll<HTMLElement>('.token-column, tbody tr[data-event-index]').forEach((target) => {
    target.addEventListener('click', () => {
      setFilter('all', false);
      selectEvent(Number(target.dataset.eventIndex), { scroll: true });
    });
    if (target.classList.contains('token-column')) {
      target.addEventListener('pointerenter', () => positionChartTooltip(target));
      target.addEventListener('focus', () => positionChartTooltip(target));
      target.addEventListener('pointerleave', () => { const tooltip = document.getElementById('chart-tooltip'); if (tooltip) tooltip.hidden = true; });
      target.addEventListener('blur', () => { const tooltip = document.getElementById('chart-tooltip'); if (tooltip) tooltip.hidden = true; });
    }
  });

  const searchInput = document.getElementById('search-input') as HTMLInputElement;
  searchInput.addEventListener('input', renderSearch);
  searchInput.addEventListener('focus', () => { if (searchInput.value.trim()) renderSearch(); });
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!searchHits.length) return;
      activeSearchHit = (activeSearchHit + (event.key === 'ArrowDown' ? 1 : -1) + searchHits.length) % searchHits.length;
      document.querySelectorAll('.search-result').forEach((result, index) => result.classList.toggle('active', index === activeSearchHit));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      chooseSearchHit(activeSearchHit);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeSearch();
      searchInput.blur();
    }
  });
  document.getElementById('search-results')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-result-index]');
    if (button) chooseSearchHit(Number(button.dataset.resultIndex));
  });
  const shortcuts = document.getElementById('shortcuts-dialog') as HTMLDialogElement;
  document.getElementById('help-button')?.addEventListener('click', () => shortcuts.showModal());
  document.getElementById('close-help')?.addEventListener('click', () => shortcuts.close());
  shortcuts.addEventListener('click', (event) => { if (event.target === shortcuts) shortcuts.close(); });

  document.getElementById('theme-toggle')?.addEventListener('click', (event) => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    (event.currentTarget as HTMLButtonElement).innerHTML = icon(next === 'light' ? 'moon' : 'sun', 16);
    try { localStorage.setItem('cc-replay-theme', next); } catch { /* optional storage */ }
  });

  bindPortableActions();
}

function showToast(message: string, isError = false): void {
  const toast = document.getElementById('toast');
  if (!toast) return;
  if (toastTimer) clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.toggle('toast-error', isError);
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, isError ? 7000 : 4500);
}

function mountSession(next: ReplaySession, preserveIndex = false): void {
  const previousIndex = currentIndex;
  stopPlayback();
  session = next;
  eventElements.clear();
  filter = 'all';
  searchHits = [];
  activeSearchHit = 0;
  document.title = `${session.title} · cc-replay`;
  if (dataNode) dataNode.textContent = JSON.stringify(session);
  render();
  bindEvents();
  setFilter('all', false);
  const nextIndex = preserveIndex ? Math.min(previousIndex, Math.max(0, session.events.length - 1)) : 0;
  selectEvent(nextIndex, { scroll: false });
  if (!preserveIndex) window.scrollTo({ top: 0, behavior: 'auto' });
}

async function openSessionFile(file: File): Promise<void> {
  if (file.size > 100 * 1024 * 1024) {
    showToast('That file is larger than 100 MB. Split or trim the JSONL before importing it.', true);
    return;
  }
  try {
    const text = await file.text();
    const next = parseJsonl(text, {
      redact: redactNextImport,
      redactPatterns: customRedactionPatterns,
    });
    mountSession(next);
    showToast(`${file.name} imported · ${next.stats.events} events · ${next.redaction.replacements} values scrubbed`);
  } catch (error) {
    showToast(error instanceof Error ? error.message : String(error), true);
  }
}

function exportStandaloneHtml(): void {
  try {
    const css = document.getElementById('replay-styles')?.textContent ?? '';
    const js = document.getElementById('replay-app')?.textContent ?? '';
    if (!css || !js) throw new Error('The current replay assets are unavailable.');
    const html = replayDocument(session, { css, js });
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const slug = session.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'session';
    link.href = url;
    link.download = `${slug}.html`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    showToast('Standalone HTML downloaded. It works offline and contains no remote assets.');
  } catch (error) {
    showToast(error instanceof Error ? error.message : String(error), true);
  }
}

function bindPortableActions(): void {
  const fileInput = document.getElementById('local-file') as HTMLInputElement;
  document.getElementById('open-log')?.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) void openSessionFile(file);
    fileInput.value = '';
  });
  document.getElementById('export-html')?.addEventListener('click', exportStandaloneHtml);

  const privacy = document.getElementById('privacy-dialog') as HTMLDialogElement;
  const checkbox = document.getElementById('browser-redact') as HTMLInputElement;
  const patterns = document.getElementById('custom-patterns') as HTMLTextAreaElement;
  document.getElementById('privacy-button')?.addEventListener('click', () => {
    checkbox.checked = redactNextImport;
    patterns.value = customRedactionPatterns.join('\n');
    privacy.showModal();
  });
  document.getElementById('close-privacy')?.addEventListener('click', () => privacy.close());
  privacy.addEventListener('click', (event) => { if (event.target === privacy) privacy.close(); });
  document.getElementById('save-privacy')?.addEventListener('click', () => {
    const nextPatterns = patterns.value.split('\n').map((line) => line.trim()).filter(Boolean);
    for (const pattern of nextPatterns) {
      try { new RegExp(pattern, 'gi'); }
      catch (error) {
        showToast(`Invalid regular expression "${pattern}": ${error instanceof Error ? error.message : String(error)}`, true);
        return;
      }
    }
    redactNextImport = checkbox.checked;
    customRedactionPatterns = [...new Set(nextPatterns)];
    privacy.close();
    showToast(redactNextImport ? 'Redaction enabled for the next import.' : 'Next import will keep raw paths and secrets. Export carefully.');
  });
}

function bindGlobalEvents(): void {
  let scrollFrame = 0;
  window.addEventListener('scroll', () => {
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      if (playing || performance.now() < suppressScrollSpyUntil) return;
      const indices = visibleIndices();
      if (!indices.length) return;
      let selected = indices[0];
      for (const index of indices) {
        const rect = eventElements.get(index)?.getBoundingClientRect();
        if (rect && rect.top <= 190) selected = index;
        else break;
      }
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 8) selected = indices.at(-1)!;
      if (selected !== currentIndex) updateTimeline(selected);
    });
  }, { passive: true });

  document.addEventListener('click', (event) => {
    if (!(event.target as HTMLElement).closest('.searchbox')) closeSearch();
  });

  document.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement;
    const typing = /INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable;
    const searchInput = document.getElementById('search-input') as HTMLInputElement | null;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      searchInput?.focus();
      searchInput?.select();
      return;
    }
    if (typing || target.closest('dialog')) return;
    const dialog = document.getElementById('shortcuts-dialog') as HTMLDialogElement | null;
    if (event.key === '/' && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      searchInput?.focus();
    } else if (event.key === '?' && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      dialog?.showModal();
    } else if (event.code === 'Space' && !target.closest('button, a, summary')) {
      event.preventDefault();
      togglePlayback();
    } else if (event.key === 'ArrowRight' && target.tagName !== 'INPUT') {
      event.preventDefault();
      stopPlayback();
      const next = nextVisibleIndex(1);
      if (next !== null) selectEvent(next, { scroll: true });
    } else if (event.key === 'ArrowLeft' && target.tagName !== 'INPUT') {
      event.preventDefault();
      stopPlayback();
      const previous = nextVisibleIndex(-1);
      if (previous !== null) selectEvent(previous, { scroll: true });
    }
  });

  let dragDepth = 0;
  const overlay = () => document.getElementById('drop-overlay');
  window.addEventListener('dragenter', (event) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    dragDepth += 1;
    const node = overlay();
    if (node) node.hidden = false;
  });
  window.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    }
  });
  window.addEventListener('dragleave', (event) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) { const node = overlay(); if (node) node.hidden = true; }
  });
  window.addEventListener('drop', (event) => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    dragDepth = 0;
    const node = overlay();
    if (node) node.hidden = true;
    const file = event.dataTransfer.files[0];
    if (file) void openSessionFile(file);
  });
}

try {
  const saved = localStorage.getItem('cc-replay-theme');
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
} catch { /* optional storage */ }
render();
bindEvents();
bindGlobalEvents();
setFilter('all', false);
const hashIndex = session.events.findIndex((event) => `#${event.id}` === location.hash);
selectEvent(hashIndex >= 0 ? hashIndex : 0, { scroll: hashIndex >= 0, smooth: false });
