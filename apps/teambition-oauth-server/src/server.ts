import Fastify, { type FastifyInstance } from 'fastify'
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { type ServerConfig, loadConfig } from './config'
import { getAppToken, exchangeUserId } from './oauth'

/** oauth 依赖接口（便于测试注入 mock）。 */
export interface OauthDeps {
  getAppToken: typeof getAppToken
  exchangeUserId: typeof exchangeUserId
}

const defaultDeps: OauthDeps = { getAppToken, exchangeUserId }

/**
 * 构建 Fastify 实例（便于测试注入依赖）。
 * @param config 服务配置（appId/appSecret/apiBase/port）
 * @param deps oauth 依赖注入（测试用 mock）
 */
export const buildServer = (
  config: ServerConfig,
  deps: OauthDeps = defaultDeps,
): FastifyInstance => {
  const app = Fastify({ logger: false })

  app.get('/healthz', async () => ({ status: 'ok' }))

  /** POST /auth/exchange — SSO code 换 userId（登录时用一次）。 */
  app.post('/auth/exchange', async (req, reply) => {
    const { code } = req.body as { code?: string }
    if (!code) return reply.code(400).send({ error: '缺少 code' })
    try {
      const appToken = await deps.getAppToken(config.appId, config.appSecret, config.apiBase)
      const result = await deps.exchangeUserId(appToken.appToken, code, config.apiBase)
      return result
    } catch (err) {
      return reply.code(502).send({ error: (err as Error).message })
    }
  })

  /** GET /auth/appToken — 换 appToken 返回给 CLI（每次独立，不复用）。 */
  app.get('/auth/appToken', async (_req, reply) => {
    try {
      const result = await deps.getAppToken(config.appId, config.appSecret, config.apiBase)
      return result
    } catch (err) {
      return reply.code(502).send({ error: (err as Error).message })
    }
  })

  return app
}

const start = async (): Promise<void> => {
  const config = loadConfig()
  const app = buildServer(config)
  try {
    await app.listen({ port: config.port, host: '0.0.0.0' })
    console.log(`teambition-oauth-server listening on :${config.port}`)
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
