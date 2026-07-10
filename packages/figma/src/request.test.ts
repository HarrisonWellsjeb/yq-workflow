import { test, before, after, beforeEach, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'

import { request, FigmaApiError, API_BASE } from './request'
import { resetSecretsCache } from './config'

const ORIG_ENV = process.env.FIGMA_TOKEN

before(() => {
  process.env.FIGMA_TOKEN = 'test-token'
})

after(() => {
  if (ORIG_ENV === undefined) delete process.env.FIGMA_TOKEN
  else process.env.FIGMA_TOKEN = ORIG_ENV
})

let fetchMock: ReturnType<typeof mock.fn>
let originalFetch: typeof globalThis.fetch

beforeEach(() => {
  resetSecretsCache()
  originalFetch = globalThis.fetch
  fetchMock = mock.fn()
  globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
})

test('注入 Authorization: Bearer header，URL 拼接 API_BASE + path', async () => {
  fetchMock.mock.mockImplementation(async () => ({
    ok: true,
    json: async () => ({ result: 'ok' }),
  }))
  await request('/files/abc')
  assert.equal(fetchMock.mock.calls.length, 1)
  const [url, init] = fetchMock.mock.calls[0].arguments
  assert.equal(url, `${API_BASE}/files/abc`)
  assert.equal(
    ((init as RequestInit).headers as Record<string, string>)['Authorization'],
    'Bearer test-token',
  )
})

test('query 对象序列化：普通键值 + undefined 跳过 + number/boolean 转字符串', async () => {
  fetchMock.mock.mockImplementation(async () => ({ ok: true, json: async () => ({}) }))
  await request('/files/abc', {
    query: { depth: 2, ids: '1:2', geometry: undefined, flat: true },
  })
  const url = fetchMock.mock.calls[0].arguments[0] as string
  assert.ok(url.startsWith(`${API_BASE}/files/abc?`), url)
  // 顺序不稳定，逐项断言存在性
  assert.ok(url.includes('depth=2'), url)
  assert.ok(url.includes('ids=1%3A2'), url) // 冒号会被 encodeURI
  assert.ok(url.includes('flat=true'), url)
  assert.ok(!url.includes('geometry'), url) // undefined 被跳过
})

test('body 存在时设 Content-Type: application/json 并序列化', async () => {
  fetchMock.mock.mockImplementation(async () => ({ ok: true, json: async () => ({}) }))
  await request('/comments/abc', { method: 'POST', body: { message: 'hi' } })
  const init = fetchMock.mock.calls[0].arguments[1] as RequestInit
  assert.equal(init.method, 'POST')
  assert.equal((init.headers as Record<string, string>)['Content-Type'], 'application/json')
  assert.equal(init.body, JSON.stringify({ message: 'hi' }))
})

test('成功时返回 res.json()', async () => {
  fetchMock.mock.mockImplementation(async () => ({
    ok: true,
    json: async () => ({ data: 42 }),
  }))
  const r = await request<{ data: number }>('/me')
  assert.deepEqual(r, { data: 42 })
})

test('!res.ok 时抛 FigmaApiError，含 status/statusText/path/responseBody', async () => {
  fetchMock.mock.mockImplementation(async () => ({
    ok: false,
    status: 403,
    statusText: 'Forbidden',
    text: async () => '{"err":"no access"}',
  }))
  await assert.rejects(
    () => request('/files/xyz'),
    (err: unknown) => {
      assert.ok(err instanceof FigmaApiError)
      const e = err as FigmaApiError
      assert.equal(e.status, 403)
      assert.equal(e.statusText, 'Forbidden')
      assert.equal(e.path, '/files/xyz')
      assert.equal(e.responseBody, '{"err":"no access"}')
      assert.match(e.message, /403/)
      return true
    },
  )
})

test('自定义 headers 与注入的 Authorization 合并（调用方优先）', async () => {
  fetchMock.mock.mockImplementation(async () => ({ ok: true, json: async () => ({}) }))
  await request('/files/abc', { headers: { 'X-Custom': '1' } })
  const headers = (fetchMock.mock.calls[0].arguments[1] as RequestInit).headers as Record<
    string,
    string
  >
  assert.equal(headers['X-Custom'], '1')
  assert.equal(headers['Authorization'], 'Bearer test-token')
})
