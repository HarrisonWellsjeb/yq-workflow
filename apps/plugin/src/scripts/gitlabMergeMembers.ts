import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { createMergeMembersCache } from '@yq-workflow/openapi'

const __dirname = dirname(fileURLToPath(import.meta.url))
// 缓存文件路径：PLUGIN_ROOT/cache/gitlab/merge-members.json（PLUGIN_ROOT 为 scripts 上一级）
const PLUGIN_ROOT = join(__dirname, '..')

try {
  // 1. project_id 由独立的 getGitlabProjectId.mjs CLI 解析（从 origin），子进程调用获取
  const r = spawnSync('node', [join(__dirname, 'getGitlabProjectId.mjs')], { encoding: 'utf8' })
  if (r.status !== 0) {
    console.error(`获取 project_id 失败：${r.stderr.trim()}`)
    process.exit(1)
  }
  const projectId = r.stdout.trim()

  // 过程信息走 stderr，结果走 stdout（管道友好）
  console.error(`projectId : ${projectId}`)

  // 2. 取有合并权限的成员：命中持久缓存即返回（7 天有效），否则回源并落盘；
  //    --refresh 强制回源刷新。stdout 仍为纯 JSON，模型消费形态不变。
  //    注：openapi 包已改为工厂模式，需先创建缓存实例（注入 cacheFile 路径）再调用 .get。
  const cache = createMergeMembersCache({
    cacheFile: join(PLUGIN_ROOT, 'cache', 'gitlab', 'merge-members.json'),
  })
  const force = process.argv.includes('--refresh')
  const { members, source } = await cache.get(projectId, { force })
  console.error(`成员来源 : ${source}${force ? '（--refresh 强制回源）' : ''}`)
  console.log(JSON.stringify(members))
} catch (err) {
  console.error(`错误：${(err as Error).message}`)
  process.exit(1)
}
