#!/usr/bin/env node
/**
 * figma-docs-to-md.ts — 从 Figma 节点 JSON 提取 EASY-DOCS 文档节点，转 markdown。
 *
 * 用法：
 *   node --import tsx packages/figma/scripts/figma-docs-to-md.ts <input.json> [output.md]
 *
 *   <input.json>  — 通过 @yq-workflow/figma 拉取并持久化的节点 JSON 文件
 *   [output.md]   — 输出路径（默认 stdout）
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { collectBlocks, blocksToMarkdown, type FigmaNode } from '../src/figmaDocs.ts'

// --- CLI ---
const args = process.argv.slice(2)
if (args.length < 1) {
  console.error('用法: figma-docs-to-md.ts <input.json> [output.md]')
  process.exit(1)
}

const inputPath = args[0]
const outputPath = args[1]

const raw = JSON.parse(readFileSync(inputPath, 'utf8')) as {
  nodes?: Record<string, { document?: FigmaNode }>
  document?: FigmaNode
}

// 兼容两种结构：GetFileNodesResponse（有 nodes 段）或裸 document
const root: FigmaNode | undefined = raw.nodes ? Object.values(raw.nodes)[0]?.document : raw.document

if (!root) {
  console.error('未找到 document 节点')
  process.exit(1)
}

const blocks = collectBlocks(root)
if (blocks.length === 0) {
  console.error('未找到 EASY-DOCS 文档节点')
  process.exit(1)
}

const md = blocksToMarkdown(blocks)

if (outputPath) {
  writeFileSync(outputPath, md, 'utf8')
  console.error(`已输出 ${blocks.length} 个文档块 → ${outputPath}`)
} else {
  process.stdout.write(md)
}
