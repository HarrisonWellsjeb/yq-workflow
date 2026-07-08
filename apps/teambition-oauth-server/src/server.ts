import Fastify, { type FastifyInstance } from 'fastify'
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { type ServerConfig, loadConfig } from './config'
import { getAppToken, exchangeUserToken, refreshUserToken } from './oauth'

/** oauth 依赖接口（便于测试注入 mock）。 */
export interface OauthDeps {
  getAppToken: typeof getAppToken
  exchangeUserToken: typeof exchangeUserToken
  refreshUserToken: typeof refreshUserToken
}

const defaultDeps: OauthDeps = { getAppToken, exchangeUserToken, refreshUserToken }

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

  app.post('/auth/exchange', async (req, reply) => {
    const { code } = req.body as { code?: string }
    if (!code) return reply.code(400).send({ error: '缺少 code' })
    try {
      const appToken = await deps.getAppToken(config.appId, config.appSecret, config.apiBase)
      const result = await deps.exchangeUserToken(appToken.appToken, code, config.apiBase)
      return result
    } catch (err) {
      return reply.code(502).send({ error: (err as Error).message })
    }
  })

  app.post('/auth/refresh', async (req, reply) => {
    const { refreshToken } = req.body as { refreshToken?: string }
    if (!refreshToken) return reply.code(400).send({ error: '缺少 refreshToken' })
    try {
      const appToken = await deps.getAppToken(config.appId, config.appSecret, config.apiBase)
      const result = await deps.refreshUserToken(appToken.appToken, refreshToken, config.apiBase)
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
