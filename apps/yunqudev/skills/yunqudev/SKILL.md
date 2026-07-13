---
name: yunqudev
description: 根据 Teambition 任务推进完整开发流程——拉任务/切分支/分析编码/提交/提MR/回写 Teambition。用户说"开始任务 <tb-id>"/"开发 <tb-id>"时加载。
---

## 何时使用

用户说「开始任务 <tb-id>」「开发 <tb-id>」「做 <tb-id>」时加载本 skill。tb-id 是 Teambition 任务短编号（形如 `LTNQ-19995`）。

## 状态机（单一真相源）

流程由 `<项目根>/.yunqudev/workflow/<tbId>/progress.json` 驱动，共 8 步。每次操作前调 `yunqudev_next` 取下一个未完成步骤。

**循环：** `yunqudev_next` → 取到步骤 → auto 步调对应工具 / 智能步亲自做后调 `yunqudev_mark` → 回循环，直到 next 返回 null。

## Todo 同步（展示层）

`progress.json` 是单一真相源，opencode 的 Todos UI 是它的镜像。每次工具调用改了 progress 后，**必须**用内置 `todowrite` 工具把 8 步 todo 同步到最新，让用户在界面看到进度。

**启动时**：`yunqudev_init` 后立即用 `todowrite` 一次性建 8 条 todo，顺序、内容、priority 固定：

| #   | content      | priority |
| --- | ------------ | -------- |
| 1   | 获取任务详情 | medium   |
| 2   | 切换分支     | medium   |
| 3   | 分析代码     | high     |
| 4   | 编码         | high     |
| 5   | 准备提交     | high     |
| 6   | 提交代码     | medium   |
| 7   | 选择评审人   | high     |
| 8   | 创建MR留痕   | medium   |

初始全 `pending`。

**状态映射**：progress `pending`→todo `pending`、`doing`→`in_progress`、`done`→`completed`、`failed`→`pending`（Todo 无 failed 态）。

**同步时机**：

- auto 步骤工具（`yunqudev_fetch`/`_branch`/`_commit`/`_post`）成功后，同步该步为 `completed`。
- 智能步骤开始前，先 `yunqudev_mark(tbId, "<步骤名>", "doing")` 并同步该 todo 为 `in_progress`。
- 智能步骤调 `yunqudev_mark(tbId, "<步骤名>", "done")` 后，同步该 todo 为 `completed`。
- **会话中途恢复**（用户重开 opencode 继续任务）：先读 `progress.json`，用 `todowrite` 重建 8 条 todo 到当前状态。

## 操作原语（工具名是跨宿主约定）

| 工具                     | 用途                                   | 类型 |
| ------------------------ | -------------------------------------- | ---- |
| `yunqudev_init`          | 初始化状态机                           | 启动 |
| `yunqudev_next`          | 查询下一步                             | 查询 |
| `yunqudev_fetch`         | 拉任务详情 → task.md                   | auto |
| `yunqudev_branch`        | 切换开发分支                           | auto |
| `yunqudev_commit`        | 组装规范 commit 并提交（需先 git add） | auto |
| `yunqudev_post`          | push + 建 MR + 回写 Teambition         | auto |
| `yunqudev_lint`          | 提交前跑 make lint（无则跳过）         | 检查 |
| `yunqudev_mark`          | 标记智能步完成                         | 状态 |
| `yunqudev_merge_members` | 取 GitLab 可评审成员                   | 查询 |
| `yunqudev_login`         | 登录 Teambition（SSO，首次使用）       | 登录 |
| `yunqudev_login_gitlab`  | 登录 GitLab（OAuth，首次使用）         | 登录 |
| `yunqudev_login_figma`   | 登录 Figma（OAuth，首次使用）          | 登录 |

auto 步骤的工具**成功后自动标记 done**，无需手动 mark。

## 启动

1. 调 `yunqudev_init(tbId)` 初始化状态机。
   - **如果返回的 stdout/stderr 中含 `updateHint`（插件版本更新提示），立即转告用户**：「检测到插件有新版本，建议更新插件。说『更新插件』即可。」然后继续流程，不等用户更新。
