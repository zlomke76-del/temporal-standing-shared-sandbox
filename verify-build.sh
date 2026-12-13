#!/bin/sh
set -eu
bundle=$(realpath "$1")
root="$2"
commit=d38cf7e5a007a98d08ffa90a0b1713be23d24d2c
printf '%s  %s\n' 520111a2b44d1292703d8be45f370a3983196f442a57beacef9293826e7aebfe "$bundle" | sha256sum -c -
[ ! -e "$root" ]
git clone --branch receiver-v0.2 "$bundle" "$root"
cd "$root"
git bundle verify "$bundle"
[ "$(git rev-parse HEAD)" = "$commit" ]
[ -z "$(git status --porcelain)" ]
printf 'Verified commit %s\n' "$commit"
# Locate exact reviewed manifest by digest, irrespective of filename.
python3 - <<'PY'
import subprocess,hashlib,pathlib
expected='c778a0b13af01a01a9060793bdd1d1590c7f9159450ed59952d0dd4c9f651cab'
files=subprocess.check_output(['git','ls-files','-z']).decode().split('\0')
found=[p for p in files if p and hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()==expected]
assert len(found)==1, 'Reviewed manifest missing or ambiguous'
print('Verified manifest bytes:',found[0]); print('Inspect manifest and verify its entries before freeze.')
PY
