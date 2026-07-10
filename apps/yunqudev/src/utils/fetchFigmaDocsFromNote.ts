/**
 * 从 parent-task.json 读 note，正则提取 Figma 链接，拉文档并转 markdown，落盘 figma-docs.md。非阻断。
 * 任何环节失败只 console.error，不 throw。
 * @param taskDir 任务目录（.yunqudev/workflow/<tbId>/）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fetchFigmaDocs } from '@yq-workflow/figma'

interface ParentTaskWithNote {
  note?: string
}

/** Figma 链接正则：捕获 fileKey（第1组）和 nodeId（第2组，- 分隔）。 */
const FIGMA_LINK_RE =
  /https?:\/\/(?:www\.)?figma\.com\/design\/([^/?#\s]+)\/[^?#\s]*(?:[?&]node-id=([^&\s#]+))/g

/** 从文本中提取所有 Figma 链接的 {fileKey, nodeId} 对。 */
export function extractFigmaLinks(text: string): Array<{ fileKey: string; nodeId: string }> {
  const links: Array<{ fileKey: string; nodeId: string }> = []
  for (const match of text.matchAll(FIGMA_LINK_RE)) {
    const fileKey = match[1]
    const nodeIdRaw = match[2]
    if (fileKey && nodeIdRaw) {
      // URL 里的 nodeId 用 - 分隔（如 41-2），API 需要 : 格式（41:2）
      const nodeId = nodeIdRaw.replace(/-/g, ':')
      links.push({ fileKey, nodeId })
    }
  }
  return links
}

export async function fetchFigmaDocsFromNote(taskDir: string): Promise<void> {
  const parentPath = resolve(taskDir, 'parent-task.json')
  if (!existsSync(parentPath)) {
    console.error('[fetchFigmaDocsFromNote] parent-task.json 不存在，跳过')
    return
  }

  let parent: ParentTaskWithNote
  try {
    parent = JSON.parse(readFileSync(parentPath, 'utf8')) as ParentTaskWithNote
  } catch (err) {
    console.error(
      `[fetchFigmaDocsFromNote] parent-task.json 解析失败，跳过：${(err as Error).message}`,
    )
    return
  }
  const note = parent.note ?? ''
  if (!note) {
    console.error('[fetchFigmaDocsFromNote] 父任务 note 为空，跳过')
    return
  }

  const links = extractFigmaLinks(note)
  if (links.length === 0) {
    console.error('[fetchFigmaDocsFromNote] note 中无 Figma 链接，跳过')
    return
  }

  const parts: string[] = []
  for (const { fileKey, nodeId } of links) {
    try {
      const md = await fetchFigmaDocs(fileKey, nodeId)
      if (md) {
        parts.push(md.trimEnd())
        console.error(`[fetchFigmaDocsFromNote] 已拉取 figma 文档：${fileKey} ${nodeId}`)
      } else {
        console.error(`[fetchFigmaDocsFromNote] ${fileKey} ${nodeId} 无 EASY-DOCS 节点`)
      }
    } catch (err) {
      console.error(
        `[fetchFigmaDocsFromNote] 拉取 ${fileKey} ${nodeId} 失败（非阻断）：${(err as Error).message}`,
      )
    }
  }

  if (parts.length === 0) {
    console.error('[fetchFigmaDocsFromNote] 所有链接均未产出文档，不生成 figma-docs.md')
    return
  }

  const outPath = resolve(taskDir, 'figma-docs.md')
  writeFileSync(outPath, parts.join('\n\n---\n\n') + '\n', 'utf8')
  console.error(`[fetchFigmaDocsFromNote] 已写入：${outPath}`)
}
