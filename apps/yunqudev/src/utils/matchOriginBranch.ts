export interface MatchResult {
  /** 最佳推荐(无候选时 undefined) */
  best?: string
  /** 全部候选(按相关度降序,best 在首位) */
  candidates: string[]
}

/**
 * 解析迭代名:去 xxx_v 前缀 → _ 切分 → 首段 = 版本号。返回 { version, isLts }。
 * 例:QueryX_v5.9.1_LTS → { version:'5.9.1', isLts:true }
 * 无 xxx_v 前缀 → version undefined。
 */
function parseSprintName(sprintName: string): { version?: string; isLts: boolean } {
  const stripped = sprintName.replace(/^[^_]+_v/, '')
  if (stripped === sprintName) return { isLts: false } // 无 xxx_v 前缀,提取失败
  const segments = stripped.split('_').filter(Boolean)
  if (segments.length === 0) return { isLts: false }
  return { version: segments[0], isLts: segments.includes('LTS') }
}

/**
 * 按迭代名智能匹配远程 release 分支,给出推荐 originBranch。
 * 只匹配 release-* 开头的远程分支(去 origin/ 前缀)。
 * LTS + 候选含 release-<版本号> → 精确 best;否则版本号子串匹配排序。
 * @param sprintName 迭代名称(如 QueryX_v5.9.1_LTS)
 * @param remoteBranches 远程分支全名数组(如 ['origin/release-5.9.1', 'origin/main'])
 */
export function matchOriginBranch(sprintName: string, remoteBranches: string[]): MatchResult {
  const { version, isLts } = parseSprintName(sprintName)
  if (!version) return { candidates: [] }

  // 只取 release-* 开头,去 origin/ 前缀
  const releaseBranches = remoteBranches
    .map((b) => b.replace(/^origin\//, ''))
    .filter((b) => b.startsWith('release-'))

  // 含版本号子串的候选
  const matched = releaseBranches.filter((b) => b.includes(version))

  if (matched.length === 0) return { candidates: [] }

  const exact = `release-${version}`
  // 排序:精确等于最高优;否则按版本号在分支名中的位置(indexOf 越小越前)
  const sorted = [...matched].sort((a, b) => {
    if (a === exact) return -1
    if (b === exact) return 1
    return a.indexOf(version) - b.indexOf(version)
  })

  // best: LTS 时若含精确匹配则取精确;否则取排序首项
  let best: string | undefined
  if (isLts && matched.includes(exact)) {
    best = exact
  } else {
    best = sorted[0]
  }

  // candidates 去重,best 在首位
  const candidates =
    best && sorted[0] !== best ? [best, ...sorted.filter((b) => b !== best)] : sorted

  return { best, candidates }
}
