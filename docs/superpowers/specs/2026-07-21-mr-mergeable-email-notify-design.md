# MR 可合并状态邮件通知评审人

> **日期**：2026-07-21
> **状态**：待审阅

## 1. 背景与目标

### 现状

`apps/webhook` 目前只处理一种 GitLab 事件——MR **合并完成**（`action=merge & state=merged`），联动 Teambition 任务流转（`apps/webhook/src/webhook/isMergeEvent.ts:10-15`、`apps/webhook/src/webhook/handleMerge.ts:192`）。

其他 MR 事件（创建、更新、approved、pipeline 完成）一律忽略。因此当 MR 已经「可合并」（`merge_status === 'can_be_merged'`）但评审人尚未注意到时，没有任何机制通知评审人。

### 痛点

公司邮箱已迁移到钉钉，邮件即钉钉消息。评审人在 MR 处于可合并状态时往往不知情，需要：

- 作者手动 @ 评审人催评审
- 或评审人主动刷 GitLab 看 MR 状态

### 目标

**当 MR 进入可合并状态时，自动发邮件通知该 MR 的评审人（assignees）**，评审人在钉钉上即可收到。

### 非目标

- 不通知 reviewers 字段（你们流程中评审人 = assignee，payload 通常无 reviewers）
- 不限制项目范围（所有项目都生效）
- 不替换现有合并通知（合并 → Teambition 流转保持不变）
- 不打通 GitLab 用户体系与 Teambition 用户体系（邮件渠道独立）

## 2. 关键事实（调研结论）

### 2.1 GitLab webhook payload 已含全部所需字段

真实 payload（你们自建 `yunqutech.gitlab.com`）确认：

- `object_attributes.merge_status`：`unchecked` / `can_be_merged` / `cannot_be_merged` 等
- `object_attributes.action`：`open` / `update` / `approved` / `merge` 等
- `assignees[].email`：**真实邮箱**（如 `ling.zhong@yunqutech.com`），不会被 REDACTED
- `object_attributes.last_commit.id`：当前 head SHA
- `object_attributes.url` / `title` / `source_branch` / `target_branch`

> GitLab 文档对 payload `email` 字段说明：「If an author has no public email listed, the email attribute displays `[REDACTED]`」——但这是针对 **用户触发事件的 user 邮箱**；对于项目成员 `assignees[]`，自建实例推送 webhook 时携带真实邮箱（实测确认）。

### 2.2 状态跃迁判定依据

GitLab **不会专门推送「可合并状态变更」事件**，但以下 action 的 payload 都会刷新 `merge_status`：

| action | 触发场景 |
|---|---|
| `update` | push 新 commit / 标题描述修改 / 评审人重派等 |
| `approved` | 所有必需审批通过 |
| `approval` / `unapproval` | 单人 approve / 取消 |
| `open` | 新建 MR（此时通常是 `unchecked`，要排除） |
| pipeline event | CI 通过后 `merge_status` 从 `unchecked` → `can_be_merged` |

### 2.3 `merge_status` 取值（GitLab 自建实例）

- `can_be_merged`：可合并（**本次目标**）
- `cannot_be_merged`：有冲突等
- `unchecked`：尚未检查（CI 未跑完、刚 push）
- `checking`：正在异步检查中

判定本次要触发 = `merge_status === 'can_be_merged'`。

### 2.4 现有代码缺口

| 文件 | 现状 | 缺口 |
|---|---|---|
| `apps/webhook/src/webhook/isMergeEvent.ts:10-15` | 仅放行 merge 事件 | 需新增 `isMergeableEvent` 识别 update/approved 等 |
| `apps/webhook/src/server.ts:48-95` | 单一处理器，merge 之外 skip | 需引入事件分发：先 merge 处理（不变），否则尝试 mergeable 通知 |
| `apps/webhook/src/config.ts:9-18` | `gitlab` 段只有 `webhookSecret` | 需新增 `email` 段（SMTP 配置） |
| `apps/webhook/src/util/processedStore.ts` | 通用幂等存储 | 直接复用，新增命名空间 key |

## 3. 架构设计

### 3.1 与现有合并处理的关系

**并行而非替代**——同一次 webhook 请求先判断是否合并事件（走现有 handleMerge），不是则判断是否可合并事件（走新增 handleMergeableNotify）。两者互斥触发。

```
POST /webhook
  → verifyToken（不变）
  → 分发：
      ├─ isMergeEvent?    → handleMerge（现有逻辑，不变）
      └─ isMergeableEvent? → handleMergeableNotify（新增）
                            → 解析 assignees[].email
                            → 发邮件
                            → 幂等记录
```

### 3.2 触发判定（核心逻辑）

新增 `apps/webhook/src/webhook/isMergeableEvent.ts`，导出纯函数：

