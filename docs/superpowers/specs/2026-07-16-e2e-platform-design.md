# E2E 测试管理平台设计

## 概述

一个新的 monorepo app（`apps/e2e-platform`），是一个包含前端和后端的完整平台，用于管理基于 Midscene.js 的 E2E 测试用例。平台支持用例 CRUD、AI 辅助生成导入（通过 OpenAPI）、headless 执行、结果查看和报告展示。

## 需求摘要

- **核心场景**：用例管理 + 执行平台（Web UI）
- **测试目标**：内部 Web 产品
- **用例创建**：通过 OpenAPI 外部 AI 生成，导入平台后可在 Web UI 编辑
- **用例格式**：结构化 JSON 步骤
- **测试引擎**：Midscene.js（`@midscene/web/puppeteer`）
- **执行模式**：MVP 先 headless，后续可扩展为可见模式
- **技术栈**：Fastify（后端）+ React 19 + shadcn/ui（Radix + Tailwind）+ SQLite（better-sqlite3）
- **部署**：Docker 单容器
- **MVP 范围**：基础平台 — 用例 CRUD + 测试套件 + 执行 + 报告查看 + OpenAPI 导入

## 架构

### 单体 App 结构

```
apps/e2e-platform/
├── package.json              # @yq-workflow/e2e-platform
├── tsconfig.json
├── Dockerfile
├── server/                   # Fastify 后端
│   ├── index.ts              # 服务入口，启动 Fastify，注册路由，托管静态文件
│   ├── routes/               # API 路由
│   │   ├── cases.ts          # 用例 CRUD
│   │   ├── suites.ts         # 测试套件管理
│   │   ├── runs.ts           # 执行 + 结果 + SSE 流
│   │   └── import.ts         # OpenAPI 用例导入
│   ├── services/             # 业务逻辑
│   │   ├── runner.ts         # Midscene 执行引擎
│   │   ├── report.ts         # Midscene 报告解析/存储
│   │   └── importer.ts       # 用例导入转换
│   ├── db/
│   │   ├── schema.ts         # SQLite schema 定义 + 迁移
│   │   └── index.ts          # better-sqlite3 连接
│   └── env.ts                # 配置（端口、AI 模型 key、数据库路径等）
├── web/                      # React 19 前端
│   ├── vite.config.ts        # 开发时代理到 Fastify，生产构建到 dist/
│   ├── index.html
│   └── src/
│       ├── App.tsx           # 路由 + 布局
│       ├── pages/
│       │   ├── CaseList.tsx  # 用例列表（表格、筛选、批量操作）
│       │   ├── CaseEditor.tsx# 用例编辑器（步骤可视化编辑 + JSON 切换）
│       │   ├── SuiteList.tsx # 套件列表
│       │   ├── RunList.tsx   # 执行历史
│       │   ├── RunDetail.tsx # 执行详情（步骤结果 + 截图 + 报告链接）
│       │   ├── Import.tsx    # 用例导入页面
│       │   └── Settings.tsx  # 系统配置
│       ├── components/        # shadcn/ui 组件 + 自定义组件
│       ├── lib/              # API client、utils
│       └── styles/           # shadcn 默认样式
└── shared/                   # 前后端共享类型
    └── types.ts              # TestCase, TestStep, RunResult 等
```

### 部署模式

- **开发**：Fastify (:3001) + Vite dev server (:5173)，Vite 代理 API 请求到 Fastify
- **生产**：Fastify 托管 `web/dist/` 静态文件 + API + Midscene 执行引擎，单进程单端口 :3001

### 依赖

后端：
- `fastify` — Web 框架
- `@fastify/static` — 静态文件托管
- `@fastify/cors` — 跨域（开发模式）
- `better-sqlite3` — SQLite 驱动
- `puppeteer` — 浏览器自动化
- `@midscene/web` — Midscene 测试引擎
- `zod` — 请求/响应校验

前端：
- `react` / `react-dom` (v19)
- `react-router-dom` — 路由
- `tailwindcss` — 原子化 CSS
- shadcn/ui 组件（Radix UI 基础）
- `@tanstack/react-query` — 数据获取
- `vite` — 构建工具

## 数据模型

### 核心类型定义 (`shared/types.ts`)

