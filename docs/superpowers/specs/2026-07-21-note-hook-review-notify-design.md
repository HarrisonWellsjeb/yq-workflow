# Note Hook 议题状态检测 + 双向邮件通知

> **日期**：2026-07-21
> **状态**：待审阅
> **依赖**：`docs/superpowers/specs/2026-07-21-mr-mergeable-email-notify-design.md`（已实现的可合并状态邮件通知）

## 1. 背景与目标

### 现状

`apps/webhook` 已实现 MR `merge_request` 事件的可合并状态邮件通知（`merge_status === 'can_be_merged'`）。但实测发现 GitLab 自建实例在**解决议题**时不发 `merge_request` webhook——需要另一个信号来检测议题状态变化。

### 发现

通过排查确认：
- **Note Hook（评论事件）会可靠触发**——AI 自动审核评论、人工评论都触发
- 项目已配置「All discussions must be resolved」才能合并
- 有一个 AI 评审账号（`author_id === 1`）会自动在 MR 上发代码审查报告
- 评审人（assignee）也可能在 MR 上提出评论

### 目标

**在收到 AI/assignee 的 MR 评论时，主动回查 GitLab API 判断议题状态，按状态发两种邮件**：

1. **所有议题已解决** → 发邮件给 **assignees（评审人）**：MR 待合并（复用现有模板）
2. **有未解决议题** → 发邮件给 **作者**：您的 MR 有未解决的 threads，请及时处理

### 非目标

- 不轮询（纯事件驱动）
- 不处理 `unresolve` 议题（GitLab 不发 webhook，接受这个限制）
- 不改动现有 merge_request 事件处理逻辑

## 2. 关键事实

### 2.1 Note Hook payload 结构

```json
{
  "object_kind": "note",
  "object_attributes": {
    "id": 30684,
    "noteable_type": "MergeRequest",
    "author_id": 1,
    "system": false,
    "note": "## 📋 代码审查报告..."
  },
  "merge_request": {
    "iid": 1018,
    "state": "opened",
    "merge_status": "can_be_merged",
    "assignee_ids": [2],
    "author_id": 19
  },
  "project": { "id": 45, "path_with_namespace": "execution-platform/frontend/web-ui" }
}
```

### 2.2 API 回查所需端点

| 端点 | 用途 | 已有封装 |
|---|---|---|
| `GET /projects/:id/merge_requests/:iid` | MR detail（state、merge_status、assignees、author、blocking_discussions_resolved） | ❌ 需扩展（现有只返回 4 字段） |
| `GET /projects/:id/merge_requests/:iid/discussions` | 议题列表（含 resolved/resolvable） | ✅ `packages/gitlab/src/getMergeRequestDiscussions.ts` |
| `GET /users/:id` | 用户 email | ❌ 需新增 |

### 2.3 Token 权限

- GitLab token `rKH3a-Q-N1oNh_HEafsh` 有 admin 权限
- `GET /users/:id` 返回 `email`（私有邮箱可见）
- `GET /projects/:id/merge_requests/:iid` 返回 `assignees[]`（但**无 email**，需单独查 `/users/:id`）

### 2.4 blocking_discussions_resolved 字段

MR detail 直接返回 `blocking_discussions_resolved: boolean`，不需要遍历 discussions 手动算。

## 3. 架构设计

### 3.1 与现有逻辑的关系

在 server.ts 的 webhook 处理中，**新增第三条分发分支**：

```
POST /webhook
  → verifyToken（不变）
  → 分发：
      ├─ isMergeEvent?        → handleMerge（现有）
      ├─ isMergeableEvent?    → handleMergeableNotify（现有）
      └─ isReviewNoteEvent?   → handleReviewNote（新增）  ← 本次
```

三条分支互斥，按顺序匹配。

### 3.2 触发条件（isReviewNoteEvent）

```
object_kind === 'note'
&& object_attributes.noteable_type === 'MergeRequest'
&& object_attributes.system === false
&& object_attributes.author_id ∈ {1} ∪ mr.assignee_ids
```

注意：assignee 判断需要先从 note payload 的 `merge_request.assignee_ids` 取（payload 自带），不需要提前回查 API。

**排除**：
- `system === true`（系统评论如 "resolved" 标记，不是评审内容）
- 作者自己的评论（`author_id === mr.author_id`）

### 3.3 handleReviewNote 主流程