```ts
/**
 * 判定是否为「MR 进入可合并状态」事件。
 * - object_kind 必须为 merge_request
 * - action ∈ { update, approved, approval, open, reopen }
 *   （排除 merge/close，merge 由 handleMerge 处理，close 后 MR 不可合并）
 * - object_attributes.merge_status === 'can_be_merged'
 *   （非 'unchecked' / 'checking' / 'cannot_be_merged'）
 * - state === 'opened'（排除 closed/merged）
 * - assignees 至少有 1 个
 */
export const isMergeableEvent = (payload: unknown): boolean
```

**为什么不依赖 `changes.merge_status`**：

GitLab payload 的 `changes.merge_status.current/previous` 字段并不总是被填充（实测你们真实 payload 中 update 事件没有该字段）。所以采用「**当前状态判定 + 幂等保护**」策略：

- 每次符合条件的事件都视为候选
- 通过幂等存储（`mergeable-notify:<projectId>:<mrIid>:<headSha>`）保证同一 head SHA 只通知一次
- 当 MR push 新 commit（headSha 变化）后，新 SHA 可再次触发，这是符合预期的（新版本要重新评审）

### 3.3 幂等策略

复用 `apps/webhook/src/util/processedStore.ts` 的 `ProcessedStore`，但用**独立文件**避免污染合并幂等记录：

- 路径：`<webhook data 目录>/mergeable-notified.json`（与现有 `processed.json` 平级）
- key：`mergeable-notify:<projectId>:<mrIid>:<headSha>`
- 含义：同一 MR 的同一 commit SHA 只通知一次；新 push 后 headSha 变化可再次通知

### 3.4 邮件发送

新增 `apps/webhook/src/service/mailer.ts`：

```ts
export interface MailerDeps {
  /** 测试注入 */
  sendMail: (opts: { to: string[]; subject: string; html: string }) => Promise<void>
}

export interface MailerConfig {
  host: string
  port: number
  secure: boolean
  user: string
  pass: string
  from: string
}

/**
 * 创建 nodemailer SMTP 发件器。生产用 nodemailer，测试注入 mock。
 */
export const createMailer = (cfg: MailerConfig, deps?: MailerDeps): Mailer
```

- 依赖：新增 `nodemailer`（+ `@types/nodemailer`）到 `apps/webhook/package.json`
- SMTP 协议由钉钉邮箱提供（具体 host/port 待运维确认，设计文档占位）

### 5. 邮件模板（已与用户确认）

### 5.1 配置（已验证可用）

```json
{
  "email": {
    "host": "smtp.qiye.aliyun.com",
    "port": 465,
    "secure": true,
    "user": "gitlab@yunqutech.com",
    "pass": "<客户端专用密码>",
    "from": "GitLab 通知 <gitlab@yunqutech.com>"
  }
}
```

实测通过 nodemailer 发送测试邮件成功（messageId `<...@yunqutech.com>`）。

### 5.2 主题

```
[GitLab 通知] MR!<iid> 待合并
```

例：`[GitLab 通知] MR!1012 待合并`

### 5.3 收件人

- **To**：`assignees[].email`（多人并列）
- **Cc**：MR 作者邮箱（`user.email`，从 payload 顶层取）

### 5.4 HTML 正文

```html
<div style="font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;color:#1f2329;max-width:680px;margin:0 auto;padding:24px;">
  <h2 style="margin:0 0 8px;font-size:18px;font-weight:600;">${mrTitle}</h2>
  <div style="display:inline-block;padding:2px 10px;border-radius:4px;background:#e7f6ed;color:#1a7f37;font-size:12px;font-weight:500;margin-bottom:16px;">✓ 可合并</div>

  <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:20px;">
    <tr>
      <td style="padding:6px 0;color:#6b7280;width:90px;vertical-align:top;">项目</td>
      <td style="padding:6px 0;">${projectPath}</td>
    </tr>
    <tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">分支</td>
      <td style="padding:6px 0;"><code style="background:#f3f4f6;padding:1px 6px;border-radius:3px;font-size:13px;">${sourceBranch}</code> → <code style="background:#f3f4f6;padding:1px 6px;border-radius:3px;font-size:13px;">${targetBranch}</code></td>
    </tr>
    <tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">作者</td>
      <td style="padding:6px 0;">${authorName}（@${authorUsername}）</td>
    </tr>
    <tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">状态</td>
      <td style="padding:6px 0;">所有冲突已解决、检查通过，可以合并</td>
    </tr>
    <tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">任务</td>
      <td style="padding:6px 0;">${tbIds.map(id => `<a href="https://www.teambition.com/task/${id}" style="color:#0969da;text-decoration:none;">${id}</a>`).join('、')}</td>
    </tr>
  </table>

  <a href="${mrUrl}" style="display:inline-block;padding:10px 24px;background:#1f75cb;color:#fff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:500;">前往合并 →</a>

  <p style="margin:24px 0 0;color:#9ca3af;font-size:12px;line-height:1.6;">此邮件由 GitLab webhook 在 MR 进入可合并状态时自动发送。如已处理请忽略。</p>
</div>
```

