import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { handleReviewNote, clearMrDebounce } from '../src/webhook/handleReviewNote'
import type { Mailer, SendMailOptions } from '../src/service/mailer'
import type { ProcessedStore } from '../src/util/processedStore'
import type { ReviewNotePayload } from '../src/webhook/isReviewNoteEvent'

const basePayload: ReviewNotePayload = {
  object_kind: 'note',
  object_attributes: {
    id: 30684,
    noteable_type: 'MergeRequest',
    author_id: 1,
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
  project: { id: 45, path_with_namespace: 'execution-platform/frontend/web-ui' },
}

const memMailer = (cap: { opts?: SendMailOptions }): Mailer => ({
  sendMail: async (opts) => {
    cap.opts = opts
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

const mockDeps = (
  overrides: {
    blockingResolved?: boolean
    mrState?: string
    mergeStatus?: string
    sha?: string
    discussions?: Array<{
      id?: string
      individual_note?: boolean
      notes: Array<{ resolvable: boolean; resolved: boolean; body: string; web_url?: string }>
    }>
  } = {},
) => ({
  getMergeRequestDetail: async () => ({
    iid: 1018,
    title: '列级权限配置 LTNQ-20414',
    state: overrides.mrState || 'opened',
    merge_status: overrides.mergeStatus || 'can_be_merged',
    sha: overrides.sha || 'sha-abc',
    blocking_discussions_resolved: overrides.blockingResolved ?? false,
    has_conflicts: overrides.mergeStatus === 'cannot_be_merged',
    web_url: 'http://gitlab.example.com/g/p/-/merge_requests/1018',
    source_branch: 'dev-x',
    target_branch: 'main',
    author: { id: 19, name: '鲍杰', username: 'jie.bao' },
    assignees: [{ id: 2, name: '钟大灵', username: 'ling.zhong' }],
  }),
  getMergeRequestDiscussions: async () =>
    overrides.discussions || [
      {
        id: 'd1',
        individual_note: false,
        notes: [{ resolvable: true, resolved: false, body: '修复这个 bug', web_url: 'http://x#note_1' }],
      },
    ],
  getUser: async (id: number) => ({
    id,
    email: id === 2 ? 'ling.zhong@yunqutech.com' : 'jie.bao@yunqutech.com',
    username: id === 2 ? 'ling.zhong' : 'jie.bao',
    name: id === 2 ? '钟大灵' : '鲍杰',
  }),
})

/** 等待 debounce + 执行完成 */
const waitForDebounce = (ms = 150) =>
  new Promise((resolve) => setTimeout(resolve, ms))

test('全部解决：debounce 后发"待合并"邮件给 assignees（不 cc）', async () => {
  clearMrDebounce(1018)
  const cap: { opts?: SendMailOptions } = {}
  const store = memStore()
  const result = await handleReviewNote(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
    debounceMs: 50,
    ...mockDeps({ blockingResolved: true, discussions: [] }),
  })
  assert.equal(result.action, 'debounced')
  await waitForDebounce(100)

  assert.equal(cap.opts?.subject, 'MR 待合并，急急急!!!')
  assert.deepEqual(cap.opts?.to, ['ling.zhong@yunqutech.com'])
  assert.equal('cc' in (cap.opts as object), false)
  assert.equal(store.has('mergeable:1018:sha-abc'), true)
})

test('有未解决：debounce 后发"未解决"邮件给作者（不 cc）', async () => {
  clearMrDebounce(1018)
  const cap: { opts?: SendMailOptions } = {}
  const store = memStore()
  await handleReviewNote(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
    debounceMs: 50,
    ...mockDeps({
      blockingResolved: false,
      discussions: [
        {
          id: 'd1',
          individual_note: false,
          notes: [{ resolvable: true, resolved: false, body: '修复 bug', web_url: 'http://x#1' }],
        },
      ],
    }),
  })
  await waitForDebounce(100)

  assert.equal(cap.opts?.subject, '您的 MR 有未解决的 threads，请及时处理')
  assert.deepEqual(cap.opts?.to, ['jie.bao@yunqutech.com'])
  assert.equal('cc' in (cap.opts as object), false)
  assert.match(cap.opts?.html as string, /修复 bug/)
  assert.equal(store.has('unresolved:1018:sha-abc'), true)
})

test('议题全解决但 MR 有冲突：发"未解决"邮件给作者', async () => {
  clearMrDebounce(1018)
  const cap: { opts?: SendMailOptions } = {}
  const store = memStore()
  await handleReviewNote(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
    debounceMs: 50,
    ...mockDeps({
      blockingResolved: true,
      mergeStatus: 'cannot_be_merged',
      discussions: [],
    }),
  })
  await waitForDebounce(100)

  assert.equal(cap.opts?.subject, '您的 MR 有未解决的 threads，请及时处理')
  assert.deepEqual(cap.opts?.to, ['jie.bao@yunqutech.com'])
  assert.equal(store.has('unresolved:1018:sha-abc'), true)
})

test('幂等：同一 MR + 同一 SHA 的 mergeable 只发一次', async () => {
  clearMrDebounce(1018)
  const cap: { opts?: SendMailOptions } = {}
  const store = memStore()
  // 第一次
  await handleReviewNote(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
    debounceMs: 50,
    ...mockDeps({ blockingResolved: true, discussions: [] }),
  })
  await waitForDebounce(100)
  assert.equal(cap.opts?.subject, 'MR 待合并，急急急!!!')

  // 第二次（不同 note id，但同 MR 同 SHA）
  cap.opts = undefined
  clearMrDebounce(1018)
  await handleReviewNote(
    { ...basePayload, object_attributes: { ...basePayload.object_attributes, id: 30700 } },
    {
      mailer: memMailer(cap),
      store,
      log: silentLog,
      debounceMs: 50,
      ...mockDeps({ blockingResolved: true, discussions: [] }),
    },
  )
  await waitForDebounce(100)
  assert.equal(cap.opts, undefined) // 被幂等跳过
})

