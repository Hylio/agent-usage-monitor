import { useState } from 'react';
import type { ProviderSnapshot } from '@agent-usage/shared-types';
import { formatCountdown, formatDaysBadge, formatTokens } from '../format';

interface ProviderCardProps {
  provider: ProviderSnapshot;
  warningThreshold: number;
  criticalThreshold: number;
  expandedByDefault?: boolean;
  onOpenSettings: () => void;
}

const PROVIDER_COLORS: Record<string, string> = {
  antigravity: 'var(--accent-agy)',
  codex: 'var(--accent-codex)',
  cursor: 'var(--accent-cursor)',
};

function getBarColor(
  usedPercent: number,
  warningThreshold: number,
  criticalThreshold: number,
  preferRemaining?: boolean
): string {
  if (usedPercent >= criticalThreshold) return 'var(--status-danger)';
  if (usedPercent >= warningThreshold) return 'var(--status-warn)';
  return preferRemaining ? 'var(--status-ok)' : 'var(--status-info)';
}

export function ProviderCard({
  provider,
  warningThreshold,
  criticalThreshold,
  expandedByDefault = false,
  onOpenSettings,
}: ProviderCardProps) {
  const [showPools, setShowPools] = useState(expandedByDefault);
  const headlineUsed = provider.headlineUsedPercent ?? 0;
  const cardLevel =
    provider.headlineUsedPercent === undefined
      ? ''
      : headlineUsed >= criticalThreshold
        ? 'level-danger'
        : headlineUsed >= warningThreshold
          ? 'level-warn'
          : '';

  const primaryReset = provider.quotaBars.find((b) => b.resetAt)?.resetAt;
  const resetText = formatCountdown(primaryReset);
  const expiryBadge = formatDaysBadge(provider.membership.daysRemaining);
  const useDualBars = provider.id === 'codex' && provider.quotaBars.length === 2;

  return (
    <section className={`provider-card ${cardLevel}`}>
      <div className="card-header">
        <div className="card-title-row">
          <span
            className="provider-dot"
            style={{ background: PROVIDER_COLORS[provider.id] ?? 'var(--accent-agy)' }}
          />
          <span className="provider-name">{provider.displayName}</span>
          {provider.membership.planName && (
            <span className="plan-badge">{provider.membership.planName}</span>
          )}
        </div>
        {resetText && (
          <span className="reset-label">
            {provider.id === 'cursor' ? `账期重置: ${resetText}` : `重置: ${resetText}`}
          </span>
        )}
      </div>

      {provider.quotaBars.length > 0 && (
        <div className={useDualBars ? 'bars-dual' : 'bars-stack'}>
          {provider.quotaBars.map((bar) => {
            const fillWidth = provider.preferRemainingDisplay
              ? bar.remainingPercent
              : bar.usedPercent;
            const fillColor = getBarColor(
              bar.usedPercent,
              warningThreshold,
              criticalThreshold,
              provider.preferRemainingDisplay
            );
            return (
              <div className="bar-item" key={bar.id}>
                <div className="bar-top">
                  <span className="bar-label" title={bar.label}>
                    {bar.label}
                  </span>
                  <span className="bar-value">
                    {bar.valueText || `${bar.usedPercent}%`}
                  </span>
                </div>
                <div className="progress-track">
                  <div
                    className="progress-fill"
                    style={{
                      width: `${Math.max(2, Math.min(100, fillWidth))}%`,
                      background: fillColor,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {provider.modelQuotas && provider.modelQuotas.length > 1 && (
        <div>
          <button
            type="button"
            className="pool-toggle"
            onClick={() => setShowPools((v) => !v)}
          >
            <span>{showPools ? '▾ 收起模型池明细' : `▸ 查看全部 ${provider.modelQuotas.length} 个模型池`}</span>
          </button>
          {showPools && (
            <div className="model-pools">
              {provider.modelQuotas.map((mq) => (
                <div className="pool-row" key={mq.label}>
                  <span className="pool-name" title={mq.label}>
                    {mq.label}
                  </span>
                  <div className="progress-track">
                    <div
                      className="progress-fill"
                      style={{
                        width: `${Math.max(2, mq.remainingPercent)}%`,
                        background: getBarColor(
                          mq.usedPercent,
                          warningThreshold,
                          criticalThreshold,
                          true
                        ),
                      }}
                    />
                  </div>
                  <span className="pool-pct">{mq.remainingPercent}%</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="card-meta">
        <div className="meta-left">
          <span>
            {provider.localStats.metricKind === 'tokens'
              ? `今日 ${formatTokens(provider.localStats.todayTokens)} tokens`
              : `今日 ${provider.localStats.todayRequests} 次 AI 生成`}
          </span>
          {provider.localStats.cacheHitRatePercent !== undefined && (
            <span>· 缓存 {provider.localStats.cacheHitRatePercent}%</span>
          )}
        </div>
        <div>
          {expiryBadge ? (
            <span
              className={`expiry-pill ${expiryBadge.level}`}
              title={`到期时间: ${provider.membership.expiresAt ?? ''}`}
            >
              {expiryBadge.text}
            </span>
          ) : (
            <button type="button" className="link-btn" onClick={onOpenSettings}>
              设置到期日
            </button>
          )}
        </div>
      </div>

      {provider.statusNote && <div className="status-note">{provider.statusNote}</div>}
    </section>
  );
}