2. 立即调 `todowrite` 按「Todo 同步」章节的表格建 8 条 todo（全 `pending`）。
3. 调 `yunqudev_fetch(tbId)` 拉任务（auto，成功自动标记「获取任务详情」）。成功后用 `todowrite` 把第 1 条 todo 同步为 `completed`；失败 code=10 见下文「1 获取任务详情」处理登录后重试，重试成功再同步。
4. 读 `<项目根>/.yunqudev/workflow/<tbId>/task.md` 理解需求。

## 8 步详解

### 1 获取任务详情（auto）

调 `yunqudev_fetch`。成功后 task.md 已生成。**失败 code=10** = 未登录 → 调 `yunqudev_login` / `yunqudev_login_gitlab` 工具完成 OAuth（自动打开浏览器，写入 user-token.json），重试。**成功后用 `todowrite` 把第 1 条 todo（获取任务详情）同步为 `completed`。**

### 2 切换分支（auto）

调 `yunqudev_branch`。**失败 code=2** = 缺 sprintId 映射 → **绝对不能自己决定 originBranch,必须询问用户**。工具 stderr 里已含迭代名称 + 推荐 originBranch(基于迭代名与远程 release 分支的智能匹配)+ 候选清单,把推荐作为默认选项呈现给用户确认。用户选定后带 `originBranch` 参数重试 `yunqudev_branch`。**成功后用 `todowrite` 把第 2 条 todo（切换分支）同步为 `completed`。**

### 3 分析代码（智能）

**开始前** `yunqudev_mark(tbId, "分析代码", "doing")` 并用 `todowrite` 把第 3 条 todo（分析代码）同步为 `in_progress`。

读 task.md 理解需求（若含「设计文档」章节，一并读取指向的 figma-docs.md）。探索代码、列实现计划。

**评估改动规模：**

- **小改动**（修 bug、单文件改动、逻辑明确）→ 直接列实现计划，进入编码。
- **大改动**（多模块/新功能/架构调整）→ 出设计文档：
  1. 如果用户安装了 superpowers 等工程化技能包，**优先调用 `brainstorming` skill** 进行需求澄清和方案探索，再用 `writing-plans` skill 产出实现计划。调用方式：加载 skill 后按其流程执行（多轮提问 → 方案对比 → 设计文档）。
  2. 如果没有工程化技能包，自行将设计文档写入 `.yunqudev/workflow/<tbId>/design.md`，覆盖：改动范围、模块拆分、数据流、风险点。
  3. 设计文档完成后向用户简要汇报方案，确认后再进入编码。

若任务为缺陷（task.json 的 `sfcName` 为「缺陷」），把「缺陷原因 + 修复方案」写入 `.yunqudev/workflow/<tbId>/defect.md`（两段：`**缺陷原因**` / `**修复方案**`，面向产品测试，无代码细节、无标题）。

完成后 `yunqudev_mark(tbId, "分析代码", "done")`，再用 `todowrite` 把第 3 条 todo 同步为 `completed`。

### 4 编码（智能）

**开始前** `yunqudev_mark(tbId, "编码", "doing")` 并用 `todowrite` 把第 4 条 todo（编码）同步为 `in_progress`。

编码实现。如果分析阶段产出了设计文档（design.md 或 brainstorming/writing-plans 产出），按设计文档执行。

**大改动时推荐调用工程化技能辅助编码：**

- 有 `test-driven-development` skill 时，先用 TDD 流程（写测试 → 实现 → 重构）。
- 有 `systematic-debugging` skill 时，遇到 bug 用系统化调试流程而非盲猜。
- 有 `subagent-driven-development` skill 时，设计文档中的独立任务可派子代理并行实现。
- 无工程化技能则正常编码。

完成后 `yunqudev_mark(tbId, "编码", "done")`，再用 `todowrite` 把第 4 条 todo 同步为 `completed`。

