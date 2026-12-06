# AGY Copilot Money

[English](./README.md) | 简体中文

一款**本地优先（Local-First）**、采用 Copilot Money 风格的个人财务账本与 **MCP App**，专为 [Antigravity](https://antigravity.google) 构建。你的所有账户余额、交易记录、分类预算、投资持仓、订单小票与自动分类规则均保存在本机 SQLite 数据库中，绝不上传至任何第三方服务器。

## 核心功能

- **财务总览与消费节奏（Spending Pace）**：每日累计支出曲线 vs. 预算节奏、净资产快照、信用卡额度使用率、近期周期账单，以及支持键盘快速过账的 **待审核（To Review）** 队列（`J`/`K` 上下移动、`C` 改分类、`R` 审核、`Enter` 编辑）。
- **多月现金流与储蓄率**：月度收入 vs. 支出趋势、净储蓄率、当月进行中（MTD）状态标识，以及可点击下钻的 6–12 个月分类趋势图。
- **结转分类预算与多条件自动规则**：支持自定义分类分组、累计自动结转（可自定义 `rollover_start_month` 与期初 `rollover_balance`）、不计入预算的特殊分类（如税务），以及多条件自动分类规则（组合商户名、`raw_merchant`、备注、金额区间、账户、收支方向、重命名与自动标签）。
- **交易明细与 AA / 报销抵扣**：基于 SQLite 的全量检索与分页加载（`app_query_transactions`）、精确标签筛选、两步式交易**拆分（Split）**与**撤销拆分（Unsplit）**、跨月 AA / 报销金额抵扣关联，以及带公式注入防护的条件筛选 CSV 导出。
- **订单小票解析与自动匹配**：支持解析 Amazon、Venmo、Costco、Target、Apple 与 Gmail 订单小票，按 ±5 天与金额模糊匹配银行扣款、自动写入商品摘要备注，并一键按小票商品明细精确拆分至分。
- **周期账单与日历视图**：自动识别与手动管理每周、每两周、每月、每季度及每年的固定账单，追踪 `已支付` / `即将到期` / `已逾期` / `已跳过` 状态，提供月历视图与基于历史中位数的涨价预警。
- **投资组合全景与 S&P 500 基准对比**：多券商持仓汇总、跨账户资产类别配置、单账户历史余额曲线，以及投资组合与 S&P 500（`SPY`）的走势对比。
- **储蓄目标与手动资产负债**：支持绑定账户或手动记账的储蓄目标，以及房产、车辆、贷款等手动资产/负债管理与历史净资产快照。
- **智能异常提醒、周期简报与自动同步**：自动检测超预算、账单涨价、重复扣款等异常；生成每周/每月 Markdown & HTML 财务简报；可选创建 Gmail 草稿、配置 macOS `launchd` LaunchAgent 后台定时同步，并支持与 Notion 财务中心双向同步。
- **Antigravity MCP App 桥接与中英双语界面（`EN / 中文`）**：打包为单文件 React 19 应用（`dist/app.html`），在严格 CSP `sandbox="allow-scripts"` iframe（侧边栏 `aux_pane` 或全屏页面）内流畅运行，原生适配浅色/深色宿主主题，内置一键 **English / 简体中文** 切换、面板内命令栏与划词上下文工具条。

## 项目架构

```text
agy_copilot/
├── plugin.json                     # Antigravity 插件清单
├── mcp_config.json                 # MCP stdio 服务入口（server/mcp.mjs）
├── skills/agy-copilot/SKILL.md     # 端到端多源同步与过账 Skill 指南
├── server/
│   ├── db.mjs                      # 本地 SQLite Schema（node:sqlite）、查询聚合与个人规则加载器
│   ├── ingest.mjs                  # ChatGPT/Plaid JSON、Robinhood 快照、CSV 与行情历史导入及周期账单识别
│   ├── mutations.mjs               # 原子化 CRUD、拆分/撤销拆分、自动规则、AA 报销关联与 CSV 导出
│   ├── receipts.mjs                # 订单小票解析器、模糊匹配与逐项拆分计算
│   ├── insights.mjs                # 智能简报（Markdown/HTML）与 Notion 财务中心格式化
│   ├── scheduler.mjs               # 收件箱自动导入、按周期去重的简报草稿与 macOS LaunchAgent
│   ├── tool_dispatch.mjs           # MCP App 共享工具分发层
│   ├── mcp.mjs                     # Model Context Protocol stdio 服务 + Ext-Apps UI 资源
│   ├── dev_server.mjs              # 本地浏览器预览 HTTP 服务（Token 鉴权 + OS 命令沙箱保护）
│   └── cli.mjs                     # 导入、终端摘要、简报与自动同步 CLI
├── ui/                             # React 19 + TypeScript + Vite 单文件前端（构建产物 dist/app.html）
├── data/
│   └── personal_rules.example.json # 纳入 Git 跟踪的个人规则示例模板（虚构占位数据）
└── tests/                          # 单元测试、严格 CSP iframe QA 与无头 Chrome 端到端 QA
```

## 本地隐私与个人规则分离

本仓库严格执行**公开代码与私有数据分离**：

- `data/` 目录下的所有私有数据（包括 `data/copilot.db*`、`data/personal_rules.json`、`data/imports/`、`data/digests/`、`data/reports/`、`data/exports/`、`data/inbox/`、`data/logs/`）均已通过 `.gitignore` 排除，永不进入版本控制。
- Git 中仅保留 `data/personal_rules.example.json` 作为完全虚构的示例模板。
- 如需配置个人的雇主工资、房东、学校或本人同名互转规则而无需修改源码，请在本地复制该模板：

```bash
cp data/personal_rules.example.json data/personal_rules.json
```

在本地编辑 `data/personal_rules.json`，按需填写你的 `rules`、`self_transfer_patterns`、`recurring_merchants` 和 `extra_keywords`。服务端启动时会自动从 `<DATA_DIR>/personal_rules.json` 加载；若文件不存在则会安全回退为空列表。

## 环境要求与快速开始

- **Node.js `>= 22.5.0`**（使用内置 `node:sqlite` 模块）
- **npm**（用于安装依赖并构建前端单文件产物）

```bash
# 1. 安装依赖
npm install

# 2. 构建单文件 MCP App 前端包（生成 dist/app.html）
npm run build:ui

# 3. （可选）启动本地浏览器预览服务
npm run serve
```

### 作为 Antigravity 插件安装

在 Antigravity 的 Plugins Manager 中指向本仓库目录（自动读取 `plugin.json` 与 `mcp_config.json`），或直接启动 MCP 服务：

```bash
npm run mcp
```

可选环境变量：
- `AGY_COPILOT_DB`：SQLite 账本文件路径（默认 `<repo>/data/copilot.db`）
- `AGY_COPILOT_DATA_DIR`：数据目录，用于存放导入文件、简报、导出、日志及 `personal_rules.json`
- `AGY_COPILOT_HTML`：构建后的单文件 UI HTML 路径（默认 `<repo>/dist/app.html`）
- `AGY_DEV_ALLOW_OS=1`：在本地预览 `dev_server.mjs` 中显式启用本机 OS 操作（如 Gmail 草稿 / LaunchAgent）

### 常用 CLI 命令

```bash
npm run ingest   # 从 data/imports/ 导入 JSON / CSV 数据
npm run summary  # 在终端打印账本财务摘要
npm run digest   # 生成周报 / 月报简报
```

## 测试与质量验证

所有单元测试与浏览器端到端 QA 均在隔离的临时数据库中运行；如果全新克隆后本地尚无 `data/copilot.db`，测试脚本会自动生成一套多月合成演示数据：

```bash
# TypeScript 类型检查
npm run typecheck

# 单元测试与 MCP 集成测试（Node 内置测试运行器）
npm test

# 完整 QA 门禁（类型检查 + 单元测试 + 无头 Chrome 严格 CSP iframe QA）
npm run qa

# 全视口桌面端 + 侧边栏（380/420/460/1280px，浅色 & 深色主题）浏览器 E2E 巡检
node tests/browser_qa.mjs
```

## 开源协议

[MIT](./LICENSE)
