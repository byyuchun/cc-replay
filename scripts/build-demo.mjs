import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { parseJsonl } from '../src/parser.ts';
import { renderStandaloneHtml } from '../src/render-node.ts';

const input = await readFile('examples/webhook-debug.jsonl', 'utf8');
const session = parseJsonl(input, { redact: true });
session.synthetic = true;
session.id = 'synthetic-webhook-demo';

if (session.events.length < 6 || session.stats.toolCalls < 5 || session.stats.toolErrors !== 1) {
  throw new Error('The synthetic demo does not contain the expected event, tool and error coverage.');
}

const html = await renderStandaloneHtml(session);
await mkdir('docs', { recursive: true });
await writeFile('docs/index.html', html);
console.log(`Built docs/index.html (${session.events.length} events, ${session.files.length} files, ${html.length} characters)`);
