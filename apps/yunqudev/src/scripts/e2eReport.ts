#!/usr/bin/env node
/**
 * e2eReport — E2E 报告重新生成 CLI 入口。
 *
 * 读取已有 test-report 目录中的 test-data.json + screenshots/，
 * 重新生成 HTML 报告。用于调整报告样式/应用新功能时无需重跑测试。
 *
 * 用法：
 *   node e2eReport.js --dir .yunqudev/workflow/LTNQ-xxx/test-report/
 *   node e2eReport.js --dir <path> --title "新标题" --subtitle "新副标题"
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { generateReport, type GenerateReportParams } from '../utils/e2eReport'

function argValue(name: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`)
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : undefined
}

const dir = argValue('dir')
if (!dir) {
  console.error(JSON.stringify({ ok: false, error: '缺少必填参数 --dir <test-report 目录路径>' }))
  process.exit(1)
}

const reportDir = resolve(dir)
const dataPath = resolve(reportDir, 'test-data.json')

if (!existsSync(dataPath)) {
  console.error(JSON.stringify({ ok: false, error: `目录中未找到 test-data.json: ${dataPath}` }))
  process.exit(1)
}

let parsed: {
  meta: { title: string; subtitle: string; taskId: string }
  testData: GenerateReportParams['testData']
  evidenceMap: GenerateReportParams['evidenceMap']
}

try {
  parsed = JSON.parse(readFileSync(dataPath, 'utf8'))
} catch (e) {
  console.error(
    JSON.stringify({
      ok: false,
      error: `test-data.json 格式无效: ${e instanceof Error ? e.message : String(e)}`,
    }),
  )
  process.exit(1)
}

const titleOverride = argValue('title')
const subtitleOverride = argValue('subtitle')

const params: GenerateReportParams = {
  outputDir: reportDir,
  title: titleOverride ?? parsed.meta.title,
  subtitle: subtitleOverride ?? parsed.meta.subtitle,
  taskId: parsed.meta.taskId,
  testData: parsed.testData,
  evidenceMap: parsed.evidenceMap,
}

const reportPath = generateReport(params)

console.log(
  JSON.stringify({ ok: true, reportPath, message: '报告已重新生成' }, null, 2),
)
