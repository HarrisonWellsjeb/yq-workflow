import { getGitlabConfig } from './config'

export interface CreateMergeRequestPayload {
  source_branch: string
  target_branch: string
  title: string
  assignee_id?: number
  description?: string
}

/**
 * 创建指定项目的 Merge Request（squash 固定为 true，按约定不在调用方暴露）。
 * @param projectId GitLab 项目 ID
 * @param payload MR 参数
 */
export const createMergeRequest = async (
  projectId: string,
  payload: CreateMergeRequestPayload,
): Promise<unknown> => {
  const { API_BASE, TOKEN } = await getGitlabConfig()
  const res = await fetch(`${API_BASE}/projects/${projectId}/merge_requests`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ...payload, squash: true }),
  })

  if (!res.ok) {
    // 透传 GitLab 返回的错误体，便于排错（分支不存在 / 无权限 / MR 已存在等）
    const text = await res.text()
    throw new Error(`创建 MR 失败：${res.status} ${res.statusText} - ${text}`)
  }

  return res.json()
}
