#!/usr/bin/env node
/**
 * figmaDoc — 导出 Figma 文档为 Markdown，输出到 stdout。
 *
 * 用法：node figmaDoc.js <figmaUrl>
 *
 * 从 Figma URL（https://www.figma.com/design/<fileKey>?node-id=xx-xx）解析出 fileKey + nodeId，
 * 调 packages/figma 的 fetchFigmaDocs 导出，输出 Markdown 到 stdout。
 */

import { fetchFigmaDocs } from '@yq-workflow/figma'

/** 从 Figma URL 解析出 fileKey 和 nodeId。 */
function parseFigmaUrl(input: string): { fileKey: string; nodeId: string } {
  const url = new URL(input)
  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length < 2 || segments[0]!.toLowerCase() !== 'design') {
    throw new Error(`path 格式非法，期望 /design/<fileKey>/...，实际：${url.pathname}`)
  }
  const fileKey = segments[1]
  if (!fileKey) throw new Error('fileKey 为空')

  const nodeIdRaw = url.searchParams.get('node-id') ?? extractNodeIdFromHash(url.hash)
  if (!nodeIdRaw) throw new Error('缺少 node-id 参数，无法定位节点')
  if (!/^\d+-\d+$/.test(nodeIdRaw)) {
    throw new Error(`node-id 格式异常（期望形如 41-2，实际 ${nodeIdRaw}）`)
  }
  return { fileKey, nodeId: nodeIdRaw.replace(/-/g, ':') }
}

/** Figma 链接有时用 hash 携带 node-id（如 #41-2 或 #node-id=41-2）。 */
function extractNodeIdFromHash(hash: string): string | null {
  if (!hash) return null
  const h = hash.startsWith('#') ? hash.slice(1) : hash
  const eqMatch = h.match(/node-id=([^&]+)/i)
  if (eqMatch) return eqMatch[1]!
  if (/^\d+-\d+$/.test(h)) return h
  return null
}

async function main(): Promise<void> {
  const input = process.argv[2]
  if (!input) {
    process.stderr.write('用法: node figmaDoc.js <figmaUrl>\n')
    process.exit(1)
  }

  const { fileKey, nodeId } = parseFigmaUrl(input)
  process.stderr.write(`正在导出 Figma 文档：fileKey=${fileKey}, nodeId=${nodeId}...\n`)

  const markdown = await fetchFigmaDocs(fileKey, nodeId)
  process.stdout.write(markdown)
}

main().catch((err) => {
  process.stderr.write(`错误：${(err as Error).message}\n`)
  process.exit(1)
})
