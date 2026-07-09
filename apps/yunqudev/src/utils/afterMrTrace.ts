/**
 * MR 创建后的留痕逻辑（纯库，无 CLI 副作用）。
 * 三个动作（并发、各自独立）：评论 mr / 更新缺陷原因(仅缺陷) / 改状态为阻塞。
 * 失败可见 + 可重试：按动作把成败记入 traced.json，已成功的重跑时跳过。
 * 被 devFlow post 通过 spawn 调用（CLI 入口在 scripts/afterMrTrace.ts）。
 */
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { sendTaskComment } from './addTaskComment'
import { writeDefectReason } from './updateDefectReason'
import { changeTaskStatus } from './updateTaskTfs'
import { resolveWorkflowRoot } from './projectRoot'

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

interface TraceAction {
  key: string
  name: string
  run: () => Promise<unknown>
}

/**
 * 执行 MR 留痕（评论 + 缺陷原因 + 状态阻塞）。
 * 幂等：已成功的动作跳过；任一未成功不阻断其余。
 * @param ticket 任务短编号
 */
export async function traceAfterMr(ticket: string): Promise<void> {
  const workflowRoot = resolveWorkflowRoot()
  const taskDir = resolve(workflowRoot, ticket)
  const log = (msg: string): void => {
    process.stderr.write(`[afterMrTrace] ${msg}\n`)
  }

  log(`按 --tb-id 留痕 ${ticket}`)

  if (!existsSync(join(taskDir, 'mr.json'))) {
    log(`${ticket}/mr.json 不存在，请先 createMr 后再留痕`)
    process.exit(1)
  }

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

  // 从 mr.json 取 MR 信息构造流转说明（与 webhook 行为一致）
  const mr = JSON.parse(readFileSync(join(taskDir, 'mr.json'), 'utf8')) as {
    web_url?: string
    iid?: number
  }
  const mrIid = mr.iid ?? ''
  const tfsNote = mrIid ? `[MR#${mrIid}]已提交，任务自动流转` : 'MR 已提交，任务自动流转'

  const actions: TraceAction[] = [
    { key: 'comment', name: '评论 mr', run: () => sendTaskComment({ tbId: ticket, mr: true }) },
    { key: 'defectReason', name: '更新缺陷原因', run: () => writeDefectReason(ticket) },
    {
      key: 'status',
      name: '改状态为阻塞',
      run: () => changeTaskStatus({ tbId: ticket, status: '阻塞', note: tfsNote }),
    },
  ]

  const pending = actions.filter((a) => !traced.actions[a.key]?.ok)
  if (pending.length === 0) {
    log(`${ticket} 全部留痕动作已成功，跳过`)
    process.exit(0)
  }

  log(`为 ${ticket} 留痕（${pending.map((a) => a.name).join(' / ')}），node ${process.version}`)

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
      const val = r.value as { skipped?: boolean; reason?: string } | undefined
      if (val && val.skipped) detail = val.reason || null
    } else {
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

  writeFileSync(
    tracedFile,
    JSON.stringify({ ticket, actions: traced.actions }, null, 2) + '\n',
    'utf8',
  )
  appendFileSync(traceLogFile, lines.join('\n') + '\n', 'utf8')

  const allOk = actions.every((a) => traced.actions[a.key]?.ok)
  if (allOk) {
    log(`${ticket} 留痕完成`)
  } else {
    log(`${ticket} 留痕未全部成功（详见 trace.log），重跑本命令补做`)
  }
}
