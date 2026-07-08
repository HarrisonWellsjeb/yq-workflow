import Fastify, { type FastifyInstance } from 'fastify'
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { type ServerConfig, loadConfig } from './config'
import { getAppToken, exchangeUserId } from './oauth'

/** OAuth 依赖接口（便于测试注入 mock）。 */
export interface OauthDeps {
  getAppToken: typeof getAppToken
  exchangeUserId: typeof exchangeUserId
  exchangeGitlabToken: typeof exchangeGitlabToken
}

/** 用 code 换 GitLab access_token（POST /oauth/token, standard OAuth2）。 */
export async function exchangeGitlabToken(
  appId: string,
  appSecret: string,
  code: string,
  redirectUri: string,
  apiBase: string,
): Promise<{ accessToken: string; tokenType: string }> {
  const params = new URLSearchParams({
    client_id: appId,
    client_secret: appSecret,
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  })
  const res = await fetch(`${apiBase}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`换取 GitLab access_token 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as { access_token?: string; token_type?: string }
  if (!data.access_token) throw new Error('换取 GitLab access_token 失败：响应缺少 access_token')
  return { accessToken: data.access_token, tokenType: data.token_type ?? 'Bearer' }
}

const defaultDeps: OauthDeps = { getAppToken, exchangeUserId, exchangeGitlabToken }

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

  /** POST /auth/gitlab/exchange — code 换 GitLab access_token。 */
  app.post('/auth/gitlab/exchange', async (req, reply) => {
    const { code, redirectUri } = req.body as { code?: string; redirectUri?: string }
    if (!code) return reply.code(400).send({ error: '缺少 code' })
    if (!redirectUri) return reply.code(400).send({ error: '缺少 redirectUri' })
    if (!config.gitlab.appId || !config.gitlab.appSecret) {
      return reply
        .code(500)
        .send({ error: 'GitLab OAuth 未配置（GITLAB_APP_ID/GITLAB_APP_SECRET）' })
    }
    try {
      const result = await deps.exchangeGitlabToken(
        config.gitlab.appId,
        config.gitlab.appSecret,
        code,
        redirectUri,
        config.gitlab.apiBase,
      )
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
