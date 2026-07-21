# MR 可合并状态邮件通知评审人 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 `apps/webhook` 扩展「MR 进入可合并状态时自动发邮件通知 assignees」特性，邮件通过钉钉企业邮箱（SMTP）投递，评审人在钉钉上即可收到。

**Architecture:** 在现有合并事件处理器旁并行新增「可合并事件」分发分支。webhook 收到 merge_request 事件后先判断是否合并（不变），否则判断是否 `merge_status === 'can_be_merged'` 的 update/approved/open 等事件，命中则解析 `assignees[].email` 并通过 nodemailer 发送 HTML 邮件。独立幂等文件 `mergeable-notified.json` 防止同 SHA 重复通知。

**Tech Stack:** TypeScript（ESM）、Fastify、nodemailer（新增）、node:test + tsx（测试）、esbuild（构建）

**Spec:** `docs/superpowers/specs/2026-07-21-mr-mergeable-email-notify-design.md`

## Global Constraints

- Node ≥20、ESM（`"type": "module"`）
- 所有源码 `.ts`，函数签名需 JSDoc
- 测试用 `node --import tsx --test test/*.test.ts`，断言用 `node:assert`，测试风格参考 `apps/webhook/test/isMergeEvent.test.ts`
- ESLint + Prettier（singleQuote、noSemi、printWidth 100）必须通过
- `config.local.json` 已 gitignore（`**/config.local.json`），凭证不入库
- SMTP 配置：`smtp.qiye.aliyun.com:465`（SSL），账号 `gitlab@yunqutech.com`
- 设计文档：`docs/superpowers/specs/2026-07-21-mr-mergeable-email-notify-design.md`

---

## File Structure

| 文件 | 类型 | 职责 |
|---|---|---|
| `apps/webhook/src/service/mailTemplate.ts` | 新增 | 纯函数渲染邮件主题 + HTML |
| `apps/webhook/test/mailTemplate.test.ts` | 新增 | mailTemplate 单测 |
| `apps/webhook/src/service/mailer.ts` | 新增 | nodemailer SMTP 封装，支持依赖注入 |
| `apps/webhook/test/mailer.test.ts` | 新增 | mailer 单测 |
| `apps/webhook/src/webhook/isMergeableEvent.ts` | 新增 | 纯函数判定是否「可合并事件」 |
| `apps/webhook/test/isMergeableEvent.test.ts` | 新增 | isMergeableEvent 单测 |
| `apps/webhook/src/webhook/handleMergeableNotify.ts` | 新增 | 主处理器：取 assignees → 渲染 → 发邮件 → 记幂等 |
| `apps/webhook/test/handleMergeableNotify.test.ts` | 新增 | 主处理器单测 |
| `apps/webhook/src/config.ts` | 修改 | 加 `email?` 字段、`loadConfig` 读取 |
| `apps/webhook/test/config.test.ts` | 修改 | 加 email 段读取测试 |
| `apps/webhook/src/server.ts` | 修改 | payload 类型扩展 + 分发逻辑 + 依赖注入位 |
| `apps/webhook/test/server.test.ts` | 修改 | 加可合并事件端到端测试 |
| `apps/webhook/config.example.json` | 修改 | 加 email 段示例 |
| `apps/webhook/package.json` | 修改 | 加 nodemailer 依赖 |
| `apps/webhook/README.md` | 修改 | 加邮件通知特性说明 |

---

### Task 1: 邮件模板纯函数

**Files:**
- Create: `apps/webhook/src/service/mailTemplate.ts`
- Test: `apps/webhook/test/mailTemplate.test.ts`

**Interfaces:**
- Produces: `renderMergeableMail(input: MergeableMailInput): { subject: string; html: string }`

- [ ] **Step 1: 写失败测试**

`apps/webhook/test/mailTemplate.test.ts`:

```ts
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { renderMergeableMail } from '../src/service/mailTemplate'

const baseInput = {
  mrTitle: '列级权限配置读写按钮新增 tooltip 提示',
  mrIid: 1012,
  projectPath: 'execution-platform/frontend/web-ui',
  sourceBranch: 'dev-5.9.2-LTNQ-20414',
  targetBranch: 'release-5.9.2',
  authorName: '鲍杰',
  authorUsername: 'jie.bao',
  mrUrl: 'http://yunqutech.gitlab.com/x/-/merge_requests/1012',
  tbIds: ['LTNQ-20414'],
}

test('主题格式：[GitLab 通知] MR!<iid> 待合并', () => {
  const { subject } = renderMergeableMail(baseInput)
  assert.equal(subject, '[GitLab 通知] MR!1012 待合并')
})

test('HTML 包含 MR 标题、可合并标签、项目、分支、作者', () => {
  const { html } = renderMergeableMail(baseInput)
  assert.match(html, /列级权限配置读写按钮新增 tooltip 提示/)
  assert.match(html, /✓ 可合并/)
  assert.match(html, /execution-platform\/frontend\/web-ui/)
  assert.match(html, /dev-5\.9\.2-LTNQ-20414/)
  assert.match(html, /release-5\.9\.2/)
  assert.match(html, /鲍杰/)
  assert.match(html, /jie\.bao/)
})

test('HTML 包含 MR 链接按钮', () => {
  const { html } = renderMergeableMail(baseInput)
  assert.match(html, /href="http:\/\/yunqutech\.gitlab\.com\/x\/-\/merge_requests\/1012"/)
  assert.match(html, /前往合并/)
})

test('tbIds 非空时显示任务链接', () => {
  const { html } = renderMergeableMail(baseInput)
  assert.match(html, /LTNQ-20414/)
  assert.match(html, /teambition\.com\/task\/LTNQ-20414/)
})

test('tbIds 为空时隐藏任务行', () => {
  const { html } = renderMergeableMail({ ...baseInput, tbIds: [] })
  assert.doesNotMatch(html, /任务/)
  assert.doesNotMatch(html, /teambition\.com/)
})

test('多个 tbIds 用顿号分隔', () => {
  const { html } = renderMergeableMail({ ...baseInput, tbIds: ['LTNQ-20414', 'LTNQ-20415'] })
  assert.match(html, /LTNQ-20414<\/a>、<a/)
  assert.match(html, /LTNQ-20415/)
})

test('mrIid 支持字符串', () => {
  const { subject } = renderMergeableMail({ ...baseInput, mrIid: '1012' })
  assert.equal(subject, '[GitLab 通知] MR!1012 待合并')
})
```

- [ ] **Step 2: 跑测试验证失败**

Run: `node --import tsx --test apps/webhook/test/mailTemplate.test.ts`
Expected: FAIL，`Cannot find module '../src/service/mailTemplate'`

