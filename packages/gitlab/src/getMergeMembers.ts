import { getGitlabConfig } from './config'
import type { MergeMember } from './types'

interface GitlabMemberRaw {
  id: number
  name: string
  username: string
  state?: string
  access_level?: number
}

/**
 * 获取指定项目拥有合并权限（access_level >= 40）的活跃用户。
 * @param projectId GitLab 项目 ID
 */
export const getMergeMembers = async (projectId: string): Promise<MergeMember[]> => {
  const { API_BASE, TOKEN } = await getGitlabConfig()
  const res = await fetch(`${API_BASE}/projects/${projectId}/members/all`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${TOKEN}` },
  })

  if (!res.ok) {
    throw new Error(`请求失败：${res.status} ${res.statusText}`)
  }

  const data = (await res.json()) as GitlabMemberRaw[]
  return data
    .filter((u) => u.state === 'active' && (u.access_level ?? 0) >= 40)
    .map(({ id, name, username }) => ({ id, name, username }))
}
