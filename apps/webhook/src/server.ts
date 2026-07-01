import Fastify, { type FastifyInstance } from 'fastify'
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { loadConfig, type WebhookConfig } from './config'
import { verifyToken } from './webhook/verifyToken'
import { isMergeEvent } from './webhook/isMergeEvent'
import { parseTbIds } from './webhook/parseTbIds'
import { handleMerge } from './webhook/handleMerge'
import { createProcessedStore, type ProcessedStore } from './util/processedStore'
import { createLog, type Logger } from './util/log'
import { type TeambitionApi } from './webhook/handleMerge'
import * as teambition from '@yq-workflow/teambition'

interface GitlabMergePayload {
  object_kind?: string
  project?: { id?: string | number }
  user?: { id?: number | string }
  object_attributes?: {
    iid?: number | string
    action?: string
    state?: string
    merge_commit_sha?: string
    title?: string
  }
}

export interface ServerDeps {
  /** 测试注入 teambition 接口；缺省用 @yq-workflow/teambition 真实实现 */
  teambition?: TeambitionApi
  store?: ProcessedStore
  log?: Logger
}

/**
 * 构建 Fastify 实例（便于测试注入依赖）。
 * @param config 已加载的 webhook 配置
 * @param deps 测试用注入（teambition / store / log）
 */
export const buildServer = (config: WebhookConfig, deps: ServerDeps = {}): FastifyInstance => {
  const log = deps.log || createLog()
  const store = deps.store || createProcessedStore(config.processedFile)
  const tb = deps.teambition || (teambition as TeambitionApi)
  const userMap = config.userMap || {}
  const app = Fastify({ logger: false })

  app.get('/healthz', async () => ({ status: 'ok' }))

  app.post('/webhook', async (req, reply) => {
    const tokenHeader = req.headers['x-gitlab-token']
    const received = Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader
    if (
      !verifyToken(received, config.gitlab?.webhookSecret, { requireToken: config.requireToken })
    ) {
      return reply.code(401).send({ error: 'invalid token' })
    }

    const payload = req.body as GitlabMergePayload
    if (!isMergeEvent(payload)) {
      return { skipped: 'not a merge event' }
    }

    const a = payload.object_attributes
    const key = `${payload.project?.id}:${a?.iid}:${a?.merge_commit_sha}`
    if (store.has(key)) {
      return { skipped: 'already processed' }
    }

    const glUserId = String(payload?.user?.id ?? '')
    const operatorId = glUserId && userMap[glUserId] ? userMap[glUserId] : undefined
    if (glUserId) {
      log.info('MR 操作人映射', { glUserId, tbUserId: operatorId || '未配置(使用默认)' })
    }

    const result = await handleMerge(payload, {
      teambition: tb,
      statusNames: config.statusNames,
      tfsUpdateNote: config.tfsUpdateNote,
      operatorId,
      log,
    })
    store.mark(key, { tbIds: parseTbIds(a?.title), result })

    log.info('处理完成', { key, success: result.success, failed: result.failed.length })
    return { processed: true, ...result }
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

// 作为入口脚本直接运行时启动。
// 用 realpath 规范化 argv[1] 再转 file URL，避免 /tmp 等 symlink 导致
// 与 import.meta.url（Node 已解析为真实路径）不一致而漏判 start。
const isMain = (): boolean => {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
  } catch {
    return false
  }
}
if (isMain()) start()
