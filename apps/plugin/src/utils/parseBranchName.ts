/**
 * 解析研发分支名 {type}-{version}-{ticket} → { type, version, ticket }。
 * 规范见 docs/branch-name.md:type ∈ {dev, fix};version 为版本号(可含客制化后缀如 hzbank);
 * ticket 为 `<4位大写>-<编号>`(即 docs 的 tb-id)。不符合规范返回 null。
 */
export interface ParsedBranch {
  type: 'dev' | 'fix'
  version: string
  ticket: string
}

export const parseBranchName = (branch: string): ParsedBranch | null => {
  const m = branch.match(/^(dev|fix)-(.+)-([A-Z]{4}-\d+)$/)
  if (!m) return null
  return { type: m[1] as 'dev' | 'fix', version: m[2], ticket: m[3] }
}
