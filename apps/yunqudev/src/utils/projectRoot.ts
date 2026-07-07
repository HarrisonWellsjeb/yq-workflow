import { existsSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'

/**
 * 从起点目录向上查找项目根（含 .git 文件或目录的目录）；未找到回退到 start。
 * @param start 起点目录（默认 process.cwd()）
 * @returns 项目根绝对路径
 */
export function resolveProjectRoot(start: string = process.cwd()): string {
  let dir = resolve(start)
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return resolve(start)
    dir = parent
  }
}

/**
 * workflow 目录：<项目根>/.yunqudev/workflow。
 * @param start 起点目录（默认 process.cwd()）
 */
export function resolveWorkflowRoot(start: string = process.cwd()): string {
  return join(resolveProjectRoot(start), '.yunqudev', 'workflow')
}

/**
 * 项目级缓存目录：<项目根>/.yunqudev/cache。
 * @param start 起点目录（默认 process.cwd()）
 */
export function resolveCacheDir(start: string = process.cwd()): string {
  return join(resolveProjectRoot(start), '.yunqudev', 'cache')
}
