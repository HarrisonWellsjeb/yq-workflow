/**
 * yunqudev opencode 插件入口：注册 custom tools 包装 devFlow CLI，并暴露 skill。
 * tools 是跨宿主约定的接口（yunqudev_*），skill 始终调这些工具名。
 * plugin.ts 用 import.meta.url 定位同包 scripts 与 skills，scripts/skills 随插件分发。
 */
import { type Plugin, tool } from '@opencode-ai/plugin'
import { spawn, spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = join(__dirname, '..', '..')
const SCRIPTS = join(PKG_ROOT, 'scripts')
const SKILLS_DIR = join(PKG_ROOT, 'skills')

/** 版本更新提示（后台检查，空字符串=无更新或检查失败）。 */
let updateHint = ''

/** 后台异步检查插件版本；完成后写入 updateHint（不阻塞插件加载）。 */
function checkVersionAsync(): void {
  try {
    const res = spawnSync('node', [join(SCRIPTS, 'checkVersion.js')], {
      encoding: 'utf8',
      timeout: 8000,
    })
    updateHint = res.stdout?.trim() ?? ''
  } catch {
    updateHint = ''
  }
}

/** spawn scripts/ 下 CLI，返回 {stdout, stderr, code}。可选 stdin 写入子进程。 */
function run(
  script: string,
  args: string[],
  stdin?: string,
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    const child = spawn('node', [join(SCRIPTS, script), ...args])
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (d: string) => (stdout += d))
    child.stderr.on('data', (d: string) => (stderr += d))
    child.on('close', (code: number | null) =>
      resolve({ stdout: stdout.trim(), stderr: stderr.trim(), code: code ?? 1 }),
    )
    if (stdin !== undefined) {
      child.stdin.write(stdin)
      child.stdin.end()
    }
  })
}

/** 把 spawn 结果序列化为 tool 返回字符串。 */
function fmt(r: { stdout: string; stderr: string; code: number }): string {
  return JSON.stringify({ ok: r.code === 0, code: r.code, stdout: r.stdout, stderr: r.stderr })
}

