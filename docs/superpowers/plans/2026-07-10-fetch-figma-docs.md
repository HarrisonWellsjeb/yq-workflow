# fetch 阶段自动拉父任务 + Figma 文档实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 devFlow fetch 步骤内，拉完当前任务后自动拉直接父任务详情、持久化 parent-task.json、检查 note 的 Figma 链接并输出 figma-docs.md，全量非阻断。

**Architecture:** 三包协作——teambition 加 `getTaskById`（按 task ID 查详情）、figma 把 `figma-docs-to-md` 脚本的核心逻辑提取为可 import 的 `fetchFigmaDocs` 函数、yunqudev 新增两个工具函数在 `fetchCmd` 里串联调用。

**Tech Stack:** TypeScript（strict, ESNext, ESM）、Node ≥20、Node 原生 test runner。

## Global Constraints

- 非阻断原则：父任务/Figma 步骤任何环节失败只 `console.error` warn，不 throw、不影响 fetch 成功。
- 不改 progress 步骤数（保持 8 步），不改 SKILL.md。
- `ancestorIds` 数组最后一个元素 = 直接父任务 task ID；为空/不存在则跳过。
- Figma 链接正则匹配 `figma.com/design/<fileKey>/...?node-id=<nodeId>`，nodeId 的 `-` 转 `:` 给 API。
- 现有包风格：private、ESM、无构建（esbuild 直接引用 src）、函数签名需 JSDoc。
- 测试用 Node 原生 `node:test` + `node:assert/strict`，**禁止 vitest**。
- yunqudev 加 `"@yq-workflow/figma": "workspace:*"` 依赖。

---

## File Structure

| 文件 | 职责 | 动作 |
|------|------|------|
| `packages/teambition/src/getTaskById.ts` | 按 task ID 查任务详情 | Create |
| `packages/teambition/src/index.ts` | 桶导出 | Modify |
| `packages/figma/src/figmaDocs.ts` | `fetchFigmaDocs(fileKey, nodeId)` 拉节点+转 md | Create |
| `packages/figma/src/index.ts` | 导出 fetchFigmaDocs | Modify |
| `packages/figma/scripts/figma-docs-to-md.ts` | 复用 figmaDocs.ts 的 collectBlocks/blocksToMarkdown | Modify |
| `apps/yunqudev/package.json` | 加 @yq-workflow/figma 依赖 | Modify |
| `apps/yunqudev/src/scripts/getTbTask.ts` | pickFields 白名单加 ancestorIds | Modify |
| `apps/yunqudev/src/utils/fetchParentTask.ts` | 拉父任务 → parent-task.json | Create |
| `apps/yunqudev/src/utils/fetchFigmaDocsFromNote.ts` | 检查 note → 拉 figma → figma-docs.md | Create |
| `apps/yunqudev/src/scripts/devFlow.ts` | fetchCmd 串联两步 | Modify |
| `apps/yunqudev/src/utils/genTbTaskMd.ts` | task.md 追加设计文档章节 | Modify |

---

### Task 1: teambition — 新增 `getTaskById`

**Files:**
- Create: `packages/teambition/src/getTaskById.ts`
- Modify: `packages/teambition/src/index.ts`

**Interfaces:**
- Consumes: `request` from `./request`
- Produces: `getTaskById(taskId: string): Promise<unknown>` — 封装 `GET /task/info?taskId=<id>`

- [ ] **Step 1: 创建 `packages/teambition/src/getTaskById.ts`**

```ts
import { request } from './request'

/**
 * 按 task ID 查任务详情（用 /task/info 端点）。
 * @param taskId 任务 ID（ObjectId 格式，如 ancestorIds 里的值）
 * @returns Teambition 原始响应（结构为 { result: {...} }）
 */
export const getTaskById = async (taskId: string): Promise<unknown> => {
  return request(`/task/info?taskId=${taskId}`)
}
```

- [ ] **Step 2: 在 `packages/teambition/src/index.ts` 加导出**

