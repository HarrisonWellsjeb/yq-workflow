#!/usr/bin/env node
/**
 * dingtalkDoc — 导出钉钉文档为 Markdown，输出到 stdout。
 *
 * 用法：node dingtalkDoc.js <url或nodeId>
 *
 * 从 URL（alidocs.dingtalk.com/i/nodes/{nodeId}）或直接 nodeId/dentryUuid 解析出文档 ID，
 * 调 packages/dingtalk 的 exportDocToMarkdown 导出，输出 Markdown 到 stdout。
 */

import { exportDocToMarkdown } from '@yq-workflow/dingtalk'

/** 从 URL 或裸 ID 解析出 dentryUuid。 */
function parseNodeId(input: string): string {
  // alidocs.dingtalk.com/i/nodes/{nodeId}?...
  const match = input.match(/nodes\/([A-Za-z0-9]+)/)
  if (match) return match[1]
  // 裸 ID
  return input.trim()
}

async function main(): Promise<void> {
  const input = process.argv[2]
  if (!input) {
    process.stderr.write('用法: node dingtalkDoc.js <url或nodeId>\n')
    process.exit(1)
  }

  const nodeId = parseNodeId(input)
  process.stderr.write(`正在导出钉钉文档：${nodeId}...\n`)

  const markdown = await exportDocToMarkdown(nodeId)
  process.stdout.write(markdown)
}

main().catch((err) => {
  process.stderr.write(`错误：${(err as Error).message}\n`)
  process.exit(1)
})
