import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  MonitorConfig,
  ProviderId,
  PublicMonitorConfig,
  ModelQuotaItem,
} from '@agent-usage/shared-types';

const APP_DIR_NAME = 'AgentUsageMonitor';

export function getAppDataDir(): string {
  const base =
    process.env.APPDATA ||
    (process.platform === 'win32'
      ? path.join(os.homedir(), 'AppData', 'Roaming')
      : path.join(os.homedir(), '.config'));
  return path.join(base, APP_DIR_NAME);
}

export function getConfigPath(): string {
  return path.join(getAppDataDir(), 'config.json');
}

export function getCacheDir(): string {
  return path.join(getAppDataDir(), 'cache');
}

export function getDefaultConfig(): MonitorConfig {
  return {
    refreshIntervalMinutes: 5,
    warningThresholdPercent: 70,
    criticalThresholdPercent: 90,
    providers: {
      antigravity: { membership: {} },
      codex: { membership: {} },
      cursor: { membership: {} },
    },
  };
}

export function loadConfig(): MonitorConfig {
  const defaults = getDefaultConfig();
  const cfgPath = getConfigPath();
  if (!fs.existsSync(cfgPath)) return defaults;
  try {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as Partial<MonitorConfig>;
    return {
      refreshIntervalMinutes:
        typeof raw.refreshIntervalMinutes === 'number' && raw.refreshIntervalMinutes >= 1
          ? raw.refreshIntervalMinutes
          : defaults.refreshIntervalMinutes,
      warningThresholdPercent:
        typeof raw.warningThresholdPercent === 'number'
          ? raw.warningThresholdPercent
          : defaults.warningThresholdPercent,
      criticalThresholdPercent:
        typeof raw.criticalThresholdPercent === 'number'
          ? raw.criticalThresholdPercent
          : defaults.criticalThresholdPercent,
      providers: {
        antigravity: { ...defaults.providers.antigravity, ...raw.providers?.antigravity },
        codex: { ...defaults.providers.codex, ...raw.providers?.codex },
        cursor: { ...defaults.providers.cursor, ...raw.providers?.cursor },
      },
    };
  } catch {
    return defaults;
  }
}

export interface ConfigUpdatePatch {
  refreshIntervalMinutes?: number;
  warningThresholdPercent?: number;
  criticalThresholdPercent?: number;
  providers?: Partial<
    Record<
      ProviderId,
      {
        membership?: {
          expiresAt?: string;
          renewalCycle?: 'monthly' | 'yearly' | 'one-time';
          planLabel?: string;
        };
        /** Set to non-empty string to update, empty string "" to clear, undefined to keep unchanged */
        sessionCookie?: string;
      }
    >
  >;
}

export function saveConfigPatch(patch: ConfigUpdatePatch): MonitorConfig {
  const current = loadConfig();
  if (typeof patch.refreshIntervalMinutes === 'number' && patch.refreshIntervalMinutes >= 1) {
    current.refreshIntervalMinutes = Math.min(60, Math.round(patch.refreshIntervalMinutes));
  }
  if (typeof patch.warningThresholdPercent === 'number') {
    current.warningThresholdPercent = Math.max(10, Math.min(99, patch.warningThresholdPercent));
  }
  if (typeof patch.criticalThresholdPercent === 'number') {
    current.criticalThresholdPercent = Math.max(20, Math.min(100, patch.criticalThresholdPercent));
  }
  if (patch.providers) {
    for (const id of ['antigravity', 'codex', 'cursor'] as ProviderId[]) {
      const p = patch.providers[id];
      if (!p) continue;
      if (p.membership) {
        current.providers[id].membership = {
          ...current.providers[id].membership,
          ...p.membership,
        };
      }
      if (p.sessionCookie !== undefined) {
        const trimmed = p.sessionCookie.trim();
        current.providers[id].sessionCookie = trimmed ? trimmed : undefined;
      }
    }
  }
  const dir = getAppDataDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(getConfigPath(), JSON.stringify(current, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });
  return current;
}

export function toPublicConfig(cfg: MonitorConfig): PublicMonitorConfig {
  return {
    refreshIntervalMinutes: cfg.refreshIntervalMinutes,
    warningThresholdPercent: cfg.warningThresholdPercent,
    criticalThresholdPercent: cfg.criticalThresholdPercent,
    providers: {
      antigravity: {
        membership: cfg.providers.antigravity.membership,
        hasSessionCookie: Boolean(cfg.providers.antigravity.sessionCookie),
      },
      codex: {
        membership: cfg.providers.codex.membership,
        hasSessionCookie: Boolean(cfg.providers.codex.sessionCookie),
      },
      cursor: {
        membership: cfg.providers.cursor.membership,
        hasSessionCookie: Boolean(cfg.providers.cursor.sessionCookie),
      },
    },
  };
}

export interface AntigravityQuotaCache {
  updatedAt: string;
  planName?: string;
  tierName?: string;
  models: ModelQuotaItem[];
}

export function writeAntigravityQuotaCache(cache: AntigravityQuotaCache): void {
  try {
    const dir = getCacheDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'antigravity-quota.json'),
      JSON.stringify(cache, null, 2),
      'utf-8'
    );
  } catch {
    // Non-fatal cache write error
  }
}

export function readAntigravityQuotaCache(): AntigravityQuotaCache | null {
  const file = path.join(getCacheDir(), 'antigravity-quota.json');
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as AntigravityQuotaCache;
  } catch {
    return null;
  }
}
