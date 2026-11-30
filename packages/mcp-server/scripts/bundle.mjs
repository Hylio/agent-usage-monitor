import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const mcpPkgRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(mcpPkgRoot, '../..');

const outDir = path.join(mcpPkgRoot, 'dist');
fs.mkdirSync(outDir, { recursive: true });

// 1. Bundle MCP server into a single self-contained ESM file
await esbuild.build({
  entryPoints: [path.join(mcpPkgRoot, 'src', 'index.ts')],
  outfile: path.join(outDir, 'server.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  external: ['node:sqlite'],
  banner: {
    js: `import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);`,
  },
});

// 2. Bundle shared collector CLI into a single self-contained ESM file for the C# Tray App
const collectorOutDir = path.join(repoRoot, 'packages', 'collector', 'dist');
fs.mkdirSync(collectorOutDir, { recursive: true });
await esbuild.build({
  entryPoints: [path.join(repoRoot, 'packages', 'collector', 'src', 'cli.ts')],
  outfile: path.join(collectorOutDir, 'collector-cli.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  external: ['node:sqlite'],
});

// 3. Copy single-file MCP App HTML if already built
const builtHtml = path.join(repoRoot, 'packages', 'ui', 'dist-mcp', 'index.html');
if (fs.existsSync(builtHtml)) {
  fs.copyFileSync(builtHtml, path.join(outDir, 'app.html'));
  console.log('Copied app.html to packages/mcp-server/dist/app.html');
} else {
  console.warn('Warning: packages/ui/dist-mcp/index.html not found yet');
}

console.log('Bundled server.mjs and collector-cli.mjs successfully.');