在 `export { getTaskDetail } from './getTaskDetail'` 后面加一行：

```ts
export { getTaskById } from './getTaskById'
```

- [ ] **Step 3: 验证类型检查**

Run: `pnpm typecheck`
Expected: PASS（全包无错误）

- [ ] **Step 4: 提交**

```bash
git add packages/teambition/src/getTaskById.ts packages/teambition/src/index.ts
git commit -m "feat(teambition): 新增 getTaskById（按 task ID 查任务详情）"
```

---

### Task 2: figma — 新增 `fetchFigmaDocs` + 脚本复用

**Files:**
- Create: `packages/figma/src/figmaDocs.ts`
- Modify: `packages/figma/src/index.ts`
- Modify: `packages/figma/scripts/figma-docs-to-md.ts`

**Interfaces:**
- Consumes: `request` from `./request`
- Produces: `fetchFigmaDocs(fileKey: string, nodeId: string): Promise<string>` — 拉节点数据并转 markdown
- Produces: `collectBlocks` / `blocksToMarkdown` / `FigmaNode` / `DocBlock` 从 `src/figmaDocs.ts` export

- [ ] **Step 1: 创建 `packages/figma/src/figmaDocs.ts`**

把 `scripts/figma-docs-to-md.ts` 里的核心逻辑（类型定义 + 纯函数）搬到这里，并新增 `fetchFigmaDocs`：

```ts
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
  const data = (await request(`/files/${fileKey}/nodes?ids=${nodeId}&geometry=paths&depth=10`)) as {
    nodes?: Record<string, { document?: FigmaNode }>
  }
  const root = data.nodes ? Object.values(data.nodes)[0]?.document : undefined
  if (!root) return ''
  const blocks = collectBlocks(root)
  if (blocks.length === 0) return ''
  return blocksToMarkdown(blocks)
}
```

- [ ] **Step 2: 在 `packages/figma/src/index.ts` 加导出**

在现有导出后面加一行：

```ts
export { fetchFigmaDocs, collectBlocks, blocksToMarkdown, type FigmaNode, type DocBlock } from './figmaDocs'
```

- [ ] **Step 3: 改造 `packages/figma/scripts/figma-docs-to-md.ts` 复用 figmaDocs.ts**

把整个文件替换为从 `../src/figmaDocs.ts` import 的版本（消除重复代码，CLI 行为不变）：

```ts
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
```

- [ ] **Step 4: 验证脚本仍工作 + 类型检查**

Run: `node --import tsx packages/figma/scripts/figma-docs-to-md.ts packages/figma/data/sZfQlkK1eo3gNDmv6pieGo_110-6230.json`
Expected: 输出 `l SQL校验`（与改造前一致）

Run: `pnpm typecheck`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/figma/src/figmaDocs.ts packages/figma/src/index.ts packages/figma/scripts/figma-docs-to-md.ts
git commit -m "feat(figma): 新增 fetchFigmaDocs + 脚本复用核心逻辑"
```

---

### Task 3: yunqudev — 加依赖 + pickFields 加 ancestorIds

**Files:**
- Modify: `apps/yunqudev/package.json`
- Modify: `apps/yunqudev/src/scripts/getTbTask.ts`

**Interfaces:**
- Produces: task.json 现在包含 `ancestorIds` 字段

- [ ] **Step 1: `apps/yunqudev/package.json` 加 @yq-workflow/figma 依赖**

在 `dependencies` 里加：
```json
"@yq-workflow/figma": "workspace:*",
```

变成：
```json
"dependencies": {
  "@yq-workflow/figma": "workspace:*",
  "@yq-workflow/gitlab": "workspace:*",
  "@yq-workflow/teambition": "workspace:*"
},
```

- [ ] **Step 2: 运行 pnpm install**

Run: `pnpm install`
Expected: workspace 链接 @yq-workflow/figma，lockfile 更新。

- [ ] **Step 3: `apps/yunqudev/src/scripts/getTbTask.ts` pickFields 加 ancestorIds**

在 `interface PickedTask`（约第 29 行）加字段：

```ts
interface PickedTask {
  ancestorIds?: string[]
  content?: string
  customfields?: unknown
  note?: string
  projectId?: string
  sfcId?: string
  sprintId?: string
  taskId?: string
  tfsId?: string
}
```

在 `pickFields` 函数（约第 39 行）加解构：

```ts
const pickFields = (task: Record<string, unknown>): PickedTask => {
  const { ancestorIds, content, customfields, note, projectId, sfcId, sprintId, taskId, tfsId } = task
  return { ancestorIds, content, customfields, note, projectId, sfcId, sprintId, taskId, tfsId } as PickedTask
}
```

- [ ] **Step 4: 类型检查**

Run: `pnpm typecheck`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add apps/yunqudev/package.json apps/yunqudev/src/scripts/getTbTask.ts pnpm-lock.yaml
git commit -m "feat(yunqudev): 加 @yq-workflow/figma 依赖 + task.json 保留 ancestorIds"
```