- [ ] **Step 3: 实现 mailTemplate**

`apps/webhook/src/service/mailTemplate.ts`:

```ts
export interface MergeableMailInput {
  mrTitle: string
  mrIid: number | string
  projectPath: string
  sourceBranch: string
  targetBranch: string
  authorName: string
  authorUsername: string
  mrUrl: string
  tbIds: string[]
}

/**
 * 渲染「MR 可合并通知」邮件主题与 HTML 正文。
 * @param input MR 必要字段
 * @returns { subject, html }
 */
export const renderMergeableMail = (input: MergeableMailInput): { subject: string; html: string } => {
  const subject = `[GitLab 通知] MR!${input.mrIid} 待合并`

  const taskRow =
    input.tbIds.length > 0
      ? `<tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">任务</td>
      <td style="padding:6px 0;">${input.tbIds
        .map(
          (id) =>
            `<a href="https://www.teambition.com/task/${id}" style="color:#0969da;text-decoration:none;">${id}</a>`,
        )
        .join('、')}</td>
    </tr>`
      : ''

  const html = `
<div style="font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;color:#1f2329;max-width:680px;margin:0 auto;padding:24px;">
  <h2 style="margin:0 0 8px;font-size:18px;font-weight:600;">${input.mrTitle}</h2>
  <div style="display:inline-block;padding:2px 10px;border-radius:4px;background:#e7f6ed;color:#1a7f37;font-size:12px;font-weight:500;margin-bottom:16px;">✓ 可合并</div>

  <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:20px;">
    <tr>
      <td style="padding:6px 0;color:#6b7280;width:90px;vertical-align:top;">项目</td>
      <td style="padding:6px 0;">${input.projectPath}</td>
    </tr>
    <tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">分支</td>
      <td style="padding:6px 0;"><code style="background:#f3f4f6;padding:1px 6px;border-radius:3px;font-size:13px;">${input.sourceBranch}</code> → <code style="background:#f3f4f6;padding:1px 6px;border-radius:3px;font-size:13px;">${input.targetBranch}</code></td>
    </tr>
    <tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">作者</td>
      <td style="padding:6px 0;">${input.authorName}（@${input.authorUsername}）</td>
    </tr>
    <tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">状态</td>
      <td style="padding:6px 0;">所有冲突已解决、检查通过，可以合并</td>
    </tr>
    ${taskRow}
  </table>

  <a href="${input.mrUrl}" style="display:inline-block;padding:10px 24px;background:#1f75cb;color:#fff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:500;">前往合并 →</a>

  <p style="margin:24px 0 0;color:#9ca3af;font-size:12px;line-height:1.6;">此邮件由 GitLab webhook 在 MR 进入可合并状态时自动发送。如已处理请忽略。</p>
</div>
`.trim()

  return { subject, html }
}
```

- [ ] **Step 4: 跑测试验证通过**

Run: `node --import tsx --test apps/webhook/test/mailTemplate.test.ts`
Expected: PASS（全部 7 个）

- [ ] **Step 5: 提交**

```bash
git add apps/webhook/src/service/mailTemplate.ts apps/webhook/test/mailTemplate.test.ts
git commit -m "feat(webhook): 邮件模板纯函数 renderMergeableMail"
```

---

### Task 2: Mailer 服务（nodemailer 封装）

**Files:**
- Create: `apps/webhook/src/service/mailer.ts`
- Test: `apps/webhook/test/mailer.test.ts`
- Modify: `apps/webhook/package.json`（加依赖）

**Interfaces:**
- Produces: `Mailer` 接口、`createMailer(cfg: MailerConfig): Mailer`

- [ ] **Step 1: 安装依赖**

Run:
```bash
pnpm --filter @yq-workflow/webhook add nodemailer
pnpm --filter @yq-workflow/webhook add -D @types/nodemailer
```

验证 `apps/webhook/package.json` 中 `dependencies` 已包含 `nodemailer`、`devDependencies` 已包含 `@types/nodemailer`。

- [ ] **Step 2: 写失败测试**

`apps/webhook/test/mailer.test.ts`:

```ts
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { createMailer, type MailerConfig } from '../src/service/mailer'

const cfg: MailerConfig = {
  host: 'smtp.example.com',
  port: 465,
  secure: true,
  user: 'sender@example.com',
  pass: 'pwd',
  from: 'GitLab <sender@example.com>',
}

test('createMailer 返回带 sendMail 的对象', () => {
  const m = createMailer(cfg)
  assert.equal(typeof m.sendMail, 'function')
})

test('sendMail 调用注入的 sendMail 实现', async () => {
  let called: Record<string, unknown> | null = null
  const m = createMailer(cfg, {
    sendMail: async (opts) => {
      called = opts
    },
  })
  await m.sendMail({
    to: ['a@b.com', 'c@d.com'],
    cc: ['e@f.com'],
    subject: '主题',
    html: '<p>x</p>',
  })
  assert.equal(called?.to, 'a@b.com,c@d.com')
  assert.equal(called?.cc, 'e@f.com')
  assert.equal(called?.from, 'GitLab <sender@example.com>')
  assert.equal(called?.subject, '主题')
  assert.equal(called?.html, '<p>x</p>')
})

test('cc 为空数组时不包含 cc 字段', async () => {
  let called: Record<string, unknown> | null = null
  const m = createMailer(cfg, {
    sendMail: async (opts) => {
      called = opts
    },
  })
  await m.sendMail({ to: ['a@b.com'], subject: 's', html: 'h' })
  assert.equal('cc' in (called as object), false)
})
```

- [ ] **Step 3: 跑测试验证失败**

Run: `node --import tsx --test apps/webhook/test/mailer.test.ts`
Expected: FAIL，`Cannot find module '../src/service/mailer'`

- [ ] **Step 4: 实现 mailer**

`apps/webhook/src/service/mailer.ts`:

