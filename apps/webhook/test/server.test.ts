import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildServer, type ServerDeps } from '../src/server'
import type { WebhookConfig } from '../src/config'
import type { TeambitionApi } from '../src/webhook/handleMerge'
import type { ProcessedStore } from '../src/util/processedStore'
import type { Mailer, SendMailOptions } from '../src/service/mailer'
import { clearMrDebounce } from '../src/webhook/handleReviewNote'

const names = { defect: '已修复未打包', task: '开发完成' }
const note = 'MR 已合并，自动流转'

const mockTb = (): TeambitionApi => ({
  getTaskDetail: async () => ({
    result: [
      { id: 'tid', taskId: 'tid', sfcId: 'sfc', projectId: 'pid', executorId: 'exec', tfsId: null },
    ],
  }),
  searchScenarioFieldConfig: async () => ({ result: [{ _id: 'sfc', name: '缺陷', icon: 'bug' }] }),
  listTaskTfs: async () => [{ id: 'nid', name: '已修复未打包' }],
  updateTaskTfs: async () => ({ ok: true }),
  addTaskComment: async () => ({ ok: true }),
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

const baseConfig = (): WebhookConfig => ({
  port: 0,
  requireToken: true,
  gitlab: { webhookSecret: 'sec' },
  statusNames: names,
  tfsUpdateNote: note,
  processedFile: join(tmpdir(), 'yq-webhook-test.json'),
  teambition: { APP_ID: '', APP_SECRET: '', ORG_ID: '' },
})

const mergeEvent = (
  lastCommitTitle = 'fix: LTNQ-1 修复bug',
  sha = 'sha1',
  mrTitle = 'MR 标题不重要',
) => ({
  object_kind: 'merge_request',
  object_attributes: {
    iid: 1,
    action: 'merge',
    state: 'merged',
    merge_commit_sha: sha,
    title: mrTitle,
    url: 'http://gitlab.example.com/project/-/merge_requests/1',
    last_commit: { title: lastCommitTitle },
  },
  project: { id: 42, web_url: 'http://gitlab.example.com/project' },
})

const app = async (overrides: Partial<ServerDeps> = {}) =>
  buildServer(baseConfig(), {
    teambition: mockTb(),
    store: memStore(),
    log: { info() {}, warn() {}, error() {} },
    ...overrides,
  })

test('/healthz 返回 200', async () => {
  const s = await app()
  const res = await s.inject({ method: 'GET', url: '/healthz' })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().status, 'ok')
  await s.close()
})

test('缺少 token 返回 401', async () => {
  const s = await app()
  const res = await s.inject({ method: 'POST', url: '/webhook', body: mergeEvent() })
  assert.equal(res.statusCode, 401)
  await s.close()
})

test('非合并事件返回 skipped', async () => {
  const s = await app()
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: {
      object_kind: 'merge_request',
      object_attributes: { action: 'open', state: 'opened' },
    },
  })
  assert.match(res.json().skipped, /not a merge event/)
  await s.close()
})

test('单 ticket 自动流转', async () => {
  const s = await app()
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: mergeEvent('fix: LTNQ-1 修复'),
  })
  const body = res.json()
  assert.equal(body.processed, true)
  assert.equal(body.total, 1)
  assert.equal(body.success, 1)
  await s.close()
})

test('无 ticket 跳过', async () => {
  const s = await app()
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: mergeEvent('普通提交无编号'),
  })
  const body = res.json()
  assert.equal(body.processed, true)
  assert.equal(body.total, 0)
  await s.close()
})

test('MR title 含 ticket 但 last commit 不含时仍触发流转', async () => {
  const s = await app()
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: mergeEvent('普通提交无编号', 'sha1', 'feat: LTNQ-99 新功能'),
  })
  const body = res.json()
  assert.equal(body.processed, true)
  assert.equal(body.total, 1)
  assert.equal(body.success, 1)
  await s.close()
})

test('MR title 与 last commit 的不同 ticket 合并去重', async () => {
  const tb = mockTb()
  let updated = 0
  tb.updateTaskTfs = async () => {
    updated++
    return { ok: true }
  }
  const s = await app({ teambition: tb })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: mergeEvent('fix: LTNQ-1 修复', 'sha1', 'feat: LTNQ-1 和 LTNQ-2 总纲'),
  })
  const body = res.json()
  assert.equal(body.total, 2)
  assert.equal(updated, 2)
  await s.close()
})

test('多 ticket 全部自动流转', async () => {
  const tb = mockTb()
  let commented = 0
  let updated = 0
  tb.addTaskComment = async () => {
    commented++
    return { ok: true }
  }
  tb.updateTaskTfs = async () => {
    updated++
    return { ok: true }
  }
  const s = await app({ teambition: tb })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: mergeEvent('fix: LTNQ-1 和 LTNQ-2 混在一起'),
  })
  const body = res.json()
  assert.equal(body.total, 2)
  assert.equal(body.success, 2)
  assert.equal(commented, 2)
  assert.equal(updated, 2)
  await s.close()
})

