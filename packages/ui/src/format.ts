export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function formatCountdown(isoTimestamp?: string): string | null {
  if (!isoTimestamp) return null;
  const target = new Date(isoTimestamp).getTime();
  if (Number.isNaN(target)) return null;
  const diffMs = target - Date.now();
  if (diffMs <= 0) return '即将重置';
  const totalMin = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

export function formatRelativeTime(isoTimestamp?: string): string {
  if (!isoTimestamp) return '未更新';
  const ts = new Date(isoTimestamp).getTime();
  if (Number.isNaN(ts)) return '未更新';
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 15) return '刚刚';
  if (sec < 60) return `${sec} 秒前`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分钟前`;
  const hrs = Math.floor(min / 60);
  return `${hrs} 小时前`;
}

export function formatShortDate(dateKey: string): string {
  const parts = dateKey.split('-');
  if (parts.length !== 3) return dateKey;
  return `${Number(parts[1])}/${Number(parts[2])}`;
}

export function formatDaysBadge(daysRemaining?: number): { text: string; level: 'ok' | 'warn' | 'danger' } | null {
  if (typeof daysRemaining !== 'number') return null;
  if (daysRemaining < 0) return { text: `已过期 ${Math.abs(daysRemaining)} 天`, level: 'danger' };
  if (daysRemaining === 0) return { text: '今日到期', level: 'danger' };
  if (daysRemaining <= 3) return { text: `会员剩 ${daysRemaining} 天`, level: 'danger' };
  if (daysRemaining <= 7) return { text: `会员剩 ${daysRemaining} 天`, level: 'warn' };
  return { text: `会员剩 ${daysRemaining} 天`, level: 'ok' };
}
