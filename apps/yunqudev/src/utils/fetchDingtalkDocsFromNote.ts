/**
 * 从 parent-task.json 或 task.json 读 note，解析钉钉文档链接，导出为 markdown，落盘 dingtalk-docs.md。
 * 非阻断：任何环节失败都不 throw，通过返回的 report 汇总错误。
 * @param taskDir 任务目录（.yunqudev/workflow/<tbId>/）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { exportDocToMarkdown } from '@yq-workflow/dingtalk'

interface TaskWithNote {
  note?: string
}

/** 钉钉文档链接正则：alidocs.dingtalk.com/i/nodes/{nodeId} */
const DINGTALK_LINK_RE = /https?:\/\/alidocs\.dingtalk\.com\/i\/nodes\/([A-Za-z0-9]+)/g

/** 单个钉钉链接解析结果。 */
export interface ParsedDingtalkLink {
  rawUrl: string
  nodeId: string
}

/** 整体执行报告。 */
export interface DingtalkFetchReport {
  links: ParsedDingtalkLink[]
  results: Array<{
    rawUrl: string
    nodeId: string
    ok: boolean
    markdown?: string
    errorMessage?: string
  }>
  written: boolean
  outPath?: string
}

/** 从文本中提取所有钉钉文档链接（去重）。 */
export function findDingtalkUrls(text: string): ParsedDingtalkLink[] {
  const links: ParsedDingtalkLink[] = []
  const seen = new Set<string>()
  for (const match of text.matchAll(DINGTALK_LINK_RE)) {
    const nodeId = match[1]!
    if (!seen.has(nodeId)) {
      seen.add(nodeId)
      links.push({ rawUrl: match[0], nodeId })
    }
  }
  return links
}

/**
 * 从 task.json 和 parent-task.json 读 note，解析钉钉链接，导出文档，落盘 dingtalk-docs.md。
 */
export async function fetchDingtalkDocsFromNote(taskDir: string): Promise<DingtalkFetchReport> {
  const report: DingtalkFetchReport = { links: [], results: [], written: false }

  // 从 task.json 和 parent-task.json 收集 note
  const notes: string[] = []
  for (const file of ['task.json', 'parent-task.json']) {
    const p = resolve(taskDir, file)
    if (!existsSync(p)) continue
    try {
      const task = JSON.parse(readFileSync(p, 'utf8')) as TaskWithNote
      if (task.note) notes.push(task.note)
    } catch {
      // 解析失败跳过
    }
  }

  // 从 note 里提取链接
  const allLinks: ParsedDingtalkLink[] = []
  const seenNodeIds = new Set<string>()
  for (const note of notes) {
    for (const link of findDingtalkUrls(note)) {
      if (!seenNodeIds.has(link.nodeId)) {
        seenNodeIds.add(link.nodeId)
        allLinks.push(link)
      }
    }
  }
  report.links = allLinks
  if (allLinks.length === 0) return report

  // 拉取每个文档
  const parts: string[] = []
  for (const link of allLinks) {
    try {
      const md = await exportDocToMarkdown(link.nodeId)
      if (md) {
        parts.push(md.trimEnd())
        report.results.push({ rawUrl: link.rawUrl, nodeId: link.nodeId, ok: true, markdown: md })
      } else {
        report.results.push({
          rawUrl: link.rawUrl,
          nodeId: link.nodeId,
          ok: false,
          errorMessage: '导出结果为空',
        })
      }
    } catch (err) {
      report.results.push({
        rawUrl: link.rawUrl,
        nodeId: link.nodeId,
        ok: false,
        errorMessage: (err as Error).message,
      })
    }
  }

  // 落盘
  if (parts.length > 0) {
    const outPath = resolve(taskDir, 'dingtalk-docs.md')
    try {
      writeFileSync(outPath, parts.join('\n\n---\n\n') + '\n', 'utf8')
      report.written = true
      report.outPath = outPath
    } catch (err) {
      console.error(`[fetchDingtalkDocsFromNote] 写入 dingtalk-docs.md 失败：${(err as Error).message}`)
    }
  }

  return report
}

/**
 * 把 DingtalkFetchReport 格式化为可读的多行文本。
 * 无链接时返回空串。
 */
export function formatDingtalkReport(report: DingtalkFetchReport): string {
  if (report.links.length === 0) return ''
  const lines: string[] = ['\n[devFlow fetch] 钉钉文档拉取报告：']
  const okCount = report.results.filter((r) => r.ok).length
  const failCount = report.results.length - okCount
  lines.push(`  链接数：${report.links.length}，成功：${okCount}，失败：${failCount}`)
  if (report.written && report.outPath) {
    lines.push(`  已生成：${report.outPath}`)
  }
  for (const r of report.results) {
    if (r.ok) {
      lines.push(`  ✓ ${r.nodeId}`)
    } else {
      lines.push(`  ✗ ${r.nodeId} [ERR] ${r.errorMessage ?? '未知错误'}`)
    }
  }
  if (failCount > 0) {
    lines.push('  ── 钉钉文档拉取失败为非阻断，task.md 仍会生成。')
    lines.push('     • 请确认已执行 yunqudev_login(platform=dingtalk) 完成钉钉授权。')
  }
  return lines.join('\n') + '\n'
}
