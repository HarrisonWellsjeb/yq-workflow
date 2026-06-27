import { getAppToken } from './getAppToken'

// appToken 缓存管理：后续所有接口共用一个有效 token，临近过期自动刷新，
// 调用方只需 await getToken() 拿到当前 token 拼 Authorization 请求头，
// 无需关心刷新时机与拉取开销。
let cachedToken: string | null = null // 当前缓存的 appToken
let expireAt = 0 // 缓存过期时间戳（ms）
let inflight: Promise<string> | null = null // 正在进行的拉取请求（并发去重）

// 提前刷新的安全余量，避免在临界点取到即将失效的 token
const REFRESH_LEAD_MS = 60 * 1000

/**
 * 获取当前有效的 appToken。
 * 命中缓存直接返回；临近过期或无缓存时自动刷新；并发调用只触发一次拉取。
 */
export const getToken = async (): Promise<string> => {
  const now = Date.now()
  if (cachedToken && now < expireAt - REFRESH_LEAD_MS) {
    return cachedToken
  }

  // 并发去重：同一时刻多个调用复用同一次拉取结果
  if (inflight) {
    return inflight
  }

  inflight = (async () => {
    try {
      const { appToken, expire } = await getAppToken()
      cachedToken = appToken
      expireAt = Date.now() + expire * 1000
      return cachedToken
    } finally {
      inflight = null
    }
  })()

  return inflight
}
