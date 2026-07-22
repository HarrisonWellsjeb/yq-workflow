/** AI 自动评审账号的 GitLab user id */
export const AI_REVIEWER_ID = 1

export interface ReviewNotePayload {
  object_kind: 'note'
  object_attributes: {
    id: number
    noteable_type: string
    author_id: number
    system: boolean
    note: string
  }
  merge_request: {
    iid: number
    state: string
    merge_status: string
    assignee_ids: number[]
    author_id: number
  }
  project: { id: number; path_with_namespace?: string }
}

/**
 * 判定 payload 是否为「评审评论」事件。
 * 命中条件：
 * - object_kind=note
 * - noteable_type=MergeRequest
 * - system=false（排除系统评论）
 * - 评论作者是 AI 评审（id=1）或 assignee（在 assignee_ids 中）
 * - 排除作者自己的评论
 */
export const isReviewNoteEvent = (payload: unknown): payload is ReviewNotePayload => {
  if (!payload || typeof payload !== 'object') return false
  const p = payload as Partial<ReviewNotePayload>
  if (p.object_kind !== 'note') return false
  const a = p.object_attributes
  if (!a) return false
  if (a.noteable_type !== 'MergeRequest') return false
  if (a.system) return false
  const mr = p.merge_request
  if (!mr) return false
  if (a.author_id === mr.author_id) return false
  const isAi = a.author_id === AI_REVIEWER_ID
  const isAssignee = mr.assignee_ids?.includes(a.author_id) ?? false
  return isAi || isAssignee
}
