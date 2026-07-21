import { request } from './request'

/** Figma 节点最小结构（仅含文档提取所需字段）。 */
export interface FigmaNode {
  id: string
  name: string
  type: string
  componentProperties?: Record<string, { type: string; value: string | boolean }>
  children?: FigmaNode[]
  /** TEXT 节点的文字内容。 */
  characters?: string
  /** TEXT 节点的样式（用于判断标题/正文层级）。 */
  style?: { fontSize?: number; fontWeight?: number }
  /** 填充（IMAGE fill 含 imageRef，用于提取图片）。 */
  fills?: Array<{ type: string; imageRef?: string }>
}

/** 文档块（从节点提取后的中间表示）。 */
export interface DocBlock {
  /** 'Heading' 标题 / 'Paragraph' 正文 / 'Image' 图片；EASY-DOCS 还可能是任意组件类型名（如 'Paragraph'、'Heading'）。 */
  kind: 'Heading' | 'Paragraph' | 'Image' | (string & {})
  content: string
  /** 标题层级 1-6（仅 Heading）。 */
  level?: number
  /** 图片 URL（仅 Image）。 */
  url?: string
}

/** 从单个节点提取 EASY-DOCS 文档块（非 EASY-DOCS 节点返回 null）。 */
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

/**
 * 从 TEXT 节点提取 Markdown Content 文档块。
 * 按 fontWeight 判断标题（>=700）或正文（<700），标题层级由 fontSize 映射：
 *   >=24 → H1, >=20 → H2, >=18 → H3, 其他 → H4
 */
export function extractTextBlock(node: FigmaNode): DocBlock | null {
  if (node.type !== 'TEXT') return null
  const content = (node.characters ?? '').trim()
  if (!content) return null
  const weight = node.style?.fontWeight ?? 400
  const size = node.style?.fontSize ?? 16

  if (weight >= 700) {
    const level = size >= 24 ? 1 : size >= 20 ? 2 : size >= 18 ? 3 : 4
    return { kind: 'Heading', content, level }
  }
  return { kind: 'Paragraph', content }
}

/** 判断节点是否含 IMAGE fill（用于图片提取）。 */
function getImageRef(node: FigmaNode): string | null {
  if (!node.fills) return null
  for (const f of node.fills) {
    if (f.type === 'IMAGE' && f.imageRef) return f.imageRef
  }
  return null
}

/**
 * 深度优先遍历，收集 EASY-DOCS 文档块。
 * EASY-DOCS 节点命中即返回（不递归其 children，因为文档内容在 componentProperties 里）。
 */
function collectEasyDocs(node: FigmaNode, out: DocBlock[] = []): DocBlock[] {
  const block = extractBlock(node)
  if (block) {
    out.push(block)
    return out
  }
  for (const child of node.children ?? []) collectEasyDocs(child, out)
  return out
}

/** 将文档块列表转为 markdown。 */
export function blocksToMarkdown(blocks: DocBlock[]): string {
  if (blocks.length === 0) return ''
  const lines: string[] = []
  for (const b of blocks) {
    if (b.kind === 'Heading') {
      const level = Math.min(Math.max(b.level ?? 2, 1), 6)
      lines.push(`${'#'.repeat(level)} ${b.content}`)
      lines.push('')
    } else if (b.kind === 'Image' && b.url) {
      lines.push(`![${b.content}](${b.url})`)
      lines.push('')
    } else {
      lines.push(b.content)
      lines.push('')
    }
  }
  return lines.join('\n').trimEnd() + '\n'
}

/** 深度优先遍历收集所有 EASY-DOCS 块（对外保留，兼容旧调用/测试）。 */
export function collectBlocks(node: FigmaNode, out: DocBlock[] = []): DocBlock[] {
  return collectEasyDocs(node, out)
}

