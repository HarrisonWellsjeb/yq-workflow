#!/usr/bin/env node
/**
 * 会话首启本地凭证检查（手动运行）：
 *   - 凭证齐全 → 打印 ✓ 退出；
 *   - 凭证缺失 → 以可读文本打印缺失项，便于人工排查。
 *
 * 凭证来源：@yq-workflow/teambition 与 @yq-workflow/gitlab 两包（各自读 ~/.yq-workflow/secrets.json 或 YQ_WORKFLOW_CONFIG）。
 *
 * 两种调用方式：
 *   1. 直接运行：`node checkConfig.js`（以可读文本打印缺失凭证，便于排查）
 *   2. 作为模块：import { evaluateConfig, buildGuidance }（devFlow.fetch 等复用）
 *
 * 外部依赖（turndown/linkedom）已 esbuild 打包进 utils/rtfToMarkdown.js，无需 node_modules。
 */
import { pathToFileURL } from 'node:url'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { getTeambitionCredentials } from '@yq-workflow/teambition'
import { getGitlabConfig } from '@yq-workflow/gitlab'

// 引导用户写入的全局凭证文件（与 openapi 包 loadSecrets 的 home 兜底一致）
const SECRETS_FILE = '~/.yq-workflow/secrets.json'

// 必填凭证（缺失即视为未配置）；section 对应 secrets 的顶层段或环境变量
interface RequiredField {
  section: 'teambition' | 'gitlab' | 'env'
  key: string
  desc: string
}
const REQUIRED: RequiredField[] = [
  { section: 'teambition', key: 'APP_ID', desc: 'Teambition 开放平台 应用 ID（appId）' },
  {
    section: 'teambition',
    key: 'APP_SECRET',
    desc: 'Teambition 开放平台 应用密钥（appSecret，机密）',
  },
  { section: 'teambition', key: 'ORG_ID', desc: 'Teambition 组织 ID（orgId）' },
  { section: 'teambition', key: 'OPERATOR_ID', desc: '默认操作者（当前用户）账号 ID' },
  { section: 'gitlab', key: 'TOKEN', desc: 'GitLab 个人访问令牌（Personal Access Token）' },
]

/** 返回缺失的必填凭证列表。 */
function findMissing(secrets: {
  teambition?: Record<string, string>
  gitlab?: Record<string, string>
}): RequiredField[] {
  return REQUIRED.filter((f) => f.section !== 'env' && !(secrets[f.section] || {})[f.key])
}

/**
 * 评估插件本地凭证就绪状态（外部依赖已打包，无依赖检查）。
 *
 * 登录态门禁：检测 ~/.yq-workflow/user-token.json 是否存在（过期不算缺失，会自动刷新）；
 * 环境变量门禁：TB_BROKER_URL（OAuth Server，用于 token 兑换/刷新）；
 * gitlab 段仍从 secrets.json 读。
 * @returns 就绪状态与缺失项列表
 */
function evaluateConfig(): { ready: boolean; missing: RequiredField[] } {
  const missing: RequiredField[] = []
  const tokenFile = join(homedir(), '.yq-workflow', 'user-token.json')
  if (!existsSync(tokenFile)) {
    missing.push({
      section: 'teambition',
      key: 'user-token',
      desc: '未登录 Teambition（~/.yq-workflow/user-token.json 不存在）。请在 opencode 中调 yunqudev_login 工具登录。',
    })
  }
  if (!process.env.TB_BROKER_URL) {
    missing.push({
      section: 'env',
      key: 'TB_BROKER_URL',
      desc: 'OAuth Server 地址（如 http://10.0.0.5:3001），用于 Teambition token 兑换/刷新',
    })
  }
  // gitlab 段仍从 secrets.json 读
  const secrets = {
    teambition: getTeambitionCredentials() as unknown as Record<string, string>,
    gitlab: getGitlabConfig() as unknown as Record<string, string>,
  }
  const gitlabMissing = findMissing(secrets).filter((f) => f.section === 'gitlab')
  missing.push(...gitlabMissing)
  return { ready: missing.length === 0, missing }
}

/**
 * 根据就绪评估结果，组装引导文案。
 * 就绪则返回 null（调用方据此决定是否输出）。
 * @param result evaluateConfig 的返回值
 * @returns 引导文案，就绪时返回 null
 */
function buildGuidance(result: { ready: boolean; missing: RequiredField[] }): string | null {
  if (result.ready) return null
  if (result.missing.length === 0) return null
  const list = result.missing.map((f) => `- ${f.section}.${f.key}（${f.desc}）`).join('\n')
  return (
    `插件本地凭证尚未配置完整，缺失项：\n${list}\n\n` +
    `请用对话方式逐项询问用户提供上述凭证（说明每项用途），收集齐后写入：\n` +
    `${SECRETS_FILE}\n` +
    `结构示例：\n` +
    '{\n' +
    '  "teambition": { "APP_ID": "", "APP_SECRET": "", "ORG_ID": "", "OPERATOR_ID": "" },\n' +
    '  "gitlab": { "API_BASE": "http://10.0.0.110/api/v4", "TOKEN": "" }\n' +
    '}\n' +
    '（该文件位于用户主目录，仅存本地。）填写完成后此提示不再出现。'
  )
}

/** 手动模式：以可读文本打印缺失凭证，便于人工排查。 */
function manualMode(): void {
  const { missing } = evaluateConfig()
  if (missing.length === 0) {
    console.log('✓ 本地凭证配置齐全')
    return
  }
  console.log(`以下凭证尚未配置（编辑 ${SECRETS_FILE}）：`)
  for (const f of missing) {
    console.log(`  - ${f.section}.${f.key}：${f.desc}`)
  }
}

// 仅当作为主模块直接运行时执行入口；被 import 时不产生副作用，
// 避免污染调用方（如 devFlow.fetch）的 stdout。
const entry = process.argv[1]
const isMain = typeof entry === 'string' && import.meta.url === pathToFileURL(entry).href
if (isMain) {
  manualMode()
}

export { evaluateConfig, buildGuidance }
