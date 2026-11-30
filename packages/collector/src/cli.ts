import readline from 'node:readline';
import type { ProviderId } from '@agent-usage/shared-types';
import { collectUsage, loadConfig, saveConfigPatch, toPublicConfig, type ConfigUpdatePatch } from './index.js';

function parseProvidersArg(args: string[]): ProviderId[] {
  const idx = args.indexOf('--providers');
  if (idx === -1 || !args[idx + 1]) return ['antigravity', 'codex', 'cursor'];
  const valid = new Set<ProviderId>(['antigravity', 'codex', 'cursor']);
  const list = args[idx + 1]
    .split(',')
    .map((s) => s.trim() as ProviderId)
    .filter((s) => valid.has(s));
  return list.length > 0 ? list : ['antigravity', 'codex', 'cursor'];
}

async function readAllStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString('utf-8');
}

async function runStdioServer(): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let id: string | number | null = null;
    try {
      const req = JSON.parse(trimmed) as {
        id?: string | number;
        method: string;
        params?: Record<string, unknown>;
      };
      id = req.id ?? null;

      if (req.method === 'collect') {
        const providers = Array.isArray(req.params?.providers)
          ? (req.params.providers as ProviderId[])
          : undefined;
        const result = await collectUsage(providers);
        process.stdout.write(JSON.stringify({ id, ok: true, result }) + '\n');
      } else if (req.method === 'getConfig') {
        const result = toPublicConfig(loadConfig());
        process.stdout.write(JSON.stringify({ id, ok: true, result }) + '\n');
      } else if (req.method === 'saveConfig') {
        const updated = saveConfigPatch((req.params ?? {}) as ConfigUpdatePatch);
        const result = toPublicConfig(updated);
        process.stdout.write(JSON.stringify({ id, ok: true, result }) + '\n');
      } else {
        process.stdout.write(JSON.stringify({ id, ok: false, error: `Unknown method: ${req.method}` }) + '\n');
      }
    } catch (err) {
      process.stdout.write(
        JSON.stringify({
          id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }) + '\n'
      );
    }
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--stdio')) {
    await runStdioServer();
    return;
  }
  if (args.includes('--get-config')) {
    process.stdout.write(JSON.stringify(toPublicConfig(loadConfig()), null, 2) + '\n');
    return;
  }
  if (args.includes('--save-config')) {
    const raw = await readAllStdin();
    const patch = JSON.parse(raw) as ConfigUpdatePatch;
    const updated = saveConfigPatch(patch);
    process.stdout.write(JSON.stringify(toPublicConfig(updated), null, 2) + '\n');
    return;
  }
  const providers = parseProvidersArg(args);
  const payload = await collectUsage(providers);
  process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
}

main().catch((err) => {
  process.stderr.write(String(err) + '\n');
  process.exit(1);
});
