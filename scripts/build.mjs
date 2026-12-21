import { build } from 'esbuild';
import { chmod, copyFile, mkdir } from 'node:fs/promises';

await mkdir('dist', { recursive: true });

await build({
  entryPoints: ['src/cli.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile: 'dist/cli.js',
  banner: { js: '#!/usr/bin/env node' },
  legalComments: 'none',
});

await build({
  entryPoints: ['src/app.ts'],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: ['es2020'],
  outfile: 'dist/app.js',
  minify: true,
  legalComments: 'none',
});

await copyFile('src/styles.css', 'dist/styles.css');
await chmod('dist/cli.js', 0o755);
console.log('Built dist/cli.js, dist/app.js and dist/styles.css');
