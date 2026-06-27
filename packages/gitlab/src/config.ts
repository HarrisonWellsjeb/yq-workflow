import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface GitlabCredentials {
  TOKEN: string
  /** 可选,覆盖默认内网 API 地址 */
  API_BASE?: string
  /** GitLab webhook 校验 Secret(仅 webhook app 用) */
  webhookSecret?: string
}

export interface GitlabConfig {
  API_BASE: string
  TOKEN: string
}

const DEFAULT_API_BASE = 'http://10.0.0.110/api/v4'

const HOME_FILE = (): string => join(homedir(), '.yq-workflow', 'secrets.json')
const ENV_FILE = (): string | undefined => process.env.YQ_WORKFLOW_CONFIG || process.env.GW_CONFIG

/**
 * 读取整份 secrets(三层:YQ_WORKFLOW_CONFIG/GW_CONFIG → ~/.yq-workflow/secrets.json)。
 * 本包独立,内联读取逻辑(与 @yq-workflow/teambition 各自一份),仅提取 gitlab 段。
 */
function readRaw(): Record<string, unknown> | null {
  const candidates = [ENV_FILE(), HOME_FILE()].filter(Boolean) as string[]
  for (const f of candidates) {
    if (!existsSync(f)) continue
    try {
      const raw = JSON.parse(readFileSync(f, 'utf8'))
      if (raw && typeof raw === 'object') return raw as Record<string, unknown>
    } catch {
      continue
    }
  }
  return null
}

let cached: Record<string, unknown> | null | undefined
function secrets(): Record<string, unknown> {
  if (cached === undefined) cached = readRaw()
  return cached ?? {}
}

/** 取 gitlab 凭证段(含可选 webhookSecret)。 */
export function getGitlabCredentials(): GitlabCredentials {
  const gl = (secrets().gitlab ?? {}) as Record<string, unknown>
  return {
    TOKEN: String(gl.TOKEN ?? ''),
    API_BASE: gl.API_BASE ? String(gl.API_BASE) : undefined,
    webhookSecret: gl.webhookSecret ? String(gl.webhookSecret) : undefined,
  }
}

/** 取 gitlab client 配置(API_BASE 可被凭证覆盖,缺省回退内网默认;TOKEN)。 */
export function getGitlabConfig(): GitlabConfig {
  const gl = getGitlabCredentials()
  return {
    API_BASE: gl.API_BASE || DEFAULT_API_BASE,
    TOKEN: gl.TOKEN,
  }
}

/** 重置缓存(测试间隔离用)。 */
export function resetSecretsCache(): void {
  cached = undefined
}
