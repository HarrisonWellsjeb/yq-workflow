import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { addTaskComment } from '@yq-workflow/teambition'

const __dirname = dirname(fileURLToPath(import.meta.url))

// 单次 at 成员上限（Teambition 约束）
const MENTION_LIMIT = 30

const USAGE =
  '用法: node addTaskComment.js --tb-id <短编号> [--mr | --content <评论内容>] [--render-mode <格式>] [--file-tokens a,b] [--mention-user-ids a,b]\n' +
  '      node addTaskComment.js --content <评论内容> --task-id <长id>\n' +
  '示例: node addTaskComment.js --tb-id LTNQ-19995 --mr                       # mr 留痕：自动读 mr.json/branch.json 拼 mr 评论\n' +
  '      node addTaskComment.js --content "已修复" --tb-id LTNQ-19995          # 自定义评论\n' +
  '      node addTaskComment.js --content "x" --render-mode plain --tb-id LTNQ-19995   # 原文输出'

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

// 逗号分隔字符串 → 数组（trim + 去空），未传返回 undefined
const toArray = (v: string | boolean | undefined): string[] | undefined =>
  v === undefined
    ? undefined
    : String(v)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)

// 读取 workflow/<tb-id>/<name>.json，缺失抛错（由调用方决定是否 process.exit）
const readWorkflowJson = (tbId: string, name: string): Record<string, unknown> => {
  const file = resolve(__dirname, '..', 'workflow', tbId, name)
  if (!existsSync(file)) {
    throw new Error(`未找到 ${file}，请确认 ${tbId} 已通过对应步骤落盘`)
  }
  return JSON.parse(readFileSync(file, 'utf8'))
}

// mr 留痕评论样板（markdown）：MR、分支、合并人（合并人取 assignee.name，无则 username）
const buildMrContent = (tbId: string): string => {
  const mr = readWorkflowJson(tbId, 'mr.json') as {
    web_url: string
    assignee?: { name?: string; username?: string }
  }
  const branch = readWorkflowJson(tbId, 'branch.json') as { branch: string }
  const merger = mr.assignee?.name ?? mr.assignee?.username ?? ''
  return `**MR**: ${mr.web_url}\n**分支**： ${branch.branch}\n**合并人**： ${merger}`
}

interface SendTaskCommentOpts {
  taskId?: string
  tbId?: string
  mr?: boolean
  content?: string
  renderMode?: string
  fileTokens?: string[]
  mentionUserIds?: string[]
}

/**
 * 发表任务评论（核心函数，可被其他模块 import；失败抛错，调用方接住）。
 * @param opts 评论参数
 * @returns addTaskComment 接口返回
 */
export const sendTaskComment = async (opts: SendTaskCommentOpts): Promise<unknown> => {
  const { taskId: taskIdArg, tbId, mr, content, renderMode, fileTokens, mentionUserIds } = opts

  // 1. 确定 taskId：优先 taskId，否则从 workflow/<tb-id>/task.json 解析
  let taskId = taskIdArg
  if (!taskId) {
    if (!tbId) throw new Error('必须提供 --tb-id 或 --task-id 之一')
    taskId = (readWorkflowJson(tbId, 'task.json') as { taskId?: string }).taskId
    if (!taskId) throw new Error(`${tbId}/task.json 中缺少 taskId`)
  }

  // 2. 确定 content：mr 用固定留痕样板（需 tbId），否则取 content
  let finalContent: string
  if (mr) {
    if (!tbId) {
      throw new Error('--mr 需要从 workflow/<tb-id>/ 读取 mr.json 与 branch.json，必须提供 --tb-id')
    }
    finalContent = buildMrContent(tbId)
  } else {
    if (content === undefined) {
      throw new Error(
        '缺少评论内容：用 --mr 发送固定 mr 留痕评论，或用 --content <评论内容> 自定义',
      )
    }
    finalContent = content
  }

  // 3. mentionUserIds 上限校验
  if (mentionUserIds && mentionUserIds.length > MENTION_LIMIT) {
    throw new Error(
      `--mention-user-ids 超过单次上限 ${MENTION_LIMIT}（当前 ${mentionUserIds.length}）`,
    )
  }

  // 4. 评论（renderMode 默认 markdown；显式传入可覆盖，如 plain 回原文）
  const payload: {
    content: string
    renderMode: string
    fileTokens?: string[]
    mentionUserIds?: string[]
  } = {
    content: finalContent,
    renderMode: renderMode !== undefined ? renderMode : 'markdown',
  }
  if (fileTokens !== undefined) payload.fileTokens = fileTokens
  if (mentionUserIds !== undefined) payload.mentionUserIds = mentionUserIds

  return addTaskComment(taskId, payload)
}

// CLI 入口：解析参数 → 调核心函数；成功打印 JSON，失败打印「错误：xxx」并 exit 1
const main = (argv: string[]): void => {
  const args = parseArgs(argv, ['mr'])
  const opts: SendTaskCommentOpts = {
    taskId: args['task-id'] as string | undefined,
    tbId: args['tb-id'] as string | undefined,
    mr: args.mr === true,
    content: args['content'] as string | undefined,
    renderMode: args['render-mode'] as string | undefined,
    fileTokens: toArray(args['file-tokens']),
    mentionUserIds: toArray(args['mention-user-ids']),
  }
  console.error(`taskId : ${opts.taskId || `待从 ${opts.tbId}/task.json 解析`}`)
  if (opts.mr) console.error('评论内容：mr 留痕样板')
  console.error('发表评论中...')

  sendTaskComment(opts)
    .then((res) => console.log(JSON.stringify(res)))
    .catch((err: Error) => {
      console.error(`错误：${err.message}`)
      if (/必须提供 --tb-id 或 --task-id/.test(err.message)) console.error(USAGE)
      process.exit(1)
    })
}

// 仅作为主模块直接运行时才进 CLI（被 import 时不执行）
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2))
}
