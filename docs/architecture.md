# yq-workflow 架构设计文档

本文档详细说明 yq-workflow monorepo 中每一个模块的设计意图：**它是什么、解决什么问题、为什么需要它**。

---

## 目录

- [全景概览](#全景概览)
- [设计原则](#设计原则)
- [packages（API 客户端层）](#packagesapi-客户端层)
  - [@yq-workflow/teambition](#yq-workflowteambition)
  - [@yq-workflow/gitlab](#yq-workflowgitlab)
  - [@yq-workflow/figma](#yq-workflowfigma)
  - [@yq-workflow/dingtalk](#yq-workflowdingtalk)
- [apps（应用层）](#apps应用层)
  - [@yq-workflow/yunqudev（研发 agent 插件）](#yq-workflowyunqudev研发-agent-插件)
  - [@yq-workflow/webhook（MR 联动服务）](#yq-workflowwebhookmr-联动服务)
  - [@yq-workflow/teambition-oauth-server（OAuth 服务）](#yq-workflowteambition-oauth-serveroauth-服务)
  - [@yq-workflow/e2e-platform（E2E 测试平台）](#yq-workflowe2e-platforme2e-测试平台)
- [跨模块协作关系](#跨模块协作关系)
- [凭证体系](#凭证体系)

---

## 全景概览

yq-workflow 是云渠团队的**研发流程自动化工具集**。它不是一个单一的 application，而是一组协作的工具，覆盖从「接到需求」到「代码合并」再到「质量验证」的完整研发链路：

```
Teambition 任务 ──→ yunqudev 插件（8步状态机）
                      │
              ┌───────┼───────────┐
              ▼       ▼           ▼
         切分支    编码+提交    提 MR
              │       │           │
              ▼       ▼           ▼
           GitLab  GitLab      GitLab MR
                                  │
                              合并事件
                                  │
                                  ▼
                        webhook 服务
                         自动流转 Teambition 状态
```

同时，研发过程中产出的 Figma 设计稿和钉钉文档需要被 AI 理解，E2E 测试需要被管理和执行——这些都是 monorepo 内独立模块的职责。

---

## 设计原则

1. **API 包与应用包分离**：所有平台 API 调用逻辑（Teambition、GitLab、Figma、钉钉）抽取为独立的 `packages/*`，无构建步骤，被 `apps/*` 通过 esbuild 直接引用源码内联打包。这样 webhook 和 yunqudev 共享同一份 API 客户端，避免重复维护。
2. **源码即产物**：packages 没有 `dist/`，`package.json` 的 `main` 直接指向 `src/index.ts`。apps 构建时 esbuild 从 `.ts` 源码开始打包，不做中间转译。
3. **确定性 CLI + AI 编排**：yunqudev 插件的核心设计是——所有「确定的操作」（拉任务、切分支、提交、提 MR）封装为 CLI scripts（退出码驱动），所有「需要判断的操作」（分析代码、写代码、决定 commit message）交给 AI。AI 通过 8 步状态机编排 CLI 调用。
4. **凭证双路径**：插件面向终端用户（OAuth 免登），webhook/oauth-server 面向服务器（手动配置 secrets.json 或环境变量）。两种路径独立，互不干扰。

---

## packages（API 客户端层）

### @yq-workflow/teambition

**它是什么**：Teambition Open API 的 TypeScript 客户端，封装任务查询、迭代管理、自定义字段、RTF 富文本渲染、测试用例等全部 API。

**解决什么问题**：yunqudev 插件和 webhook 服务都需要调用 Teambition API（一个拉任务详情，一个流转任务状态）。在 monorepo 合并前，两个项目各自维护了一份几乎相同的 API 客户端代码，改一个忘改另一个是常态。

**为什么需要独立包**：

- **消除重复**：一处实现，两处引用，API 升级只需改一个地方。
- **职责清晰**：API 客户端只关心「如何正确调用 Teambition API」，不关心上层业务逻辑。
- **可测试**：包内有独立的测试，确保 API 调用逻辑正确。
- **无构建步骤**：直接引用源码，esbuild 打包时内联到各 app，不产生额外的 `dist/` 维护负担。

**核心能力**：

| 功能 | 说明 |
|------|------|
| 任务查询 | `getTaskById` / `getTaskDetail`（含 RTF 富文本正文渲染） |
| 迭代管理 | `getTaskTfs` / `updateTaskTfs` / `searchSprint`（sprint → 分支名映射） |
| 自定义字段 | `updateTaskCustomfield`（更新缺陷原因等自定义字段） |
| RTF 渲染 | `getRtfRender` / `createRtfToken`（Teambition 富文本 → 可读文本） |
| 任务留痕 | `addTaskComment` / `addTaskTrace`（MR 创建后在任务上留评论） |
| 测试用例 | `getTestcases` / `getTestplans`（拉取测试计划，供 E2E 测试使用） |
| 用户 token | `getUserToken` / `saveUserToken`（读写 `~/.yq-workflow/user-token.json`） |

---

### @yq-workflow/gitlab

**它是什么**：GitLab Open API 的 TypeScript 客户端，封装 MR 创建/查询、讨论（discussion）管理、用户查询、合并成员列表等功能。

**解决什么问题**：与 teambition 包同理——yunqudev 插件（提 MR、查评审评论）和 webhook 服务（查 MR 详情发邮件通知）都需要 GitLab API。

**为什么需要独立包**：

- **消除重复** + **职责清晰** + **可测试**（同上）。
- **合并成员缓存**：`getMergeMembers` 带持久缓存（`mergeMembersCache.ts`），因为 GitLab 可合并成员列表变动不频繁，每次提 MR 都查一遍 API 太慢。缓存写入临时文件，带过期机制。

**核心能力**：

| 功能 | 说明 |
|------|------|
| MR 管理 | `createMergeRequest` / `getMergeRequest` / `getMergeRequestDetail` / `getMergeRequestCommits` |
| 讨论管理 | `getMergeRequestDiscussions`（拉评审评论）/ `resolveDiscussion`（解决议题）/ `createMergeRequestNote`（回复评论） |
| 用户查询 | `getUser`（用于查评审人邮箱，发邮件通知） |
| 合并成员 | `getMergeMembers`（列出有合并权限的成员，带持久缓存） |

**为什么 webhook 也依赖 gitlab**：webhook 的 review note 邮件通知功能需要查 MR 详情（标题、描述）和评审讨论内容，这要求调用 GitLab API。因此 webhook 同时依赖 teambition 和 gitlab 两个包。

---

### @yq-workflow/figma

**它是什么**：Figma Open API 客户端，将 Figma 节点树转换为 Markdown 文档。

**解决什么问题**：产品经理在 Figma 里画原型写需求，开发需要把这些需求「读」给 AI 看。Figma 原始数据是深度嵌套的 JSON 节点树，AI 无法直接理解。需要把节点树「翻译」成结构化的 Markdown 文档。

**为什么需要独立包**：

- **复用性**：Figma 文档提取逻辑较复杂（节点遍历、样式判断、图片获取、表格识别），独立成包方便测试和迭代。
- **两种文档模式**：
  - **EASY-DOCS 模式**（优先）：设计师在 Figma 中使用 `[EASY-DOCS]Heading`、`[EASY-DOCS]Paragraph` 命名的 INSTANCE 组件标注文档内容，提取器从 `componentProperties` 读取结构化内容。
  - **文档容器模式**（兜底）：当没有 EASY-DOCS 标注时，查找名为 `Markdown Content` 或 `需求描述` 的 FRAME，按内部 TEXT 节点的 `fontWeight`/`fontSize` 推断标题层级，识别 Auto Layout 表格，提取 IMAGE fill 图片。
- **依赖类型**：唯一有外部依赖的 package（`@figma/rest-api-spec`，仅类型，无运行时开销）。

**核心流程**：

```
Figma URL (fileKey + nodeId)
    │
    ▼
GET /v1/files/{fileKey}/nodes?ids={nodeId}&depth=10
    │
    ▼
节点树 document
    │
    ├──→ 1. EASY-DOCS 遍历（命中 [EASY-DOCS]* 组件 → DocBlock）
    │
    └──→ 2. 文档容器 FRAME（TEXT/IMAGE/Table → DocBlock）
              │
              ├──→ IMAGE: GET /v1/images/{fileKey} 批量获取图片 URL
              │
              ▼
         blocksToMarkdown() → Markdown 字符串
```

---

### @yq-workflow/dingtalk

**它是什么**：钉钉文档 API 客户端，将钉钉文档导出为 Markdown。

**解决什么问题**：部分需求文档写在钉钉文档里（而非 Figma）。钉钉文档 API 不支持直接获取 Markdown 内容，只提供异步导出机制——提交导出任务 → 轮询任务状态 → 下载导出文件。

**为什么需要独立包**：

- **异步流程封装**：三步导出流程（submit → query → download）有轮询、超时、重试逻辑，封装成高层函数 `exportDocToMarkdown` 供插件直接调用。
- **双 token 机制**：钉钉需要「用户 token（unionId）」+「企业 access_token」配合使用，`config.ts` 封装了两个 token 的获取逻辑。

**核心流程**：

```
钉钉文档 URL (dentryUuid)
    │
    ▼
获取 unionId（用户 token） + corpToken（企业 token）
    │
    ▼
POST /v2.0/doc/me/export/submit  ← 提交导出任务
    │
    ├──→ 有 downloadUrl？直接下载（缓存命中）
    │
    └──→ 无 → 轮询 GET /v2.0/doc/me/export/task/query（每秒一次，最多 10 次）
                  │
                  status === 'success' && downloadUrl
                  │
                  ▼
              GET {downloadUrl}  ← OSS 临时链接，无需鉴权
                  │
                  ▼
              Markdown 字符串
```

---

## apps（应用层）

### @yq-workflow/yunqudev（研发 agent 插件）

**它是什么**：opencode（AI 编程助手）的插件，将 Teambition 任务管理与 GitLab MR 流程自动化集成到 AI 编程会话中。开发者只需对 AI 说「开始任务 LTNQ-19995」，插件自动推进从拉任务到提 MR 的完整开发流程。

**解决什么问题**：传统开发流程中，开发者需要手动操作多个系统——去 Teambition 看任务、理解需求、手动切分支命名、写完代码手动组装 commit message、去 GitLab 建 MR、手动选评审人、最后回 Teambition 改状态。这些重复性操作消耗注意力，打断编码心流。

**核心设计——四层架构**：

```
┌─────────────────────────────────────────────────────┐
│  plugin.ts（opencode 宿主层）                        │
│  注册 18 个 yunqudev_* custom tools                  │
│  AI 通过调用 tools 驱动流程                          │
├─────────────────────────────────────────────────────┤
│  skills/（流程指引层）                               │
│  SKILL.md 定义 8 步状态机的执行规范                  │
│  告诉 AI 每一步该做什么、何时调用哪个 tool           │
├─────────────────────────────────────────────────────┤
│  scripts/（确定性 CLI 层）                           │
│  devFlow.ts 编排器 + 31 个原子操作脚本               │
│  所有「确定的操作」在这里，退出码驱动                │
├─────────────────────────────────────────────────────┤
│  utils/（工具函数层）                                │
│  progress 状态机、projectRoot 定位、rtfToMarkdown    │
│  各种纯函数，可独立测试                              │
└─────────────────────────────────────────────────────┘
```

**为什么这样分层**：

- **plugin.ts 是宿主适配层**：opencode 有自己的插件协议（注册 tools、处理参数、返回结果）。plugin.ts 负责适配这个协议，把 AI 的 tool 调用转发给底层 scripts 执行。如果未来支持其他 AI 宿主（如 Claude Code），只需新增一个宿主适配层。
- **skills 是流程知识层**：AI 本身不知道「开发流程是什么」。SKILL.md 用自然语言定义了 8 步状态机的执行规范——每一步的输入、输出、错误处理。AI 读取 skill 后就「知道」该怎么推进了。
- **scripts 是确定性执行层**：拉任务、切分支、提交、提 MR——这些操作的逻辑是确定的，不需要 AI 来「思考」。封装成 CLI 脚本，用退出码传递结果（0=成功，2=需要补充信息，10=配置未就绪），AI 只需判断退出码决定下一步。
- **utils 是可测试核心层**：状态机逻辑、配置检查、RTF 转换等纯函数，独立可测试，不依赖 opencode 运行时。

**8 步状态机**：

| 步骤 | 类型 | 说明 |
|------|------|------|
| 1. 获取任务详情 | auto | 配置门禁 → 拉 Teambition 任务 → 拉父任务/关联文档（Figma/钉钉）→ 生成 task.md |
| 2. 切换分支 | auto | sprint → 版本号映射 → 创建 `dev/fix-x.y.z-tb-id` 分支 |
| 3. 分析代码 | 智能 | AI 阅读代码库和 task.md，理解需求 |
| 4. 编码 | 智能 | AI 编写代码实现需求 |
| 5. 准备提交 | 智能 | AI 组装 commit message |
| 6. 提交代码 | auto | 组装规范 commit（subject 不带 emoji/ticket 前缀）→ git commit |
| 7. 选择评审人 | 智能 | 查询有合并权限的成员，AI 推荐或用户选择 |
| 8. 创建MR留痕 | auto | push → 创建 GitLab MR → Teambition 留痕（评论 + trace） |

- **auto 步骤**：tool 成功执行后自动标记 done。
- **智能步骤**：需要 AI 判断完成后手动调 `yunqudev_mark` 标记 done。
- 状态持久化在 `.yunqudev/{tb-id}/progress.json`，支持断点续推。

**18 个 custom tools**：

| 类别 | tools |
|------|-------|
| 流程编排 | `init` / `next` / `fetch` / `branch` / `commit` / `post` / `list_commits` / `mark` |
| 检查/查询 | `lint`（跑 Makefile lint）/ `merge_members`（查可合并成员） |
| 登录 | `login`（统一入口，platform 参数区分四平台） |
| 文档导出 | `figma_doc` / `dingtalk_doc` |
| E2E 测试 | `e2e` / `e2e_report` / `smoke` |
| MR 评审 | `review_threads`（拉评审评论）/ `reply_thread`（回复 + resolve） |

**为什么自动拉取 Figma/钉钉文档**：AI 理解需求的前提是有可读的需求文档。`fetch` 步骤在拉取 Teambition 任务后，自动扫描任务正文和父任务中的 Figma/钉钉链接，拉取并转换为 Markdown，供 AI 在「分析代码」步骤使用。

**分发机制**：源码仓库保留 `.ts`，`pnpm build` 生成 `dist/opencode/`，通过 `pnpm publish:plugin` rsync 推到独立插件仓库 `yunqudev-plugin.git`。用户通过 opencode 配置从插件仓库安装，不需要 clone 本仓库。

#### 使用详解

##### 安装

插件通过独立插件仓库 `yunqudev-plugin.git` 分发，有两种安装方式：

**自动安装（推荐）**——在 opencode 会话里粘贴下面这句话：

```
Fetch and follow instructions from http://yunqutech.gitlab.com/common/tools/yunqu-workflow/yunqudev-plugin/-/raw/main/INSTALL.md
```

opencode 会读取 INSTALL.md，自动写入 `opencode.json` 的 plugin 配置。完成后重启 opencode 即可。

**手动安装**——在 `~/.config/opencode/opencode.json`（全局）或项目根 `opencode.json`（项目级）配置：

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": [
    "yunqudev-plugin@git+http://yunqutech.gitlab.com/common/tools/yunqu-workflow/yunqudev-plugin.git"
  ]
}
```

> pin 特定版本：把 URL 末尾加 `#v3.18.1`（默认拉 main 最新）。

##### 首次登录

插件零配置——broker 地址与应用 ID 都已内置于脚本，用户无需手动写任何凭证文件。

安装后重启 opencode，在会话里说「登录 Teambition」/「登录 GitLab」/「登录 Figma」/「登录钉钉」，或直接开始任务（缺凭证时会自动引导）。插件打开浏览器完成 OAuth 授权，自动写入 `~/.yq-workflow/user-token.json`。

| 平台 | 工具调用 | 授权内容 |
|------|----------|----------|
| Teambition | `yunqudev_login(platform: teambition)` | SSO 登录，获取 userId |
| GitLab | `yunqudev_login(platform: gitlab)` | OAuth 授权，获取 access_token + refresh_token |
| Figma | `yunqudev_login(platform: figma)` | OAuth 授权（scope: file_content:read） |
| 钉钉 | `yunqudev_login(platform: dingtalk)` | OAuth 授权，获取 unionId |

每个平台登录一次永久有效，token 过期后插件自动刷新，用户无感知。

##### 完整使用流程

**第一步：开始任务**

在目标项目的 opencode 会话里，对 AI 说：

```
开始任务 LTNQ-19995
```

`LTNQ-19995` 是 Teambition 任务短编号，从 Teambition 任务 URL 或看板中获取。AI 收到后自动加载 `yunqudev` skill，初始化 8 步状态机，在 Todos 面板创建 8 条进度项。

**第二步：自动拉任务（auto）**

AI 调用 `yunqudev_fetch` 拉取 Teambition 任务详情，同时：
- 拉取父任务（如果当前任务是子任务）
- 扫描任务正文和父任务中的 Figma/钉钉文档链接，自动拉取并转换为 Markdown
- 生成 `.yunqudev/workflow/LTNQ-19995/task.md`（结构化需求文档）
- 生成 `.yunqudev/workflow/LTNQ-19995/task.json`（原始任务数据，含迭代、自定义字段等）

如果首次使用未登录，此步会返回 code=10，AI 自动引导你完成 OAuth 登录后重试。

**第三步：自动切分支（auto）**

AI 调用 `yunqudev_branch`，根据任务的迭代（sprint）自动映射到版本号，创建开发分支：

- 分支命名规范：`{type}-{version}-{tb-id}`（如 `dev-5.9.1-LTNQ-19995`）
- type 取值：`dev`（开发新功能）或 `fix`（修复缺陷），由任务类型自动判断
- version 来自迭代名称解析（如「5.9.1 迭代」→ `5.9.1`），可能含客制化后缀（如 `5.9.1-hzbank`）

**如果 sprintId 无法自动映射到版本号**（code=2）：AI 会把工具返回的候选分支列表展示给你，让你确认基于哪个 `release-x.y.z` 分支创建。这个决策不能由 AI 自动做，因为切错基准分支会导致合并冲突。

**第四步：AI 分析代码（智能）**

AI 阅读 `task.md` 理解需求，探索代码库，制定实现计划：
- **小改动**（修 bug、单文件改动）→ 直接列计划，进入编码
- **大改动**（多模块、新功能、架构调整）→ AI 先出设计文档（`.yunqudev/workflow/LTNQ-19995/design.md`），向你汇报方案，确认后再编码
- **缺陷任务** → AI 额外生成 `defect.md`（缺陷原因 + 修复方案，面向产品测试）

如果任务关联了 Figma 设计稿，AI 会一并读取 `figma-docs.md` 理解 UI 需求。

**第五步：AI 编码（智能）**

AI 按计划编写代码。大改动时会调用工程化技能辅助（TDD、系统化调试、子代理并行等）。

**关卡**：编码完成后，AI 会**暂停询问你**「是否提交？」
- 是 → 进入提交流程
- 否 → 继续编码（支持原子提交多次：编码一部分 → 提交 → 再编码 → 再提交）

**第六步：准备提交（智能）**

AI 组装 commit message 前先做检查：
1. **lint 检查**：调 `yunqudev_lint` 跑项目的 `make lint`（无 Makefile 或无 lint target 则跳过）。lint 失败 → 回到编码步修复，修完重跑。
2. **code review**：AI 派子代理做 code review（非交互），P0/P1 问题暂停等确认。
3. **git add**：暂存本次相关文件
4. **组装 commit message**：
   - subject 只写改动描述（如「产品授权页面优化」）——不带 emoji/type/ticket 前缀，这些由工具自动补全
   - body 面向开发者，描述 What（做了什么）而非 How（怎么做的），大改动按模块分组

**第七步：提交代码（auto）**

AI 调用 `yunqudev_commit`，工具自动组装规范 commit-msg 并提交：

```
✨ feature: LTNQ-19995 产品授权页面优化          ← 工具自动补前缀

## 数据源管理
- 新增 GaussDB 数据源类型，端口默认 8000
- 添加/编辑/查看复用 PostgresModal

## SQL 校验
- 数据源配置支持 SQL 校验规则
- 工单提交时触发 SQL 校验流程

Closes LTNQ-19995
```

**关卡**：提交完成后，AI 会**暂停询问你**「是否提 MR？」
- 是 → 进入选评审人
- 否 → 回到编码继续

**第八步：选择评审人（智能）**

AI 调用 `yunqudev_merge_members` 获取 GitLab 项目中有合并权限的成员列表，展示给你选择一位评审人。

**第九步：创建 MR + 留痕（auto）**

AI 调用 `yunqudev_post`，一键完成三件事：
1. **push 分支**到远程仓库
2. **创建 GitLab MR**：如果是多 commit 分支，AI 先调 `yunqudev_list_commits` 获取所有 commit，综合生成 MR 总纲（title + description），而非只取最后一条 commit
3. **回写 Teambition**：在任务上留评论（附 MR 链接）、更新缺陷原因（如果是缺陷任务）、改任务状态为阻塞

完成后流程结束，AI 向你汇报分支名、commit 列表、MR 链接。

##### MR 评审处理（流程完成后）

MR 创建后，评审人会在 GitLab 上留下 code review 评论。对 AI 说「处理评审」「解决 MR 评论」「处理 review」时，`review-mr` skill 接管：

1. 调 `yunqudev_review_threads` 拉取 MR 中所有未解决的评审议题
2. AI 分析每条评论的合理性（技术严谨，不盲从也不盲目反驳）
3. 需要修改的 → AI 编码修复 → 统一 commit + push
4. 调 `yunqudev_reply_thread` 逐条回复评审人 + resolve 议题
5. 不合理的评论 → AI 给出反驳理由，同样回复 + resolve

##### E2E 测试（开发中，暂不可用）

> **注意**：E2E 测试功能（`yunqudev_e2e` / `yunqudev_e2e_report` / `yunqudev_smoke` 工具及 `e2e-test` skill）正在开发中，当前版本暂不可用。相关代码已就位但尚未稳定，请勿在正式流程中依赖。

- **提交后**：编码完成提交后，AI 会询问是否进行 E2E 测试
- **独立使用**：随时对 AI 说「跑 e2e」「e2e 测试」「回归测试」
- `e2e-test` skill 加载后，通过 agent-browser 逐条执行测试步骤 + 截图 + 断言 + 生成 HTML 报告
- 冒烟测试：说「冒烟测试」，从 Teambition 测试计划拉取用例自动转执行

##### 断点续推

8 步状态持久化在 `.yunqudev/workflow/LTNQ-19995/progress.json`。如果 opencode 会话中断（关闭窗口、刷新页面等），重新对 AI 说「开始任务 LTNQ-19995」，AI 读取 progress.json 后从断点继续，已完成步骤不会重复执行。

##### 插件更新

对 AI 说「更新插件」「升级插件」，`yunqudev-update` skill 清缓存后重装最新版插件。

##### 运行时文件结构

每次任务执行后，项目根下会生成 `.yunqudev/workflow/<tb-id>/` 目录：

```
.yunqudev/workflow/LTNQ-19995/
├── progress.json          # 8 步状态机（单一真相源）
├── task.json              # Teambition 任务原始数据
├── task.md                # 结构化需求文档（AI 阅读）
├── design.md              # 设计文档（大改动时生成，可选）
├── defect.md              # 缺陷原因+修复方案（缺陷任务，可选）
├── branch.json            # 分支信息记录
├── figma-docs.md          # Figma 设计稿 Markdown（有关联时）
└── dingtalk-docs.md       # 钉钉文档 Markdown（有关联时）
```

---

### @yq-workflow/webhook（MR 联动服务）

**它是什么**：一个 Fastify HTTP 服务，接收 GitLab webhook 事件，自动联动 Teambition 状态和发送邮件通知。

**解决什么问题**：MR 合并后，开发者经常忘记回 Teambition 把任务状态改为「已合并/待测试」，导致看板信息滞后。同时，MR 可合并但迟迟没人合、或有评审评论但作者没收到通知，也是常见的协作痛点。

**三类事件处理**：

| 事件 | 触发条件 | 处理逻辑 |
|------|----------|----------|
| MR 合并 | `object_kind=merge_request` + `action=merge` + 有 `merge_commit_sha` | 解析 MR 标题中的 `LTNQ-XXXX` → 流转 Teambition 任务状态 → 留评论 |
| 可合并通知 | MR 变为 `can_be_merged` 状态 | debounce 2 分钟 → 查 MR 评审人邮箱 → 发邮件通知「MR 可合并」 |
| 评审评论通知 | MR 上有新 note/comment | debounce 2 分钟 → 查评论内容和作者 → 发邮件通知 MR 作者 |

**为什么需要幂等机制**：GitLab webhook 可能重复发送同一个事件（网络重试等）。`processedStore` 用 JSON 文件记录已处理的 `projectId:iid:mergeCommitSha` 组合，重复事件直接跳过。

**为什么需要 debounce**：可合并状态和评论事件可能在短时间内多次触发（如连续 push 多次 commit）。debounce 2 分钟，只在状态稳定后发一次通知，避免邮件轰炸。

**为什么依赖注入设计**：`buildServer(config, deps)` 的 `deps` 参数允许注入 mock 的 teambition、mailer、store 等，使 webhook 的每个处理逻辑都有完整的单元测试（18 个测试文件覆盖所有场景）。

---

### @yq-workflow/teambition-oauth-server（OAuth 服务）

**它是什么**：一个无状态 Fastify 服务，作为四平台 OAuth 的后端代理，替插件完成 token 兑换和刷新。

**解决什么问题**：OAuth 2.0 要求用 `client_secret` 换取 `access_token`。`client_secret` 是机密信息，不能暴露给终端用户。如果插件直接在用户机器上完成 OAuth，就必须把 `APP_SECRET` 写进插件代码——任何人都能从插件中提取出来。

**为什么需要独立服务**：

- **机密隔离**：`APP_SECRET` 只存在于服务器端，插件只持有非机密的 `APP_ID` 和 broker 地址。插件调用 broker 的 `/auth/*/exchange` 端点，broker 代为完成 token 兑换。
- **无状态设计**：不存储任何 token（token 存在用户本地的 `~/.yq-workflow/user-token.json`），服务重启不影响已登录用户。
- **四平台统一**：Teambition + GitLab + Figma + 钉钉的 OAuth 流程各不相同（回调地址、token 格式、刷新机制），统一在一个服务里封装，插件侧只需调统一接口。

**9 个端点**：

| 端点 | 功能 |
|------|------|
| `POST /auth/exchange` | Teambition SSO code → userId（登录用一次） |
| `GET /auth/appToken` | 获取 Teambition appToken（每次独立，不复用） |
| `POST /auth/gitlab/exchange` | GitLab code → access_token + refresh_token |
| `POST /auth/gitlab/refresh` | GitLab refresh_token → 新 access_token |
| `POST /auth/figma/exchange` | Figma code → access_token + refresh_token |
| `POST /auth/figma/refresh` | Figma refresh_token → 新 access_token |
| `POST /auth/dingtalk/exchange` | 钉钉 authCode → accessToken + refreshToken |
| `POST /auth/dingtalk/refresh` | 钉钉 refreshToken → 新 accessToken |
| `GET /auth/dingtalk/corpToken` | 获取钉钉企业 access_token（导出文档需要） |

**为什么插件用 OAuth 而非 API Token**：

- Teambition 的 API Token 是全局的，用同一个 token 操作不同用户的任务会有权限问题。OAuth 方式下每个用户用自己的身份授权，权限精确。
- GitLab/Figma/钉钉的 Personal Access Token 需要用户手动创建和配置，门槛高。OAuth 一次浏览器授权即可。

---

### @yq-workflow/e2e-platform（E2E 测试平台）

**它是什么**：一个完整的 Web 应用（前端 React 19 + 后端 Fastify + SQLite），用于管理 E2E 测试用例、测试套件和测试运行，通过 Midscene.js（AI 驱动的浏览器自动化）执行测试。

**解决什么问题**：传统的 E2E 测试要么是写死的 Playwright/Cypress 脚本（页面一改就挂），要么靠人工点点点。需要一个能管理测试用例、能从 Teambition 导入、能用 AI 驱动浏览器执行的平台。

**为什么需要独立 app**：

- **独立的完整产品**：有自己的前端、后端、数据库、测试执行引擎，复杂度足以独立成一个应用。
- **与 yunqudev 插件互补**：插件里的 `yunqudev_e2e` / `yunqudev_smoke` 工具是「在编程会话中快速跑 E2E」，而 e2e-platform 是「持久化管理 E2E 测试资产」——两者可以协作，也可以独立使用。

**四层架构**：

```
┌─────────────────────────────────────┐
│  React 19 前端（shadcn/ui + Tailwind）│
│  用例编辑 / 套件管理 / 运行查看       │
├─────────────────────────────────────┤
│  Fastify API（REST）                 │
│  cases / suites / runs / import      │
├─────────────────────────────────────┤
│  Midscene.js 执行引擎                │
│  AI 驱动 Puppeteer 浏览器执行测试步骤 │
├─────────────────────────────────────┤
│  SQLite 持久化（better-sqlite3）     │
│  cases / suites / runs / settings    │
└─────────────────────────────────────┘
```

**核心实体**：

| 实体 | 说明 |
|------|------|
| Case（测试用例） | 单个测试场景：名称、步骤描述、期望结果、优先级 |
| Suite（测试套件） | 用例集合，可批量执行 |
| Run（测试运行） | 一次执行记录：状态、截图、断言结果、耗时 |
| Settings | 平台配置（Midscene AI 模型 API Key 等） |

**为什么用 Midscene.js 而非 Playwright**：Midscene.js 让 AI 理解页面语义后自主操作，测试用例用自然语言描述步骤（如「点击登录按钮，输入用户名，验证跳转到首页」），页面 DOM 结构变化时 AI 能自适应，不需要像 Playwright 那样精确写 selector。

---

## 跨模块协作关系

### 模块依赖图

```
                    ┌──────────────┐
                    │  teambition  │ ◄───────────────────────┐
                    └──────┬───────┘                         │
                           │                                 │
              ┌────────────┼────────────┐                    │
              ▼            ▼            ▼                    │
         yunqudev      webhook    e2e-platform               │
              │            │                                 │
              │            │                                 │
              ▼            ▼                                 │
          ┌───────┐   ┌───────┐                              │
          │gitlab │   │gitlab │ ────────────────────────────┘
          └───┬───┘   └───────┘
              │
    ┌─────────┼─────────┐
    ▼                   ▼
 yunqudev           e2e-platform

 yunqudev 还依赖: figma, dingtalk
```

### 协作场景

**场景 1：日常开发（yunqudev + oauth-server + teambition + gitlab）**

1. 用户在 opencode 说「开始任务 LTNQ-19995」
2. yunqudev 插件首次使用 → 调 `yunqudev_login` → 浏览器打开 OAuth → oauth-server 完成 token 兑换 → 写入 `user-token.json`
3. 插件调 teambition API 拉任务详情 → 自动扫描 Figma/钉钉文档链接 → 调 figma/dingtalk 包拉取文档
4. AI 分析需求 → 编码 → 插件调 gitlab API 提 MR
5. MR 创建后，插件在 Teambition 任务上留评论 + trace

**场景 2：MR 合并联动（webhook + teambition + gitlab）**

1. MR 在 GitLab 被合并
2. GitLab 发送 webhook → webhook 服务收到事件
3. webhook 解析 MR 标题中的 `LTNQ-XXXX` → 调 teambition API 流转任务状态
4. 如果有评审评论 → webhook 调 gitlab API 查评论内容 → 发邮件通知

**场景 3：E2E 测试（e2e-platform + teambition）**

1. 从 Teambition 测试计划导入用例到 e2e-platform
2. 在平台前端创建测试套件、选择用例
3. 点击运行 → Midscene.js 驱动 Puppeteer 执行
4. 结果持久化到 SQLite，前端展示截图和断言

---

## 凭证体系

### 两条独立路径

| 路径 | 适用 | 机制 | 存储位置 |
|------|------|------|----------|
| OAuth 免登 | yunqudev 插件（终端用户） | 浏览器授权 → oauth-server 兑换 → 本地存储 | `~/.yq-workflow/user-token.json` |
| 手动配置 | webhook / oauth-server（服务器） | secrets.json 或环境变量 | `~/.yq-workflow/secrets.json` 或 `YQ_WORKFLOW_CONFIG` |

### OAuth 免登流程（以 Teambition 为例）

```
用户调 yunqudev_login
        │
        ▼
插件打开浏览器 → Teambition SSO 授权页
        │
        用户同意授权
        │
        ▼
浏览器回调 → 插件拿到 code
        │
        ▼
插件 POST /auth/exchange → oauth-server
        │                        │
        │                        ├── getAppToken(APP_ID, APP_SECRET)
        │                        └── exchangeUserId(appToken, code)
        │                                 │
        ▼                                 ▼
插件收到 userId ←─────────────────────── 返回
        │
        ▼
saveUserToken() → ~/.yq-workflow/user-token.json
```

token 过期后，插件自动调 oauth-server 的 refresh 端点刷新，用户无感知。

### 为什么两条路径不统一

- **安全模型不同**：插件运行在用户机器上，不能持有 `APP_SECRET`；服务运行在服务器上，可以安全持有。
- **运维需求不同**：webhook 需要一个固定的服务账号 token（`OPERATOR_ID`）来操作所有任务；插件需要每个用户用自己的身份操作。
- **环境不同**：服务器有环境变量/配置文件；用户机器只有 `~/.yq-workflow/` 目录。