```ts
import nodemailer, { type Transporter } from 'nodemailer'

export interface MailerConfig {
  host: string
  port: number
  secure: boolean
  user: string
  pass: string
  from: string
}

export interface SendMailOptions {
  to: string[]
  cc?: string[]
  subject: string
  html: string
}

export interface Mailer {
  /** 发送邮件。失败时抛错，由调用方处理。 */
  sendMail: (opts: SendMailOptions) => Promise<void>
}

export interface MailerDeps {
  /** 测试注入自定义发送实现；缺省用 nodemailer SMTP transporter。 */
  sendMail?: (rawOpts: {
    from: string
    to: string
    cc?: string
    subject: string
    html: string
  }) => Promise<void>
}

/**
 * 创建 mailer。生产用 nodemailer 创建 SMTP transporter；测试用 deps.sendMail 注入。
 * @param cfg SMTP 配置
 * @param deps 可选注入
 */
export const createMailer = (cfg: MailerConfig, deps: MailerDeps = {}): Mailer => {
  let transporter: Transporter | null = null
  const getTransporter = (): Transporter => {
    if (!transporter) {
      transporter = nodemailer.createTransport({
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        auth: { user: cfg.user, pass: cfg.pass },
      })
    }
    return transporter
  }

  return {
    sendMail: async (opts) => {
      const raw = {
        from: cfg.from,
        to: opts.to.join(','),
        ...(opts.cc && opts.cc.length > 0 ? { cc: opts.cc.join(',') } : {}),
        subject: opts.subject,
        html: opts.html,
      }
      if (deps.sendMail) {
        await deps.sendMail(raw)
        return
      }
      await getTransporter().sendMail(raw)
    },
  }
}
```

- [ ] **Step 5: 跑测试验证通过**

Run: `node --import tsx --test apps/webhook/test/mailer.test.ts`
Expected: PASS（全部 3 个）

- [ ] **Step 6: 提交**

```bash
git add apps/webhook/src/service/mailer.ts apps/webhook/test/mailer.test.ts apps/webhook/package.json pnpm-lock.yaml
git commit -m "feat(webhook): nodemailer 封装 createMailer + 依赖注入"
```

---

### Task 3: 可合并事件判定

**Files:**
- Create: `apps/webhook/src/webhook/isMergeableEvent.ts`
- Test: `apps/webhook/test/isMergeableEvent.test.ts`

**Interfaces:**
- Produces: `isMergeableEvent(payload: unknown): payload is MergeablePayload`、`MergeablePayload`、`GitlabAssignee` 类型

- [ ] **Step 1: 写失败测试**

`apps/webhook/test/isMergeableEvent.test.ts`:

```ts
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { isMergeableEvent } from '../src/webhook/isMergeableEvent'

const validAssignees = [{ id: 2, name: '钟大灵', username: 'ling.zhong', email: 'ling.zhong@yunqutech.com' }]

const mr = (attrs: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  object_kind: 'merge_request',
  object_attributes: { state: 'opened', merge_status: 'can_be_merged', ...attrs },
  assignees: validAssignees,
  ...extra,
})

test('action=update 且 merge_status=can_be_merged 返回 true', () => {
  assert.equal(isMergeableEvent(mr({ action: 'update' })), true)
})

test('action=approved 且 merge_status=can_be_merged 返回 true', () => {
  assert.equal(isMergeableEvent(mr({ action: 'approved' })), true)
})

test('action=approval 返回 true', () => {
  assert.equal(isMergeableEvent(mr({ action: 'approval' })), true)
})

test('action=open 且 merge_status=can_be_merged 返回 true', () => {
  assert.equal(isMergeableEvent(mr({ action: 'open' })), true)
})

test('action=merge 返回 false（由合并处理器负责）', () => {
  assert.equal(isMergeableEvent(mr({ action: 'merge', state: 'merged' })), false)
})

test('action=close 返回 false', () => {
  assert.equal(isMergeableEvent(mr({ action: 'close', state: 'closed' })), false)
})

test('action=update 但 merge_status=unchecked 返回 false', () => {
  assert.equal(isMergeableEvent(mr({ action: 'update', merge_status: 'unchecked' })), false)
})

test('action=update 但 merge_status=checking 返回 false', () => {
  assert.equal(isMergeableEvent(mr({ action: 'update', merge_status: 'checking' })), false)
})

test('action=update 但 merge_status=cannot_be_merged 返回 false', () => {
  assert.equal(isMergeableEvent(mr({ action: 'update', merge_status: 'cannot_be_merged' })), false)
})

test('state=closed 返回 false', () => {
  assert.equal(isMergeableEvent(mr({ action: 'update', state: 'closed' })), false)
})

test('assignees 为空返回 false', () => {
  assert.equal(isMergeableEvent(mr({ action: 'update' }, { assignees: [] })), false)
})

test('object_kind 非 merge_request 返回 false', () => {
  assert.equal(isMergeableEvent({ object_kind: 'push' }), false)
})

test('空 payload 返回 false', () => {
  assert.equal(isMergeableEvent(null), false)
  assert.equal(isMergeableEvent({}), false)
})

test('返回 true 时类型断言生效，可访问字段', () => {
  const payload = mr(
    {
      action: 'update',
      iid: 1012,
      title: 'x',
      url: 'http://x',
      source_branch: 'a',
      target_branch: 'b',
      last_commit: { id: 'sha1' },
    },
    {
      project: { id: 45, name: 'web-ui', web_url: 'http://x', path_with_namespace: 'g/p' },
      user: { name: 'U', username: 'u' },
    },
  )
  if (isMergeableEvent(payload)) {
    assert.equal(payload.object_attributes.iid, 1012)
    assert.equal(payload.assignees[0].email, 'ling.zhong@yunqutech.com')
    assert.equal(payload.project.path_with_namespace, 'g/p')
  }
})
```

- [ ] **Step 2: 跑测试验证失败**

Run: `node --import tsx --test apps/webhook/test/isMergeableEvent.test.ts`
Expected: FAIL，`Cannot find module '../src/webhook/isMergeableEvent'`

- [ ] **Step 3: 实现 isMergeableEvent**

`apps/webhook/src/webhook/isMergeableEvent.ts`:

```ts
export interface GitlabAssignee {
  id: number
  name: string
  username: string
  email: string
}

export interface MergeablePayload {
  object_kind: 'merge_request'
  project: { id: number; name?: string; web_url?: string; path_with_namespace?: string }
  object_attributes: {
    iid: number
    title: string
    action: string
    state: string
    merge_status: string
    url: string
    source_branch: string
    target_branch: string
    last_commit?: { id?: string; title?: string }
  }
  user?: { name: string; username: string; email?: string }
  assignees: GitlabAssignee[]
}

const MERGEABLE_ACTIONS = new Set(['update', 'approved', 'approval', 'open', 'reopen', 'unapproval'])

/**
 * 判定 payload 是否为「MR 进入可合并状态」事件。
 * 命中条件：
 * - object_kind=merge_request
 * - action ∈ {update, approved, approval, open, reopen, unapproval}
 * - state=opened
 * - merge_status=can_be_merged
 * - assignees 至少 1 个
 *
 * 排除 merge（由合并处理器负责）与 close。
 */
export const isMergeableEvent = (payload: unknown): payload is MergeablePayload => {
  if (!payload || typeof payload !== 'object') return false
  const p = payload as Partial<MergeablePayload>
  if (p.object_kind !== 'merge_request') return false
  const a = p.object_attributes
  if (!a) return false
  if (a.state !== 'opened') return false
  if (a.merge_status !== 'can_be_merged') return false
  if (!MERGEABLE_ACTIONS.has(a.action)) return false
  if (!Array.isArray(p.assignees) || p.assignees.length === 0) return false
  return true
}
```

