#!/usr/bin/env bash
# Install an isolated loopback release. This does not edit nginx or the legacy site.
set -euo pipefail
umask 077
case "${1:-}" in
  qa) name=zimage-native-qa;port=17982;;
  stage) name=zimage-native;port=17981;;
  *) exit 2;;
esac
digest=${2:?Expected full artifact SHA256}
[[ "$digest" =~ ^[0-9a-f]{64}$ ]]
root=/opt/$name
etc=/etc/$name
state=/var/lib/$name
node=/opt/zimage/trusted-toolchain/node-v24.19.0-linux-x64/bin/node
tag=${digest:0:16}
release="$root/releases/$tag"
bundle="$release.tar.gz"
test "$(id -u)" = 0 && test -x "$node"
test -d /opt/zimage && test -d /opt/jumoon
test -f "$bundle" && test ! -L "$bundle" && test "$(stat -c %u "$bundle")" = 0
echo "$digest  $bundle" | sha256sum -c -
test "$(docker inspect --format '{{index .Config.Labels "org.zimage.native"}}' "$name-db")" = "$name"
test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$name-db")" = none
exec 9>"$etc/install.lock"
flock -n 9
if [[ ! -d "$release" ]]; then
  staging=$(mktemp -d "$root/releases/unpack.XXXXXX")
  tar -xzf "$bundle" --no-same-owner --same-permissions -C "$staging"
  test -f "$staging/apps/web/server.js"
  if [[ "$1" = stage ]]; then test ! -e "$staging/apps/web/scripts/native-integration.mjs"; fi
  chmod 0755 "$staging"
  mv -T "$staging" "$release"
fi
build_id=$(cat "$release/apps/web/.next/BUILD_ID")
[[ "$build_id" =~ ^[a-f0-9]{40}$ ]] || { echo 'Rebuild with a full ZIMAGE_BUILD_SHA' >&2; exit 1; }
base=(systemd-run -q --collect --wait --pipe -p "User=$name" -p "Group=$name" -p NoNewPrivileges=yes
  -p PrivateTmp=yes -p ProtectHome=yes -p ProtectSystem=strict -p MemoryMax=168M -p MemorySwapMax=32M
  -p CPUQuota=50% -p TimeoutStopSec=15 -p RuntimeMaxSec=150 -p "WorkingDirectory=$release/apps/web")
