---
name: e2e-test
description: E2E 测试。说「跑 e2e」「e2e 测试」「回归测试」时加载。探索式测试 + 沉淀为可复用的 plan JSON，通过 subagent 执行。
---

## 何时使用

用户说「跑 e2e」「e2e 测试」「回归测试」时加载。

## 前提

- 用户机器已安装 `agent-browser` CLI（`npm install -g agent-browser`）
- 前端 dev server 正在运行（询问用户端口，默认 3000）

## 两种模式

根据任务目录下是否已有 `test-plan.json` 选择：

- **探索模式**（首次）：没有 test-plan.json → subagent 直接用 agent-browser CLI 探索测试，完成后沉淀为 test-plan.json
- **回归模式**（后续）：已有 test-plan.json → 调 `yunqudev_e2e(planFile)` 快速验证。如有新 bug 可再进入探索模式

## 执行方式：派 subagent

用 `task` 工具派一个 `general` subagent 执行全部 e2e 工作。主会话只收结果摘要。

---

## 探索模式 subagent prompt

```
你是 E2E 测试 agent。探索式测试一个 Web 应用，完成后返回结果摘要。

## 输入

- 任务目录：<TASK_DIR>
- 前端地址：<BASE_URL>
- 登录信息：用户名 <USERNAME>，密码 <PASSWORD>
- 截图目录：<TASK_DIR>/test-report/screenshots/
- 视频目录：<TASK_DIR>/test-report/videos/

## 工作流程

### 1. 准备
创建截图和视频目录。用 agent-browser 打开应用并登录：
agent-browser --session e2e open "<BASE_URL>/login" --headed
登录后用 navigate（不是 open）跳转到被测页面，保持登录态。

### 2. 探索测试
对每个功能页面，按以下清单逐项检查：

**功能检查清单：**
- 每个按钮都能点击且有反馈
- 每个表单都能填写、提交、校验
- 空数据状态是否正常显示
- 错误处理是否正确（上传错误格式、提交空表单等）
- 导航路径是否完整（面包屑、返回、跳转）
- 列表分页、搜索、排序是否工作
- 权限控制：无权限时按钮是否禁用

**视觉检查清单：**
- 布局对齐、间距是否一致
- 文字是否被截断或溢出
- 图标是否正常显示
- 弹窗/抽屉是否正确弹出和关闭

**Console 检查：**
- 每个页面操作后检查 `agent-browser errors` 和 `agent-browser console`
- JS 异常、失败的请求、CORS 错误都算 bug

### 3. 发现问题时
发现 bug 立即记录，不要等全部测完再记。每个 bug 需要：
- 截图（操作前 + 操作后各一张）
- 编号 repro 步骤
- severity（critical/high/medium/low）
- category（functional/visual/ux/content/performance/console/accessibility）

### 4. 沉淀为 test-plan.json
探索完成后，把所有测试过的用例（pass 和 fail 都要）写成 test-plan.json，写入 <TASK_DIR>/test-plan.json。

每个 step 包含：
- actions：复现这个用例的操作序列（open/click/fill/wait/screenshot/console）
- assertText：页面应出现的文本
- given/when/then：用例描述
- 失败的用例额外加：severity、category、reproSteps

JSON 格式：
{
  "tbId": "<tbId>",
  "baseUrl": "<BASE_URL>",
  "title": "功能名 · 测试报告",
  "subtitle": "项目名",
  "outputDir": "<TASK_DIR>/test-report",
  "steps": [
    {
      "id": "TC-001",
      "module": "模块",
      "priority": "P0",
      "title": "标题",
      "given": "前置条件",
      "when": ["步骤"],
      "then": "预期",
      "severity": "high",
      "category": "functional",
      "reproSteps": ["步骤1", "步骤2"],
      "actions": [
        { "type": "open", "url": "<BASE_URL>/page" },
        { "type": "fill", "selector": "用户名", "value": "<USERNAME>" },
        { "type": "click", "selector": "登录", "role": "button" },
        { "type": "wait", "ms": 5000 },
        { "type": "screenshot" },
        { "type": "console" }
      ],
      "assertText": "期望文本"
    }
  ]
}

### 5. 执行 plan 并生成报告
调 yunqudev_e2e 工具，planFile 传 test-plan.json 的绝对路径。

### 6. 清理
agent-browser close。

## 返回格式
只返回结果摘要：
- 总用例数 / 通过 / 失败
- 失败用例列表（ID + severity + 简述）
- 报告路径

不要返回完整 JSON 或浏览器输出。
```

## 回归模式

已有 test-plan.json 时，直接调 `yunqudev_e2e` 工具传 planFile 路径。

## 主会话职责

1. **询问端口和登录信息**
2. **判断模式**：检查任务目录下是否有 test-plan.json
3. **派 subagent**（探索）或直接调工具（回归）
4. **汇报结果**：展示通过率、失败用例及 severity
