#!/usr/bin/env node
// 根据传入的 subject/body 与 --tb-id 组装规范 commit-msg 并提交。
// 以 --tb-id 为锚：ticket 直接用 tb-id，type 从 workflow/<tb-id>/branch.json 读（不解析当前分支）；
// emoji/type 映射、TB-LINK footer 读取由本脚本完成（机械逻辑）；subject 与 body 由调用方（commit skill/模型）生成后传入。
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'

const __dirname = dirname(fileURLToPath(import.meta.url))
const workflowRoot = resolve(__dirname, '..', 'workflow')

/** branch.json 的形态。 */
interface BranchMeta {
  type: 'dev' | 'fix'
}

/** task.json 中用于 TB-LINK footer 的最小字段集。 */
interface TaskLinkData {
  link?: string
}

/** TYPE_MAP 表项。 */
interface TypeMapping {
  emoji: string
  commitType: string
}

/**
 * 解析命令行参数。booleans 中的 key 视为布尔开关（不带值，出现即 true）；
 * arrays 中的 key 视为数组（可多次出现，累加成数组）。
 * @param argv 原始 argv
 * @param booleans 视为布尔开关的 key 集合
 * @param arrays 视为数组的 key 集合
 * @returns 解析后的标志
 */
const parseArgs = (
  argv: string[],
  booleans: string[] = [],
  arrays: string[] = [],
): Record<string, string | boolean | string[]> => {
  const args: Record<string, string | boolean | string[]> = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i]!.startsWith('--')) {
      const key = argv[i]!.slice(2)
      if (booleans.includes(key)) {
        args[key] = true
      } else if (arrays.includes(key)) {
        const cur = args[key]
        const arr = Array.isArray(cur) ? (cur as string[]) : []
        arr.push(argv[i + 1]!)
        args[key] = arr
        i++
      } else {
        args[key] = argv[i + 1]!
        i++
      }
    }
  }
  return args
}

// 分支 type → emoji + commit-msg type
const TYPE_MAP: Record<'dev' | 'fix', TypeMapping> = {
  dev: { emoji: '✨', commitType: 'feature' },
  fix: { emoji: '🐛', commitType: 'fix' },
}

// 在调用方工作目录（开发仓库）执行 git，输出继承到终端
const git = (args: string[]): SpawnSyncReturns<Buffer> =>
  spawnSync('git', args, { stdio: 'inherit' })

const args = parseArgs(process.argv.slice(2), ['dry-run'], ['footer'])

// 1. 必填校验
if (!args['subject']) {
  console.error('缺少必填参数：subject（由 commit skill 根据 diff 生成）')
  console.error(
    '用法: node createCommit.js --subject <简述> --tb-id <shortId> [--body <详细描述>] [--footer <额外页脚>]... [--dry-run]',
  )
  console.error(
    '示例: node createCommit.js --subject "产品授权页面优化" --tb-id LTNQ-19978 --body "新增 SecretKeyModal..." --footer "REVIEWED-BY: 张三"',
  )
  process.exit(1)
}
if (!args['tb-id']) {
  console.error('缺少必填参数：--tb-id <shortId>（任务短编号，全程以此锚定 ticket/type/TB-LINK）')
  console.error(
    '用法: node createCommit.js --subject <简述> --tb-id <shortId> [--body <详细描述>] [--footer <额外页脚>]... [--dry-run]',
  )
  console.error('示例: node createCommit.js --subject "产品授权页面优化" --tb-id LTNQ-19978')
  process.exit(1)
}

const dryRun = args['dry-run'] === true
const ticket = args['tb-id'] as string

// 2. 以 --tb-id 锚定 type：从 branch.json 读（不解析当前分支）
const branchMetaPath = resolve(workflowRoot, ticket, 'branch.json')
if (!existsSync(branchMetaPath)) {
  console.error(
    `分支元信息不存在：${branchMetaPath}（请先走 /start + createBranch 落盘 branch.json）`,
  )
  process.exit(1)
}
const branchMeta = JSON.parse(readFileSync(branchMetaPath, 'utf8')) as BranchMeta
const mapping = TYPE_MAP[branchMeta.type]
if (!mapping) {
  console.error(`未知的分支 type：${branchMeta.type}（branch.json），TYPE_MAP 无此映射`)
  process.exit(1)
}

// 3. 合并 footer：外部传入的（--footer 可多次）+ 从 task.json 读 link 拼的 TB-LINK，缺失项跳过、其余按序合并
const rawFooter = args['footer']
const footers: string[] = [...(Array.isArray(rawFooter) ? rawFooter.map(String) : [])]
const taskPath = resolve(workflowRoot, ticket, 'task.json')
if (existsSync(taskPath)) {
  try {
    const task = JSON.parse(readFileSync(taskPath, 'utf8')) as TaskLinkData
    if (task.link) footers.push(`TB-LINK: ${task.link}`)
  } catch (err) {
    console.error(`读取 ${taskPath} 失败，footer 将不含 TB-LINK：${(err as Error).message}`)
  }
} else {
  console.error(`任务数据不存在：${taskPath}（footer 将不含 TB-LINK）`)
}
const footer = footers.join('\n')

// 4. 组装 commit-msg：首行 <emoji> <type>: <ticket> <subject>，body 与 footer 可选，各段间空行分隔
const subject = `${mapping.emoji} ${mapping.commitType}: ${ticket} ${args['subject']}`
const message = [subject, args['body'] ?? '', footer].filter(Boolean).join('\n\n')

console.error('=== commit-msg ===')
console.error(message)
console.error('==================')

if (dryRun) {
  console.error('（--dry-run，未执行 git 操作）')
  process.exit(0)
}

// 5. 校验已暂存改动（调用方负责 git add 选择性暂存本次任务相关文件，CLI 只提交已暂存内容、不 add）
const staged = spawnSync('git', ['diff', '--cached', '--name-only'], {
  encoding: 'utf8',
}).stdout.trim()
if (!staged) {
  console.error('没有已暂存的改动：请在调用本 CLI 前用 git add 暂存本次任务相关文件')
  console.error('本 CLI 只提交已暂存内容，不执行 git add')
  process.exit(1)
}
console.error('=== 本次提交（已暂存）===')
console.error(staged)
console.error('===========================')

// 6. git commit（只提交已暂存内容）
const run = (label: string, gitArgs: string[]): void => {
  const r = git(gitArgs)
  if (r.status !== 0) {
    console.error(`${label} 失败（git exit ${r.status}）`)
    process.exit(1)
  }
}
run('git commit', ['commit', '-m', message])

console.error('已提交')
