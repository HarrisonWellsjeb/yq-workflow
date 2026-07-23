#!/usr/bin/env node
/**
 * devFlow — 开发流程编排器（确定性自动化 CLI）。
 *
 * 被 opencode plugin.ts 的 custom tools spawn 调用。子命令：
 *   init   <id>                          初始化 progress.json（已存在则保留）
 *   next   <id>                          输出首个未完成步 {step:{name,auto,status}|null}
 *   mark   <id> <step> <status>          标记步骤状态（pending/doing/done/failed）
 *   fetch  <id>                          配置门禁 → 拉任务 → 生成 task.md；成功标 done
 *   branch <id> [--origin-branch <v>]    切换分支；成功标 done + setBranch
 *   commit <id> --subject <s> [...]      组装并提交；成功标 done
 *   post   <id> --assignee-id <n>        push → MR → teambition 留痕；成功标 done
 *
 * 退出码：0 成功；2 branch 无 sprintId 映射；10 fetch 配置未就绪；1 其它错误。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveWorkflowRoot } from '../utils/projectRoot'
import {
  initProgress,
  readProgress,
  markStep,
  setBranch,
  findNextActive,
  STATUS,
} from '../utils/progress'
import { evaluateConfig, buildGuidance } from '../utils/checkConfig'
import { generateMd } from '../utils/genTbTaskMd'
import { fetchParentTask } from '../utils/fetchParentTask'
import { fetchFigmaDocsFromNote } from '../utils/fetchFigmaDocsFromNote'

const __dirname = dirname(fileURLToPath(import.meta.url))

const EXIT_OK = 0
const EXIT_NO_MAPPING = 2
const EXIT_CONFIG = 10
const EXIT_ERR = 1

interface ParsedArgs {
  positional: string[]
  flags: Record<string, string | string[] | boolean>
}

/** 解析 argv：非 -- token 收为位置参数；--key value / --flag / 可重复 --key。 */
function parseArgs(argv: string[], booleans: string[] = [], arrays: string[] = []): ParsedArgs {
  const positional: string[] = []
  const flags: Record<string, string | string[] | boolean> = {}
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!
    if (t.startsWith('--')) {
      const key = t.slice(2)
      if (booleans.includes(key)) flags[key] = true
      else if (arrays.includes(key)) {
        const cur = flags[key]
        const arr = Array.isArray(cur) ? cur : []
        arr.push(argv[++i]!)
        flags[key] = arr
      } else flags[key] = argv[++i]!
    } else {
      positional.push(t)
    }
  }
  return { positional, flags }
}

/** 以继承 stdio 运行 scripts/ 下脚本，返回其退出码。 */
function runScript(name: string, extra: string[]): number {
  const res = spawnSync('node', [join(__dirname, name), ...extra], { stdio: 'inherit' })
  return res.status ?? EXIT_ERR
}

/** 成功则 markStep done、失败则 markStep failed 并返回错误码。 */
function finalize(tbId: string, step: string, code: number): number {
  const wf = resolveWorkflowRoot()
  if (code === EXIT_OK) markStep(wf, tbId, step, STATUS.DONE)
  else markStep(wf, tbId, step, STATUS.FAILED)
  return code
}

/** init：初始化 progress.json（已存在则保留）。 */
async function initCmd(id: string): Promise<number> {
  const wf = resolveWorkflowRoot()
  if (!readProgress(wf, id)) {
    initProgress(wf, id)
  }
  console.log(JSON.stringify({ ok: true, path: join(wf, id, 'progress.json') }))
  return EXIT_OK
}

/** next：输出首个未完成步。 */
function nextCmd(id: string): number {
  const wf = resolveWorkflowRoot()
  const progress = readProgress(wf, id)
  if (!progress) {
    console.error(`[devFlow next] ${id} 的 progress.json 不存在，请先 init`)
    return EXIT_ERR
  }
  const active = findNextActive(progress)
  console.log(JSON.stringify({ step: active }))
  return EXIT_OK
}