### 5 准备提交（智能）

**开始前** `yunqudev_mark(tbId, "准备提交", "doing")` 并用 `todowrite` 把第 5 条 todo（准备提交）同步为 `in_progress`。

**第一步先调 `yunqudev_lint`**：项目根有 Makefile 且含 lint target 时会跑 `make lint`，无 Makefile / 无 lint target 则静默跳过。**lint 失败（code≠0）** → 回到「编码」步修复 lint 错误，修完重新进入「准备提交」（lint 会重跑），不要继续后续 git add / code review。

通过 lint 后：`git diff` 理解改动 → 生成 commit message（**subject 只写改动描述，如「产品授权页面优化」——不带 emoji/type/ticket 前缀，`✨ feature: LTNQ-xxx` 由工具自动补**）→ `git add` 暂存本次相关文件 → code review（派子代理做 code review，非交互只出结论，P0/P1 暂停等确认）→ `yunqudev_mark(tbId, "准备提交", "done")`，再用 `todowrite` 把第 5 条 todo 同步为 `completed`。

**commit body 规范**：body 是一段 markdown 纯文本字符串（不是数组）。改动多时按模块分组，每组用 `##` 标题 + `-` 无序列表；改动少时直接用无序列表。面向开发者，描述 What（做了什么）而非 How（怎么做的）。

模板示例（大改动分组）：

```
## 数据源管理
- 新增 GaussDB 数据源类型，端口默认 8000
- 添加/编辑/查看复用 PostgresModal，认证信息同 PostgreSQL

## SQL 校验
- 数据源配置支持 SQL 校验规则
- 工单提交时触发 SQL 校验流程

## 工作台
- 三层结构（数据库→Schema→表）
- 支持 SQL 执行、结果集导出/编辑/对比
```

模板示例（小改动直接列表）：

```
- 修复用户列表分页时 total 计算错误
- 优化大表查询的超时处理逻辑
```

### 6 提交代码（auto）

调 `yunqudev_commit(tbId, {subject, body?, footer?})`。工具自动组装规范 commit-msg（subject 行 + 空行 + body + 空行 + footer）并提交。**成功后用 `todowrite` 把第 6 条 todo（提交代码）同步为 `completed`。**

### 7 选择评审人（智能）

**开始前** `yunqudev_mark(tbId, "选择评审人", "doing")` 并用 `todowrite` 把第 7 条 todo（选择评审人）同步为 `in_progress`。

调 `yunqudev_merge_members(tbId)` 取成员列表 → 询问用户选一位 → `yunqudev_mark(tbId, "选择评审人", "done")`，再用 `todowrite` 把第 7 条 todo 同步为 `completed`。

### 8 创建MR留痕（auto）

调 `yunqudev_post(tbId, {assigneeId})`。push + 建 MR + 回写 Teambition（评论 MR / 更新缺陷原因 / 改状态为阻塞）。**成功后用 `todowrite` 把第 8 条 todo（创建MR留痕）同步为 `completed`。**

## 关卡（不自动合并）

- **编码完成后**（进入「准备提交」前）：询问用户是否提交。否 → 继续「编码」（支持原子提交多次）。提交后询问是否进行 E2E 测试（见下文「E2E 测试」）。
- **提交代码完成后**（进入「选择评审人」前）：询问用户是否提 MR。否 → 回「编码」继续。

## E2E 测试

编码完成且用户确认提交后，**询问用户是否进行 E2E 测试**。用户同意后才开始，否则完全不介入 e2e。

### 前提

- 用户机器已安装 `agent-browser` CLI（`npm install -g agent-browser`）
- 前端 dev server 正在运行（询问用户端口，默认 3000）

### 流程

