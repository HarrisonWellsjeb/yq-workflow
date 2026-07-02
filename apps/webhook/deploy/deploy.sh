#!/usr/bin/env bash
#
# deploy.sh — webhook 开发机一键打包上传部署
#
# 用法：
#   bash deploy.sh <server>            # 构建并部署到指定服务器
#   bash deploy.sh <server> --build    # 强制重新构建镜像
#
set -euo pipefail

SERVER="${1:?用法: bash deploy.sh <server> [--build]}"
shift || true
FORCE_BUILD=false
for arg in "$@"; do
  case "$arg" in
    --build) FORCE_BUILD=true ;;
  esac
done

DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$DIR"
VERSION="$(node -p "require('./package.json').version")"
IMAGE="gitlab-webhook:${VERSION}"
TARBALL="dist/gitlab-webhook-image-${VERSION}.tar.gz"

# ── 1. 构建镜像（不存在或 --build 时） ──────────────────────
if [[ "$FORCE_BUILD" == "true" ]] || ! docker image inspect "$IMAGE" &>/dev/null; then
  echo ">> 构建镜像..."
  pnpm --filter @yq-workflow/webhook docker
else
  echo "✓ 镜像已存在: $IMAGE"
fi

# ── 2. 打包部署文件为单个 tarball ───────────────────────────
STAGE="/tmp/yq-webhook-deploy"
rm -rf "$STAGE" && mkdir -p "$STAGE"
cp "$TARBALL" "$STAGE/"
cp docker-compose.yml "$STAGE/"
cp config.example.json "$STAGE/"
cp deploy/webhook-cli "$STAGE/"
cp deploy/deploy-remote.sh "$STAGE/"

echo ">> 打包部署文件..."
tar -czf "/tmp/yq-webhook-deploy.tar.gz" -C /tmp yq-webhook-deploy

# ── 3. 上传并在服务器执行 ───────────────────────────────────
echo ">> 上传到 $SERVER..."
scp "/tmp/yq-webhook-deploy.tar.gz" "$SERVER:"

# 清理本地临时文件
rm -rf "$STAGE" "/tmp/yq-webhook-deploy.tar.gz"

echo ">> 远程部署..."
ssh "$SERVER" "bash -s" <<'REMOTE'
set -euo pipefail
cd ~

# 解压
tar -xzf yq-webhook-deploy.tar.gz
cd yq-webhook-deploy

# 执行服务器端部署脚本
bash deploy-remote.sh

# 清理临时文件
cd ~ && rm -rf yq-webhook-deploy yq-webhook-deploy.tar.gz
REMOTE

echo ""
echo "=== 部署完成 ==="
echo "  状态:  ssh $SERVER 'docker compose -f ~/gitlab-webhook/docker-compose.yml ps'"
echo "  日志:  ssh $SERVER 'docker compose -f ~/gitlab-webhook/docker-compose.yml logs -f'"
echo "  配置:  ssh $SERVER 'webhook-cli show'"
