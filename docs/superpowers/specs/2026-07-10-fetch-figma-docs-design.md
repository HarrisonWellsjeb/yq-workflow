# fetch 阶段自动拉取父任务 + Figma 设计文档设计

- **日期**：2026-07-10
- **状态**：已认可，待写实现计划
- **范围**：在 yunqudev 插件的 `devFlow fetch` 步骤里，拉完当前任务后自动向上找直接父任务、持久化父任务 JSON、检查 note 里的 Figma 链接、拉取并转换 Figma EASY-DOCS 文档为 markdown

## 背景与动机

开发任务（如 `LTNQ-18224` 前端研发）的需求说明、原型链接通常写在**父任务**（如 `LTNQ-18223` 数据库管理-支持GoldenDB）的 note 里。当前 fetch 步骤只拉当前任务详情，AI 在「分析代码」阶段缺少父任务的需求上下文和 Figma 设计文档。

`@yq-workflow/figma` 包和 `figma-docs-to-md` 转换脚本已就绪，需要将它们串入 fetch 流程，让 AI 在分析代码时直接读 `figma-docs.md` 获取设计文档。

## 关键约束与决策

### 1. 在 fetch 阶段自动执行（不改步骤数）

不新增 progress 步骤（保持 8 步不变）。在现有「获取任务详情」auto 步骤内，task.md 生成后串联执行。全量非阻断——任何环节失败只 warn，不影响 fetch 成功。

### 2. 仅找直接父任务

`ancestorIds` 数组的最后一个元素 = 直接父任务的 task ID。不向上递归（大多数场景直接父任务的需求说明最完整）。

### 3. 持久化到当前任务目录

父任务 JSON 和 figma 文档都存在 `.yunqudev/workflow/<tbId>/` 下（与 task.json/task.md 同级）：
- `parent-task.json` — 父任务详情
- `figma-docs.md` — Figma EASY-DOCS 文档（有链接时才生成）

### 4. 非阻断原则

所有新增步骤都是"尽力而为"：
- 当前任务无 `ancestorIds` / 为空 → 跳过
- 父任务拉取失败 → warn 跳过
- 父任务 note 无 Figma 链接 → 跳过
- Figma token 缺失 / API 超时 → warn 跳过
- fetch 的核心交付（task.json + task.md）不受影响

## 已验证的数据链路

### Teambition 任务结构

```
GET /v3/task/query?shortIds=LTNQ-18224
→ result[0].ancestorIds = ["69cf39b5e5cab4e794180a35"]
                                        ↑ 直接父任务 task ID（数组最后一个）
```

### 查父任务详情的 API

```
GET /task/info?taskId=69cf39b5e5cab4e794180a35
→ result = {
    content: "数据库管理 - 支持GoldenDB",
    ancestorIds: [],
    uniqueId: 18223,
    note: "### 需求来源\n\n### 需求说明\n\n[原型地址](https://www.figma.com/design/sZfQlkK1eo3gNDmv6pieGo/QueryX_v5.4.10-sxnx?node-id=41-2&t=...)\n\n### 需求设计"
  }
```

### Figma 链接解析

note 里的 Figma 链接格式：
```
https://www.figma.com/design/<fileKey>/<title>?node-id=<nodeId>&...
```

- `fileKey` = URL path 第三段（如 `sZfQlkK1eo3gNDmv6pieGo`）
- `nodeId` = `node-id` query 参数（如 `41-2`），API 需 `:` 格式（`41:2`）
- 一个 note 里可能有多个链接，全部处理

## 实现分解

### 1. `packages/teambition` — 新增 `getTaskById`

- 新文件 `src/getTaskById.ts`：
  ```ts
  export const getTaskById = async (taskId: string): Promise<unknown> => {
    return request(`/task/info?taskId=${taskId}`)
  }
  ```
- `index.ts` 导出

### 2. `packages/figma` — 脚本改造为可 import 的模块

- `scripts/figma-docs-to-md.ts`：`collectBlocks` / `blocksToMarkdown` 已是纯函数，改为 export（保留 CLI 入口不变）
- 新增 `src/figmaDocs.ts`：
  ```ts
  /** 拉取 Figma 节点数据并转为 markdown 文档。 */
  export const fetchFigmaDocs = async (fileKey: string, nodeId: string): Promise<string>
  ```
  内部：`request('/files/<fileKey>/nodes?ids=<nodeId>&geometry=paths&depth=10')` → `collectBlocks` → `blocksToMarkdown`
- `index.ts` 导出 `fetchFigmaDocs`

### 3. `apps/yunqudev` — fetch 流程串联

- `getTbTask.ts`：`pickFields` 白名单加入 `ancestorIds`
- 新增 `src/utils/fetchParentTask.ts`：
  ```ts
  /** 从 task.json 读 ancestorIds，拉直接父任务，落盘 parent-task.json。非阻断。 */
  export async function fetchParentTask(taskDir: string): Promise<void>
  ```
  读 `task.json` → `ancestorIds[last]` → `getTaskById` → 写 `parent-task.json`
- 新增 `src/utils/fetchFigmaDocsFromNote.ts`：
  ```ts
  /** 从 parent-task.json 读 note，正则提取 Figma 链接，拉文档，落盘 figma-docs.md。非阻断。 */
  export async function fetchFigmaDocsFromNote(taskDir: string): Promise<void>
  ```
  正则 `/https?:\/\/(?:www\.)?figma\.com\/design\/([^/]+)\/[^?\s]+?(?:[?&]node-id=([^&\s]+))/g` → 对每个链接调 `fetchFigmaDocs` → 拼接 → 写 `figma-docs.md`
- `devFlow.ts` 的 `fetchCmd`：在 `generateMd(id)` 后调用：
  ```ts
  await fetchParentTask(taskDir)       // 非阻断
  await fetchFigmaDocsFromNote(taskDir) // 非阻断
  ```
- `package.json`：加 `"@yq-workflow/figma": "workspace:*"` 依赖

## 输出文件

`.yunqudev/workflow/<tbId>/` 下：

| 文件 | 内容 | 生成条件 |
|---|---|---|
| `task.json` | 当前任务详情（现有） | 必有 |
| `task.md` | 当前任务的可读 markdown（现有） | 必有 |
| `parent-task.json` | 直接父任务详情 | 有 ancestorIds 时 |
| `figma-docs.md` | Figma EASY-DOCS 文档 | 父任务 note 有 Figma 链接 + token 可用时 |

## task.md 增强

在 `genTbTaskMd.ts` 里，task.md 末尾追加一个「设计文档」章节（当 `figma-docs.md` 存在时）：

```markdown
## 设计文档

详见 [figma-docs.md](./figma-docs.md)
```

让 AI 在读 task.md 时知道有设计文档可参考。

## 非目标（YAGNI）

- **不**新增 progress 步骤（保持 8 步）
- **不**向上递归全部祖先链（仅直接父任务）
- **不**自动下载 Figma 导出图片（figma-docs-to-md 只提取文字文档）
- **不**在 figma-docs.md 不存在时报错（非阻断）
- **不**处理 Figma 链接里的 `t=` / `m=` / `p=` 等非 node-id 参数
- **不**改 SKILL.md 的步骤定义（fetch 内部增强，对 AI 透明）