```
收到 note hook（已通过 isReviewNoteEvent 判定）
  │
  ├─ 1. 幂等检查：note-notify:<note.id>
  │     命中 → skip
  │
  ├─ 2. 回查 GitLab API
  │     GET /projects/:id/merge_requests/:iid → MR detail
  │     ├─ 取 assignees[]（id/name/username）
  │     └─ 取 author（id/name/username）
  │
  ├─ 3. 取 email
  │     GET /users/:id（assignees + author）
  │     缓存到 userCache（7 天 TTL）
  │
  ├─ 4. 判断议题状态
  │     blocking_discussions_resolved === true ?
  │
  ├─ 5a. 全部解决：
  │     → 发邮件给 assignees（cc 作者）
  │     → 主题 "MR 待合并，急急急!!!"
  │     → 复用现有 renderMergeableMail 模板
  │
  └─ 5b. 有未解决：
        → 发邮件给 作者（cc assignees）
        → 主题 "您的 MR 有未解决的 threads，请及时处理"
        → 新增 renderUnresolvedMail 模板
```

### 3.4 幂等策略

- key：`note-notify:<note.id>`
- 含义：同一条评论只触发一次回查+发邮件
- 独立文件：`note-notified.json`（与 `mergeable-notified.json`、`processed.json` 隔离）

### 3.5 用户 email 缓存

频繁调 `GET /users/:id` 浪费。新增内存缓存：

```ts
interface UserEmailCache {
  get(userId: number): string | undefined
  set(userId: number, email: string): void
}
```

- 进程级内存 Map，不持久化（重启后重建）
- 无 TTL（GitLab 用户 email 变更频率极低）
- 每个用户最多查一次

## 4. 组件设计

### 4.1 新增文件

```
apps/webhook/src/
├── webhook/
│   ├── isReviewNoteEvent.ts       # 触发判定（纯函数 + 类型）
│   └── handleReviewNote.ts        # 主处理器：回查 API → 判状态 → 发邮件
├── service/
│   ├── mailTemplate.ts            # 扩展：新增 renderUnresolvedMail
│   └── userCache.ts               # 用户 email 内存缓存
├── test/
│   ├── isReviewNoteEvent.test.ts
│   └── handleReviewNote.test.ts
```

### 4.2 修改文件

| 文件 | 改动 |
|---|---|
| `apps/webhook/src/config.ts` | `gitlab` 段加 `TOKEN` + `API_BASE` 加载（之前只读 `webhookSecret`） |
| `apps/webhook/src/server.ts` | 新增第三条分发分支（`isReviewNoteEvent` → `handleReviewNote`） |
| `apps/webhook/config.example.json` | gitlab 段补 `TOKEN` + `API_BASE` 示例 |
| `apps/webhook/config.local.json`（生产） | 填入 token `rKH3a-Q-N1oNh_HEafsh` |
| `packages/gitlab/src/getMergeRequest.ts` | 扩展返回 `state`/`merge_status`/`assignees`/`author`/`blocking_discussions_resolved`/`has_conflicts` |
| `packages/gitlab/src/index.ts` | 新增导出 `getUser` |

### 4.3 packages/gitlab 新增

```ts
// packages/gitlab/src/getUser.ts
export interface GitlabUser {
  id: number
  username: string
  name: string
  email: string
  public_email: string | null
}

/**
 * 查单个 GitLab 用户（含 email）。需要 admin token 才能拿私有 email。
 */
export const getUser = async (userId: number): Promise<GitlabUser>
```

```ts
// packages/gitlab/src/getMergeRequest.ts（扩展）
export interface MergeRequestDetail {
  iid: number
  title: string
  state: string
  merge_status: string
  blocking_discussions_resolved: boolean
  has_conflicts: boolean
  web_url: string
  source_branch: string
  target_branch: string
  author: { id: number; name: string; username: string }
  assignees: Array<{ id: number; name: string; username: string }>
}

export const getMergeRequestDetail = async (
  projectId: string,
  mrIid: string | number,
): Promise<MergeRequestDetail>
```

### 4.4 邮件模板

**全部解决（复用现有）**：
- 主题：`MR 待合并，急急急!!!`
- 模板：`renderMergeableMail`（已实现）
- 收件人：assignees，cc：作者

**有未解决（新增 `renderUnresolvedMail`）**：
- 主题：`您的 MR 有未解决的 threads，请及时处理`
- 收件人：**仅作者**（不 cc）
- HTML 风格与 `renderMergeableMail` 完全一致（同一套 CSS 变量、表格布局、按钮样式），区别：标签红色、按钮红色、新增议题列表区块、复用 `escapeHtml` + `safeUrl`

```ts
export interface UnresolvedDiscussion {
  body: string       // note 正文（已截断到 100 字符）
  url: string        // note 链接
}

export interface UnresolvedMailInput {
  mrTitle: string
  mrIid: number | string
  projectPath: string
  sourceBranch: string
  targetBranch: string
  assigneeNames: string         // "钟大灵（@ling.zhong）、张三（@zhangsan）"
  unresolvedCount: number       // 未解决 resolvable 议题数
  discussions: UnresolvedDiscussion[]
  mrUrl: string
  tbIds: string[]
}
```

**HTML 结构**（与 `renderMergeableMail` 同构，差异处用注释标注）：

