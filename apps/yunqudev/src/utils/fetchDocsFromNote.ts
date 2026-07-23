/**
 * 从 task.json / parent-task.json 读 note，自动识别 Figma 和钉钉文档链接，
 * 拉取文档并转为 markdown，统一落盘到 docs.md。
 * 非阻断：任何环节失败都不 throw，通过返回的 DocsFetchReport 汇总错误。
 * @param taskDir 任务目录（.yunqudev/workflow/<tbId>/）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fetchFigmaDocs, FigmaApiError } from '@yq-workflow/figma'
import { exportDocToMarkdown } from '@yq-workflow/dingtalk'

// ── 类型 ──────────────────────────────────────────────────────

type DocPlatform = 'figma' | 'dingtalk'
type FigmaErrorKind = 'PARSE' | 'NETWORK' | 'AUTH' | 'NOT_FOUND' | 'NO_DOCS' | 'UNKNOWN'

/** 单个链接解析结果。 */
interface ParsedLink {
  platform: DocPlatform
  rawUrl: string
  /** Figma 的 fileKey + nodeId，钉钉的 nodeId */
  fileKey?: string
  nodeId?: string
  parseError?: string
}

/** 整体执行报告。 */
export interface DocsFetchReport {
  links: ParsedLink[]
  results: Array<{
    platform: DocPlatform
    rawUrl: string
    fileKey?: string
    nodeId?: string
    ok: boolean
    markdown?: string
    errorKind?: FigmaErrorKind
    errorMessage?: string
  }>
  written: boolean
  outPath?: string
}

// ── Figma 链接解析 ────────────────────────────────────────────

const FIGMA_LINK_RE =
  /https?:\/\/(?:www\.)?figma\.com\/design\/([^/?#\s]+)\/[^?#\s]*(?:[?&]node-id=([^&#)\s'"]+))/g

function parseFigmaUrl(rawUrl: string): ParsedLink {
  const result: ParsedLink = { platform: 'figma', rawUrl }
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    result.parseError = `URL 格式非法，无法解析：${rawUrl}`
    return result
  }
  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length < 2 || segments[0]!.toLowerCase() !== 'design') {
    result.parseError = `path 格式非法，期望 /design/<fileKey>/...，实际：${url.pathname}`
    return result
  }
  const fileKey = segments[1]
  if (!fileKey) {
    result.parseError = 'fileKey 为空'
    return result
  }
  result.fileKey = fileKey
  const nodeIdRaw = url.searchParams.get('node-id') ?? extractFigmaNodeIdFromHash(url.hash)
  if (!nodeIdRaw) {
    result.parseError = '缺少 node-id 参数，无法定位节点'
    return result
  }
  if (!/^\d+-\d+$/.test(nodeIdRaw)) {
    result.parseError = `node-id 格式异常（期望形如 41-2，实际 ${nodeIdRaw}）`
    return result
  }
  result.nodeId = nodeIdRaw.replace(/-/g, ':')
  return result
}

function extractFigmaNodeIdFromHash(hash: string): string | null {
  if (!hash) return null
  const h = hash.startsWith('#') ? hash.slice(1) : hash
  const eqMatch = h.match(/node-id=([^&]+)/i)
  if (eqMatch) return eqMatch[1]!
  if (/^\d+-\d+$/.test(h)) return h
  return null
}

// ── 钉钉链接解析 ──────────────────────────────────────────────

const DINGTALK_LINK_RE = /https?:\/\/alidocs\.dingtalk\.com\/i\/nodes\/([A-Za-z0-9]+)/g

// ── 统一提取 ──────────────────────────────────────────────────

/** 从文本中提取所有平台的文档链接（自动识别，去重）。 */
export function extractDocLinks(text: string): ParsedLink[] {
  const links: ParsedLink[] = []
  const seen = new Set<string>()

  for (const match of text.matchAll(FIGMA_LINK_RE)) {
    const url = match[0]
    if (url && !seen.has(url)) {
      seen.add(url)
      links.push(parseFigmaUrl(url))
    }
  }

  for (const match of text.matchAll(DINGTALK_LINK_RE)) {
    const nodeId = match[1]!
    const url = match[0]
    if (!seen.has(nodeId)) {
      seen.add(nodeId)
      links.push({ platform: 'dingtalk', rawUrl: url, nodeId })
    }
  }

  return links
}

// ── 错误分类 ──────────────────────────────────────────────────

function classifyFigmaError(err: unknown): { kind: FigmaErrorKind; message: string } {
  if (err instanceof FigmaApiError) {
    const status = err.status ?? 0
    if (status === 403) return { kind: 'AUTH', message: err.message }
    if (status === 404) return { kind: 'NOT_FOUND', message: err.message }
    return { kind: 'NETWORK', message: err.message }
  }
  return { kind: 'UNKNOWN', message: (err as Error).message }
}

// ── 主函数 ────────────────────────────────────────────────────

/**
 * 从 task.json 和 parent-task.json 读 note，自动识别 Figma / 钉钉文档链接，
 * 拉取文档，统一落盘 docs.md。
 */
