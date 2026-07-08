import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { getAppToken, exchangeUserToken, refreshUserToken, buildSsoUrl } from '../src/oauth'

const API_BASE = 'https://open.teambition.com/api'

/** mock fetch，返回给定 JSON 响应。 */
function mockFetch(respBody: unknown, ok = true, statusText = 'OK') {
  // 形参带类型注解，使 mock.calls[N].arguments 推断为 [string, RequestInit | undefined]
  const mocked = mock.fn(async (_url: string, _init?: RequestInit) => ({
    ok,
    status: ok ? 200 : 400,
    statusText,
    json: async () => respBody,
    text: async () => JSON.stringify(respBody),
  }))
  globalThis.fetch = mocked as unknown as typeof globalThis.fetch
  return mocked
}

test('buildSsoUrl 拼接 SSO 授权 URL', () => {
  const url = buildSsoUrl('app-123', 'http://127.0.0.1:54321/callback', 'state-abc', API_BASE)
  assert.equal(
    url,
    'https://open.teambition.com/api/oauth/sso?app_id=app-123&redirect_uri=http%3A%2F%2F127.0.0.1%3A54321%2Fcallback&state=state-abc',
  )
})

test('getAppToken 正确发送 appId/appSecret 并解析响应', async () => {
  const mocked = mockFetch({ appToken: 'token-xyz', expire: 7200 })
  const result = await getAppToken('app-123', 'secret-456', API_BASE)
  assert.equal(result.appToken, 'token-xyz')
  assert.equal(result.expire, 7200)
  const call = mocked.mock.calls[0]
  assert.equal(call.arguments[0], 'https://open.teambition.com/api/appToken')
  const opts = call.arguments[1] as RequestInit
  assert.deepEqual(JSON.parse(opts.body as string), { appId: 'app-123', appSecret: 'secret-456' })
})

test('getAppToken 失败时抛错（含响应体）', async () => {
  mockFetch({ message: 'invalid secret' }, false, 'Bad Request')
  await assert.rejects(getAppToken('a', 'b', API_BASE), /invalid secret/)
})

test('exchangeUserToken 正确发送 code + appToken 头', async () => {
  const mocked = mockFetch({
    result: {
      accessToken: 'user-access-token',
      refreshToken: 'user-refresh-token',
      expires: 86400,
      tokenType: 'Bearer',
      userId: 'user-789',
    },
  })
  const result = await exchangeUserToken('app-token-1', 'code-abc', API_BASE)
  assert.equal(result.accessToken, 'user-access-token')
  assert.equal(result.refreshToken, 'user-refresh-token')
  assert.equal(result.userId, 'user-789')
  assert.equal(result.expiresIn, 86400)
  const call = mocked.mock.calls[0]
  assert.equal(call.arguments[0], 'https://open.teambition.com/api/oauth/userAccessToken')
  const opts = call.arguments[1] as RequestInit
  assert.equal((opts.headers as Record<string, string>).Authorization, 'Bearer app-token-1')
  assert.deepEqual(JSON.parse(opts.body as string), {
    code: 'code-abc',
    grantType: 'authorization_code',
  })
})

test('refreshUserToken 正确发送 refreshToken + grantType', async () => {
  const mocked = mockFetch({
    result: { accessToken: 'new-access', expires: 86400, tokenType: 'Bearer' },
  })
  const result = await refreshUserToken('app-token-1', 'refresh-xyz', API_BASE)
  assert.equal(result.accessToken, 'new-access')
  assert.equal(result.expiresIn, 86400)
  const call = mocked.mock.calls[0]
  const opts = call.arguments[1] as RequestInit
  assert.deepEqual(JSON.parse(opts.body as string), {
    refreshToken: 'refresh-xyz',
    grantType: 'refresh_token',
  })
})
