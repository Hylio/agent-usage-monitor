import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const pluginDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-usage-monitor');

fs.mkdirSync(path.join(pluginDir, 'dist'), { recursive: true });
fs.mkdirSync(path.join(pluginDir, 'assets'), { recursive: true });

const copies = [
  ['packages/mcp-server/plugin-template/plugin.json', 'plugin.json'],
  ['packages/mcp-server/plugin-template/mcp_config.json', 'mcp_config.json'],
  ['packages/mcp-server/plugin-template/assets/logo.svg', 'assets/logo.svg'],
  ['packages/mcp-server/dist/server.mjs', 'dist/server.mjs'],
  ['packages/mcp-server/dist/app.html', 'dist/app.html'],
];

for (const [srcRel, dstRel] of copies) {
  fs.copyFileSync(path.join(repoRoot, srcRel), path.join(pluginDir, dstRel));
}

console.log(`Deployed agy-usage-monitor plugin to ${pluginDir}`);
