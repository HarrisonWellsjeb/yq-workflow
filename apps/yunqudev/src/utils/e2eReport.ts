import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

/** 测试用例数据（报告渲染用） */
export interface TestCaseData {
  module: string
  id: string
  priority: 'P0' | 'P1' | 'P2'
  auto: '已覆盖' | '手动' | '待后端'
  status: 'pass' | 'fail' | 'pending' | 'blocked'
  assignee: string
  title: string
  tags: string[]
  given: string
  when: string[]
  then: string
  data?: string
  bug?: string
  /** issue 分类（探索式测试产出） */
  category?: string
  /** 严重程度（探索式测试产出） */
  severity?: string
  /** 分组树路径（如 ['591工作台主干', 'Oracle']） */
  groupPath?: string[]
  /** 分组树路径 ID */
  groupIds?: string[]
  /** repro 步骤（编号步骤，映射到截图） */
  reproSteps?: string[]
}

/** 证据映射：用例 ID → 截图列表 */
export type EvidenceMap = Record<string, Array<{ file: string; label: string; type?: 'image' | 'video' }>>

/** 报告生成参数 */
export interface GenerateReportParams {
  /** 输出目录（.yunqudev/workflow/<tbId>/test-report/） */
  outputDir: string
  /** 报告标题 */
  title: string
  /** 报告副标题 */
  subtitle: string
  /** 任务 ID */
  taskId: string
  /** 测试用例数据 */
  testData: TestCaseData[]
  /** 证据映射 */
  evidenceMap: EvidenceMap
}

/**
 * 定位插件 assets/e2e-report/ 目录。
 * esbuild 将 utils 内联进 scripts bundle，__dirname 随入口变化：
 * - <plugin-root>/scripts/e2eRun.js → ../assets/e2e-report（安装后 / dist/opencode 产物）
 * - src/utils/e2eReport.ts → ../../assets/e2e-report（开发时 tsx 直跑，未 bundle）
 */
function resolveAssetsDir(): string {
  const __dirname = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    join(__dirname, '..', 'assets', 'e2e-report'),
    join(__dirname, '..', '..', 'assets', 'e2e-report'),
    join(__dirname, '..', '..', '..', 'apps', 'yunqudev', 'assets', 'e2e-report'),
  ]
  for (const dir of candidates) {
    if (existsSync(join(dir, 'template.js'))) return dir
  }
  throw new Error(`找不到 e2e-report 模板目录（尝试了 ${candidates.join('、')}）`)
}

/**
 * MIME 类型映射（截图 + 录屏）。
 */
const MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
}

/**
 * 把证据文件内联为 base64 data URI，使报告可以单文件分享。
 * 截图/视频文件不存在或无法读取时，保留原始相对路径（本地打开仍可用）。
 */
function inlineEvidence(evidenceMap: EvidenceMap, outputDir: string): EvidenceMap {
  const inlined: EvidenceMap = {}
  for (const [caseId, evidenceList] of Object.entries(evidenceMap)) {
    inlined[caseId] = evidenceList.map((e) => {
      const filePath = join(outputDir, e.file)
      if (!existsSync(filePath)) return e
      const ext = basename(filePath).toLowerCase().match(/\.[^.]+$/)?.[0] ?? ''
      const mime = MIME_MAP[ext]
      if (!mime) return e
      try {
        const base64 = readFileSync(filePath).toString('base64')
        return { ...e, file: `data:${mime};base64,${base64}` }
      } catch {
        return e
      }
    })
  }
  return inlined
}

/**
 * 生成 Linear 风格 HTML 测试报告。
 * 读取模板文件 → 注入数据 → 写 report-linear.html + test-data.json → 自动打开浏览器。
 * 截图/视频内联为 base64 data URI，确保单文件分享时图片不丢失。
 * @returns 报告文件绝对路径
 */
export function generateReport(params: GenerateReportParams): string {
  const assetsDir = resolveAssetsDir()
  const css = readFileSync(join(assetsDir, 'template.css'), 'utf8')
  const bodyHtml = readFileSync(join(assetsDir, 'template-body.html'), 'utf8')
  const js = readFileSync(join(assetsDir, 'template.js'), 'utf8')

  // 将证据文件内联为 base64，保证分享时图片可用
  const inlinedEvidence = inlineEvidence(params.evidenceMap, params.outputDir)

  // 注入数据到 JS 模板
  const jsWithData = js
    .replace('__TEST_DATA_PLACEHOLDER__', JSON.stringify(params.testData))
    .replace('__EVIDENCE_MAP_PLACEHOLDER__', JSON.stringify(inlinedEvidence))

  // 注入标题到 HTML body
  const bodyWithTitle = bodyHtml
    .replace('__TITLE_PLACEHOLDER__', escapeHtml(params.title))
    .replace('__SUBTITLE_PLACEHOLDER__', escapeHtml(params.subtitle))

  const date = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' })

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(params.title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>
${css}
</style>
</head>
<body>
${bodyWithTitle}
<script>
${jsWithData}
</script>
</body>
</html>
`

  const reportPath = join(params.outputDir, 'report-linear.html')
  writeFileSync(reportPath, html)

  // 同时写出 test-data.json（可重新生成报告）
  const dataPath = join(params.outputDir, 'test-data.json')
  writeFileSync(
    dataPath,
    JSON.stringify(
      {
        meta: { title: params.title, subtitle: params.subtitle, taskId: params.taskId, date },
        config: {
          statusLabels: { pass: 'PASS', fail: 'FAIL', pending: 'PENDING', blocked: 'BLOCKED' },
          autoLabels: { 已覆盖: 'pass', 手动: 'manual', 待后端: 'blocked' },
        },
        testData: params.testData,
        evidenceMap: params.evidenceMap,
      },
      null,
      2,
    ),
  )

  // 自动打开浏览器（macOS）
  spawnSync('open', [reportPath], { stdio: 'ignore' })

  return reportPath
}

function escapeHtml(str: string): string {
  if (!str) return ''
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
