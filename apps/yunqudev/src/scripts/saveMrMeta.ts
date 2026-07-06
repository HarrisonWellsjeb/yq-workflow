#!/usr/bin/env node
// 把 createGitlabMR.js 输出的 MR JSON 落盘到 workflow/<ticket>/mr.json，
// 供 close skill 留痕（web_url/合并人/分支等）。ticket 从 MR 的 source_branch 解析。
// 用法：node createGitlabMR.js ... | node saveMrMeta.js
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseBranchName } from '../utils/parseBranchName'

const __dirname = dirname(fileURLToPath(import.meta.url))
const workflowRoot = resolve(__dirname, '..', 'workflow')

/** createGitlabMR 输出的 MR JSON 中需读取的字段。 */
interface MrJson {
  web_url?: string
  iid?: number
  source_branch: string
  target_branch?: string
  title?: string
  assignee?: {
    id?: number
    name?: string
    username?: string
  }
}

/** 落盘的 mr.json assignee 子对象。 */
interface AssigneeMeta {
  id?: number
  name?: string
  username?: string
}

/** 落盘的 mr.json 形态。 */
interface MrMeta {
  web_url?: string
  iid?: number
  source_branch?: string
  target_branch?: string
  title?: string
  assignee?: AssigneeMeta
}

// 1. 从 stdin 读 createGitlabMR.js 的 stdout JSON
let stdin = ''
try {
  stdin = readFileSync(0, 'utf8').trim()
} catch {
  console.error(
    '读取 stdin 失败：请把 createGitlabMR.js 的 stdout 通过管道传入（... | node saveMrMeta.js）',
  )
  process.exit(1)
}
if (!stdin) {
  console.error(
    'stdin 为空：请把 createGitlabMR.js 的 stdout 通过管道传入（... | node saveMrMeta.js）',
  )
  process.exit(1)
}

let mr: MrJson
try {
  mr = JSON.parse(stdin) as MrJson
} catch (err) {
  console.error(`解析 MR JSON 失败：${(err as Error).message}`)
  process.exit(1)
}

// 2. 从 source_branch 解析 ticket，定位 workflow/<ticket>/
const parsed = parseBranchName(mr.source_branch)
if (!parsed) {
  console.error(
    `source_branch "${mr.source_branch}" 不符合 {type}-{version}-{ticket} 规范，无法定位任务`,
  )
  process.exit(1)
}

/**
 * 过滤对象中值为 undefined 的键，返回仅含已定义字段的新对象。
 * @param obj 原始对象
 * @returns 仅含已定义字段的新对象
 */
const pick = <T extends Record<string, unknown>>(obj: T): T =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T

// 3. 组装要持久化的字段（assignee 可能不存在，逐项过滤 undefined）
const meta: MrMeta = pick({
  web_url: mr.web_url,
  iid: mr.iid,
  source_branch: mr.source_branch,
  target_branch: mr.target_branch,
  title: mr.title,
  assignee: mr.assignee
    ? pick({
        id: mr.assignee.id,
        name: mr.assignee.name,
        username: mr.assignee.username,
      })
    : undefined,
})

// 4. 落盘 workflow/<ticket>/mr.json
const metaPath = resolve(workflowRoot, parsed.ticket, 'mr.json')
writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8')
console.error(`已写入 MR 元信息：${metaPath}`)
console.log(JSON.stringify(meta))
