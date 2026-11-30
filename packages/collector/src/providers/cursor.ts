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

interface CursorStateMeta {
  membershipType?: string;
  subscriptionStatus?: string;
  unencryptedJwt?: string;
}

interface CursorUsageSummaryResponse {
  billingCycleStart?: string;
  billingCycleEnd?: string;
  membershipType?: string;
  individualUsage?: {
    plan?: {
      enabled?: boolean;
      used?: number;
      limit?: number;
      remaining?: number;
      totalPercentUsed?: number;
      autoPercentUsed?: number;
      apiPercentUsed?: number;
    };
    onDemand?: {
      enabled?: boolean;
      used?: number;
      limit?: number;
      remaining?: number;
    };
  };
}

interface CursorFilteredEventsResponse {
  totalUsageEventsCount?: number;
  usageEventsDisplay?: Array<{
    timestamp?: string | number;
    model?: string;
    tokenUsage?: {
      inputTokens?: number;
      outputTokens?: number;
      cacheReadTokens?: number;
      cacheWriteTokens?: number;
      totalCents?: number;
    };
  }>;
}

async function openSqliteReadOnly(dbPath: string): Promise<{
  all: (sql: string, ...params: unknown[]) => Record<string, unknown>[];
  close: () => void;
} | null> {
  if (!fs.existsSync(dbPath)) return null;
  try {
    const mod = (await import('node:sqlite' as string)) as {
      DatabaseSync: new (p: string, opts?: { readOnly?: boolean }) => {
        prepare: (sql: string) => { all: (...params: unknown[]) => Record<string, unknown>[] };
        close: () => void;
      };
    };
    const db = new mod.DatabaseSync(dbPath, { readOnly: true });
    return {
      all: (sql: string, ...params: unknown[]) => db.prepare(sql).all(...params),
      close: () => db.close(),
    };
  } catch {
    return null;
  }
}

async function readCursorStateMeta(): Promise<CursorStateMeta> {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const dbPath = path.join(appData, 'Cursor', 'User', 'globalStorage', 'state.vscdb');
  const db = await openSqliteReadOnly(dbPath);
  if (!db) return {};
  try {
    const rows = db.all(
      "SELECT key, value FROM ItemTable WHERE key IN ('cursorAuth/stripeMembershipType','cursorAuth/stripeSubscriptionStatus','cursorAuth/accessToken')"
    );
    const kv = new Map<string, string>();
    for (const r of rows) {
      if (typeof r.key === 'string' && typeof r.value === 'string') {
        kv.set(r.key, r.value);
      }
    }
    const rawToken = kv.get('cursorAuth/accessToken') ?? '';
    const unencryptedJwt = rawToken.split('.').length === 3 ? rawToken : undefined;
    return {
      membershipType: kv.get('cursorAuth/stripeMembershipType'),
      subscriptionStatus: kv.get('cursorAuth/stripeSubscriptionStatus'),
      unencryptedJwt,
    };
  } catch {
    return {};
  } finally {
    db.close();
  }
}

async function readCursorLocalActivity(now: Date): Promise<LocalTokenStats> {
  const dbPath = path.join(os.homedir(), '.cursor', 'ai-tracking', 'ai-code-tracking.db');
  const dailyMap = createEmptyDailyMap(now);
  const modelMap = new Map<string, ModelTokenBreakdown>();

  const db = await openSqliteReadOnly(dbPath);
  if (db) {
    try {
      const cutoffMs = now.getTime() - 8 * 86400000;
      const rows = db.all(
        'SELECT timestamp, createdAt, model, requestId FROM ai_code_hashes WHERE COALESCE(timestamp, createdAt) >= ?',
        cutoffMs
      );
      const seenReqPerDay = new Set<string>();
      for (const row of rows) {
        const rawTs = Number(row.timestamp || row.createdAt || 0);
        if (!rawTs) continue;
        const ts = rawTs > 1e12 ? new Date(rawTs) : new Date(rawTs * 1000);
        if (Number.isNaN(ts.getTime())) continue;
        const dateKey = formatLocalDateKey(ts);
        const bucket = dailyMap.get(dateKey);
        if (!bucket) continue;

        const reqId = typeof row.requestId === 'string' && row.requestId ? row.requestId : `${rawTs}`;
        const dedupKey = `${dateKey}:${reqId}`;
        if (seenReqPerDay.has(dedupKey)) continue;
        seenReqPerDay.add(dedupKey);

        bucket.requestCount = (bucket.requestCount ?? 0) + 1;
        const model = typeof row.model === 'string' && row.model ? row.model : 'cursor-ai';
        addModelUsage(modelMap, model, 0, 0, 0, 0, 1);
      }
    } catch {
      // Ignore schema differences
    } finally {
      db.close();
    }
  }

  const daily7d = Array.from(dailyMap.values());
  const todayPoint = daily7d[daily7d.length - 1];
  const weekRequests = daily7d.reduce((acc, p) => acc + (p.requestCount ?? 0), 0);
  const topModels = Array.from(modelMap.values())
    .sort((a, b) => b.requestCount - a.requestCount)
    .slice(0, 6);

  return {
    todayTokens: 0,
    weekTokens: 0,
    todayRequests: todayPoint?.requestCount ?? 0,
    weekRequests,
    daily7d,
    topModels,
    metricKind: 'requests',
  };
}

