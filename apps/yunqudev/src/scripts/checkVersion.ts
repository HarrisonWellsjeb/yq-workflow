#!/usr/bin/env node
/**
 * 版本检查（CLI 入口）：
 *   - 读取本地插件版本，git ls-remote 查询远程最新 tag；
 *   - 远程 > 本地 → stdout 输出更新提示文本（供 plugin 读取后展示给用户）；
 *   - 远程 <= 本地或检查失败 → stdout 空。
 *
 * 网络/git 不可达时静默退出（不阻断任何流程）。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = join(__dirname, '..')
const REPO_URL = 'http://yunqutech.gitlab.com/common/tools/yunqu-workflow/yunqudev-plugin.git'

/** 语义化版本比较：a > b 返回 1，a < b 返回 -1，相等返回 0。非合法版本降级为字符串比较。 */
function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map(Number)
  const pb = b.replace(/^v/, '').split('.').map(Number)
  if (pa.some(isNaN) || pb.some(isNaN)) return a < b ? -1 : a > b ? 1 : 0
  for (let i = 0; i < 3; i++) {
    const va = pa[i] ?? 0
    const vb = pb[i] ?? 0
    if (va > vb) return 1
    if (va < vb) return -1
  }
  return 0
}

try {
  const pkg = JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8')) as {
    version?: string
  }
  const localVersion = pkg.version ?? '0.0.0'

  const res = spawnSync('git', ['ls-remote', '--tags', REPO_URL, 'v*'], {
    encoding: 'utf8',
    timeout: 5000,
  })
  if (res.status !== 0 || !res.stdout.trim()) process.exit(0)

  const tags = res.stdout
    .trim()
    .split('\n')
    .map((line) => line.replace(/^.*refs\/tags\//, '').replace(/\^\{\}$/, ''))
    .filter((t) => /^v\d+\.\d+\.\d+$/.test(t))

  const latestTag = tags.sort(compareSemver).at(-1)
  if (!latestTag) process.exit(0)

  if (compareSemver(latestTag, `v${localVersion}`) > 0) {
    console.log(
      `检测到插件有新版本：${latestTag}（当前 v${localVersion}）。请更新插件：说「更新插件」或「yunqudev 更新」。`,
    )
  }
} catch {
  // 网络/git 不可达，静默
}