---

### Task 4: yunqudev — `fetchParentTask` 工具函数

**Files:**
- Create: `apps/yunqudev/src/utils/fetchParentTask.ts`

**Interfaces:**
- Consumes: `getTaskById` from `@yq-workflow/teambition`
- Produces: `fetchParentTask(taskDir: string): Promise<void>` — 读 task.json → 拉父任务 → 写 parent-task.json。非阻断。

- [ ] **Step 1: 创建 `apps/yunqudev/src/utils/fetchParentTask.ts`**

```ts
/**
 * 从 task.json 读 ancestorIds，拉直接父任务详情，落盘 parent-task.json。非阻断。
 * 任何环节失败只 console.error，不 throw。
 * @param taskDir 任务目录（.yunqudev/workflow/<tbId>/）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { getTaskById } from '@yq-workflow/teambition'

interface TaskWithAncestors {
  ancestorIds?: string[]
}

export async function fetchParentTask(taskDir: string): Promise<void> {
  const taskPath = resolve(taskDir, 'task.json')
  if (!existsSync(taskPath)) {
    console.error('[fetchParentTask] task.json 不存在，跳过')
    return
  }

  const task = JSON.parse(readFileSync(taskPath, 'utf8')) as TaskWithAncestors
  const ancestorIds = task.ancestorIds ?? []
  if (ancestorIds.length === 0) {
    console.error('[fetchParentTask] 无父任务（ancestorIds 为空），跳过')
    return
  }

  // 直接父任务 = ancestorIds 数组最后一个
  const parentId = ancestorIds[ancestorIds.length - 1]!
  try {
    const res = (await getTaskById(parentId)) as { result?: Record<string, unknown> }
    const parentTask = res?.result
    if (!parentTask) {
      console.error(`[fetchParentTask] 父任务 ${parentId} 未命中，跳过`)
      return
    }
    const outPath = resolve(taskDir, 'parent-task.json')
    writeFileSync(outPath, JSON.stringify(parentTask, null, 2) + '\n', 'utf8')
    console.error(`[fetchParentTask] 已写入：${outPath}`)
  } catch (err) {
    console.error(`[fetchParentTask] 拉父任务 ${parentId} 失败（非阻断）：${(err as Error).message}`)
  }
}
```

- [ ] **Step 2: 类型检查**

Run: `pnpm typecheck`
Expected: PASS

- [ ] **Step 3: 提交**

```bash
git add apps/yunqudev/src/utils/fetchParentTask.ts
git commit -m "feat(yunqudev): fetchParentTask——拉直接父任务详情并持久化"
```

---

### Task 5: yunqudev — `fetchFigmaDocsFromNote` 工具函数

**Files:**
- Create: `apps/yunqudev/src/utils/fetchFigmaDocsFromNote.ts`

**Interfaces:**
- Consumes: `fetchFigmaDocs` from `@yq-workflow/figma`
- Produces: `fetchFigmaDocsFromNote(taskDir: string): Promise<void>` — 读 parent-task.json → 正则提 Figma 链接 → 拉文档 → 写 figma-docs.md。非阻断。

