# 设计文档：yunqudev 插件 E2E 测试能力

## 1. 目标

在 yunqudev 插件中新增 E2E 测试能力，让 AI 在编码完成后询问用户是否进行 E2E 测试。用户同意后，AI：
1. 读取 task.md + **figma-docs.md**（最权威的功能说明）理解需求
2. 编写测试用例数据（test-data.json）
3. 用 `agent-browser` CLI 逐条执行测试，截图存证
4. 生成 **Linear 风格 HTML 报告**，自动在浏览器打开

## 2. 改动范围

### 新增文件

```
apps/yunqudev/
  src/scripts/
    e2eRun.ts          — agent-browser 命令包装器（CLI 入口）
    e2eReport.ts        — 生成 Linear HTML 报告（CLI 入口）
  src/utils/
    e2eReport.ts        — 报告生成核心逻辑
  assets/
    e2e-report/
      template.css       — Linear 风格报告样式
      template-body.html — 报告 HTML 骨架
      template.js        — 报告交互逻辑（过滤/搜索/lightbox）
```

### 修改文件

| 文件 | 改动 |
|------|------|
| `apps/yunqudev/opencode/plugin.ts` | 注册 `yunqudev_e2e` + `yunqudev_e2e_report` 两个工具 |
| `apps/yunqudev/skills/yunqudev/SKILL.md` | 编码完成后增加 e2e 询问 + 流程指引 |
| `apps/yunqudev/scripts/build.ts` | 确保 `assets/e2e-report/` 拷贝到 dist |

## 3. 工具设计

### 3.1 yunqudev_e2e（agent-browser 命令包装器）

**目的**：AI 通过此工具执行 agent-browser 命令，统一封装，返回结构化结果。

**参数**：
```typescript
{
  command: string        // agent-browser 子命令，如 "open"、"click"、"fill"、"snapshot"、"screenshot"
  args?: string[]        // 子命令参数
  url?: string           // open 时使用的 URL（便捷参数，拼到 args 前）
  selector?: string      // fill/click 时的选择器
  value?: string         // fill 时的值
  screenshotPath?: string // screenshot 时的输出路径
  wait?: number          // wait 命令的毫秒数
}
```

**行为**：调用 `agent-browser <command> [args]`，捕获 stdout/stderr/exit code，返回 JSON。

**返回**：
```json
{
  "ok": true,
  "code": 0,
  "stdout": "...",
  "stderr": "..."
}
```

### 3.2 yunqudev_e2e_report（Linear HTML 报告生成器）

**目的**：AI 执行完所有测试用例后，传入测试数据 + 截图证据映射，生成 Linear 风格 HTML 报告并自动打开。

**参数**：
```typescript
{
  tbId: string                  // 任务 ID
  testData: string              // JSON 字符串：测试用例数组
  evidenceMap: string           // JSON 字符串：用例ID → 截图文件映射
  title?: string                // 报告标题（默认从 tbId 生成）
}
```

**行为**：
1. 读取插件 `assets/e2e-report/` 下的模板文件（template.css/js/body.html）
2. 将 testData + evidenceMap 注入模板
3. 写入 `.yunqudev/workflow/<tbId>/test-report/report-linear.html`
4. 同时写出 `test-data.json`（可重新生成报告）
5. 用 `open`（macOS）自动在浏览器中打开报告

**报告数据格式**（testData 数组元素）：
```typescript
{
  module: string       // 模块名，如 "用户导入"
  id: string           // 用例编号，如 "TC-U-001"
  priority: 'P0' | 'P1' | 'P2'
  auto: '已覆盖' | '手动' | '待后端'
  status: 'pass' | 'fail' | 'pending' | 'blocked'
  assignee: string
  title: string        // 用例标题
  tags: string[]
  given: string        // 前置条件
  when: string[]       // 操作步骤
  then: string         // 预期结果
}
```

**evidenceMap 格式**：
```typescript
{
  "TC-U-001": [
    { "file": "screenshots/TC-U-001-login.png", "label": "登录页" }
  ]
}
```

## 4. SKILL.md 流程

在编码完成后（进入「准备提交」前）的关卡处，新增 e2e 询问：

```
编码完成 → 询问用户是否提交
  → 是 → 询问是否进行 E2E 测试
    → 是 → AI 读 task.md + figma-docs.md → 编写测试用例 → 执行 e2e → 生成报告 → 继续提交流程
    → 否 → 继续提交流程
  → 否 → 继续编码
```

### E2E 测试子流程

1. **理解需求**：读 task.md + figma-docs.md（如有），提取功能点
2. **编写测试用例**：按 test-data.json 格式编写，覆盖 P0/P1 用例
3. **准备测试环境**：确保 dev server 运行（询问用户端口），确保 agent-browser 可用
4. **逐条执行**：
   - 调 `yunqudev_e2e` 执行 agent-browser 命令
   - 每条用例执行后截图，存到 `.yunqudev/workflow/<tbId>/test-report/screenshots/`
   - 根据结果更新用例 status（pass/fail）
5. **生成报告**：调 `yunqudev_e2e_report`，传入 testData + evidenceMap，自动打开 HTML 报告
6. **汇报**：向用户展示通过率，失败的用例说明原因

## 5. 报告模板

直接复用 LTNQ-20276 的 Linear 风格模板（template.css/js/body.html），做以下调整：
- 去除硬编码的 `testData`/`evidenceMap`，改为运行时注入
- 保留：暗/亮主题切换、模块过滤、优先级过滤、搜索、截图 lightbox
- 报告标题从参数注入

## 6. 构建与打包

- `assets/e2e-report/` 下的模板文件通过 build.ts 的 `cpSync` 拷贝到 `dist/opencode/assets/e2e-report/`
- `e2eRun.ts` 和 `e2eReport.ts` 跟其他 scripts 一样被 esbuild 打包到 `dist/opencode/scripts/`
- 运行时 `e2eReport.ts` 用 `import.meta.url` 定位 `assets/e2e-report/` 目录

## 7. 风险点

- **agent-browser 依赖**：用户机器需已安装 agent-browser CLI，否则 e2e 命令失败（报错提示安装）
- **dev server 端口**：AI 需询问用户前端 dev server 的端口（默认 3000）
- **测试数据准备**：部分测试可能需要特定的测试文件（如 xlsx），AI 需动态生成
