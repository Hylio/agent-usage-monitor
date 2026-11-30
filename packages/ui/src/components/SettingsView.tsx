import { useState } from 'react';
import type { ProviderId, PublicMonitorConfig, RenewalCycle } from '@agent-usage/shared-types';
import type { ConfigPatchPayload } from '../bridge';

interface SettingsViewProps {
  config: PublicMonitorConfig;
  visibleProviders: ProviderId[];
  onSave: (patch: ConfigPatchPayload) => Promise<void>;
  onCancel: () => void;
}

const LABELS: Record<ProviderId, string> = {
  antigravity: 'Antigravity',
  codex: 'Codex',
  cursor: 'Cursor',
};

export function SettingsView({
  config,
  visibleProviders,
  onSave,
  onCancel,
}: SettingsViewProps) {
  const [refreshMin, setRefreshMin] = useState(config.refreshIntervalMinutes);
  const [warnPct, setWarnPct] = useState(config.warningThresholdPercent);
  const [critPct, setCritPct] = useState(config.criticalThresholdPercent);

  const [dates, setDates] = useState<Record<ProviderId, string>>({
    antigravity: config.providers.antigravity.membership?.expiresAt ?? '',
    codex: config.providers.codex.membership?.expiresAt ?? '',
    cursor: config.providers.cursor.membership?.expiresAt ?? '',
  });
  const [cycles, setCycles] = useState<Record<ProviderId, RenewalCycle>>({
    antigravity: config.providers.antigravity.membership?.renewalCycle ?? 'monthly',
    codex: config.providers.codex.membership?.renewalCycle ?? 'monthly',
    cursor: config.providers.cursor.membership?.renewalCycle ?? 'monthly',
  });
  const [cursorCookie, setCursorCookie] = useState('');
  const [clearCursorCookie, setClearCursorCookie] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    setSaving(true);
    setError(null);
    try {
      const providersPatch: ConfigPatchPayload['providers'] = {};
      for (const id of visibleProviders) {
        providersPatch[id] = {
          membership: {
            expiresAt: dates[id],
            renewalCycle: cycles[id],
          },
        };
      }
      if (visibleProviders.includes('cursor')) {
        if (clearCursorCookie) {
          providersPatch.cursor = { ...providersPatch.cursor, sessionCookie: '' };
        } else if (cursorCookie.trim()) {
          providersPatch.cursor = { ...providersPatch.cursor, sessionCookie: cursorCookie.trim() };
        }
      }

      await onSave({
        refreshIntervalMinutes: Number(refreshMin) || 5,
        warningThresholdPercent: Number(warnPct) || 70,
        criticalThresholdPercent: Number(critPct) || 90,
        providers: providersPatch,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="content-area">
      <div className="settings-card">
        <span className="settings-section-title">会员到期日与续费周期</span>
        {visibleProviders.map((id) => (
          <div className="field-row" key={id}>
            <span className="field-label">{LABELS[id]}</span>
            <div className="field-inline">
              <input
                type="date"
                className="input-control"
                value={dates[id]}
                onChange={(e) => setDates((prev) => ({ ...prev, [id]: e.target.value }))}
              />
              <select
                className="input-control"
                style={{ width: 84, flexShrink: 0 }}
                value={cycles[id]}
                onChange={(e) =>
                  setCycles((prev) => ({ ...prev, [id]: e.target.value as RenewalCycle }))
                }
              >
                <option value="monthly">月付</option>
                <option value="yearly">年付</option>
                <option value="one-time">单次</option>
              </select>
            </div>
          </div>
        ))}
      </div>

      {visibleProviders.includes('cursor') && (
        <div className="settings-card">
          <span className="settings-section-title">
            Cursor 云端账单凭据（可选）
          </span>
          <div className="field-row">
            <span className="field-label">Session Cookie</span>
            <input
              type="password"
              className="input-control"
              placeholder={
                config.providers.cursor.hasSessionCookie
                  ? '已配置（留空保持不变）'
                  : '粘贴 WorkosCursorSessionToken 值'
              }
              value={cursorCookie}
              onChange={(e) => {
                setCursorCookie(e.target.value);
                setClearCursorCookie(false);
              }}
            />
          </div>
          <div className="status-note">
            浏览器打开 cursor.com/dashboard → F12 → Application → Cookies → 复制 WorkosCursorSessionToken（仅保存在本机配置文件）。
            {config.providers.cursor.hasSessionCookie && !clearCursorCookie && (
              <>
                {' '}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setClearCursorCookie(true)}
                >
                  清除已存 Cookie
                </button>
              </>
            )}
            {clearCursorCookie && '（保存后将清除已存 Cookie）'}
          </div>
        </div>
      )}

      <div className="settings-card">
        <span className="settings-section-title">刷新与告警阈值</span>
        <div className="field-row">
          <span className="field-label">自动刷新</span>
          <select
            className="input-control"
            value={refreshMin}
            onChange={(e) => setRefreshMin(Number(e.target.value))}
          >
            <option value={1}>每 1 分钟</option>
            <option value={5}>每 5 分钟</option>
            <option value={15}>每 15 分钟</option>
          </select>
        </div>
        <div className="field-row">
          <span className="field-label">提醒 / 告急</span>
          <div className="field-inline">
            <input
              type="number"
              min={10}
              max={95}
              className="input-control"
              value={warnPct}
              onChange={(e) => setWarnPct(Number(e.target.value))}
            />
            <input
              type="number"
              min={20}
              max={100}
              className="input-control"
              value={critPct}
              onChange={(e) => setCritPct(Number(e.target.value))}
            />
          </div>
        </div>
      </div>

      {error && <div className="status-note" style={{ color: 'var(--status-danger)' }}>{error}</div>}

      <div className="settings-actions">
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>
          取消
        </button>
        <button type="button" className="btn-primary" onClick={handleSubmit} disabled={saving}>
          {saving ? '保存中...' : '保存并刷新'}
        </button>
      </div>
    </div>
  );
}
