import * as esbuild from 'esbuild';
import { mkdirSync } from 'node:fs';

mkdirSync('dist-electron', { recursive: true });

await Promise.all([
  esbuild.build({
    entryPoints: ['electron/main.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: 'dist-electron/main.js',
    external: ['electron', 'electron-updater'],
    sourcemap: true,
  }),
  esbuild.build({
    entryPoints: ['electron/preload.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: 'dist-electron/preload.js',
    external: ['electron'],
    sourcemap: true,
  }),
]);

console.log('[build-electron] Built dist-electron/main.js & preload.js');
