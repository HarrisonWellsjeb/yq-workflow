#!/usr/bin/env node
/**
 * devFlow — 开发流程编排器（流程引擎，task-dispatch hook 的工具）。
 *
 * 被 hooks/task-dispatch.mjs 在 TaskCreated 时按步骤调用，执行确定性自动化。
 * Claude 不直接调用本脚本——所有调用经 task-dispatch hook（Claude 只建 task）。
 *
 * 子命令：
 *   fetch  <id>                          配置门禁 → 拉任务 → 生成 task.md
 *   branch <id> [--origin-branch <v>]    切换开发分支
 *   commit <id> --subject <s> [--body <s>] [--footer <s>]...   组装并提交（需先 git add）
 *   post   <id> --assignee-id <n>        push → 创建 MR → teambition 留痕
 *
 * 退出码（task-dispatch 把非0统一转 exit 2 阻断反馈给 Claude）：
 *   0   完成
 *   2   branch：sprintId 无版本映射，需 --origin-branch
 *   10  fetch：本地配置未就绪
 *   1   其它错误
 */
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { evaluateConfig, buildGuidance } from './checkConfig'
import { generateMd } from './genTbTaskMd'

const __dirname = dirname(fileURLToPath(import.meta.url))

// 语义化退出码
const EXIT_OK = 0
const EXIT_NO_MAPPING = 2 // branch：sprintId 无映射
const EXIT_CONFIG = 10 // fetch：本地配置未就绪
const EXIT_ERR = 1

/** 评估本地凭证就绪状态的返回形态。 */
interface ConfigResult {
  ready: boolean
  missing: Array<{ section: string; key: string; desc: string }>
}

/** parseArgs 的返回形态。 */
interface ParsedArgs {
  positional: string[]
  flags: Record<string, string | string[] | boolean>
}

/**
 * 解析 argv：非 -- token 收为位置参数；--key value / --flag（booleans）/ 可重复 --key（arrays）。
 * @param argv 原始 argv（已去掉 node/脚本名）
 * @param booleans 视为布尔开关的 key
 * @param arrays 视为可重复、收集成数组的 key
 * @returns 解析后的位置参数与标志
 */
function parseArgs(
  argv: string[],
  booleans: string[] = [],
  arrays: string[] = [],
): ParsedArgs {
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

/**
 * 以继承 stdio 运行 scripts/ 下脚本，返回其退出码。
 * @param name scripts 目录下的脚本文件名（含扩展名）
 * @param extra 透传给脚本的参数
 * @returns 子进程退出码（异常时为 EXIT_ERR）
 */
function runScript(name: string, extra: string[]): number {
  const res = spawnSync('node', [join(__dirname, name), ...extra], {
    stdio: 'inherit',
  })
  return res.status ?? EXIT_ERR
}

/**
 * fetch：配置门禁 → 拉任务 → 生成 task.md。配置未就绪返回退出码 10。
 * @param id 任务短编号
 * @returns 退出码
 */
async function fetch(id: string): Promise<number> {
  const config = evaluateConfig()
  if (!config.ready) {
    const g = buildGuidance(config)
    if (g) process.stderr.write(g + '\n')
    process.stderr.write(
      '\n[devFlow fetch] 本地配置未就绪（退出码 10）。补齐凭证/依赖后重跑。\n',
    )
    return EXIT_CONFIG
  }
  if (runScript('getTbTask.mjs', ['--short-ids', id, '--out']) !== EXIT_OK)
    return EXIT_ERR
  try {
    await generateMd(id)
  } catch (err) {
    process.stderr.write(
      `[devFlow fetch] 生成 ${id} 的 task.md 失败（非阻断）：${(err as Error).message}\n`,
    )
  }
  return EXIT_OK
}

/**
 * branch：切换开发分支。sprintId 无映射返回退出码 2。
 * @param id 任务短编号
 * @param flags 命令行标志
 * @returns 退出码
 */
function branch(id: string, flags: Record<string, string | string[] | boolean>): number {
  const args = ['--short-id', id]
  if (flags['origin-branch'])
    args.push('--origin-branch', String(flags['origin-branch']))
  if (flags['dry-run']) args.push('--dry-run')
  const br = runScript('createBranch.mjs', args)
  if (br === EXIT_NO_MAPPING) {
    process.stderr.write(
      '\n[devFlow branch] sprintId 无版本映射（退出码 2）。询问 originBranch（release-x.y.z）后带 --origin-branch 重跑。\n',
    )
    return EXIT_NO_MAPPING
  }
  return br === EXIT_OK ? EXIT_OK : EXIT_ERR
}

/**
 * commit：组装规范 commit-msg 并提交。需 skill 先 git add 暂存本次改动（CLI 不 add）。
 * @param id 任务短编号
 * @param flags 命令行标志
 * @returns 退出码
 */
function commit(id: string, flags: Record<string, string | string[] | boolean>): number {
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
  return runScript('createCommit.mjs', args)
}

/**
 * post：push → 创建 MR → teambition 留痕。留痕失败不阻断（MR 已创建，可重跑补做）。
 * @param id 任务短编号
 * @param flags 命令行标志
 * @returns 退出码
 */
function post(id: string, flags: Record<string, string | string[] | boolean>): number {
  if (!flags['assignee-id']) {
    process.stderr.write('用法: devFlow post <id> --assignee-id <n>\n')
    return EXIT_ERR
  }
  const mrArgs = ['--assignee-id', String(flags['assignee-id']), '--tb-id', id]
  if (flags['dry-run']) mrArgs.push('--dry-run')
  if (runScript('createMr.mjs', mrArgs) !== EXIT_OK) return EXIT_ERR
  const tr = runScript('afterMrTrace.mjs', ['--tb-id', id])
  if (tr !== EXIT_OK)
    process.stderr.write('[devFlow post] 留痕未全部完成，可重跑 post 补做。\n')
  return EXIT_OK
}

/** 入口：分发子命令。 */
async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const sub = argv[0]
  const { positional, flags } = parseArgs(argv.slice(1), ['dry-run'], ['footer'])
  const id = positional[0]
  if (!sub || !id) {
    process.stderr.write(
      '用法: devFlow <fetch|branch|commit|post> <id> [...]\n' +
        '  fetch  <id>\n' +
        '  branch <id> [--origin-branch <release-x.y.z>]\n' +
        '  commit <id> --subject <s> [--body <s>] [--footer <s>]...\n' +
        '  post   <id> --assignee-id <n>\n',
    )
    process.exit(EXIT_ERR)
  }
  let code: number
  switch (sub) {
    case 'fetch':
      code = await fetch(id)
      break
    case 'branch':
      code = branch(id, flags)
      break
    case 'commit':
      code = commit(id, flags)
      break
    case 'post':
      code = post(id, flags)
      break
    default:
      process.stderr.write(`未知子命令：${sub}\n`)
      code = EXIT_ERR
  }
  process.exit(code)
}

main()
