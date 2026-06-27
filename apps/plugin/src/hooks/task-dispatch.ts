#!/usr/bin/env node
/**
 * task-dispatch — TaskCreated/TaskCompleted hook:进度文件 + task 双向驱动的流程引擎。
 *
 * TaskCreated:跑"当前首个未完成(active) 且 auto"的步骤(前导 auto:获取任务详情/切换分支)。
 * TaskCompleted:标该步 done,再链式跑新的 active auto 步。
 * 成功标 progress done、失败标 failed 并 exit 2 阻断反馈;智能 step 交给 Claude。
 *
 * 隔离:subject 必须以 yunqudev: 前缀,description 恒为 tb-id。
 */
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { markStep, setBranch, readProgress, findNextActive, STATUS } from '../utils/progress'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = join(__dirname, '..')
const WORKFLOW_DIR = join(PLUGIN_ROOT, 'workflow')
const DEVFLOW = join(PLUGIN_ROOT, 'scripts', 'devFlow.js')
const PREFIX = 'yunqudev:'

interface HookPayload {
  hook_event_name?: string
  task_subject?: string
  task_description?: string
}

// 1. 读 stdin
let raw = ''
try {
  raw = readFileSync(0, 'utf8')
} catch {
  process.exit(0)
}
let payload: HookPayload = {}
try {
  payload = JSON.parse(raw) as HookPayload
} catch {
  process.exit(0)
}

const event = payload.hook_event_name
const subject = payload.task_subject || ''
const tbId = (payload.task_description || '').trim()

// 2. 隔离:非本插件 task 不处理
if (!subject.startsWith(PREFIX)) process.exit(0)
const step = subject.slice(PREFIX.length)
if (!tbId) {
  process.stderr.write(`[task-dispatch] task "${subject}" 缺 tb-id(description 应填 tb-id)\n`)
  process.exit(2)
}

const stepFile = (name: string): string => join(WORKFLOW_DIR, tbId, name)

/** 读取并解析 JSON 文件,不存在/损坏返回 null。 */
function readJson(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

/** 去除 subject 开头误带的 commit 前缀(emoji + type: + ticket)。 */
function stripCommitPrefix(s: string): string {
  const m = String(s).match(/^[^\s]+\s+\w+:\s*[A-Z]+-\d+\s+(.+)$/)
  return m ? m[1] : s
}

/** 同步跑 devFlow 子命令,stdio 继承,返回退出码。 */
function runDevFlow(args: string[]): number {
  const res = spawnSync('node', [DEVFLOW, ...args], { stdio: 'inherit' })
  return res.status ?? 1
}

/** auto 步骤的路由分发:step → devFlow 子命令。返回退出码(0 成功)。 */
function dispatch(step: string): number {
  switch (step) {
    case '获取任务详情':
      return runDevFlow(['fetch', tbId])
    case '切换分支': {
      const args = ['branch', tbId]
      const ob = readJson(stepFile('origin-branch.json'))
      if (ob?.originBranch) args.push('--origin-branch', ob.originBranch as string)
      const code = runDevFlow(args)
      if (code === 0) {
        const meta = readJson(stepFile('branch.json'))
        if (meta?.branch) setBranch(WORKFLOW_DIR, tbId, meta.branch as string)
      }
      return code
    }
    case '提交代码': {
      const msg = readJson(stepFile('commit-msg.json'))
      if (!msg?.subject) {
        process.stderr.write(
          `[task-dispatch] 缺 workflow/${tbId}/commit-msg.json(或无 subject)。先完成"准备提交"写该文件。\n`,
        )
        return 1
      }
      const args = ['commit', tbId, '--subject', stripCommitPrefix(msg.subject as string)]
      if (msg.body) args.push('--body', msg.body as string)
      if (Array.isArray(msg.footer)) msg.footer.forEach((f: string) => args.push('--footer', f))
      return runDevFlow(args)
    }
    case '创建MR留痕': {
      const a = readJson(stepFile('assignee.json'))
      if (!a?.assigneeId) {
        process.stderr.write(
          `[task-dispatch] 缺 workflow/${tbId}/assignee.json(或无 assigneeId)。先完成"选择评审人"写该文件。\n`,
        )
        return 1
      }
      return runDevFlow(['post', tbId, '--assignee-id', String(a.assigneeId)])
    }
    default:
      return 0
  }
}

/** 流程推进唯一入口:取 progress 首个未完成(active) 步;若为 auto → 标 doing、dispatch、成功标 done / 失败标 failed 并 exit 2。 */
function runAutoIfActive(tbId: string): void {
  const progress = readProgress(WORKFLOW_DIR, tbId)
  if (!progress) return
  const active = findNextActive(progress)
  if (!active || !active.auto) return
  markStep(WORKFLOW_DIR, tbId, active.name, STATUS.DOING)
  const code = dispatch(active.name)
  if (code !== 0) {
    markStep(WORKFLOW_DIR, tbId, active.name, STATUS.FAILED)
    process.stderr.write(
      `[task-dispatch] 步骤"${active.name}"失败(exit ${code})。处理问题后重新推进该步骤重试。\n`,
    )
    process.exit(2)
  }
  markStep(WORKFLOW_DIR, tbId, active.name, STATUS.DONE)
}

if (event === 'TaskCreated') {
  runAutoIfActive(tbId)
  process.exit(0)
}

if (event === 'TaskCompleted') {
  markStep(WORKFLOW_DIR, tbId, step, STATUS.DONE)
  runAutoIfActive(tbId)
  process.exit(0)
}

process.exit(0)
