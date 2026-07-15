#!/usr/bin/env node
// 在指定 MR discussion thread 下回复评论，可选 resolve，可选先 push。
// 用法: node replyMrThread.js --tb-id <id> --discussion-id <did> --body <text> [--resolve] [--push]
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createMergeRequestNote, resolveDiscussion } from '@yq-workflow/gitlab'
import { resolveGitlabProjectId } from '../utils/getGitlabProjectId'
import { resolveWorkflowRoot } from '../utils/projectRoot'

type Args = Record<string, string | boolean>
type SpawnResult = { status: number | null; stdout: string; stderr: string }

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

const git = (a: string[]): SpawnResult =>
  spawnSync('git', a, { encoding: 'utf8' }) as unknown as SpawnResult

const args = parseArgs(process.argv.slice(2), ['resolve', 'push'])

if (!args['tb-id'] || !args['discussion-id'] || !args['body']) {
  console.error('缺少必填参数：--tb-id <id> --discussion-id <did> --body <text>')
  console.error('用法: node replyMrThread.js --tb-id <id> --discussion-id <did> --body <text> [--resolve] [--push]')
  process.exit(1)
}

const tbId = args['tb-id'] as string
const discussionId = args['discussion-id'] as string
const body = args['body'] as string
const shouldResolve = args['resolve'] === true
const shouldPush = args['push'] === true
const workflowRoot = resolveWorkflowRoot()
const mrPath = resolve(workflowRoot, tbId, 'mr.json')

if (!existsSync(mrPath)) {
  console.log(
    JSON.stringify({ ok: false, code: 1, message: `未找到 MR 信息（${mrPath}），请先调 yunqudev_post 创建 MR` }),
  )
  process.exit(0)
}

const mrMeta = JSON.parse(readFileSync(mrPath, 'utf8')) as { iid?: number }
if (!mrMeta.iid) {
  console.log(JSON.stringify({ ok: false, code: 1, message: 'mr.json 缺少 iid 字段' }))
  process.exit(0)
}

const mrIid = mrMeta.iid
const projectId = resolveGitlabProjectId()

// 可选 push：复用 createMr.ts 的 push 语句 git push -u origin <sourceBranch>
if (shouldPush) {
  const branchPath = resolve(workflowRoot, tbId, 'branch.json')
  if (!existsSync(branchPath)) {
    console.log(JSON.stringify({ ok: false, code: 1, message: `未找到 branch.json，无法 push` }))
    process.exit(0)
  }
  const branchMeta = JSON.parse(readFileSync(branchPath, 'utf8')) as { branch?: string }
  const sourceBranch = branchMeta.branch
  if (!sourceBranch) {
    console.log(JSON.stringify({ ok: false, code: 1, message: 'branch.json 缺少 branch 字段' }))
    process.exit(0)
  }
  console.error(`git push -u origin ${sourceBranch}`)
  const r = spawnSync('git', ['push', '-u', 'origin', sourceBranch], { stdio: 'inherit' })
  if (r.status !== 0) {
    console.log(JSON.stringify({ ok: false, code: 1, message: `git push 失败（exit ${r.status}）` }))
    process.exit(0)
  }
}

console.error(`projectId    : ${projectId}`)
console.error(`mrIid        : ${mrIid}`)
console.error(`discussionId : ${discussionId}`)
console.error(`body         : ${body.slice(0, 80)}${body.length > 80 ? '...' : ''}`)
console.error(`resolve      : ${shouldResolve}`)

try {
  const note = await createMergeRequestNote(projectId, mrIid, discussionId, body)
  console.error(`回复成功：note_id=${note.id}`)

  let resolved = false
  if (shouldResolve) {
    try {
      await resolveDiscussion(projectId, mrIid, discussionId, true)
      resolved = true
      console.error(`已 resolve discussion: ${discussionId}`)
    } catch (e) {
      console.error(`resolve 失败（评论已发出）：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  console.log(
    JSON.stringify({
      ok: true,
      discussion_id: discussionId,
      note_id: note.id,
      resolved,
      pushed: shouldPush,
    }),
  )
} catch (e) {
  console.log(
    JSON.stringify({
      ok: false,
      code: 1,
      message: e instanceof Error ? e.message : String(e),
    }),
  )
}
