#!/bin/sh
# TahtaBağ'ı başlatır. Tahtanın sistemi Electron'un korumalı alanına (sandbox) izin vermezse
# uygulama hemen kapanır; bu durumda bir kez daha --no-sandbox ile açılır.
DIR="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
BASLANGIC=$(date +%s)
"$DIR/tahtabag" "$@"
DURUM=$?
GECEN=$(( $(date +%s) - BASLANGIC ))
if [ "$DURUM" -ne 0 ] && [ "$GECEN" -lt 10 ]; then
  exec "$DIR/tahtabag" --no-sandbox "$@"
fi
exit "$DURUM"
