#!/usr/bin/env bash
# 打包部署 tarball：先 bundle，再打包 dist 产物 + 配置模板 + 部署文件 + README + package.json。
set -euo pipefail
cd "$(dirname "$0")/.."

tsx scripts/build.ts
version=$(node -p "require('./package.json').version")

tar -czf "dist/gitlab-webhook-${version}.tar.gz" \
  dist/server.bundle.js \
  dist/package.json \
  config.example.json \
  deploy \
  README.md \
  package.json

echo "packed: dist/gitlab-webhook-${version}.tar.gz"