test('已在目标状态时跳过', async () => {
  const tb = mockTb()
  let updated = 0
  tb.updateTaskTfs = async () => {
    updated++
    return { ok: true }
  }
  // 覆盖 getTaskDetail 返回 tfsId 已在目标状态
  tb.getTaskDetail = async () => ({
    result: [
      {
        id: 'tid',
        taskId: 'tid',
        sfcId: 'sfc',
        projectId: 'pid',
        executorId: 'exec',
        tfsId: 'nid', // 与目标节点 ID 一致
      },
    ],
  })
  const s = await app({ teambition: tb })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: mergeEvent('fix: LTNQ-1 修复'),
  })
  const body = res.json()
  assert.equal(body.skipped, 1)
  assert.equal(updated, 0)
  await s.close()
})

test('幂等跳过', async () => {
  const store = memStore()
  const s = await app({ store })
  await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: mergeEvent('fix: LTNQ-1', 'same-sha'),
  })
  const res2 = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: mergeEvent('fix: LTNQ-1', 'same-sha'),
  })
  assert.match(res2.json().skipped, /already processed/)
  await s.close()
})

test('流转说明包含 MR 编号', async () => {
  let observedNote = ''
  const tb = mockTb()
  tb.updateTaskTfs = async (_taskId, payload) => {
    observedNote = (payload as { tfsUpdateNote?: string }).tfsUpdateNote ?? ''
    return { ok: true }
  }
  const s = await app({ teambition: tb })
  await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: mergeEvent('fix: LTNQ-1 修复'),
  })
  assert.equal(observedNote, '[MR!1]已合并，任务自动流转')
  await s.close()
})

const mockMailer = (cap: { opts?: SendMailOptions }): Mailer => ({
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

const noteEvent = (authorId = 1, noteId = 99999) => ({
  object_kind: 'note',
  object_attributes: {
    id: noteId,
    noteable_type: 'MergeRequest',
    author_id: authorId,
    system: false,
    note: '代码审查报告',
  },
  merge_request: {
    iid: 1018,
    state: 'opened',
    merge_status: 'can_be_merged',
    assignee_ids: [2],
    author_id: 19,
  },
  project: { id: 45, path_with_namespace: 'g/p' },
})

const mockReviewDeps = (opts: { blockingResolved?: boolean } = {}) => ({
  getMergeRequestDetail: async () => ({
    iid: 1018,
    title: '测试 MR LTNQ-20414',
    state: 'opened',
    merge_status: 'can_be_merged',
    sha: 'sha-test',
    blocking_discussions_resolved: opts.blockingResolved ?? false,
    has_conflicts: false,
    web_url: 'http://x/mr/1018',
    source_branch: 'a',
    target_branch: 'b',
    author: { id: 19, name: 'U', username: 'u' },
    assignees: [{ id: 2, name: 'A', username: 'aa' }],
  }),
  getMergeRequestDiscussions: async () =>
    opts.blockingResolved
      ? []
      : [
          {
            notes: [
              { resolvable: true, resolved: false, body: 'fix this', web_url: 'http://x#note_1' },
            ],
          },
        ],
  getUser: async (id: number) => ({
    id,
    email: id === 2 ? 'a@x.com' : 'u@x.com',
    username: id === 2 ? 'aa' : 'uu',
    name: id === 2 ? 'A' : 'U',
  }),
  debounceMs: 50,
})

const waitForDebounce = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms))

test('Note Hook 全部解决：debounce 后发"待合并"邮件', async () => {
  const cap: { opts?: SendMailOptions } = {}
  const s = await appWithMail({
    mailer: mockMailer(cap),
    notifyStore: memStore(),
    ...mockReviewDeps({ blockingResolved: true }),
  })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    payload: noteEvent(),
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().action, 'debounced')
  await waitForDebounce()
  assert.equal(cap.opts?.subject, 'MR 待合并，急急急!!!')
  clearMrDebounce(1018)
  await s.close()
})

test('Note Hook 有未解决：debounce 后发"未解决"邮件给作者', async () => {
  const cap: { opts?: SendMailOptions } = {}
  const s = await appWithMail({
    mailer: mockMailer(cap),
    notifyStore: memStore(),
    ...mockReviewDeps({ blockingResolved: false }),
  })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    payload: noteEvent(),
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().action, 'debounced')
  await waitForDebounce()
  assert.equal(cap.opts?.subject, '您的 MR 有未解决的 threads，请及时处理')
  clearMrDebounce(1018)
  await s.close()
})

test('Note Hook 作者自己评论：skip', async () => {
  const cap: { opts?: SendMailOptions } = {}
  const s = await appWithMail({
    mailer: mockMailer(cap),
    notifyStore: memStore(),
    ...mockReviewDeps(),
  })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    payload: noteEvent(19),
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().skipped, 'not a merge event')
  assert.equal(cap.opts, undefined)
  clearMrDebounce(1018)
  await s.close()
})

test('Note Hook 幂等：同 MR 同 SHA 第二次 skip', async () => {
  const store = memStore()
  const cap: { opts?: SendMailOptions } = {}
  const s = await appWithMail({
    mailer: mockMailer(cap),
    notifyStore: store,
    ...mockReviewDeps({ blockingResolved: true }),
  })
  // 第一次：发邮件
  await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    payload: noteEvent(1, 88888),
  })
  await waitForDebounce()
  assert.equal(cap.opts?.subject, 'MR 待合并，急急急!!!')

  // 第二次：不同 note id，同 MR 同 SHA → 幂等跳过
  cap.opts = undefined
  await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    payload: noteEvent(1, 88889),
  })
  await waitForDebounce()
  assert.equal(cap.opts, undefined) // 被幂等跳过
  clearMrDebounce(1018)
  await s.close()
})
