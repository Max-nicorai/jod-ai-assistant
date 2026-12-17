#!/usr/bin/env bash
# PREPARE A NEW SERVER (Ubuntu 24.04), once. Run it on the server as the "ubuntu" user, without sudo:
#
#   bash setup-server.sh
#
# It installs swap, Node 22, Docker, Caddy and git, sets up the web address and the "jod" service, and clones
# the project. Safe to run again: it skips what's already there and never deletes anything.
# It doesn't start the app: the first deploy from GitHub Actions does (see docs/HOSTING.md).
set -euo pipefail

DOMAIN="${DOMAIN:-jod-test.duckdns.org}"
REPO="${REPO:-git@github.com:Max-nicorai/jod-ai-assistant.git}"
APP_DIR="$HOME/jod-ai-assistant" # deploy.sh and the GitHub workflow use the same folder
NODE_MAJOR=22
DEPLOY_KEY="$HOME/.ssh/github_deploy"

say() { printf '\n== %s\n' "$*"; }
apt_install() { sudo env DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a apt-get -o DPkg::Lock::Timeout=300 install -y -q "$@"; }
apt_update() { sudo apt-get -o DPkg::Lock::Timeout=300 update -q; }

[ "$(id -u)" -ne 0 ] || { echo "Run this as the ubuntu user, without sudo."; exit 1; }
. /etc/os-release
[ "$ID" = ubuntu ] || { echo "This script is for Ubuntu; this is $PRETTY_NAME. Are you on the server?"; exit 1; }

say "1/6 Swap (2 GB of extra memory on the disk, so a build can't run out)"
if [ -n "$(swapon --show --noheadings)" ]; then
  echo "Already there."
else
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile >/dev/null
  sudo swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

say "2/6 Where to download Node, Docker and Caddy from (their own official addresses)"
apt_update
apt_install ca-certificates curl gnupg git
sudo install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | sudo gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | sudo gpg --dearmor --yes -o /etc/apt/keyrings/caddy.gpg
sudo chmod a+r /etc/apt/keyrings/*.gpg
arch="$(dpkg --print-architecture)"
echo "deb [arch=$arch signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_$NODE_MAJOR.x nodistro main" |
  sudo tee /etc/apt/sources.list.d/nodesource.list >/dev/null
echo "deb [arch=$arch signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" |
  sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
echo "deb [signed-by=/etc/apt/keyrings/caddy.gpg] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main" |
  sudo tee /etc/apt/sources.list.d/caddy.list >/dev/null
apt_update

say "3/6 Node $NODE_MAJOR, Docker and Caddy"
apt_install nodejs docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin caddy
sudo usermod -aG docker "$USER" # use Docker without sudo (from the next login on)

say "4/6 The web address: https://$DOMAIN -> the app on port 3000"
sudo tee /etc/caddy/Caddyfile >/dev/null <<CADDY
$DOMAIN {
	reverse_proxy localhost:3000
}
CADDY
sudo systemctl enable --now caddy
sudo systemctl reload caddy

say "5/6 The \"jod\" service: keeps the app running, also after a crash or a restart of the server"
# NODE_ENV=production: errors never show the code to visitors. ExecStartPre: the database first, then the app.
sudo tee /etc/systemd/system/jod.service >/dev/null <<UNIT
[Unit]
Description=JOD AI Assistant
Requires=docker.service
After=network-online.target docker.service
Wants=network-online.target

[Service]
User=$USER
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
ExecStartPre=/usr/bin/docker compose up -d --wait
ExecStart=/usr/bin/npm start
Restart=always
RestartSec=5
TimeoutStartSec=300
SuccessExitStatus=143

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable jod # starts with the server; the first deploy starts it now

say "6/6 The project's code"
if [ -d "$APP_DIR/.git" ]; then
  echo "Already there."
else
  # A key of the server's own, which can only READ this one repository.
  install -d -m 700 "$HOME/.ssh"
  [ -f "$DEPLOY_KEY" ] || ssh-keygen -q -t ed25519 -N '' -C jod-server -f "$DEPLOY_KEY"
  # GitHub's published key, so the server can't be sent to a fake GitHub.
  github='github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl'
  grep -qxF "$github" "$HOME/.ssh/known_hosts" 2>/dev/null || echo "$github" >>"$HOME/.ssh/known_hosts"
  ssh_command="ssh -i $DEPLOY_KEY -o IdentitiesOnly=yes"
  if ! GIT_SSH_COMMAND="$ssh_command" git ls-remote "$REPO" HEAD >/dev/null 2>&1; then
    cat <<NEXT

Almost done. GitHub doesn't know this server yet:

  1. Copy this whole line (it's the public half: safe to share):

$(cat "$DEPLOY_KEY.pub")

  2. On GitHub: the repository -> Settings -> Deploy keys -> Add deploy key.
     Title: jod-test server. Paste the line. Leave "Allow write access" OFF.
  3. Run this script again:  bash setup-server.sh
NEXT
    exit 1
  fi
  GIT_SSH_COMMAND="$ssh_command" git clone --branch main "$REPO" "$APP_DIR"
  git -C "$APP_DIR" config core.sshCommand "$ssh_command"
fi

say "The server is ready"
echo "Node $(node --version), $(docker --version | cut -d, -f1), Caddy $(caddy version | cut -d' ' -f1)"
echo "Next: the first deploy, from GitHub (docs/HOSTING.md). Until then https://$DOMAIN shows an error: that's normal."