- [ ] **Step 4: 跑测试验证通过**

Run: `node --import tsx --test apps/webhook/test/isMergeableEvent.test.ts`
Expected: PASS（全部 14 个）

- [ ] **Step 5: 提交**

```bash
git add apps/webhook/src/webhook/isMergeableEvent.ts apps/webhook/test/isMergeableEvent.test.ts
git commit -m "feat(webhook): isMergeableEvent 事件判定 + MergeablePayload 类型"
```

---

### Task 4: 可合并通知主处理器

**Files:**
- Create: `apps/webhook/src/webhook/handleMergeableNotify.ts`
- Test: `apps/webhook/test/handleMergeableNotify.test.ts`

**Interfaces:**
- Consumes: `Mailer` from `src/service/mailer.ts`、`ProcessedStore` from `src/util/processedStore.ts`、`renderMergeableMail` from `src/service/mailTemplate.ts`、`parseTbIds` from `src/webhook/parseTbIds.ts`
- Produces: `handleMergeableNotify(payload, deps): Promise<MergeableNotifyResult>`、`MergeableNotifyResult`

- [ ] **Step 1: 写失败测试**

`apps/webhook/test/handleMergeableNotify.test.ts`:

```ts
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { handleMergeableNotify } from '../src/webhook/handleMergeableNotify'
import type { Mailer } from '../src/service/mailer'
import type { ProcessedStore } from '../src/util/processedStore'
import type { MergeablePayload } from '../src/webhook/isMergeableEvent'

const basePayload: MergeablePayload = {
  object_kind: 'merge_request',
  project: {
    id: 45,
    name: 'web-ui',
    web_url: 'http://yunqutech.gitlab.com/g/p',
    path_with_namespace: 'execution-platform/frontend/web-ui',
  },
  object_attributes: {
    iid: 1012,
    title: '列级权限配置 LTNQ-20414',
    action: 'update',
    state: 'opened',
    merge_status: 'can_be_merged',
    url: 'http://yunqutech.gitlab.com/g/p/-/merge_requests/1012',
    source_branch: 'dev-5.9.2-LTNQ-20414',
    target_branch: 'release-5.9.2',
    last_commit: { id: 'sha-abc', title: 'fix: LTNQ-20414 x' },
  },
  user: { name: '鲍杰', username: 'jie.bao', email: 'jie.bao@yunqutech.com' },
  assignees: [
    { id: 2, name: '钟大灵', username: 'ling.zhong', email: 'ling.zhong@yunqutech.com' },
  ],
}

const memMailer = (capture: { opts?: Record<string, unknown> }): Mailer => ({
  sendMail: async (opts) => {
    capture.opts = opts
  },
})

const memStore = (): ProcessedStore => {
  const m = new Map<string, unknown>()
  return {
    has: (k) => m.has(k),
    mark: (k, v) => {
      m.set(k, v)
    },
    all: () => Object.fromEntries(m),
  }
}

const silentLog = { info() {}, warn() {}, error() {} }

test('正常路径：发邮件给 assignees，cc 作者，记幂等', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const store = memStore()
  const result = await handleMergeableNotify(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
  })

  assert.deepEqual(result.notified, ['ling.zhong@yunqutech.com'])
  assert.equal(cap.opts?.subject, '[GitLab 通知] MR!1012 待合并')
  assert.equal(cap.opts?.to, 'ling.zhong@yunqutech.com')
  assert.equal(cap.opts?.cc, 'jie.bao@yunqutech.com')
  assert.match(cap.opts?.html as string, /列级权限配置 LTNQ-20414/)
  assert.match(cap.opts?.html as string, /LTNQ-20414/)
  assert.equal(store.has('mergeable-notify:45:1012:sha-abc'), true)
})

test('幂等命中：跳过，不发邮件', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const store = memStore()
  store.mark('mergeable-notify:45:1012:sha-abc', {})
  const result = await handleMergeableNotify(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
  })

  assert.deepEqual(result.notified, [])
  assert.equal(result.skipped, 'already notified for this SHA')
  assert.equal(cap.opts, undefined)
})

test('assignees 为空：跳过', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const result = await handleMergeableNotify(
    { ...basePayload, assignees: [] },
    { mailer: memMailer(cap), store: memStore(), log: silentLog },
  )
  assert.deepEqual(result.notified, [])
  assert.equal(result.skipped, 'no assignees')
  assert.equal(cap.opts, undefined)
})

test('过滤掉邮箱为空的 assignee，剩余正常通知', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const result = await handleMergeableNotify(
    {
      ...basePayload,
      assignees: [
        { id: 1, name: 'A', username: 'a', email: '' },
        { id: 2, name: 'B', username: 'b', email: 'b@c.com' },
      ],
    },
    { mailer: memMailer(cap), store: memStore(), log: silentLog },
  )
  assert.deepEqual(result.notified, ['b@c.com'])
  assert.equal(cap.opts?.to, 'b@c.com')
})

test('全部 assignee 邮箱为空：跳过', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const result = await handleMergeableNotify(
    {
      ...basePayload,
      assignees: [{ id: 1, name: 'A', username: 'a', email: '' }],
    },
    { mailer: memMailer(cap), store: memStore(), log: silentLog },
  )
  assert.deepEqual(result.notified, [])
  assert.equal(result.skipped, 'no assignee emails')
})

test('作者无邮箱：不 cc', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const result = await handleMergeableNotify(
    { ...basePayload, user: { name: 'X', username: 'x' } },
    { mailer: memMailer(cap), store: memStore(), log: silentLog },
  )
  assert.deepEqual(result.notified, ['ling.zhong@yunqutech.com'])
  assert.equal('cc' in (cap.opts as object), false)
})

test('last_commit.id 缺失：用 iid+updated_at 兜底幂等 key', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const store = memStore()
  const payload = {
    ...basePayload,
    object_attributes: {
      ...basePayload.object_attributes,
      last_commit: undefined,
      updated_at: '2026-07-21T07:10:32Z',
    },
  } as MergeablePayload
  await handleMergeableNotify(payload, { mailer: memMailer(cap), store, log: silentLog })
  assert.equal(store.has('mergeable-notify:45:1012:2026-07-21T07:10:32Z'), true)
})

test('SMTP 失败：抛错，不记幂等（保证可重试）', async () => {
  const store = memStore()
  const failingMailer: Mailer = {
    sendMail: async () => {
      throw new Error('SMTP timeout')
    },
  }
  await assert.rejects(
    handleMergeableNotify(basePayload, { mailer: failingMailer, store, log: silentLog }),
    /SMTP timeout/,
  )
  assert.equal(store.has('mergeable-notify:45:1012:sha-abc'), false)
})

test('project.path_with_namespace 缺失：降级用 project.name', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const payload = {
    ...basePayload,
    project: { id: 45, name: 'web-ui' },
  } as MergeablePayload
  await handleMergeableNotify(payload, { mailer: memMailer(cap), store: memStore(), log: silentLog })
  assert.match(cap.opts?.html as string, /web-ui/)
})
```

