/**
 * progress — 开发流程状态机(单一真相源)。
 *
 * 每个任务一份 workflow/<tbId>/progress.json,记录 8 个步骤的状态。
 * AI 经 yunqudev_next/mark 工具读写它同步状态(devFlow.js 在工具调用背后执行)。
 *
 * 纯函数工具,路径由调用方传入(不硬编码 PLUGIN_ROOT),便于测试。
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

export interface StepDef {
  /** 步骤名(task subject 去前缀部分) */
  name: string
  /** 是否由 devFlow 自动执行(auto 步骤) */
  auto: boolean
}

export type StepStatus = 'pending' | 'doing' | 'done' | 'failed'

export interface Step extends StepDef {
  status: StepStatus
}

export interface Progress {
  tbId: string
  branch: string
  steps: Step[]
}

/** 流程步骤定义:name=步骤名,auto=是否由 devFlow 自动执行(auto 步骤)。 */
export const STEPS_DEF: StepDef[] = [
  { name: '获取任务详情', auto: true },
  { name: '切换分支', auto: true },
  { name: '分析代码', auto: false },
  { name: '编码', auto: false },
  { name: '准备提交', auto: false },
  { name: '提交代码', auto: true },
  { name: '选择评审人', auto: false },
  { name: '创建MR留痕', auto: true },
]

/** 步骤状态枚举。 */
export const STATUS = {
  PENDING: 'pending',
  DOING: 'doing',
  DONE: 'done',
  FAILED: 'failed',
} as const

/** progress.json 的文件路径。 */
export function progressPath(workflowDir: string, tbId: string): string {
  return join(workflowDir, tbId, 'progress.json')
}

/** 初始化一份全 pending 的 progress.json(已存在则覆盖)。 */
export function initProgress(workflowDir: string, tbId: string): Progress {
  const progress: Progress = {
    tbId,
    branch: '',
    steps: STEPS_DEF.map((s) => ({ ...s, status: STATUS.PENDING })),
  }
  const p = progressPath(workflowDir, tbId)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, `${JSON.stringify(progress, null, 2)}\n`, 'utf8')
  return progress
}

/** 读取 progress.json;不存在或损坏返回 null。 */
export function readProgress(workflowDir: string, tbId: string): Progress | null {
  const p = progressPath(workflowDir, tbId)
  if (!existsSync(p)) return null
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as Progress
  } catch {
    return null
  }
}

/** 覆盖写 progress.json。 */
export function writeProgress(workflowDir: string, tbId: string, progress: Progress): void {
  const p = progressPath(workflowDir, tbId)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, `${JSON.stringify(progress, null, 2)}\n`, 'utf8')
}

/** 把指定步骤标记为某状态并持久化。步骤不存在则忽略。 */
export function markStep(
  workflowDir: string,
  tbId: string,
  name: string,
  status: StepStatus,
): Progress | null {
  const progress = readProgress(workflowDir, tbId)
  if (!progress) return null
  const step = progress.steps.find((s) => s.name === name)
  if (step) step.status = status
  writeProgress(workflowDir, tbId, progress)
  return progress
}

/** 记录当前分支名到 progress。 */
export function setBranch(workflowDir: string, tbId: string, branch: string): Progress | null {
  const progress = readProgress(workflowDir, tbId)
  if (!progress) return null
  progress.branch = branch
  writeProgress(workflowDir, tbId, progress)
  return progress
}

/** 找第一个未完成(非 done)的步骤;全部完成返回 null。 */
export function findNextActive(progress: Progress): Step | null {
  return progress.steps.find((s) => s.status !== STATUS.DONE) ?? null
}
