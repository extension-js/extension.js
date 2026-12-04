#!/usr/bin/env bash
set -uxo pipefail
OUT=/tmp/probe-out
mkdir -p "$OUT"
PKG=org.mozilla.firefox
V=$(curl -fsS https://product-details.mozilla.org/1.0/mobile_versions.json | jq -r .version)
curl -fsSL -o /tmp/fenix.apk "https://ftp.mozilla.org/pub/fenix/releases/$V/android/fenix-$V-android-x86_64/fenix-$V.multi.android-x86_64.apk"
adb install -g /tmp/fenix.apk
adb devices -l
adb shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER "$PKG"
adb shell dumpsys package "$PKG" | grep -m1 versionName
adb shell pm list packages | grep -i mozilla
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1
sleep 25
echo "== sockets before enabling"
adb shell cat /proc/net/unix | grep -i -E 'firefox|mozilla' || echo "none"
adb shell am force-stop "$PKG"
adb root
sleep 4
adb wait-for-device
adb shell ls -la "/data/data/$PKG/shared_prefs/"
PREFS="/data/data/$PKG/shared_prefs/fenix_preferences.xml"
adb pull "$PREFS" /tmp/prefs.xml || printf "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n</map>\n" > /tmp/prefs.xml
sed -i 's#<map />#<map>\n</map>#' /tmp/prefs.xml
grep -v pref_key_remote_debugging /tmp/prefs.xml | sed 's#</map>#    <boolean name="pref_key_remote_debugging" value="true" />\n</map>#' > /tmp/prefs2.xml
cat /tmp/prefs2.xml | head -60
adb push /tmp/prefs2.xml "$PREFS"
OWNER=$(adb shell stat -c %u:%g "/data/data/$PKG" | tr -d '\r')
adb shell chown "$OWNER" "$PREFS"
adb shell chmod 660 "$PREFS"
adb shell restorecon "$PREFS"
adb unroot || true
sleep 4
adb wait-for-device
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1
SOCKET=""
for i in $(seq 1 30); do
  SOCKET=$(adb shell cat /proc/net/unix | tr -d '\r' | grep -o '@[^ ]*firefox-debugger-socket' | head -1)
  [ -n "$SOCKET" ] && break
  sleep 2
done
echo "== socket: ${SOCKET:-none}"
adb shell cat /proc/net/unix | grep -i -E 'firefox|mozilla' || echo "none"
adb exec-out screencap -p > "$OUT/after-enable.png"

mkdir -p /tmp/ext-a /tmp/ext-b
for n in a b; do
cat > /tmp/ext-$n/manifest.json <<JSON
{"manifest_version": 2, "name": "Probe $n", "version": "1.0.0",
 "background": {"scripts": ["background.js"]},
 "browser_specific_settings": {"gecko": {"id": "probe-$n@example.org"}}}
JSON
echo "console.log('probe $n background v1')" > /tmp/ext-$n/background.js
done
(cd /tmp/ext-a && zip -q -r /tmp/ext-a.xpi .)
adb shell mkdir -p /data/local/tmp/probe
adb push /tmp/ext-a.xpi /data/local/tmp/probe/ext-a.xpi
adb push /tmp/ext-b /data/local/tmp/probe/
adb shell ls -laR /data/local/tmp/probe
if [ -n "$SOCKET" ]; then
  adb forward tcp:6100 "localabstract:${SOCKET#@}"
  adb forward --list
  node .github/probe/rdp-probe.mjs 6100 /data/local/tmp/probe/ext-a.xpi /data/local/tmp/probe/ext-b 2>&1 | tee "$OUT/rdp.txt"
fi
adb reverse tcp:8099 tcp:8099
adb reverse --list
adb shell am start -a android.intent.action.VIEW -d "https://example.com/" -p "$PKG"
sleep 8
adb exec-out screencap -p > "$OUT/after-install.png"
adb shell rm -rf /data/local/tmp/probe
adb forward --remove-all
adb reverse --remove-all
echo done
