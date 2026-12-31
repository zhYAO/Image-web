#!/usr/bin/env bash
# Package an isolated, secret-free Next standalone build. Run at repository root.
set -euo pipefail
umask 077
output=${1:?Supply a new .tar.gz output path}
if [[ -e "$output" || $# -gt 2 || ( "${2:-}" != "" && "${2:-}" != "--qa" ) ]]; then exit 2; fi
test -f apps/web/.next/standalone/apps/web/server.js
[[ "$(cat apps/web/.next/BUILD_ID)" =~ ^[0-9a-f]{40}$ ]] || { echo 'Build with ZIMAGE_BUILD_SHA set to the exact commit' >&2; exit 1; }
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cp -R apps/web/.next/standalone/. "$work/"
cp -R apps/web/.next/static "$work/apps/web/.next/static"
cp -R apps/web/public "$work/apps/web/public"
mkdir -p "$work/ops/aliyun/native" "$work/supabase" "$work/apps/web/scripts"
cp -R supabase/migrations "$work/supabase/"
cp -R ops/aliyun/native/{bootstrap.sql,migrations} "$work/ops/aliyun/native/"
cp apps/web/scripts/native-raster.py "$work/apps/web/scripts/"
node apps/web/scripts/build-native-tools.mjs "$work/apps/web/scripts"
if [[ "${2:-}" = "--qa" ]]; then
  apps/web/node_modules/.bin/esbuild apps/web/scripts/native-integration.mjs --platform=node --target=node24 \
    --bundle --format=esm --external:pg --external:nodemailer --outfile="$work/apps/web/scripts/native-integration.mjs"
fi
python3 -B - "$work" <<'PY'
import os, pathlib, stat, sys
root = pathlib.Path(sys.argv[1]).resolve()
for p in root.rglob('*'):
    if p.name.startswith('.env') or p.suffix in ('.node','.pem','.key','.log','.sql.gz') or p.name == '.DS_Store':
        raise SystemExit('Unexpected file in release: ' + p.name)
    if p.is_symlink():
        if os.path.isabs(os.readlink(p)) or not p.resolve().is_relative_to(root):
            raise SystemExit('External link in standalone release')
    elif p.is_file():
        p.chmod(0o644)
    elif p.is_dir():
        p.chmod(0o755)
    else:
        raise SystemExit('Unexpected file type')
root.chmod(0o755)
PY
COPYFILE_DISABLE=1 tar --no-xattrs -czf "$output" -C "$work" .
openssl dgst -sha256 "$output"
