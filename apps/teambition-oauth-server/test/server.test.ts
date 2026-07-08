import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildServer, type OauthDeps } from '../src/server'

const config = {
  appId: 'test-app',
  appSecret: 'test-secret',
  apiBase: 'https://open.teambition.com/api',
  port: 0,
  gitlab: { appId: 'gl-app', appSecret: 'gl-secret', apiBase: 'http://10.0.0.110' },
}

/** 构建 mock oauth deps，返回固定结果。 */
function mockDeps(overrides?: Partial<OauthDeps>): OauthDeps {
  return {
    getAppToken: async () => ({ appToken: 'mock-app-token', expire: 7200 }),
    exchangeUserId: async () => ({ userId: 'mock-user' }),
    exchangeGitlabToken: async () => ({
      accessToken: 'gl-access-token',
      refreshToken: 'gl-refresh-token',
      expiresIn: 7200,
    }),
    refreshGitlabToken: async () => ({ accessToken: 'gl-new-access', expiresIn: 7200 }),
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

test('POST /auth/gitlab/exchange 成功返回 accessToken + refreshToken', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/gitlab/exchange',
    payload: { code: 'gl-code', redirectUri: 'http://127.0.0.1:8765/callback' },
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().accessToken, 'gl-access-token')
  assert.equal(res.json().refreshToken, 'gl-refresh-token')
  assert.equal(res.json().expiresIn, 7200)
})

test('POST /auth/gitlab/exchange 缺 code 返回 400', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/gitlab/exchange',
    payload: { redirectUri: 'http://127.0.0.1:8765/callback' },
  })
  assert.equal(res.statusCode, 400)
})

test('POST /auth/gitlab/exchange oauth 失败返回 502', async () => {
  const app = buildServer(
    config,
    mockDeps({
      exchangeGitlabToken: async () => {
        throw new Error('invalid code')
      },
    }),
  )
  const res = await app.inject({
    method: 'POST',
    url: '/auth/gitlab/exchange',
    payload: { code: 'bad', redirectUri: 'http://127.0.0.1:8765/callback' },
  })
  assert.equal(res.statusCode, 502)
  assert.match(res.json().error, /invalid code/)
})

test('POST /auth/gitlab/refresh 成功返回新 accessToken', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/gitlab/refresh',
    payload: { refreshToken: 'gl-refresh', redirectUri: 'http://127.0.0.1:8765/callback' },
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().accessToken, 'gl-new-access')
})

test('POST /auth/gitlab/refresh 缺 refreshToken 返回 400', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/gitlab/refresh',
    payload: { redirectUri: 'http://127.0.0.1:8765/callback' },
  })
  assert.equal(res.statusCode, 400)
})
