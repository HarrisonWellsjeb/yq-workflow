# MR 评审评论分析与处理

> **日期**：2026-07-15
> **状态**：待审阅

## 1. 背景与目标

当前 yunqudev 插件覆盖了从任务拉取到 MR 创建的完整开发流程（8 步状态机），但缺少 MR 创建后的评审评论处理能力。评审人在 GitLab MR 上提出 code review 评论和建议后，用户需要：

1. 一次性拉取 MR 中所有评审 threads
2. 对每条 thread 分析是否合理
3. 合理的 → 给出修复方案 → 用户确认 → 改代码 + commit + push + 在 GitLab 上回复"已在 commit-id 中修复"并 resolve
4. 不合理的 → 给出反驳意见 → 用户确认 → 在 GitLab 上回复反驳并 resolve

### 核心价值

- AI 结合代码上下文分析每条评论的合理性，降低人工判断成本
- 修复后自动回复评论并 resolve，形成闭环
- 对不合理的评论提供有理有据的反驳，辅助沟通

## 2. 架构设计

### 方案选择：单工具 + AI 编排

采用与 yunqudev 现有模式一致的设计——**工具负责 IO，AI 负责决策**：

- `yunqudev_review_threads`：拉取 MR 所有 unresolved threads（IO 工具）
- `yunqudev_reply_thread`：回复评论 + 可选 resolve + 可选 push（IO 工具）
- AI：分析、判断、改代码、编排调用

不融入 8 步状态机，因为评审是异步的（MR 提交后可能数小时甚至数天才收到评论），不适合做成线性流程的一步。

### 整体流程

```
用户："处理 MR 评审评论"
  │
  ├─ 1. yunqudev_review_threads(tbId)
  │     → 读 mr.json 获取 MR iid → 调 GitLab API 拉取 discussions
  │     → 过滤系统消息，输出 unresolved threads JSON
  │
  ├─ 2. AI 逐条分析（结合代码上下文）
  │     → 每条标注 ✅合理 / ❌不合理 + 理由 + 修复方案/反驳意见
  │     → 展示分析报告
  │
  ├─ 3. AI 询问用户：选择处理哪些
  │
  ├─ 4a. 对「合理的」：
  │     AI 改代码 → yunqudev_commit（拿到 commit-id）
  │     → yunqudev_reply_thread(tbId, discussionId,
  │         "已在 <commit-id> 中修复", { resolve: true, push: true })
  │
  └─ 4b. 对「不合理的」：
        AI 生成反驳文案 → 用户确认
        → yunqudev_reply_thread(tbId, discussionId,
            "反驳内容...", { resolve: true })
```

## 3. 组件设计

### 3.1 GitLab API 新增方法（packages/gitlab）

#### `getMergeRequestDiscussions(projectId, mrIid)`

- **端点**：`GET /projects/:id/merge_requests/:iid/discussions`
- **参数**：`projectId: number`，`mrIid: number`
- **返回**：`Discussion[]`，每个 Discussion 含：
  ```typescript
  interface Discussion {
    id: string                  // discussion ID（用于回复/resolve）
    individual_note: boolean
    notes: Note[]
  }
  interface Note {
    id: number
    body: string
    author: { id: number; name: string; username: string }
    system: boolean             // 系统自动评论（pipeline、commit 等）
    resolved: boolean
    resolvable: boolean         // 是否可被 resolve
    position: {
      new_path: string | null
      new_line: number | null
      old_path: string | null
      old_line: number | null
    } | null
    created_at: string
  }
  ```
- **参照**：`getMergeRequest.ts` 的实现模式（`getGitlabConfig()` → `fetch` → 错误处理 → 返回 JSON）

#### `createMergeRequestNote(projectId, mrIid, discussionId, body)`

- **端点**：`POST /projects/:id/merge_requests/:iid/discussions/:discussion_id/notes`
- **参数**：`projectId: number`，`mrIid: number`，`discussionId: string`，`body: string`
- **功能**：在指定 discussion thread 下回复评论
- **返回**：创建的 Note 对象
- **参照**：`createMergeRequest.ts` 的 POST 模式

#### `resolveDiscussion(projectId, mrIid, discussionId, resolved)`

- **端点**：`PUT /projects/:id/merge_requests/:iid/discussions/:discussion_id?resolved=true|false`
- **参数**：`projectId: number`，`mrIid: number`，`discussionId: string`，`resolved: boolean`
- **功能**：resolve 或 unresolve 一个 thread
- **返回**：更新后的 Discussion 对象

### 3.2 yunqudev 新增脚本（apps/yunqudev/src/scripts）

#### `getMrThreads.ts`

**功能**：拉取当前 MR 的所有 unresolved 评审 threads。

**调用方式**：
```bash
node getMrThreads.js --tb-id <shortId> [--include-resolved]
```

