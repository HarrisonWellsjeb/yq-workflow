/**
 * 统一凭证加载（loadSecrets）—— openapi 包的配置入口。
 *
 * 解析优先级（高 → 低，命中即止）：
 *   1. 显式传入文件路径（测试 / 程序化注入）
 *   2. 环境变量 YQ_WORKFLOW_CONFIG（服务器生产；兼容旧 GW_CONFIG）
 *   3. 开发机全局 ~/.yq-workflow/secrets.json（开发共享）
 * 都未命中则返回空字段（由调用方做必填校验，如 getAppToken）。
 *
 * 设计要点：openapi 包不假设自身物理位置（无 __dirname 上溯），
 * 位置耦合收敛到「环境变量 / 全局文件」统一通道；消费方若需项目级
 * 旧文件兜底（如旧 secrets.local.json），可在入口设置
 * process.env.YQ_WORKFLOW_CONFIG 指向该文件。
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** 凭证配置结构（teambition + gitlab 两段）。 */
export interface SecretsConfig {
  teambition: {
    APP_ID: string
    APP_SECRET: string
    ORG_ID: string
    OPERATOR_ID: string
  }
  gitlab: {
    TOKEN: string
    /** 可选，覆盖默认内网 API 地址 */
    API_BASE?: string
    /** GitLab webhook 校验 Secret（仅 webhook app 用） */
    webhookSecret?: string
  }
}

export type SecretSource = 'explicit' | 'env' | 'home'

export interface LoadSecretsResult {
  secrets: SecretsConfig
  source: SecretSource
  file: string
}

const HOME_FILE = (): string => join(homedir(), '.yq-workflow', 'secrets.json')
const ENV_FILE = (): string | undefined => process.env.YQ_WORKFLOW_CONFIG || process.env.GW_CONFIG

const EMPTY: SecretsConfig = {
  teambition: { APP_ID: '', APP_SECRET: '', ORG_ID: '', OPERATOR_ID: '' },
  gitlab: { TOKEN: '' },
}

/**
 * 解析单个凭证文件为 SecretsConfig；文件缺失/损坏/非对象返回 null。
 * @param file 凭证文件绝对路径
 */
function parseFile(file: string): SecretsConfig | null {
  if (!file || !existsSync(file)) return null
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const tb = (obj.teambition ?? {}) as Record<string, unknown>
  const gl = (obj.gitlab ?? {}) as Record<string, unknown>
  return {
    teambition: {
      APP_ID: String(tb.APP_ID ?? ''),
      APP_SECRET: String(tb.APP_SECRET ?? ''),
      ORG_ID: String(tb.ORG_ID ?? ''),
      OPERATOR_ID: String(tb.OPERATOR_ID ?? ''),
    },
    gitlab: {
      TOKEN: String(gl.TOKEN ?? ''),
      API_BASE: gl.API_BASE ? String(gl.API_BASE) : undefined,
      webhookSecret: gl.webhookSecret ? String(gl.webhookSecret) : undefined,
    },
  }
}

let cached: LoadSecretsResult | null = null

/**
 * 按三层优先级解析凭证并缓存（开发期改 secrets 后重启进程生效；
 * 测试用 explicit 传文件路径绕过缓存）。
 * @param opts.explicit 显式指定文件路径（优先级最高，不写入缓存）
 */
export function loadSecrets(opts?: { explicit?: string }): LoadSecretsResult {
  if (opts?.explicit) {
    const secrets = parseFile(opts.explicit) ?? EMPTY
    return { secrets, source: 'explicit', file: opts.explicit }
  }
  if (cached) return cached

  const envFile = ENV_FILE()
  if (envFile) {
    const secrets = parseFile(envFile)
    if (secrets) {
      cached = { secrets, source: 'env', file: envFile }
      return cached
    }
  }

  const homeFile = HOME_FILE()
  const secrets = parseFile(homeFile)
  cached = { secrets: secrets ?? EMPTY, source: 'home', file: homeFile }
  return cached
}

/** 重置缓存（测试间隔离用）。 */
export function resetSecretsCache(): void {
  cached = null
}
