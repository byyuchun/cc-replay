import type { ReplayEvent, ReplaySession, ToolCall } from './types.js';
import { escapeHtml, formatCost, formatDate, formatDuration, formatTokens, truncate } from './format.js';
import { renderMarkdown } from './markdown.js';

const dataNode = document.getElementById('session-data');
if (!dataNode?.textContent) throw new Error('Missing embedded replay data.');
const session = JSON.parse(dataNode.textContent) as ReplaySession;
document.title = `${session.title} · cc-replay`;

function renderTool(tool: ToolCall): string {
  const input = escapeHtml(truncate(JSON.stringify(tool.input, null, 2), 8000));
  const output = tool.output
    ? `<details class="tool-output"><summary>Output <span>${formatTokens(tool.output.length / 4)} tokens est.</span></summary><pre>${escapeHtml(truncate(tool.output))}</pre></details>`
    : '<div class="tool-pending">Waiting for result…</div>';
  const diffs = tool.diffs.map((diff) => `
    <div class="file-diff">
      <div class="diff-head"><span>${escapeHtml(diff.path)}</span><span class="diff-counts"><b>+${diff.additions}</b> <i>−${diff.deletions}</i></span></div>
      <pre><code>${escapeHtml(diff.patch)}</code></pre>
    </div>`).join('');

  return `<article class="tool-card ${tool.status === 'error' ? 'tool-error' : ''}">
    <div class="tool-head">
      <span class="tool-glyph">${tool.name === 'Bash' || tool.name === 'shell' ? '›_' : tool.diffs.length ? '±' : '◇'}</span>
      <strong>${escapeHtml(tool.name)}</strong>
      <span class="tool-summary">${escapeHtml(tool.summary)}</span>
      <span class="tool-status ${tool.status}">${tool.status === 'completed' ? 'done' : tool.status}</span>
    </div>
    ${diffs}
    ${output}
    <details class="tool-input"><summary>Input</summary><pre>${input}</pre></details>
  </article>`;
}

function renderEvent(event: ReplayEvent): string {
  const actorLabel = event.actor === 'user' ? 'Prompt' : event.actor === 'assistant' ? (event.model ?? 'Agent') : 'System';
  const thinking = event.thinking ? `<details class="thinking"><summary><span class="thinking-spark">✦</span> Thought process</summary><div>${renderMarkdown(event.thinking)}</div></details>` : '';
  const text = event.text ? `<div class="message-body markdown">${renderMarkdown(event.text)}</div>` : '';
  const tools = event.tools.map(renderTool).join('');
  return `<article class="event event-${event.actor}" id="${event.id}" data-event-index="${event.index}">
    <div class="event-rail"><span class="event-dot"></span><time>${escapeHtml(event.timestamp?.slice(11, 19) ?? '')}</time></div>
    <div class="event-content">
      <div class="event-label">${escapeHtml(actorLabel)}${event.sidechain ? '<span class="subagent-badge">subagent</span>' : ''}</div>
      ${text}${thinking}${tools}
    </div>
  </article>`;
}

function renderStat(label: string, value: string, hint = ''): string {
  return `<div class="stat"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong>${hint ? `<small>${escapeHtml(hint)}</small>` : ''}</div>`;
}

function render(): void {
  const root = document.getElementById('app')!;
  const stats = session.stats;
  const files = session.files.map((file) => `<button class="file-row" data-path="${escapeHtml(file.path)}">
    <span class="file-path">${escapeHtml(file.path)}</span>
    <span class="file-nums">${file.additions ? `<b>+${file.additions}</b>` : ''}${file.deletions ? `<i>−${file.deletions}</i>` : ''}</span>
  </button>`).join('');

  root.innerHTML = `<div class="app-shell">
    <header class="topbar">
      <a class="brand" href="#" aria-label="cc-replay home"><span class="brand-mark">›</span><span>cc-replay</span></a>
      <span class="source-badge">${escapeHtml(session.sourceLabel)}</span>
      <div class="session-heading"><h1>${escapeHtml(session.title)}</h1><p>${escapeHtml(formatDate(session.createdAt))}${session.gitBranch ? ` · <span class="branch">${escapeHtml(session.gitBranch)}</span>` : ''}</p></div>
      <div class="top-actions"><span class="privacy-badge" title="${session.redaction.enabled ? `${session.redaction.replacements} values scrubbed` : 'Redaction disabled'}">${session.redaction.enabled ? '◉ Private export' : '○ Unredacted'}</span><button id="theme-toggle" class="icon-button" aria-label="Toggle color theme">◐</button></div>
    </header>
    <main class="workspace">
      <section class="transcript-column" aria-label="Session transcript">
        <div class="transcript-heading"><span>${stats.events} events</span><span>${stats.toolCalls} tool calls</span><span>${formatDuration(stats.durationMs)}</span></div>
        <div id="replay-feed">${session.events.map(renderEvent).join('')}</div>
      </section>
      <aside class="insights" aria-label="Session insights">
        <section class="panel cost-panel"><div class="panel-title">Estimated cost</div><div class="cost-value">${formatCost(stats.estimatedCostUsd, stats.costComplete)}</div><p>${stats.costComplete ? 'Based on public list prices' : 'Some model prices are unavailable'}</p></section>
        <section class="panel"><div class="panel-title">Token usage</div><div class="stat-grid">
          ${renderStat('Total', formatTokens(stats.totalTokens))}
          ${renderStat('Input', formatTokens(stats.inputTokens))}
          ${renderStat('Output', formatTokens(stats.outputTokens))}
          ${renderStat('Cache read', formatTokens(stats.cacheReadTokens))}
        </div></section>
        <section class="panel files-panel"><div class="panel-title">File activity <span>${stats.filesChanged} changed</span></div>${files || '<p class="empty-note">No file edits detected.</p>'}</section>
        ${session.warnings.length ? `<section class="panel warnings"><div class="panel-title">Import warnings</div>${session.warnings.map((warning) => `<p>${escapeHtml(warning)}</p>`).join('')}</section>` : ''}
      </aside>
    </main>
    <footer class="statusbar"><span>Standalone HTML · no network requests</span><span>${session.models.map(escapeHtml).join(', ')}</span></footer>
  </div>`;

  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const current = document.documentElement.dataset.theme;
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('cc-replay-theme', next); } catch { /* storage is optional */ }
  });
  document.querySelectorAll<HTMLElement>('.file-row').forEach((row) => {
    row.addEventListener('click', () => {
      const path = row.dataset.path;
      const tool = session.events.flatMap((event) => event.tools).find((item) => item.diffs.some((diff) => diff.path === path));
      const event = session.events.find((item) => item.tools.includes(tool!));
      if (event) document.getElementById(event.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  });
}

try {
  const saved = localStorage.getItem('cc-replay-theme');
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
} catch { /* storage is optional */ }
render();