- [ ] **Step 1: 创建 `apps/yunqudev/src/utils/fetchFigmaDocsFromNote.ts`**

```ts
/**
 * 从 parent-task.json 读 note，正则提取 Figma 链接，拉文档并转 markdown，落盘 figma-docs.md。非阻断。
 * 任何环节失败只 console.error，不 throw。
 * @param taskDir 任务目录（.yunqudev/workflow/<tbId>/）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fetchFigmaDocs } from '@yq-workflow/figma'

interface ParentTaskWithNote {
  note?: string
}

/** Figma 链接正则：捕获 fileKey（第1组）和 nodeId（第2组，- 分隔）。 */
const FIGMA_LINK_RE =
  /https?:\/\/(?:www\.)?figma\.com\/design\/([^/?#\s]+)\/[^?#\s]*(?:[?&]node-id=([^&\s#]+))/g

/** 从文本中提取所有 Figma 链接的 {fileKey, nodeId} 对。 */
export function extractFigmaLinks(text: string): Array<{ fileKey: string; nodeId: string }> {
  const links: Array<{ fileKey: string; nodeId: string }> = []
  for (const match of text.matchAll(FIGMA_LINK_RE)) {
    const fileKey = match[1]
    const nodeIdRaw = match[2]
    if (fileKey && nodeIdRaw) {
      // URL 里的 nodeId 用 - 分隔（如 41-2），API 需要 : 格式（41:2）
      const nodeId = nodeIdRaw.replace(/-/g, ':')
      links.push({ fileKey, nodeId })
    }
  }
  return links
}

export async function fetchFigmaDocsFromNote(taskDir: string): Promise<void> {
  const parentPath = resolve(taskDir, 'parent-task.json')
  if (!existsSync(parentPath)) {
    console.error('[fetchFigmaDocsFromNote] parent-task.json 不存在，跳过')
    return
  }

  const parent = JSON.parse(readFileSync(parentPath, 'utf8')) as ParentTaskWithNote
  const note = parent.note ?? ''
  if (!note) {
    console.error('[fetchFigmaDocsFromNote] 父任务 note 为空，跳过')
    return
  }

  const links = extractFigmaLinks(note)
  if (links.length === 0) {
    console.error('[fetchFigmaDocsFromNote] note 中无 Figma 链接，跳过')
    return
  }

  const parts: string[] = []
  for (const { fileKey, nodeId } of links) {
    try {
      const md = await fetchFigmaDocs(fileKey, nodeId)
      if (md) {
        parts.push(md.trimEnd())
        console.error(`[fetchFigmaDocsFromNote] 已拉取 figma 文档：${fileKey} ${nodeId}`)
      } else {
        console.error(`[fetchFigmaDocsFromNote] ${fileKey} ${nodeId} 无 EASY-DOCS 节点`)
      }
    } catch (err) {
      console.error(
        `[fetchFigmaDocsFromNote] 拉取 ${fileKey} ${nodeId} 失败（非阻断）：${(err as Error).message}`,
      )
    }
  }

  if (parts.length === 0) {
    console.error('[fetchFigmaDocsFromNote] 所有链接均未产出文档，不生成 figma-docs.md')
    return
  }

  const outPath = resolve(taskDir, 'figma-docs.md')
  writeFileSync(outPath, parts.join('\n\n---\n\n') + '\n', 'utf8')
  console.error(`[fetchFigmaDocsFromNote] 已写入：${outPath}`)
}
```

- [ ] **Step 2: 类型检查**

Run: `pnpm typecheck`
Expected: PASS

- [ ] **Step 3: 提交**

```bash
git add apps/yunqudev/src/utils/fetchFigmaDocsFromNote.ts
git commit -m "feat(yunqudev): fetchFigmaDocsFromNote——检查 note 的 Figma 链接并拉文档"
```

---

### Task 6: yunqudev — devFlow fetchCmd 串联 + genTbTaskMd 追加章节

