#!/usr/bin/env node
/**
 * MR 创建后的留痕（CLI 入口）。
 * 用法: node afterMrTrace.js --tb-id <shortId>
 */
import { traceAfterMr } from '../utils/afterMrTrace'

const argv = process.argv.slice(2)
const tbIdIdx = argv.indexOf('--tb-id')
const ticket = tbIdIdx >= 0 ? argv[tbIdIdx + 1] : undefined

if (!ticket) {
  console.error('缺少必填参数：--tb-id <shortId>')
  console.error('用法: node afterMrTrace.js --tb-id <shortId>')
  console.error('示例: node afterMrTrace.js --tb-id LTNQ-19978')
  process.exit(1)
}

traceAfterMr(ticket).catch((err: Error) => {
  console.error(`错误：${err.message}`)
  process.exit(1)
})
