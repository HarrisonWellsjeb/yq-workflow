import { parseTbIds } from './parseTbIds'
import { resolveTargetStatus } from '../service/resolveTargetStatus'
import type { StatusNames } from '../config'
import type { Logger } from '../util/log'

/** handleMerge 依赖的 teambition 接口子集（与 @yq-workflow/teambition 导出签名一致，便于注入 mock）。 */
export interface TeambitionApi {
  getTaskDetail: (shortIds: string | string[], operatorId?: string) => Promise<unknown>
  searchScenarioFieldConfig: (projectId: string, operatorId?: string) => Promise<unknown>
  listTaskTfs: (taskId: string, operatorId?: string) => Promise<Array<{ id: string; name: string }>>
  updateTaskTfs: (
    taskId: string,
    payload: {
      taskflowstatusId: string
      tfsName?: string
      tfsUpdateNote?: string
    },
    operatorId?: string,
  ) => Promise<unknown>
}

interface ExtractedTask {
  taskId: string
  sfcId: string | null
  projectId: string | null
  executorId: string | null
}

interface GitlabMergePayload {
  object_attributes?: { title?: string }
}

export interface MergeResult {
  total: number
  success: number
  failed: Array<{ tbId: string; reason: string }>
}

interface ProcessOneResult {
  tbId: string
  ok: boolean
  reason?: string
}

interface HandleMergeDeps {
  teambition: TeambitionApi
  statusNames: StatusNames
  tfsUpdateNote: string
  log?: Logger
}

/**
 * 从 getTaskDetail 原始返回中提取 taskId、sfcId、projectId、executorId。
 * 兼容 {result:[...]} 与裸数组两种形态；id/taskId 双兜底。
 */
export const extractTask = (raw: unknown): ExtractedTask | null => {
  let arr: unknown[] | null = null
  if (raw && typeof raw === 'object') {
    const r = raw as { result?: unknown[] }
    if (Array.isArray(r.result)) arr = r.result
    else if (Array.isArray(raw)) arr = raw
  }
  const t = (arr?.[0] ?? null) as Record<string, unknown> | null
  if (!t) return null
  const taskId = (t.taskId as string) || (t.id as string)
  if (!taskId) return null
  return {
    taskId,
    sfcId: (t.sfcId as string) ?? null,
    projectId: (t.projectId as string) ?? null,
    executorId: (t.executorId as string) ?? null,
  }
}

/**
 * 在场景字段配置列表里按 sfcId 反查 icon。
 * 兼容 {result:[...]} 与裸数组两种形态；_id/id 双兜底。
 */
export const resolveIcon = (sfcId: string, configs: unknown): string | null => {
  let list: unknown[] = []
  if (configs && typeof configs === 'object') {
    const r = configs as { result?: unknown[] }
    list = Array.isArray(r.result) ? r.result : Array.isArray(configs) ? (configs as unknown[]) : []
  }
  const hit = list.find((c) => {
    const item = c as { _id?: string; id?: string }
    return (item._id || item.id) === sfcId
  }) as { icon?: string } | undefined
  return hit ? (hit.icon ?? null) : null
}

/**
 * 在可用流程节点里按名称匹配 taskflowstatusId。
 */
export const resolveNodeId = (
  nodes: Array<{ id: string; name: string }>,
  name: string,
): string | null => {
  const hit = (nodes || []).find((n) => n.name === name)
  return hit ? hit.id : null
}

/**
 * 处理单个短编号：不带 operator 查任务 → 从 executorId 取操作人 → 反查类型 → 流转。
 * executorId 用于后续所有需要操作人身份的 API 调用。
 * 任何异常都被捕获，转为 failed 结果，不抛出。
 */
const processOne = async (
  tbId: string,
  tb: TeambitionApi,
  statusNames: StatusNames,
  note: string,
): Promise<ProcessOneResult> => {
  try {
    // 第一阶段：不带 operator 查任务详情
    const raw = await tb.getTaskDetail(tbId)
    const task = extractTask(raw)
    if (!task) return { tbId, ok: false, reason: '任务不存在或返回为空' }

    // 第二阶段：用 executorId 作为操作人执行后续调用
    const op = task.executorId ?? undefined

    const configs = await tb.searchScenarioFieldConfig(task.projectId as string, op)
    const icon = resolveIcon(task.sfcId as string, configs)
    const targetName = resolveTargetStatus(icon, statusNames)
    if (!targetName) {
      return { tbId, ok: false, reason: `未知任务类型 icon=${icon} sfcId=${task.sfcId}` }
    }

    const nodes = await tb.listTaskTfs(task.taskId, op)
    const nodeId = resolveNodeId(nodes, targetName)
    if (!nodeId) {
      const available = (nodes || []).map((n) => n.name).join('、')
      return { tbId, ok: false, reason: `状态「${targetName}」不在可用节点：${available}` }
    }

    await tb.updateTaskTfs(
      task.taskId,
      {
        taskflowstatusId: nodeId,
        tfsName: targetName,
        tfsUpdateNote: note,
      },
      op,
    )
    return { tbId, ok: true }
  } catch (e) {
    return { tbId, ok: false, reason: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * MR 合并事件主流程：解析标题编号 → 并行处理 → 汇总结果。
 * @param payload GitLab merge event payload
 * @param deps teambition 接口 + 状态名映射 + 流转说明 + 日志器
 */
export const handleMerge = async (
  payload: GitlabMergePayload,
  deps: HandleMergeDeps,
): Promise<MergeResult> => {
  const { teambition, statusNames, tfsUpdateNote, log } = deps
  const title = payload?.object_attributes?.title || ''
  const tbIds = parseTbIds(title)

  if (tbIds.length === 0) {
    log?.info?.('无可识别的 LTNQ 编号', { title })
    return { total: 0, success: 0, failed: [] }
  }

  log?.info?.('开始处理合并事件', { count: tbIds.length, tbIds })
  const results = await Promise.all(
    tbIds.map((id) => processOne(id, teambition, statusNames, tfsUpdateNote)),
  )

  const failed = results
    .filter((r) => !r.ok)
    .map(({ tbId, reason }) => ({ tbId, reason: reason ?? '' }))
  return {
    total: tbIds.length,
    success: results.filter((r) => r.ok).length,
    failed,
  }
}
