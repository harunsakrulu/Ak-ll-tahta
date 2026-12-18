#!/bin/sh
# TahtaBağ'ı yönetici şifresi olmadan, sadece bu kullanıcı için kurar.
# Kullanım: arşivi açtığınız klasörde terminale  sh kur.sh  yazın.
set -e
KAYNAK="$(cd "$(dirname "$0")" && pwd)"
HEDEF="$HOME/.local/share/tahtabag"

if [ ! -f "$KAYNAK/tahtabag" ]; then
  echo "Hata: tahtabag dosyası bulunamadı. kur.sh dosyasını arşivi açtığınız klasörde çalıştırın."
  exit 1
fi

echo "TahtaBağ kuruluyor: $HEDEF"
mkdir -p "$HEDEF"
cp -R "$KAYNAK/." "$HEDEF/"
chmod +x "$HEDEF/tahtabag" "$HEDEF/tahtabag-baslat.sh" "$HEDEF/tahtabag-flas-bekcisi.sh"

KISAYOL="[Desktop Entry]
Type=Application
Name=TahtaBağ
Comment=Akıllı tahta ve tablet bağlantısı
Exec=\"$HEDEF/tahtabag-baslat.sh\" %U
Icon=$HEDEF/tahtabag.png
Terminal=false
Categories=Education;
StartupWMClass=TahtaBag
"

mkdir -p "$HOME/.local/share/applications"
printf '%s' "$KISAYOL" > "$HOME/.local/share/applications/tahtabag.desktop"
chmod +x "$HOME/.local/share/applications/tahtabag.desktop"

# Masaüstüne de kısayol koy (klasör adı dile göre değişir).
MASAUSTU="$(xdg-user-dir DESKTOP 2>/dev/null || true)"
if [ -z "$MASAUSTU" ] || [ ! -d "$MASAUSTU" ]; then
  for ADAY in "$HOME/Masaüstü" "$HOME/Desktop"; do
    if [ -d "$ADAY" ]; then MASAUSTU="$ADAY"; break; fi
  done
fi
if [ -n "$MASAUSTU" ] && [ -d "$MASAUSTU" ]; then
  printf '%s' "$KISAYOL" > "$MASAUSTU/tahtabag.desktop"
  chmod +x "$MASAUSTU/tahtabag.desktop"
  gio set "$MASAUSTU/tahtabag.desktop" metadata::trusted true 2>/dev/null || true
fi

update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true

# Flaş bekçisi: kökünde tahtabag.txt olan USB bellek takılınca TahtaBağ'ı açar.
# İstemezseniz kurulumu  sh kur.sh --flassiz  ile yapın.
if [ "$1" != "--flassiz" ]; then
  mkdir -p "$HOME/.config/autostart"
  printf '%s' "[Desktop Entry]
Type=Application
Name=TahtaBağ flaş bekçisi
Comment=TahtaBağ işaretli USB bellek takılınca TahtaBağ'ı açar
Exec=\"$HEDEF/tahtabag-flas-bekcisi.sh\"
Terminal=false
NoDisplay=true
X-GNOME-Autostart-enabled=true
" > "$HOME/.config/autostart/tahtabag-flas.desktop"
  # Oturumu kapatıp açmadan da çalışsın.
  nohup "$HEDEF/tahtabag-flas-bekcisi.sh" >/dev/null 2>&1 &
  echo "Flaş bekçisi açık: kökünde tahtabag.txt olan bellek takılınca TahtaBağ açılır."
else
  rm -f "$HOME/.config/autostart/tahtabag-flas.desktop"
fi
echo "Kurulum tamam. Uygulamalar menüsünde ya da masaüstünde TahtaBağ simgesine dokunun."