export async function fetchDocsFromNote(taskDir: string): Promise<DocsFetchReport> {
  const report: DocsFetchReport = { links: [], results: [], written: false }

  // 收集 note
  const notes: string[] = []
  for (const file of ['task.json', 'parent-task.json']) {
    const p = resolve(taskDir, file)
    if (!existsSync(p)) continue
    try {
      const task = JSON.parse(readFileSync(p, 'utf8')) as { note?: string }
      if (task.note) notes.push(task.note)
    } catch {
      // 解析失败跳过
    }
  }

  // 提取链接
  const allLinks: ParsedLink[] = []
  const seenKeys = new Set<string>()
  for (const note of notes) {
    for (const link of extractDocLinks(note)) {
      const key = link.fileKey
        ? `${link.platform}:${link.fileKey}:${link.nodeId}`
        : `${link.platform}:${link.nodeId}`
      if (!seenKeys.has(key)) {
        seenKeys.add(key)
        allLinks.push(link)
      }
    }
  }
  report.links = allLinks
  if (allLinks.length === 0) return report

  // 逐个拉取
  const parts: string[] = []
  for (const link of allLinks) {
    if (link.parseError || !link.nodeId) {
      report.results.push({
        platform: link.platform,
        rawUrl: link.rawUrl,
        ok: false,
        errorKind: 'PARSE',
        errorMessage: link.parseError ?? '未知解析错误',
      })
      continue
    }
    try {
      const md =
        link.platform === 'figma'
          ? await fetchFigmaDocs(link.fileKey!, link.nodeId)
          : await exportDocToMarkdown(link.nodeId)

      if (md) {
        parts.push(md.trimEnd())
        report.results.push({
          platform: link.platform,
          rawUrl: link.rawUrl,
          fileKey: link.fileKey,
          nodeId: link.nodeId,
          ok: true,
          markdown: md,
        })
      } else {
        report.results.push({
          platform: link.platform,
          rawUrl: link.rawUrl,
          fileKey: link.fileKey,
          nodeId: link.nodeId,
          ok: false,
          errorKind: 'NO_DOCS',
          errorMessage: '文档内容为空',
        })
      }
    } catch (err) {
      if (link.platform === 'figma') {
        const { kind, message } = classifyFigmaError(err)
        report.results.push({
          platform: link.platform,
          rawUrl: link.rawUrl,
          fileKey: link.fileKey,
          nodeId: link.nodeId,
          ok: false,
          errorKind: kind,
          errorMessage: message,
        })
      } else {
        report.results.push({
          platform: link.platform,
          rawUrl: link.rawUrl,
          nodeId: link.nodeId,
          ok: false,
          errorKind: 'UNKNOWN',
          errorMessage: (err as Error).message,
        })
      }
    }
  }

  // 落盘
  if (parts.length > 0) {
    const outPath = resolve(taskDir, 'docs.md')
    try {
      writeFileSync(outPath, parts.join('\n\n---\n\n') + '\n', 'utf8')
      report.written = true
      report.outPath = outPath
    } catch (err) {
      console.error(`[fetchDocsFromNote] 写入 docs.md 失败：${(err as Error).message}`)
    }
  }

  return report
}

/**
 * 把 DocsFetchReport 格式化为可读的多行文本。
 * 无链接时返回空串。
 */
export function formatDocsReport(report: DocsFetchReport): string {
  if (report.links.length === 0) return ''
  const lines: string[] = ['\n[devFlow fetch] 文档拉取报告：']
  const okCount = report.results.filter((r) => r.ok).length
  const failCount = report.results.length - okCount
  lines.push(`  链接数：${report.links.length}，成功：${okCount}，失败：${failCount}`)
  if (report.written && report.outPath) {
    lines.push(`  已生成：${report.outPath}`)
  }
  for (const r of report.results) {
    const tag = `[${r.platform}]`
    const loc = r.fileKey && r.nodeId ? `${r.fileKey} ${r.nodeId}` : r.nodeId ?? r.rawUrl
    if (r.ok) {
      lines.push(`  ✓ ${tag} ${loc}`)
    } else {
      const errTag = r.errorKind ? `[${r.errorKind}]` : '[ERR]'
      lines.push(`  ✗ ${tag} ${loc} ${errTag} ${r.errorMessage ?? '未知错误'}`)
    }
  }
  if (failCount > 0) {
    const platforms = new Set(report.results.filter((r) => !r.ok).map((r) => r.platform))
    lines.push('  ── 文档拉取失败为非阻断，task.md 仍会生成。')
    if (platforms.has('figma')) {
      lines.push('     • [figma] 请确认已执行 yunqudev_login(platform=figma)，且 Figma 链接格式正确。')
    }
    if (platforms.has('dingtalk')) {
      lines.push('     • [dingtalk] 请确认已执行 yunqudev_login(platform=dingtalk)。')
    }
  }
  return lines.join('\n') + '\n'
}
