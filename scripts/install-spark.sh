#!/usr/bin/env bash
set -euo pipefail

# One-command installer for standalone Spark Flow + native C++/CUDA Tela (MiniMax-H3) on NVIDIA DGX Spark (sm_121).
# Zero Imagination Studio and zero ComfyUI required.
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/GrandeVx/spark-flow/main/scripts/install-spark.sh | sudo bash

SPARK_FLOW_REPO="${SPARK_FLOW_REPO:-https://github.com/GrandeVx/spark-flow.git}"
SPARK_FLOW_DIR="${SPARK_FLOW_DIR:-/opt/ai/spark-flow}"
TELA_REPO="${TELA_REPO:-https://github.com/sfumato-ai/tela.git}"
TELA_COMMIT="${TELA_COMMIT:-53120f8}"
TELA_DIR="${TELA_DIR:-/opt/ai/tela}"
DATA_DIR="${DATA_DIR:-/srv/ai/spark-flow/data}"
SERVICE_USER="${SERVICE_USER:-${SUDO_USER:-$(whoami)}}"
PORT="${PORT:-7880}"

log() { printf '\n[spark-flow] %s\n' "$*"; }
die() { printf '\n[spark-flow] ERROR: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Run this installer with sudo (needed for /opt/ai, /srv/ai and systemd)."

log "1/6 Checking system prerequisites (CUDA, cmake, g++, ffmpeg, git)..."
for cmd in git cmake g++ nvcc ffmpeg ffprobe; do
  command -v "$cmd" >/dev/null 2>&1 || die "Missing required tool: $cmd"
done

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/^v//' | cut -d. -f1)" -lt 24 ]; then
  log "Installing Node.js 24 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi

if ! command -v pnpm >/dev/null 2>&1; then
  log "Installing pnpm..."
  npm install -g pnpm@10
fi

log "2/6 Installing Spark Flow into $SPARK_FLOW_DIR..."
mkdir -p /opt/ai "$DATA_DIR"/{flows,media,thumbs,latents,models}
if [ -d "$SPARK_FLOW_DIR/.git" ]; then
  git -C "$SPARK_FLOW_DIR" fetch --all --prune
  git -C "$SPARK_FLOW_DIR" checkout main
  git -C "$SPARK_FLOW_DIR" pull --ff-only origin main
else
  rm -rf "$SPARK_FLOW_DIR"
  git clone --branch main --single-branch "$SPARK_FLOW_REPO" "$SPARK_FLOW_DIR"
fi

chown -R "$SERVICE_USER:$SERVICE_USER" "$SPARK_FLOW_DIR" "$DATA_DIR"

log "3/6 Building Spark Flow web UI..."
su - "$SERVICE_USER" -c "cd '$SPARK_FLOW_DIR' && pnpm install --frozen-lockfile && pnpm --filter @spark-flow/web build"

log "4/6 Cloning, patching, and compiling native Tela H3 engine for DGX Spark (sm_121)..."
if [ ! -d "$TELA_DIR/.git" ]; then
  rm -rf "$TELA_DIR"
  git clone "$TELA_REPO" "$TELA_DIR"
fi
git -C "$TELA_DIR" fetch origin
git -C "$TELA_DIR" checkout --force "$TELA_COMMIT"
git -C "$TELA_DIR" reset --hard "$TELA_COMMIT"
git -C "$TELA_DIR" apply "$SPARK_FLOW_DIR/patches/tela_dynamic_precision.patch"

cmake -S "$TELA_DIR/native" -B "$TELA_DIR/native/build/sm121" \
  -G "Unix Makefiles" \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_CUDA_ARCHITECTURES=121 \
  -DH3_TESTS=OFF
cmake --build "$TELA_DIR/native/build/sm121" -j "$(nproc)"
chown -R "$SERVICE_USER:$SERVICE_USER" "$TELA_DIR"

TELA_BIN="$TELA_DIR/native/build/sm121/h3"
[ -x "$TELA_BIN" ] || die "Tela build finished but binary not found at $TELA_BIN"

log "5/6 Writing /etc/spark-flow.env and installing systemd service..."
TS_IP="$(tailscale ip -4 2>/dev/null | head -n 1 || true)"
HOST_BIND="${TS_IP:-0.0.0.0}"
HOST_NAME="$(hostname -s 2>/dev/null || echo spark)"
ALLOWED="${HOST_NAME},127.0.0.1,localhost"
if [ -n "$TS_IP" ]; then
  ALLOWED="${ALLOWED},${TS_IP}"
fi

cat > /etc/spark-flow.env <<EOF
HOST=${HOST_BIND}
PORT=${PORT}
ALLOWED_HOSTS=${ALLOWED}
DATA_DIR=${DATA_DIR}
WEB_DIR=${SPARK_FLOW_DIR}/apps/web/dist
TELA_BIN=${TELA_BIN}
TELA_MODELS_DIR=${DATA_DIR}/models/tela-h3-codecs
LATENT_CACHE_MAX_MB=2048
EOF
chmod 0644 /etc/spark-flow.env

cat > /etc/systemd/system/spark-flow.service <<EOF
[Unit]
Description=Spark Flow (Native Tela H3 Video & Image Studio)
Wants=network-online.target
After=network-online.target tailscaled.service

[Service]
Type=simple
User=${SERVICE_USER}
Group=${SERVICE_USER}
WorkingDirectory=${SPARK_FLOW_DIR}/apps/server
EnvironmentFile=/etc/spark-flow.env
ExecStart=$(command -v node) --import tsx src/index.ts
Restart=on-failure
RestartSec=5
RestartPreventExitStatus=78
TimeoutStopSec=15
ProtectSystem=strict
ReadWritePaths=${DATA_DIR}
ProtectHome=read-only
PrivateTmp=true
UMask=0027

[Install]
WantedBy=multi-user.target
EOF

log "6/6 Enabling and starting spark-flow.service..."
systemctl daemon-reload
systemctl enable --now spark-flow.service
sleep 1
systemctl is-active --quiet spark-flow.service || die "spark-flow.service failed to start — check: journalctl -u spark-flow.service -n 40"

log "Installation complete!"
echo "Open Spark Flow at: http://${HOST_BIND}:${PORT}"
echo "Next step: open the Models page in your browser to download the H3 Shared Codecs + INT4/INT8/BF16 weights in 2 clicks, and configure your LLM endpoint if desired."