async function fetchCursorCloudTokenStats(
  cookieHeader: string,
  now: Date
): Promise<LocalTokenStats | null> {
  const startDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  const startMs = startDay.getTime();
  const endMs = now.getTime();

  const dailyMap = createEmptyDailyMap(now);
  const modelMap = new Map<string, ModelTokenBreakdown>();

  let totalAllInput = 0;
  let totalCacheRead = 0;
  let fetchedAny = false;

  const pageSize = 500;
  const maxPages = 3;

  for (let page = 1; page <= maxPages; page++) {
    const res = await fetchJsonWithTimeout<CursorFilteredEventsResponse>(
      'https://cursor.com/api/dashboard/get-filtered-usage-events',
      {
        method: 'POST',
        headers: {
          Cookie: cookieHeader,
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Origin: 'https://cursor.com',
          Referer: 'https://cursor.com/dashboard',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        body: JSON.stringify({
          startDate: String(startMs),
          endDate: String(endMs),
          page,
          pageSize,
        }),
      },
      10000
    );

    if (!res.ok || !res.data) {
      if (page === 1) return null;
      break;
    }

    fetchedAny = true;
    const events = res.data.usageEventsDisplay ?? [];
    for (const ev of events) {
      const rawTs = Number(ev.timestamp ?? 0);
      if (!rawTs) continue;
      const ts = rawTs > 1e12 ? new Date(rawTs) : new Date(rawTs * 1000);
      if (Number.isNaN(ts.getTime())) continue;
      const dateKey = formatLocalDateKey(ts);
      const bucket = dailyMap.get(dateKey);
      if (!bucket) continue;

      const tu = ev.tokenUsage;
      const nonCacheInp = Number(tu?.inputTokens ?? 0);
      const cacheWrite = Number(tu?.cacheWriteTokens ?? 0);
      const cacheRead = Number(tu?.cacheReadTokens ?? 0);
      const out = Number(tu?.outputTokens ?? 0);
      // Cursor reports cacheReadTokens separately from inputTokens; unify total input to match Codex/AGY
      const inp = nonCacheInp + cacheWrite + cacheRead;
      const tot = inp + out;

      bucket.inputTokens += inp;
      bucket.cacheReadTokens += cacheRead;
      bucket.outputTokens += out;
      bucket.totalTokens += tot;
      bucket.requestCount = (bucket.requestCount ?? 0) + 1;

      totalAllInput += inp;
      totalCacheRead += cacheRead;
      addModelUsage(modelMap, ev.model || 'cursor', inp, out, cacheRead, tot, 1);
    }

    const totalCount = res.data.totalUsageEventsCount ?? events.length;
    if (events.length < pageSize || page * pageSize >= totalCount) {
      break;
    }
  }

  if (!fetchedAny) return null;

  const daily7d = Array.from(dailyMap.values());
  const todayPoint = daily7d[daily7d.length - 1];
  const weekTokens = daily7d.reduce((acc, p) => acc + p.totalTokens, 0);
  const weekRequests = daily7d.reduce((acc, p) => acc + (p.requestCount ?? 0), 0);
  const topModels = Array.from(modelMap.values())
    .sort((a, b) => b.totalTokens - a.totalTokens)
    .slice(0, 6);

  return {
    todayTokens: todayPoint?.totalTokens ?? 0,
    weekTokens,
    todayRequests: todayPoint?.requestCount ?? 0,
    weekRequests,
    cacheHitRatePercent:
      totalAllInput > 0 ? clampPercent((totalCacheRead / totalAllInput) * 100) : undefined,
    daily7d,
    topModels,
    metricKind: 'tokens',
  };
}

function normalizeCursorCookie(input: string): string {
  const trimmed = input.trim();
  if (trimmed.includes('WorkosCursorSessionToken=')) return trimmed;
  return `WorkosCursorSessionToken=${trimmed}`;
}

function buildCookieFromJwt(jwt: string): string | null {
  try {
    const payloadPart = jwt.split('.')[1];
    if (!payloadPart) return null;
    const json = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf-8')) as {
      sub?: string;
    };
    const sub = json.sub || '';
    const userId = sub.includes('|') ? sub.split('|').pop() : sub;
    if (!userId) return null;
    return `WorkosCursorSessionToken=${encodeURIComponent(`${userId}::${jwt}`)}`;
  } catch {
    return null;
  }
}

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function formatCursorPlan(plan?: string): string | undefined {
  if (!plan) return undefined;
  return plan
    .split(/[_-]/)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(' ');
}

