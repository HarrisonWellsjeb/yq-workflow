/**
 * 从 task.json 读 ancestorIds，拉直接父任务详情，落盘 parent-task.json。非阻断。
 * parent-task.md 的生成由 generateMd 负责（此时 docs.md 已落盘，可做链接替换）。
 * 任何环节失败只 console.error，不 throw。
 * @param taskDir 任务目录（.yunqudev/workflow/<tbId>/）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { getTaskById } from '@yq-workflow/teambition'

interface TaskWithAncestors {
  ancestorIds?: string[]
}

export async function fetchParentTask(taskDir: string): Promise<void> {
  const taskPath = resolve(taskDir, 'task.json')
  if (!existsSync(taskPath)) {
    console.error('[fetchParentTask] task.json 不存在，跳过')
    return
  }

  let task: TaskWithAncestors
  try {
    task = JSON.parse(readFileSync(taskPath, 'utf8')) as TaskWithAncestors
  } catch (err) {
    console.error(`[fetchParentTask] task.json 解析失败，跳过：${(err as Error).message}`)
    return
  }
  const ancestorIds = task.ancestorIds ?? []
  if (ancestorIds.length === 0) {
    console.error('[fetchParentTask] 无父任务（ancestorIds 为空），跳过')
    return
  }

  // 直接父任务 = ancestorIds 数组第一个
  const parentId = ancestorIds[0]!
  try {
    const res = (await getTaskById(parentId)) as { result?: Record<string, unknown> }
    const parentTask = res?.result
    if (!parentTask) {
      console.error(`[fetchParentTask] 父任务 ${parentId} 未命中，跳过`)
      return
    }
    const outPath = resolve(taskDir, 'parent-task.json')
    writeFileSync(outPath, JSON.stringify(parentTask, null, 2) + '\n', 'utf8')
    console.error(`[fetchParentTask] 已写入：${outPath}`)
  } catch (err) {
    console.error(
      `[fetchParentTask] 拉父任务 ${parentId} 失败（非阻断）：${(err as Error).message}`,
    )
  }
}
