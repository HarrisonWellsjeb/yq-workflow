#!/usr/bin/env node
/**
 * smokeTest — 从 Teambition 测试计划拉取用例 → 转 E2eStep[] → 执行冒烟/回归。
 *
 * 纯 API 调用（无需浏览器登录），流程：
 *   1. 用 appToken 调 Open API /v3/project/{projectId}/testcase/query 拉取全部用例
 *   2. 自然语言步骤 → agent-browser 操作序列（testcaseToE2e）
 *   3. 调用 runE2e 执行 + 生成报告
 *
 * 用法：
 *   node smokeTest.js --url <teambition-testplan-url> --baseUrl <被测地址> [--priority P0] [--module <模块名>]
 *   node smokeTest.js --testplanId <id> --projectId <id> --baseUrl <被测地址>
 *   node smokeTest.js --cache <json文件> --baseUrl <被测地址>   （用缓存重跑，不拉 API）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runE2e, type E2eRunParams } from '../utils/e2eRun'
import { testcasesToE2eSteps, analyzeConversion } from '../utils/testcaseToE2e'
import { getTestcases } from '@yq-workflow/teambition'
import type { TbTestcase } from '@yq-workflow/teambition'

const __dirname = dirname(fileURLToPath(import.meta.url))

function arg(name: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`)
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : undefined
}

/** 从 Teambition URL 提取 projectId / testplanId。 */
function parseUrl(url: string): { projectId: string; testplanId: string } {
  const m = url.match(/\/project\/([a-f0-9]+)\/testplan\/([a-f0-9]+)/)
  if (!m) throw new Error(`无法从 URL 提取 project/testplan ID: ${url}`)
  return { projectId: m[1], testplanId: m[2] }
}

// ── 参数 ──

const testplanUrl = arg('url')
const projectId = arg('projectId')
const testplanId = arg('testplanId')
const baseUrl = arg('baseUrl')
const priority = arg('priority') as 'P0' | 'P1' | 'P2' | undefined
const moduleFilter = arg('module')
const cacheFile = arg('cache')

if (!cacheFile && !testplanUrl && (!projectId || !testplanId)) {
  console.error(JSON.stringify({ ok: false, error: '需要 --url <teambition-url> 或 --projectId + --testplanId 或 --cache <json>' }))
  process.exit(1)
}
if (!baseUrl) {
  console.error(JSON.stringify({ ok: false, error: '需要 --baseUrl <被测地址>' }))
  process.exit(1)
}

async function main() {
  let cases: TbTestcase[]
  let planName = '测试计划'

  if (cacheFile && existsSync(cacheFile)) {
    const cached = JSON.parse(readFileSync(cacheFile, 'utf8'))
    cases = cached.cases || cached
    planName = cached.plan?.name || '缓存用例'
    process.stderr.write(`[smokeTest] 从缓存加载 ${cases.length} 条用例\n`)
  } else {
    let pId = projectId!
    let tId = testplanId!
    if (testplanUrl) {
      const parsed = parseUrl(testplanUrl)
      pId = parsed.projectId
      tId = parsed.testplanId
    }

    process.stderr.write(`[smokeTest] 调 Open API 拉取用例...\n`)
    cases = await getTestcases(pId, tId)
    process.stderr.write(`[smokeTest] ✓ 共 ${cases.length} 条\n`)

    // 写缓存
    const cacheDir = join(__dirname, '..', '.yunqudev', 'testcase-cache')
    if (!existsSync(cacheDir)) mkdirSync(cacheDir, { recursive: true })
    const cachePath = join(cacheDir, `testcases-${tId}.json`)
    writeFileSync(cachePath, JSON.stringify({ plan: { id: tId, name: planName }, cases }, null, 2))
    process.stderr.write(`[smokeTest] 缓存: ${cachePath}\n`)
  }

  // 转换
  const filterDesc: string[] = []
  if (priority) filterDesc.push(`priority=${priority}`)
  if (moduleFilter) filterDesc.push(`module~${moduleFilter}`)

  const e2eSteps = testcasesToE2eSteps(cases, {
    ...(priority ? { priority } : {}),
    ...(moduleFilter ? { module: moduleFilter } : {}),
  })

  if (e2eSteps.length === 0) {
    console.error(JSON.stringify({ ok: false, error: `没有匹配的用例 (${filterDesc.join(', ') || '全部'})` }))
    process.exit(1)
  }

  const analysis = analyzeConversion(e2eSteps)
  process.stderr.write(`\n[smokeTest] 转换:\n`)
  process.stderr.write(`  用例: ${e2eSteps.length} (${filterDesc.join(', ') || '全部'})\n`)
  process.stderr.write(`  步骤: ${analysis.totalSteps} (click=${analysis.clickSteps} fill=${analysis.fillSteps} assert=${analysis.assertSteps} 兜底=${analysis.screenshotFallback}/${analysis.fallbackRate})\n\n`)

  // 执行
  const tbId = `smoke-${Date.now()}`
  const outputDir = join(process.cwd(), '.yunqudev', 'workflow', tbId, 'test-report')

  const params: E2eRunParams = {
    tbId,
    baseUrl: baseUrl!,
    title: `冒烟测试 - ${planName}`,
    subtitle: filterDesc.length > 0 ? filterDesc.join(' · ') : '全量用例',
    outputDir,
    steps: e2eSteps,
  }

  const result = runE2e(params)

  console.log(JSON.stringify({
    ok: result.ok,
    total: result.total,
    passed: result.passed,
    failed: result.failed,
    passRate: result.passRate,
    reportPath: result.reportPath,
    conversion: analysis,
    details: result.details.map((d) => ({
      id: d.id,
      status: d.status,
      ...(d.error ? { error: d.error } : {}),
    })),
  }, null, 2))
}

main().catch((e) => {
  console.error(JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) }))
  process.exit(1)
})
