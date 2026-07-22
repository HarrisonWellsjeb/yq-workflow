import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { handleReviewNote } from '../src/webhook/handleReviewNote'
import type { Mailer, SendMailOptions } from '../src/service/mailer'
import type { ProcessedStore } from '../src/util/processedStore'
import type { ReviewNotePayload } from '../src/webhook/isReviewNoteEvent'
import { createUserEmailCache } from '../src/service/userCache'

const createUserEmailCacheForTest = createUserEmailCache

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

// mock 依赖：getMergeRequestDetail / getMergeRequestDiscussions / getUser
const mockDeps = (
  overrides: {
    blockingResolved?: boolean
    mrState?: string
    mergeStatus?: string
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
        notes: [
          { resolvable: true, resolved: false, body: '修复这个 bug', web_url: 'http://x#note_1' },
        ],
      },
    ],
  getUser: async (id: number) => ({
    id,
    email: id === 2 ? 'ling.zhong@yunqutech.com' : 'jie.bao@yunqutech.com',
    username: id === 2 ? 'ling.zhong' : 'jie.bao',
    name: id === 2 ? '钟大灵' : '鲍杰',
  }),
})

test('全部解决：发"待合并"邮件给 assignees（不 cc 作者，成功静默）', async () => {
  const cap: { opts?: SendMailOptions } = {}
  const store = memStore()
  const result = await handleReviewNote(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
    ...mockDeps({ blockingResolved: true, discussions: [] }),
  })

  assert.equal(result.action, 'mergeable')
  assert.deepEqual(result.notified, ['ling.zhong@yunqutech.com'])
  assert.equal(cap.opts?.subject, 'MR 待合并，急急急!!!')
  assert.deepEqual(cap.opts?.to, ['ling.zhong@yunqutech.com'])
  assert.equal('cc' in (cap.opts as object), false)
  assert.equal(store.has('note-notify:30684'), true)
})

test('有未解决：发"未解决"邮件给作者（不 cc）', async () => {
  const cap: { opts?: SendMailOptions } = {}
  const store = memStore()
  const result = await handleReviewNote(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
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

  assert.equal(result.action, 'unresolved')
  assert.deepEqual(result.notified, ['jie.bao@yunqutech.com'])
  assert.equal(cap.opts?.subject, '您的 MR 有未解决的 threads，请及时处理')
  assert.deepEqual(cap.opts?.to, ['jie.bao@yunqutech.com'])
  assert.equal('cc' in (cap.opts as object), false)
  assert.match(cap.opts?.html as string, /修复 bug/)
  assert.equal(store.has('note-notify:30684'), true)
})

test('议题全解决但 MR 有冲突：发"未解决"邮件给作者', async () => {
  const cap: { opts?: SendMailOptions } = {}
  const store = memStore()
  const result = await handleReviewNote(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
    ...mockDeps({
      blockingResolved: true,
      mergeStatus: 'cannot_be_merged',
      discussions: [],
    }),
  })

  assert.equal(result.action, 'unresolved')
  assert.deepEqual(result.notified, ['jie.bao@yunqutech.com'])
  assert.equal(cap.opts?.subject, '您的 MR 有未解决的 threads，请及时处理')
  assert.equal(store.has('note-notify:30684'), true)
})

test('幂等命中：skip', async () => {
  const cap: { opts?: SendMailOptions } = {}
  const store = memStore()
  store.mark('note-notify:30684', {})
  const result = await handleReviewNote(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
    ...mockDeps(),
  })
  assert.equal(result.action, 'skipped')
  assert.equal(cap.opts, undefined)
})

test('MR state 非 opened：skip', async () => {
  const cap: { opts?: SendMailOptions } = {}
  const result = await handleReviewNote(basePayload, {
    mailer: memMailer(cap),
    store: memStore(),
    log: silentLog,
    ...mockDeps({ mrState: 'merged' }),
  })
  assert.equal(result.action, 'skipped')
  assert.equal(cap.opts, undefined)
})