1. **理解需求**：读 task.md + **figma-docs.md**（如有，这是最权威的功能说明），提取所有功能点。
2. **编写测试计划**：按下方格式编写 JSON，覆盖 P0/P1 用例。每个用例包含 agent-browser 操作序列 + 断言。
3. **询问端口**：询问用户前端 dev server 端口（默认 3000）。
4. **一次调用**：调 `yunqudev_e2e(plan)`，plan 为完整 JSON 字符串。工具内部自动执行全部用例 → 截图 → 断言判定 → 生成 Linear 风格 HTML 报告 → 自动打开浏览器。
5. **汇报**：工具返回后，向用户展示通过率，失败的用例说明原因。

### 测试计划 JSON 格式

```json
{
  "tbId": "LTNQ-xxx",
  "baseUrl": "http://localhost:3000",
  "title": "功能名 · 测试报告",
  "subtitle": "项目名",
  "outputDir": "<项目根>/.yunqudev/workflow/LTNQ-xxx/test-report",
  "steps": [
    {
      "id": "TC-001",
      "module": "模块名",
      "priority": "P0",
      "title": "用例标题",
      "given": "前置条件",
      "when": ["操作步骤1", "操作步骤2"],
      "then": "预期结果",
      "actions": [
        { "type": "open", "url": "http://localhost:3000/page" },
        { "type": "wait", "ms": 2000 },
        { "type": "screenshot" },
        { "type": "fill", "selector": "用户名", "value": "admin" },
        { "type": "click", "selector": "登录" },
        { "type": "wait", "ms": 3000 },
        { "type": "screenshot" }
      ],
      "assertText": "期望页面中出现的文本"
    }
  ]
}
```

**action type 说明**：
- `open` — 打开 URL（url 参数）
- `click` — 点击元素（selector 参数，用可见文本匹配）
- `fill` — 填充输入框（selector + value 参数）
- `wait` — 等待毫秒数（ms 参数）
- `screenshot` — 截图（可选 path 参数，默认 `<id>-<n>.png`）
- `snapshot` — 获取页面快照（用于断言）
- `upload` — 上传文件（selector + filePath 参数）
- `close` — 关闭浏览器
- `record_start` / `record_stop` — 开始/停止录屏（videoPath 参数）

**断言**：在用例级或 action 级设置 `assertText`（页面应包含的文本）和 `assertNotText`（页面不应包含的文本）。

## code review

「准备提交」阶段派子代理做 code review（非交互，P0/P1 暂停等确认）。具体派发机制由宿主决定（opencode 下用 task subagent）。

## 错误处理

- **fetch code=10**：未登录 → 调 `yunqudev_login` / `yunqudev_login_gitlab` 工具完成 OAuth，重试。
- **branch code=2**：缺 sprintId 映射 → **必须询问用户** originBranch(stderr 含推荐候选,不能自己决定),用户确认后带 originBranch 重试。
- **yunqudev_lint 失败（code≠0）**：make lint 未通过 → 回「编码」步修复 lint 错误，修完重进「准备提交」（lint 会重跑）。
- **commit/post 失败**：通常是缺前置数据（如未 git add、未选 assigneeId），查 progress.json 定位。
- **留痕部分失败**：`yunqudev_post` 内部幂等可重跑补做。

## 登录（首次使用）

首次使用需分别登录 Teambition 和 GitLab：

### Teambition 登录

调 `yunqudev_login` 工具：

- 自动打开浏览器到 Teambition SSO 页面
- 用户登录 + 同意后自动写入本地
- 登录一次永久有效

### GitLab 登录

调 `yunqudev_login_gitlab` 工具：

- 自动打开浏览器到 GitLab 授权页面
- 用户授权后自动写入本地

### Figma 登录

调 `yunqudev_login_figma` 工具：

- 自动打开浏览器到 Figma 授权页面（scope: file_content:read）
- 用户授权后自动写入 user-token.json 的 figma 段
- 登录一次永久有效（token 自动刷新）

两个登录工具都会自动打开浏览器，用户完成授权后写入 `~/.yq-workflow/user-token.json`。登录一次永久有效（token 自动刷新）。broker 地址已内置于插件脚本，用户无需任何配置。

## 终止

所有步骤 done → 流程完成，向用户汇报分支 / commit / MR 情况。
