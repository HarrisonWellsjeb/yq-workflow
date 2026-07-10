import { getFigmaConfig } from './config'

/** Figma REST API 基础地址。 */
export const API_BASE = 'https://api.figma.com/v1'

export interface RequestOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  /** query 参数；undefined 值会被跳过。 */
  query?: Record<string, string | number | boolean | undefined>
}

/** Figma API 错误（非 2xx 响应抛出），含状态/路径/响应体便于上层区分。 */
export class FigmaApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly statusText: string,
    public readonly path: string,
    public readonly responseBody: string,
  ) {
    super(`Figma 请求失败 ${status} ${statusText} - ${path}`)
    this.name = 'FigmaApiError'
  }
}

/** 序列化 query 对象为 ?a=b&c=d 字符串（undefined 跳过）。 */
function buildQuery(query: RequestOptions['query']): string {
  if (!query) return ''
  const pairs: string[] = []
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue
    pairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
  }
  return pairs.length ? `?${pairs.join('&')}` : ''
}

/**
 * 发起 Figma REST API 请求，注入 Authorization: Bearer。
 * @param path 形如 /files/:key 的路径（不含 base）
 * @param opts method/body/headers/query
 * @returns 解析后的 JSON 响应
 */
export const request = async <T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> => {
  const { method, body, headers, query } = opts
  const { TOKEN } = await getFigmaConfig()
  const reqHeaders: Record<string, string> = {
    Authorization: `Bearer ${TOKEN}`,
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...headers,
  }

  const res = await fetch(`${API_BASE}${path}${buildQuery(query)}`, {
    method: method || 'GET',
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  if (!res.ok) {
    const text = await res.text()
    throw new FigmaApiError(res.status, res.statusText, path, text)
  }

  return res.json() as Promise<T>
}
