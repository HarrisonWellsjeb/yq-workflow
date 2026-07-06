import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDefectReason, getTaskNote, DEFECT_REASON_CFID } from '@yq-workflow/teambition'
import { parseRtfValueToken, articleHtmlToMarkdown } from '../utils/rtfToMarkdown.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const workflowRoot = resolve(__dirname, '..', 'workflow')

// 解析 --key value 形式的命令行参数
const parseArgs = (argv: string[]): Record<string, string | undefined> => {
  const args: Record<string, string | undefined> = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      args[argv[i].slice(2)] = argv[i + 1]
      i++
    }
  }
  return args
}

interface DownloadImage {
  localName: string
  downloadUrl: string
}

/**
 * 并发下载富文本图片到任务目录（图片直接落在 workflow/<id>/ 下，与 task/defect 文件同处，
 * 随任务文件夹一起清理）；OSS 签名地址用裸 fetch（非 open API 域，鉴权在 query string）。
 * 单张失败只 warn 不阻断——对应 markdown 已引用本地路径，缺失时读者可回看远程源。
 * @param dir 任务目录
 * @param images 图片列表
 */
const downloadImages = async (dir: string, images: DownloadImage[]): Promise<void> => {
  if (!images.length) return
  mkdirSync(dir, { recursive: true })
  await Promise.all(
    images.map(async (img) => {
      try {
        // render 偶尔返回内网端点签名地址，公开端点同桶同签名可用
        const url = img.downloadUrl.replace('-internal.aliyuncs.com', '.aliyuncs.com')
        const res = await fetch(url)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        writeFileSync(resolve(dir, img.localName), Buffer.from(await res.arrayBuffer()))
      } catch (err) {
        console.error(`下载图片失败 ${img.localName}：${(err as Error).message}`)
      }
    }),
  )
}

/**
 * 把任务的「任务描述」note 富文本渲染为 markdown 并下载内联图片。
 * note 的渲染形态与 customfield 不同：富文本 html 在 top-level entry.html（带 <style> 完整文档），
 * 图片下载地址在 entry.rtfValueToken.attachments（key 为图片 pathname，与 <img src> 命中）。
 * 任何环节失败返回 null，由调用方回退纯文本 task.note。
 * @param task 任务对象（含 taskId）
 * @param dir 任务目录（图片落地处）
 * @returns markdown，失败返回 null
 */
const renderNoteMarkdown = async (
  task: { taskId?: string; note?: string },
  dir: string,
): Promise<string | null> => {
  const entry = await getTaskNote(task.taskId!)
  if (!entry) return null
  // note 无 rtfValueToken.html：富文本 html 取 top-level；attachments 取 rtfValueToken（含图片签名地址）
  const articleHtml = entry.html || ''
  const attachments = parseRtfValueToken(entry.rtfValueToken)?.attachments ?? {}
  if (!articleHtml) return null
  const { markdown, images } = articleHtmlToMarkdown(articleHtml, attachments)
  if (images.length) await downloadImages(dir, images)
  return markdown
}

interface WorkflowTask {
  content?: string
  sfcName?: string
  note?: string
  taskId?: string
  customfields?: Array<{ cfId: string; type: string; value?: Array<{ metaString?: string }> }>
}

// 从已落盘的源数据 json 生成编码任务用的 md（最小化上下文）。
// bug 任务额外调 getRtfRender 把缺陷原因富文本解析为 markdown（含本地图片），写入 defect.md，md 中以链接引用。
// md 与 json 分工：json 是流程唯一真实源（含 id 供 commit/mr 等），md 是编码任务的精简输入。
export const generateMd = async (shortId: string): Promise<void> => {
  const taskDir = resolve(workflowRoot, shortId)
  const jsonPath = resolve(taskDir, 'task.json')
  if (!existsSync(jsonPath)) {
    throw new Error(`源数据不存在：${jsonPath}（请先获取任务）`)
  }
  const task = JSON.parse(readFileSync(jsonPath, 'utf8')) as WorkflowTask

  const lines: string[] = []
  lines.push(`# ${task.content ?? ''}`)
  lines.push(`> 类型：${task.sfcName ?? '未知'}`)
  lines.push('')
  lines.push('## 任务描述')

  // 任务描述优先走富文本渲染（还原 html 与内联图片）；失败回退纯文本 task.note
  let description = task.note ?? ''
  if (task.taskId) {
    try {
      const noteMd = await renderNoteMarkdown(task, taskDir)
      if (noteMd) description = noteMd
    } catch (err) {
      console.error(`渲染任务描述富文本失败，回退纯文本：${(err as Error).message}`)
    }
  }
  lines.push(description)
  lines.push('')

  // 缺陷原因和修复方案（仅 bug 类型任务，按 sfcName 判断）
  if (task.sfcName === '缺陷') {
    try {
      const entry = await getDefectReason(task.taskId!)

      // 1) 优先用渲染接口 rtfValueToken 的内联 html（带图字段含 attachments 新鲜签名地址）
      let articleHtml = ''
      let attachments: Record<string, unknown> = {}
      if (entry?.rtfValueToken) {
        const parsed = parseRtfValueToken(entry.rtfValueToken)
        if (parsed) {
          articleHtml = parsed.html
          attachments = parsed.attachments
        }
      }

      // 2) 次选：渲染接口的 styled html（纯文本字段只有这个；无 attachments，图片保留远程 src）
      if (!articleHtml && entry?.html) {
        articleHtml = entry.html
      }

      // 3) 兜底：渲染接口失败时，从 task.json 的 rtf customfield metaString 取文本
      //    （attachments 故意留空——落盘 metaString 里的签名地址多半已过期，图片回退为远程 src）
      if (!articleHtml) {
        const rtf = (task.customfields || []).find(
          (f) => f.cfId === DEFECT_REASON_CFID && f.type === 'rtf',
        )
        const meta = rtf?.value?.[0]?.metaString
        if (meta) {
          const parsed = parseRtfValueToken(meta)
          if (parsed) articleHtml = parsed.html
        }
      }

      if (articleHtml) {
        const { markdown, images } = articleHtmlToMarkdown(
          articleHtml,
          attachments as Record<string, string>,
        )
        if (images.length) await downloadImages(taskDir, images)
        writeFileSync(resolve(taskDir, 'defect.md'), markdown, 'utf8')
        lines.push('## 缺陷原因和修复方案')
        lines.push(`详见 [defect.md](./defect.md)`)
        lines.push('')
      } else {
        console.error('未取到缺陷原因富文本，md 将不含该章节')
      }
    } catch (err) {
      // 缺陷原因获取失败不阻断 md 生成，仅跳过该章节
      console.error(`获取缺陷原因失败，md 将不含该章节：${(err as Error).message}`)
    }
  }

  writeFileSync(resolve(taskDir, 'task.md'), lines.join('\n'), 'utf8')
  console.error(`已生成：${resolve(taskDir, 'task.md')}`)
}

// 作为 CLI 工具直接运行时
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2))
  if (!args['short-id']) {
    console.error('缺少必填参数：short-id')
    console.error('用法: node genTbTaskMd.js --short-id <id>')
    console.error('示例: node genTbTaskMd.js --short-id LTNQ-19995')
    process.exit(1)
  }
  try {
    await generateMd(args['short-id'])
  } catch (err) {
    console.error(`错误：${(err as Error).message}`)
    process.exit(1)
  }
}
