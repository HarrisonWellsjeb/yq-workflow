#!/usr/bin/env node
/**
 * figma-docs-to-md.ts — 从 Figma 节点 JSON 提取 EASY-DOCS 文档节点，转 markdown。
 *
 * 用法：
 *   node --import tsx packages/figma/scripts/figma-docs-to-md.ts <input.json> [output.md]
 *
 *   <input.json>  — 通过 @yq-workflow/figma 拉取并持久化的节点 JSON 文件
 *   [output.md]   — 输出路径（默认 stdout）
 *
 * 识别规则：
 *   节点 name 匹配 `.[EASY-DOCS]<Kind>` 的 INSTANCE 节点为文档节点。
 *   - Heading：componentProperties 里 type=TEXT 的值为标题文案，level.value 为层级（1-6）
 *   - Paragraph：componentProperties 里 type=TEXT 的值为段落文案
 *   节点按 DOM 顺序（children 数组顺序）输出，保持文档原始阅读顺序。
 */

import { readFileSync, writeFileSync } from 'node:fs'

/** Figma 节点最小结构。 */
interface FigmaNode {
  id: string
  name: string
  type: string
  componentProperties?: Record<string, { type: string; value: string | boolean }>
  children?: FigmaNode[]
}

/** EASY-DOCS 文档块（从节点提取后的中间表示）。 */
interface DocBlock {
  kind: 'Heading' | 'Paragraph' | string
  content: string
  level?: number
}

/** 从单个节点提取文档块（非 EASY-DOCS 节点返回 null）。 */
function extractBlock(node: FigmaNode): DocBlock | null {
  const match = node.name?.match(/\[EASY-DOCS\](\w+)/)
  if (!match) return null

  const kind = match[1]
  const cp = node.componentProperties ?? {}
  const textEntry = Object.values(cp).find((v) => v.type === 'TEXT')
  const content = String(textEntry?.value ?? '')
  const level = cp.level ? parseInt(String(cp.level.value), 10) : undefined

  return { kind, content, level: Number.isNaN(level) ? undefined : level }
}

/** 深度优先遍历节点树，按 DOM 顺序收集所有 EASY-DOCS 块。 */
function collectBlocks(node: FigmaNode, out: DocBlock[] = []): DocBlock[] {
  const block = extractBlock(node)
  if (block) {
    out.push(block)
    return out
  }
  for (const child of node.children ?? []) {
    collectBlocks(child, out)
  }
  return out
}

/** 将文档块列表转为 markdown。 */
function blocksToMarkdown(blocks: DocBlock[]): string {
  const lines: string[] = []
  for (const b of blocks) {
    if (b.kind === 'Heading') {
      const level = Math.min(Math.max(b.level ?? 2, 1), 6)
      lines.push(`${'#'.repeat(level)} ${b.content}`)
      lines.push('')
    } else {
      lines.push(b.content)
      lines.push('')
    }
  }
  return lines.join('\n').trimEnd() + '\n'
}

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