- [ ] **Step 2: 跑测试验证失败**

Run: `node --import tsx --test apps/webhook/test/handleMergeableNotify.test.ts`
Expected: FAIL，`Cannot find module '../src/webhook/handleMergeableNotify'`

- [ ] **Step 3: 实现 handleMergeableNotify**

`apps/webhook/src/webhook/handleMergeableNotify.ts`:

```ts
import type { Mailer } from '../service/mailer'
import type { ProcessedStore } from '../util/processedStore'
import type { Logger } from '../util/log'
import { renderMergeableMail } from '../service/mailTemplate'
import { parseTbIds } from './parseTbIds'
import type { MergeablePayload } from './isMergeableEvent'

export interface HandleMergeableDeps {
  mailer: Mailer
  store: ProcessedStore
  log?: Logger
}

export interface MergeableNotifyResult {
  notified: string[]
  skipped?: string
}

/**
 * 处理「MR 进入可合并状态」事件：发邮件给 assignees（cc 作者），记录幂等。
 *
 * 幂等 key：mergeable-notify:<projectId>:<mrIid>:<headSha|updatedAt>
 * - 同一 MR 同一 head SHA 只通知一次
 * - 新 push 后 SHA 变化可再次通知
 *
 * 错误处理：
 * - 无 assignee / 全部邮箱空 → 跳过，不抛错
 * - SMTP 失败 → 抛错，不记幂等（保证可重试）
 *
 * @param payload 满足 isMergeableEvent 的 webhook payload
 * @param deps mailer + store + log
 */
export const handleMergeableNotify = async (
  payload: MergeablePayload,
  deps: HandleMergeableDeps,
): Promise<MergeableNotifyResult> => {
  const { mailer, store, log } = deps
  const a = payload.object_attributes

  const headSha = a.last_commit?.id
  const idempotencyValue = headSha || (a as unknown as { updated_at?: string }).updated_at || ''
  const key = `mergeable-notify:${payload.project.id}:${a.iid}:${idempotencyValue}`

  if (store.has(key)) {
    log?.info?.('mergeable-notify skipped: already notified', { key })
    return { notified: [], skipped: 'already notified for this SHA' }
  }

  if (!payload.assignees || payload.assignees.length === 0) {
    log?.info?.('mergeable-notify skipped: no assignees', { key })
    return { notified: [], skipped: 'no assignees' }
  }

  const toEmails = payload.assignees.map((as) => as.email).filter((e) => typeof e === 'string' && e.length > 0)
  if (toEmails.length === 0) {
    log?.info?.('mergeable-notify skipped: no assignee emails', { key })
    return { notified: [], skipped: 'no assignee emails' }
  }

  const ccEmail = payload.user?.email
  const cc = ccEmail ? [ccEmail] : []

  const tbIds = parseTbIds(`${a.last_commit?.title || ''} ${a.title || ''}`)
  const projectPath = payload.project.path_with_namespace || payload.project.name || ''

  const { subject, html } = renderMergeableMail({
    mrTitle: a.title,
    mrIid: a.iid,
    projectPath,
    sourceBranch: a.source_branch,
    targetBranch: a.target_branch,
    authorName: payload.user?.name || '',
    authorUsername: payload.user?.username || '',
    mrUrl: a.url,
    tbIds,
  })

  log?.info?.('mergeable-notify sending', { key, to: toEmails, cc, subject })

  await mailer.sendMail({ to: toEmails, ...(cc.length > 0 ? { cc } : {}), subject, html })

  store.mark(key, { to: toEmails, cc, subject, sentAt: new Date().toISOString() })
  log?.info?.('mergeable-notify sent', { key, notified: toEmails })

  return { notified: toEmails }
}
```

- [ ] **Step 4: 跑测试验证通过**

Run: `node --import tsx --test apps/webhook/test/handleMergeableNotify.test.ts`
Expected: PASS（全部 10 个）

- [ ] **Step 5: 提交**

```bash
git add apps/webhook/src/webhook/handleMergeableNotify.ts apps/webhook/test/handleMergeableNotify.test.ts
git commit -m "feat(webhook): handleMergeableNotify 主处理器"
```

---

### Task 5: 配置层支持 email 段

**Files:**
- Modify: `apps/webhook/src/config.ts`
- Modify: `apps/webhook/test/config.test.ts`
- Modify: `apps/webhook/config.example.json`

**Interfaces:**
- Produces: `WebhookConfig.email?: MailerConfig`

- [ ] **Step 1: 写失败测试（追加到现有 config.test.ts 末尾）**

在 `apps/webhook/test/config.test.ts` 末尾追加：

```ts

test('email 段缺失时 cfg.email 为 undefined', () => {
  const f = writeCfg(newDir(), { port: 3000, requireToken: false, teambition: validTb })
  const cfg = loadConfig(f)
  assert.equal(cfg.email, undefined)
})

test('email 段完整时正确加载', () => {
  const f = writeCfg(newDir(), {
    port: 3000,
    requireToken: false,
    teambition: validTb,
    email: {
      host: 'smtp.example.com',
      port: 465,
      secure: true,
      user: 'sender@example.com',
      pass: 'pwd',
      from: 'X <sender@example.com>',
    },
  })
  const cfg = loadConfig(f)
  assert.equal(cfg.email?.host, 'smtp.example.com')
  assert.equal(cfg.email?.port, 465)
  assert.equal(cfg.email?.user, 'sender@example.com')
})

test('email 段部分缺失时不强制校验（特性禁用）', () => {
  const f = writeCfg(newDir(), {
    port: 3000,
    requireToken: false,
    teambition: validTb,
    email: { host: 'smtp.example.com' },
  })
  const cfg = loadConfig(f)
  assert.equal(cfg.email?.host, 'smtp.example.com')
  assert.equal(cfg.email?.port, undefined)
})
```

- [ ] **Step 2: 跑测试验证失败**

