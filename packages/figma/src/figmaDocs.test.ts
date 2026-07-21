import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  extractBlock,
  extractTextBlock,
  blocksToMarkdown,
  collectBlocks,
  type FigmaNode,
  type DocBlock,
} from './figmaDocs'

// ===== EASY-DOCS 模式（保持原有行为）=====

test('extractBlock：[EASY-DOCS]Heading 节点提取标题块', () => {
  const node: FigmaNode = {
    id: '1:1',
    name: '[EASY-DOCS]Heading',
    type: 'COMPONENT',
    componentProperties: {
      text: { type: 'TEXT', value: '需求标题' },
      level: { type: 'TEXT', value: '2' },
    },
  }
  const block = extractBlock(node)
  assert.equal(block?.kind, 'Heading')
  assert.equal(block?.content, '需求标题')
  assert.equal(block?.level, 2)
})

test('extractBlock：非 EASY-DOCS 节点返回 null', () => {
  const node: FigmaNode = { id: '1', name: '普通节点', type: 'FRAME' }
  assert.equal(extractBlock(node), null)
})

test('collectBlocks：深度优先收集所有 EASY-DOCS 块', () => {
  const tree: FigmaNode = {
    id: '0',
    name: 'root',
    type: 'CANVAS',
    children: [
      {
        id: '1',
        name: '[EASY-DOCS]Heading',
        type: 'COMPONENT',
        componentProperties: { t: { type: 'TEXT', value: '标题A' } },
      },
      {
        id: '2',
        name: 'container',
        type: 'FRAME',
        children: [
          {
            id: '3',
            name: '[EASY-DOCS]Paragraph',
            type: 'COMPONENT',
            componentProperties: { t: { type: 'TEXT', value: '正文B' } },
          },
        ],
      },
    ],
  }
  const blocks = collectBlocks(tree)
  assert.equal(blocks.length, 2)
  assert.equal(blocks[0]!.content, '标题A')
  assert.equal(blocks[1]!.content, '正文B')
})

// ===== Markdown Content 模式（新增）=====

test('extractTextBlock：Bold + fontSize=24 → H1', () => {
  const node: FigmaNode = {
    id: '1',
    name: 'title',
    type: 'TEXT',
    characters: '文档标题',
    style: { fontWeight: 700, fontSize: 24 },
  }
  const block = extractTextBlock(node)
  assert.equal(block?.kind, 'Heading')
  assert.equal(block?.level, 1)
})

test('extractTextBlock：Bold + fontSize=20 → H2', () => {
  const node: FigmaNode = {
    id: '1',
    name: '功能描述',
    type: 'TEXT',
    characters: '功能描述',
    style: { fontWeight: 700, fontSize: 20 },
  }
  assert.equal(extractTextBlock(node)?.level, 2)
})

test('extractTextBlock：Bold + fontSize=18 → H3', () => {
  const node: FigmaNode = {
    id: '1',
    name: '子标题',
    type: 'TEXT',
    characters: '子标题',
    style: { fontWeight: 700, fontSize: 18 },
  }
  assert.equal(extractTextBlock(node)?.level, 3)
})

test('extractTextBlock：Regular（weight<700）→ 正文', () => {
  const node: FigmaNode = {
    id: '1',
    name: '段落',
    type: 'TEXT',
    characters: '这是一段正文。',
    style: { fontWeight: 400, fontSize: 16 },
  }
  const block = extractTextBlock(node)
  assert.equal(block?.kind, 'Paragraph')
  assert.equal(block?.level, undefined)
})

test('extractTextBlock：非 TEXT 节点返回 null', () => {
  const node: FigmaNode = { id: '1', name: 'frame', type: 'FRAME' }
  assert.equal(extractTextBlock(node), null)
})

test('extractTextBlock：空 characters 返回 null', () => {
  const node: FigmaNode = {
    id: '1',
    name: 'empty',
    type: 'TEXT',
    characters: '   ',
    style: { fontWeight: 400 },
  }
  assert.equal(extractTextBlock(node), null)
})

