import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  LocalTokenStats,
  ModelTokenBreakdown,
  MonitorConfig,
  ProviderSnapshot,
  QuotaBar,
} from '@agent-usage/shared-types';
import {
  addModelUsage,
  clampPercent,
  createEmptyDailyMap,
  fetchJsonWithTimeout,
  formatLocalDateKey,
  resolveMembershipStatus,
} from '../utils.js';

interface CodexWhamUsageResponse {
  plan_type?: string;
  rate_limit?: {
    allowed?: boolean;
    limit_reached?: boolean;
    primary_window?: {
      used_percent?: number;
      limit_window_seconds?: number;
      reset_after_seconds?: number;
      reset_at?: number;
    };
    secondary_window?: {
      used_percent?: number;
      limit_window_seconds?: number;
      reset_after_seconds?: number;
      reset_at?: number;
    };
  };
}

interface CodexLocalRateSnapshot {
  timestamp: string;
  planType?: string;
  primaryUsedPercent?: number;
  primaryResetAt?: string;
  primaryWindowMinutes?: number;
  secondaryUsedPercent?: number;
  secondaryResetAt?: string;
  secondaryWindowMinutes?: number;
}

function walkJsonlFiles(dir: string, cutoffMs: number, out: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkJsonlFiles(full, cutoffMs, out);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try {
        const st = fs.statSync(full);
        if (st.mtimeMs >= cutoffMs) out.push(full);
      } catch {
        // ignore
      }
    }
  }
}

