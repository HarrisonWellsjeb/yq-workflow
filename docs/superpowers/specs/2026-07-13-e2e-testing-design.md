# 设计文档：yunqudev 插件 E2E 测试能力

## 1. 目标

在 yunqudev 插件中新增 **一个** `yunqudev_e2e` 工具，让 AI 在编码完成后询问用户是否进行 E2E 测试。用户同意后，AI：
1. 读取 task.md + **figma-docs.md**（最权威的功能说明）理解需求
2. 编写测试用例数据（含 agent-browser 操作步骤）
3. 调用 `yunqudev_e2e` 一次传入全部用例 — 工具内部逐条执行 agent-browser、截图、判定结果、生成 Linear HTML 报告、自动打开浏览器

## 2. 改动范围

### 新增文件

```
apps/yunqudev/
  src/scripts/
    e2eRun.ts                  — CLI 入口，接收测试计划 JSON，驱动 agent-browser 执行 + 生成报告
  src/utils/
    e2eRun.ts                   — 核心逻辑：逐条执行 agent-browser + 截图 + 报告生成
    e2eReport.ts                — Linear HTML 报告渲染（读模板 → 注入数据 → 写 HTML）
  assets/
    e2e-report/
      template.css              — Linear 风格报告样式（从 LTNQ-20276 复用）
      template-body.html        — 报告 HTML 骨架
      template.js               — 报告交互逻辑（过滤/搜索/lightbox）
```

### 修改文件

| 文件 | 改动 |
|------|------|
| `apps/yunqudev/opencode/plugin.ts` | 注册 `yunqudev_e2e` 工具 |
| `apps/yunqudev/skills/yunqudev/SKILL.md` | 编码完成后增加 e2e 询问 + 流程指引 |
| `apps/yunqudev/scripts/build.ts` | 确保 `assets/e2e-report/` 拷贝到 dist |

## 3. 工具设计

### yunqudev_e2e（一体化 E2E 测试执行 + 报告生成）

**AI 只调用一次**，传入完整测试计划，工具自动完成：执行 → 截图 → 判定 → 报告 → 打开。

**参数**：
```typescript
{
  tbId: string           // 任务 ID，用于定位 .yunqudev/workflow/<tbId>/test-report/
  baseUrl: string        // 被测前端地址，如 "http://localhost:3000"
  title: string          // 报告标题，如 "批量配置功能 · 测试报告"
  steps: E2eStep[]       // 测试步骤数组（见下方）
}
```

**E2eStep 格式**（每条用例）：
```typescript
{
  id: string             // 用例编号，如 "TC-U-001"
  module: string         // 模块名，如 "用户导入"
  priority: 'P0' | 'P1' | 'P2'
  title: string          // 用例标题
  given: string          // 前置条件
  when: string[]         // 操作步骤描述
  then: string           // 预期结果
  // agent-browser 操作序列（工具内部逐条执行）
  actions: AgentBrowserAction[]
}
```

**AgentBrowserAction 格式**：
```typescript
{
  type: 'open' | 'click' | 'fill' | 'wait' | 'screenshot' | 'snapshot' | 'upload' | 'close'
    | 'record_start' | 'record_stop'
  // 各 type 对应的参数：
  url?: string           // open
  selector?: string      // click / fill / upload
  value?: string         // fill
  ms?: number            // wait
  path?: string          // screenshot（相对路径，自动拼 screenshots/ 前缀）
  filePath?: string      // upload（本地文件路径）
  videoPath?: string     // record_start
  // 断言：执行完 actions 后检查 snapshot 中是否包含指定文本
  assertText?: string    // snapshot 中应包含的文本
  assertNotText?: string // snapshot 中不应包含的文本
}
```

**行为**：
1. 创建 `.yunqudev/workflow/<tbId>/test-report/screenshots/` 目录
2. 启动浏览器（`agent-browser open`）
3. 可选开始录屏
4. 逐条用例执行：
   - 按顺序执行 `actions` 中的 agent-browser 命令
   - 执行 `assertText` / `assertNotText` 断言
   - 截图存到 `screenshots/<id>-<n>.png`
   - 断言通过 → status = "pass"，失败 → status = "fail"
   - 执行出错 → status = "fail"，记录错误信息
5. 关闭浏览器
6. 生成 Linear HTML 报告（读模板 → 注入 testData + evidenceMap → 写 `report-linear.html`）
7. 写 `test-data.json`（可重新生成报告）
8. 用 `open`（macOS）自动打开报告
9. 返回 JSON 结果（通过/失败统计 + 各用例状态）

**返回**：
```json
{
  "ok": true,
  "total": 15,
  "passed": 13,
  "failed": 2,
  "passRate": "86%",
  "reportPath": "/path/to/report-linear.html",
  "details": [
    { "id": "TC-U-001", "status": "pass", "screenshot": "screenshots/TC-U-001-1.png" },
    { "id": "TC-U-002", "status": "fail", "error": "未找到「批量配置」按钮" }
  ]
}
```

## 4. SKILL.md 流程

在编码完成后（进入「准备提交」前）的关卡处，新增 e2e 询问：

```
编码完成 → 询问用户是否提交
  → 是 → 询问是否进行 E2E 测试
    → 是 → AI 读 task.md + figma-docs.md → 编写测试计划 → 调 yunqudev_e2e → 汇报结果 → 继续提交流程
    → 否 → 继续提交流程
  → 否 → 继续编码
```

### E2E 测试子流程

1. **理解需求**：读 task.md + figma-docs.md（如有），提取功能点
2. **编写测试计划**：按 E2eStep 格式编写，每个用例包含 agent-browser 操作序列 + 断言
3. **询问端口**：询问用户前端 dev server 端口（默认 3000）
4. **一次调用**：调 `yunqudev_e2e`，传入完整测试计划
5. **汇报**：工具返回后，向用户展示通过率，失败的用例说明原因

## 5. 报告模板

直接复用 LTNQ-20276 的 Linear 风格模板（template.css/js/body.html），做以下调整：
- 去除硬编码的 `testData`/`evidenceMap`，改为运行时注入
- 保留：暗/亮主题切换、模块过滤、优先级过滤、搜索、截图 lightbox
- 报告标题从参数注入

## 6. 构建与打包

- `assets/e2e-report/` 下的模板文件通过 build.ts 的 `cpSync` 拷贝到 `dist/opencode/assets/e2e-report/`
- `e2eRun.ts` 跟其他 scripts 一样被 esbuild 打包到 `dist/opencode/scripts/`
- 运行时 `e2eRun.ts` 用 `import.meta.url` 定位 `assets/e2e-report/` 目录

## 7. 风险点

- **agent-browser 依赖**：用户机器需已安装 agent-browser CLI，工具启动时检测，不存在则报错提示安装
- **dev server 端口**：AI 需询问用户前端 dev server 的端口
- **测试数据准备**：部分测试可能需要特定的测试文件（如 xlsx），AI 需在调工具前用 bash 生成
