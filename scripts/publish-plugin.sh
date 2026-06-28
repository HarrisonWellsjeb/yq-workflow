#!/usr/bin/env bash
# publish-plugin — 将 apps/plugin/dist/ 产物发布到插件仓库（dist-only，无源码）。
#
# 插件仓库根目录 = dist/ 内容：
#   .claude-plugin/{plugin.json, marketplace.json(source:./)}
#   hooks/*.js  scripts/*.js  utils/*.js  skills/  assets/  package.json
#
# 用法：
#   pnpm build                          # 先构建，确保 dist/ 最新
#   bash scripts/publish-plugin.sh      # 发布到远程仓库
#
# 首次发布前，需在 GitLab 上手动创建空仓库 yunqudev-plugin。
set -euo pipefail

cd "$(dirname "$0")/.."

DIST_DIR="apps/plugin/dist"
REMOTE="http://yunqutech.gitlab.com/jie.bao/yunqudev-plugin.git"
BRANCH="main"

if [ ! -d "$DIST_DIR" ]; then
  echo "错误：$DIST_DIR 不存在，请先运行 pnpm build" >&2
  exit 1
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# 拷贝 dist/ 全部内容到临时目录
cp -r "$DIST_DIR"/. "$TMP"/

cd "$TMP"
git init -b "$BRANCH"
git add -A

VERSION=$(node -p "require('./package.json').type" 2>/dev/null && cat .claude-plugin/plugin.json | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).version" 2>/dev/null || echo "")
git commit -m "publish yunqudev plugin${VERSION:+ v$VERSION}" --allow-empty

git remote add origin "$REMOTE"
echo "推送中... ($REMOTE)"
git push -u origin "$BRANCH" --force
echo "完成：$REMOTE"
