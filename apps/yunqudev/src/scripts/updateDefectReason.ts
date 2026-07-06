import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRtfToken, updateTaskCustomfield, DEFECT_REASON_CFID } from '@yq-workflow/teambition'

const __dirname = dirname(fileURLToPath(import.meta.url))

// 仅缺陷类型任务有此字段，按 sfcName 语义判断
const DEFECT_SFC_NAME = '缺陷'
const FIELD_TITLE = '缺陷原因和修复方案'

const USAGE =
  '用法: node updateDefectReason.js --tb-id <短编号>\n' +
  '示例: node updateDefectReason.js --tb-id LTNQ-19995\n' +
  '说明: 仅缺陷任务；读 workflow/<tb-id>/defect.md(markdown) 写回「缺陷原因和修复方案」customfield'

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

// 读取 workflow/<tb-id>/<name>.json，缺失抛错（由调用方决定是否 process.exit）
const readWorkflowJson = (tbId: string, name: string): Record<string, unknown> => {
  const file = resolve(__dirname, '..', 'workflow', tbId, name)
  if (!existsSync(file)) {
    throw new Error(`未找到 ${file}，请确认 ${tbId} 已通过对应步骤落盘`)
  }
  return JSON.parse(readFileSync(file, 'utf8'))
}

// 读 workflow/<tb-id>/defect.md（start「分析代码」阶段写入的 markdown），缺失/空抛错
const readDefectMarkdown = (tbId: string): string => {
  const defectFile = resolve(__dirname, '..', 'workflow', tbId, 'defect.md')
  if (!existsSync(defectFile)) {
    throw new Error(
      `未找到 ${defectFile}，请在 start「分析代码」阶段写入缺陷原因/修复方案（markdown）`,
    )
  }
  const markdown = readFileSync(defectFile, 'utf8').trim()
  if (!markdown) throw new Error(`${defectFile} 内容为空`)
  return markdown
}

interface WriteDefectResult {
  skipped: boolean
  reason?: string
  res?: unknown
}

/**
 * 更新「缺陷原因和修复方案」字段（核心函数，可被其他模块 import；失败抛错）。
 * 两步链路：markdown → rtfValueToken → 更新 customfield。仅缺陷任务有此字段，
 * 非缺陷任务返回 { skipped: true, reason }，调用方应视为成功跳过。
 *
 * @param tbId 任务短编号
 * @returns skipped:true 时附带 reason；skipped:false 时附带接口返回 res
 */
export const writeDefectReason = async (tbId: string): Promise<WriteDefectResult> => {
  if (!tbId) throw new Error('缺少必填参数：--tb-id')

  // 1. 仅缺陷任务：按 sfcName 判断，非缺陷返回跳过语义
  const task = readWorkflowJson(tbId, 'task.json') as { sfcName?: string; taskId?: string }
  if (task.sfcName !== DEFECT_SFC_NAME) {
    return {
      skipped: true,
      reason: `非缺陷任务（sfcName=${task.sfcName || '未知'}），无需更新缺陷原因字段，跳过`,
    }
  }

  const taskId = task.taskId
  if (!taskId) throw new Error(`${tbId}/task.json 中缺少 taskId`)

  // 2. markdown → rtfValueToken → 更新 customfield
  const markdown = readDefectMarkdown(tbId)

  const token = await createRtfToken(`task:${taskId}`, markdown)
  if (!token) throw new Error('未拿到 rtfValueToken')

  const res = await updateTaskCustomfield(taskId, DEFECT_REASON_CFID, [
    { title: FIELD_TITLE, metaString: token },
  ])
  return { skipped: false, res }
}

// CLI 入口：解析参数 → 调核心函数；跳过则 exit 0，成功打印 JSON，失败打印「错误：xxx」并 exit 1
const main = (argv: string[]): void => {
  const tbId = parseArgs(argv)['tb-id'] as string | undefined
  writeDefectReason(tbId!)
    .then((out) => {
      if (out.skipped) {
        console.error(out.reason)
        process.exit(0)
      }
      console.log(JSON.stringify(out.res))
    })
    .catch((err: Error) => {
      console.error(`错误：${err.message}`)
      if (/缺少必填参数：--tb-id/.test(err.message)) console.error(USAGE)
      process.exit(1)
    })
}

// 仅作为主模块直接运行时才进 CLI（被 import 时不执行）
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2))
}
