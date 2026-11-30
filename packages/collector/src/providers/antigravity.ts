import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  LocalTokenStats,
  ModelQuotaItem,
  ModelTokenBreakdown,
  MonitorConfig,
  ProviderSnapshot,
  QuotaBar,
} from '@agent-usage/shared-types';
import {
  readAntigravityQuotaCache,
  writeAntigravityQuotaCache,
  type AntigravityQuotaCache,
} from '../config.js';
import {
  addModelUsage,
  clampPercent,
  createEmptyDailyMap,
  fetchJsonWithTimeout,
  formatLocalDateKey,
  resolveMembershipStatus,
} from '../utils.js';

interface AgyUserStatusResponse {
  userStatus?: {
    planStatus?: {
      planInfo?: {
        planName?: string;
        teamsTier?: string;
      };
    };
    userTier?: {
      name?: string;
      id?: string;
    };
    cascadeModelConfigData?: {
      clientModelConfigs?: Array<{
        label?: string;
        quotaInfo?: {
          remainingFraction?: number;
          resetTime?: string;
        };
      }>;
    };
  };
}

function collectAntigravityLocalTokens(now: Date): LocalTokenStats {
  const brainDir = path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
  const dailyMap = createEmptyDailyMap(now);
  const modelMap = new Map<string, ModelTokenBreakdown>();
  const cutoffMs = now.getTime() - 8 * 86400000;

  let totalInput = 0;
  let totalCacheRead = 0;

  if (fs.existsSync(brainDir)) {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(brainDir, { withFileTypes: true });
    } catch {
      entries = [];
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const logPath = path.join(brainDir, entry.name, '.system_generated', 'logs', 'transcript.jsonl');
      let stat: fs.Stats;
      try {
        stat = fs.statSync(logPath);
      } catch {
        continue;
      }
      if (stat.mtimeMs < cutoffMs) continue;

      let content = '';
      try {
        content = fs.readFileSync(logPath, 'utf-8');
      } catch {
        continue;
      }

      const lines = content.split('\n');
      for (const line of lines) {
        if (!line || !line.includes('"PLANNER_RESPONSE"')) continue;
        try {
          const obj = JSON.parse(line) as {
            type?: string;
            created_at?: string;
            model?: string;
            input_tokens?: number;
            cache_read_tokens?: number;
            output_tokens?: number;
          };
          if (obj.type !== 'PLANNER_RESPONSE') continue;
          const ts = obj.created_at ? new Date(obj.created_at) : new Date(stat.mtimeMs);
          if (Number.isNaN(ts.getTime())) continue;
          const dateKey = formatLocalDateKey(ts);
          const bucket = dailyMap.get(dateKey);
          if (!bucket) continue;

          const inp = Number(obj.input_tokens || 0);
          const cache = Number(obj.cache_read_tokens || 0);
          const out = Number(obj.output_tokens || 0);
          const tot = inp + out;

          bucket.inputTokens += inp;
          bucket.cacheReadTokens += cache;
          bucket.outputTokens += out;
          bucket.totalTokens += tot;
          bucket.requestCount = (bucket.requestCount ?? 0) + 1;

          totalInput += inp;
          totalCacheRead += cache;
          addModelUsage(modelMap, obj.model || 'gemini', inp, out, cache, tot, 1);
        } catch {
          // Skip malformed lines
        }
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

  const cacheHitRatePercent =
    totalInput > 0 ? clampPercent((totalCacheRead / totalInput) * 100) : undefined;

  return {
    todayTokens: todayPoint?.totalTokens ?? 0,
    weekTokens,
    todayRequests: todayPoint?.requestCount ?? 0,
    weekRequests,
    cacheHitRatePercent,
    daily7d,
    topModels,
    metricKind: 'tokens',
  };
}

async function fetchLiveAntigravityQuota(): Promise<AntigravityQuotaCache | null> {
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  if (!csrf || !addr) return null;

  const url = `http://${addr}/exa.language_server_pb.LanguageServerService/GetUserStatus`;
  const res = await fetchJsonWithTimeout<AgyUserStatusResponse>(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-codeium-csrf-token': csrf,
      },
      body: '{}',
    },
    5000
  );

  if (!res.ok || !res.data?.userStatus) return null;

  const us = res.data.userStatus;
  const configs = us.cascadeModelConfigData?.clientModelConfigs ?? [];
  const models: ModelQuotaItem[] = [];
  const seen = new Set<string>();

  for (const cfg of configs) {
    if (!cfg.label || !cfg.quotaInfo || typeof cfg.quotaInfo.remainingFraction !== 'number') {
      continue;
    }
    if (seen.has(cfg.label)) continue;
    seen.add(cfg.label);
    const remainingPercent = clampPercent(cfg.quotaInfo.remainingFraction * 100);
    models.push({
      label: cfg.label,
      remainingPercent,
      usedPercent: clampPercent(100 - remainingPercent),
      resetAt: cfg.quotaInfo.resetTime,
    });
  }

  const cache: AntigravityQuotaCache = {
    updatedAt: new Date().toISOString(),
    planName: us.planStatus?.planInfo?.planName,
    tierName: us.userTier?.name,
    models,
  };
  writeAntigravityQuotaCache(cache);
  return cache;
}

export async function collectAntigravity(config: MonitorConfig): Promise<ProviderSnapshot> {
  const now = new Date();
  const localStats = collectAntigravityLocalTokens(now);

  let quotaData = await fetchLiveAntigravityQuota();
  let quotaSource: ProviderSnapshot['quotaSource'] = 'none';
  let statusNote: string | undefined;

  if (quotaData) {
    quotaSource = 'live-api';
  } else {
    const cached = readAntigravityQuotaCache();
    if (cached && cached.models.length > 0) {
      quotaData = cached;
      quotaSource = 'shared-cache';
      const ageMin = Math.round((now.getTime() - new Date(cached.updatedAt).getTime()) / 60000);
      if (ageMin > 30) {
        statusNote = `配额快照来自 ${ageMin} 分钟前（在反重力中打开插件可实时刷新）`;
      }
    } else {
      statusNote = '当前仅显示本机 Token 统计；在 Antigravity 内打开插件一次即可同步云端配额';
    }
  }

  const quotaBars: QuotaBar[] = [];
  let headlineUsedPercent: number | undefined;
  const modelQuotas = quotaData?.models ?? [];

  if (modelQuotas.length > 0) {
    // Find most-used (lowest remaining) model pool for headline health
    const tightest = modelQuotas.reduce((min, cur) =>
      cur.remainingPercent < min.remainingPercent ? cur : min
    );
    headlineUsedPercent = tightest.usedPercent;

    quotaBars.push({
      id: 'agy-headline',
      label: tightest.label,
      usedPercent: tightest.usedPercent,
      remainingPercent: tightest.remainingPercent,
      valueText: `${tightest.remainingPercent}% 可用`,
      resetAt: tightest.resetAt,
      windowLabel: '模型池配额',
    });
  }

  const membership = resolveMembershipStatus(
    {
      planName: quotaData?.tierName || quotaData?.planName,
    },
    config.providers.antigravity.membership,
    now
  );

  return {
    id: 'antigravity',
    displayName: 'Antigravity',
    status: quotaSource === 'live-api' || quotaSource === 'shared-cache' ? 'ok' : 'partial',
    statusNote,
    headlineUsedPercent,
    preferRemainingDisplay: true,
    quotaSource,
    quotaBars,
    modelQuotas,
    membership,
    localStats,
    updatedAt: now.toISOString(),
  };
}
