#!/bin/sh
set -eu
umask 077
[ "$#" -eq 2 ] || { echo 'usage: deploy/prepare.sh REVIEWED.bundle SANDBOX_DOMAIN' >&2; exit 2; }
[ ! -e .env ] && [ ! -e state ] && [ ! -e secrets ] || { echo 'Existing setup; refusing overwrite' >&2; exit 1; }
case "$2" in *[!a-zA-Z0-9.-]*|''|.*|*.) echo 'Invalid domain' >&2; exit 1;; esac
printf '%s  %s\n' 520111a2b44d1292703d8be45f370a3983196f442a57beacef9293826e7aebfe "$1" | sha256sum -c -
mkdir -p state/private state/published secrets
chmod 755 state state/published
chmod 700 state/private secrets
cp "$1" secrets/receiver.bundle
chmod 444 secrets/receiver.bundle
python3 - <<'PY'
import pathlib,secrets
for name in ('tim','jason'):
 p=pathlib.Path('secrets')/(name+'_password'); p.write_text(secrets.token_urlsafe(36)+'\n'); p.chmod(0o444)
PY
printf 'SANDBOX_DOMAIN=%s\nOPERATOR_UID=%s\nOPERATOR_GID=%s\n' "$2" "$(id -u)" "$(id -g)" > .env
[ "$(id -u)" != 0 ] || echo 'Warning: use an unprivileged deployment account for operator isolation.' >&2
echo 'Prepared. Credentials are in secrets/; distribute privately. No formal run started.'
