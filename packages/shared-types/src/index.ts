export type ProviderId = 'antigravity' | 'codex' | 'cursor';

export type RenewalCycle = 'monthly' | 'yearly' | 'one-time';

export interface MembershipConfig {
  /** ISO date string YYYY-MM-DD (manual override or fallback) */
  expiresAt?: string;
  renewalCycle?: RenewalCycle;
  planLabel?: string;
}

export interface ProviderUserConfig {
  membership?: MembershipConfig;
  /** Optional user-supplied Cursor dashboard session cookie (WorkosCursorSessionToken) */
  sessionCookie?: string;
}

export interface MonitorConfig {
  refreshIntervalMinutes: number;
  warningThresholdPercent: number;
  criticalThresholdPercent: number;
  providers: Record<ProviderId, ProviderUserConfig>;
}

/** Public sanitized config sent to UI (never exposes raw secrets/cookies back if already set) */
export interface PublicMonitorConfig {
  refreshIntervalMinutes: number;
  warningThresholdPercent: number;
  criticalThresholdPercent: number;
  providers: Record<
    ProviderId,
    {
      membership?: MembershipConfig;
      hasSessionCookie?: boolean;
    }
  >;
}

export interface QuotaBar {
  id: string;
  label: string;
  /** Used percentage 0..100 */
  usedPercent: number;
  /** Remaining percentage 0..100 */
  remainingPercent: number;
  /** Optional formatted amount text, e.g. "$16.4 / $20.0" or "93.8% 可用" */
  valueText?: string;
  /** ISO timestamp when this quota window resets */
  resetAt?: string;
  /** Window description, e.g. "5h" | "7d" | "月账期" */
  windowLabel?: string;
}

export interface ModelQuotaItem {
  label: string;
  remainingPercent: number;
  usedPercent: number;
  resetAt?: string;
}

export interface DailyTokenPoint {
  /** YYYY-MM-DD in local timezone */
  date: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  totalTokens: number;
  /** Optional activity count (e.g. Cursor local AI generations when tokens unavailable) */
  requestCount?: number;
}

export interface ModelTokenBreakdown {
  model: string;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  requestCount: number;
}

export interface LocalTokenStats {
  todayTokens: number;
  weekTokens: number;
  todayRequests: number;
  weekRequests: number;
  /** 0..100 if available */
  cacheHitRatePercent?: number;
  /** Last 7 local days, oldest -> newest */
  daily7d: DailyTokenPoint[];
  topModels: ModelTokenBreakdown[];
  /** Unit hint: 'tokens' when true token counts exist, 'requests' for Cursor local-only mode */
  metricKind: 'tokens' | 'requests';
}

export interface MembershipStatus {
  planName?: string;
  subscriptionStatus?: string;
  /** ISO date YYYY-MM-DD or full ISO timestamp */
  expiresAt?: string;
  /** Computed whole days remaining (negative if expired) */
  daysRemaining?: number;
  source: 'api' | 'manual' | 'none';
}

export interface ProviderSnapshot {
  id: ProviderId;
  displayName: string;
  status: 'ok' | 'partial' | 'degraded' | 'unconfigured' | 'error';
  statusNote?: string;
  /** Primary headline metric for tray icon color & summary (0..100 used) */
  headlineUsedPercent?: number;
  /** Whether headline bar should emphasize "remaining" (Antigravity) or "used" (Codex/Cursor) */
  preferRemainingDisplay?: boolean;
  quotaSource: 'live-api' | 'shared-cache' | 'local-snapshot' | 'none';
  quotaBars: QuotaBar[];
  modelQuotas?: ModelQuotaItem[];
  membership: MembershipStatus;
  localStats: LocalTokenStats;
  updatedAt: string;
}

export interface UsageDashboardPayload {
  generatedAt: string;
  providers: ProviderSnapshot[];
  config: PublicMonitorConfig;
}
