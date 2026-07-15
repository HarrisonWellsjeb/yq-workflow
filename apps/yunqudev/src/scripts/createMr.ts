#!/usr/bin/env node
// 一站式创建 gitlab MR：取分支元信息 → push → 从最新 commit 提取 title/description
// → 解析 project_id → 创建 MR → 落盘 mr.json。
// 把 mr 流程的确定逻辑全部下沉到此 CLI，调用方（mr skill）只需先用 gitlabMergeMembers
// 让用户选定 assignee-id，再调用本 CLI。title/description 默认取最新一条 commit（subject/body）。
// 用法: node createMr.js --assignee-id <n> --tb-id <shortId> [--title <t>] [--description <d>] [--no-push] [--dry-run]
//
// --list-commits 模式：不创建 MR，仅输出 target..HEAD 之间所有 commit 的 JSON（供 AI 生成 MR 总纲）。
// 用法: node createMr.js --list-commits --tb-id <shortId>
import { writeFileSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { resolveGitlabProjectId } from '../utils/getGitlabProjectId'
import { createMergeRequest, type CreateMergeRequestPayload } from '@yq-workflow/gitlab'
import { resolveWorkflowRoot } from '../utils/projectRoot'

const __dirname = dirname(fileURLToPath(import.meta.url))
const workflowRoot = resolveWorkflowRoot()

/** 解析后的命令行参数（布尔开关或字符串值）。 */
type Args = Record<string, string | boolean>

/** spawnSync 返回的 stdout 字符串（encoding 已指定 utf8）。 */
type SpawnResult = { status: number | null; stdout: string; stderr: string }

/**
 * 解析命令行参数。booleans 中的 key 视为布尔开关（不带值，出现即 true）；其余为 --key value。
 * @param argv process.argv 切片后的参数数组
 * @param booleans 视为布尔开关的 key 列表
 * @returns 键值映射对象（布尔开关为 true，其余为字符串）
 */
const parseArgs = (argv: string[], booleans: string[] = []): Args => {
  const args: Args = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2)
      if (booleans.includes(key)) {
        args[key] = true
      } else {
        args[key] = argv[i + 1]
        i++
      }
    }
  }
  return args
}

/**
 * 在调用方工作目录（开发仓库）执行 git，输出直接继承到终端。
 * @param args git 子命令参数数组
 * @returns spawnSync 结果（stdout/stderr 为 utf8 字符串）
 */
const git = (args: string[]): SpawnResult =>
  spawnSync('git', args, { encoding: 'utf8' }) as unknown as SpawnResult

/** 分支元信息（source/target/ticket）。 */
interface BranchMeta {
  branch: string
  targetBranch: string
  ticket: string
}

/**
 * 取指定任务的分支元信息（以 --tb-id 锚定，复用 getBranchMeta 读 branch.json）。
 * @param tbId 任务短编号
 * @returns 分支元信息对象
 */
const readBranchMeta = (tbId: string): BranchMeta => {
  const r = spawnSync('node', [join(__dirname, 'getBranchMeta.js'), '--tb-id', tbId], {
    encoding: 'utf8',
  })
  if (r.status !== 0) {
    console.error(`读取分支元信息失败：${r.stderr.trim()}`)
    process.exit(1)
  }
  return JSON.parse(r.stdout.trim())
}

/** 最新一条 commit 的 subject（首行）与 body（首行之后全文）。 */
interface CommitInfo {
  subject: string
  body: string
}

/**
 * 取最新一条 commit 的 subject（首行）与 body（首行之后全文）。
 * @returns 包含 subject 与 body 的对象
 */
const readLastCommit = (): CommitInfo => {
  const subject = git(['log', '-1', '--pretty=%s']).stdout.trim()
  const body = git(['log', '-1', '--pretty=%b']).stdout.trim()
  return { subject, body }
}

/**
 * 取 target..HEAD 之间所有 commit（每条含 subject 与 body），按时间正序（旧→新）。
 * @param targetBranch 目标分支（如 release/xxx）
 * @returns commit 列表（旧→新）
 */
const readAllCommits = (targetBranch: string): CommitInfo[] => {
  const range = `${targetBranch}..HEAD`
  const r = git(['log', '--reverse', '--pretty=format:---COMMIT---%n%s%n%b', range])
  if (r.status !== 0) {
    console.error(`git log ${range} 失败：${r.stderr.trim()}`)
    process.exit(1)
  }
  const raw = r.stdout
  const commits: CommitInfo[] = []
  const blocks = raw.split('---COMMIT---\n').filter(Boolean)
  for (const block of blocks) {
    const lines = block.split('\n')
    const subject = lines[0]?.trim() ?? ''
    const body = lines.slice(1).join('\n').trim()
    commits.push({ subject, body })
  }
  return commits
}

/**
 * 过滤对象中值为 undefined 的键，返回仅含已定义字段的新对象。
 * @param obj 待过滤对象
 * @returns 仅含已定义字段的新对象
 */
const pick = (obj: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined))

/** createMergeRequest 返回的 MR JSON（结构由 GitLab 决定，按需字段访问）。 */
type MrJson = Record<string, unknown> & {
  web_url?: string
  iid?: number
  source_branch?: string
  target_branch?: string
  title?: string
  assignee?: { id?: number; name?: string; username?: string }
}