```typescript
/** 测试步骤类型 — 对应 Midscene 的一个操作 */
type StepType =
  | 'navigate'       // 页面导航
  | 'aiAct'          // 自然语言操作（Midscene 自动规划）
  | 'aiTap'          // 点击元素
  | 'aiInput'        // 输入文本
  | 'aiAssert'       // AI 断言
  | 'aiQuery'        // 结构化数据提取
  | 'aiBoolean'      // 布尔断言
  | 'aiScroll'       // 滚动
  | 'aiKeyboardPress'// 按键
  | 'aiHover'        // 悬停
  | 'wait';          // 固定等待

interface TestStep {
  id: string;
  type: StepType;
  target?: string;          // 自然语言定位描述（如 "搜索框"）
  value?: string;           // 输入值或按键名
  assertion?: string;       // 断言描述
  prompt?: string;          // aiAct 的自然语言操作描述
  url?: string;             // navigate 类型的 URL
  durationMs?: number;      // wait 类型的等待毫秒数
}

interface TestCase {
  id: string;
  name: string;
  description?: string;
  targetUrl: string;        // 被测页面 URL
  loginRequired: boolean;
  loginSteps?: TestStep[];  // 登录步骤（执行时自动前置）
  steps: TestStep[];
  tags: string[];
  status: 'draft' | 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
}

interface TestSuite {
  id: string;
  name: string;
  description?: string;
  caseIds: string[];
  createdAt: string;
  updatedAt: string;
}

interface TestRun {
  id: string;
  suiteId?: string;
  caseIds: string[];
  status: 'pending' | 'running' | 'completed' | 'failed';
  startTime: string;
  endTime?: string;
  config: RunConfig;
  results: CaseRunResult[];
}

interface CaseRunResult {
  caseId: string;
  caseName: string;
  status: 'passed' | 'failed' | 'skipped';
  durationMs: number;
  stepResults: StepRunResult[];
  midsceneReportPath?: string;
  errorMessage?: string;
}

interface StepRunResult {
  stepId: string;
  status: 'passed' | 'failed' | 'skipped';
  screenshotBase64?: string;
  errorMessage?: string;
  aiResponse?: string;
}

interface RunConfig {
  headless: boolean;
  viewport: { width: number; height: number };
  aiModel?: string;
  timeoutMs: number;
}
```

### SQLite 表设计

| 表 | 说明 |
|---|---|
| `test_cases` | TestCase 记录，`steps`/`login_steps`/`tags` 以 JSON 字符串存储 |
| `test_suites` | TestSuite 记录，`case_ids` 以 JSON 数组存储 |
| `test_runs` | TestRun 记录，`results`/`config` 以 JSON 存储 |
| `app_settings` | 键值对存储系统配置（默认 AI 模型、目标 URL 列表等） |

数据库文件位于 `/app/data/e2e-platform.db`（Docker volume 挂载点）。

## API 设计

```
# 用例管理
GET    /api/cases              # 列表（?tag=xxx&status=active&search=xxx）
POST   /api/cases              # 创建
GET    /api/cases/:id          # 详情
PUT    /api/cases/:id          # 更新
DELETE /api/cases/:id          # 删除

# 套件管理
GET    /api/suites             # 列表
POST   /api/suites             # 创建
PUT    /api/suites/:id         # 更新
DELETE /api/suites/:id         # 删除

# 导入
POST   /api/import             # 从外部 AI 生成结果导入用例（JSON body）

# 执行
POST   /api/runs               # 创建执行 { caseIds: string[], config?: RunConfig }
GET    /api/runs               # 执行历史列表
GET    /api/runs/:id           # 执行详情（含所有步骤结果）
GET    /api/runs/:id/report    # 获取 Midscene HTML 报告

# 实时执行状态
GET    /api/runs/:id/stream    # SSE，推送执行进度

# 配置
GET    /api/config             # 系统配置
PUT    /api/config             # 更新配置
```

### 导入 API 请求体示例

```json
{
  "source": "openapi",
  "cases": [
    {
      "name": "登录功能验证",
      "description": "验证用户可以使用正确凭证登录",
      "targetUrl": "https://internal-app.example.com/login",
      "loginRequired": false,
      "steps": [
        { "type": "navigate", "url": "https://internal-app.example.com/login" },
        { "type": "aiInput", "target": "用户名输入框", "value": "testuser" },
        { "type": "aiInput", "target": "密码输入框", "value": "password123" },
        { "type": "aiTap", "target": "登录按钮" },
        { "type": "aiAssert", "assertion": "页面显示了用户头像或欢迎信息" }
      ]
    }
  ]
}
```

## Midscene 执行引擎

### 执行流程

1. 接收执行请求（`POST /api/runs`），创建 TestRun 记录（status: pending）
2. 异步启动执行：状态改为 running，通过 SSE 推送进度
3. 逐个用例执行：
   a. 启动 Puppeteer（headless 模式），创建 `PuppeteerAgent`
   b. 依次执行 `loginSteps`（如有）+ `steps`
   c. 每个 TestStep 映射到 Midscene API 调用
   d. 每步截图（base64），捕获成功/失败状态
   e. 某步失败则停止该用例后续步骤，标记用例为 failed
