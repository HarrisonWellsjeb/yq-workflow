/**
 * Teambition + GitLab Open API 共享类型。
 * 仅列各接口实际用到 / 返回的结构化字段；其余松散字段由调用方按需 cast。
 */

// ───────────────────────── Teambition ─────────────────────────

/** 任务工作流节点（taskflowstatus 原始返回项）。 */
export interface TbTaskTfsNode {
  id: string
  name: string
  kind: string
  pos: number
  isDeleted?: boolean
}

/** 任务可用流程节点（listTaskTfs 过滤+排序后的精简项）。 */
export interface TbTaskTfsListItem {
  id: string
  name: string
  kind: string
  pos: number
}

/** 富文本字段渲染结果（rtf/render 返回的单条 result）。 */
export interface TbRtfRenderEntry {
  taskId: string
  rtfField: string
  html: string
  rtfValueToken: string
}

// ────────────────────────── GitLab ──────────────────────────

/** 有合并权限的项目成员（access_level >= 40 且 active）。 */
export interface MergeMember {
  id: number
  name: string
  username: string
}

/** Merge Request 关键信息。 */
export interface MergeRequestInfo {
  state: string
  title: string
  target_branch: string
  source_branch: string
}
