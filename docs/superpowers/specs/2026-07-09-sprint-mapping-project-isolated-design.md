# sprintId 映射表项目隔离 + 智能 originBranch 推荐

**日期:** 2026-07-09
**状态:** 设计已确认,待实现

## 背景与动机

两个问题合并修复:

1. **映射表全局共享 + 入 git**:`apps/yunqudev/assets/sprintId2branch.md` 随插件 build 分发给所有用户,且源码仓库里硬编码了两条映射(5.9.1、5.7.1)。导致用户"第一次切某迭代分支"时可能命中别人的映射而**不被询问**,或拿到错误 originBranch。
2. **缺映射时 AI 可能自己决定**:`code=2` 时 SKILL.md 要求询问用户,但 AI 有时会自己猜。需要确保**绝对询问**,且询问时**智能推荐**匹配度最高的远程分支,降低用户认知负担。

## 方案

### 改动 1:映射表迁移到项目级、不入 git

把 `assets/sprintId2branch.md`(插件包内、随 build 分发、入 git)迁移到 `<项目根>/.yunqudev/cache/sprintId2branch.md`(已 gitignore、每个项目独立)。

- `createBranch.ts` 的 `sprintMapPath` 从 `assets/` 改为 `resolveCacheDir()/sprintId2branch.md`
- 文件不存在时 `findOriginBranch` 返回 undefined(走 code=2 询问),首次 append 时自动 `mkdirSync` 创建
- 删除 `apps/yunqudev/assets/sprintId2branch.md` 文件
- `build.ts` 移除 `assets/` 拷贝逻辑(`assets/` 目录下只有这一个文件)

### 改动 2:新增 Teambition sprint 查询 API

在 `packages/teambition` 新增 `searchSprint.ts`:

```ts
export const searchSprint = async (
  projectId: string,
  opts?: { sprintIds?: string; q?: string; operatorId?: string },
): Promise<unknown>
```

调 `GET /v3/project/{projectId}/sprint/search?sprintIds=<id>`。返回 `{ result: [{ id, name, ... }] }`。task.json 同时有 `projectId` + `sprintId`,够用。

### 改动 3:缺映射时智能推荐 originBranch

新建纯函数 `matchOriginBranch(sprintName, remoteBranches): MatchResult`:

**LTS 精确匹配规则:**
- 迭代名形如 `QueryX_v5.9.1_LTS`
- 去掉第一组 `xxx_v` 前缀(正则 `/^[^_]+_v/`):剩 `5.9.1_LTS`
- 按 `_` 分割取第一段 = 版本号 `5.9.1`
- 带 `_LTS` 后缀 → 精确匹配 `release-5.9.1`

**版本号子串匹配规则(非 LTS):**
- 从迭代名提取版本号(同上去前缀取首段,如 `5.9.1`)
- 远程分支名含该版本号子串 → 相关度高(如 `release-5.9.1`、`release-5.9.1-hzyh.7` 都含 `5.9.1`)
- 多个候选时:精确等于 `release-<版本号>` 的优先级最高;否则取分支名与版本号最长公共子串者

**返回结构:**
```ts
interface MatchResult {
  best?: string              // 最佳推荐(无候选时 undefined)
  candidates: string[]       // 全部候选(按相关度降序,best 在首位)
}
```

### 改动 4:createBranch code=2 时输出推荐

`createBranch.ts` 在缺映射(code=2 路径)时,**不只是报错**,还要:
1. 从 task.json 读 `projectId` + `sprintId`
2. 调 `searchSprint(projectId, { sprintIds })` 拿迭代名称
3. `git branch -r` 取远程分支列表
4. 调 `matchOriginBranch(sprintName, remoteBranches)` 算推荐
5. stderr 输出推荐 + 候选清单,退出 code=2

