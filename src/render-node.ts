import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { replayDocument } from './template.js';
import type { ReplaySession } from './types.js';

const moduleDirectory = dirname(fileURLToPath(import.meta.url));
const assetDirectory = moduleDirectory.endsWith('/dist') ? moduleDirectory : resolve(moduleDirectory, '../dist');

export async function renderStandaloneHtml(session: ReplaySession): Promise<string> {
  const [css, js] = await Promise.all([
    readFile(resolve(assetDirectory, 'styles.css'), 'utf8'),
    readFile(resolve(assetDirectory, 'app.js'), 'utf8'),
  ]);
  return replayDocument(session, { css, js });
}