# Optional per-instance codec, never taken from PATH or a submitted file.
# Verify ownership through the executable and test pixel parity as the unit
# user before touching the database or replacing the existing service.
decoder=
if [[ -e "$root/tools/djpeg" || -L "$root/tools/djpeg" ]]; then
  for path in "$root" "$root/tools" "$root/tools/djpeg"; do
    [[ ! -L "$path" && $(stat -c %u "$path") = 0 ]] || exit 1
    mode=$(stat -c %a "$path")
    (( (8#$mode & 06022) == 0 )) || exit 1
  done
  [[ -f "$root/tools/djpeg" && -x "$root/tools/djpeg" ]] || exit 1
  decoder="$root/tools/djpeg"
fi
"${base[@]}" -p "Environment=ZIMAGE_NATIVE_DJPEG=$decoder" /usr/bin/python3 -IB scripts/native-raster.py --check
"${base[@]}" -p "EnvironmentFile=$etc/bootstrap.env" "$node" scripts/native-migrate.mjs
"${base[@]}" -p "EnvironmentFile=$etc/runtime.env" "$node" scripts/native-admin.mjs check

unit() {
  local suffix=$1 program=$2 heap=$3 max=$4 render_flags='' file_advice=0
  if [[ -z "$suffix" ]]; then
    render_flags='--expose-gc'
    # Only use the system GNU tool, never PATH or an uploaded program.
    if [[ -f /usr/bin/dd && -x /usr/bin/dd && ! -L /usr/bin/dd &&
          "$(stat -c '%u:%a' /usr/bin/dd)" == 0:755 ]] &&
       "${base[@]}" /usr/bin/dd if=server.js iflag=nocache count=0 status=none; then
      file_advice=1
    fi
  fi
  local target="/etc/systemd/system/$name$suffix.service"
  if [[ -e "$target" ]]; then grep -Fqx "# Managed by ZImage native $name" "$target"; fi
  test ! -L "$target"
  cat >"$target.new" <<UNIT
# Managed by ZImage native $name
[Unit]
Description=ZImage independent backend $name$suffix
After=docker.service network.target
Requires=docker.service
StartLimitIntervalSec=120
StartLimitBurst=3

[Service]
User=$name
Group=$name
WorkingDirectory=$root/current/apps/web
EnvironmentFile=$etc/runtime.env
EnvironmentFile=-$etc/network.env
EnvironmentFile=-$etc/provider.env
EnvironmentFile=-$etc/features.env
EnvironmentFile=$root/current-id.env
Environment=ZIMAGE_NATIVE_PYTHON=/usr/bin/python3
Environment=ZIMAGE_NATIVE_DJPEG=$decoder
Environment=ZIMAGE_NATIVE_API_MIB=$max
Environment=ZIMAGE_NATIVE_FILE_ADVICE=$file_advice
Environment=MALLOC_ARENA_MAX=2 MALLOC_MMAP_THRESHOLD_=131072 MALLOC_TRIM_THRESHOLD_=131072
ExecStart=$node $render_flags --max-old-space-size=$heap --max-semi-space-size=4 $program
SuccessExitStatus=143
Restart=on-failure
RestartSec=8
TimeoutStopSec=130
UMask=0077
# Host swappiness is zero. A lower MemoryHigh would stall the entire host
# reclaiming anonymous pages that cannot be evicted. Admit work before decode.
MemoryMax=${max}M
MemorySwapMax=0
OOMPolicy=stop
CPUQuota=65%
TasksMax=48
Nice=8
OOMScoreAdjust=550
NoNewPrivileges=yes
CapabilityBoundingSet=
PrivateTmp=yes
PrivateDevices=yes
ProtectSystem=strict
ProtectHome=yes
ReadWritePaths=$state/objects
ProtectKernelTunables=yes
ProtectControlGroups=yes
ProtectKernelModules=yes
ProtectHostname=yes
ProtectClock=yes
ProtectProc=invisible
RestrictSUIDSGID=yes
RestrictRealtime=yes
RestrictNamespaces=yes
LockPersonality=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6

[Install]
WantedBy=multi-user.target
UNIT
  chmod 0644 "$target.new"
  mv -T "$target.new" "$target"
}
# Include the warm route set, source buffers and isolated raster helper.
# Use the identical ceiling for admission checks and cgroup enforcement.
unit '' server.js 128 336
unit '-worker' scripts/native-worker.cjs 108 184
systemctl daemon-reload
previous=$(readlink "$root/current" || true)
activate() {
  test -f "$1/apps/web/server.js"
  ln -s "$1" "$root/next-$$"
  mv -T "$root/next-$$" "$root/current"
  local version
  version=$(cat "$1/apps/web/.next/BUILD_ID")
  [[ "$version" =~ ^[a-f0-9]{40}$ ]] || return 1
  printf 'ZIMAGE_BUILD_SHA=%s\n' "$version" >"$root/current-id.env"
  systemctl restart "$name.service" || return 1
  for i in {1..30}; do
    if curl -qsS --max-time 3 --noproxy '*' -f "http://127.0.0.1:$port/api/health/ready" 2>/dev/null |grep -Fq "$version"; then
      curl -qsS --max-time 5 --noproxy '*' -f "http://127.0.0.1:$port/api/meta" |grep -Fq "$version" || return 1
      curl -qsS --max-time 5 --noproxy '*' -f "http://127.0.0.1:$port/api/public-config" >/dev/null || return 1
      systemctl restart "$name-worker.service" || return 1
      return 0
    fi
    sleep 1
  done
  return 1
}
if ! activate "$release"; then
  echo 'Candidate failed admission' >&2
  if [[ -n "$previous" && "$previous" != "$release" ]];then
    activate "$previous" || echo 'Previous service needs operator attention' >&2
  else
    systemctl stop "$name.service" "$name-worker.service"
  fi
  exit 1
fi
if [[ "$1" = stage ]]; then systemctl enable "$name.service" "$name-worker.service"; fi
systemctl is-active "$name.service" "$name-worker.service"
ss -Hlnpt "sport = :$port" |awk '{print $4}'
echo "Validated $name $tag"
