import type { Mailer, SendMailOptions } from '../service/mailer'
import type { ProcessedStore } from '../util/processedStore'
import type { Logger } from '../util/log'
import { type UserEmailCache, createUserEmailCache } from '../service/userCache'
import {
  renderMergeableMail,
  renderUnresolvedMail,
  renderNotifyFailMail,
  type UnresolvedDiscussion,
} from '../service/mailTemplate'
import { parseTbIds } from './parseTbIds'
import type { ReviewNotePayload } from './isReviewNoteEvent'

/** 邮件发送最大重试次数 */
const MAIL_MAX_RETRIES = 3

/** 重试间隔（毫秒），指数退避（生产用） */
const DEFAULT_RETRY_DELAYS = [1000, 2000, 4000]

export interface HandleReviewNoteDeps {
  mailer: Mailer
  store: ProcessedStore
  log?: Logger
  userCache?: UserEmailCache
  /** 重试间隔（毫秒），测试注入短值；缺省 [1000, 2000, 4000] */
  retryDelays?: number[]
  getMergeRequestDetail: (projectId: string, mrIid: string | number) => Promise<MrDetailRef>
  getMergeRequestDiscussions: (
    projectId: string,
    mrIid: string | number,
  ) => Promise<DiscussionRef[]>
  getUser: (
    userId: number,
  ) => Promise<{ id: number; email: string; username: string; name: string }>
}

/**
 * 带重试的邮件发送。3 次全失败后抛出最后一个错误。
 */
const sendMailWithRetry = async (
  mailer: Mailer,
  opts: SendMailOptions,
  log?: Logger,
  retryDelays: number[] = DEFAULT_RETRY_DELAYS,
): Promise<void> => {
  let lastError: unknown
  for (let attempt = 1; attempt <= MAIL_MAX_RETRIES; attempt++) {
    try {
      await mailer.sendMail(opts)
      return
    } catch (err) {
      lastError = err
      if (attempt < MAIL_MAX_RETRIES) {
        const delay = retryDelays[attempt - 1] ?? retryDelays[retryDelays.length - 1] ?? 4000
        log?.warn?.('mail send failed, retrying', {
          attempt,
          delay,
          error: err instanceof Error ? err.message : String(err),
        })
        await new Promise((resolve) => setTimeout(resolve, delay))
      }
    }
  }
  throw lastError
}

/** MR 详情（由调用方注入 fetcher，避免直接依赖 @yq-workflow/gitlab） */
export interface MrDetailRef {
  iid: number
  title: string
  state: string
  merge_status: string
  blocking_discussions_resolved: boolean
  has_conflicts: boolean
  web_url: string
  source_branch: string
  target_branch: string
  author: { id: number; name: string; username: string }
  assignees: Array<{ id: number; name: string; username: string }>
}

export interface DiscussionRef {
  notes: Array<{
    resolvable: boolean
    resolved: boolean
    body: string
    web_url?: string
  }>
}

export interface HandleReviewNoteDeps {
  mailer: Mailer
  store: ProcessedStore
  log?: Logger
  userCache?: UserEmailCache
  /** 重试间隔（毫秒），测试注入短值；缺省 [1000, 2000, 4000] */
  retryDelays?: number[]
  getMergeRequestDetail: (projectId: string, mrIid: string | number) => Promise<MrDetailRef>
  getMergeRequestDiscussions: (
    projectId: string,
    mrIid: string | number,
  ) => Promise<DiscussionRef[]>
  getUser: (
    userId: number,
  ) => Promise<{ id: number; email: string; username: string; name: string }>
}

export interface ReviewNoteResult {
  action: 'mergeable' | 'unresolved' | 'skipped'
  notified: string[]
  skipped?: string
}

/**
 * 处理评审评论事件：回查 GitLab API 判断议题状态，按状态发两种邮件。
 * - 全部解决 + 可合并 → 发"待合并"邮件给 assignees（成功静默，不 cc 作者）
 * - 有未解决或有冲突 → 发"未解决"邮件给作者
 * - 邮件发送失败：重试 3 次（指数退避），"待合并"全失败后通知作者
 * - 幂等：note-notify:<note.id>
 * - API 失败 → 抛错，不记幂等
 *
 * @param payload 满足 isReviewNoteEvent 的 webhook payload
 * @param deps mailer + store + fetchers（GitLab API 注入）+ 可选 userCache
 */
