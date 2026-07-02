import { API_BASE, getTeambitionCredentials } from './config'
import { getToken } from './token'

export interface RequestOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  operatorId?: string
}

/**
 * 统一请求封装：自动注入 appToken 鉴权头并处理错误，
 * 业务接口一律走此函数，无需关心 token 获取与刷新。
 *
 * 用法：
 *   const info = await request('/org/<orgId>/info')                    // GET（默认）
 *   const res  = await request('/project/create', {                    // POST
 *     method: 'POST',
 *     body: { name: 'xxx', orgId: '...' }                              // 直接传对象，自动 JSON.stringify
 *   })
 */
export const request = async <T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<T> => {
  const token = await getToken()
  const { ORG_ID } = getTeambitionCredentials()
  const { body, headers, operatorId } = options
  const method = options.method || 'GET'

  const reqHeaders: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'X-Tenant-Id': ORG_ID,
    'X-Tenant-Type': 'organization',
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...headers,
  }
  if (operatorId) {
    reqHeaders['x-operator-id'] = operatorId
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  if (!res.ok) {
    // 透传 Teambition 返回的错误体，便于排错（token 失效 / 参数错误 / 无权限等）
    const text = await res.text()
    throw new Error(
      `Teambition 请求失败 ${method} ${path}：${res.status} ${res.statusText} - ${text}`,
    )
  }

  return res.json() as Promise<T>
}