/** mark：标记步骤状态。 */
function markCmd(id: string, step: string, status: string): number {
  const wf = resolveWorkflowRoot()
  if (!['pending', 'doing', 'done', 'failed'].includes(status)) {
    console.error(`[devFlow mark] 非法 status：${status}`)
    return EXIT_ERR
  }
  markStep(wf, id, step, status as (typeof STATUS)[keyof typeof STATUS])
  console.log(JSON.stringify({ ok: true }))
  return EXIT_OK
}

/**
 * 把 fetchFigmaDocsFromNote 的报告格式化为可读的多行文本。
 * 无链接、无错误时返回空串（不打扰用户）。
 * 有链接时即使全部成功也输出一行摘要；有错误时逐条列出。
 */
function formatFigmaReport(report: import('../utils/fetchFigmaDocsFromNote').FigmaFetchReport): string {
  if (report.links.length === 0) return ''
  const lines: string[] = ['\n[devFlow fetch] Figma 文档拉取报告：']
  const okCount = report.results.filter((r) => r.ok).length
  const failCount = report.results.length - okCount
  lines.push(`  链接数：${report.links.length}，成功：${okCount}，失败：${failCount}`)
  if (report.written && report.outPath) {
    lines.push(`  已生成：${report.outPath}`)
  }
  for (const r of report.results) {
    const loc = r.fileKey && r.nodeId ? `${r.fileKey} ${r.nodeId}` : r.rawUrl
    if (r.ok) {
      lines.push(`  ✓ ${loc}`)
    } else {
      const tag = r.errorKind ? `[${r.errorKind}]` : '[ERR]'
      lines.push(`  ✗ ${loc} ${tag} ${r.errorMessage ?? '未知错误'}`)
    }
  }
  // 有错误时追加醒目的处理建议
  const hasFail = failCount > 0
  if (hasFail) {
    const kinds = new Set(report.results.filter((r) => !r.ok).map((r) => r.errorKind))
    lines.push('  ── 上述 Figma 文档错误为非阻断，task.md 仍会生成；但缺失设计文档可能影响后续编码。')
    if (kinds.has('PARSE')) {
      lines.push('     • [PARSE] 链接格式错误：请检查父任务 note 中的 Figma 链接是否完整（需含 /design/<key>/ 和 ?node-id=N-N）。')
    }
    if (kinds.has('AUTH')) {
      lines.push('     • [AUTH] 鉴权失败：请在插件中执行 yunqudev_login_figma 重新授权。')
    }
    if (kinds.has('NOT_FOUND')) {
      lines.push('     • [NOT_FOUND] 文件/节点不存在：确认 fileKey/nodeId 正确且你有访问权限。')
    }
    if (kinds.has('NO_DOCS')) {
      lines.push('     • [NO_DOCS] 节点无 [EASY-DOCS] 文档块：让设计师在 Figma 节点上标注，或确认 node-id 指向文档根节点。')
    }
    if (kinds.has('NETWORK')) {
      lines.push('     • [NETWORK] 网络问题：检查能否访问 api.figma.com（VPN/代理）。')
    }
  }
  return lines.join('\n') + '\n'
}

/** fetch：配置门禁 → 拉任务 → 生成 task.md。 */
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
  // 拉父任务 → 检查 Figma 链接 → 拉设计文档（全量非阻断，但错误会显眼报告）
  try {
    await fetchParentTask(taskDir)
    const figmaReport = await fetchFigmaDocsFromNote(taskDir)
    const summary = formatFigmaReport(figmaReport)
    if (summary) process.stderr.write(summary)
  } catch (err) {
    process.stderr.write(
      `[devFlow fetch] 拉父任务/figma 文档失败（非阻断）：${(err as Error).message}\n`,
    )
  }
  try {
    await generateMd(id)
  } catch (err) {
    process.stderr.write(
      `[devFlow fetch] 生成 ${id} 的 task.md 失败（非阻断）：${(err as Error).message}\n`,
    )
  }
  return finalize(id, '获取任务详情', EXIT_OK)
}

