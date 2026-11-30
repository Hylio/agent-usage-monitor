import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  collectUsage,
  saveConfigPatch,
  toPublicConfig,
  type ConfigUpdatePatch,
} from '@agent-usage/collector';

const APP_URI = 'ui://agy-usage/app.html';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveAppHtmlPath(): string {
  if (process.env.AGY_USAGE_APP_HTML && fs.existsSync(process.env.AGY_USAGE_APP_HTML)) {
    return process.env.AGY_USAGE_APP_HTML;
  }
  const sibling = path.join(__dirname, 'app.html');
  if (fs.existsSync(sibling)) return sibling;
  const monorepoHtml = path.resolve(__dirname, '../../ui/dist-mcp/index.html');
  if (fs.existsSync(monorepoHtml)) return monorepoHtml;
  return sibling;
}

function summarizeAntigravityText(payload: Awaited<ReturnType<typeof collectUsage>>): string {
  const agy = payload.providers[0];
  if (!agy) return '未获取到 Antigravity 用量数据。';
  const parts: string[] = [];
  if (agy.membership.planName) parts.push(`套餐: ${agy.membership.planName}`);
  if (agy.quotaBars[0]) {
    parts.push(`配额: ${agy.quotaBars[0].valueText ?? `${agy.quotaBars[0].remainingPercent}% 可用`}`);
  }
  parts.push(`今日消耗: ${agy.localStats.todayTokens.toLocaleString()} tokens`);
  parts.push(`近 7 天: ${agy.localStats.weekTokens.toLocaleString()} tokens`);
  if (typeof agy.membership.daysRemaining === 'number') {
    parts.push(`会员剩余: ${agy.membership.daysRemaining} 天`);
  }
  return parts.join(' | ');
}

const server = new McpServer({
  name: 'agy-usage-monitor',
  version: '0.1.0',
});

// UI Resource (single-file HTML bundle)
server.registerResource(
  'agy-usage-app',
  APP_URI,
  {
    title: 'Antigravity 用量监控',
    description: 'Antigravity 实时模型配额、本地 Token 趋势与会员到期监控面板',
    mimeType: 'text/html;profile=mcp-app',
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const htmlPath = resolveAppHtmlPath();
    const html = fs.existsSync(htmlPath)
      ? fs.readFileSync(htmlPath, 'utf-8')
      : '<!doctype html><html><body><p>未找到 UI 文件 (app.html)，请先构建。</p></body></html>';
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: 'text/html;profile=mcp-app',
          text: html,
        },
      ],
    };
  }
);

// Primary Entrypoint Tool (Aux Pane + Global Sidebar + Chat callable)
server.registerTool(
  'open_antigravity_usage',
  {
    title: '用量监控',
    description: '打开 Antigravity 用量监控面板，查看各模型池剩余配额、重置倒计时、本机 Token 消耗趋势与会员到期时间。',
    inputSchema: {},
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: '用量监控' },
          { type: 'global', title: '用量监控' },
        ],
      },
    },
  },
  async () => {
    const payload = await collectUsage(['antigravity']);
    return {
      content: [
        {
          type: 'text',
          text: summarizeAntigravityText(payload),
        },
      ],
      structuredContent: payload as unknown as Record<string, unknown>,
    };
  }
);

// App-only refresh tool (hidden from model)
server.registerTool(
  'app_refresh_antigravity_usage',
  {
    title: '刷新 Antigravity 用量',
    description: '供 MCP App 界面调用的刷新接口',
    inputSchema: {},
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async () => {
    const payload = await collectUsage(['antigravity']);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: payload as unknown as Record<string, unknown>,
    };
  }
);

// App-only config save tool (hidden from model)
const MembershipPatchSchema = z.object({
  expiresAt: z.string().optional(),
  renewalCycle: z.enum(['monthly', 'yearly', 'one-time']).optional(),
  planLabel: z.string().optional(),
});

const ProviderPatchSchema = z.object({
  membership: MembershipPatchSchema.optional(),
});

server.registerTool(
  'app_save_monitor_config',
  {
    title: '保存用量监控设置',
    description: '供 MCP App 界面保存会员到期日、刷新周期与阈值配置',
    inputSchema: {
      refreshIntervalMinutes: z.number().optional(),
      warningThresholdPercent: z.number().optional(),
      criticalThresholdPercent: z.number().optional(),
      providers: z
        .object({
          antigravity: ProviderPatchSchema.optional(),
        })
        .optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    const updated = saveConfigPatch(args as ConfigUpdatePatch);
    const pub = toPublicConfig(updated);
    return {
      content: [{ type: 'text', text: 'saved' }],
      structuredContent: { config: pub } as unknown as Record<string, unknown>,
    };
  }
);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`agy-usage-monitor MCP server error: ${String(err)}\n`);
  process.exit(1);
});
