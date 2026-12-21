import type { ReplaySession } from './types.js';

export interface DocumentAssets {
  css: string;
  js: string;
}

function safeJson(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

export function replayDocument(session: ReplaySession, assets: DocumentAssets): string {
  const html = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark light">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
  <meta name="description" content="An offline, shareable replay of an AI coding session.">
  <title>cc-replay</title>
  <style id="replay-styles">__CSS__</style>
</head>
<body>
  <a class="skip-link" href="#replay-feed">Skip to transcript</a>
  <div id="app"><div class="boot-screen"><span class="boot-mark">&gt;_</span><span>Loading replay…</span></div></div>
  <noscript>This replay needs JavaScript to render its local transcript. No data leaves your browser.</noscript>
  <script id="session-data" type="application/json">__SESSION_JSON__</script>
  <script id="replay-app">__JS__</script>
</body>
</html>`;

  return html
    .replace('__CSS__', () => assets.css.replaceAll('</style', '<\\/style'))
    .replace('__SESSION_JSON__', () => safeJson(session))
    .replace('__JS__', () => assets.js.replaceAll('</script', '<\\/script'));
}