/** branch：切换分支。 */
async function branchCmd(
  id: string,
  flags: Record<string, string | string[] | boolean>,
): Promise<number> {
  const args = ['--short-id', id]
  if (flags['origin-branch']) args.push('--origin-branch', String(flags['origin-branch']))
  if (flags['dry-run']) args.push('--dry-run')
  const br = runScript('createBranch.js', args)
  if (br === EXIT_NO_MAPPING) {
    process.stderr.write(
      '\n[devFlow branch] sprintId 无映射（退出码 2）。询问 originBranch 后带 --origin-branch 重跑。\n',
    )
    return finalize(id, '切换分支', EXIT_NO_MAPPING)
  }
  if (br !== EXIT_OK) return finalize(id, '切换分支', EXIT_ERR)
  // 成功：读 branch.json 记录分支名到 progress
  const wf = resolveWorkflowRoot()
  let branch = ''
  try {
    const meta = JSON.parse(readFileSync(join(wf, id, 'branch.json'), 'utf8')) as {
      branch?: string
    }
    branch = meta.branch ?? ''
  } catch {
    /* 忽略 */
  }
  if (branch) setBranch(wf, id, branch)
  return finalize(id, '切换分支', EXIT_OK)
}

/** commit：组装规范 commit-msg 并提交。 */
function commitCmd(id: string, flags: Record<string, string | string[] | boolean>): number {
  if (!flags.subject) {
    process.stderr.write(
      '用法: devFlow commit <id> --subject <简述> [--body <详细>] [--footer <页脚>]...\n',
    )
    return EXIT_ERR
  }
  const args = ['--subject', String(flags.subject), '--tb-id', id]
  if (flags.body) args.push('--body', String(flags.body))
  const rawFooter = flags.footer
  const footers: string[] = Array.isArray(rawFooter)
    ? rawFooter.map(String)
    : rawFooter
      ? [String(rawFooter)]
      : []
  for (const f of footers) args.push('--footer', f)
  if (flags['dry-run']) args.push('--dry-run')
  const code = runScript('createCommit.js', args)
  return finalize(id, '提交代码', code)
}

/** post：push → 创建 MR → teambition 留痕。支持 --mr-title/--mr-description 覆盖 MR 信息。 */
function postCmd(id: string, flags: Record<string, string | string[] | boolean>): number {
  if (!flags['assignee-id']) {
    process.stderr.write(
      '用法: devFlow post <id> --assignee-id <n> [--mr-title <t>] [--mr-description <d>]\n',
    )
    return EXIT_ERR
  }
  const mrArgs = ['--assignee-id', String(flags['assignee-id']), '--tb-id', id]
  if (typeof flags['mr-title'] === 'string') mrArgs.push('--title', flags['mr-title'])
  if (typeof flags['mr-description'] === 'string')
    mrArgs.push('--description', flags['mr-description'])
  if (flags['dry-run']) mrArgs.push('--dry-run')
  if (runScript('createMr.js', mrArgs) !== EXIT_OK) return finalize(id, '创建MR留痕', EXIT_ERR)
  const tr = runScript('afterMrTrace.js', ['--tb-id', id])
  if (tr !== EXIT_OK) process.stderr.write('[devFlow post] 留痕未全部完成，可重跑 post 补做。\n')
  return finalize(id, '创建MR留痕', EXIT_OK)
}

/** list-commits：输出 target..HEAD 之间所有 commit 的 JSON（供 AI 生成 MR 总纲）。 */
function listCommitsCmd(id: string): number {
  const code = runScript('createMr.js', ['--list-commits', '--tb-id', id])
  return code
}

