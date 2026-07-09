/**
 * 凭证就绪状态评估（纯库，无 CLI 副作用）。
 * 被 devFlow 等编排器 import 调用，不直接作为 CLI 运行。
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface RequiredField {
  section: string
  key: string
  desc: string
}

/** 读 user-token.json，返回解析对象或 null。 */
export function readTokenFile(): Record<string, unknown> | null {
  const f = join(homedir(), '.yq-workflow', 'user-token.json')
  if (!existsSync(f)) return null
  try {
    return JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

/**
 * 评估凭证就绪状态。
 * teambition: user-token.json 的 teambition 段（SSO 登录写入）
 * gitlab: user-token.json 的 gitlab.accessToken（OAuth 登录写入）
 */
export function evaluateConfig(): { ready: boolean; missing: RequiredField[] } {
  const missing: RequiredField[] = []
  const token = readTokenFile()

  if (!token?.teambition || !(token.teambition as Record<string, unknown>).userId) {
    missing.push({
      section: 'teambition',
      key: 'user-token',
      desc: '未登录 Teambition。请调 yunqudev_login 工具登录。',
    })
  }

  if (!token?.gitlab || !(token.gitlab as Record<string, unknown>).accessToken) {
    missing.push({
      section: 'gitlab',
      key: 'accessToken',
      desc: '未登录 GitLab。请调 yunqudev_login_gitlab 工具登录。',
    })
  }

  return { ready: missing.length === 0, missing }
}

/** 组装引导文案。就绪返回 null。 */
export function buildGuidance(result: { ready: boolean; missing: RequiredField[] }): string | null {
  if (result.ready) return null
  if (result.missing.length === 0) return null
  const list = result.missing.map((f) => `- ${f.section}.${f.key}（${f.desc}）`).join('\n')
  return `插件本地凭证尚未配置完整，缺失项：\n${list}\n\n请调对应的登录工具完成认证（会自动打开浏览器）。`
}
