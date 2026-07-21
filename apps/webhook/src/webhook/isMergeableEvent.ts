export interface GitlabAssignee {
  id: number
  name: string
  username: string
  email: string
}

export interface MergeablePayload {
  object_kind: 'merge_request'
  project: { id: number; name?: string; web_url?: string; path_with_namespace?: string }
  object_attributes: {
    iid: number
    title: string
    action: string
    state: string
    merge_status: string
    url: string
    source_branch: string
    target_branch: string
    last_commit?: { id?: string; title?: string }
  }
  user?: { name: string; username: string; email?: string }
  assignees: GitlabAssignee[]
}

const MERGEABLE_ACTIONS = new Set([
  'update',
  'approved',
  'approval',
  'open',
  'reopen',
  'unapproval',
])

/**
 * 判定 payload 是否为「MR 进入可合并状态」事件。
 * 命中条件：
 * - object_kind=merge_request
 * - action ∈ {update, approved, approval, open, reopen, unapproval}
 * - state=opened
 * - merge_status=can_be_merged
 * - assignees 至少 1 个
 *
 * 排除 merge（由合并处理器负责）与 close。
 */
export const isMergeableEvent = (payload: unknown): payload is MergeablePayload => {
  if (!payload || typeof payload !== 'object') return false
  const p = payload as Partial<MergeablePayload>
  if (p.object_kind !== 'merge_request') return false
  const a = p.object_attributes
  if (!a) return false
  if (a.state !== 'opened') return false
  if (a.merge_status !== 'can_be_merged') return false
  if (!MERGEABLE_ACTIONS.has(a.action)) return false
  if (!Array.isArray(p.assignees) || p.assignees.length === 0) return false
  return true
}