/** 入口：分发子命令。 */
async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const sub = argv[0]
  const { positional, flags } = parseArgs(argv.slice(1), ['dry-run'], ['footer'])
  const id = positional[0]
  const NO_ID_SUBS = new Set(['login', 'login-gitlab', 'login-figma', 'login-dingtalk'])
  if (!sub || (!NO_ID_SUBS.has(sub) && !id)) {
    process.stderr.write(
      '用法: devFlow <init|next|mark|fetch|branch|commit|post|list-commits|login|login-gitlab|login-figma> <id> [...]\n' +
        '  init   <id>\n' +
        '  next   <id>\n' +
        '  mark   <id> <step> <pending|doing|done|failed>\n' +
        '  fetch  <id>\n' +
        '  branch <id> [--origin-branch <release-x.y.z>]\n' +
        '  commit <id> --subject <s> [--body <s>] [--footer <s>]...\n' +
        '  post   <id> --assignee-id <n> [--mr-title <t>] [--mr-description <d>]\n' +
        '  list-commits <id>\n' +
        '  login\n' +
        '  login-gitlab\n' +
        '  login-figma\n' +
        '  login-dingtalk\n',
    )
    process.exit(EXIT_ERR)
  }
  let code: number
  switch (sub) {
    case 'init':
      code = await initCmd(id)
      break
    case 'next':
      code = nextCmd(id)
      break
    case 'mark':
      code = markCmd(id, positional[1] ?? '', positional[2] ?? '')
      break
    case 'fetch':
      code = await fetchCmd(id)
      break
    case 'branch':
      code = await branchCmd(id, flags)
      break
    case 'commit':
      code = commitCmd(id, flags)
      break
    case 'post':
      code = postCmd(id, flags)
      break
    case 'list-commits':
      code = listCommitsCmd(id)
      break
    case 'login': {
      const loginScript = join(__dirname, 'login.js')
      if (!existsSync(loginScript)) {
        process.stderr.write(`[devFlow login] login.js 不存在：${loginScript}\n`)
        code = EXIT_ERR
      } else {
        const r = spawnSync('node', [loginScript], { stdio: 'inherit', env: process.env })
        code = r.status ?? EXIT_ERR
      }
      break
    }
    case 'login-gitlab': {
      const loginScript = join(__dirname, 'login-gitlab.js')
      if (!existsSync(loginScript)) {
        process.stderr.write(`[devFlow login-gitlab] login-gitlab.js 不存在：${loginScript}\n`)
        code = EXIT_ERR
      } else {
        const r = spawnSync('node', [loginScript], { stdio: 'inherit', env: process.env })
        code = r.status ?? EXIT_ERR
      }
      break
    }
    case 'login-figma': {
      const loginScript = join(__dirname, 'login-figma.js')
      if (!existsSync(loginScript)) {
        process.stderr.write(`[devFlow login-figma] login-figma.js 不存在：${loginScript}\n`)
        code = EXIT_ERR
      } else {
        const r = spawnSync('node', [loginScript], { stdio: 'inherit', env: process.env })
        code = r.status ?? EXIT_ERR
      }
      break
    }
    case 'login-dingtalk': {
      const loginScript = join(__dirname, 'login-dingtalk.js')
      if (!existsSync(loginScript)) {
        process.stderr.write(`[devFlow login-dingtalk] login-dingtalk.js 不存在：${loginScript}\n`)
        code = EXIT_ERR
      } else {
        const r = spawnSync('node', [loginScript], { stdio: 'inherit', env: process.env })
        code = r.status ?? EXIT_ERR
      }
      break
    }
    case 'dingtalk-doc': {
      const script = join(__dirname, 'dingtalkDoc.js')
      if (!existsSync(script)) {
        process.stderr.write(`[devFlow dingtalk-doc] dingtalkDoc.js 不存在：${script}\n`)
        code = EXIT_ERR
      } else {
        const r = spawnSync('node', [script, id, ...positional.slice(1)], {
          stdio: 'inherit',
          env: process.env,
        })
        code = r.status ?? EXIT_ERR
      }
      break
    }
    case 'figma-doc': {
      const script = join(__dirname, 'figmaDoc.js')
      if (!existsSync(script)) {
        process.stderr.write(`[devFlow figma-doc] figmaDoc.js 不存在：${script}\n`)
        code = EXIT_ERR
      } else {
        const r = spawnSync('node', [script, id], { stdio: 'inherit', env: process.env })
        code = r.status ?? EXIT_ERR
      }
      break
    }
    default:
      process.stderr.write(`未知子命令：${sub}\n`)
      code = EXIT_ERR
  }
  process.exit(code)
}

void main()