function collectCodexLocalSessions(now: Date): {
  localStats: LocalTokenStats;
  latestRateSnapshot: CodexLocalRateSnapshot | null;
} {
  const sessDir = path.join(os.homedir(), '.codex', 'sessions');
  const dailyMap = createEmptyDailyMap(now);
  const modelMap = new Map<string, ModelTokenBreakdown>();
  const cutoffMs = now.getTime() - 8 * 86400000;

  const files: string[] = [];
  if (fs.existsSync(sessDir)) {
    walkJsonlFiles(sessDir, cutoffMs, files);
  }

  let totalInput = 0;
  let totalCacheRead = 0;
  let latestRateSnapshot: CodexLocalRateSnapshot | null = null;
  let latestRateTs = 0;

  for (const file of files) {
    let content = '';
    try {
      content = fs.readFileSync(file, 'utf-8');
    } catch {
      continue;
    }

    let currentModel = 'codex';
    let prevTotalInput = 0;
    let prevTotalCache = 0;
    let prevTotalOutput = 0;
    let prevTotalTokens = 0;

    const lines = content.split('\n');
    for (const line of lines) {
      if (!line) continue;
      if (line.includes('"turn_context"') || line.includes('"session_meta"')) {
        try {
          const obj = JSON.parse(line) as { payload?: { model?: string } };
          if (obj.payload?.model) currentModel = obj.payload.model;
        } catch {
          // ignore
        }
        continue;
      }
      if (!line.includes('"token_count"')) continue;

      try {
        const obj = JSON.parse(line) as {
          timestamp?: string;
          payload?: {
            type?: string;
            info?: {
              total_token_usage?: {
                input_tokens?: number;
                cached_input_tokens?: number;
                output_tokens?: number;
                total_tokens?: number;
              };
            };
            rate_limits?: {
              plan_type?: string;
              primary?: { used_percent?: number; window_minutes?: number; resets_at?: number };
              secondary?: { used_percent?: number; window_minutes?: number; resets_at?: number };
            };
          };
        };
        if (obj.payload?.type !== 'token_count') continue;

        const ts = obj.timestamp ? new Date(obj.timestamp) : now;
        const tsMs = Number.isNaN(ts.getTime()) ? now.getTime() : ts.getTime();

        const totUsage = obj.payload.info?.total_token_usage;
        if (totUsage) {
          const curInp = Number(totUsage.input_tokens || 0);
          const curCache = Number(totUsage.cached_input_tokens || 0);
          const curOut = Number(totUsage.output_tokens || 0);
          const curTot = Number(totUsage.total_tokens || curInp + curOut);

          const dInp = curInp >= prevTotalInput ? curInp - prevTotalInput : curInp;
          const dCache = curCache >= prevTotalCache ? curCache - prevTotalCache : curCache;
          const dOut = curOut >= prevTotalOutput ? curOut - prevTotalOutput : curOut;
          const dTot = curTot >= prevTotalTokens ? curTot - prevTotalTokens : curTot;

          prevTotalInput = curInp;
          prevTotalCache = curCache;
          prevTotalOutput = curOut;
          prevTotalTokens = curTot;

          if (dTot > 0) {
            const dateKey = formatLocalDateKey(new Date(tsMs));
            const bucket = dailyMap.get(dateKey);
            if (bucket) {
              bucket.inputTokens += dInp;
              bucket.cacheReadTokens += dCache;
              bucket.outputTokens += dOut;
              bucket.totalTokens += dTot;
              bucket.requestCount = (bucket.requestCount ?? 0) + 1;
              totalInput += dInp;
              totalCacheRead += dCache;
              addModelUsage(modelMap, currentModel, dInp, dOut, dCache, dTot, 1);
            }
          }
        }

        const rl = obj.payload.rate_limits;
        if (rl && tsMs >= latestRateTs) {
          latestRateTs = tsMs;
          latestRateSnapshot = {
            timestamp: new Date(tsMs).toISOString(),
            planType: rl.plan_type,
            primaryUsedPercent: rl.primary?.used_percent,
            primaryWindowMinutes: rl.primary?.window_minutes,
            primaryResetAt: rl.primary?.resets_at
              ? new Date(rl.primary.resets_at * 1000).toISOString()
              : undefined,
            secondaryUsedPercent: rl.secondary?.used_percent,
            secondaryWindowMinutes: rl.secondary?.window_minutes,
            secondaryResetAt: rl.secondary?.resets_at
              ? new Date(rl.secondary.resets_at * 1000).toISOString()
              : undefined,
          };
        }
      } catch {
        // Skip malformed lines
      }
    }
  }

  const daily7d = Array.from(dailyMap.values());
  const todayPoint = daily7d[daily7d.length - 1];
  const weekTokens = daily7d.reduce((acc, p) => acc + p.totalTokens, 0);
  const weekRequests = daily7d.reduce((acc, p) => acc + (p.requestCount ?? 0), 0);
  const topModels = Array.from(modelMap.values())
    .sort((a, b) => b.totalTokens - a.totalTokens)
    .slice(0, 6);

  return {
    localStats: {
      todayTokens: todayPoint?.totalTokens ?? 0,
      weekTokens,
      todayRequests: todayPoint?.requestCount ?? 0,
      weekRequests,
      cacheHitRatePercent:
        totalInput > 0 ? clampPercent((totalCacheRead / totalInput) * 100) : undefined,
      daily7d,
      topModels,
      metricKind: 'tokens',
    },
    latestRateSnapshot,
  };
}

function formatPlanLabel(planType?: string): string | undefined {
  if (!planType) return undefined;
  return planType.charAt(0).toUpperCase() + planType.slice(1);
}