test('API 调用失败：抛错，不记幂等', async () => {
  const store = memStore()
  await assert.rejects(
    handleReviewNote(basePayload, {
      mailer: memMailer({}),
      store,
      log: silentLog,
      getMergeRequestDetail: async () => {
        throw new Error('API timeout')
      },
      getMergeRequestDiscussions: async () => [],
      getUser: async (id: number) => ({ id, email: '', username: '', name: '' }),
    }),
    /API timeout/,
  )
  assert.equal(store.has('note-notify:30684'), false)
})

test('email 缓存命中：不重复调 getUser', async () => {
  let getUserCalls = 0
  const cache = createUserEmailCacheForTest({
    fetcher: async (id) => {
      getUserCalls++
      return { id, email: `u${id}@x.com`, username: `u${id}`, name: `U${id}` }
    },
  })
  // 第一次调用会缓存
  await handleReviewNote(basePayload, {
    mailer: memMailer({}),
    store: memStore(),
    log: silentLog,
    userCache: cache,
    ...mockDeps({ blockingResolved: true, discussions: [] }),
  })
  const callsAfterFirst = getUserCalls
  // 第二次（不同 note id）应命中缓存
  await handleReviewNote(
    { ...basePayload, object_attributes: { ...basePayload.object_attributes, id: 30685 } },
    {
      mailer: memMailer({}),
      store: memStore(),
      log: silentLog,
      userCache: cache,
      ...mockDeps({ blockingResolved: true, discussions: [] }),
    },
  )
  assert.equal(getUserCalls, callsAfterFirst)
})

test('邮件发送失败 3 次后：通知作者通知失败', async () => {
  let calls = 0
  const failingMailer: Mailer = {
    sendMail: async () => {
      calls++
      throw new Error('SMTP timeout')
    },
  }
  const cap: { opts?: SendMailOptions } = {}
  // 第二个 mailer 用于"通知失败"邮件（捕获）
  const fallbackCap: { opts?: SendMailOptions } = {}
  const fallbackMailer: Mailer = {
    sendMail: async (opts) => {
      fallbackCap.opts = opts
    },
  }
  // 第 4 次调用起用 fallback mailer
  const smartMailer: Mailer = {
    sendMail: async (opts) => {
      if (calls < 3) {
        calls++
        throw new Error('SMTP timeout')
      }
      // 第 4 次（通知作者的失败通知）成功
      fallbackCap.opts = opts
    },
  }
  const store = memStore()
  const result = await handleReviewNote(basePayload, {
    mailer: smartMailer,
    store,
    log: silentLog,
    retryDelays: [0, 0, 0],
    ...mockDeps({ blockingResolved: true, discussions: [] }),
  })
  assert.equal(result.action, 'mergeable')
  assert.equal(calls, 3) // 重试 3 次
  // 通知失败邮件发给作者
  assert.match(fallbackCap.opts?.subject as string, /\[通知失败\]/)
  assert.deepEqual(fallbackCap.opts?.to, ['jie.bao@yunqutech.com'])
  assert.match(fallbackCap.opts?.html as string, /SMTP timeout/)
  assert.match(fallbackCap.opts?.html as string, /已重试 3 次/)
})

test('邮件发送重试后第 2 次成功：正常完成', async () => {
  let calls = 0
  const cap: { opts?: SendMailOptions } = {}
  const retryMailer: Mailer = {
    sendMail: async (opts) => {
      calls++
      if (calls === 1) throw new Error('transient error')
      cap.opts = opts
    },
  }
  const store = memStore()
  const result = await handleReviewNote(basePayload, {
    mailer: retryMailer,
    store,
    log: silentLog,
    retryDelays: [0, 0, 0],
    ...mockDeps({ blockingResolved: true, discussions: [] }),
  })
  assert.equal(result.action, 'mergeable')
  assert.equal(calls, 2) // 第 1 次失败 + 第 2 次成功
  assert.equal(cap.opts?.subject, 'MR 待合并，急急急!!!')
})
