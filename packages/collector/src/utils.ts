import type {
  DailyTokenPoint,
  MembershipConfig,
  MembershipStatus,
  ModelTokenBreakdown,
} from '@agent-usage/shared-types';

export function formatLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function buildLast7DayKeys(now = new Date()): string[] {
  const keys: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    keys.push(formatLocalDateKey(d));
  }
  return keys;
}

export function createEmptyDailyMap(now = new Date()): Map<string, DailyTokenPoint> {
  const map = new Map<string, DailyTokenPoint>();
  for (const date of buildLast7DayKeys(now)) {
    map.set(date, {
      date,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      totalTokens: 0,
      requestCount: 0,
    });
  }
  return map;
}

export function addModelUsage(
  models: Map<string, ModelTokenBreakdown>,
  model: string,
  inputTokens: number,
  outputTokens: number,
  cacheReadTokens: number,
  totalTokens: number,
  requestDelta = 1
): void {
  const key = model || 'unknown';
  const prev = models.get(key) ?? {
    model: key,
    totalTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    requestCount: 0,
  };
  prev.inputTokens += inputTokens;
  prev.outputTokens += outputTokens;
  prev.cacheReadTokens += cacheReadTokens;
  prev.totalTokens += totalTokens;
  prev.requestCount += requestDelta;
  models.set(key, prev);
}

export function computeDaysRemaining(isoDateOrTimestamp?: string, now = new Date()): number | undefined {
  if (!isoDateOrTimestamp) return undefined;
  const trimmed = isoDateOrTimestamp.trim();
  if (!trimmed) return undefined;
  const target =
    /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
      ? new Date(`${trimmed}T23:59:59`)
      : new Date(trimmed);
  if (Number.isNaN(target.getTime())) return undefined;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetDay = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  return Math.round((targetDay - startOfToday) / 86400000);
}

export function resolveMembershipStatus(
  apiInfo: { planName?: string; subscriptionStatus?: string; expiresAt?: string },
  manual?: MembershipConfig,
  now = new Date()
): MembershipStatus {
  const planName = manual?.planLabel?.trim() || apiInfo.planName;
  if (manual?.expiresAt?.trim()) {
    return {
      planName,
      subscriptionStatus: apiInfo.subscriptionStatus,
      expiresAt: manual.expiresAt.trim(),
      daysRemaining: computeDaysRemaining(manual.expiresAt.trim(), now),
      source: 'manual',
    };
  }
  if (apiInfo.expiresAt) {
    return {
      planName,
      subscriptionStatus: apiInfo.subscriptionStatus,
      expiresAt: apiInfo.expiresAt,
      daysRemaining: computeDaysRemaining(apiInfo.expiresAt, now),
      source: 'api',
    };
  }
  return {
    planName,
    subscriptionStatus: apiInfo.subscriptionStatus,
    source: 'none',
  };
}

export function clampPercent(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(100, Math.round(val * 10) / 10));
}

export async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000
): Promise<{ ok: boolean; status: number; data?: T; errorText?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { ok: false, status: res.status, errorText: text.slice(0, 240) };
    }
    const data = (await res.json()) as T;
    return { ok: true, status: res.status, data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      errorText: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}
