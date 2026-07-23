/**
 * 从 parent-task.json 读 note，解析 Figma 链接，拉文档并转 markdown，落盘 figma-docs.md。
 * 非阻断：任何环节失败都不 throw，但会通过返回的 FigmaFetchReport 把所有错误/告警汇总，
 * 由调用方决定如何呈现给用户（devFlow 会写入 stderr 并在报告里有错误时显眼提示）。
 * @param taskDir 任务目录（.yunqudev/workflow/<tbId>/）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fetchFigmaDocs, FigmaApiError } from '@yq-workflow/figma'

interface ParentTaskWithNote {
  note?: string
}

/** 单个 Figma 链接解析结果。 */
export interface ParsedFigmaLink {
  /** 原始 URL（含 markdown 残留字符已清理） */
  rawUrl: string
  fileKey?: string
  nodeId?: string
  /** 解析失败原因（如格式错误、缺少 node-id 等） */
  parseError?: string
}

/** 整体执行报告。 */
export interface FigmaFetchReport {
  /** 解析阶段找到的链接（含失败项）。 */
  links: ParsedFigmaLink[]
  /** 每个链接的处理结果（成功 / 失败原因）。 */
  results: Array<{
    rawUrl: string
    fileKey?: string
    nodeId?: string
    ok: boolean
    /** 成功时为 markdown 段落；失败时为空。 */
    markdown?: string
    /** 失败原因分类（PARSE / NETWORK / AUTH / NOT_FOUND / NO_DOCS / UNKNOWN）。 */
    errorKind?: FigmaErrorKind
    /** 失败的人类可读描述。 */
    errorMessage?: string
  }>
  /** 是否最终生成了 figma-docs.md。 */
  written: boolean
  /** 输出文件路径（written=true 时有值）。 */
  outPath?: string
}

export type FigmaErrorKind = 'PARSE' | 'NETWORK' | 'AUTH' | 'NOT_FOUND' | 'NO_DOCS' | 'UNKNOWN'

/**
 * Figma 链接正则：捕获 fileKey（第1组）和 nodeId（第2组，- 分隔）。
 * 注意：排除 `)` 以兼容 markdown `[text](url)` 语法；排除 `'`/`"` 兼容引号包裹的 URL。
 */
const FIGMA_LINK_RE =
  /https?:\/\/(?:www\.)?figma\.com\/design\/([^/?#\s]+)\/[^?#\s]*(?:[?&]node-id=([^&#)\s'"]+))/g

/**
 * 从文本中提取所有 Figma 链接的原始 URL（仅做正则匹配，不做语义校验）。
 * 返回去重后的原始 URL 列表。
 */
export function findFigmaUrls(text: string): string[] {
  const urls: string[] = []
  const seen = new Set<string>()
  for (const match of text.matchAll(FIGMA_LINK_RE)) {
    const url = match[0]
    if (url && !seen.has(url)) {
      seen.add(url)
      urls.push(url)
    }
  }
  return urls
}

/**
 * 用 URL 构造器严格解析单个 Figma 链接，提取 fileKey 和 nodeId。
 * 校验：必须是 https figma.com 域名、path 形如 /design/<key>/...、必须含 node-id 参数。
 * @returns 解析结果；parseError 非空表示校验失败
 */
export function parseFigmaUrl(rawUrl: string): ParsedFigmaLink {
  const result: ParsedFigmaLink = { rawUrl }
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    result.parseError = `URL 格式非法，无法解析：${rawUrl}`
    return result
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    result.parseError = `协议非法（${url.protocol}），仅支持 http/https`
    return result
  }
  if (!/^([^.]+\.)?figma\.com$/i.test(url.hostname) && url.hostname !== 'figma.com') {
    result.parseError = `域名非法（${url.hostname}），仅支持 figma.com`
    return result
  }

  // path 形如 /design/<fileKey>/任意标题
  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length < 2 || segments[0]!.toLowerCase() !== 'design') {
    result.parseError = `path 格式非法，期望 /design/<fileKey>/...，实际：${url.pathname}`
    return result
  }
  const fileKey = segments[1]
  if (!fileKey) {
    result.parseError = `fileKey 为空`
    return result
  }
  result.fileKey = fileKey

  // node-id 可能在 query 或 hash（Figma 有时用 # 分隔）
  const nodeIdRaw = url.searchParams.get('node-id') ?? extractNodeIdFromHash(url.hash)
  if (!nodeIdRaw) {
    result.parseError = `缺少 node-id 参数，无法定位节点`
    return result
  }
  if (!/^\d+-\d+$/.test(nodeIdRaw)) {
    result.parseError = `node-id 格式异常（期望形如 41-2，实际 ${nodeIdRaw}）`
    return result
  }
  // URL 里的 nodeId 用 - 分隔（41-2），API 需要 : 格式（41:2）
  result.nodeId = nodeIdRaw.replace(/-/g, ':')
  return result
}

