import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import * as esbuild from 'esbuild';
import { mkdirSync } from 'node:fs';

mkdirSync('dist-electron', { recursive: true });

async function buildElectron() {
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
}

const server = await createServer({ configFile: 'vite.config.ts' });
await server.listen();
await buildElectron();

const electronCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const child = spawn(electronCmd, ['electron', '.'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_DEV_SERVER_URL: 'http://localhost:5173',
  },
});

child.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
