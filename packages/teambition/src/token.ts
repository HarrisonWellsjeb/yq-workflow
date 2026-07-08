import { getUserToken, saveUserToken } from './userToken'

const REFRESH_LEAD_MS = 60 * 1000

/**
 * 获取当前有效的 userAccessToken。
 * 命中本地缓存（未过期）直接返回；过期时调 broker /auth/refresh 刷新并更新本地文件。
 * @returns userAccessToken
 * @throws 若未登录（无 user-token.json）或刷新失败
 */
export const getToken = async (): Promise<string> => {
  const token = getUserToken()
  if (!token) {
    throw new Error(
      '未登录 Teambition。请在 opencode 中调 yunqudev_login 工具，或运行 devFlow login。',
    )
  }

  const now = Date.now()
  if (now < token.expireAt - REFRESH_LEAD_MS) {
    return token.accessToken
  }

  // 过期：调 broker 刷新
  const res = await fetch(`${token.brokerUrl}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: token.refreshToken }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`刷新 userAccessToken 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as { accessToken?: string; expiresIn?: number }
  if (!data.accessToken) throw new Error('刷新 userAccessToken 失败：响应缺少 accessToken')

  // 更新本地文件
  saveUserToken({
    ...token,
    accessToken: data.accessToken,
    expireAt: Date.now() + (data.expiresIn ?? 86400) * 1000,
  })

  return data.accessToken
}