4. 所有用例完成后，状态改为 completed/failed，写入结果
5. Midscene 自身生成的 HTML 报告保存到 `/app/data/reports/`

### TestStep → Midscene API 映射

| StepType | Midscene API |
|---|---|
| `navigate` | `page.goto(url)` |
| `aiAct` | `agent.aiAct(prompt)` |
| `aiTap` | `agent.aiTap(target)` |
| `aiInput` | `agent.aiInput(target, { value })` |
| `aiAssert` | `agent.aiAssert(assertion)` |
| `aiQuery` | `agent.aiQuery(prompt)` — 返回值存入 `aiResponse` |
| `aiBoolean` | `agent.aiBoolean(assertion)` — false 则抛错 |
| `aiScroll` | `agent.aiScroll(target, { direction })` |
| `aiKeyboardPress` | `agent.aiKeyboardPress(target, { keyName: value })` |
| `aiHover` | `agent.aiHover(target)` |
| `wait` | `setTimeout(durationMs)` |

### SSE 实时进度

执行过程中通过 Server-Sent Events 推送事件：
- `run:start` — 执行开始
- `case:start` — 用例开始
- `step:passed` / `step:failed` — 步骤结果（含截图）
- `case:end` — 用例结束
- `run:end` — 执行结束

## 前端设计

### 页面结构

- **侧边栏导航**：用例管理、测试套件、执行历史、设置
- **CaseList**：表格展示用例（名称、目标 URL、标签、状态、最近执行结果），支持筛选和批量操作
- **CaseEditor**：核心交互页面
  - 左侧：步骤列表，可拖拽排序，每步显示类型图标 + 摘要
  - 右侧：选中步骤的详细编辑面板（根据 type 动态渲染表单）
  - 底部：JSON 预览切换
  - 顶部：targetUrl、loginRequired 开关、名称、标签编辑
- **RunList**：执行历史表格（时间、用例数、通过率、状态）
- **RunDetail**：
  - 顶部摘要：总用例数、通过/失败数、总耗时
  - 时间线视图：每个用例 → 展开步骤 → 缩略截图（点击放大）
  - Midscene 完整报告链接
- **Import**：粘贴/上传 JSON，预览用例，确认导入
- **Settings**：AI 模型配置、目标 URL 管理

### 样式

使用 shadcn/ui 默认样式（浅色/暗色主题由 shadcn 自带 CSS 变量控制）。不使用 Linear 设计系统。`DESIGN.md` 不作为本项目参考。

## Docker 部署

### Dockerfile

多阶段构建：
1. **base**：`node:20-slim`，安装 chromium + 中文字体 (`fonts-noto-cjk`)，设置 `PUPPETEER_EXECUTABLE_PATH`
2. **deps**：安装 pnpm，复制 package.json + lockfile，安装依赖
3. **build**：复制源码，构建前端（Vite）+ 后端（esbuild/tsc）
4. **prod**：仅复制 dist 产物 + node_modules，`VOLUME /app/data`，`EXPOSE 3001`

### docker-compose.yml

```yaml
services:
  e2e-platform:
    build:
      context: .
      dockerfile: apps/e2e-platform/Dockerfile
    ports:
      - "3001:3001"
    volumes:
      - e2e-data:/app/data
      - ./config.json:/app/config.json:ro
    environment:
      - MIDSCENE_MODEL_API_KEY=${AI_API_KEY}
      - MIDSCENE_MODEL_NAME=${AI_MODEL_NAME}
      - MIDSCENE_MODEL_BASE_URL=${AI_BASE_URL}
volumes:
  e2e-data:
```

### 配置

AI 模型配置通过环境变量注入（与 Midscene 文档一致）：
- `MIDSCENE_MODEL_API_KEY`
- `MIDSCENE_MODEL_NAME`
- `MIDSCENE_MODEL_BASE_URL`
- `MIDSCENE_MODEL_FAMILY`（如 `gpt-4o`、`qwen-vl` 等）

## MVP 范围

MVP 包含：
1. 用例 CRUD（含步骤编辑器）
2. 测试套件管理
3. OpenAPI 导入用例
4. Headless 执行（单用例 + 批量）
5. 执行结果查看（含截图）
6. Midscene 报告集成
7. SSE 实时执行进度
8. Docker 部署

MVP 不包含（后续迭代）：
- 定时执行 / CI 触发
- 历史趋势 / 统计看板
- 可见执行模式（VNC / 截图流）
- 多用户 / 权限管理
- 通知（钉钉 / 飞书）
