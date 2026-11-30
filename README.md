# Agent Usage Monitor

一套 Monorepo 双端 AI Agent 用量监控工具，共享同一套数据采集器、前端 UI 组件与本地配置：

1. **Antigravity 2.0 内置 MCP App 插件（`agy-usage-monitor`）**
   - 仅展示 Antigravity 自身用量，挂载于右侧辅助面板（Aux Pane `+` 菜单）与左侧全局侧边栏，自动跟随宿主明暗主题。
   - 展示实时模型池剩余配额、重置倒计时、本机 Token 消耗（含缓存命中率与近 7 天柱状图）及会员到期提醒。
2. **Windows 系统托盘监控程序（`AgentUsageTray`）**
   - 基于 C# (.NET 8) + WPF + Windows 系统自带 WebView2，常驻任务栏右下角托盘。
   - 同屏监控 **Antigravity / Codex / Cursor** 的实时配额、重置倒计时、近 7 天堆叠 Token 趋势图与会员到期日倒计时。
   - 支持动态托盘健康色环、悬停简报、失焦自动隐藏与开机自启动。

---

## 快速安装（推荐：直接下载 Release）

前往本仓库的 **[Releases](https://github.com/Hylio/agent-usage-monitor/releases)** 页面下载对应压缩包：

### 1. 安装 Antigravity 2.0 内置插件
- 下载 **`agy-usage-monitor-plugin.zip`**
- 解压到 `%USERPROFILE%\.gemini\config\plugins\agy-usage-monitor\`（确保目录内直接包含 `plugin.json`、`mcp_config.json`、`dist/`、`assets/`）
- 前提：本机已安装 **Node.js 22+**
- 无需重启 Antigravity，在右侧辅助面板 `+` 菜单或左侧全局栏打开 **`用量监控`** 即可。

### 2. 运行 Windows 托盘程序
- 二选一：
  - **`AgentUsageTray-win-x64-framework-dependent.zip`（轻量版，约 4 MB）**：需本机已安装 **.NET 8 Desktop Runtime** 与 **Node.js 22+**
  - **`AgentUsageTray-win-x64-self-contained.zip`（免 .NET 独立版，约 65 MB）**：无需安装 .NET，仅需 **Node.js 22+**
- 解压后双击 **`AgentUsageTray.exe`** 运行。
- **左键点击**托盘图标弹出/收起浮窗；**右键点击**可立即刷新、开启开机自启动或退出。

---

## 数据源说明与配置

| Agent | 实时配额 & 重置时间 | Token 消耗统计 | 会员到期时间 |
| :--- | :--- | :--- | :--- |
| **Antigravity** | 插件内直连本机 Language Server 状态接口，并同步快照至共享缓存供托盘读取 | 本地 `transcript.jsonl` 精确统计（含缓存命中率） | 设置中手动填写一次，自动倒计时 |
| **Codex** | 读取 `~/.codex/auth.json` 请求 `wham/usage`（5h / 7d 窗口），离线时自动回退本地会话快照 | 本地 `~/.codex/sessions/**/*.jsonl` 精确统计 | 设置中手动填写一次，自动倒计时 |
| **Cursor** | 零配置自动识别本机 `Pro` 套餐；填入 `WorkosCursorSessionToken` Cookie 后解锁周期额度与账期 | 未填 Cookie 显示本机 AI 生成次数；填入 Cookie 后拉取云端精确 Token 明细 | 填入 Cookie 后自动读取 `billingCycleEnd`，也可手动覆盖 |

> **如何获取 Cursor `WorkosCursorSessionToken`（可选）**：
> 浏览器登录 `cursor.com/dashboard` → 按 `F12` → `Application` → `Cookies` → 复制 `WorkosCursorSessionToken` 的值，粘贴到托盘浮窗右上角齿轮设置中即可。

---

## 隐私与安全声明

- 所有读取与请求均**仅在你的本机运行**，直连对应官方服务，绝不经过任何第三方中转服务器。
- 你的会员到期日与可选 Cursor Cookie 仅保存在本机 `%APPDATA%\AgentUsageMonitor\config.json`，不会写入日志，也不会暴露给对话模型上下文。
- 各家客户端内部接口与本地文件格式可能随官方版本迭代变动，如遇字段失效欢迎提 Issue 或 PR 适配。

---

## 从源码构建

### 环境要求
- Node.js `>= 22.5`（使用内置 `node:sqlite`，免 C++ 编译）
- .NET SDK `8.0`（Windows）

### 构建命令

```powershell
# 安装依赖
npm install

# 构建全部 JS/TS 包并部署 Antigravity 插件到 ~/.gemini/config/plugins/agy-usage-monitor/
npm run deploy:plugin

# 构建 Windows 托盘程序（Release）
cd apps/tray-win
dotnet build -c Release
```

### 一键打包 Release 压缩包

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/pack-release.ps1
```

产物将输出到 `release/` 目录。

---

## 目录结构

```text
agent-usage-monitor/
├── packages/
│   ├── shared-types/   # 共享 TypeScript 类型契约
│   ├── collector/      # Antigravity / Codex / Cursor 采集器与共享配置
│   ├── ui/             # 共享 React UI（同时构建 MCP App 单文件与 WebView2 静态页）
│   └── mcp-server/     # Antigravity 2.0 MCP App 服务端与插件模板
├── apps/
│   └── tray-win/       # Windows C# .NET 8 + WPF + WebView2 系统托盘应用
└── scripts/
    ├── deploy-plugin.mjs
    └── pack-release.ps1
```

## License

[MIT](./LICENSE)
