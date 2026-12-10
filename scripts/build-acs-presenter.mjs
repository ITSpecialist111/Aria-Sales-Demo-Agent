import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(rootDir, 'artifacts');

await mkdir(outDir, { recursive: true });

await build({
  configFile: false,
  root: rootDir,
  logLevel: 'warn',
  build: {
    outDir,
    emptyOutDir: false,
    sourcemap: false,
    minify: true,
    lib: {
      entry: path.join(rootDir, 'integrations', 'rtbot', 'acsPresenterEntry.ts'),
      name: 'AriaAcsPresenter',
      formats: ['iife'],
      fileName: () => 'acs-calling-bundle.js',
    },
  },
});

console.log('BUILT_ACS_PRESENTER_BUNDLE:', path.join(outDir, 'acs-calling-bundle.js'));
