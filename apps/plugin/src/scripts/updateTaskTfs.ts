import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { updateTaskTfsByName, listTaskTfs } from '@yq-workflow/teambition'

const __dirname = dirname(fileURLToPath(import.meta.url))

const USAGE =
  '用法: node updateTaskTfs.js --status <状态名> --tb-id <短编号> [--note <流转说明>]\n' +
  '      node updateTaskTfs.js --status <状态名> --task-id <长id>\n' +
  '      node updateTaskTfs.js --tb-id <短编号> --list   # 列出可用流程节点\n' +
  '示例: node updateTaskTfs.js --status 阻塞 --tb-id LTNQ-19995'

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

// 解析 taskId：优先 taskId 直传，否则从 workflow/<tb-id>/task.json 取；都不给则抛错
const resolveTaskId = async (
  taskIdArg: string | undefined,
  tbId: string | undefined,
): Promise<string> => {
  if (taskIdArg) return taskIdArg
  if (!tbId) throw new Error('必须提供 --tb-id 或 --task-id 之一')
  const taskId = (readWorkflowJson(tbId, 'task.json') as { taskId?: string }).taskId
  if (!taskId) throw new Error(`${tbId}/task.json 中缺少 taskId`)
  return taskId
}

interface ChangeTaskStatusOpts {
  status?: string
  tbId?: string
  taskId?: string
  note?: string
  list?: boolean
}

/**
 * 修改任务流转状态（核心函数，可被其他模块 import；失败抛错）。
 * list 模式仅查询可用流程节点（只读，不修改），非法状态名会被 listTaskTfs 拦截并在错误中提示可选项。
 *
 * @param opts 状态变更参数
 * @returns list 模式返回 { list:true, nodes }；否则返回 updateTaskTfsByName 结果
 */
export const changeTaskStatus = async (opts: ChangeTaskStatusOpts): Promise<unknown> => {
  const { status, tbId, taskId, note, list } = opts

  if (list) {
    const taskflowstatusId = await resolveTaskId(taskId, tbId)
    const nodes = await listTaskTfs(taskflowstatusId)
    return { list: true, nodes }
  }

  if (!status) throw new Error('缺少必填参数：--status')
  const taskflowstatusId = await resolveTaskId(taskId, tbId)
  return updateTaskTfsByName(taskflowstatusId, status, note)
}

// CLI 入口：解析参数 → 调核心函数；list 打印节点并 exit 0，成功打印 JSON，失败打印「错误：xxx」并 exit 1
const main = (argv: string[]): void => {
  const args = parseArgs(argv, ['list'])
  const opts: ChangeTaskStatusOpts = {
    status: args['status'] as string | undefined,
    tbId: args['tb-id'] as string | undefined,
    taskId: args['task-id'] as string | undefined,
    note: args['note'] as string | undefined,
    list: args.list === true,
  }

  // 必填校验：--status（list 模式除外）
  if (!opts.status && !opts.list) {
    console.error('缺少必填参数：--status')
    console.error(USAGE)
    process.exit(1)
  }

  console.error(`taskId : ${opts.taskId || `待从 ${opts.tbId}/task.json 解析`}`)

  changeTaskStatus(opts)
    .then((out: unknown) => {
      const result = out as {
        list?: boolean
        nodes?: Array<{ kind?: string; name?: string; id?: string }>
      }
      if (result.list) {
        console.error('可用流程节点（按工作流顺序）:')
        for (const n of result.nodes || []) {
          console.error(`  [${(n.kind || '').padEnd(6)}] ${n.name}  →  ${n.id}`)
        }
        process.exit(0)
      }
      console.error(`流转状态: ${opts.status}${opts.note ? `（${opts.note}）` : ''}`)
      console.log(JSON.stringify(out))
    })
    .catch((err: Error) => {
      console.error(`错误：${err.message}`)
      process.exit(1)
    })
}

// 仅作为主模块直接运行时才进 CLI（被 import 时不执行）
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2))
}
