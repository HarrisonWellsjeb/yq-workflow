#!/usr/bin/env node
/**
 * e2eRun — E2E 测试执行 CLI 入口。
 *
 * 接收 JSON 测试计划（stdin 或 --plan <file>），逐条执行 agent-browser，
 * 生成 Linear HTML 报告并自动打开。
 *
 * 用法：
 *   echo '{"tbId":"LTNQ-xxx","baseUrl":"http://localhost:3000",...}' | node e2eRun.js
 *   node e2eRun.js --plan /path/to/plan.json
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { runE2e, type E2eRunParams } from '../utils/e2eRun'

function readInput(): string {
  const planIdx = process.argv.indexOf('--plan')
  if (planIdx >= 0 && process.argv[planIdx + 1]) {
    const target = process.argv[planIdx + 1]
    if (target === '-') {
      // 从 stdin 读取
      return readFileSync(0, 'utf8')
    }
    return readFileSync(resolve(target), 'utf8')
  }
  // 从 stdin 读取
  return readFileSync(0, 'utf8')
}

try {
  const raw = readInput()
  const plan = JSON.parse(raw) as E2eRunParams

  if (!plan.tbId || !plan.baseUrl || !plan.steps || !Array.isArray(plan.steps)) {
    console.error(
      JSON.stringify({ ok: false, error: '缺少必填字段：tbId, baseUrl, steps' }),
    )
    process.exit(1)
  }

  const result = runE2e(plan)
  console.log(JSON.stringify(result, null, 2))
} catch (e) {
  console.error(
    JSON.stringify({
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    }),
  )
  // 兜底清理浏览器实例
  try { spawnSync('agent-browser', ['close', '--all'], { encoding: 'utf8', timeout: 5000 }) } catch {}
  process.exit(1)
}