export const YunqudevPlugin: Plugin = async () => {
  return {
    // 把插件包内的 skills/ 目录注册到 opencode skill 发现路径，
    // 让用户说「开始任务 <tb-id>」时 AI 能加载 yunqudev skill。
    config: async (config) => {
      const c = config as { skills?: { paths?: string[] } }
      c.skills = c.skills ?? {}
      c.skills.paths = c.skills.paths ?? []
      if (!c.skills.paths.includes(SKILLS_DIR)) {
        c.skills.paths.push(SKILLS_DIR)
      }
      // 后台检查插件版本（不阻塞，完成后 updateHint 可用）
      checkVersionAsync()
    },
    tool: {
      yunqudev_init: tool({
        description:
          '初始化开发流程状态机（progress.json，8 步全 pending）。用户开始任务时调用一次。',
        args: { tbId: tool.schema.string() },
        async execute(args) {
          const r = await run('devFlow.js', ['init', args.tbId])
          // 如果版本检查发现有更新，追加提示到输出
          if (updateHint) {
            const obj = JSON.parse(fmt(r))
            obj.updateHint = updateHint
            obj.stderr = (obj.stderr ? obj.stderr + '\n\n' : '') + updateHint
            return JSON.stringify(obj)
          }
          return fmt(r)
        },
      }),
      yunqudev_next: tool({
        description:
          '查询当前任务下一个未完成步骤。返回 {step:{name,auto,status}|null}。每次推进前调用。',
        args: { tbId: tool.schema.string() },
        async execute(args) {
          return fmt(await run('devFlow.js', ['next', args.tbId]))
        },
      }),
      yunqudev_fetch: tool({
        description:
          '拉取 Teambition 任务详情并生成 task.md。auto 步骤，成功自动标记「获取任务详情」done。缺凭证时 code=10。',
        args: { tbId: tool.schema.string() },
        async execute(args) {
          return fmt(await run('devFlow.js', ['fetch', args.tbId]))
        },
      }),
      yunqudev_branch: tool({
        description:
          '切换开发分支。auto 步骤，成功自动标记「切换分支」done。缺 sprintId 映射时 code=2，需提供 originBranch 重试。',
        args: {
          tbId: tool.schema.string(),
          originBranch: tool.schema.string().optional(),
        },
        async execute(args) {
          const a = ['branch', args.tbId]
          if (args.originBranch) a.push('--origin-branch', args.originBranch)
          return fmt(await run('devFlow.js', a))
        },
      }),
      yunqudev_commit: tool({
        description:
          '组装规范 commit 并提交（需先 git add 暂存）。auto 步骤，成功自动标记「提交代码」done。subject 不带 emoji/type/ticket 前缀。',
        args: {
          tbId: tool.schema.string(),
          subject: tool.schema.string(),
          body: tool.schema.string().optional(),
          footer: tool.schema.array(tool.schema.string()).optional(),
        },
        async execute(args) {
          const a = ['commit', args.tbId, '--subject', args.subject]
          if (args.body) a.push('--body', args.body)
          for (const f of args.footer ?? []) a.push('--footer', f)
          return fmt(await run('devFlow.js', a))
        },
      }),
      yunqudev_post: tool({
        description:
          'push + 创建 GitLab MR + teambition 留痕。auto 步骤，成功自动标记「创建MR留痕」done。需先选好评审人 assigneeId。多 commit 时建议先调 yunqudev_list_commits 获取所有 commit，生成综合性 mrTitle/mrDescription 后传入。',
        args: {
          tbId: tool.schema.string(),
          assigneeId: tool.schema.number(),
          mrTitle: tool.schema.string().optional(),
          mrDescription: tool.schema.string().optional(),
        },
        async execute(args) {
          const cmd = ['post', args.tbId, '--assignee-id', String(args.assigneeId)]
          if (args.mrTitle) cmd.push('--mr-title', args.mrTitle)
          if (args.mrDescription) cmd.push('--mr-description', args.mrDescription)
          return fmt(await run('devFlow.js', cmd))
        },
      }),
      yunqudev_list_commits: tool({
        description:
          '查询当前分支相对于目标分支的所有 commit（JSON 数组，含 subject/body）。用于多 commit 时生成 MR 总纲标题和描述。不创建 MR，仅查询。',
        args: {
          tbId: tool.schema.string(),
        },
        async execute(args) {
          return fmt(await run('devFlow.js', ['list-commits', args.tbId]))
        },
      }),
      yunqudev_mark: tool({
        description:
          '标记步骤状态。智能步骤（分析代码/编码/准备提交/选择评审人）完成后由 AI 调用标记 done。',
        args: {
          tbId: tool.schema.string(),
          step: tool.schema.string(),
          status: tool.schema.enum(['pending', 'doing', 'done', 'failed']),
        },
        async execute(args) {
          return fmt(await run('devFlow.js', ['mark', args.tbId, args.step, args.status]))
        },
      }),
      yunqudev_lint: tool({
        description:
          '提交前检查：若项目根 Makefile 含 lint target，跑 make lint；失败（code≠0）则阻断 commit。无 Makefile 或无 lint target 时静默跳过。',
        args: {},
        async execute() {
          return fmt(await run('runLint.js', []))
        },
      }),
      yunqudev_merge_members: tool({
        description:
          '获取当前 GitLab 项目有合并权限的成员列表（含 id/name/username），用于选择 MR 评审人。',
        args: {},
        async execute() {
          return fmt(await run('gitlabMergeMembers.js', []))
        },
      }),
      yunqudev_login: tool({
        description:
          '登录 Teambition（SSO）。检测到未登录（缺 user-token.json）时调用。会自动打开浏览器，用户完成登录后写入 user-token.json。',
        args: {},
        async execute() {
          return fmt(await run('devFlow.js', ['login']))
        },
      }),
      yunqudev_login_gitlab: tool({
        description:
          '登录 GitLab（OAuth）。检测到缺 gitlab token 时调用。会自动打开浏览器，用户完成授权后写入 user-token.json。',
        args: {},
        async execute() {
          return fmt(await run('devFlow.js', ['login-gitlab']))
        },
      }),
      yunqudev_login_figma: tool({
        description:
          '登录 Figma（OAuth）。检测到缺 figma token 时调用。会自动打开浏览器，用户完成授权后写入 user-token.json。',
        args: {},
        async execute() {
          return fmt(await run('devFlow.js', ['login-figma']))
        },
      }),
      yunqudev_figma_doc: tool({
        description:
          '导出 Figma 文档为 Markdown。传入 Figma URL（含 fileKey 和 node-id），返回完整 Markdown 内容。落盘由调用方负责。',
        args: {
          url: tool.schema.string(),
        },
        async execute(args) {
          return fmt(await run('devFlow.js', ['figma-doc', args.url]))
        },
      }),
      yunqudev_login_dingtalk: tool({
        description:
          '登录钉钉（OAuth）。检测到缺钉钉 token 时调用。会自动打开浏览器完成 OAuth，写入 user-token.json。',
        args: {},
        async execute() {
          return fmt(await run('devFlow.js', ['login-dingtalk']))
        },
      }),
      yunqudev_dingtalk_doc: tool({
        description:
          '导出钉钉文档为 Markdown。传入钉钉文档 URL 或 nodeId，返回完整 Markdown 内容。落盘由调用方负责。',
        args: {
          url: tool.schema.string(),
        },
        async execute(args) {
          return fmt(await run('devFlow.js', ['dingtalk-doc', args.url]))
        },
      }),
      yunqudev_e2e: tool({
        description:
          'E2E 测试：接收完整测试计划 JSON，内部用 agent-browser 逐条执行 + 截图 + 断言 + 生成 Linear 风格 HTML 报告并自动打开。',
        args: {
          plan: tool.schema.string(),
        },
        async execute(args) {
          return fmt(await run('e2eRun.js', ['--plan', args.plan]))
        },
      }),
      yunqudev_e2e_report: tool({
        description:
          'E2E 报告重新生成：读取已有 test-report 目录（test-data.json + 截图），重新生成 HTML 报告。用于调整报告样式或应用新功能时无需重跑测试。',
        args: {
          dir: tool.schema.string(),
          title: tool.schema.string().optional(),
          subtitle: tool.schema.string().optional(),
        },
        async execute(args) {
          const cmd = ['--dir', args.dir]
          if (args.title) cmd.push('--title', args.title)
          if (args.subtitle) cmd.push('--subtitle', args.subtitle)
          return fmt(await run('e2eReport.js', cmd))
        },
      }),
      yunqudev_review_threads: tool({
        description:
          '获取 MR 评审评论。拉取当前 MR 中所有未 resolved 的 code review threads（结构化 JSON），用于分析评审意见。返回 { ok, mr, threads[], total, unresolved }。',
        args: {
          tbId: tool.schema.string(),
        },
        async execute(args) {
          return fmt(await run('getMrThreads.js', ['--tb-id', args.tbId]))
        },
      }),
      yunqudev_reply_thread: tool({
        description:
          '回复 MR 评审评论。在指定 discussion thread 下发表评论，可选 resolve 该 thread，可选先 push 代码（修复场景）。resolve 默认 true，push 默认 false。',
        args: {
          tbId: tool.schema.string(),
          discussionId: tool.schema.string(),
          body: tool.schema.string(),
          resolve: tool.schema.boolean().optional(),
          push: tool.schema.boolean().optional(),
        },
        async execute(args) {
          const cmd = [
            '--tb-id',
            args.tbId,
            '--discussion-id',
            args.discussionId,
            '--body',
            args.body,
          ]
          if (args.resolve !== false) cmd.push('--resolve')
          if (args.push) cmd.push('--push')
          return fmt(await run('replyMrThread.js', cmd))
        },
      }),
      yunqudev_smoke: tool({
        description:
          '冒烟/回归测试：从 Teambition 测试计划拉取用例（Open API）→ 自动转 agent-browser 操作 → 执行 → 生成报告。需要 agent-browser 已安装。',
        args: {
          url: tool.schema.string(),
          baseUrl: tool.schema.string(),
          priority: tool.schema.string().optional(),
          module: tool.schema.string().optional(),
          cache: tool.schema.string().optional(),
        },
        async execute(args) {
          const cmd = ['--url', args.url, '--baseUrl', args.baseUrl]
          if (args.priority) cmd.push('--priority', args.priority)
          if (args.module) cmd.push('--module', args.module)
          if (args.cache) cmd.push('--cache', args.cache)
          return fmt(await run('smokeTest.js', cmd))
        },
      }),
    },
  }
}