**逻辑**：
1. 从 `branch.json` 读 `tbId`，从 `mr.json` 读 `mrIid` + `web_url`
2. 若 `mr.json` 不存在 → 报错提示先调 `yunqudev_post` 创建 MR
3. `resolveGitlabProjectId()` 解析 projectId
4. 调 `getMergeRequestDiscussions(projectId, mrIid)`
5. 过滤：默认只保留有 `resolvable: true` 且 `resolved: false` 的 note 的 discussion；`--include-resolved` 保留全部
6. 过滤系统消息（`system: true` 的 note）
7. 输出结构化 JSON：

```json
{
  "ok": true,
  "mr": {
    "iid": 42,
    "web_url": "https://gitlab.com/.../merge_requests/42",
    "title": "✨ feature: LTNQ-19978 ..."
  },
  "threads": [
    {
      "discussion_id": "a1b2c3d4e5f6",
      "author": { "name": "张三", "username": "zhangsan" },
      "body": "建议这里用 useMemo 优化性能",
      "file": "src/App.tsx",
      "line": 42,
      "resolved": false,
      "created_at": "2026-07-15T10:30:00.000Z",
      "replies": [
        {
          "author": { "name": "李四", "username": "lisi" },
          "body": "同意，确实需要优化",
          "created_at": "2026-07-15T10:35:00.000Z"
        }
      ]
    }
  ],
  "total": 3,
  "unresolved": 2
}
```

**错误处理**：
- `mr.json` 不存在 → `{ ok: false, code: 1, message: "未找到 MR 信息，请先调 yunqudev_post 创建 MR" }`
- MR 不存在或已关闭 → 透传 GitLab API 错误
- 无评论 → `{ ok: true, threads: [], total: 0, unresolved: 0 }`

#### `replyMrThread.ts`

**功能**：在指定 discussion thread 下回复评论，可选 resolve，可选先 push。

**调用方式**：
```bash
node replyMrThread.js --tb-id <shortId> --discussion-id <id> --body <text> [--resolve] [--push]
```

> push 默认不执行。只有传入 `--push` 时才会执行 `git push -u origin <sourceBranch>`（用于修复后推送场景）。

**逻辑**：
1. 读 `mr.json` 获取 `mrIid`、读 `branch.json` 获取 `sourceBranch`
2. `resolveGitlabProjectId()` 解析 projectId
3. 若 `--push`：
   - `git push -u origin <sourceBranch>`（与 createMr.ts 第 229 行一致的语句）
   - push 失败 → 报错，不继续回复
4. 调 `createMergeRequestNote(projectId, mrIid, discussionId, body)` 回复评论
5. 若 `--resolve`：调 `resolveDiscussion(projectId, mrIid, discussionId, true)`
6. 输出结果 JSON：

```json
{
  "ok": true,
  "discussion_id": "a1b2c3d4e5f6",
  "note_id": 12345,
  "resolved": true,
  "pushed": true
}
```

**注意**：push 默认不执行（`push` 参数默认 `false`）。只有修复场景（AI 改代码 + commit 后）才传 `push: true`。

### 3.3 yunqudev 新增工具注册（plugin.ts）

#### `yunqudev_review_threads`

```typescript
yunqudev_review_threads: tool({
  description: '获取 MR 评审评论。拉取当前 MR 中所有未 resolved 的 code review threads（结构化 JSON），用于分析评审意见。',
  args: {
    tbId: tool.schema.string(),
  },
  async execute(args) {
    return fmt(await run('getMrThreads.js', ['--tb-id', args.tbId]))
  },
}),
```

#### `yunqudev_reply_thread`

```typescript
yunqudev_reply_thread: tool({
  description: '回复 MR 评审评论。在指定 discussion thread 下发表评论，可选 resolve 该 thread，可选先 push 代码。',
  args: {
    tbId: tool.schema.string(),
    discussionId: tool.schema.string(),
    body: tool.schema.string(),
    resolve: tool.schema.boolean().default(true),
    push: tool.schema.boolean().default(false),
  },
  async execute(args) {
    const flags = [
      '--tb-id', args.tbId,
      '--discussion-id', args.discussionId,
      '--body', args.body,
    ]
    if (args.resolve !== false) flags.push('--resolve')
    if (args.push) flags.push('--push')
    return fmt(await run('replyMrThread.js', flags))
  },
}),
```

### 3.4 新增 skill：`review-mr`

**文件**：`apps/yunqudev/skills/review-mr/SKILL.md`

**触发词**："处理评审"、"处理 review"、"MR 评论"、"code review 评论"、"评审意见"

**引导流程**：