**Files:**
- Modify: `apps/yunqudev/src/scripts/devFlow.ts`（fetchCmd 函数，约第 116-134 行）
- Modify: `apps/yunqudev/src/utils/genTbTaskMd.ts`（末尾写 task.md 前，约第 146 行）

**Interfaces:**
- Consumes: `fetchParentTask` from `../utils/fetchParentTask`
- Consumes: `fetchFigmaDocsFromNote` from `../utils/fetchFigmaDocsFromNote`
- Consumes: `existsSync` from `node:fs`

- [ ] **Step 1: 修改 `apps/yunqudev/src/scripts/devFlow.ts` 的 `fetchCmd`**

在文件顶部 import 区（约第 30 行 `import { generateMd } from '../utils/genTbTaskMd'` 后面）加：

```ts
import { fetchParentTask } from '../utils/fetchParentTask'
import { fetchFigmaDocsFromNote } from '../utils/fetchFigmaDocsFromNote'
```

在 `fetchCmd` 函数里，`generateMd(id)` 调用之后、`return finalize(...)` 之前加串联逻辑。当前 fetchCmd 是：

```ts
async function fetchCmd(id: string): Promise<number> {
  const config = evaluateConfig()
  if (!config.ready) {
    const g = buildGuidance(config)
    if (g) process.stderr.write(g + '\n')
    process.stderr.write('\n[devFlow fetch] 本地配置未就绪（退出码 10）。\n')
    return finalize(id, '获取任务详情', EXIT_CONFIG)
  }
  if (runScript('getTbTask.js', ['--short-ids', id, '--out']) !== EXIT_OK)
    return finalize(id, '获取任务详情', EXIT_ERR)
  try {
    await generateMd(id)
  } catch (err) {
    process.stderr.write(
      `[devFlow fetch] 生成 ${id} 的 task.md 失败（非阻断）：${(err as Error).message}\n`,
    )
  }
  return finalize(id, '获取任务详情', EXIT_OK)
}
```

改为（在 generateMd 块后、return 前插入父任务+Figma 串联）：

```ts
async function fetchCmd(id: string): Promise<number> {
  const config = evaluateConfig()
  if (!config.ready) {
    const g = buildGuidance(config)
    if (g) process.stderr.write(g + '\n')
    process.stderr.write('\n[devFlow fetch] 本地配置未就绪（退出码 10）。\n')
    return finalize(id, '获取任务详情', EXIT_CONFIG)
  }
  if (runScript('getTbTask.js', ['--short-ids', id, '--out']) !== EXIT_OK)
    return finalize(id, '获取任务详情', EXIT_ERR)
  const taskDir = resolve(resolveWorkflowRoot(), id)
  try {
    await generateMd(id)
  } catch (err) {
    process.stderr.write(
      `[devFlow fetch] 生成 ${id} 的 task.md 失败（非阻断）：${(err as Error).message}\n`,
    )
  }
  // 拉父任务 → 检查 Figma 链接 → 拉设计文档（全量非阻断）
  try {
    await fetchParentTask(taskDir)
    await fetchFigmaDocsFromNote(taskDir)
  } catch (err) {
    process.stderr.write(
      `[devFlow fetch] 拉父任务/figma 文档失败（非阻断）：${(err as Error).message}\n`,
    )
  }
  return finalize(id, '获取任务详情', EXIT_OK)
}
```

需要在 import 区加 `resolve`（如果尚未引入）：

```ts
import { resolve } from 'node:path'
```

> 注：检查 devFlow.ts 现有 import，`resolve` 可能未引入。看第 18 行已有 `import { dirname, join } from 'node:path'`，需加 `resolve`。

- [ ] **Step 2: 修改 `apps/yunqudev/src/utils/genTbTaskMd.ts` 追加设计文档章节**

在 `writeFileSync(resolve(taskDir, 'task.md'), ...)` 之前（约第 146 行），加条件追加：

