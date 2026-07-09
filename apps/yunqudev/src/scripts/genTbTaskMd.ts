#!/usr/bin/env node
/**
 * 从 task.json 生成 task.md（CLI 入口）。
 * 用法: node genTbTaskMd.js --short-id <id>
 */
import { generateMd } from '../utils/genTbTaskMd'

const args = process.argv.slice(2)
const shortIdIdx = args.indexOf('--short-id')
const shortId = shortIdIdx >= 0 ? args[shortIdIdx + 1] : undefined

if (!shortId) {
  console.error('缺少必填参数：short-id')
  console.error('用法: node genTbTaskMd.js --short-id <id>')
  console.error('示例: node genTbTaskMd.js --short-id LTNQ-19995')
  process.exit(1)
}

try {
  await generateMd(shortId)
} catch (err) {
  console.error(`错误：${(err as Error).message}`)
  process.exit(1)
}