```
1. 调 yunqudev_review_threads(tbId) 拉取所有 unresolved threads
   - 若无评论 → 告知用户
2. 对每条 thread：
   - 读取相关代码文件和上下文
   - 分析评审意见是否合理
   - 合理 → 给出修复方案（具体到文件和代码改法）
   - 不合理 → 给出反驳理由（有理有据）
3. 展示分析报告（表格形式）：

   | # | 评论者 | 意见摘要 | 判定 | 方案/反驳 |
   |---|--------|----------|------|-----------|
   | 1 | 张三   | useMemo 优化 | ✅合理 | 包裹 useState 计算 |
   | 2 | 李四   | 改用 class 组件 | ❌不合理 | 项目约定函数组件 |

4. 询问用户："要处理哪些？可以选全部或指定编号"
5. 对用户选定的「合理的」：
   a. 逐一修改代码
   b. 统一调 yunqudev_commit 提交（或分多个 commit）
   c. 获取 commit-id（git rev-parse --short HEAD）
   d. 对每条调 yunqudev_reply_thread(tbId, discussionId,
      "已在 <commit-id> 中修复", { resolve: true, push: true })
6. 对用户选定的「不合理的」：
   a. 生成反驳文案（Markdown）
   b. 展示给用户确认
   c. 确认后调 yunqudev_reply_thread(tbId, discussionId,
      "反驳文案", { resolve: true })
```

## 4. 数据流

### 数据来源

| 数据 | 来源 | 说明 |
|------|------|------|
| MR iid、web_url | `mr.json`（`yunqudev_post` 创建时落盘） | 必须先完成 MR 创建 |
| projectId | `resolveGitlabProjectId()`（从 git origin URL 解析） | 已有方法，复用 |
| sourceBranch | `branch.json`（`yunqudev_branch` 切换时落盘） | 用于 push |
| threads 数据 | GitLab API `GET /discussions` | 实时拉取 |

### 文件依赖

- `~/.yq-workflow/<project>/<tbId>/mr.json` — 必须存在
- `~/.yq-workflow/<project>/<tbId>/branch.json` — 必须存在（push 场景）

## 5. 错误处理

| 场景 | 行为 |
|------|------|
| `mr.json` 不存在 | 输出 `{ ok: false, code: 1, message: "未找到 MR 信息，请先调 yunqudev_post 创建 MR" }` |
| GitLab 未登录（缺 token） | 输出 `{ ok: false, code: 10, message: "GitLab 未登录" }` |
| MR 不存在/已关闭 | 透传 GitLab API 404 错误 |
| 无评论 | 输出 `{ ok: true, threads: [], total: 0, unresolved: 0 }` |
| push 失败 | 报错，不执行后续回复 |
| 回复评论失败 | 透传 GitLab API 错误 |
| resolve 失败 | 输出警告但不算失败（评论已发出去） |
| discussionId 不存在 | 透传 GitLab API 404 错误 |

## 6. 测试策略

### GitLab API 层（packages/gitlab）

- `getMergeRequestDiscussions` — Mock fetch，验证端点和返回解析
- `createMergeRequestNote` — Mock fetch，验证 POST body
- `resolveDiscussion` — Mock fetch，验证 PUT query param

参照 `packages/gitlab` 现有测试模式（如有）。

### yunqudev 脚本层

- `getMrThreads.ts` — Mock GitLab API，验证过滤逻辑（系统消息、resolved 状态）
- `replyMrThread.ts` — Mock GitLab API + git push，验证调用顺序

### 不做 E2E

此功能依赖真实 GitLab MR 数据，不适合自动化 E2E 测试。

## 7. 不做的事（YAGNI）

- **不修改 8 步状态机** — 评审是异步的，不属于线性流程
- **不做批量回复工具** — AI 逐条调 reply_thread 即可，无需单独的批量接口
- **不做 thread 过滤 UI** — 拉取全部 unresolved，AI 负责分析
- **不自动回复** — 所有回复必须经过用户确认
- **不处理 resolved 的 threads** — 默认只拉 unresolved，`--include-resolved` 备用但不主推

## 8. 文件变更清单

### 新增文件

| 文件 | 说明 |
|------|------|
| `packages/gitlab/src/getMergeRequestDiscussions.ts` | GitLab API：拉取 MR discussions |
| `packages/gitlab/src/createMergeRequestNote.ts` | GitLab API：回复 discussion note |
| `packages/gitlab/src/resolveDiscussion.ts` | GitLab API：resolve/unresolve discussion |
| `apps/yunqudev/src/scripts/getMrThreads.ts` | 脚本：拉取 MR threads |
| `apps/yunqudev/src/scripts/replyMrThread.ts` | 脚本：回复 + resolve + push |
| `apps/yunqudev/skills/review-mr/SKILL.md` | Skill 定义 |

### 修改文件

| 文件 | 变更 |
|------|------|
| `packages/gitlab/src/index.ts` | 导出 3 个新方法 |
| `apps/yunqudev/opencode/plugin.ts` | 注册 2 个新 tool |
| `apps/yunqudev/scripts/build.ts` | 新增 2 个打包入口 |
