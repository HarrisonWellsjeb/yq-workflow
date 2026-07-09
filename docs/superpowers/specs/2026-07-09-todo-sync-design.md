# yunqudev 流程进度同步到 opencode Todos UI

**日期:** 2026-07-09
**状态:** 设计已确认,待实现
**作者:** brainstorming 会话

## 背景与动机

用户反馈:插件(yunqudev)运行时,在 opencode 里看不见 task 进度。8 步开发流程的状态只存在
`<项目根>/.yunqudev/workflow/<tbId>/progress.json` 里,AI 通过 `yunqudev_next` 工具读取推进,
但用户在 opencode 界面里完全看不到当前进行到哪一步、哪些 done、哪些 pending。

opencode 原生有 Todos UI(左侧边栏 / `todowrite` 工具渲染的清单),是用户感知"任务进度"最自然的
位置。需求是:**让 yunqudev 8 步流程的进度,实时显示在 opencode 的 Todos UI 里**。

## 关键约束(探索结论)

1. **progress.json 是单一真相源。** 8 步状态机由 `apps/yunqudev/src/utils/progress.ts` 定义,
   每步有 `pending | doing | done | failed` 四态。所有 `yunqudev_*` 工具的成功/失败都落盘到这里。
2. **opencode plugin SDK 不暴露 Todo 写接口。** SDK v2 只有 `GET /session/{id}/todo`(读)和
   `todo.updated` 事件(订阅)。Todo 的写入由 LLM 经内置 `todowrite` 工具走 server 内部路径完成,
   plugin / custom tool 无法直接调用。
3. **plugin 能做的只有改 SKILL.md 指令** —— 让 AI 自己用 `todowrite` 同步。

基于约束 2,"让插件直接渲染 Todo"不可行。可行路线是让 AI 充当 progress.json 与 Todos UI 的
同步器。

## 方案:A — AI 驱动 Todo 同步

### 核心思路

AI 成为 `progress.json`(真相源)和 opencode Todos UI(展示层)之间的同步器:

- **启动时**:调 `yunqudev_init` 后,立即用 `todowrite` 一次性创建 8 条 todo(全 pending)。
- **每次状态变化后**:任何改 progress 的工具(`fetch`/`branch`/`commit`/`post`/`mark`)返回后,
  AI 调 `yunqudev_next` 或读 progress.json,然后用 `todowrite` 把 8 条 todo 的 status 同步到最新。
- **会话恢复时**:中途打开 opencode,先读 progress.json,用 `todowrite` 重建 todo。

### 数据映射

| progress.json 字段 | opencode Todo 字段 | 映射规则 |
| --- | --- | --- |
| step.name(中文,如"分析代码") | `content` | 直接用步骤中文名 |
| step.status = `pending` | `status: "pending"` | |
| step.status = `doing` | `status: "in_progress"` | |
| step.status = `done` | `status: "completed"` | |
| step.status = `failed` | `status: "pending"` | Todo 无 failed 态,回退 pending |
| step.auto = true(auto 步骤) | `priority: "medium"` | |
| step.auto = false(智能步骤) | `priority: "high"` | 分析/编码/准备提交/选择评审人更关键 |

8 步固定顺序(来自 `STEPS_DEF`,progress.ts:32-41):

1. 获取任务详情(auto)
2. 切换分支(auto)
3. 分析代码(智能)
4. 编码(智能)
5. 准备提交(智能)
6. 提交代码(auto)
7. 选择评审人(智能)
8. 创建MR留痕(auto)

### 双向同步规则

- **单一真相源 = progress.json。** Todo 永远是 progress 的镜像,不反向写回。
- **冲突时以 progress 为准。** 如果 todo 与 progress 不一致,AI 调 `todowrite` 把 todo 拉回
  progress 的状态。
- **todo 丢失可重建。** Todo 只是展示层,任何时候读 progress 重建 todo 都安全。

### 改动范围

**只改** `apps/yunqudev/skills/yunqudev/SKILL.md`:

1. 在"状态机"章节新增一段:**Todo 同步规则**(解释何时建 todo、何时更新、以 progress 为准)。
2. 在"启动"流程 step 1(`yunqudev_init`)后,加一步:**调 `todowrite` 建 8 条 todo**(全 pending)。
3. 在每个步骤说明(8 步详解)末尾,加一句:**完成后用 `todowrite` 同步该步 todo 为 completed**
   (auto 步骤工具成功后同步;智能步骤 `yunqudev_mark` 后同步)。

**不改**:`plugin.ts`、`devFlow.ts`、`progress.ts`、任何 script、任何 util。

### SKILL.md 具体改动点

