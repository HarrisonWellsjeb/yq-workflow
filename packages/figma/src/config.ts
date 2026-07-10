import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** user-token.json 中 figma 段的结构。 */
export interface FigmaTokenFile {
  token: string
}

/** 返回 user-token.json 文件路径（测试可通过 YQ_FIGMA_TOKEN_FILE 注入）。 */
function tokenFile(): string {
  return process.env.YQ_FIGMA_TOKEN_FILE ?? join(homedir(), '.yq-workflow', 'user-token.json')
}

let cachedFile: Record<string, unknown> | null | undefined

/** 读 user-token.json 整份；不存在/解析失败返回 null。 */
function readUserToken(): Record<string, unknown> | null {
  if (cachedFile === undefined) {
    const f = tokenFile()
    if (!existsSync(f)) {
      cachedFile = null
    } else {
      try {
        const raw = JSON.parse(readFileSync(f, 'utf8'))
        cachedFile = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
      } catch {
        cachedFile = null
      }
    }
  }
  return cachedFile
}

/**
 * 取 Figma access token。优先级：env FIGMA_TOKEN > user-token.json 的 figma.token。
 * 缺失时抛错。注意：env 每次实时读（无缓存），文件内容缓存（resetSecretsCache 清）。
 */
export function getFigmaToken(): string {
  const env = process.env.FIGMA_TOKEN
  if (env) return env

  const raw = readUserToken()
  const figma = (raw?.figma ?? {}) as Record<string, unknown>
  const token = figma.token ? String(figma.token) : ''
  if (!token) {
    throw new Error(
      '缺少 Figma access token。请在 Figma → Settings → Personal access tokens 生成 token，' +
        '写入 ~/.yq-workflow/user-token.json 的 figma.token 字段，或设置 FIGMA_TOKEN 环境变量。',
    )
  }
  return token
}

/** 重置文件缓存（测试间隔离用）。 */
export function resetSecretsCache(): void {
  cachedFile = undefined
}