```ts
  // 如果 figma-docs.md 存在，在 task.md 末尾追加设计文档引用
  if (existsSync(resolve(taskDir, 'figma-docs.md'))) {
    lines.push('## 设计文档')
    lines.push('')
    lines.push('详见 [figma-docs.md](./figma-docs.md)')
    lines.push('')
  }
```

> 注：genTbTaskMd.ts 已 import 了 `existsSync`（第 5 行）和 `resolve`（第 6 行），无需额外 import。

完整修改位置：在 `writeFileSync(resolve(taskDir, 'task.md'), lines.join('\n'), 'utf8')` 这行前面插入上述代码。

- [ ] **Step 3: 类型检查**

Run: `pnpm typecheck`
Expected: PASS

- [ ] **Step 4: 提交**

```bash
git add apps/yunqudev/src/scripts/devFlow.ts apps/yunqudev/src/utils/genTbTaskMd.ts
git commit -m "feat(yunqudev): fetchCmd 串联拉父任务+figma文档，task.md 追加设计文档章节"
```

---

### Task 7: 集成验证（typecheck + test + lint + format）

**Files:**
- 无新增/修改（仅运行验证命令）

- [ ] **Step 1: 全包类型检查**

Run: `pnpm typecheck`
Expected: PASS

- [ ] **Step 2: 全包测试**

Run: `pnpm test`
Expected: PASS（figma 包 10/10 + yunqudev 现有测试全过）

- [ ] **Step 3: lint**

Run: `pnpm lint`
Expected: PASS。若有问题跑 `pnpm lint:fix`。

- [ ] **Step 4: format 检查**

Run: `pnpm format:check`
Expected: PASS。若失败跑 `pnpm format` 后 `git add`。

- [ ] **Step 5: 构建 yunqudev（验证 esbuild 打包正常）**

Run: `pnpm --filter @yq-workflow/yunqudev build`
Expected: PASS（@yq-workflow/figma 被 esbuild 内联打包，无报错）

- [ ] **Step 6: 若 format/lint 产生改动则提交**

```bash
git add -A
git diff --cached --quiet || git commit -m "style: lint/format 修正"
```

---

## Self-Review

**Spec coverage（对照 spec 各节）：**
- getTaskById（teambition 包）→ Task 1 ✓
- fetchFigmaDocs + 脚本复用（figma 包）→ Task 2 ✓
- pickFields 加 ancestorIds → Task 3 ✓
- fetchParentTask 工具函数 → Task 4 ✓
- fetchFigmaDocsFromNote 工具函数 → Task 5 ✓
- devFlow fetchCmd 串联 → Task 6 ✓
- task.md 追加设计文档章节 → Task 6 Step 2 ✓
- 非阻断原则 → Task 4/5/6 所有函数均 try/catch + console.error ✓
- 集成验证 → Task 7 ✓

**Placeholder scan：** 无 TBD/TODO；所有代码步骤含完整代码；devFlow.ts 改动注明了精确行号和上下文。

**Type consistency：** `getTaskById(taskId: string): Promise<unknown>`（Task 1）→ Task 4 import 使用一致；`fetchFigmaDocs(fileKey, nodeId): Promise<string>`（Task 2）→ Task 5 import 使用一致；`fetchParentTask(taskDir)` / `fetchFigmaDocsFromNote(taskDir)`（Task 4/5）→ Task 6 import 使用一致；`extractFigmaLinks` 在 Task 5 定义和调用一致。

**注意事项：**
1. Task 6 Step 1 需确认 devFlow.ts 是否已 import `resolve`——当前只 import 了 `{ dirname, join }`，计划已注明需加 `resolve`。
2. Task 2 Step 3 脚本 import 路径用 `../src/figmaDocs.ts`（相对路径，scripts → src 上层），tsx 能解析。
3. Task 6 的 fetchCmd 里 `taskDir` 变量用 `resolve(resolveWorkflowRoot(), id)` 计算，与 getTbTask.ts 的 `resolve(outDir, shortId)` 逻辑一致（outDir = resolveWorkflowRoot()）。
