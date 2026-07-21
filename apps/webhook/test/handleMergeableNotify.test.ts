import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { handleMergeableNotify } from '../src/webhook/handleMergeableNotify'
import type { Mailer, SendMailOptions } from '../src/service/mailer'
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
  assignees: [{ id: 2, name: '钟大灵', username: 'ling.zhong', email: 'ling.zhong@yunqutech.com' }],
}

const memMailer = (capture: { opts?: SendMailOptions }): Mailer => ({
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
  const cap: { opts?: SendMailOptions } = {}
  const store = memStore()
  const result = await handleMergeableNotify(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
  })

  assert.deepEqual(result.notified, ['ling.zhong@yunqutech.com'])
  assert.equal(cap.opts?.subject, '[GitLab 通知] MR!1012 待合并')
  assert.deepEqual(cap.opts?.to, ['ling.zhong@yunqutech.com'])
  assert.deepEqual(cap.opts?.cc, ['jie.bao@yunqutech.com'])
  assert.match(cap.opts?.html as string, /列级权限配置 LTNQ-20414/)
  assert.match(cap.opts?.html as string, /LTNQ-20414/)
  assert.equal(store.has('mergeable-notify:45:1012:sha-abc'), true)
})

test('幂等命中：跳过，不发邮件', async () => {
  const cap: { opts?: SendMailOptions } = {}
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
  const cap: { opts?: SendMailOptions } = {}
  const result = await handleMergeableNotify(
    { ...basePayload, assignees: [] },
    { mailer: memMailer(cap), store: memStore(), log: silentLog },
  )
  assert.deepEqual(result.notified, [])
  assert.equal(result.skipped, 'no assignees')
  assert.equal(cap.opts, undefined)
})

test('过滤掉邮箱为空的 assignee，剩余正常通知', async () => {
  const cap: { opts?: SendMailOptions } = {}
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
  assert.deepEqual(cap.opts?.to, ['b@c.com'])
})

test('全部 assignee 邮箱为空：跳过', async () => {
  const cap: { opts?: SendMailOptions } = {}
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
  const cap: { opts?: SendMailOptions } = {}
  const result = await handleMergeableNotify(
    { ...basePayload, user: { name: 'X', username: 'x' } },
    { mailer: memMailer(cap), store: memStore(), log: silentLog },
  )
  assert.deepEqual(result.notified, ['ling.zhong@yunqutech.com'])
  assert.equal('cc' in (cap.opts as object), false)
})

test('last_commit.id 缺失：用 iid+updated_at 兜底幂等 key', async () => {
  const cap: { opts?: SendMailOptions } = {}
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
  const cap: { opts?: SendMailOptions } = {}
  const payload = {
    ...basePayload,
    project: { id: 45, name: 'web-ui' },
  } as MergeablePayload
  await handleMergeableNotify(payload, {
    mailer: memMailer(cap),
    store: memStore(),
    log: silentLog,
  })
  assert.match(cap.opts?.html as string, /web-ui/)
})
