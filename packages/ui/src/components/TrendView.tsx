import { useState } from 'react';
import type { ModelTokenBreakdown, ProviderSnapshot } from '@agent-usage/shared-types';
import { formatShortDate, formatTokens } from '../format';

interface TrendViewProps {
  providers: ProviderSnapshot[];
}

export function TrendView({ providers }: TrendViewProps) {
  const tokenProviders = providers.filter((p) => p.localStats.metricKind === 'tokens');
  const todayTokens = tokenProviders.reduce((s, p) => s + p.localStats.todayTokens, 0);
  const weekTokens = tokenProviders.reduce((s, p) => s + p.localStats.weekTokens, 0);
  const agy = providers.find((p) => p.id === 'antigravity');
  const cursor = providers.find((p) => p.id === 'cursor');
  const cursorHasTokens = cursor?.localStats.metricKind === 'tokens';

  // Merge 7-day dates across providers
  const dates =
    providers.find((p) => p.localStats.daily7d.length > 0)?.localStats.daily7d.map((d) => d.date) ??
    [];

  const daySeries = dates.map((date) => {
    let antigravity = 0;
    let codex = 0;
    let cursorTok = 0;
    let cursorReq = 0;
    for (const p of providers) {
      const pt = p.localStats.daily7d.find((d) => d.date === date);
      if (!pt) continue;
      if (p.id === 'antigravity') antigravity = pt.totalTokens;
      if (p.id === 'codex') codex = pt.totalTokens;
      if (p.id === 'cursor') {
        cursorTok = p.localStats.metricKind === 'tokens' ? pt.totalTokens : 0;
        cursorReq = pt.requestCount ?? 0;
      }
    }
    const totalTokens = antigravity + codex + cursorTok;
    return { date, antigravity, codex, cursorTok, cursorReq, totalTokens };
  });

  const maxDayTokens = Math.max(1, ...daySeries.map((d) => d.totalTokens));
  const [selectedIdx, setSelectedIdx] = useState(Math.max(0, daySeries.length - 1));
  const selectedDay = daySeries[selectedIdx] ?? daySeries[daySeries.length - 1];

  // Combine top models across visible providers
  const combinedModels: Array<ModelTokenBreakdown & { providerName: string }> = [];
  for (const p of providers) {
    for (const m of p.localStats.topModels) {
      combinedModels.push({ ...m, providerName: p.displayName });
    }
  }
  combinedModels.sort(
    (a, b) => (b.totalTokens || b.requestCount) - (a.totalTokens || a.requestCount)
  );
  const topModels = combinedModels.slice(0, 6);
  const maxModelVal = Math.max(1, ...topModels.map((m) => m.totalTokens || m.requestCount));

  return (
    <div className="content-area">
      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">今日 Token</span>
          <span className="kpi-value">{formatTokens(todayTokens)}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">近 7 天 Token</span>
          <span className="kpi-value">{formatTokens(weekTokens)}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">
            {agy?.localStats.cacheHitRatePercent !== undefined ? 'AGY 缓存命中' : 'Cursor 7天调用'}
          </span>
          <span className="kpi-value">
            {agy?.localStats.cacheHitRatePercent !== undefined
              ? `${agy.localStats.cacheHitRatePercent}%`
              : `${cursor?.localStats.weekRequests ?? 0} 次`}
          </span>
        </div>
      </div>

      <div className="chart-card">
        <div className="chart-header">
          <span className="chart-title">近 7 天 Token 消耗</span>
          <div className="legend-row">
            {providers.some((p) => p.id === 'antigravity') && (
              <span className="legend-item">
                <span className="legend-swatch" style={{ background: 'var(--accent-agy)' }} />
                AGY
              </span>
            )}
            {providers.some((p) => p.id === 'codex') && (
              <span className="legend-item">
                <span className="legend-swatch" style={{ background: 'var(--accent-codex)' }} />
                Codex
              </span>
            )}
            {cursorHasTokens && (
              <span className="legend-item">
                <span className="legend-swatch" style={{ background: 'var(--accent-cursor)' }} />
                Cursor
              </span>
            )}
          </div>
        </div>

        <div className="chart-bars">
          {daySeries.map((day, idx) => {
            const agyPct = (day.antigravity / maxDayTokens) * 100;
            const codexPct = (day.codex / maxDayTokens) * 100;
            const cursorPct = (day.cursorTok / maxDayTokens) * 100;
            return (
              <div
                key={day.date}
                className={`day-col ${idx === selectedIdx ? 'selected' : ''}`}
                onClick={() => setSelectedIdx(idx)}
                title={`${day.date}: ${formatTokens(day.totalTokens)} tokens`}
              >
                <div className="bar-stack-vert">
                  {agyPct > 0 && (
                    <div
                      style={{
                        height: `${Math.max(3, agyPct)}%`,
                        background: 'var(--accent-agy)',
                      }}
                    />
                  )}
                  {codexPct > 0 && (
                    <div
                      style={{
                        height: `${Math.max(3, codexPct)}%`,
                        background: 'var(--accent-codex)',
                      }}
                    />
                  )}
                  {cursorPct > 0 && (
                    <div
                      style={{
                        height: `${Math.max(3, cursorPct)}%`,
                        background: 'var(--accent-cursor)',
                      }}
                    />
                  )}
                </div>
                <span className="day-label">{formatShortDate(day.date)}</span>
              </div>
            );
          })}
        </div>

        {selectedDay && (
          <div className="chart-detail">
            <span>{selectedDay.date}</span>
            <span>
              {providers.some((p) => p.id === 'antigravity') &&
                `AGY ${formatTokens(selectedDay.antigravity)}`}
              {providers.some((p) => p.id === 'codex') &&
                ` · Codex ${formatTokens(selectedDay.codex)}`}
              {providers.some((p) => p.id === 'cursor') &&
                (cursorHasTokens
                  ? ` · Cursor ${formatTokens(selectedDay.cursorTok)}`
                  : ` · Cursor ${selectedDay.cursorReq} 次`)}
            </span>
          </div>
        )}
      </div>

      {topModels.length > 0 && (
        <div className="chart-card">
          <span className="chart-title">近 7 天高频模型</span>
          <div className="models-list">
            {topModels.map((m) => {
              const val = m.totalTokens || m.requestCount;
              const width = Math.max(4, Math.round((val / maxModelVal) * 100));
              return (
                <div className="model-row" key={`${m.providerName}-${m.model}`}>
                  <div className="model-row-top">
                    <span className="model-row-name" title={m.model}>
                      {m.model}
                    </span>
                    <span className="model-row-val">
                      {m.totalTokens > 0
                        ? `${formatTokens(m.totalTokens)} tok`
                        : `${m.requestCount} 次`}
                    </span>
                  </div>
                  <div className="progress-track">
                    <div
                      className="progress-fill"
                      style={{
                        width: `${width}%`,
                        background:
                          m.providerName === 'Antigravity'
                            ? 'var(--accent-agy)'
                            : m.providerName === 'Codex'
                              ? 'var(--accent-codex)'
                              : 'var(--accent-cursor)',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
