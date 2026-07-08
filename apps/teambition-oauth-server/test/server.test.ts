import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildServer, type OauthDeps } from '../src/server'

const config = {
  appId: 'test-app',
  appSecret: 'test-secret',
  apiBase: 'https://open.teambition.com/api',
  port: 0,
}

/** 构建 mock oauth deps，返回固定结果。 */
function mockDeps(overrides?: Partial<OauthDeps>): OauthDeps {
  return {
    getAppToken: async () => ({ appToken: 'mock-app-token', expire: 7200 }),
    exchangeUserId: async () => ({ userId: 'mock-user' }),
    ...overrides,
  }
}

test('GET /healthz 返回 ok', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({ method: 'GET', url: '/healthz' })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.json(), { status: 'ok' })
})

test('POST /auth/exchange 成功返回 userId', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/exchange',
    payload: { code: 'test-code' },
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().userId, 'mock-user')
})

test('POST /auth/exchange 缺 code 返回 400', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({ method: 'POST', url: '/auth/exchange', payload: {} })
  assert.equal(res.statusCode, 400)
})

test('POST /auth/exchange oauth 失败返回 502', async () => {
  const app = buildServer(
    config,
    mockDeps({
      exchangeUserId: async () => {
        throw new Error('invalid code')
      },
    }),
  )
  const res = await app.inject({
    method: 'POST',
    url: '/auth/exchange',
    payload: { code: 'bad' },
  })
  assert.equal(res.statusCode, 502)
  assert.match(res.json().error, /invalid code/)
})

test('GET /auth/appToken 成功返回 appToken', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({ method: 'GET', url: '/auth/appToken' })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().appToken, 'mock-app-token')
  assert.equal(res.json().expire, 7200)
})

test('GET /auth/appToken 失败返回 502', async () => {
  const app = buildServer(
    config,
    mockDeps({
      getAppToken: async () => {
        throw new Error('secret invalid')
      },
    }),
  )
  const res = await app.inject({ method: 'GET', url: '/auth/appToken' })
  assert.equal(res.statusCode, 502)
  assert.match(res.json().error, /secret invalid/)
})
