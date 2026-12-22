#!/bin/sh
# TahtaBağ flaş bekçisi: oturum açıkken arka planda çalışır.
# Kökünde "tahtabag.txt" dosyası olan bir USB bellek takılınca TahtaBağ'ı açar ve QR'ı gösterir;
# bellek çıkarılınca TahtaBağ'ı kapatır (oda kapanır, tabletlerin bağlantısı kesilir).
#
# Bellekte yalnızca kök klasörün DOSYA ADLARINA bakılır. Hiçbir dosya okunmaz, değiştirilmez,
# kopyalanmaz ya da çalıştırılmaz; ETAP kilit anahtarı dahil başka hiçbir şeye dokunulmaz.
# Tahtanın kilidi bu bekçiden bağımsızdır ve hiçbir şekilde atlatılmaz.

DIR="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
BASLAT="${TAHTABAG_BASLAT:-$DIR/tahtabag-baslat.sh}"
ISARET="tahtabag.txt"
ARALIK="${TAHTABAG_FLAS_ARALIK:-2}"
KULLANICI="${USER:-$(id -un)}"
# Belleklerin bağlandığı klasörler (Pardus: /media/<kullanıcı>/<bellek adı>).
KOKLER="${TAHTABAG_FLAS_KOKLER:-/media/$KULLANICI:/run/media/$KULLANICI:/media}"

# Aynı oturumda tek bekçi çalışsın.
KILIT_KLASORU="${TAHTABAG_FLAS_KILIT_KLASORU:-${XDG_RUNTIME_DIR:-/tmp}}"
if command -v flock >/dev/null 2>&1; then
  exec 9>"$KILIT_KLASORU/tahtabag-flas-$KULLANICI.lock" || exit 1
  # Güncellemede eski bekçinin kapanması birkaç saniye sürebilir; o kadar bekle.
  flock -w 5 9 || exit 0
fi

# Takılı belleklerden birinin kökünde işaret dosyası var mı?
isaretli_flas_var() {
  ESKI_IFS="$IFS"
  IFS=:
  set -- $KOKLER
  IFS="$ESKI_IFS"
  for KOK in "$@"; do
    [ -d "$KOK" ] || continue
    for BELLEK in "$KOK"/*; do
      [ -d "$BELLEK" ] || continue
      # Büyük/küçük harf fark etmez (FAT bellekler TAHTABAG.TXT gösterebilir).
      if find "$BELLEK" -maxdepth 1 -type f -iname "$ISARET" 2>/dev/null | grep -q .; then
        return 0
      fi
    done
  done
  return 1
}

# Not: başlatılan uygulama kilidi (9) devralmamalı; yoksa bekçi yeniden kurulunca çalışamaz.
ONCEKI=0
while :; do
  if isaretli_flas_var; then SIMDI=1; else SIMDI=0; fi
  if [ "$SIMDI" -eq 1 ] && [ "$ONCEKI" -eq 0 ]; then
    # Açıksa öne gelir ve QR'ı gösterir; kapalıysa açılır.
    "$BASLAT" --flas-takildi >/dev/null 2>&1 9>&- &
  elif [ "$SIMDI" -eq 0 ] && [ "$ONCEKI" -eq 1 ]; then
    # Açık değilse hiçbir şey olmaz (uygulama bu bayrakla kendiliğinden açılmaz).
    "$BASLAT" --flas-cikarildi >/dev/null 2>&1 9>&- &
  fi
  ONCEKI="$SIMDI"
  sleep "$ARALIK" 9>&-
done
