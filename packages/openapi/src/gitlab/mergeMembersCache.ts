import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { getMergeMembers } from './getMergeMembers'
import type { MergeMember } from '../types'

export interface MergeMembersCacheOptions {
  /** 完整缓存文件路径（由调用方决定，如 join(PLUGIN_ROOT,'cache','gitlab','merge-members.json')）。 */
  cacheFile: string
  /** 缓存有效期，默认 7 天。 */
  ttlMs?: number
}

export interface MergeMembersCacheEntry {
  fetchedAt: string
  members: MergeMember[]
}

export interface MergeMembersCacheResult {
  members: MergeMember[]
  source: 'cache' | 'fresh' | 'stale-fallback'
}

export type MergeMembersFetcher = (projectId: string) => Promise<MergeMember[]>

export interface MergeMembersCache {
  /**
   * 取有合并权限的成员：命中且未过期 → 返回缓存；否则回源并落盘。
   * 回源抛错但存在旧缓存时降级返回旧缓存（source='stale-fallback'），
   * 避免瞬时网络 / 接口故障阻断 MR；无任何缓存则向上抛错。
   * @param projectId GitLab 项目 ID
   * @param opts.force 强制回源（对应 --refresh）；fetcher 可注入回源函数（默认真实 getMergeMembers，供测试替换）
   */
  get(
    projectId: string,
    opts?: { force?: boolean; fetcher?: MergeMembersFetcher },
  ): Promise<MergeMembersCacheResult>
}

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000

/**
 * 创建「有合并权限成员」持久缓存实例。
 *
 * 缓存文件路径由调用方注入（openapi 包不假设自身物理位置，无 __dirname 上溯），
 * 落盘按 project_id 分键、原子写（*.tmp + rename）、回源失败降级旧缓存。
 */
export function createMergeMembersCache(opts: MergeMembersCacheOptions): MergeMembersCache {
  const { cacheFile, ttlMs = DEFAULT_TTL_MS } = opts

  /** 读取整份缓存（按 project_id 分键）。文件缺失 / 损坏返回空对象。 */
  function readAll(): Record<string, MergeMembersCacheEntry> {
    if (!existsSync(cacheFile)) return {}
    try {
      return JSON.parse(readFileSync(cacheFile, 'utf8'))
    } catch {
      return {}
    }
  }

  /** 原子写整份缓存：先写 *.tmp 再 rename，避免并发 / 中断产生半写文件。 */
  function writeAll(data: Record<string, MergeMembersCacheEntry>): void {
    mkdirSync(dirname(cacheFile), { recursive: true })
    const tmp = `${cacheFile}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
    renameSync(tmp, cacheFile)
  }

  /** 判断单条缓存是否仍在有效期内。fetchedAt 缺失 / 非法 → 视为失效。 */
  function isFresh(entry: MergeMembersCacheEntry | undefined): boolean {
    if (!entry || typeof entry.fetchedAt !== 'string') return false
    const ts = Date.parse(entry.fetchedAt)
    if (Number.isNaN(ts)) return false
    return Date.now() - ts < ttlMs
  }

  return {
    async get(projectId, { force = false, fetcher = getMergeMembers } = {}) {
      const all = readAll()
      const entry = all[projectId]
      if (!force && isFresh(entry)) {
        return { members: entry.members, source: 'cache' }
      }
      try {
        const members = await fetcher(projectId)
        all[projectId] = { fetchedAt: new Date().toISOString(), members }
        try {
          writeAll(all)
        } catch {
          // 落盘失败不影响本次返回，下次仍会回源
        }
        return { members, source: 'fresh' }
      } catch (err) {
        if (entry && Array.isArray(entry.members)) {
          return { members: entry.members, source: 'stale-fallback' }
        }
        throw err
      }
    },
  }
}
