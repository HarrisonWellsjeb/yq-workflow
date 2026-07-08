#!/usr/bin/env node
/**
 * 本地凭证检查：
 *   - 齐全 → 打印 ✓ 退出；
 *   - 缺失 → 以可读文本打印缺失项，引导用户登录。
 */
import { pathToFileURL } from 'node:url'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

interface RequiredField {
  section: string
  key: string
  desc: string
}

/** 读 user-token.json，返回解析对象或 null。 */
function readTokenFile(): Record<string, unknown> | null {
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
 * gitlab: user-token.json 的 gitlab.accessToken（OAuth 登录写入）或 secrets.json 的 TOKEN
 * env: TB_BROKER_URL（OAuth Server 地址）
 */
function evaluateConfig(): { ready: boolean; missing: RequiredField[] } {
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

  if (!process.env.TB_BROKER_URL) {
    missing.push({
      section: 'env',
      key: 'TB_BROKER_URL',
      desc: 'OAuth Server 地址（如 http://10.0.0.119:3001），用于 token 兑换/刷新',
    })
  }

  return { ready: missing.length === 0, missing }
}

/** 组装引导文案。就绪返回 null。 */
function buildGuidance(result: { ready: boolean; missing: RequiredField[] }): string | null {
  if (result.ready) return null
  if (result.missing.length === 0) return null
  const list = result.missing.map((f) => `- ${f.section}.${f.key}（${f.desc}）`).join('\n')
  return `插件本地凭证尚未配置完整，缺失项：\n${list}\n\n请调对应的登录工具完成认证（会自动打开浏览器）。`
}

/** 手动模式：打印缺失项。 */
function manualMode(): void {
  const { missing } = evaluateConfig()
  if (missing.length === 0) {
    console.log('✓ 本地凭证配置齐全')
    return
  }
  console.log('以下凭证尚未配置：')
  for (const f of missing) {
    console.log(`  - ${f.section}.${f.key}：${f.desc}`)
  }
}

const entry = process.argv[1]
const isMain = typeof entry === 'string' && import.meta.url === pathToFileURL(entry).href
if (isMain) {
  manualMode()
}

export { evaluateConfig, buildGuidance }