test('push 新代码（SHA 变化）：可再次发送', async () => {
  clearMrDebounce(1018)
  const cap: { opts?: SendMailOptions } = {}
  const store = memStore()
  // 第一次 sha-abc
  await handleReviewNote(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
    debounceMs: 50,
    ...mockDeps({ blockingResolved: false, sha: 'sha-abc', discussions: [] }),
  })
  await waitForDebounce(100)
  // sha-abc 没有 unresolved → 发 mergeable
  assert.equal(store.has('mergeable:1018:sha-abc'), true)

  // push 后 sha 变成 sha-new
  const cap2: { opts?: SendMailOptions } = {}
  clearMrDebounce(1018)
  await handleReviewNote(
    { ...basePayload, object_attributes: { ...basePayload.object_attributes, id: 30701 } },
    {
      mailer: memMailer(cap2),
      store,
      log: silentLog,
      debounceMs: 50,
      ...mockDeps({ blockingResolved: true, sha: 'sha-new', discussions: [] }),
    },
  )
  await waitForDebounce(100)
  assert.equal(cap2.opts?.subject, 'MR 待合并，急急急!!!')
  assert.equal(store.has('mergeable:1018:sha-new'), true)
})

test('MR 已合并/关闭：skip 且清 debounce', async () => {
  clearMrDebounce(1018)
  const cap: { opts?: SendMailOptions } = {}
  const store = memStore()
  await handleReviewNote(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
    debounceMs: 50,
    ...mockDeps({ mrState: 'merged' }),
  })
  await waitForDebounce(100)
  assert.equal(cap.opts, undefined)
})

test('API 调用失败：error 日志，不记幂等', async () => {
  clearMrDebounce(1018)
  const store = memStore()
  await handleReviewNote(basePayload, {
    mailer: memMailer({}),
    store,
    log: silentLog,
    debounceMs: 50,
    getMergeRequestDetail: async () => {
      throw new Error('API timeout')
    },
    getMergeRequestDiscussions: async () => [],
    getUser: async (id: number) => ({ id, email: '', username: '', name: '' }),
  })
  await waitForDebounce(100)
  assert.equal(store.has('mergeable:1018:sha-abc'), false)
  assert.equal(store.has('unresolved:1018:sha-abc'), false)
})

test('debounce 期间多条 note hook：只执行最后一次', async () => {
  clearMrDebounce(1018)
  let detailCalls = 0
  const cap: { opts?: SendMailOptions } = {}
  const store = memStore()
  const deps = {
    mailer: memMailer(cap),
    store,
    log: silentLog,
    debounceMs: 80,
    getMergeRequestDetail: async () => {
      detailCalls++
      return {
        iid: 1018,
        title: 'test',
        state: 'opened',
        merge_status: 'can_be_merged',
        sha: 'sha-abc',
        blocking_discussions_resolved: true,
        has_conflicts: false,
        web_url: 'http://x',
        source_branch: 'a',
        target_branch: 'b',
        author: { id: 19, name: 'U', username: 'u' },
        assignees: [{ id: 2, name: 'A', username: 'aa' }],
      }
    },
    getMergeRequestDiscussions: async () => [],
    getUser: async (id: number) => ({ id, email: id === 2 ? 'a@x.com' : 'u@x.com', username: 'u', name: 'U' }),
  }
  // 连续 3 次 note hook（间隔 20ms，debounce 80ms）
  await handleReviewNote(basePayload, deps)
  await new Promise((r) => setTimeout(r, 20))
  await handleReviewNote(
    { ...basePayload, object_attributes: { ...basePayload.object_attributes, id: 30710 } },
    deps,
  )
  await new Promise((r) => setTimeout(r, 20))
  await handleReviewNote(
    { ...basePayload, object_attributes: { ...basePayload.object_attributes, id: 30711 } },
    deps,
  )
  // debounce 到期前 detailCalls 应为 0
  assert.equal(detailCalls, 0)
  await waitForDebounce(120)
  // 只执行了一次回查
  assert.equal(detailCalls, 1)
})