**字段映射**：
- `${mrTitle}` ← `object_attributes.title`
- `${mrIid}` ← `object_attributes.iid`
- `${projectPath}` ← `project.path_with_namespace`（缺失时降级为 `project.name`）
- `${sourceBranch}` ← `object_attributes.source_branch`
- `${targetBranch}` ← `object_attributes.target_branch`
- `${authorName}` ← `user.name`
- `${authorUsername}` ← `user.username`
- `${mrUrl}` ← `object_attributes.url`
- `${tbIds}` ← `parseTbIds(title + last_commit.title)`（沿用现有 `apps/webhook/src/webhook/parseTbIds.ts`，可能为空数组 → 隐藏任务行）

### 5.5 模板封装

新增 `apps/webhook/src/service/mailTemplate.ts` 导出纯函数：

```ts
/**
 * 渲染「可合并通知」邮件 HTML。
 * @param input MR 必要字段
 * @returns { subject, html }
 */
export const renderMergeableMail = (input: {
  mrTitle: string
  mrIid: number | string
  projectPath: string
  sourceBranch: string
  targetBranch: string
  authorName: string
  authorUsername: string
  mrUrl: string
  tbIds: string[]
}): { subject: string; html: string }
```

便于单测 + 未来调整模板不影响调用方。

## 4. 组件设计

### 4.1 新增文件

```
apps/webhook/src/
├── webhook/
│   ├── isMergeableEvent.ts         # 事件判定（纯函数 + 类型）
│   └── handleMergeableNotify.ts    # 主处理：取 assignees 邮箱 → 发邮件 → 记幂等
├── service/
│   └── mailer.ts                   # nodemailer 封装（可注入）
└── test/
    ├── isMergeableEvent.test.ts
    ├── handleMergeableNotify.test.ts
    └── mailer.test.ts
```

### 4.2 修改文件

| 文件 | 改动 |
|---|---|
| `apps/webhook/src/config.ts` | `WebhookConfig` 新增可选 `email?: MailerConfig` 字段；`loadConfig` 读取 `raw.email`；`validate` 仅当 `email` 配置存在时校验必填字段（启用通知特性） |
| `apps/webhook/src/server.ts` | `GitlabMergePayload` 类型扩展（`merge_status` / `assignees` / `last_commit.id` / `source_branch` / `target_branch` / `author_id` 等）；`POST /webhook` 引入分发逻辑：先 `isMergeEvent`（不变），否则 `isMergeableEvent` → `handleMergeableNotify`；`ServerDeps` 增加 `mailer?` 与 `notifyStore?` 注入位 |
| `apps/webhook/config.example.json` | 增加 `email` 段示例 |
| `apps/webhook/package.json` | `dependencies` 新增 `nodemailer`，`devDependencies` 新增 `@types/nodemailer` |
| `apps/webhook/README.md` | 文档：邮件通知特性、SMTP 配置、钉钉邮箱接入说明 |

### 4.3 类型设计

```ts
// isMergeableEvent.ts
export interface GitlabAssignee {
  id: number
  name: string
  username: string
  email: string
}

export interface MergeablePayload {
  object_kind: 'merge_request'
  project: { id: number; name?: string; web_url?: string }
  object_attributes: {
    iid: number
    title: string
    action: string
    state: string
    merge_status: string
    url: string
    source_branch: string
    target_branch: string
    last_commit?: { id: string }
  }
  user?: { name: string; username: string }
  assignees: GitlabAssignee[]
}
```

### 4.4 `handleMergeableNotify` 主流程

```ts
export interface HandleMergeableDeps {
  mailer: Mailer
  store: ProcessedStore
  log?: Logger
}

export interface MergeableNotifyResult {
  notified: string[]      // 通知到的 email 列表
  skipped?: string        // 跳过原因（幂等 / 无 assignee）
}

/**
 * 处理「MR 进入可合并状态」事件：发邮件给 assignees，记录幂等。
 * - 幂等 key: mergeable-notify:<projectId>:<mrIid>:<headSha>
 * - 无 assignees 或邮箱全空：跳过
 * - headSha 缺失：用 `iid + updatedAt` 兜底
 */
export const handleMergeableNotify = async (
  payload: MergeablePayload,
  deps: HandleMergeableDeps,
): Promise<MergeableNotifyResult>
```

### 4.5 配置示例（config.local.json）