export const handleReviewNote = async (
  payload: ReviewNotePayload,
  deps: HandleReviewNoteDeps,
): Promise<ReviewNoteResult> => {
  const { mailer, store, log } = deps
  const retryDelays = deps.retryDelays
  const noteId = payload.object_attributes.id
  const key = `note-notify:${noteId}`

  if (store.has(key)) {
    log?.info?.('note-notify skipped: already processed', { key })
    return { action: 'skipped', notified: [], skipped: 'already processed' }
  }

  const projectId = String(payload.project.id)
  const mrIid = payload.merge_request.iid

  // 1. 回查 MR detail
  const mr = await deps.getMergeRequestDetail(projectId, mrIid)
  if (mr.state !== 'opened') {
    log?.info?.('note-notify skipped: MR not opened', { key, state: mr.state })
    return { action: 'skipped', notified: [], skipped: `MR state=${mr.state}` }
  }

  // 2. 确保用户 email 缓存就绪（注入优先，否则内联创建）
  const cache = deps.userCache ?? createUserEmailCache({ fetcher: deps.getUser })

  // 预热：assignees + author
  const allUserIds = [...mr.assignees.map((a) => a.id), mr.author.id]
  await Promise.all(allUserIds.map((id) => cache.getEmail(id)))

  // 3. 取 email（all() 仅返回非空 email）
  const cached = cache.all()
  const assigneeEmails = mr.assignees
    .map((a) => cached[a.id])
    .filter((e): e is string => typeof e === 'string' && e.length > 0)
  const authorEmail = cached[mr.author.id]

  const tbIds = parseTbIds(mr.title)
  const projectPath = payload.project.path_with_namespace || ''

  // 4. 判断议题状态 + 可合并状态
  const isMergeable = mr.merge_status === 'can_be_merged'
  const allResolved = mr.blocking_discussions_resolved
  if (isMergeable && allResolved) {
    // 全部解决 + 可合并 → 发"待合并"给 assignees（不 cc 作者，成功静默）
    if (assigneeEmails.length === 0) {
      log?.info?.('note-notify skipped: no assignee emails', { key })
      return { action: 'skipped', notified: [], skipped: 'no assignee emails' }
    }
    const { subject, html } = renderMergeableMail({
      mrTitle: mr.title,
      mrIid: mr.iid,
      projectPath,
      sourceBranch: mr.source_branch,
      targetBranch: mr.target_branch,
      authorName: mr.author.name,
      authorUsername: mr.author.username,
      mrUrl: mr.web_url,
      tbIds,
    })
    log?.info?.('note-notify sending mergeable', { key, to: assigneeEmails, subject })
    try {
      await sendMailWithRetry(mailer, { to: assigneeEmails, subject, html }, log, retryDelays)
    } catch (err) {
      log?.error?.('note-notify mergeable mail failed after retries', {
        key,
        error: err instanceof Error ? err.message : String(err),
      })
      if (authorEmail) {
        const errorMsg = err instanceof Error ? err.message : String(err)
        const { subject: failSubject, html: failHtml } = renderNotifyFailMail({
          mrTitle: mr.title,
          mrIid: mr.iid,
          mrUrl: mr.web_url,
          errorMessage: errorMsg,
          retryCount: MAIL_MAX_RETRIES,
        })
        await sendMailWithRetry(
          mailer,
          { to: [authorEmail], subject: failSubject, html: failHtml },
          log,
          retryDelays,
        ).catch(() => {})
      }
    }
    store.mark(key, {
      action: 'mergeable',
      to: assigneeEmails,
      subject,
      sentAt: new Date().toISOString(),
    })
    return { action: 'mergeable', notified: assigneeEmails }
  }

  // 有未解决 → 发"未解决"给作者（不 cc）
  if (!authorEmail) {
    log?.info?.('note-notify skipped: no author email', { key })
    return { action: 'skipped', notified: [], skipped: 'no author email' }
  }

  // 回查 discussions 拿未解决议题详情
  const discussions = await deps.getMergeRequestDiscussions(projectId, mrIid)
  const unresolved: UnresolvedDiscussion[] = []
  for (const d of discussions) {
    for (const n of d.notes) {
      if (n.resolvable && !n.resolved) {
        unresolved.push({ body: n.body, url: n.web_url || mr.web_url })
      }
    }
  }

  const assigneeNames = mr.assignees.map((a) => `${a.name}（@${a.username}）`).join('、')
  const { subject, html } = renderUnresolvedMail({
    mrTitle: mr.title,
    mrIid: mr.iid,
    projectPath,
    sourceBranch: mr.source_branch,
    targetBranch: mr.target_branch,
    assigneeNames,
    unresolvedCount: unresolved.length,
    discussions: unresolved,
    mrUrl: mr.web_url,
    tbIds,
  })
  log?.info?.('note-notify sending unresolved', {
    key,
    to: authorEmail,
    unresolvedCount: unresolved.length,
    subject,
  })
  try {
    await sendMailWithRetry(mailer, { to: [authorEmail], subject, html }, log, retryDelays)
  } catch (err) {
    log?.error?.('note-notify unresolved mail failed after retries', {
      key,
      error: err instanceof Error ? err.message : String(err),
    })
  }
  store.mark(key, {
    action: 'unresolved',
    to: [authorEmail],
    unresolvedCount: unresolved.length,
    subject,
    sentAt: new Date().toISOString(),
  })
  return { action: 'unresolved', notified: [authorEmail] }
}
