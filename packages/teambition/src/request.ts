import { API_BASE, getTeambitionCredentials } from './config'
import { getAppToken } from './getAppToken'
import { getUserToken } from './userToken'
import { getToken } from './token'

export interface RequestOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  operatorId?: string
}

const REFRESH_LEAD_MS = 60 * 1000

// appToken 缓存（旧路径，webhook 用）
let cachedAppToken: string | null = null
let appTokenExpireAt = 0

/**
 * 统一请求封装：运行时自动检测鉴权方式。
 * 有 user-token.json → 用 userAccessToken（CLI 路径，过期自动经 broker 刷新）。
 * 否则 → 用 appToken（webhook 路径，用 APP_SECRET 换取）。
 */
export const request = async <T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<T> => {
  const { body, headers, operatorId } = options
  const method = options.method || 'GET'
  const reqHeaders: Record<string, string> = {
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...headers,
  }

  const userToken = getUserToken()
  if (userToken) {
    // CLI 路径：userAccessToken
    const accessToken = await getToken()
    reqHeaders.Authorization = `Bearer ${accessToken}`
    const opId = operatorId || userToken.userId
    if (opId) reqHeaders['x-operator-id'] = opId
  } else {
    // webhook 路径：appToken（旧）
    const now = Date.now()
    if (!cachedAppToken || now >= appTokenExpireAt - REFRESH_LEAD_MS) {
      const { appToken, expire } = await getAppToken()
      cachedAppToken = appToken
      appTokenExpireAt = Date.now() + expire * 1000
    }
    const { ORG_ID, OPERATOR_ID } = getTeambitionCredentials()
    reqHeaders.Authorization = `Bearer ${cachedAppToken}`
    reqHeaders['X-Tenant-Id'] = ORG_ID
    reqHeaders['X-Tenant-Type'] = 'organization'
    const opId = operatorId || OPERATOR_ID
    if (opId) reqHeaders['x-operator-id'] = opId
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  if (!res.ok) {
    const text = await res.text()
    throw new Error(
      `Teambition 请求失败 ${method} ${path}：${res.status} ${res.statusText} - ${text}`,
    )
  }

  return res.json() as Promise<T>
}
