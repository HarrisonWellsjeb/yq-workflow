import Fastify, { type FastifyInstance } from 'fastify'
import { realpathSync } from 'node:fs'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { loadConfig, type WebhookConfig } from './config'
import { verifyToken } from './webhook/verifyToken'
import { isMergeEvent } from './webhook/isMergeEvent'
import { isMergeableEvent } from './webhook/isMergeableEvent'
import { parseTbIds } from './webhook/parseTbIds'
import { handleMerge } from './webhook/handleMerge'
import { handleMergeableNotify } from './webhook/handleMergeableNotify'
import { isReviewNoteEvent } from './webhook/isReviewNoteEvent'
import { handleReviewNote, type MrDetailRef, type DiscussionRef } from './webhook/handleReviewNote'
import { createProcessedStore, type ProcessedStore } from './util/processedStore'
import { createMailer, type Mailer } from './service/mailer'
import { createLog, type Logger } from './util/log'
import { type TeambitionApi } from './webhook/handleMerge'
import * as teambition from '@yq-workflow/teambition'
import { getMergeRequestDetail, getMergeRequestDiscussions, getUser } from '@yq-workflow/gitlab'

interface GitlabMergePayload {
  object_kind?: string
  project?: { id?: string | number; web_url?: string }
  object_attributes?: {
    iid?: number | string
    title?: string
    action?: string
    state?: string
    merge_commit_sha?: string
    url?: string
    last_commit?: { title?: string }
  }
}

export interface ServerDeps {
  /** 测试注入 teambition 接口；缺省用 @yq-workflow/teambition 真实实现 */
  teambition?: TeambitionApi
  store?: ProcessedStore
  /** 可合并通知幂等存储；缺省用 createProcessedStore(mergeable-notified.json) */
  notifyStore?: ProcessedStore
  /** 测试注入 mailer；缺省在 config.email 存在时用 createMailer */
  mailer?: Mailer
  /** 测试注入 GitLab MR 详情 fetcher；缺省用 @yq-workflow/gitlab */
  getMergeRequestDetail?: (projectId: string, mrIid: string | number) => Promise<MrDetailRef>
  /** 测试注入 GitLab MR 议题 fetcher；缺省用 @yq-workflow/gitlab */
  getMergeRequestDiscussions?: (
    projectId: string,
    mrIid: string | number,
  ) => Promise<DiscussionRef[]>
  /** 测试注入 GitLab 用户 fetcher；缺省用 @yq-workflow/gitlab */
  getUser?: (
    userId: number,
  ) => Promise<{ id: number; email: string; username: string; name: string }>
  log?: Logger
}

/**
 * 构建 Fastify 实例（便于测试注入依赖）。
 * @param config 已加载的 webhook 配置
 * @param deps 测试用注入（teambition / store / notifyStore / mailer / log）
 */
export const buildServer = (config: WebhookConfig, deps: ServerDeps = {}): FastifyInstance => {
  const log = deps.log || createLog()
  const store = deps.store || createProcessedStore(config.processedFile)
  const notifyStore =
    deps.notifyStore ||
    createProcessedStore(fileURLToPath(new URL('../data/mergeable-notified.json', import.meta.url)))
  const mailer = deps.mailer || (config.email ? createMailer(config.email) : undefined)
  const tb = deps.teambition || (teambition as TeambitionApi)
  const getMrDetail = deps.getMergeRequestDetail ?? getMergeRequestDetail
  const getMrDiscussions = deps.getMergeRequestDiscussions ?? getMergeRequestDiscussions
  const getUserFn = deps.getUser ?? getUser
  const app = Fastify({ logger: false })

  app.get('/healthz', async () => ({ status: 'ok' }))

  app.post('/webhook', async (req, reply) => {
    const tokenHeader = req.headers['x-gitlab-token']
    const received = Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader
    const payload = req.body as Record<string, unknown> | undefined
    const eventKind =
      (req.headers['x-gitlab-event'] as string) || payload?.['object_kind'] || 'unknown'
    const action = (payload?.['object_attributes'] as { action?: string } | undefined)?.action
    const mergeStatus = (payload?.['object_attributes'] as { merge_status?: string } | undefined)
      ?.merge_status
    const state = (payload?.['object_attributes'] as { state?: string } | undefined)?.state
    log.info('webhook received', { eventKind, action, state, mergeStatus })

    if (
      !verifyToken(received, config.gitlab?.webhookSecret, { requireToken: config.requireToken })
    ) {
      log.warn('webhook token invalid', { eventKind })
      return reply.code(401).send({ error: 'invalid token' })
    }

    const mrPayload = payload as GitlabMergePayload

    if (isMergeEvent(mrPayload)) {
      const a = mrPayload.object_attributes
      const key = `${mrPayload.project?.id}:${a?.iid}:${a?.merge_commit_sha}`
      if (store.has(key)) {
        return { skipped: 'already processed' }
      }

      const lastCommitTitle = a?.last_commit?.title || ''
      const mrTitle = a?.title || ''
      const tbIds = parseTbIds(`${lastCommitTitle} ${mrTitle}`)

      const mrUrl = a?.url || `${mrPayload.project?.web_url || ''}/-/merge_requests/${a?.iid ?? ''}`
      const mrIid = a?.iid ?? ''
      const mrLink = mrUrl ? `[MR!${mrIid}](${mrUrl})` : ''

      const note = mrIid ? `[MR!${mrIid}]已合并，任务自动流转` : config.tfsUpdateNote
      const result = await handleMerge(tbIds, {
        teambition: tb,
        statusNames: config.statusNames,
        tfsUpdateNote: note,
        mrLink,
        log,
      })
      store.mark(key, { tbIds, result })

      log.info('处理完成', {
        key,
        success: result.success,
        skipped: result.skipped,
        failed: result.failed.length,
      })
      return { processed: true, ...result }
    }

    if (isMergeableEvent(mrPayload)) {
      if (!mailer || !config.email) {
        log.info('mergeable-notify disabled: no email config')
        return { skipped: 'mergeable-notify disabled: no email config' }
      }
      const result = await handleMergeableNotify(mrPayload, { mailer, store: notifyStore, log })
      return { processed: true, ...result }
    }

    if (isReviewNoteEvent(mrPayload)) {
      if (!mailer || !config.email) {
        log.info('note-notify disabled: no email config')
        return { skipped: 'note-notify disabled: no email config' }
      }
      const result = await handleReviewNote(mrPayload, {
        mailer,
        store: notifyStore,
        log,
        getMergeRequestDetail: getMrDetail,
        getMergeRequestDiscussions: getMrDiscussions,
        getUser: getUserFn,
      })
      return { processed: true, ...result }
    }

    return { skipped: 'not a merge event' }
  })

  app.setNotFoundHandler(async (req) => {
    log.warn('webhook 404', { url: req.url, method: req.method })
    return { error: 'not found' }
  })

  return app
}

const start = async (): Promise<void> => {
  const config = loadConfig()
  const app = buildServer(config)
  try {
    await app.listen({ port: config.port, host: '0.0.0.0' })
    console.log(`gitlab-webhook listening on :${config.port}`)
  } catch (e) {
    console.error(e)
    process.exit(1)
  }
}

const isMain = (): boolean => {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
  } catch {
    return false
  }
}
if (isMain()) start()