stderr 示例:
```
sprintId 69b1399173892c425f79d9b2 无映射。
迭代名称: QueryX_v5.9.1_LTS
推荐 originBranch: release-5.9.1 (LTS 精确匹配)
候选: release-5.9.1, release-5.9.1-hzyh.7, release-5.10.0
请用 --origin-branch <分支名> 提供。
```

AI 据 stderr 向用户提问时,把推荐作为默认选项呈现。

### 改动 5:SKILL.md 强化"必须询问"

在"切换分支"步明确:**code=2 时绝对不能自己决定 originBranch,必须询问用户**;并说明 stderr 里有推荐可参考。

## 文件结构

| 文件 | 责任 | 改动 |
|---|---|---|
| `packages/teambition/src/searchSprint.ts` | sprint 查询 API | 新建 |
| `packages/teambition/src/index.ts` | 导出 | 改 |
| `apps/yunqudev/src/utils/matchOriginBranch.ts` | LTS + 版本号匹配纯函数 | 新建 |
| `apps/yunqudev/src/utils/matchOriginBranch.test.ts` | 匹配算法测试 | 新建 |
| `apps/yunqudev/src/scripts/createBranch.ts` | 映射表路径改 cache;code=2 时输出推荐 | 改 |
| `apps/yunqudev/assets/sprintId2branch.md` | 删除 | 删 |
| `apps/yunqudev/scripts/build.ts` | 移除 assets 拷贝 | 改 |
| `apps/yunqudev/skills/yunqudev/SKILL.md` | 强化"必须询问" | 改 |

## 行为规则

### matchOriginBranch 算法

输入:`sprintName`(如 `QueryX_v5.9.1_LTS`)、`remoteBranches`(如 `['origin/release-5.9.1', 'origin/release-5.9.1-hzyh.7', 'origin/main']`)。

1. **提取版本号**:`sprintName.replace(/^[^_]+_v/, '').split('_')[0]`(去 `xxx_v` 前缀,取 `_` 首段)。提取失败(无 `_v` 前缀)→ 跳过精确匹配,只做子串。
2. **LTS 精确匹配**:若 sprintName 含 `_LTS`,且候选含 `release-<版本号>` → best = `release-<版本号>`。
3. **版本号子串匹配**:候选(去 `origin/` 前缀)含版本号子串 → 入候选集;`release-<版本号>` 精确匹配优先级最高;其余按版本号在分支名中的位置(开头 > 中间)排序。
4. **无候选**:返回 `{ candidates: [] }`,AI 让用户自由输入。

### createBranch code=2 输出

- 调 searchSprint 拿 sprintName(失败不阻断,只是无推荐)
- `git branch -r` 拿远程分支(失败不阻断)
- 调 matchOriginBranch 算推荐
- stderr 输出:sprintId、迭代名称、推荐(best)+ 候选清单
- 退出 code=2(行为不变,AI 据此询问)

## 不做的事(YAGNI)

- **不缓存迭代名称**(每次 code=2 现查,迭代名可能改)
- **不自动选择 best**(必须用户确认,哪怕推荐度 100%)
- **不支持非 release- 前缀的远程分支匹配**(只匹配 `release-*`)
- **不改 append 逻辑**(用户确认后仍 append 到项目级映射表,下次复用)

## 验证标准

1. `apps/yunqudev/assets/sprintId2branch.md` 不存在,build 不拷贝 assets
2. 新项目首次切分支:项目级映射表不存在 → code=2 + stderr 含迭代名/推荐/候选
3. LTS 迭代名 `QueryX_v5.9.1_LTS` → best = `release-5.9.1`
4. 非 LTS `QueryX_v5.9.1_hzyh` → 候选含 `5.9.1` 的分支,best 取精确匹配或最长子串
5. 用户回答后 append 到 `.yunqudev/cache/sprintId2branch.md`(项目级),同项目同迭代第二次不再问
6. 不同项目映射表独立,不串
7. SKILL.md 明确"必须询问用户,不能自己决定"
8. matchOriginBranch 单元测试覆盖 LTS / 非 LTS / 无候选 / 无版本号
