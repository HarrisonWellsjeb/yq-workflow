#!/usr/bin/env bash
# publish-plugin — 将 apps/yunqudev/dist/opencode/ 产物发布到独立插件仓库。
#
# 插件仓库根目录 = dist/opencode/ 内容（纯产物，无源码）：
#   plugin.js  scripts/  assets/  .agents/skills/yunqudev/SKILL.md  package.json  README.md  INSTALL.md
#
# 用户通过 git URL 模式安装：
#   "plugin": ["yunqudev-plugin@git+http://yunqutech.gitlab.com/common/tools/yunqu-workflow/yunqudev-plugin.git"]
#
# 用法：
#   pnpm --filter @yq-workflow/yunqudev build   # 先构建，确保 dist 最新
#   bash scripts/publish-plugin.sh              # 发布到远程仓库
#
# 发布即一个新 commit（保留完整历史，版本可追溯，不 force push）。
set -euo pipefail

cd "$(dirname "$0")/.."

DIST_DIR="apps/yunqudev/dist/opencode"
REMOTE="http://yunqutech.gitlab.com/common/tools/yunqu-workflow/yunqudev-plugin.git"
BRANCH="main"

if [ ! -d "$DIST_DIR" ]; then
  echo "错误：$DIST_DIR 不存在，请先运行 pnpm --filter @yq-workflow/yunqudev build" >&2
  exit 1
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# clone 远程仓库（保留历史），若首次发布（空仓库）则 init 新仓库
if git clone -b "$BRANCH" "$REMOTE" "$TMP" 2>/dev/null; then
  echo "已 clone 远程仓库 ($BRANCH)"
else
  echo "远程仓库为空或不存在，初始化新仓库"
  cd "$TMP"
  git init
  git symbolic-ref HEAD refs/heads/"$BRANCH"
  cd - >/dev/null
fi

# 用本地 dist/opencode/ 内容覆盖 clone 出的工作区（含删除已不存在的文件）
rsync -a --delete --exclude '.git' "$DIST_DIR"/ "$TMP"/

cd "$TMP"
git add -A

# 无变更则跳过
if git diff --cached --quiet; then
  echo "无变更，跳过发布"
  exit 0
fi

VERSION=$(node -p "require('./package.json').version" 2>/dev/null || echo "")
git commit -m "publish yunqudev plugin${VERSION:+ v$VERSION}"

git remote add origin "$REMOTE" 2>/dev/null || true
echo "推送中... ($REMOTE)"
git push -u origin "$BRANCH"

# 打版本 tag（v{version}），用户可用 #v3.0.0 pin 版本
VERSION=$(node -p "require('./package.json').version" 2>/dev/null || echo "")
if [ -n "$VERSION" ]; then
  TAG="v$VERSION"
  if git rev-parse "$TAG" >/dev/null 2>&1; then
    echo "tag $TAG 已存在,跳过打 tag (如需覆盖请先 git tag -d $TAG 并推送 :refs/tags/$TAG)"
  else
    git tag "$TAG"
    git push origin "$TAG"
    echo "已打 tag $TAG (用户安装 pin 版本: #...git#$TAG)"
  fi
fi

echo "完成: $REMOTE"