/**
 * 拉取 Figma 节点数据并转为 markdown 文档。兼容两种 Figma 文档表达方式：
 * 1. EASY-DOCS（优先）—— INSTANCE 节点 name 标注 [EASY-DOCS]Heading/Paragraph，内容在 componentProperties
 * 2. 文档容器 FRAME（兜底）—— 名为 'Markdown Content'（插件原名）或 '需求描述'（产品惯用名），
 *    内部为 TEXT 节点（按 fontWeight/fontSize 分层）+ IMAGE fill，按 DOM 顺序收集
 *
 * 先尝试 EASY-DOCS；若未命中任何块，再查找文档容器 FRAME 提取。
 * 图片节点（IMAGE fill）通过 /images 接口批量获取 URL，生成 markdown 图片引用。
 *
 * @param fileKey Figma 文件 key（URL path 段）
 * @param nodeId 节点 ID（冒号格式，如 41:2）
 * @returns markdown 文本；无文档内容时返回空字符串
 */
export const fetchFigmaDocs = async (fileKey: string, nodeId: string): Promise<string> => {
  const data = (await request(`/files/${fileKey}/nodes`, {
    query: { ids: nodeId, geometry: 'paths', depth: 10 },
  })) as { nodes?: Record<string, { document?: FigmaNode }> }
  const root = data.nodes ? Object.values(data.nodes)[0]?.document : undefined
  if (!root) return ''

  // 1. 优先：EASY-DOCS
  const easyBlocks = collectEasyDocs(root)
  if (easyBlocks.length > 0) return blocksToMarkdown(easyBlocks)

  // 2. 回退：Markdown Content（在 root 下查找名为 "Markdown Content" 的 FRAME）
  const mdFrame = findMarkdownContentFrame(root)
  if (!mdFrame) return ''

  const items = collectMdItems(mdFrame)
  if (items.length === 0) return ''

  // 3. 批量获取图片 URL（仅对含 imageRef 的项）
  const imageItems = items.filter((i): i is MdItem & { imageRef: string } => Boolean(i.imageRef))
  if (imageItems.length > 0) {
    try {
      const imgRes = (await request(`/images/${fileKey}`, {
        query: { ids: imageItems.map((i) => i.nodeId).join(',') },
      })) as { images?: Record<string, string | null> }
      for (const it of imageItems) {
        const url = imgRes.images?.[it.nodeId]
        if (url) it.block.url = url
      }
    } catch {
      // 图片获取失败不阻断文档生成，只是图片引用缺失
    }
  }

  return blocksToMarkdown(items.map((i) => i.block))
}

/**
 * 兜底文档容器的识别名单（大小写不敏感匹配，保留内部空格）。
 * - 'markdown content' —— Markdown Content 插件生成的标准 FRAME 名
 * - '需求描述' —— 产品设计师惯用的中文命名（结构同 Markdown Content）
 * 命中其中任一即视为文档容器，按 TEXT/IMAGE 提取内容。
 */
const MD_CONTAINER_NAMES = new Set(['markdown content', '需求描述'])

/** 递归查找文档容器 FRAME（EASY-DOCS 之外的兜底模式）。深度优先，返回首个命中。 */
function findMarkdownContentFrame(node: FigmaNode): FigmaNode | null {
  const norm = (node.name ?? '').trim().toLowerCase()
  if (node.type === 'FRAME' && MD_CONTAINER_NAMES.has(norm)) {
    return node
  }
  for (const child of node.children ?? []) {
    const found = findMarkdownContentFrame(child)
    if (found) return found
  }
  return null
}

/** Markdown Content 项（文档块 + Figma 节点元信息，供图片 URL 批量填充用）。 */
interface MdItem {
  block: DocBlock
  nodeId: string
  imageRef?: string
}

/** 收集 Markdown Content FRAME 内的所有文档项（含 imageRef 元信息）。 */
function collectMdItems(frame: FigmaNode): MdItem[] {
  const items: MdItem[] = []
  function walk(n: FigmaNode) {
    const imgRef = getImageRef(n)
    if (imgRef) {
      const desc = (n.name || n.id).replace(/^image\s*/i, '').trim() || n.id
      items.push({ block: { kind: 'Image', content: desc }, nodeId: n.id, imageRef: imgRef })
      return
    }
    const textBlock = extractTextBlock(n)
    if (textBlock) {
      items.push({ block: textBlock, nodeId: n.id })
      return
    }
    for (const child of n.children ?? []) walk(child)
  }
  walk(frame)
  return items
}
