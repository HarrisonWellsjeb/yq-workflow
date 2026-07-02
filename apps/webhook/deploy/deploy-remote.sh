#!/usr/bin/env bash
#
# deploy-remote.sh — 服务器端部署脚本（由 deploy.sh 自动调用，也可手动执行）
#
set -euo pipefail

DEPLOY_DIR="${WEBHOOK_DIR:-$HOME/gitlab-webhook}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

# 找到最新镜像文件
IMAGE_FILE="$(ls -t "$SCRIPT_DIR"/gitlab-webhook-image-*.tar.gz 2>/dev/null | head -1)"
if [[ -z "$IMAGE_FILE" ]]; then
  echo "✗ 未找到镜像文件"
  exit 1
fi
VERSION=$(basename "$IMAGE_FILE" | sed -n 's/.*-\([0-9]*\.[0-9]*\.[0-9]*\)\.tar\.gz/\1/p')

echo "=== webhook 服务器端部署 ==="
echo "部署目录: $DEPLOY_DIR"
echo "版本:     $VERSION"
echo ""

# ── 前置检查 ────────────────────────────────────────────────
if ! command -v docker &>/dev/null; then
  echo "✗ Docker 未安装"
  exit 1
fi

mkdir -p "$DEPLOY_DIR"
cd "$DEPLOY_DIR"

# ── 导入镜像 ────────────────────────────────────────────────
echo ">> 导入镜像..."
docker load < "$IMAGE_FILE"
echo "✓ 镜像导入完成"

# ── 配置文件（首次创建，后续保留） ──────────────────────────
if [[ ! -f config.local.json ]]; then
  cp "$SCRIPT_DIR/config.example.json" config.local.json
  FIRST_RUN=true
  echo "✓ 已创建 config.local.json"
else
  echo "✓ config.local.json 已存在，保留"
  FIRST_RUN=false
fi

# ── compose 文件 ────────────────────────────────────────────
cp "$SCRIPT_DIR/docker-compose.yml" .
echo "✓ docker-compose.yml 已更新"

# ── 注册 webhook-cli ────────────────────────────────────────
cp "$SCRIPT_DIR/webhook-cli" "$DEPLOY_DIR/webhook-cli"
chmod +x "$DEPLOY_DIR/webhook-cli"
if [[ -w /usr/local/bin ]]; then
  cp "$SCRIPT_DIR/webhook-cli" /usr/local/bin/webhook-cli
else
  sudo cp "$SCRIPT_DIR/webhook-cli" /usr/local/bin/webhook-cli 2>/dev/null && \
    sudo chmod +x /usr/local/bin/webhook-cli || \
    echo "⚠ 注册 PATH 失败，手动: sudo cp webhook-cli /usr/local/bin/"
fi
echo "✓ webhook-cli 已注册"

# ── 首次部署：提示填配置 ────────────────────────────────────
if [[ "$FIRST_RUN" == "true" ]]; then
  echo ""
  echo "════════════════════════════════════════════"
  echo " ⚠ 首次部署：请先填写配置再启动"
  echo "   vim $DEPLOY_DIR/config.local.json"
  echo ""
  echo " 填好后执行："
  echo "   bash $SCRIPT_DIR/deploy-remote.sh"
  echo "════════════════════════════════════════════"
  exit 0
fi

# ── 启动 ────────────────────────────────────────────────────
echo ">> 启动服务..."
docker compose up -d
sleep 2

# ── 健康检查 ────────────────────────────────────────────────
echo ">> 健康检查..."
if curl -sf http://localhost:3000/healthz &>/dev/null; then
  echo "✓ 服务正常: $(curl -s http://localhost:3000/healthz)"
else
  echo "⚠ 健康检查失败: docker compose logs --tail=20"
fi

echo ""
echo "  状态:  docker compose ps"
echo "  日志:  docker compose logs -f"
echo "  配置:  webhook-cli show"
