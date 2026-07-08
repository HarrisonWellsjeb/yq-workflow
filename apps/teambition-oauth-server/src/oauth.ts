/**
 * 拼接 Teambition SSO 授权 URL（GET /oauth/sso）。
 * @returns 完整的 SSO URL，浏览器打开后用户登录，TB 302 重定向到 redirect_uri?code=X&state=Y
 */
export function buildSsoUrl(
  appId: string,
  redirectUri: string,
  state: string,
  apiBase: string,
): string {
  const params = new URLSearchParams({
    app_id: appId,
    redirect_uri: redirectUri,
    state,
  })
  return `${apiBase}/oauth/sso?${params.toString()}`
}

/** getAppToken 的返回。 */
interface AppTokenResult {
  appToken: string
  expire: number
}

/**
 * 用 appId + appSecret 换取应用级 appToken（POST /appToken）。
 * 每次调用返回独立的 token（不同 jti），不复用缓存。
 * @returns { appToken, expire }
 */
export async function getAppToken(
  appId: string,
  appSecret: string,
  apiBase: string,
): Promise<AppTokenResult> {
  const res = await fetch(`${apiBase}/appToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appId, appSecret }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`换取 appToken 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as { appToken?: string; expire?: number }
  if (!data.appToken) throw new Error('换取 appToken 失败：响应缺少 appToken')
  return { appToken: data.appToken, expire: data.expire ?? 0 }
}

/** exchangeUserId 的返回。 */
interface ExchangeResult {
  userId: string
}

/**
 * 用 appToken + authorization code 换取登录用户 userId（POST /oauth/userAccessToken, grantType=authorization_code）。
 * 只取 userId，其余字段（accessToken/refreshToken）不使用（/v3/ API 只认 appToken）。
 * @returns { userId }
 */
export async function exchangeUserId(
  appToken: string,
  code: string,
  apiBase: string,
): Promise<ExchangeResult> {
  const res = await fetch(`${apiBase}/oauth/userAccessToken`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${appToken}`,
    },
    body: JSON.stringify({ code, grantType: 'authorization_code' }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`换取 userId 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as {
    result?: { userId?: string }
  }
  const r = data.result
  if (!r?.userId) throw new Error('换取 userId 失败：响应缺少 userId')
  return { userId: r.userId }
}