/** Figma 链接有时用 hash 携带 node-id（如 #41-2 或 #node-id=41-2）。 */
function extractNodeIdFromHash(hash: string): string | null {
  if (!hash) return null
  const h = hash.startsWith('#') ? hash.slice(1) : hash
  // 形如 node-id=41-2
  const eqMatch = h.match(/node-id=([^&]+)/i)
  if (eqMatch) return eqMatch[1]!
  // 形如 41-2
  if (/^\d+-\d+$/.test(h)) return h
  return null
}

/**
 * 从 note 文本中提取并校验所有 Figma 链接。
 * 返回每个链接的解析结果（含成功/失败），不做网络请求。
 */
export function extractFigmaLinks(text: string): ParsedFigmaLink[] {
  const urls = findFigmaUrls(text)
  return urls.map(parseFigmaUrl)
}

/** 把 FigmaApiError / 普通错误分类为可读的 errorKind + message。 */
function classifyError(err: unknown): { kind: FigmaErrorKind; message: string } {
  if (err instanceof FigmaApiError) {
    if (err.status === 401 || err.status === 403) {
      return { kind: 'AUTH', message: `Figma 鉴权失败（${err.status}）：token 缺失/过期或无权访问该文件，请重新执行 yunqudev_login_figma` }
    }
    if (err.status === 404) {
      return { kind: 'NOT_FOUND', message: `Figma 文件/节点不存在（404）：fileKey 或 nodeId 错误，或文件已删除` }
    }
    return { kind: 'NETWORK', message: `Figma API ${err.status} ${err.statusText}：${err.responseBody.slice(0, 200)}` }
  }
  // 网络/系统级错误（DNS、超时、连接拒绝等）
  if (err instanceof Error) {
    const msg = err.message
    if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network|timeout/i.test(msg)) {
      return { kind: 'NETWORK', message: `网络错误：${msg}` }
    }
    return { kind: 'UNKNOWN', message: msg }
  }
  return { kind: 'UNKNOWN', message: String(err) }
}

/**
 * 从 parent-task.json 读 note，解析 Figma 链接，拉文档，落盘 figma-docs.md。
 * 非阻断：内部所有错误都被捕获并汇总到返回的 report，不会 throw。
 * 调用方应检查 report.results 中是否有 errorKind/errorMessage，并明确告知用户。
 */