// ===== blocksToMarkdown =====

test('blocksToMarkdown：标题 + 正文 + 图片', () => {
  const blocks: DocBlock[] = [
    { kind: 'Heading', content: '标题', level: 2 },
    { kind: 'Paragraph', content: '正文' },
    { kind: 'Image', content: '描述', url: 'https://x.com/a.png' },
  ]
  const md = blocksToMarkdown(blocks)
  assert.equal(md, '## 标题\n\n正文\n\n![描述](https://x.com/a.png)\n')
})

test('blocksToMarkdown：EASY-DOCS 非 Heading/Paragraph 原样输出', () => {
  const blocks: DocBlock[] = [
    { kind: 'Custom', content: '自定义内容' },
  ]
  const md = blocksToMarkdown(blocks)
  assert.equal(md, '自定义内容\n')
})

test('blocksToMarkdown：空数组返回空串', () => {
  assert.equal(blocksToMarkdown([]), '')
})

// ===== 文档容器 FRAME 识别（Markdown Content / 需求描述）=====
// 这部分逻辑在 figmaDocs.ts 内部（findMarkdownContentFrame），通过 fetchFigmaDocs 间接验证；
// 这里直接测试 export 的 blocksToMarkdown 与 extractTextBlock 组合，确认容器内 TEXT 提取正确。

test('容器内 TEXT 组合：标题层级 + 正文 + 嵌套', () => {
  // 模拟 "需求描述" FRAME 的结构
  const frame: FigmaNode = {
    id: '1',
    name: '需求描述',
    type: 'FRAME',
    children: [
      { id: '2', name: '标题', type: 'TEXT', characters: '需求标题', style: { fontWeight: 700, fontSize: 24 } },
      { id: '3', name: 'p', type: 'TEXT', characters: '正文内容', style: { fontWeight: 400, fontSize: 16 } },
      {
        id: '4', name: '嵌套表格', type: 'FRAME',
        children: [
          { id: '5', name: 't', type: 'TEXT', characters: '表格文字', style: { fontWeight: 400, fontSize: 16 } },
        ],
      },
    ],
  }
  // 模拟 collectMdItems 的遍历逻辑（手动展开，验证 extractTextBlock 在容器场景下的行为）
  const blocks: DocBlock[] = []
  function walk(n: FigmaNode) {
    const b = extractTextBlock(n)
    if (b) { blocks.push(b); return }
    for (const c of n.children ?? []) walk(c)
  }
  walk(frame)
  assert.equal(blocks.length, 3)
  assert.equal(blocks[0]!.kind, 'Heading')
  assert.equal(blocks[0]!.level, 1)
  assert.equal(blocks[1]!.kind, 'Paragraph')
  assert.equal(blocks[2]!.content, '表格文字')
})

// ===== 表格识别（auto layout VERTICAL→HORIZONTAL→VERTICAL + TEXT）=====

test('blocksToMarkdown：Table 块输出 GFM 表格', () => {
  const blocks: DocBlock[] = [
    {
      kind: 'Table',
      content: '',
      rows: [
        ['项目', '范围'],
        ['影响功能点', '账号/Schema/表'],
        ['影响数据源', '-'],
      ],
    },
  ]
  const md = blocksToMarkdown(blocks)
  assert.equal(
    md,
    '| 项目 | 范围 |\n| --- | --- |\n| 影响功能点 | 账号/Schema/表 |\n| 影响数据源 | - |\n',
  )
})

test('blocksToMarkdown：Table 中 | 和换行被转义', () => {
  const blocks: DocBlock[] = [
    {
      kind: 'Table',
      content: '',
      rows: [['a|b', 'c\nd']],
    },
  ]
  const md = blocksToMarkdown(blocks)
  assert.ok(md.includes('a\\|b'))
  assert.ok(md.includes('c d'))
})
