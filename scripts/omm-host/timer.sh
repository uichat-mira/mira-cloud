#!/usr/bin/env bash
# Run the backup under the same host lock as deployment. A replaced release
# cannot dispatch a backup for another revision.
set -Eeuo pipefail
[[ "$1" =~ ^[0-9a-f]{40}$ && "$(id -u)" == 0 ]]
dir=/etc/systemd/system
unit=mira-cloud-private-backup
for file in "$dir/$unit.service" "$dir/$unit.timer"; do
  if [[ -e "$file" ]]; then grep -Fxq '# Managed by Mira Cloud private deployment' "$file"; fi
done
cat > "$dir/$unit.service" <<SERVICE
# Managed by Mira Cloud private deployment
[Unit]
Description=Encrypted OMM backup
After=docker.service
[Service]
Type=oneshot
UMask=0077
TimeoutStartSec=15min
ExecStart=/bin/bash /opt/mira-cloud/staging/$1/source/scripts/omm-recovery/host-backup.sh $1
SERVICE
cat > "$dir/$unit.timer" <<'TIMER'
# Managed by Mira Cloud private deployment
[Unit]
Description=Schedule encrypted OMM backup
[Timer]
OnCalendar=*-*-* *:12,42:00
AccuracySec=10s
Persistent=true
[Install]
WantedBy=timers.target
TIMER
chmod 0644 "$dir/$unit.service" "$dir/$unit.timer"
systemctl daemon-reload
systemctl enable --now "$unit.timer"
systemctl is-active --quiet "$unit.timer"
