const DEFAULT_EXPIRES = 86400

/** buildSsoUrl 的参数。 */
interface SsoUrlParams {
  appId: string
  redirectUri: string
  state: string
  apiBase: string
}

/**
 * 拼接 Teambition SSO 授权 URL（GET /oauth/sso）。
 * @returns 完整的 SSO URL，浏览器打开后用户登录，TB 302 重定向到 redirect_uri?code=X&state=Y
 */
export function buildSsoUrl(appId: string, redirectUri: string, state: string, apiBase: string): string {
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

/** exchangeUserToken 的返回。 */
interface UserTokenResult {
  accessToken: string
  refreshToken: string
  userId: string
  expiresIn: number
}

/**
 * 用 appToken + authorization code 换取用户 userAccessToken（POST /oauth/userAccessToken, grantType=authorization_code）。
 * @returns { accessToken, refreshToken, userId, expiresIn }
 */
export async function exchangeUserToken(
  appToken: string,
  code: string,
  apiBase: string,
): Promise<UserTokenResult> {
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
    throw new Error(`换取 userAccessToken 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as {
    result?: { accessToken?: string; refreshToken?: string; userId?: string; expires?: number }
  }
  const r = data.result
  if (!r?.accessToken) throw new Error('换取 userAccessToken 失败：响应缺少 accessToken')
  return {
    accessToken: r.accessToken,
    refreshToken: r.refreshToken ?? '',
    userId: r.userId ?? '',
    expiresIn: r.expires ?? DEFAULT_EXPIRES,
  }
}

/** refreshUserToken 的返回。 */
interface RefreshResult {
  accessToken: string
  expiresIn: number
}

/**
 * 用 appToken + refreshToken 刷新 userAccessToken（POST /oauth/userAccessToken, grantType=refresh_token）。
 * @returns { accessToken, expiresIn }
 */
export async function refreshUserToken(
  appToken: string,
  refreshToken: string,
  apiBase: string,
): Promise<RefreshResult> {
  const res = await fetch(`${apiBase}/oauth/userAccessToken`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${appToken}`,
    },
    body: JSON.stringify({ refreshToken, grantType: 'refresh_token' }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`刷新 userAccessToken 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as {
    result?: { accessToken?: string; expires?: number }
  }
  const r = data.result
  if (!r?.accessToken) throw new Error('刷新 userAccessToken 失败：响应缺少 accessToken')
  return {
    accessToken: r.accessToken,
    expiresIn: r.expires ?? DEFAULT_EXPIRES,
  }
}