export async function collectCursor(config: MonitorConfig): Promise<ProviderSnapshot> {
  const now = new Date();
  const [meta, fallbackLocalStats] = await Promise.all([
    readCursorStateMeta(),
    readCursorLocalActivity(now),
  ]);

  const userCookie = config.providers.cursor.sessionCookie;
  const cookieHeader = userCookie
    ? normalizeCursorCookie(userCookie)
    : meta.unencryptedJwt
      ? buildCookieFromJwt(meta.unencryptedJwt)
      : null;

  let summary: CursorUsageSummaryResponse | null = null;
  let cloudTokenStats: LocalTokenStats | null = null;
  let cloudError: string | undefined;

  if (cookieHeader) {
    const [summaryRes, tokenStats] = await Promise.all([
      fetchJsonWithTimeout<CursorUsageSummaryResponse>(
        'https://cursor.com/api/usage-summary',
        {
          method: 'GET',
          headers: {
            Cookie: cookieHeader,
            Accept: 'application/json',
            Origin: 'https://cursor.com',
            Referer: 'https://cursor.com/dashboard',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          },
        },
        8000
      ),
      fetchCursorCloudTokenStats(cookieHeader, now),
    ]);

    if (summaryRes.ok && summaryRes.data) {
      summary = summaryRes.data;
    } else {
      cloudError = `云端拉取失败 (HTTP ${summaryRes.status || 'network'})`;
    }
    cloudTokenStats = tokenStats;
  }

  const localStats = cloudTokenStats ?? fallbackLocalStats;
  const quotaBars: QuotaBar[] = [];
  let quotaSource: ProviderSnapshot['quotaSource'] = 'none';
  let statusNote: string | undefined;

  if (summary?.individualUsage?.plan) {
    quotaSource = 'live-api';
    const plan = summary.individualUsage.plan;
    const ratioPct =
      typeof plan.used === 'number' && typeof plan.limit === 'number' && plan.limit > 0
        ? clampPercent((plan.used / plan.limit) * 100)
        : undefined;
    const usedPercent =
      typeof plan.totalPercentUsed === 'number'
        ? clampPercent(plan.totalPercentUsed)
        : ratioPct ?? 0;

    const valueText =
      typeof plan.totalPercentUsed === 'number' &&
      ratioPct !== undefined &&
      Math.abs(ratioPct - usedPercent) > 5
        ? `${usedPercent}%`
        : typeof plan.used === 'number' && typeof plan.limit === 'number' && plan.limit > 0
          ? `${formatCents(plan.used)} / ${formatCents(plan.limit)} (${usedPercent}%)`
          : `${usedPercent}%`;

    quotaBars.push({
      id: 'cursor-plan',
      label: '周期包含额度',
      usedPercent,
      remainingPercent: clampPercent(100 - usedPercent),
      valueText,
      resetAt: summary.billingCycleEnd,
      windowLabel: '账期重置',
    });

    const onDemand = summary.individualUsage.onDemand;
    if (onDemand?.enabled && typeof onDemand.used === 'number' && onDemand.used > 0) {
      const odLimit = onDemand.limit ?? 0;
      const odPct = odLimit > 0 ? clampPercent((onDemand.used / odLimit) * 100) : 0;
      quotaBars.push({
        id: 'cursor-ondemand',
        label: '按量加购',
        usedPercent: odPct,
        remainingPercent: clampPercent(100 - odPct),
        valueText:
          odLimit > 0
            ? `${formatCents(onDemand.used)} / ${formatCents(odLimit)}`
            : formatCents(onDemand.used),
        resetAt: summary.billingCycleEnd,
        windowLabel: 'On-Demand',
      });
    }
  } else if (!cookieHeader) {
    statusNote =
      '已识别本机 Cursor Pro 订阅与 AI 生成次数；在设置中填入 WorkosCursorSessionToken 可解锁云端 Token 消耗与美元额度';
  } else {
    statusNote = `${cloudError || 'Session Cookie 已失效'}，请在设置中更新 WorkosCursorSessionToken`;
  }

  const headlineUsedPercent = quotaBars[0]?.usedPercent;

  const membership = resolveMembershipStatus(
    {
      planName: formatCursorPlan(summary?.membershipType || meta.membershipType),
      subscriptionStatus: meta.subscriptionStatus,
      expiresAt: summary?.billingCycleEnd,
    },
    config.providers.cursor.membership,
    now
  );

  return {
    id: 'cursor',
    displayName: 'Cursor',
    status: quotaSource === 'live-api' ? 'ok' : cookieHeader ? 'degraded' : 'partial',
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