#### 改动 1:在"## 状态机"章节(现第 10-14 行)末尾追加

```markdown
## Todo 同步(展示层)

progress.json 是单一真相源,opencode 的 Todos UI 是它的镜像。每次工具调用改了 progress 后,
必须用 `todowrite` 工具把 8 步 todo 同步到最新状态,让用户在界面看到进度。

**启动时**:`yunqudev_init` 后立即用 `todowrite` 一次性建 8 条 todo,顺序与内容固定:

| # | content | priority |
|---|---------|----------|
| 1 | 获取任务详情 | medium |
| 2 | 切换分支 | medium |
| 3 | 分析代码 | high |
| 4 | 编码 | high |
| 5 | 准备提交 | high |
| 6 | 提交代码 | medium |
| 7 | 选择评审人 | high |
| 8 | 创建MR留痕 | medium |

初始全 `pending`。

**状态映射**:progress `pending→todo pending`、`doing→in_progress`、`done→completed`、
`failed→pending`(Todo 无 failed 态)。

**同步时机**:
- 任何 auto 步骤工具(`yunqudev_fetch`/`_branch`/`_commit`/`_post`)成功后,同步该步为 completed。
- 智能步骤调 `yunqudev_mark(tbId, "<步骤名>", "done")` 后,同步该步为 completed。
- 智能步骤开始做之前,先 `mark` 为 doing 并同步该步为 in_progress。
- 会话中途恢复时,先读 progress.json,用 `todowrite` 重建 todo 到当前状态。
```

#### 改动 2:在"## 启动"(现第 33-37 行)流程里插入 todo 创建步骤

现有:
```
1. 调 `yunqudev_init(tbId)` 初始化状态机。
2. 调 `yunqudev_fetch(tbId)` 拉任务(auto,成功自动标记「获取任务详情」)。
3. 读 `<项目根>/.yunqudev/workflow/<tbId>/task.md` 理解需求。
```

改为:
```
1. 调 `yunqudev_init(tbId)` 初始化状态机。
2. 立即调 `todowrite` 按"Todo 同步"章节的表格建 8 条 todo(全 pending)。
3. 调 `yunqudev_fetch(tbId)` 拉任务(auto,成功自动标记「获取任务详情」),成功后同步该 todo 为 completed。
4. 读 `<项目根>/.yunqudev/workflow/<tbId>/task.md` 理解需求。
```

#### 改动 3:在"## 8 步详解"每步末尾追加同步指令

每步(第 41-71 行)末尾加粗体一句。例如:

- **1 获取任务详情(自动)** 末尾:`**完成后用 todowrite 把第 1 条 todo 标为 completed。**`
- **3 分析代码(智能)** 开头:`开始前用 yunqudev_mark(tbId,"分析代码","doing") 并同步该 todo 为 in_progress。` 末尾:`mark done 后同步该 todo 为 completed。`
- 其余各步同理。

## 风险与缓解

| 风险 | 缓解 |
| --- | --- |
| AI 忘记同步 todo | SKILL.md 把同步写成每次工具调用后的强制步骤;"启动"流程明确列 todo 创建 |
| todo 与 progress 不一致 | 以 progress 为准;todo 是展示层,读 progress 重建即可 |
| 多任务(多个 tbId 同时跑) | 当前设计一个会话一个任务,暂不支持多任务 todo;YAGNI |
| failed 态无法在 todo 表达 | 回退 pending;用户通过 AI 文字汇报或读 progress.json 看 failed |
| `todowrite` 工具名未来变更 | SKILL.md 用 `todowrite` 名;若 opencode 改名需同步更新 skill |

## 不做的事(YAGNI)

- **不改 plugin.ts 注册新工具。** 不需要——AI 已有 `todowrite` 内置工具。
- **不新增 yunqudev_progress 查询工具。** AI 已能读 progress.json,且 `yunqudev_next` 返回当前步。
- **不支持多任务 todo。** 一个会话一个 tbId,符合现有用法。
- **不做 plugin 钩子间接驱动 todo。** 复杂、不可靠,A 方案更简单。
- **不改 progress.ts 数据结构。** Todo 是纯展示层,真相源不动。

## 验证标准

实现后,以下场景应成立:

1. 用户说"开始任务 LTNQ-xxxxx",AI 调 init 后,Todos UI 立即出现 8 条 pending todo。
2. `yunqudev_fetch` 成功后,第 1 条 todo 自动变 completed。
3. AI 进入"分析代码"时,第 3 条 todo 变 in_progress;mark done 后变 completed。
4. 中途关闭重开 opencode,AI 读 progress 后重建 todo,状态与 progress 一致。
5. Todo 列表内容始终是固定 8 步中文名,顺序固定。
