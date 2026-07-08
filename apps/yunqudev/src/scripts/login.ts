#!/usr/bin/env node
/**
 * login — Teambition SSO 登录，换取 userAccessToken 并写入本地。
 *
 * 流程：起本地临时 HTTP server → 拼 SSO URL → 打开浏览器 → 收 code → 调 broker 换 token → 写本地。
 *
 * 环境变量/配置：
 *   TB_BROKER_URL — OAuth Server 地址（如 http://10.0.0.5:3001），必填
 *   TB_APP_ID — Teambition 应用 ID（SSO URL 用，非机密），必填
 *
 * 退出码：0 成功；1 错误。
 */
import { createServer, type Server } from 'node:http'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { saveUserToken } from '@yq-workflow/teambition'

const API_BASE = 'https://open.teambition.com/api'
const FIXED_PORT = 17380

/** 读 APP_ID（从 secrets.json teambition 段，非机密）。 */
function getAppId(): string {
  const secretsFile = join(homedir(), '.yq-workflow', 'secrets.json')
  if (existsSync(secretsFile)) {
    try {
      const raw = JSON.parse(readFileSync(secretsFile, 'utf8')) as {
        teambition?: { APP_ID?: string }
      }
      if (raw.teambition?.APP_ID) return raw.teambition.APP_ID
    } catch {
      /* 忽略解析错误，回落到环境变量 */
    }
  }
  const envAppId = process.env.TB_APP_ID
  if (envAppId) return envAppId
  throw new Error(
    '缺少 APP_ID：请在 ~/.yq-workflow/secrets.json 的 teambition.APP_ID 填写，或设 TB_APP_ID 环境变量',
  )
}

/** 读 broker URL（从环境变量）。 */
function getBrokerUrl(): string {
  const url = process.env.TB_BROKER_URL
  if (!url)
    throw new Error('缺少 TB_BROKER_URL 环境变量（OAuth Server 地址，如 http://10.0.0.5:3001）')
  return url
}

/** 获取本地 server 端口（server.listen 就绪后调用）。 */
function getPort(server: Server): number {
  const addr = server.address()
  return addr && typeof addr === 'object' ? addr.port : 0
}

/** 平台无关打开浏览器。 */
function openBrowser(url: string): void {
  const cmd =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open'
  try {
    spawn(cmd, [url], { detached: true, stdio: 'ignore' }).unref()
  } catch {
    console.error(`无法自动打开浏览器，请手动访问：\n${url}`)
  }
}

/** 主流程。 */
async function main(): Promise<void> {
  const appId = getAppId()
  const brokerUrl = getBrokerUrl()

  // 1. 起本地临时 server，监听就绪后拼 SSO URL 并打开浏览器，等待回调收 code
  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (url.pathname !== '/callback') {
        res.writeHead(404)
        res.end('not found')
        return
      }
      const authCode = url.searchParams.get('code')
      if (!authCode) {
        res.writeHead(400)
        res.end('missing code')
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end('<html><body><h1>登录成功，可关闭此页面</h1></body></html>')
      server.close()
      resolve(authCode)
    })
    server.on('error', reject)
    server.listen(FIXED_PORT, '127.0.0.1', () => {
      const redirectUri = `http://127.0.0.1:${FIXED_PORT}/callback`
      const state = Math.random().toString(36).slice(2)
      const ssoUrl = `${API_BASE}/oauth/sso?app_id=${encodeURIComponent(appId)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`
      console.error(`SSO URL: ${ssoUrl}`)
      openBrowser(ssoUrl)
      console.error('浏览器已打开，请在浏览器中完成 Teambition 登录...')
    })
  })

  // 2. 调 broker 换 token
  console.error('收到授权码，正在换取 token...')
  const res = await fetch(`${brokerUrl}/auth/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`换取 token 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const tokenData = (await res.json()) as {
    accessToken: string
    refreshToken: string
    userId: string
    expiresIn: number
  }

  // 3. 写本地
  saveUserToken({
    brokerUrl,
    accessToken: tokenData.accessToken,
    refreshToken: tokenData.refreshToken,
    userId: tokenData.userId,
    expireAt: Date.now() + tokenData.expiresIn * 1000,
  })

  console.error(`登录成功！userId=${tokenData.userId}`)
}

main().catch((err) => {
  console.error(`错误：${(err as Error).message}`)
  process.exit(1)
})
