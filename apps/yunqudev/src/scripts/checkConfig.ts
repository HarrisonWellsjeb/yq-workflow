#!/usr/bin/env node
/**
 * 会话首启本地凭证检查：
 *   - 凭证齐全 → 静默退出（exit 0，无输出）；
 *   - 凭证缺失 → 输出 SessionStart additionalContext，驱动 Claude 引导用户逐项填写。
 *
 * 凭证来源：@yq-workflow/teambition 与 @yq-workflow/gitlab 两包（各自读 ~/.yq-workflow/secrets.json 或 YQ_WORKFLOW_CONFIG）。
 * 故不再做依赖安装检查（旧版的 ensureDeps/pnpm install 已随打包重构移除）。
 *
 * 两种调用方式：
 *   1. SessionStart hook：`node checkConfig.js --hook`（就绪静默；缺失输出 additionalContext）
 *   2. 手动运行：`node checkConfig.js`（以可读文本打印缺失凭证，便于排查）
 *
 * 外部依赖（turndown/linkedom）已 esbuild 打包进 utils/rtfToMarkdown.js，无需 node_modules。
 */
import { dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { getTeambitionCredentials } from '@yq-workflow/teambition'
import { getGitlabConfig } from '@yq-workflow/gitlab'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = dirname(__dirname)

// 引导用户写入的全局凭证文件（与 openapi 包 loadSecrets 的 home 兜底一致）
const SECRETS_FILE = '~/.yq-workflow/secrets.json'

// 必填凭证（缺失即视为未配置）；section 对应 secrets 的顶层段
interface RequiredField {
  section: 'teambition' | 'gitlab'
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
  return REQUIRED.filter((f) => !(secrets[f.section] || {})[f.key])
}

/**
 * 评估插件本地凭证就绪状态（外部依赖已打包，无依赖检查）。
 * @returns 就绪状态与缺失项列表
 */
function evaluateConfig(): { ready: boolean; missing: RequiredField[] } {
  const secrets = {
    teambition: getTeambitionCredentials() as unknown as Record<string, string>,
    gitlab: getGitlabConfig() as unknown as Record<string, string>,
  }
  const missing = findMissing(secrets)
  return { ready: missing.length === 0, missing }
}

/**
 * 根据就绪评估结果，组装塞入 hook additionalContext 的引导文案。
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

/** hook 模式：凭证齐全静默；缺失输出 additionalContext 驱动 Claude 引导。 */
function hookMode(): void {
  const guidance = buildGuidance(evaluateConfig())
  if (!guidance) return
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: guidance,
      },
    }),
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
  const isHook = process.argv.includes('--hook')
  if (isHook) hookMode()
  else manualMode()
}

// PLUGIN_ROOT 当前未直接使用，保留导出便于外部诊断工具定位插件根
export { evaluateConfig, buildGuidance, PLUGIN_ROOT }
