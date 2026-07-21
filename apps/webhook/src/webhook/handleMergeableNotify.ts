import type { Mailer } from '../service/mailer'
import type { ProcessedStore } from '../util/processedStore'
import type { Logger } from '../util/log'
import { renderMergeableMail } from '../service/mailTemplate'
import { parseTbIds } from './parseTbIds'
import type { MergeablePayload } from './isMergeableEvent'

export interface HandleMergeableDeps {
  mailer: Mailer
  store: ProcessedStore
  log?: Logger
}

export interface MergeableNotifyResult {
  notified: string[]
  skipped?: string
}

/**
 * 处理「MR 进入可合并状态」事件：发邮件给 assignees（cc 作者），记录幂等。
 *
 * 幂等 key：mergeable-notify:<projectId>:<mrIid>:<headSha|updatedAt>
 * - 同一 MR 同一 head SHA 只通知一次
 * - 新 push 后 SHA 变化可再次通知
 *
 * 错误处理：
 * - 无 assignee / 全部邮箱空 → 跳过，不抛错
 * - SMTP 失败 → 抛错，不记幂等（保证可重试）
 *
 * @param payload 满足 isMergeableEvent 的 webhook payload
 * @param deps mailer + store + log
 */
export const handleMergeableNotify = async (
  payload: MergeablePayload,
  deps: HandleMergeableDeps,
): Promise<MergeableNotifyResult> => {
  const { mailer, store, log } = deps
  const a = payload.object_attributes

  const headSha = a.last_commit?.id
  const idempotencyValue = headSha || (a as unknown as { updated_at?: string }).updated_at || ''
  const key = `mergeable-notify:${payload.project.id}:${a.iid}:${idempotencyValue}`

  if (store.has(key)) {
    log?.info?.('mergeable-notify skipped: already notified', { key })
    return { notified: [], skipped: 'already notified for this SHA' }
  }

  if (!payload.assignees || payload.assignees.length === 0) {
    log?.info?.('mergeable-notify skipped: no assignees', { key })
    return { notified: [], skipped: 'no assignees' }
  }

  const toEmails = payload.assignees
    .map((as) => as.email)
    .filter((e) => typeof e === 'string' && e.length > 0)
  if (toEmails.length === 0) {
    log?.info?.('mergeable-notify skipped: no assignee emails', { key })
    return { notified: [], skipped: 'no assignee emails' }
  }

  const ccEmail = payload.user?.email
  const cc = ccEmail ? [ccEmail] : []

  const tbIds = parseTbIds(`${a.last_commit?.title || ''} ${a.title || ''}`)
  const projectPath = payload.project.path_with_namespace || payload.project.name || ''

  const { subject, html } = renderMergeableMail({
    mrTitle: a.title,
    mrIid: a.iid,
    projectPath,
    sourceBranch: a.source_branch,
    targetBranch: a.target_branch,
    authorName: payload.user?.name || '',
    authorUsername: payload.user?.username || '',
    mrUrl: a.url,
    tbIds,
  })

  log?.info?.('mergeable-notify sending', { key, to: toEmails, cc, subject })

  await mailer.sendMail({ to: toEmails, ...(cc.length > 0 ? { cc } : {}), subject, html })

  store.mark(key, { to: toEmails, cc, subject, sentAt: new Date().toISOString() })
  log?.info?.('mergeable-notify sent', { key, notified: toEmails })

  return { notified: toEmails }
}
