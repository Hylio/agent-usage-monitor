import type {
  ProviderId,
  ProviderSnapshot,
  UsageDashboardPayload,
} from '@agent-usage/shared-types';
import { loadConfig, saveConfigPatch, toPublicConfig, type ConfigUpdatePatch } from './config.js';
import { collectAntigravity } from './providers/antigravity.js';
import { collectCodex } from './providers/codex.js';
import { collectCursor } from './providers/cursor.js';

export { loadConfig, saveConfigPatch, toPublicConfig, type ConfigUpdatePatch } from './config.js';
export { collectAntigravity } from './providers/antigravity.js';
export { collectCodex } from './providers/codex.js';
export { collectCursor } from './providers/cursor.js';

const ALL_PROVIDERS: ProviderId[] = ['antigravity', 'codex', 'cursor'];

export async function collectUsage(
  targetProviders: ProviderId[] = ALL_PROVIDERS
): Promise<UsageDashboardPayload> {
  const config = loadConfig();
  const tasks = targetProviders.map(async (id): Promise<ProviderSnapshot> => {
    try {
      if (id === 'antigravity') return await collectAntigravity(config);
      if (id === 'codex') return await collectCodex(config);
      return await collectCursor(config);
    } catch (err) {
      return {
        id,
        displayName: id === 'antigravity' ? 'Antigravity' : id === 'codex' ? 'Codex' : 'Cursor',
        status: 'error',
        statusNote: err instanceof Error ? err.message : String(err),
        quotaSource: 'none',
        quotaBars: [],
        membership: { source: 'none' },
        localStats: {
          todayTokens: 0,
          weekTokens: 0,
          todayRequests: 0,
          weekRequests: 0,
          daily7d: [],
          topModels: [],
          metricKind: id === 'cursor' ? 'requests' : 'tokens',
        },
        updatedAt: new Date().toISOString(),
      };
    }
  });

  const providers = await Promise.all(tasks);
  return {
    generatedAt: new Date().toISOString(),
    providers,
    config: toPublicConfig(config),
  };
}
