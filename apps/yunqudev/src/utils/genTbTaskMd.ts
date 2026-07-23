/**
 * 从已落盘的 task.json 生成编码任务用的 task.md（纯库，无 CLI 副作用）。
 * 被 devFlow 等编排器 import 调用。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { getDefectReason, getTaskNote, DEFECT_REASON_CFID } from '@yq-workflow/teambition'
import { parseRtfValueToken, articleHtmlToMarkdown } from './rtfToMarkdown.js'
import { resolveWorkflowRoot } from './projectRoot'

interface DownloadImage {
  localName: string
  downloadUrl: string
}

interface WorkflowTask {
  content?: string
  sfcName?: string
  note?: string
  taskId?: string
  customfields?: Array<{ cfId: string; type: string; value?: Array<{ metaString?: string }> }>
}

/**
 * 并发下载富文本图片到任务目录；单张失败只 warn 不阻断。
 * @param dir 任务目录
 * @param images 图片列表
 */
async function downloadImages(dir: string, images: DownloadImage[]): Promise<void> {
  if (!images.length) return
  mkdirSync(dir, { recursive: true })
  await Promise.all(
    images.map(async (img) => {
      try {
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
 * 任何环节失败返回 null，由调用方回退纯文本 task.note。
 * @param task 任务对象（含 taskId）
 * @param dir 任务目录（图片落地处）
 * @returns markdown，失败返回 null
 */
async function renderNoteMarkdown(
  task: { taskId?: string; note?: string },
  dir: string,
): Promise<string | null> {
  const entry = await getTaskNote(task.taskId!)
  if (!entry) return null
  const articleHtml = entry.html || ''
  const attachments = parseRtfValueToken(entry.rtfValueToken)?.attachments ?? {}
  if (!articleHtml) return null
  const { markdown, images } = articleHtmlToMarkdown(articleHtml, attachments)
  if (images.length) await downloadImages(dir, images)
  return markdown
}

/**
 * 把文本里的 Figma / 钉钉文档链接原地替换为内联引用（指向 docs.md）。
 * 链接出现的位置不变，只替换链接本身。
 */
function inlineDocLinks(text: string): string {
  return text
    .replace(
      /https?:\/\/(?:www\.)?figma\.com\/design\/[^?#\s]*[?&]node-id=[^&#)\s'"]+/g,
      '🎨 [Figma 设计文档](./docs.md)',
    )
    .replace(
      /https?:\/\/alidocs\.dingtalk\.com\/i\/nodes\/[A-Za-z0-9]+[^\s)'\"]*/g,
      '📄 [钉钉文档](./docs.md)',
    )
}

/**
 * 从 task.json 生成 task.md（编码任务的精简输入）。
 * bug 任务额外解析缺陷原因富文本写入 defect.md。
 * @param shortId 任务短编号
 */
export async function generateMd(shortId: string): Promise<void> {
  const workflowRoot = resolveWorkflowRoot()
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

  let description = task.note ?? ''
  if (task.taskId) {
    try {
      const noteMd = await renderNoteMarkdown(task, taskDir)
      if (noteMd) description = noteMd
    } catch (err) {
      console.error(`渲染任务描述富文本失败，回退纯文本：${(err as Error).message}`)
    }
  }
  // 如果 docs.md 存在，把 description 里的文档链接原地替换为内联引用
  if (existsSync(resolve(taskDir, 'docs.md'))) {
    description = inlineDocLinks(description)
  }
  lines.push(description)
  lines.push('')

  if (task.sfcName === '缺陷') {
    try {
      const entry = await getDefectReason(task.taskId!)

      let articleHtml = ''
      let attachments: Record<string, unknown> = {}
      if (entry?.rtfValueToken) {
        const parsed = parseRtfValueToken(entry.rtfValueToken)
        if (parsed) {
          articleHtml = parsed.html
          attachments = parsed.attachments
        }
      }

      if (!articleHtml && entry?.html) {
        articleHtml = entry.html
      }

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
      console.error(`获取缺陷原因失败，md 将不含该章节：${(err as Error).message}`)
    }
  }

  // 如果 parent-task.json 存在，在 task.md 末尾追加父任务引用
  if (existsSync(resolve(taskDir, 'parent-task.json'))) {
    lines.push('## 父任务')
    lines.push('')
    lines.push('详见 [parent-task.md](./parent-task.md)')
    lines.push('')
  }

  writeFileSync(resolve(taskDir, 'task.md'), lines.join('\n'), 'utf8')
  console.error(`已生成：${resolve(taskDir, 'task.md')}`)

  // 生成 parent-task.md（如果 parent-task.json 存在）
  const parentJsonPath = resolve(taskDir, 'parent-task.json')
  if (existsSync(parentJsonPath)) {
    try {
      const parent = JSON.parse(readFileSync(parentJsonPath, 'utf8')) as {
        content?: string
        note?: string
      }
      const parentLines: string[] = []
      parentLines.push(`# ${parent.content ?? '父任务'}`)
      parentLines.push('')
      if (parent.note) {
        const hasDocs = existsSync(resolve(taskDir, 'docs.md'))
        parentLines.push(hasDocs ? inlineDocLinks(parent.note) : parent.note)
      } else {
        parentLines.push('（父任务无描述）')
      }
      parentLines.push('')
      const parentMdPath = resolve(taskDir, 'parent-task.md')
      writeFileSync(parentMdPath, parentLines.join('\n'), 'utf8')
      console.error(`已生成：${parentMdPath}`)
    } catch (err) {
      console.error(`生成 parent-task.md 失败（非阻断）：${(err as Error).message}`)
    }
  }
}
