#!/usr/bin/env bash
# Schlüsselwechsel für die APK (APK Signature Scheme v3 mit Lineage).
#
# Der alte Signierschlüssel liegt offen im Repo (fox-debug.keystore.b64). Deshalb wird die fertige APK
# zusätzlich mit einem neuen, geheimen Schlüssel signiert. Der steht nur im GitHub-Secret FOX_SIGN
# (Aufbau: "<Passwort>:<Schlüsseldatei als Base64>") und nirgends im Repo.
#
# - Android 9 und neuer prüft den neuen Schlüssel. Der alte beglaubigt den neuen (Lineage),
#   darum klappt das Update ohne Neuinstallation und alles in der App bleibt erhalten.
# - Hat ein Handy einmal eine APK mit neuem Schlüssel, nimmt es keine mehr an,
#   die nur mit dem alten (öffentlichen) Schlüssel signiert ist.
# - Vor dem Wechsel (kein Secret, keine Datei signing/aktiv) bleibt die APK beim alten Schlüssel;
#   dann läuft nur ein Probelauf mit einem Wegwerf-Schlüssel.
# - Nach dem Wechsel (signing/aktiv liegt im Repo) bricht der Bau ohne den richtigen Schlüssel ab.
#   Sonst käme ein Update heraus, das kein Handy mehr annimmt.
#
# signing/fingerabdruck.txt: SHA-256 des neuen Zertifikats (steht auch in jeder APK, ist also nicht geheim).
# So fällt sofort auf, wenn bei GitHub der Schlüssel einer anderen App eingetragen ist.
#
# Aufruf: fox-sign.sh <apk> <alter-keystore> [fingerabdruck-datei]
set -euo pipefail

APK=$1
OLD_KS=$2
HIER=$(cd "$(dirname "$0")" && pwd)
FP_FILE=${3:-$HIER/fingerabdruck.txt}
AKTIV=${FOX_AKTIV:-$HIER/aktiv}
fehler() { echo "::error::$1"; exit 1; }

SDK=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
BT=$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)
SIGNER="$BT/apksigner"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
echo "apksigner: $("$SIGNER" --version) ($BT)"

export NEW_PASS OLD_PASS=android
# $1 = Schlüsseldatei, $2 = Name darin, $3 = Variable mit dem Passwort
abdruck() { keytool -exportcert -keystore "$1" -alias "$2" -storepass:env "$3" 2>/dev/null | sha256sum | cut -d' ' -f1; }

# $1 = neuer Schlüssel (PKCS12), $2 = Ziel-APK; Passwort in NEW_PASS
sign_rotated() {
  local neu alt
  neu=$(abdruck "$1" fox NEW_PASS)
  alt=$(abdruck "$OLD_KS" androiddebugkey OLD_PASS)
  "$SIGNER" rotate --out "$WORK/lineage.bin" \
    --old-signer --ks "$OLD_KS" --ks-pass env:OLD_PASS --ks-key-alias androiddebugkey --key-pass env:OLD_PASS \
    --new-signer --ks "$1" --ks-type PKCS12 --ks-key-alias fox --ks-pass env:NEW_PASS
  "$SIGNER" sign \
    --ks "$OLD_KS" --ks-pass env:OLD_PASS --ks-key-alias androiddebugkey --key-pass env:OLD_PASS \
    --next-signer --ks "$1" --ks-type PKCS12 --ks-key-alias fox --ks-pass env:NEW_PASS \
    --lineage "$WORK/lineage.bin" --rotation-min-sdk-version 28 \
    --out "$2" "$APK"
  "$BT/zipalign" -c 4 "$2"
  # Gegenprobe: Android 9 und neuer sieht den neuen Schlüssel, ältere den alten
  "$SIGNER" verify --verbose --print-certs --min-sdk-version 28 "$2" > "$WORK/neu.txt"
  "$SIGNER" verify --verbose --print-certs --min-sdk-version 23 --max-sdk-version 27 "$2" > "$WORK/alt.txt"
  grep -E "^Verified using v[1-4]|SHA-256 digest" "$WORK/neu.txt" | grep -v "public key" || true
  grep -q "$neu" "$WORK/neu.txt" || fehler "Der neue Schlüssel steht nicht in der APK."
  grep -q "$alt" "$WORK/alt.txt" || fehler "Der alte Schlüssel für Android 8 und älter fehlt in der APK."
}

if [ -n "${FOX_SIGN:-}" ]; then
  S=$(printf '%s' "$FOX_SIGN" | tr -d ' \r\n\t')
  NEW_PASS=${S%%:*}
  echo "::add-mask::$NEW_PASS"
  WIE="Bitte die ganze Zeile aus der Schlüssel-Datei nochmal als FOX_SIGN eintragen."
  printf '%s' "${S#*:}" | base64 -d > "$WORK/neu.p12" 2>/dev/null || fehler "FOX_SIGN ist unvollständig. $WIE"
  keytool -list -keystore "$WORK/neu.p12" -storetype PKCS12 -alias fox -storepass:env NEW_PASS >/dev/null 2>&1 || fehler "FOX_SIGN ist unvollständig oder falsch. $WIE"
  if [ -f "$FP_FILE" ] && [ "$(tr -d ' \r\n\t:' < "$FP_FILE" | tr 'A-F' 'a-f')" != "$(abdruck "$WORK/neu.p12" fox NEW_PASS)" ]; then
    fehler "In FOX_SIGN steckt der Schlüssel einer anderen App. $WIE"
  fi
  sign_rotated "$WORK/neu.p12" "$WORK/signed.apk"
  mv "$WORK/signed.apk" "$APK"
  echo "Neuer Schlüssel aktiv."
elif [ -f "$AKTIV" ]; then
  fehler "Das Secret FOX_SIGN fehlt. Fox Proxy nutzt schon den neuen Schlüssel, ohne ihn nimmt kein Handy das Update an."
else
  echo "::notice::Secret FOX_SIGN fehlt noch. Die APK bleibt beim alten Schlüssel, es läuft nur ein Probelauf."
  NEW_PASS=$(head -c 30 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')
  keytool -genkeypair -keystore "$WORK/probe.p12" -storetype PKCS12 -alias fox -keyalg RSA -keysize 2048 -validity 2 \
    -dname "CN=Probelauf" -storepass:env NEW_PASS -keypass:env NEW_PASS >/dev/null 2>&1
  sign_rotated "$WORK/probe.p12" "$WORK/probe.apk"
  echo "Probelauf ok. Mit gesetztem Secret wird der echte neue Schlüssel verwendet."
fi
