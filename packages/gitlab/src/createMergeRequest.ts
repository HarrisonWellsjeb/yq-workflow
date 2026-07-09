import { getGitlabConfig } from './config'

export interface CreateMergeRequestPayload {
  source_branch: string
  target_branch: string
  title: string
  assignee_id?: number
  description?: string
}

/**
 * 创建指定项目的 Merge Request（squash 与 remove_source_branch 固定为 true，按约定不在调用方暴露）。
 * 合并后自动删除源分支，避免远程残留无用分支。
 *
 * 注：GitLab 13.0 创建 MR 时忽略 squash/remove_source_branch 参数（已知行为），
 * 故创建成功后立即 PUT 一次强制设置这两个属性。
 * @param projectId GitLab 项目 ID
 * @param payload MR 参数
 */
export const createMergeRequest = async (
  projectId: string,
  payload: CreateMergeRequestPayload,
): Promise<unknown> => {
  const { API_BASE, TOKEN } = await getGitlabConfig()
  const headers = {
    Authorization: `Bearer ${TOKEN}`,
    'Content-Type': 'application/json',
  }
  const body = { ...payload, squash: true, remove_source_branch: true }

  const res = await fetch(`${API_BASE}/projects/${projectId}/merge_requests`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    const text = await res.text()
    throw new Error(`创建 MR 失败：${res.status} ${res.statusText} - ${text}`)
  }

  const mr = (await res.json()) as { iid: number }

  // GitLab 13.0 创建时不生效 squash/remove_source_branch，PUT 补设
  const putRes = await fetch(`${API_BASE}/projects/${projectId}/merge_requests/${mr.iid}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ squash: true, remove_source_branch: true }),
  })

  if (!putRes.ok) {
    // PUT 失败不阻断 MR 创建结果（MR 已存在），仅 stderr 警告
    const text = await putRes.text()
    console.error(`警告：设置 squash/remove_source_branch 失败：${putRes.status} ${text}`)
  } else {
    return putRes.json()
  }

  return mr
}