/**
 * 把 createMergeRequest 返回的 MR JSON 落盘到 workflow/<ticket>/mr.json（供 mr 后自动留痕）。
 * 与 saveMrMeta 的字段保持一致。
 * @param mr createMergeRequest 返回的 MR 对象
 * @param ticket 任务编号（用于定位 workflow/<ticket>/ 目录）
 * @returns 实际写入的元信息对象
 */
const saveMrMeta = (mr: MrJson, ticket: string): Record<string, unknown> => {
  const meta = pick({
    web_url: mr.web_url,
    iid: mr.iid,
    source_branch: mr.source_branch,
    target_branch: mr.target_branch,
    title: mr.title,
    assignee: mr.assignee
      ? pick({ id: mr.assignee.id, name: mr.assignee.name, username: mr.assignee.username })
      : undefined,
  })
  const metaPath = resolve(workflowRoot, ticket, 'mr.json')
  writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8')
  console.error(`已写入 MR 元信息：${metaPath}`)
  return meta
}

const args = parseArgs(process.argv.slice(2), ['no-push', 'dry-run', 'list-commits'])

// 0. --list-commits 模式：输出所有 commit JSON，不创建 MR
if (args['list-commits'] === true) {
  if (!args['tb-id']) {
    console.error('缺少必填参数：--tb-id <shortId>')
    process.exit(1)
  }
  const meta = readBranchMeta(args['tb-id'] as string)
  const commits = readAllCommits(meta.targetBranch)
  console.log(JSON.stringify({ commits, count: commits.length }))
  process.exit(0)
}

// 1. 必填校验
if (!args['assignee-id']) {
  console.error('缺少必填参数：assignee-id（由 mr skill 经 gitlabMergeMembers + 用户选择后传入）')
  console.error(
    '用法: node createMr.js --assignee-id <n> --tb-id <shortId> [--title <t>] [--description <d>] [--no-push] [--dry-run]',
  )
  console.error('示例: node createMr.js --assignee-id 29 --tb-id LTNQ-19978')
  process.exit(1)
}
if (!args['tb-id']) {
  console.error('缺少必填参数：--tb-id <shortId>（任务短编号，全程以此锚定分支/MR/留痕）')
  console.error(
    '用法: node createMr.js --assignee-id <n> --tb-id <shortId> [--title <t>] [--description <d>] [--no-push] [--dry-run]',
  )
  console.error('示例: node createMr.js --assignee-id 29 --tb-id LTNQ-19978')
  process.exit(1)
}

// 2. assignee-id 转数字校验
const assigneeId = Number(args['assignee-id'])
if (!Number.isFinite(assigneeId)) {
  console.error(`--assignee-id 必须是数字：${args['assignee-id']}`)
  process.exit(1)
}

const noPush = args['no-push'] === true
const dryRun = args['dry-run'] === true

// 3. 分支元信息（source/target/ticket，以 --tb-id 从 branch.json 读取）
const meta = readBranchMeta(args['tb-id'] as string)
const sourceBranch = meta.branch
const targetBranch = meta.targetBranch

// 4. title/description：--title/--description 覆盖，否则取最新一条 commit（body 为空则不带 description）
const { subject, body } = readLastCommit()
const title = typeof args['title'] === 'string' ? args['title'] : subject
const description = typeof args['description'] === 'string' ? args['description'] : body

console.error(`source-branch : ${sourceBranch}`)
console.error(`target-branch : ${targetBranch}`)
console.error(`assignee-id   : ${assigneeId}`)
console.error(`title         : ${title}`)
if (description) console.error(`description   : ${description ? '(从 commit body)' : ''}`)
console.error(`push          : ${noPush ? '跳过（--no-push）' : '是'}`)

if (dryRun) {
  console.error('（--dry-run，未执行 push / 创建 MR / 落盘）')
  process.exit(0)
}

// 5. push（默认），把本地提交推到远程 source-branch
if (!noPush) {
  // -u 关联本地 sourceBranch 与远程分支，避免失手 git push 误推到主分支
  const r = spawnSync('git', ['push', '-u', 'origin', sourceBranch], { stdio: 'inherit' })
  if (r.status !== 0) {
    console.error(`git push 失败（git exit ${r.status}）`)
    process.exit(1)
  }
}

// 6. project_id 由 utils 从 origin 解析
const projectId = resolveGitlabProjectId()
console.error(`projectId     : ${projectId}`)

// 7. 组装 payload（description 仅在非空时带上）
const payload: CreateMergeRequestPayload = {
  source_branch: sourceBranch,
  target_branch: targetBranch,
  title,
  assignee_id: assigneeId,
}
if (description) {
  payload.description = description
}

// 8. 创建 MR，stdout 输出完整 MR JSON，过程信息走 stderr
console.error('创建 MR 中...')
const mr = (await createMergeRequest(projectId, payload)) as MrJson

// 9. 落盘 mr.json（供 mr 后自动留痕），stdout 仍输出完整 MR JSON 供调用方取用
saveMrMeta(mr, meta.ticket)
console.log(JSON.stringify(mr))