Run: `node --import tsx --test apps/webhook/test/config.test.ts`
Expected: FAIL，`cfg.email is undefined`（因为类型上还没有该字段）

- [ ] **Step 3: 修改 config.ts**

在 `apps/webhook/src/config.ts` 中：

a. 在 `WebhookConfig` interface 的 `teambition` 字段后增加：

```ts
  email?: MailerConfig
```

b. 在 `import { fileURLToPath } from 'node:url'` 之后（或 import 区底部），增加导入：

```ts
import type { MailerConfig } from './service/mailer'
```

c. 在 `loadConfig` 函数中，`const rawGl = ...` 之后增加：

```ts
  const rawEmail = raw.email as Partial<MailerConfig> | undefined
```

d. 在返回的 `cfg` 对象中，`teambition: {...}` 之后增加：

```ts
    email: rawEmail
      ? {
          host: rawEmail.host,
          port: rawEmail.port,
          secure: rawEmail.secure,
          user: rawEmail.user,
          pass: rawEmail.pass,
          from: rawEmail.from,
        }
      : undefined,
```

- [ ] **Step 4: 跑测试验证通过**

Run: `node --import tsx --test apps/webhook/test/config.test.ts`
Expected: PASS（原 7 个 + 新 3 个 = 10 个）

- [ ] **Step 5: 更新 config.example.json**

`apps/webhook/config.example.json`：

```json
{
  "port": 3000,
  "requireToken": true,
  "gitlab": {
    "TOKEN": "",
    "API_BASE": "http://10.0.0.110/api/v4",
    "webhookSecret": "<填 GitLab webhook 配置页的 Secret Token>"
  },
  "teambition": {
    "APP_ID": "",
    "APP_SECRET": "",
    "ORG_ID": "",
    "OPERATOR_ID": ""
  },
  "statusNames": {
    "defect": "已修复未打包",
    "task": "开发完成"
  },
  "tfsUpdateNote": "MR 已合并，自动流转",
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

- [ ] **Step 6: 跑 typecheck + lint**

Run:
```bash
pnpm --filter @yq-workflow/webhook typecheck
pnpm lint
```
Expected: PASS

- [ ] **Step 7: 提交**

```bash
git add apps/webhook/src/config.ts apps/webhook/test/config.test.ts apps/webhook/config.example.json
git commit -m "feat(webhook): config 加载 email 段（SMTP 配置）"
```

---

### Task 6: server 接入分发逻辑

**Files:**
- Modify: `apps/webhook/src/server.ts`
- Modify: `apps/webhook/test/server.test.ts`

**Interfaces:**
- Consumes: `isMergeableEvent`、`handleMergeableNotify`、`createMailer`
- Produces: server 在收到非 merge 的 merge_request 事件时自动尝试可合并通知

- [ ] **Step 1: 写失败测试（追加到现有 server.test.ts）**

在 `apps/webhook/test/server.test.ts` 顶部新增 import：

```ts
import type { Mailer } from '../src/service/mailer'
```

在文件末尾追加（注意 baseConfig 需要先扩展，见 Step 3）：

```ts

const mergeableEvent = () => ({
  object_kind: 'merge_request',
  project: {
    id: 45,
    name: 'web-ui',
    web_url: 'http://x',
    path_with_namespace: 'g/p',
  },
  object_attributes: {
    iid: 1012,
    title: 'LTNQ-20414 x',
    action: 'update',
    state: 'opened',
    merge_status: 'can_be_merged',
    url: 'http://x/mr/1012',
    source_branch: 'a',
    target_branch: 'b',
    last_commit: { id: 'sha1', title: 'LTNQ-20414 x' },
  },
  user: { name: 'U', username: 'u', email: 'u@x.com' },
  assignees: [{ id: 2, name: 'A', username: 'aa', email: 'a@x.com' }],
})

const mockMailer = (cap: { opts?: Record<string, unknown> }): Mailer => ({
  sendMail: async (opts) => {
    cap.opts = opts
  },
})

const appWithMail = async (
  overrides: Partial<ServerDeps> = {},
  opts: { withEmail?: boolean } = {},
) =>
  buildServer(
    {
      ...baseConfig(),
      ...(opts.withEmail === false
        ? {}
        : {
            email: {
              host: 'smtp.example.com',
              port: 465,
              secure: true,
              user: 'sender@example.com',
              pass: 'pwd',
              from: 'X <sender@example.com>',
            },
          }),
    },
    {
      teambition: mockTb(),
      store: memStore(),
      notifyStore: memStore(),
      log: { info() {}, warn() {}, error() {} },
      ...overrides,
    },
  )

test('可合并事件：发邮件返回 processed', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const s = await appWithMail({ mailer: mockMailer(cap) })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    payload: mergeableEvent(),
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().processed, true)
  assert.deepEqual(res.json().notified, ['a@x.com'])
  assert.equal(cap.opts?.subject, '[GitLab 通知] MR!1012 待合并')
  await s.close()
})

test('可合并事件：email 配置缺失返回 skipped', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const s = await appWithMail({ mailer: mockMailer(cap) }, { withEmail: false })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    payload: mergeableEvent(),
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().skipped, 'mergeable-notify disabled: no email config')
  assert.equal(cap.opts, undefined)
  await s.close()
})

test('可合并事件：幂等命中返回 skipped', async () => {
  const store = memStore()
  store.mark('mergeable-notify:45:1012:sha1', {})
  const cap: { opts?: Record<string, unknown> } = {}
  const s = await appWithMail({ mailer: mockMailer(cap), notifyStore: store })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    payload: mergeableEvent(),
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().skipped, 'already notified for this SHA')
  assert.equal(cap.opts, undefined)
  await s.close()
})

test('合并事件不受影响（与可合并分支互斥）', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const s = await appWithMail({ mailer: mockMailer(cap) })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    payload: mergeEvent(),
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().processed, true)
  assert.equal(cap.opts, undefined)
  await s.close()
})

