import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildServer, type OauthDeps } from '../src/server'

const config = {
  appId: 'test-app',
  appSecret: 'test-secret',
  apiBase: 'https://open.teambition.com/api',
  port: 0,
}

/** 构建 mock oauth deps，记录调用参数，返回固定结果。 */
function mockDeps(overrides?: Partial<OauthDeps>): OauthDeps {
  return {
    getAppToken: async () => ({ appToken: 'mock-app-token', expire: 7200 }),
    exchangeUserToken: async () => ({
      accessToken: 'mock-access',
      refreshToken: 'mock-refresh',
      userId: 'mock-user',
      expiresIn: 86400,
    }),
    refreshUserToken: async () => ({ accessToken: 'mock-new-access', expiresIn: 86400 }),
    ...overrides,
  }
}

test('GET /healthz 返回 ok', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({ method: 'GET', url: '/healthz' })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.json(), { status: 'ok' })
})

test('POST /auth/exchange 成功返回 token', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/exchange',
    payload: { code: 'test-code' },
  })
  assert.equal(res.statusCode, 200)
  const body = res.json()
  assert.equal(body.accessToken, 'mock-access')
  assert.equal(body.refreshToken, 'mock-refresh')
  assert.equal(body.userId, 'mock-user')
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
      exchangeUserToken: async () => {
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

test('POST /auth/refresh 成功返回新 accessToken', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/refresh',
    payload: { refreshToken: 'test-refresh' },
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().accessToken, 'mock-new-access')
})

test('POST /auth/refresh 缺 refreshToken 返回 400', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({ method: 'POST', url: '/auth/refresh', payload: {} })
  assert.equal(res.statusCode, 400)
})