export async function collectCodex(config: MonitorConfig): Promise<ProviderSnapshot> {
  const now = new Date();
  const { localStats, latestRateSnapshot } = collectCodexLocalSessions(now);

  const authPath = path.join(os.homedir(), '.codex', 'auth.json');
  let liveData: CodexWhamUsageResponse | null = null;
  let liveError: string | undefined;

  if (fs.existsSync(authPath)) {
    try {
      const auth = JSON.parse(fs.readFileSync(authPath, 'utf-8')) as {
        tokens?: { access_token?: string; account_id?: string };
      };
      const accessToken = auth.tokens?.access_token;
      const accountId = auth.tokens?.account_id;
      if (accessToken) {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
          'User-Agent': 'codex-cli/0.1',
        };
        if (accountId) headers['ChatGPT-Account-Id'] = accountId;

        const res = await fetchJsonWithTimeout<CodexWhamUsageResponse>(
          'https://chatgpt.com/backend-api/wham/usage',
          { method: 'GET', headers },
          8000
        );
        if (res.ok && res.data) {
          liveData = res.data;
        } else {
          liveError = `云端拉取失败 (HTTP ${res.status || 'network'})`;
        }
      }
    } catch (err) {
      liveError = err instanceof Error ? err.message : String(err);
    }
  } else {
    liveError = '未检测到 ~/.codex/auth.json';
  }

  const quotaBars: QuotaBar[] = [];
  let quotaSource: ProviderSnapshot['quotaSource'] = 'none';
  let planType: string | undefined;
  let statusNote: string | undefined;

  if (liveData?.rate_limit) {
    quotaSource = 'live-api';
    planType = liveData.plan_type;
    const p = liveData.rate_limit.primary_window;
    const s = liveData.rate_limit.secondary_window;

    if (p && typeof p.used_percent === 'number') {
      const used = clampPercent(p.used_percent);
      const hrs = Math.round((p.limit_window_seconds ?? 18000) / 3600);
      quotaBars.push({
        id: 'codex-5h',
        label: `${hrs}h 窗口`,
        usedPercent: used,
        remainingPercent: clampPercent(100 - used),
        valueText: `${used}%`,
        resetAt: p.reset_at ? new Date(p.reset_at * 1000).toISOString() : undefined,
        windowLabel: `${hrs}h`,
      });
    }
    if (s && typeof s.used_percent === 'number') {
      const used = clampPercent(s.used_percent);
      const days = Math.round((s.limit_window_seconds ?? 604800) / 86400);
      quotaBars.push({
        id: 'codex-7d',
        label: `${days}d 窗口`,
        usedPercent: used,
        remainingPercent: clampPercent(100 - used),
        valueText: `${used}%`,
        resetAt: s.reset_at ? new Date(s.reset_at * 1000).toISOString() : undefined,
        windowLabel: `${days}d`,
      });
    }
  } else if (latestRateSnapshot) {
    quotaSource = 'local-snapshot';
    planType = latestRateSnapshot.planType;
    statusNote = liveError ? `${liveError}，已回退本地会话快照` : '使用本地会话快照';

    if (typeof latestRateSnapshot.primaryUsedPercent === 'number') {
      const used = clampPercent(latestRateSnapshot.primaryUsedPercent);
      quotaBars.push({
        id: 'codex-5h',
        label: '5h 窗口',
        usedPercent: used,
        remainingPercent: clampPercent(100 - used),
        valueText: `${used}%`,
        resetAt: latestRateSnapshot.primaryResetAt,
        windowLabel: '5h',
      });
    }
    if (typeof latestRateSnapshot.secondaryUsedPercent === 'number') {
      const used = clampPercent(latestRateSnapshot.secondaryUsedPercent);
      quotaBars.push({
        id: 'codex-7d',
        label: '7d 窗口',
        usedPercent: used,
        remainingPercent: clampPercent(100 - used),
        valueText: `${used}%`,
        resetAt: latestRateSnapshot.secondaryResetAt,
        windowLabel: '7d',
      });
    }
  } else {
    statusNote = liveError || '未找到 Codex 配额信息';
  }

  const headlineUsedPercent =
    quotaBars.length > 0 ? Math.max(...quotaBars.map((b) => b.usedPercent)) : undefined;

  const membership = resolveMembershipStatus(
    {
      planName: formatPlanLabel(planType),
    },
    config.providers.codex.membership,
    now
  );

  return {
    id: 'codex',
    displayName: 'Codex',
    status: quotaSource === 'live-api' ? 'ok' : quotaSource === 'local-snapshot' ? 'degraded' : 'partial',
    statusNote,
    headlineUsedPercent,
    preferRemainingDisplay: false,
    quotaSource,
    quotaBars,
    membership,
    localStats,
    updatedAt: now.toISOString(),
  };
}