test('非 merge_request 事件：跳过', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const s = await appWithMail({ mailer: mockMailer(cap) })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    payload: { object_kind: 'push' },
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().skipped, 'not a merge event')
  assert.equal(cap.opts, undefined)
  await s.close()
})
```

- [ ] **Step 2: 跑测试验证失败**

Run: `node --import tsx --test apps/webhook/test/server.test.ts`
Expected: FAIL，`Cannot read properties of undefined (reading 'sendMail')` 或类型错误

- [ ] **Step 3: 改造 server.ts**

完整替换 `apps/webhook/src/server.ts` 中：

a. 顶部 import 新增：

```ts
import { isMergeableEvent } from './webhook/isMergeableEvent'
import { handleMergeableNotify } from './webhook/handleMergeableNotify'
import { createMailer, type Mailer } from './service/mailer'
import { fileURLToPath } from 'node:url'
```

b. `GitlabMergePayload` interface **保留不变**（`isMergeableEvent` 会用 `MergeablePayload` 类型断言，原 payload 类型仍兼容）

c. `ServerDeps` 扩展：

```ts
export interface ServerDeps {
  /** 测试注入 teambition 接口；缺省用 @yq-workflow/teambition 真实实现 */
  teambition?: TeambitionApi
  store?: ProcessedStore
  /** 可合并通知幂等存储；缺省用 createProcessedStore */
  notifyStore?: ProcessedStore
  /** 测试注入 mailer；缺省在 config.email 存在时用 createMailer */
  mailer?: Mailer
  log?: Logger
}
```

d. `buildServer` 函数体顶部（取 deps 后）增加：

```ts
  const notifyStore = deps.notifyStore || createProcessedStore(
    fileURLToPath(new URL('../data/mergeable-notified.json', import.meta.url)),
  )
  const mailer = deps.mailer || (config.email ? createMailer(config.email) : undefined)
```

e. 在 `POST /webhook` 处理器中，**原 `if (!isMergeEvent(payload)) { return { skipped: 'not a merge event' } }` 那一段替换为：**

```ts
    const payload = req.body as GitlabMergePayload

    if (isMergeEvent(payload)) {
      // ...（原合并处理逻辑不变，下面 Step 4 给出完整代码）
    } else if (isMergeableEvent(payload)) {
      if (!mailer || !config.email) {
        log.info('mergeable-notify disabled: no email config')
        return { skipped: 'mergeable-notify disabled: no email config' }
      }
      const result = await handleMergeableNotify(payload, { mailer, store: notifyStore, log })
      return { processed: true, ...result }
    } else {
      return { skipped: 'not a merge event' }
    }
```

- [ ] **Step 4: 完整重写 server.ts（给出最终版避免歧义）**

`apps/webhook/src/server.ts` 完整内容：

```ts
import Fastify, { type FastifyInstance } from 'fastify'
import { realpathSync } from 'node:fs'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { loadConfig, type WebhookConfig } from './config'
import { verifyToken } from './webhook/verifyToken'
import { isMergeEvent } from './webhook/isMergeEvent'
import { isMergeableEvent } from './webhook/isMergeableEvent'
import { parseTbIds } from './webhook/parseTbIds'
import { handleMerge } from './webhook/handleMerge'
import { handleMergeableNotify } from './webhook/handleMergeableNotify'
import { createProcessedStore, type ProcessedStore } from './util/processedStore'
import { createMailer, type Mailer } from './service/mailer'
import { createLog, type Logger } from './util/log'
import { type TeambitionApi } from './webhook/handleMerge'
import * as teambition from '@yq-workflow/teambition'

interface GitlabMergePayload {
  object_kind?: string
  project?: { id?: string | number; web_url?: string }
  object_attributes?: {
    iid?: number | string
    title?: string
    action?: string
    state?: string
    merge_commit_sha?: string
    url?: string
    last_commit?: { title?: string }
  }
}

export interface ServerDeps {
  /** 测试注入 teambition 接口；缺省用 @yq-workflow/teambition 真实实现 */
  teambition?: TeambitionApi
  store?: ProcessedStore
  /** 可合并通知幂等存储；缺省用 createProcessedStore(mergeable-notified.json) */
  notifyStore?: ProcessedStore
  /** 测试注入 mailer；缺省在 config.email 存在时用 createMailer */
  mailer?: Mailer
  log?: Logger
}

/**
 * 构建 Fastify 实例（便于测试注入依赖）。
 * @param config 已加载的 webhook 配置
 * @param deps 测试用注入（teambition / store / notifyStore / mailer / log）
 */
export const buildServer = (config: WebhookConfig, deps: ServerDeps = {}): FastifyInstance => {
  const log = deps.log || createLog()
  const store = deps.store || createProcessedStore(config.processedFile)
  const notifyStore =
    deps.notifyStore ||
    createProcessedStore(fileURLToPath(new URL('../data/mergeable-notified.json', import.meta.url)))
  const mailer = deps.mailer || (config.email ? createMailer(config.email) : undefined)
  const tb = deps.teambition || (teambition as TeambitionApi)
  const app = Fastify({ logger: false })

  app.get('/healthz', async () => ({ status: 'ok' }))

  app.post('/webhook', async (req, reply) => {
    const tokenHeader = req.headers['x-gitlab-token']
    const received = Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader
    if (
      !verifyToken(received, config.gitlab?.webhookSecret, { requireToken: config.requireToken })
    ) {
      return reply.code(401).send({ error: 'invalid token' })
    }

    const payload = req.body as GitlabMergePayload

    if (isMergeEvent(payload)) {
      const a = payload.object_attributes
      const key = `${payload.project?.id}:${a?.iid}:${a?.merge_commit_sha}`
      if (store.has(key)) {
        return { skipped: 'already processed' }
      }

      const lastCommitTitle = a?.last_commit?.title || ''
      const mrTitle = a?.title || ''
      const tbIds = parseTbIds(`${lastCommitTitle} ${mrTitle}`)

      const mrUrl =
        a?.url || `${payload.project?.web_url || ''}/-/merge_requests/${a?.iid ?? ''}`
      const mrIid = a?.iid ?? ''
      const mrLink = mrUrl ? `[MR!${mrIid}](${mrUrl})` : ''

      const note = mrIid ? `[MR!${mrIid}]已合并，任务自动流转` : config.tfsUpdateNote
      const result = await handleMerge(tbIds, {
        teambition: tb,
        statusNames: config.statusNames,
        tfsUpdateNote: note,
        mrLink,
        log,
      })
      store.mark(key, { tbIds, result })

      log.info('处理完成', {
        key,
        success: result.success,
        skipped: result.skipped,
        failed: result.failed.length,
      })
      return { processed: true, ...result }
    }

    if (isMergeableEvent(payload)) {
      if (!mailer || !config.email) {
        log.info('mergeable-notify disabled: no email config')
        return { skipped: 'mergeable-notify disabled: no email config' }
      }
      const result = await handleMergeableNotify(payload, { mailer, store: notifyStore, log })
      return { processed: true, ...result }
    }

    return { skipped: 'not a merge event' }
  })

  return app
}

const start = async (): Promise<void> => {
  const config = loadConfig()
  const app = buildServer(config)
  try {
    await app.listen({ port: config.port, host: '0.0.0.0' })
    console.log(`gitlab-webhook listening on :${config.port}`)
  } catch (e) {
    console.error(e)
    process.exit(1)
  }
}