```html
<div style="font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;color:#1f2329;max-width:680px;margin:0 auto;padding:24px;">
  <h2 style="margin:0 0 8px;font-size:18px;font-weight:600;"><a href="${safeUrl(input.mrUrl)}" style="color:#0969da !important;text-decoration:none !important;">!${input.mrIid}</a>: ${escapeHtml(input.mrTitle)}</h2>

  <!-- 红色标签（vs 绿色「✓ 可合并」） -->
  <div style="display:inline-block;padding:2px 10px;border-radius:4px;background:#fef2f2;color:#dc2626;font-size:12px;font-weight:500;margin-bottom:16px;">⚠ ${input.unresolvedCount} 条未解决议题</div>

  <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:20px;">
    <tr>
      <td style="padding:6px 0;color:#6b7280;width:90px;vertical-align:top;">项目</td>
      <td style="padding:6px 0;">${escapeHtml(input.projectPath)}</td>
    </tr>
    <tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">分支</td>
      <td style="padding:6px 0;"><code style="background:#f3f4f6;padding:1px 6px;border-radius:3px;font-size:13px;">${escapeHtml(input.sourceBranch)}</code> → <code style="background:#f3f4f6;padding:1px 6px;border-radius:3px;font-size:13px;">${escapeHtml(input.targetBranch)}</code></td>
    </tr>
    <!-- 评审人行（vs 作者行） -->
    <tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">评审人</td>
      <td style="padding:6px 0;">${escapeHtml(input.assigneeNames)}</td>
    </tr>
    <!-- 任务行（tbIds 非空时显示，与 renderMergeableMail 相同） -->
    ${taskRow}
  </table>

  <!-- 未解决议题列表（新增区块） -->
  <div style="margin-bottom:20px;">
    <p style="margin:0 0 8px;font-size:14px;font-weight:500;">未解决议题：</p>
    <ul style="margin:0;padding-left:20px;font-size:13px;color:#4b5563;line-height:1.8;">
      <li><a href="${safeUrl(d.url)}" style="color:#0969da;text-decoration:none;">${escapeHtml(d.body)}</a></li>
      <!-- 每条未解决议题一项 -->
    </ul>
  </div>

  <!-- 红色按钮（vs 蓝色「前往合并」） -->
  <a href="${safeUrl(input.mrUrl)}" style="display:inline-block;padding:10px 24px;background:#dc2626;color:#fff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:500;">前往处理 →</a>

  <p style="margin:24px 0 0;color:#9ca3af;font-size:12px;line-height:1.6;">此邮件由 GitLab webhook 在 MR 评审评论时自动发送。如已处理请忽略。</p>
</div>
```

**与 `renderMergeableMail` 的差异一览**：

| 元素 | renderMergeableMail | renderUnresolvedMail |
|---|---|---|
| 状态标签 | 绿色 `✓ 可合并` | 红色 `⚠ N 条未解决议题` |
| 表格第三行 | 作者 | 评审人 |
| 表格第四行 | 状态说明 | （移除，改用议题列表） |
| 议题列表 | 无 | 有（每条带链接 + 正文摘要截断 100 字符） |
| 按钮 | 蓝色 `前往合并 →` | 红色 `前往处理 →` |
| 底部说明 | "进入可合并状态时" | "MR 评审评论时" |

## 5. 错误处理

| 场景 | 处理 |
|---|---|
| GitLab API 调用失败 | 抛错，HTTP 500，不记幂等（GitLab 重试时再次尝试） |
| assignee/作者 email 为空 | 过滤掉，剩余正常通知；全空则 skip |
| MR state 不是 opened（已合并/关闭） | skip（不通知已处理的 MR） |
| 幂等命中 | skip |
| email 配置缺失 | skip（静默禁用） |
| note hook 的 merge_request 字段缺失 | skip |

## 6. 测试设计

**isReviewNoteEvent.test.ts**：
- ✅ AI 评审（author_id=1）的 MR 评论 → true
- ✅ assignee 的评论（author_id ∈ assignee_ids）→ true
- ❌ 作者自己的评论（author_id === mr.author_id）→ false
- ❌ system=true → false
- ❌ noteable_type !== 'MergeRequest' → false
- ❌ object_kind !== 'note' → false

**handleReviewNote.test.ts**：
- 全部解决 → 发"待合并"邮件给 assignees + cc 作者
- 有未解决 → 发"未解决"邮件给作者 + cc assignees
- 幂等命中 → skip
- MR 已合并 → skip
- API 失败 → 抛错，不记幂等
- email 缓存命中 → 不重复调 API

## 7. 开放问题

- **MR detail 与 note hook 之间的竞态**：note hook 到达时 MR 状态可能已变化（又有人评论了）。幂等基于 note.id 保证同一条评论只处理一次，但不同评论可能读到不同 MR 快照——可接受（最终一致）。
- **并发**：多条 note hook 同时到达（GitLab 批量推送），可能并发调 GitLab API。Node 单线程 + async 无真并发问题。
