import { getCorpAccessToken, getDingtalkUserToken } from './config'

/** submitExport 的返回。 */
interface SubmitExportResult {
  taskId: string
}

/**
 * 提交文档导出任务（POST /v2.0/doc/me/export/submit）。
 * @param dentryUuid 文档 dentryUuid（URL 里 /nodes/{id} 的 id）
 * @param corpToken 企业 access_token
 * @param unionId 操作人 unionId
 * @returns { taskId }
 */
export async function submitExport(
  dentryUuid: string,
  corpToken: string,
  unionId: string,
): Promise<SubmitExportResult> {
  const res = await fetch('https://api.dingtalk.com/v2.0/doc/me/export/submit', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-acs-dingtalk-access-token': corpToken,
    },
    body: JSON.stringify({
      dentryUuid,
      targetFormat: 'markdown',
      operatorId: unionId,
    }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`提交钉钉文档导出失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as { taskId?: string }
  if (!data.taskId) throw new Error('提交钉钉文档导出失败：响应缺少 taskId')
  return { taskId: data.taskId }
}

/** queryExportTask 的返回。 */
interface QueryExportResult {
  status: string
  downloadUrl: string
}

/**
 * 查询导出任务状态（GET /v2.0/doc/me/export/task/query）。
 * @param taskId 导出任务 ID
 * @param corpToken 企业 access_token
 * @param unionId 操作人 unionId
 * @returns { status, downloadUrl }
 */
export async function queryExportTask(
  taskId: string,
  corpToken: string,
  unionId: string,
): Promise<QueryExportResult> {
  const params = new URLSearchParams({ taskId, operatorId: unionId })
  const res = await fetch(
    `https://api.dingtalk.com/v2.0/doc/me/export/task/query?${params.toString()}`,
    { headers: { 'x-acs-dingtalk-access-token': corpToken } },
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`查询钉钉文档导出失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as { status?: string; downloadUrl?: string }
  return {
    status: data.status ?? '',
    downloadUrl: data.downloadUrl ?? '',
  }
}

/**
 * 下载导出的文档（OSS 临时链接，无需鉴权）。
 * @param downloadUrl OSS 下载 URL
 * @returns 文档内容字符串
 */
export async function downloadDoc(downloadUrl: string): Promise<string> {
  const res = await fetch(downloadUrl)
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`下载钉钉文档失败：${res.status} ${res.statusText} - ${text}`)
  }
  return res.text()
}

const POLL_INTERVAL_MS = 1000
const POLL_MAX_ATTEMPTS = 10

/**
 * 导出钉钉文档为 Markdown（高层函数，内部自动取 token + 三步导出 + 下载）。
 * @param dentryUuid 文档 dentryUuid（URL 里 /nodes/{id} 的 id）
 * @returns Markdown 字符串
 * @throws 若未登录、导出超时、或导出失败
 */
export async function exportDocToMarkdown(dentryUuid: string): Promise<string> {
  const { unionId } = await getDingtalkUserToken()
  if (!unionId) {
    throw new Error('缺少 unionId。请重新调 yunqudev_login_dingtalk 工具。')
  }
  const { accessToken: corpToken } = await getCorpAccessToken()

  // 1. 提交导出
  const { taskId } = await submitExport(dentryUuid, corpToken, unionId)

  // 2. 轮询结果
  let result: QueryExportResult | null = null
  for (let i = 0; i < POLL_MAX_ATTEMPTS; i++) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS))
    result = await queryExportTask(taskId, corpToken, unionId)
    if (result.status === 'success' && result.downloadUrl) break
    if (result.status === 'failed') throw new Error(`钉钉文档导出失败：taskId=${taskId}`)
  }
  if (!result || result.status !== 'success' || !result.downloadUrl) {
    throw new Error(`钉钉文档导出超时：taskId=${taskId}`)
  }

  // 3. 下载
  return downloadDoc(result.downloadUrl)
}
