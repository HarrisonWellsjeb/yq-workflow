import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildServer, type ServerDeps } from '../src/server'
import type { WebhookConfig } from '../src/config'
import type { TeambitionApi } from '../src/webhook/handleMerge'
import type { ProcessedStore } from '../src/util/processedStore'

const names = { defect: '已修复未打包', task: '开发完成' }
const note = 'MR 已合并，自动流转'

const mockTb = (): TeambitionApi => ({
  getTaskDetail: async () => ({
    result: [{ id: 'tid', taskId: 'tid', sfcId: 'sfc', projectId: 'pid' }],
  }),
  searchScenarioFieldConfig: async () => ({
    result: [{ _id: 'sfc', name: '缺陷', icon: 'bug' }],
  }),
  listTaskTfs: async () => [{ id: 'nid', name: '已修复未打包' }],
  updateTaskTfs: async () => ({ ok: true }),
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

const baseConfig = (overrides?: Partial<WebhookConfig>): WebhookConfig => ({
  port: 0,
  requireToken: true,
  gitlab: { webhookSecret: 'sec' },
  statusNames: names,
  tfsUpdateNote: note,
  processedFile: join(tmpdir(), 'yq-webhook-test.json'),
  teambition: { APP_ID: '', APP_SECRET: '', ORG_ID: '', OPERATOR_ID: '' },
  ...overrides,
})

const mergeEvent = (title = '[LTNQ-1] 修复', sha = 'sha1') => ({
  object_kind: 'merge_request',
  object_attributes: { title, iid: 1, action: 'merge', state: 'merged', merge_commit_sha: sha },
  project: { id: 42 },
})

const app = async (overrides: Partial<ServerDeps> & { config?: Partial<WebhookConfig> } = {}) => {
  const { config: cfgOverrides, ...depsOverrides } = overrides
  return buildServer(baseConfig(cfgOverrides), {
    teambition: mockTb(),
    store: memStore(),
    log: { info() {}, warn() {}, error() {} },
    ...depsOverrides,
  })
}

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

test('错误 token 返回 401', async () => {
  const s = await app()
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'bad' },
    body: mergeEvent(),
  })
  assert.equal(res.statusCode, 401)
  await s.close()
})

test('非合并事件返回 200 且 skipped', async () => {
  const s = await app()
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: {
      object_kind: 'merge_request',
      object_attributes: { action: 'open', state: 'opened', title: '[LTNQ-1]' },
    },
  })
  assert.equal(res.statusCode, 200)
  assert.match(res.json().skipped, /not a merge event/)
  await s.close()
})

test('合并事件处理成功并返回摘要', async () => {
  const s = await app()
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: mergeEvent('[LTNQ-1] 修复'),
  })
  assert.equal(res.statusCode, 200)
  const body = res.json()
  assert.equal(body.processed, true)
  assert.equal(body.total, 1)
  assert.equal(body.success, 1)
  await s.close()
})

test('同一合并事件重复请求被幂等跳过', async () => {
  const store = memStore()
  const s = await app({ store })
  await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: mergeEvent('[LTNQ-1]', 'same-sha'),
  })
  const res2 = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: mergeEvent('[LTNQ-1]', 'same-sha'),
  })
  assert.equal(res2.statusCode, 200)
  assert.match(res2.json().skipped, /already processed/)
  await s.close()
})

test('部分任务失败仍返回 200 且含 failed', async () => {
  const tb = mockTb()
  tb.searchScenarioFieldConfig = async () => ({
    result: [{ _id: 'sfc', name: '其他', icon: 'meeting' }],
  })
  const s = await app({ teambition: tb })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: mergeEvent('[LTNQ-1]'),
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().failed.length, 1)
  await s.close()
})

test('userMap 将 GitLab user id 映射为 Teambition 操作人', async () => {
  let lastUpdateOpId: string | undefined
  const tb: TeambitionApi = {
    getTaskDetail: async (_ids, opId) => {
      lastUpdateOpId = opId
      return { result: [{ id: 'tid', taskId: 'tid', sfcId: 'sfc', projectId: 'pid' }] }
    },
    searchScenarioFieldConfig: async (_pid, opId) => {
      lastUpdateOpId = opId
      return { result: [{ _id: 'sfc', name: '缺陷', icon: 'bug' }] }
    },
    listTaskTfs: async (_tid, opId) => {
      lastUpdateOpId = opId
      return [{ id: 'nid', name: '已修复未打包' }]
    },
    updateTaskTfs: async (_tid, _payload, opId) => {
      lastUpdateOpId = opId
      return { ok: true }
    },
  }
  const s = await app({
    teambition: tb,
    config: { userMap: { '99': 'tb-user-operator' } },
  })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: { ...mergeEvent('[LTNQ-1]'), user: { id: 99 } },
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().success, 1)
  assert.equal(lastUpdateOpId, 'tb-user-operator')
  await s.close()
})

test('未配置 userMap 时使用默认操作人', async () => {
  let lastUpdateOpId: string | undefined
  const tb: TeambitionApi = {
    getTaskDetail: async (_ids, opId) => {
      lastUpdateOpId = opId
      return { result: [{ id: 'tid', taskId: 'tid', sfcId: 'sfc', projectId: 'pid' }] }
    },
    searchScenarioFieldConfig: async (_pid, opId) => {
      lastUpdateOpId = opId
      return { result: [{ _id: 'sfc', name: '缺陷', icon: 'bug' }] }
    },
    listTaskTfs: async (_tid, opId) => {
      lastUpdateOpId = opId
      return [{ id: 'nid', name: '已修复未打包' }]
    },
    updateTaskTfs: async (_tid, _payload, opId) => {
      lastUpdateOpId = opId
      return { ok: true }
    },
  }
  const s = await app({ teambition: tb })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    body: mergeEvent('[LTNQ-1]'),
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().success, 1)
  assert.equal(lastUpdateOpId, undefined, '未传 operatorId 时为 undefined')
  await s.close()
})
