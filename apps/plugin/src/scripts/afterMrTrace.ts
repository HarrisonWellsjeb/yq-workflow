#!/usr/bin/env node
// createMr 成功后的留痕脚本（手动）：node afterMrTrace.js --tb-id <shortId>
// 动作（并发、各自独立）：评论 mr / 更新缺陷原因(仅缺陷，非缺陷自动跳过) / 改状态为阻塞。
// 失败可见 + 可重试：按动作把成败记入 traced.json，已成功的重跑时跳过（评论等非幂等动作不重发）；
// 任一未成功则不勾 progress.md，重跑本命令补做；每次执行明细 append 到 trace.log。
//
// 直接 import 三个留痕函数（而非 spawn 子进程）：共享 token 缓存、拿到完整 Error.message，
// 失败明细写进 trace.log 便于排查。
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sendTaskComment } from './addTaskComment'
import { writeDefectReason } from './updateDefectReason'
import { changeTaskStatus } from './updateTaskTfs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const workflowRoot = resolve(__dirname, '..', 'workflow')

const log = (msg: string): void => {
  process.stderr.write(`[afterMrTrace] ${msg}\n`)
}

/**
 * 解析命令行参数。booleans 中的 key 视为布尔开关（不带值，出现即 true）；其余为 --key value。
 * @param argv 命令行参数数组
 * @param booleans 布尔开关 key 列表
 * @returns 参数对象
 */
const parseArgs = (
  argv: string[],
  booleans: string[] = [],
): Record<string, string | boolean | undefined> => {
  const args: Record<string, string | boolean | undefined> = {}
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

interface TracedAction {
  ok?: boolean
  at?: string
  error?: string
  detail?: string
}
interface TracedFile {
  ticket?: string
  actions: Record<string, TracedAction>
}

// 1. 必填 --tb-id <shortId>（留痕目标任务）
const ticket = parseArgs(process.argv.slice(2))['tb-id'] as string | undefined
if (!ticket) {
  console.error('缺少必填参数：--tb-id <shortId>')
  console.error('用法: node afterMrTrace.js --tb-id <shortId>')
  console.error('示例: node afterMrTrace.js --tb-id LTNQ-19978')
  process.exit(1)
}
const taskDir = resolve(workflowRoot, ticket)
log(`按 --tb-id 留痕 ${ticket}`)

// 2. 校验 mr.json 已落盘（留痕前提：MR 已创建）
if (!existsSync(join(taskDir, 'mr.json'))) {
  log(`${ticket}/mr.json 不存在，请先 createMr 后再留痕`)
  process.exit(1)
}

// 3. 读已有 traced.json（按动作记录成败），用于跳过已成功的动作（评论等非幂等动作不重发）
const tracedFile = join(taskDir, 'traced.json')
const traceLogFile = join(taskDir, 'trace.log')
let traced: TracedFile = { actions: {} }
if (existsSync(tracedFile)) {
  try {
    traced = JSON.parse(readFileSync(tracedFile, 'utf8')) as TracedFile
  } catch {
    traced = { actions: {} }
  }
}
traced.actions = traced.actions || {}

// 三个留痕动作：key 用于成败记录与幂等跳过，run 为对应留痕函数（ticket 注入）
interface TraceAction {
  key: string
  name: string
  run: () => Promise<unknown>
}
const actions: TraceAction[] = [
  { key: 'comment', name: '评论 mr', run: () => sendTaskComment({ tbId: ticket, mr: true }) },
  { key: 'defectReason', name: '更新缺陷原因', run: () => writeDefectReason(ticket) },
  {
    key: 'status',
    name: '改状态为阻塞',
    run: () => changeTaskStatus({ tbId: ticket, status: '阻塞' }),
  },
]

// 只跑尚未成功的动作（已 ok 的跳过），全部已成功则整体跳过
const pending = actions.filter((a) => !traced.actions[a.key]?.ok)
if (pending.length === 0) {
  log(`${ticket} 全部留痕动作已成功，跳过`)
  process.exit(0)
}

log(`为 ${ticket} 留痕（${pending.map((a) => a.name).join(' / ')}），node ${process.version}`)

// 4. 并发执行待办动作，各自独立（allSettled，任一失败不中断其余；拿到完整 Error.message）
const results = await Promise.allSettled(pending.map((a) => a.run()))
const now = new Date().toISOString()
const lines: string[] = [`[${now}] node ${process.version}`]
pending.forEach((a, i) => {
  const r = results[i] as PromiseSettledResult<unknown>
  let ok = false
  let error: string | null = null
  let detail: string | null = null

  if (r.status === 'fulfilled') {
    ok = true
    // 非缺陷等「正常跳过」语义：writeDefectReason 返回 { skipped:true, reason }，视为成功
    const val = r.value as { skipped?: boolean; reason?: string } | undefined
    if (val && val.skipped) detail = val.reason || null
  } else {
    // 失败：取完整错误信息（这正是 spawn 方案丢失的诊断信息）
    error = r.reason instanceof Error ? r.reason.message : String(r.reason)
  }

  const verdict = ok ? (detail ? `跳过：${detail}` : 'OK') : `FAIL：${error}`
  log(
    `${a.name}: ${ok ? '成功' : '失败'}${detail ? `（跳过：${detail}）` : error ? `（${error}）` : ''}`,
  )
  traced.actions[a.key] = {
    ok,
    at: now,
    ...(error ? { error } : {}),
    ...(detail ? { detail } : {}),
  }
  lines.push(`  ${a.name} (${a.key}): ${verdict}`)
})

// 5. 落盘 traced.json（按动作成败）+ append trace.log（含完整失败明细，便于排查）
writeFileSync(
  tracedFile,
  JSON.stringify({ ticket, actions: traced.actions }, null, 2) + '\n',
  'utf8',
)
appendFileSync(traceLogFile, lines.join('\n') + '\n', 'utf8')

// 6. 仅当三个动作全部成功才勾 progress.md「提交MR + teambition留痕」，否则留待重跑补做
const allOk = actions.every((a) => traced.actions[a.key]?.ok)
if (allOk) {
  const progressPath = join(taskDir, 'progress.md')
  if (existsSync(progressPath)) {
    const md = readFileSync(progressPath, 'utf8')
    writeFileSync(
      progressPath,
      md.replace(/- \[ \] 提交MR \+ teambition留痕/, '- [x] 提交MR + teambition留痕'),
      'utf8',
    )
    log('已勾选 progress.md「提交MR + teambition留痕」')
  }
  log(`${ticket} 留痕完成`)
} else {
  log(`${ticket} 留痕未全部成功（详见 trace.log），progress.md 暂不勾选，重跑本命令补做`)
}
