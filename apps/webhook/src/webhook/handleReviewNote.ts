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

/** debounce 等待时间（毫秒），等 AI CR 所有评论发完 */
const DEFAULT_DEBOUNCE_MS = 2 * 60 * 1000

/** MR 详情（由调用方注入 fetcher，避免直接依赖 @yq-workflow/gitlab） */
export interface MrDetailRef {
  iid: number
  title: string
  state: string
  merge_status: string
  sha: string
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
  /** debounce 等待时间（毫秒），测试注入短值；缺省 120000（2 分钟） */
  debounceMs?: number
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
  action: 'debounced' | 'mergeable' | 'unresolved' | 'skipped'
  notified: string[]
  skipped?: string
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

// ── debounce 调度器 ──────────────────────────────────────────

/** mrIid → 定时器（进程级，重启丢失，可接受） */
const debounceTimers = new Map<number, NodeJS.Timeout>()

/**
 * 清除 MR 的 debounce 定时器（MR 合并/关闭时调用）。
 */
export const clearMrDebounce = (mrIid: number): void => {
  const timer = debounceTimers.get(mrIid)
  if (timer) {
    clearTimeout(timer)
    debounceTimers.delete(mrIid)
  }
}

// ── 核心处理（debounce 到期后执行） ──────────────────────────

/**
 * 回查 GitLab API 判断议题状态，按状态发两种邮件。
 * - 全部解决 + 可合并 → 发"待合并"邮件给 assignees（成功静默）
 * - 有未解决或有冲突 → 发"未解决"邮件给作者
 * - 邮件发送失败：重试 3 次，"待合并"全失败后通知作者
 * - 幂等：<类型>:<mrIid>:<headSha>（同一 commit 同一类型只发一次）
 */
const executeReviewCheck = async (
  payload: ReviewNotePayload,
  deps: HandleReviewNoteDeps,
): Promise<ReviewNoteResult> => {
  const { mailer, store, log } = deps
  const retryDelays = deps.retryDelays
  const projectId = String(payload.project.id)
  const mrIid = payload.merge_request.iid

  // 1. 回查 MR detail
  const mr = await deps.getMergeRequestDetail(projectId, mrIid)
  if (mr.state !== 'opened') {
    clearMrDebounce(mrIid)
    log?.info?.('note-notify skipped: MR not opened', { mrIid, state: mr.state })
    return { action: 'skipped', notified: [], skipped: `MR state=${mr.state}` }
  }

  const headSha = mr.sha || 'unknown'

  // 2. 回查 discussions（不信任 blocking_discussions_resolved，存在竞态）
  const discussions = await deps.getMergeRequestDiscussions(projectId, mrIid)
  const unresolved: UnresolvedDiscussion[] = []
  for (const d of discussions) {
    for (const n of d.notes) {
      if (n.resolvable && !n.resolved) {
        unresolved.push({ body: n.body, url: n.web_url || mr.web_url })
      }
    }
  }

  // 3. 确保用户 email 缓存就绪
  const cache = deps.userCache ?? createUserEmailCache({ fetcher: deps.getUser })
  const allUserIds = [...mr.assignees.map((a) => a.id), mr.author.id]
  await Promise.all(allUserIds.map((id) => cache.getEmail(id)))
  const cached = cache.all()
  const assigneeEmails = mr.assignees
    .map((a) => cached[a.id])
    .filter((e): e is string => typeof e === 'string' && e.length > 0)
  const authorEmail = cached[mr.author.id]

  const tbIds = parseTbIds(mr.title)
  const projectPath = payload.project.path_with_namespace || ''
  const isMergeable = mr.merge_status === 'can_be_merged'

  // 4. 判断 + 发邮件
  if (unresolved.length === 0 && isMergeable) {
    const idempotencyKey = `mergeable:${mrIid}:${headSha}`
    if (store.has(idempotencyKey)) {
      log?.info?.('note-notify skipped: already sent mergeable for this SHA', { idempotencyKey })
      return { action: 'skipped', notified: [], skipped: 'already sent mergeable' }
    }
    if (assigneeEmails.length === 0) {
      log?.info?.('note-notify skipped: no assignee emails', { mrIid })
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
    log?.info?.('note-notify sending mergeable', { idempotencyKey, to: assigneeEmails, subject })
    try {
      await sendMailWithRetry(mailer, { to: assigneeEmails, subject, html }, log, retryDelays)
    } catch (err) {
      log?.error?.('note-notify mergeable mail failed after retries', {
        idempotencyKey,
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
    store.mark(idempotencyKey, {
      action: 'mergeable',
      to: assigneeEmails,
      sha: headSha,
      subject,
      sentAt: new Date().toISOString(),
    })
    return { action: 'mergeable', notified: assigneeEmails }
  }

  // 有未解决或有冲突 → 发"未解决"给作者
  const idempotencyKey = `unresolved:${mrIid}:${headSha}`
  if (store.has(idempotencyKey)) {
    log?.info?.('note-notify skipped: already sent unresolved for this SHA', { idempotencyKey })
    return { action: 'skipped', notified: [], skipped: 'already sent unresolved' }
  }
  if (!authorEmail) {
    log?.info?.('note-notify skipped: no author email', { mrIid })
    return { action: 'skipped', notified: [], skipped: 'no author email' }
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
    idempotencyKey,
    to: authorEmail,
    unresolvedCount: unresolved.length,
    subject,
  })
  try {
    await sendMailWithRetry(mailer, { to: [authorEmail], subject, html }, log, retryDelays)
  } catch (err) {
    log?.error?.('note-notify unresolved mail failed after retries', {
      idempotencyKey,
      error: err instanceof Error ? err.message : String(err),
    })
  }
  store.mark(idempotencyKey, {
    action: 'unresolved',
    to: [authorEmail],
    sha: headSha,
    unresolvedCount: unresolved.length,
    subject,
    sentAt: new Date().toISOString(),
  })
  return { action: 'unresolved', notified: [authorEmail] }
}

/**
 * 处理评审评论事件（入口）。
 * 不立即回查——debounce 等待 debounceMs（默认 2 分钟），期间新的 note hook 重置计时器。
 * 最后一次 note 后 debounceMs 才执行回查，确保 AI CR 所有评论和议题都创建完。
 *
 * @param payload 满足 isReviewNoteEvent 的 webhook payload
 * @param deps mailer + store + fetchers + 可选参数
 * @returns 立即返回 `{ action: 'debounced' }`；实际处理结果在 debounce 到期后异步执行
 */
export const handleReviewNote = async (
  payload: ReviewNotePayload,
  deps: HandleReviewNoteDeps,
): Promise<ReviewNoteResult> => {
  const { log } = deps
  const debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS
  const mrIid = payload.merge_request.iid

  // 重置 debounce 定时器
  const existing = debounceTimers.get(mrIid)
  if (existing) clearTimeout(existing)

  log?.info?.('note-notify debounced', { mrIid, debounceMs })

  return new Promise((resolve) => {
    const timer = setTimeout(async () => {
      debounceTimers.delete(mrIid)
      try {
        await executeReviewCheck(payload, deps)
      } catch (err) {
        log?.error?.('note-notify executeReviewCheck failed', {
          mrIid,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }, debounceMs)
    debounceTimers.set(mrIid, timer)

    // 立即返回 debounced，不等定时器
    resolve({ action: 'debounced', notified: [] })
  })
}
