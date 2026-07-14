# E2E 报告重新生成独立化

## 背景

当前 E2E 报告生成（`generateReport`）嵌在 `runE2e` 末尾，与测试执行逻辑耦合在 `src/utils/e2eRun.ts` 中。每次调整报告样式或应用新功能都必须重跑完整 E2E 测试（agent-browser 逐条执行 + 截图 + 断言），耗时且不必要。

## 目标

将报告生成拆分为独立 CLI 入口，复用已有的 `test-data.json` + `screenshots/` 数据源，实现不重跑测试即可重新生成 HTML 报告。

## 架构

### 文件结构

```
src/scripts/
  e2eRun.ts       — E2E 执行入口（不变）
  e2eReport.ts    — [新] 报告重生成入口
src/utils/
  e2eRun.ts       — 测试执行逻辑（不变）
  e2eReport.ts    — 报告生成逻辑（不变，被两个 scripts 共用）
```

### 数据流

```
e2eRun.ts  →  runE2e()  →  test-report/
                                 ├─ test-data.json   （meta + testData + evidenceMap）
                                 ├─ screenshots/     （截图文件）
                                 ├─ videos/          （录屏文件）
                                 └─ report-linear.html

e2eReport.ts  →  读 test-report/test-data.json
                 + 读 test-report/screenshots/ → inlineEvidence base64
                 →  generateReport()
                 →  覆盖 report-linear.html → 打开浏览器
```

### 目录约定

所有 e2e 产物统一放在 `.yunqudev/workflow/<tbId>/test-report/` 下。重新生成时传入该目录路径。

## CLI 接口

### 新脚本 `src/scripts/e2eReport.ts`

```bash
# 基本用法：传入 test-report 目录路径
node e2eReport.js --dir .yunqudev/workflow/LTNQ-xxx/test-report/

# 可选覆盖标题/副标题
node e2eReport.js --dir <path> --title "新标题" --subtitle "新副标题"
```

### 数据读取逻辑

1. 读取 `<dir>/test-data.json`，解析出 `meta`（title, subtitle, taskId, date）、`testData`、`evidenceMap`
2. 如果 CLI 传了 `--title` / `--subtitle`，覆盖 meta 中对应字段
3. 调用 `generateReport({ outputDir: <dir>, title, subtitle, taskId, testData, evidenceMap })`
4. `generateReport` 内部 `inlineEvidence` 会从 `<dir>/screenshots/` 读取截图文件转 base64

### 输出

- 覆盖 `<dir>/report-linear.html`
- 覆盖 `<dir>/test-data.json`（如果 title/subtitle 被覆盖，meta 字段同步更新）
- 自动打开浏览器（macOS `open`）

### 错误处理

- `test-data.json` 不存在 → 输出 `{ ok: false, error: "目录中未找到 test-data.json" }` + exit 1
- JSON 解析失败 → 输出 `{ ok: false, error: "test-data.json 格式无效: <detail>" }` + exit 1
- `generateReport` 内部已有 fallback：截图文件不存在时保留原始相对路径

## Plugin 工具

在 `plugin.ts` 注册新工具 `yunqudev_e2e_report`：

```typescript
yunqudev_e2e_report: tool({
  description:
    'E2E 报告重新生成：读取已有 test-report 目录（test-data.json + 截图），重新生成 HTML 报告。用于调整报告样式或应用新功能时无需重跑测试。',
  args: {
    dir: tool.schema.string(),
    title: tool.schema.string().optional(),
    subtitle: tool.schema.string().optional(),
  },
  async execute(args) {
    const cmd = ['--dir', args.dir]
    if (args.title) cmd.push('--title', args.title)
    if (args.subtitle) cmd.push('--subtitle', args.subtitle)
    return fmt(await run('e2eReport.js', cmd))
  },
}),
```

## 不改动的部分

- `src/utils/e2eReport.ts`（`generateReport` 函数）— 签名和实现不变，已是自包含的
- `src/utils/e2eRun.ts`（`runE2e` 函数）— 末尾仍调用 `generateReport`，首次执行需要产出报告
- `src/scripts/e2eRun.ts` — 不变
- 构建脚本 `scripts/build.ts` — `collect('scripts')` 自动拾取新增的 `e2eReport.ts`，无需手动配置
- `assets/e2e-report/` 模板文件 — 不变

## 涉及文件

| 文件 | 操作 |
|------|------|
| `src/scripts/e2eReport.ts` | 新增 |
| `opencode/plugin.ts` | 新增 `yunqudev_e2e_report` 工具注册 |
