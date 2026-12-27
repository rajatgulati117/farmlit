#!/usr/bin/env bash
# Sets up the Farmlit voice service on a fresh Ubuntu 24.04 server.
# Give it to EC2 as user data, or run it as root. Safe to run again.
# It holds no keys: `sudo farmlit-keys` asks for them afterwards.
set -euxo pipefail

REPO=https://github.com/rajatgulati117/farmlit
APP=/opt/farmlit
SERVICE=$APP/services/voice-agent

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y caddy git curl ca-certificates python3-venv

# Room to install and to survive a busy moment on a server with little memory.
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
  swapon /swapfile
fi

id farmlit 2>/dev/null || useradd --system --create-home --shell /usr/sbin/nologin farmlit
if [ ! -x /usr/local/bin/uv ]; then
  python3 -m venv /opt/uv && /opt/uv/bin/pip install uv==0.9.18
  ln -sf /opt/uv/bin/uv /usr/local/bin/uv
fi

if [ ! -d $APP/.git ]; then
  install -d -o farmlit -g farmlit $APP
  sudo -u farmlit git clone --depth 1 $REPO $APP
fi
sudo -Hu farmlit bash -c "cd $SERVICE && uv sync --frozen --no-dev"

install -d -m 700 /etc/farmlit
[ -f /etc/farmlit/site.env ] || cat > /etc/farmlit/site.env <<'EOF'
# The sites allowed to start calls, separated by commas.
FARMLIT_WEB_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
# 0 requires sign-in. 1 also lets people who have not signed in start a few calls.
FARMLIT_ALLOW_GUESTS=0
EOF

install -m 755 $SERVICE/deploy/farmlit-address $SERVICE/deploy/farmlit-keys $SERVICE/deploy/farmlit-update /usr/local/bin/
install -m 644 $SERVICE/deploy/farmlit-voice.service $SERVICE/deploy/farmlit-address.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable farmlit-voice farmlit-address caddy
farmlit-address
[ -f /etc/farmlit/keys.env ] && systemctl restart farmlit-voice
echo "Farmlit is installed. Next: sudo farmlit-keys"