const isMain = (): boolean => {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
  } catch {
    return false
  }
}
if (isMain()) start()
```

- [ ] **Step 5: 跑测试验证通过**

Run: `node --import tsx --test apps/webhook/test/server.test.ts`
Expected: PASS（原 + 新 5 个 = 全部）

- [ ] **Step 6: 跑 typecheck**

Run: `pnpm --filter @yq-workflow/webhook typecheck`
Expected: PASS

- [ ] **Step 7: 提交**

```bash
git add apps/webhook/src/server.ts apps/webhook/test/server.test.ts
git commit -m "feat(webhook): server 接入可合并事件分发到邮件通知"
```

---

### Task 7: 全量测试 + lint + typecheck + README

**Files:**
- Modify: `apps/webhook/README.md`

- [ ] **Step 1: 全量验证**

Run:
```bash
pnpm --filter @yq-workflow/webhook test
pnpm --filter @yq-workflow/webhook typecheck
pnpm lint
pnpm format
```
Expected: 全部 PASS（测试无 fail、lint 无 error、typecheck 无错）

如有 lint/format 问题，按提示修复后重新跑。

- [ ] **Step 2: 更新 README**

查看 `apps/webhook/README.md` 现有结构（如不存在则创建），在合适位置（「配置说明」段后）增加：

```markdown
## 可合并状态邮件通知

webhook 在 MR 进入可合并状态（`merge_status === 'can_be_merged'`）时，自动发邮件通知 assignees，作者 cc 抄送。

### 触发条件

- `object_kind === 'merge_request'`
- `action ∈ { update, approved, approval, open, reopen, unapproval }`
- `state === 'opened'`
- `merge_status === 'can_be_merged'`
- 至少 1 个 assignee

> MR 合并事件仍走原有 Teambition 流转逻辑，互不干扰。

### 幂等

按 `mergeable-notify:<projectId>:<mrIid>:<headSha>` 记录，同一 commit SHA 只通知一次；新 push 后 SHA 变化可再次通知。

### 配置

在 `config.local.json` 增加 `email` 段（缺失时特性静默禁用）：

\`\`\`json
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
\`\`\`

钉钉企业邮箱 SMTP 凭证：
- host: `smtp.qiye.aliyun.com`
- port: `465`（SSL）
- pass: 在 https://qiye.aliyun.com/ 账户安全生成「客户端专用密码」（非登录密码）
```

- [ ] **Step 3: 提交**

```bash
git add apps/webhook/README.md
git commit -m "docs(webhook): 邮件通知特性使用说明"
```

- [ ] **Step 4: 构建 + 启动验证**

Run:
```bash
pnpm --filter @yq-workflow/webhook build
pnpm --filter @yq-workflow/webhook start &
SERVER_PID=$!
sleep 2
curl -s http://localhost:3000/healthz
kill $SERVER_PID
```
Expected:
- build 无错
- `/healthz` 返回 `{"status":"ok"}`

- [ ] **Step 5: 端到端验证（用真实钉钉邮箱）**

用 curl 模拟一次可合并事件 webhook（替换 `mergeable-notified.json` 路径确保幂等未命中）：

```bash
rm -f apps/webhook/data/mergeable-notified.json
pnpm --filter @yq-workflow/webhook start &
SERVER_PID=$!
sleep 2

curl -s -X POST http://localhost:3000/webhook \
  -H "Content-Type: application/json" \
  -H "x-gitlab-token: <你的 webhookSecret>" \
  -d '{
    "object_kind": "merge_request",
    "project": {"id": 45, "name": "web-ui", "web_url": "http://yunqutech.gitlab.com/g/p", "path_with_namespace": "execution-platform/frontend/web-ui"},
    "object_attributes": {
      "iid": 1012,
      "title": "测试 MR LTNQ-20414",
      "action": "update",
      "state": "opened",
      "merge_status": "can_be_merged",
      "url": "http://yunqutech.gitlab.com/g/p/-/merge_requests/1012",
      "source_branch": "dev-x",
      "target_branch": "main",
      "last_commit": {"id": "test-sha-e2e", "title": "fix: LTNQ-20414"}
    },
    "user": {"name": "测试", "username": "tester", "email": "gitlab@yunqutech.com"},
    "assignees": [{"id": 19, "name": "鲍杰", "username": "jie.bao", "email": "jie.bao@yunqutech.com"}]
  }'

kill $SERVER_PID
```

Expected:
- 返回 `{"processed":true,"notified":["jie.bao@yunqutech.com"]}`
- 钉钉邮箱 `jie.bao@yunqutech.com` 收到邮件，主题 `[GitLab 通知] MR!1012 待合并`
- `apps/webhook/data/mergeable-notified.json` 出现 key `mergeable-notify:45:1012:test-sha-e2e`

- [ ] **Step 6: 最终提交（如有 README 或小修补）**

```bash
git status
# 如有未提交的 format/lint 修改：
git add -A
git commit -m "chore(webhook): lint/format 收尾"
```

---

## Self-Review

**1. Spec 覆盖**：
- §3.1 与合并处理并行 → Task 6 分发逻辑 ✓
- §3.2 触发判定 → Task 3 `isMergeableEvent` ✓
- §3.3 幂等策略 → Task 4 `handleMergeableNotify` + Task 6 `notifyStore` 独立文件 ✓
- §3.4 邮件发送 → Task 2 `createMailer` ✓
- §3.5 / §5 邮件模板 → Task 1 `renderMergeableMail` ✓
- §4 配置层 → Task 5 ✓
- §4 类型设计 → Task 3 `MergeablePayload`、Task 4 `MergeableNotifyResult` ✓
- §5 错误处理（无配置/无 assignee/部分邮箱空/SMTP 失败/幂等/字段缺失） → Task 4 测试全覆盖 ✓
- §6 测试设计 → 各 Task 单测 + Task 7 端到端 ✓
- §4.2 README → Task 7 Step 2 ✓
- §4.2 加 nodemailer 依赖 → Task 2 Step 1 ✓

**2. 占位扫描**：无 TBD/TODO/「类似 Task N」，每个步骤都有完整代码。

**3. 类型一致性**：
- `Mailer`（Task 2）→ Task 4 deps、Task 6 ServerDeps ✓
- `MailerConfig`（Task 2）→ Task 5 WebhookConfig.email ✓
- `MergeablePayload`（Task 3）→ Task 4 入参、Task 6 测试 ✓
- `ProcessedStore`（已有）→ Task 4/6 ✓
- `MergeableNotifyResult`（Task 4）→ Task 6 响应 ✓
- `isMergeableEvent` 返回 `payload is MergeablePayload`，server 中作为类型守卫自动收窄 ✓