```json
{
  "port": 3000,
  "requireToken": true,
  "gitlab": { "webhookSecret": "xxx" },
  "teambition": { "APP_ID": "...", "APP_SECRET": "...", "ORG_ID": "..." },
  "email": {
    "host": "smtp.qiye.aliyun.com",
    "port": 465,
    "secure": true,
    "user": "gitlab-notify@yunqutech.com",
    "pass": "***",
    "from": "GitLab 通知 <gitlab-notify@yunqutech.com>"
  }
}
```

`email` 段缺失时，可合并通知特性**静默禁用**（不影响现有合并处理）——保证灰度升级安全。

## 5. 错误处理

| 场景 | 处理 |
|---|---|
| `email` 段未配置 | 静默跳过，日志 `mergeable-notify disabled: no email config`，返回 `{ skipped: 'no email config' }` |
| SMTP 发送失败 | 捕获异常，记录日志，**不**记幂等（保证下次可重试），HTTP 返回 500 让 GitLab 重试 |
| assignees 为空 | 跳过，日志 `mergeable-notify skipped: no assignees` |
| assignees 中部分邮箱为空字符串 | 过滤掉，剩余正常通知；全空则跳过 |
| 幂等命中 | 直接跳过，HTTP 200 返回 `{ skipped: 'already notified for this SHA' }` |
| payload 缺关键字段（如 last_commit.id） | 用 `mrIid + updated_at` 兜底构造幂等 key |

## 6. 测试设计

### 6.1 单元测试（沿用现有 vitest 风格）

**`isMergeableEvent.test.ts`**：
- ✅ `action=update & merge_status=can_be_merged & state=opened & assignees=[]` → true
- ✅ `action=approved & merge_status=can_be_merged` → true
- ❌ `action=merge` → false（由合并处理器负责）
- ❌ `action=close` → false
- ❌ `merge_status=unchecked` → false
- ❌ `merge_status=checking` → false
- ❌ `state=closed` → false
- ❌ `object_kind !== 'merge_request'` → false
- ❌ `assignees=[]` → false

**`handleMergeableNotify.test.ts`**：
- 正常路径：注入 mock mailer + mock store，断言 mailer 收到正确 to/subject/html、store.mark 被调用
- 幂等命中：store.has 返回 true，断言 mailer 未被调用
- 无 assignee：跳过，mailer 未调用
- email 配置缺失：跳过
- SMTP 失败：异常被捕获，store.mark 未调用（保证可重试）

**`mailer.test.ts`**：
- 注入 mock sendMail，断言参数正确
- 缺配置时构造抛错

### 6.2 集成测试

- 复用用户提供的真实 payload 形态作为 fixture
- 端到端：模拟一次 webhook POST，断言 mock mailer 收到一封邮件

## 7. 实施步骤

1. **扩展配置层**：`WebhookConfig` 加 `email?` 字段，更新 `config.example.json`
2. **新建 mailer 服务**：`apps/webhook/src/service/mailer.ts` + 单测
3. **新建事件判定**：`apps/webhook/src/webhook/isMergeableEvent.ts` + 单测
4. **新建处理器**：`apps/webhook/src/webhook/handleMergeableNotify.ts` + 单测
5. **改造 server**：分发逻辑、依赖注入位、新 payload 类型
6. **加依赖**：`pnpm --filter @yq-workflow/webhook add nodemailer`、`pnpm --filter @yq-workflow/webhook add -D @types/nodemailer`
7. **README**：邮件通知配置说明
8. **本地验证**：
   - `pnpm --filter @yq-workflow/webhook test`
   - `pnpm typecheck`
   - `pnpm lint`
   - 手动用 `curl` 模拟一次 webhook payload 触发，检查邮件是否发出
9. **生产部署**：填入真实 SMTP 配置，在 GitLab webhook 配置确保勾选 `Merge request events`

## 8. 开放问题

- **GitLab webhook 重试**：GitLab 对 5xx 响应会重试，需确认重试次数与间隔，避免幂等存储尚未写入时被重复触发（首版接受短暂重复，未来可在 mailer 加 messageId 去重）
- **pipeline event**：是否需要同时监听 pipeline 事件（CI 通过后 merge_status 才会刷新为 can_be_merged）。首版只监听 merge_request 事件，若发现实际场景下错过 CI 完成后通知，再扩展监听 pipeline event

## 9. 已确认事项

- ✅ **SMTP 凭证**：账号 `gitlab@yunqutech.com` / 客户端专用密码已配置，通过 nodemailer 实测可发信（钉钉企业邮箱 `smtp.qiye.aliyun.com:465`）
- ✅ **配置落地**：`apps/webhook/config.local.json` 的 `email` 段已写入（已 gitignore，不入库）
- ✅ **邮件模板**：主题 `[GitLab 通知] MR!<iid> 待合并`、HTML 布局含项目/分支/作者/状态/任务号/合并按钮，已发送预览邮件给用户确认效果
