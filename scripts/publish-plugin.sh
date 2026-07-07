#!/usr/bin/env bash
# publish-plugin — 将 apps/yunqudev/dist/opencode/ 产物发布到独立插件仓库。
#
# 插件仓库根目录 = dist/opencode/ 内容（纯产物，无源码）：
#   plugin.js  scripts/  assets/  .agents/skills/yunqudev/SKILL.md  package.json
#
# 用户通过 git URL 模式安装：
#   "plugin": ["@yq-workflow/yunqudev@git+http://yunqutech.gitlab.com/jie.bao/yunqudev-plugin.git"]
#
# 用法：
#   pnpm --filter @yq-workflow/yunqudev build   # 先构建，确保 dist 最新
#   bash scripts/publish-plugin.sh              # 发布到远程仓库
#
# 首次发布前，需在 GitLab 上手动创建空仓库 yunqudev-plugin.git。
set -euo pipefail

cd "$(dirname "$0")/.."

DIST_DIR="apps/yunqudev/dist/opencode"
REMOTE="http://yunqutech.gitlab.com/jie.bao/yunqudev-plugin.git"
BRANCH="main"

if [ ! -d "$DIST_DIR" ]; then
  echo "错误：$DIST_DIR 不存在，请先运行 pnpm --filter @yq-workflow/yunqudev build" >&2
  exit 1
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# 拷贝 dist/opencode/ 全部内容到临时目录（成为插件仓库根）
cp -r "$DIST_DIR"/. "$TMP"/

cd "$TMP"
git init -b "$BRANCH"
git add -A

VERSION=$(node -p "require('./package.json').version" 2>/dev/null || echo "")
git commit -m "publish yunqudev plugin${VERSION:+ v$VERSION}" --allow-empty

git remote add origin "$REMOTE"
echo "推送中... ($REMOTE)"
git push -u origin "$BRANCH" --force
echo "完成：$REMOTE"