export async function fetchFigmaDocsFromNote(taskDir: string): Promise<FigmaFetchReport> {
  const report: FigmaFetchReport = { links: [], results: [], written: false }

  const parentPath = resolve(taskDir, 'parent-task.json')
  if (!existsSync(parentPath)) {
    // parent-task.json 不存在不算错误（fetch 阶段可能尚未拉取父任务），静默返回
    return report
  }

  let parent: ParentTaskWithNote
  try {
    parent = JSON.parse(readFileSync(parentPath, 'utf8')) as ParentTaskWithNote
  } catch (err) {
    // JSON 解析失败是真实错误，但无法继续——返回空报告，调用方看到 links 为空即可
    console.error(
      `[fetchFigmaDocsFromNote] parent-task.json 解析失败：${(err as Error).message}`,
    )
    return report
  }
  const note = parent.note ?? ''
  if (!note) return report

  // 1. 解析阶段：URL 正则 + 严格校验
  report.links = extractFigmaLinks(note)
  if (report.links.length === 0) return report

  // 2. 拉取阶段：对每个成功解析的链接请求 Figma API
  const parts: string[] = []
  for (const link of report.links) {
    if (link.parseError || !link.fileKey || !link.nodeId) {
      report.results.push({
        rawUrl: link.rawUrl,
        ok: false,
        errorKind: 'PARSE',
        errorMessage: link.parseError ?? '未知解析错误',
      })
      continue
    }
    try {
      const md = await fetchFigmaDocs(link.fileKey, link.nodeId)
      if (md) {
        parts.push(md.trimEnd())
        report.results.push({
          rawUrl: link.rawUrl,
          fileKey: link.fileKey,
          nodeId: link.nodeId,
          ok: true,
          markdown: md,
        })
      } else {
        report.results.push({
          rawUrl: link.rawUrl,
          fileKey: link.fileKey,
          nodeId: link.nodeId,
          ok: false,
          errorKind: 'NO_DOCS',
          errorMessage: `节点 ${link.nodeId} 下未找到 [EASY-DOCS] 文档块（文档可能未标注或节点选错）`,
        })
      }
    } catch (err) {
      const { kind, message } = classifyError(err)
      report.results.push({
        rawUrl: link.rawUrl,
        fileKey: link.fileKey,
        nodeId: link.nodeId,
        ok: false,
        errorKind: kind,
        errorMessage: message,
      })
    }
  }

  // 3. 落盘阶段
  if (parts.length === 0) return report
  const outPath = resolve(taskDir, 'figma-docs.md')
  try {
    writeFileSync(outPath, parts.join('\n\n---\n\n') + '\n', 'utf8')
    report.written = true
    report.outPath = outPath
  } catch (err) {
    // 落盘失败：把错误塞到最后一个结果上（罕见，通常权限问题）
    report.results.push({
      rawUrl: '(write figma-docs.md)',
      ok: false,
      errorKind: 'UNKNOWN',
      errorMessage: `写入 figma-docs.md 失败：${(err as Error).message}`,
    })
  }
  return report
}

/**
 * 把 FigmaFetchReport 格式化为可读的多行文本。
 * 无链接、无错误时返回空串（不打扰用户）。
 * 有链接时即使全部成功也输出一行摘要；有错误时逐条列出。
 */
export function formatFigmaReport(report: FigmaFetchReport): string {
  if (report.links.length === 0) return ''
  const lines: string[] = ['\n[devFlow fetch] Figma 文档拉取报告：']
  const okCount = report.results.filter((r) => r.ok).length
  const failCount = report.results.length - okCount
  lines.push(`  链接数：${report.links.length}，成功：${okCount}，失败：${failCount}`)
  if (report.written && report.outPath) {
    lines.push(`  已生成：${report.outPath}`)
  }
  for (const r of report.results) {
    const loc = r.fileKey && r.nodeId ? `${r.fileKey} ${r.nodeId}` : r.rawUrl
    if (r.ok) {
      lines.push(`  ✓ ${loc}`)
    } else {
      const tag = r.errorKind ? `[${r.errorKind}]` : '[ERR]'
      lines.push(`  ✗ ${loc} ${tag} ${r.errorMessage ?? '未知错误'}`)
    }
  }
  const hasFail = failCount > 0
  if (hasFail) {
    const kinds = new Set(report.results.filter((r) => !r.ok).map((r) => r.errorKind))
    lines.push('  ── 上述 Figma 文档错误为非阻断，task.md 仍会生成；但缺失设计文档可能影响后续编码。')
    if (kinds.has('PARSE')) {
      lines.push('     • [PARSE] 链接格式错误：请检查父任务 note 中的 Figma 链接是否完整（需含 /design/<key>/ 和 ?node-id=N-N）。')
    }
    if (kinds.has('AUTH')) {
      lines.push('     • [AUTH] 鉴权失败：请在插件中执行 yunqudev_login_figma 重新授权。')
    }
    if (kinds.has('NOT_FOUND')) {
      lines.push('     • [NOT_FOUND] 文件/节点不存在：确认 fileKey/nodeId 正确且你有访问权限。')
    }
    if (kinds.has('NO_DOCS')) {
      lines.push('     • [NO_DOCS] 节点无 [EASY-DOCS] 文档块：让设计师在 Figma 节点上标注，或确认 node-id 指向文档根节点。')
    }
    if (kinds.has('NETWORK')) {
      lines.push('     • [NETWORK] 网络问题：检查能否访问 api.figma.com（VPN/代理）。')
    }
  }
  return lines.join('\n') + '\n'
}
