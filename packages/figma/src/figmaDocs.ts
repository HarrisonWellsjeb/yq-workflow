import { request } from './request'

/** Figma 节点最小结构。 */
export interface FigmaNode {
  id: string
  name: string
  type: string
  componentProperties?: Record<string, { type: string; value: string | boolean }>
  children?: FigmaNode[]
}

/** EASY-DOCS 文档块（从节点提取后的中间表示）。 */
export interface DocBlock {
  kind: 'Heading' | 'Paragraph' | string
  content: string
  level?: number
}

/** 从单个节点提取文档块（非 EASY-DOCS 节点返回 null）。 */
export function extractBlock(node: FigmaNode): DocBlock | null {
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
export function collectBlocks(node: FigmaNode, out: DocBlock[] = []): DocBlock[] {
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
export function blocksToMarkdown(blocks: DocBlock[]): string {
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

/**
 * 拉取 Figma 节点数据并转为 markdown 文档。
 * @param fileKey Figma 文件 key（URL path 段）
 * @param nodeId 节点 ID（冒号格式，如 41:2）
 * @returns markdown 文本；无 EASY-DOCS 节点时返回空字符串
 */
export const fetchFigmaDocs = async (fileKey: string, nodeId: string): Promise<string> => {
  // 使用 query 参数而非 path 拼接，避免 nodeId 中的特殊字符破坏 URL
  const data = (await request(`/files/${fileKey}/nodes`, {
    query: { ids: nodeId, geometry: 'paths', depth: 10 },
  })) as { nodes?: Record<string, { document?: FigmaNode }> }
  const root = data.nodes ? Object.values(data.nodes)[0]?.document : undefined
  if (!root) return ''
  const blocks = collectBlocks(root)
  if (blocks.length === 0) return ''
  return blocksToMarkdown(blocks)
}
