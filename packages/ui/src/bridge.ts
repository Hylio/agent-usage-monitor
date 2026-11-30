import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import type { PublicMonitorConfig, UsageDashboardPayload } from '@agent-usage/shared-types';

declare const __APP_TARGET__: 'mcp-app' | 'tray-win';

export interface ConfigPatchPayload {
  refreshIntervalMinutes?: number;
  warningThresholdPercent?: number;
  criticalThresholdPercent?: number;
  providers?: Record<
    string,
    {
      membership?: {
        expiresAt?: string;
        renewalCycle?: 'monthly' | 'yearly' | 'one-time';
        planLabel?: string;
      };
      sessionCookie?: string;
    }
  >;
}

export interface UsageBridge {
  target: 'mcp-app' | 'tray-win';
  connect: (onData: (payload: UsageDashboardPayload) => void) => Promise<void>;
  refresh: () => Promise<UsageDashboardPayload>;
  saveConfig: (patch: ConfigPatchPayload) => Promise<PublicMonitorConfig>;
}

interface WebView2Host {
  postMessage: (msg: unknown) => void;
  addEventListener: (type: 'message', listener: (ev: { data: unknown }) => void) => void;
}

function getWebView2(): WebView2Host | null {
  const w = window as unknown as { chrome?: { webview?: WebView2Host } };
  return w.chrome?.webview ?? null;
}

function extractStructuredPayload(result: unknown): UsageDashboardPayload | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as { structuredContent?: unknown; content?: Array<{ type?: string; text?: string }> };
  if (r.structuredContent && typeof r.structuredContent === 'object') {
    const sc = r.structuredContent as Partial<UsageDashboardPayload>;
    if (Array.isArray(sc.providers)) return sc as UsageDashboardPayload;
  }
  if (Array.isArray(r.content)) {
    for (const item of r.content) {
      if (item.type === 'text' && item.text) {
        try {
          const parsed = JSON.parse(item.text) as Partial<UsageDashboardPayload>;
          if (Array.isArray(parsed.providers)) return parsed as UsageDashboardPayload;
        } catch {
          // Not JSON text
        }
      }
    }
  }
  return null;
}

function createMcpBridge(): UsageBridge {
  const app = new McpApp({ name: 'Antigravity Usage Monitor', version: '0.1.0' }, {});
  let connected = false;

  return {
    target: 'mcp-app',
    async connect(onData) {
      if (connected) return;
      app.ontoolresult = (result) => {
        const payload = extractStructuredPayload(result);
        if (payload) onData(payload);
      };
      app.onhostcontextchanged = (ctx) => {
        if (ctx.theme) applyDocumentTheme(ctx.theme);
        if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
      };
      await app.connect();
      connected = true;
      const ctx = app.getHostContext();
      if (ctx?.theme) applyDocumentTheme(ctx.theme);
      if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    },
    async refresh() {
      const res = await app.callServerTool({
        name: 'app_refresh_antigravity_usage',
        arguments: {},
      });
      const payload = extractStructuredPayload(res);
      if (!payload) throw new Error('未能解析用量数据');
      return payload;
    },
    async saveConfig(patch) {
      const res = await app.callServerTool({
        name: 'app_save_monitor_config',
        arguments: patch as Record<string, unknown>,
      });
      const r = res as { structuredContent?: { config?: PublicMonitorConfig } };
      if (r.structuredContent?.config) return r.structuredContent.config;
      throw new Error('保存配置失败');
    },
  };
}

function createWebView2Bridge(): UsageBridge {
  let reqId = 1;
  const pending = new Map<
    number,
    { resolve: (val: unknown) => void; reject: (err: Error) => void }
  >();
  let dataListener: ((payload: UsageDashboardPayload) => void) | null = null;
  let initialized = false;

  function sendRequest<T>(type: string, payload?: unknown): Promise<T> {
    const wv = getWebView2();
    if (!wv) {
      return Promise.reject(new Error('WebView2 宿主未连接'));
    }
    const id = reqId++;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, {
        resolve: (v) => resolve(v as T),
        reject,
      });
      wv.postMessage({ id, type, payload });
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error('请求超时'));
        }
      }, 20000);
    });
  }

  return {
    target: 'tray-win',
    async connect(onData) {
      dataListener = onData;
      if (initialized) return;
      initialized = true;
      const wv = getWebView2();
      if (!wv) return;

      wv.addEventListener('message', (ev) => {
        const msg =
          typeof ev.data === 'string'
            ? (JSON.parse(ev.data) as Record<string, unknown>)
            : (ev.data as Record<string, unknown>);
        if (!msg || typeof msg !== 'object') return;

        if (msg.type === 'usagePush' && msg.payload && dataListener) {
          dataListener(msg.payload as UsageDashboardPayload);
          return;
        }
        const id = typeof msg.id === 'number' ? msg.id : null;
        if (id !== null && pending.has(id)) {
          const entry = pending.get(id)!;
          pending.delete(id);
          if (msg.ok) {
            entry.resolve(msg.result);
          } else {
            entry.reject(new Error(String(msg.error || '操作失败')));
          }
        }
      });

      const initial = await sendRequest<UsageDashboardPayload>('refresh');
      if (initial && dataListener) dataListener(initial);
    },
    async refresh() {
      return sendRequest<UsageDashboardPayload>('refresh');
    },
    async saveConfig(patch) {
      return sendRequest<PublicMonitorConfig>('saveConfig', patch);
    },
  };
}

export function createBridge(): UsageBridge {
  return __APP_TARGET__ === 'mcp-app' ? createMcpBridge() : createWebView2Bridge();
}
