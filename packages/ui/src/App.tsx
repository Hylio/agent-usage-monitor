import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProviderId, UsageDashboardPayload } from '@agent-usage/shared-types';
import { createBridge, type ConfigPatchPayload } from './bridge';
import { ProviderCard } from './components/ProviderCard';
import { SettingsView } from './components/SettingsView';
import { TrendView } from './components/TrendView';
import { formatRelativeTime, formatTokens } from './format';

type TabKey = 'quota' | 'trend';

export function App() {
  const bridge = useMemo(() => createBridge(), []);
  const [data, setData] = useState<UsageDashboardPayload | null>(null);
  const [tab, setTab] = useState<TabKey>('quota');
  const [showSettings, setShowSettings] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const mountedRef = useRef(true);

  const handleRefresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await bridge.refresh();
      if (mountedRef.current) setData(next);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [bridge]);

  useEffect(() => {
    mountedRef.current = true;
    bridge
      .connect((payload) => {
        if (mountedRef.current) {
          setData(payload);
          setError(null);
        }
      })
      .catch((err) => {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : String(err));
        }
      });

    const relTimer = setInterval(() => setTick((t) => t + 1), 30000);
    return () => {
      mountedRef.current = false;
      clearInterval(relTimer);
    };
  }, [bridge]);

  // Auto-refresh interval driven by user config
  const refreshMinutes = data?.config.refreshIntervalMinutes ?? 5;
  useEffect(() => {
    const id = setInterval(() => {
      void handleRefresh();
    }, Math.max(1, refreshMinutes) * 60000);
    return () => clearInterval(id);
  }, [handleRefresh, refreshMinutes]);

  const handleSaveConfig = useCallback(
    async (patch: ConfigPatchPayload) => {
      await bridge.saveConfig(patch);
      setShowSettings(false);
      await handleRefresh();
    },
    [bridge, handleRefresh]
  );

  const providers = data?.providers ?? [];
  const visibleIds: ProviderId[] =
    providers.length > 0
      ? providers.map((p) => p.id)
      : bridge.target === 'mcp-app'
        ? ['antigravity']
        : ['antigravity', 'codex', 'cursor'];

  const totalTodayTokens = providers
    .filter((p) => p.localStats.metricKind === 'tokens')
    .reduce((acc, p) => acc + p.localStats.todayTokens, 0);

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand-group">
          <span className={`live-dot ${loading ? 'loading' : ''}`} />
          <h1 className="app-title">
            {bridge.target === 'mcp-app' ? 'Antigravity 用量' : 'Agent 用量监控'}
          </h1>
        </div>

        <div className="controls-group">
          {!showSettings && (
            <div className="segmented" role="tablist">
              <button
                type="button"
                className={`seg-btn ${tab === 'quota' ? 'active' : ''}`}
                onClick={() => setTab('quota')}
              >
                实时配额
              </button>
              <button
                type="button"
                className={`seg-btn ${tab === 'trend' ? 'active' : ''}`}
                onClick={() => setTab('trend')}
              >
                Token 趋势
              </button>
            </div>
          )}

          <button
            type="button"
            className="icon-btn"
            title="立即刷新"
            onClick={() => void handleRefresh()}
            disabled={loading}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={loading ? 'spinning' : ''}
            >
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <polyline points="21 3 21 9 15 9" />
            </svg>
          </button>

          <button
            type="button"
            className={`icon-btn ${showSettings ? 'active' : ''}`}
            title="设置会员到期日与阈值"
            onClick={() => setShowSettings((v) => !v)}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      </header>

      <main className="content-area">
        {error && (
          <div className="status-note" style={{ color: 'var(--status-danger)' }}>
            {error}
          </div>
        )}

        {showSettings && data ? (
          <SettingsView
            config={data.config}
            visibleProviders={visibleIds}
            onSave={handleSaveConfig}
            onCancel={() => setShowSettings(false)}
          />
        ) : !data ? (
          <div className="empty-state">正在读取用量数据...</div>
        ) : tab === 'quota' ? (
          providers.map((provider) => (
            <ProviderCard
              key={provider.id}
              provider={provider}
              warningThreshold={data.config.warningThresholdPercent}
              criticalThreshold={data.config.criticalThresholdPercent}
              expandedByDefault={bridge.target === 'mcp-app'}
              onOpenSettings={() => setShowSettings(true)}
            />
          ))
        ) : (
          <TrendView providers={providers} />
        )}
      </main>

      <footer className="footer-bar">
        <span>最后更新: {formatRelativeTime(data?.generatedAt)}</span>
        <span>总计今日 {formatTokens(totalTodayTokens)} tokens</span>
      </footer>
    </div>
  );
}
