#!/usr/bin/env node
// 拉取当前 MR 的所有评审 threads（过滤系统消息，默认只返回 unresolved）。
// 用法: node getMrThreads.js --tb-id <shortId> [--include-resolved]
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { getMergeRequestDiscussions } from '@yq-workflow/gitlab'
import { resolveGitlabProjectId } from '../utils/getGitlabProjectId'
import { resolveWorkflowRoot } from '../utils/projectRoot'
import { filterUnresolvedThreads } from '../utils/filterThreads'

type Args = Record<string, string | boolean>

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

const args = parseArgs(process.argv.slice(2), ['include-resolved'])

if (!args['tb-id']) {
  console.error('缺少必填参数：--tb-id <shortId>')
  console.error('用法: node getMrThreads.js --tb-id <shortId> [--include-resolved]')
  process.exit(1)
}

const tbId = args['tb-id'] as string
const includeResolved = args['include-resolved'] === true
const workflowRoot = resolveWorkflowRoot()
const mrPath = resolve(workflowRoot, tbId, 'mr.json')

if (!existsSync(mrPath)) {
  console.log(
    JSON.stringify({
      ok: false,
      code: 1,
      message: `未找到 MR 信息（${mrPath}），请先调 yunqudev_post 创建 MR`,
    }),
  )
  process.exit(0)
}

const mrMeta = JSON.parse(readFileSync(mrPath, 'utf8')) as {
  iid?: number
  web_url?: string
  title?: string
}

if (!mrMeta.iid) {
  console.log(JSON.stringify({ ok: false, code: 1, message: 'mr.json 缺少 iid 字段' }))
  process.exit(0)
}

const mrIid = mrMeta.iid
const projectId = resolveGitlabProjectId()

console.error(`projectId : ${projectId}`)
console.error(`mrIid    : ${mrIid}`)

try {
  const discussions = await getMergeRequestDiscussions(projectId, mrIid)
  const threads = filterUnresolvedThreads(discussions, includeResolved)
  const unresolved = threads.filter((t) => !t.resolved).length

  console.log(
    JSON.stringify({
      ok: true,
      mr: {
        iid: mrIid,
        web_url: mrMeta.web_url ?? '',
        title: mrMeta.title ?? '',
      },
      threads,
      total: threads.length,
      unresolved,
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
