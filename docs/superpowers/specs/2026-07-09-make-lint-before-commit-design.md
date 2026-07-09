# commit 前自动跑 make lint

**日期:** 2026-07-09
**状态:** 设计已确认,待实现

## 背景与动机

当前 yunqudev 流程的"提交代码"步骤(createCommit.js)直接执行 `git commit`,没有 lint 把关。
部分项目根有 Makefile 且定义了 `lint` target,希望在这些项目里,提交前自动跑 `make lint`,
lint 失败则阻断 commit,避免把未通过 lint 的代码提交上去。

## 方案

新建独立脚本 `runLint`,在"准备提交"步骤末尾、createCommit 之前调用。自动检测项目根
Makefile + lint target——有则跑 `make lint`,失败阻断。

### 文件结构

| 文件 | 责任 | 改动 |
|---|---|---|
| `apps/yunqudev/src/scripts/runLint.ts` | CLI 入口:薄封装,调 util,失败退出非 0 | 新建 |
| `apps/yunqudev/src/utils/runLint.ts` | 纯函数:检测逻辑 + 执行,返回结构化结果 | 新建 |
| `apps/yunqudev/src/utils/runLint.test.ts` | 单元测试 | 新建 |
| `apps/yunqudev/skills/yunqudev/SKILL.md` | "准备提交"步末尾加调用 lint | 改 |
| `apps/yunqudev/opencode/plugin.ts` | 注册 `yunqudev_lint` 工具 | 改 |

### 行为规则

**检测(三态):**

1. 项目根无 `Makefile` → 静默跳过,返回 `{ ran: false, reason: 'no-makefile' }`,退出 0
2. 有 `Makefile` 但无 `lint` target → 跳过,返回 `{ ran: false, reason: 'no-lint-target' }`,退出 0
3. 有 lint target → 跑 `make lint`

**lint target 检测方法:** `make -n lint`(dry-run,不实际执行,只检查 target 是否可解析)。
退出 0 = target 存在;非 0 = 不存在。比解析 Makefile 文本可靠(处理条件编译、include 等)。

**执行:**

- lint 退出 0(成功)→ 返回 `{ ran: true, passed: true }`,退出 0
- lint 退出非 0(失败)→ 返回 `{ ran: true, passed: false, code }`,**退出非 0 阻断**
- `make lint` 的 stdout/stderr 直接继承到终端(stdio: inherit),用户能看到完整 lint 输出

**cwd:** `resolveProjectRoot()`(项目根,即 `.git` 所在目录),与 createCommit 一致。

### 工具注册(plugin.ts)

```ts
yunqudev_lint: tool({
  description: '提交前检查:若项目根 Makefile 含 lint target,跑 make lint;失败(code≠0)则阻断 commit。无 Makefile 或无 lint target 时静默跳过。',
  args: {},
  async execute() {
    return fmt(await run('runLint.js', []))
  },
}),
```

### SKILL.md 改动

"准备提交(智能)"步骤,**最开头**先跑 lint,过了才继续 git add/code review:

现有(第 94 行附近):
```
`git diff` 理解改动 → 生成 commit message → `git add` 暂存 → code review → mark done
```

改为:
```
调 `yunqudev_lint`(项目无 Makefile/lint target 会自动跳过;有则跑 make lint,失败阻断,回到「编码」修复)→ `git diff` 理解改动 → 生成 commit message → `git add` 暂存 → code review → mark done
```

**lint 放最前的原因:** lint 不通过就不浪费精力做 git add / code review;失败直接回「编码」修,
修完重新进入「准备提交」时 lint 会重跑。

并在"错误处理"章节加一条:
- **yunqudev_lint 失败(code≠0)**:make lint 未通过 → 回到「编码」步修复 lint 错误,修完重新进入「准备提交」(lint 会重跑)。

### 纯函数 util 接口

```ts
export interface LintResult {
  ran: boolean
  passed?: boolean
  reason?: 'no-makefile' | 'no-lint-target'
  code?: number
}

/** 检测并按需执行 make lint。cwd = 项目根。 */
export function runLint(projectRoot: string): LintResult
```

- 纯函数(无副作用除 make 执行),`projectRoot` 由调用方传入(便于测试用 tmpdir)
- 不读 process.cwd(),由 script 层传入 `resolveProjectRoot()`

### 与现有流程的集成

调用时机在"准备提交"(智能步,AI 驱动)的**最开头**,在 git add / code review 之前。原因:
- lint 放最前,不通过就不浪费 git add / code review 的精力
- 放智能步(而非 createCommit 脚本内),AI 能根据 lint 输出引导用户修复(失败时 AI 回到编码步)
- lint 失败时 git add / createCommit 都不会执行,天然阻断
- createCommit 是 auto 步骤(确定性),把 lint 放那里会耦合两个职责

## 不做的事(YAGNI)

- **不支持自定义 lint 命令**(只认 `make lint`)。用户要自定义,自己在 Makefile 里写 lint target。
- **不自动修复 lint 错误**。失败就阻断,回编码步人工修。
- **不缓存 lint 结果**。每次提交都跑,保证新鲜。
- **不改 createCommit.js**。lint 在它之前的独立步骤,职责分离。

## 验证标准

1. 项目根无 Makefile → `yunqudev_lint` 返回 `ok:true`,stdout 含 `"ran":false,"reason":"no-makefile"`
2. 项目根有 Makefile 无 lint target → 返回 `ran:false,reason:"no-lint-target"`
3. 项目根有 Makefile 有 lint target 且 lint 通过 → 返回 `ran:true,passed:true`,退出 0
4. lint 失败 → 工具返回 `ok:false`,退出非 0,AI 引导回编码步
5. 单元测试覆盖三态检测 + 执行成功/失败
