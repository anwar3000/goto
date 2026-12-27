#!/usr/bin/env bash
# Runs the real app on an emulator: opens it, records a simulated drive with the app closed, and checks the archive.
set -euo pipefail
P=cc.thepetals.gotoapp; DB=/data/data/$P/databases/goto.db
q() { adb shell "sqlite3 $DB \"$1\"" | tr -d '\r'; }
page() { node smoke/page.mjs "$1"; }
wait_for() { for _ in $(seq 40); do page 'document.body.innerText' 2>/dev/null | grep -q "$1" && return 0; sleep 2; done; echo "never saw: $1"; page 'document.body.innerText' || true; return 1; }
trap 'adb logcat -d | grep -E "AndroidRuntime: (FATAL|Process|java|\s+at)|Console.*(rror|arn)|GoTo +:|TrackService" | tail -60' ERR

adb root >/dev/null; sleep 3; adb wait-for-device
adb install -r app/build/outputs/apk/debug/app-debug.apk
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS; do adb shell pm grant $P android.permission.$p; done
adb emu geo fix 76.9000 8.5000
adb shell am start -W -n $P/.MainActivity
wait_for 'Add place'; echo "ok: the app opens"
wait_for 'Create account'; page '[...document.querySelectorAll("button")].find((b)=>b.innerText=="Use without an account").click()'; sleep 1; ! page 'document.body.innerText' | grep -q 'Create account'; echo "ok: a new person is welcomed, and may go on without an account"
page 'JSON.stringify({w:innerWidth,h:innerHeight,top:getComputedStyle(document.documentElement).getPropertyValue("--safe-area-inset-top"),canvas:document.querySelector("canvas")?.clientHeight,me:!!document.querySelector(".me"),fits:document.documentElement.scrollWidth<=innerWidth})'
[ "$(q "SELECT count(*) FROM records WHERE type='category'")" -ge 8 ]; echo "ok: the page stores into SQLite through the plugin"

# Nothing is pressed: recording is on by default and waits for movement
for _ in $(seq 10); do adb shell dumpsys activity services $P | grep -q 'isForeground=true' && break; sleep 2; done
adb shell dumpsys activity services $P | grep -q 'isForeground=true'; echo "ok: automatic recording is on by default"
[ "$(q "SELECT count(*) FROM records WHERE type='track'")" = 0 ]; echo "ok: no journey while standing still"
page '[...document.querySelectorAll("nav button")].find((b)=>b.innerText.trim()=="History").click()'; wait_for 'Record automatically'
adb emu geo fix 76.9000 8.5000; sleep 8; adb shell input keyevent KEYCODE_HOME; sleep 1
adb shell am kill $P || true # as the system would for memory; a foreground service must survive it
for i in $(seq 1 50); do adb emu geo fix 76.9000 "$(awk "BEGIN{printf \"%.5f\", 8.5+$i*0.0003}")" >/dev/null; sleep 1; done
adb shell dumpsys activity services $P | grep -q 'isForeground=true'; echo "ok: still recording in the background"
n=$(q "SELECT count(*) FROM points"); echo "points: $n"; [ "$n" -ge 20 ]
[ "$(q "SELECT count(*) FROM records WHERE type='track' AND data LIKE '%recording%'")" = 1 ]
sleep 3; a=$(q "SELECT count(*) FROM points"); for i in $(seq 8); do adb emu geo fix 76.9000 8.51500 >/dev/null; sleep 1; done; b=$(q "SELECT count(*) FROM points"); echo "standing still: $a then $b"; [ $((b - a)) -le 1 ]; echo "ok: standing still is not recorded"
adb shell am start-foreground-service -n $P/.TrackService -a add; sleep 2
[ "$(q "SELECT count(*) FROM records WHERE type='poi' AND data LIKE '%Important Location%'")" = 1 ]; echo "ok: Add place from the notification"
adb shell am start -W -n $P/.MainActivity; wait_for 'Recording since'; echo "ok: the app shows the journey in progress"
page 'document.querySelector("[role=switch]").click()'; wait_for 'Stop automatic recording'; page '[...document.querySelectorAll("dialog button")].find((b)=>b.innerText=="Stop recording").click()'; sleep 4
[ "$(q "SELECT count(*) FROM records WHERE type='track' AND data LIKE '%\\\"endedAt\\\":1%'")" = 1 ]; echo "ok: the journey is closed"
! adb shell dumpsys activity services $P | grep -q 'isForeground=true'; adb shell am force-stop $P; adb shell am start -W -n $P/.MainActivity; wait_for 'Add place'; sleep 5
! adb shell dumpsys activity services $P | grep -q 'isForeground=true'; echo "ok: turned off, it stays off after a restart"

for _ in $(seq 20); do [ "$(q "SELECT count(*) FROM records WHERE type='track' AND data LIKE '%\\\"status\\\":\\\"done\\\"%'")" = 1 ] && break; sleep 2; done
q "SELECT data FROM records WHERE type='track'"
q "SELECT data FROM records WHERE type='track'" | python3 -c 'import json,sys; t=json.loads(sys.stdin.read()); assert t["status"]=="done" and 1200<t["distance"]<1800, t; print("ok: the app worked out %d m from what the service recorded" % t["distance"])'

adb shell am start -a android.intent.action.VIEW -d "'geo:8.6,76.95?q=8.6,76.95(Lighthouse)'" $P; sleep 5
wait_for 'Lighthouse'; page 'document.body.innerText' | grep -q 'Save place'; echo "ok: a geo: link opens the place"

# Shared from another app while GoTo is closed, as from Google Maps, WhatsApp or a browser
adb shell am force-stop $P; sleep 1
adb shell am start -W -a android.intent.action.SEND -t text/plain -n $P/.MainActivity --es android.intent.extra.TEXT "'Beach meeting https://maps.google.com/?q=8.4000,76.9780'"
wait_for 'Beach meeting'; echo "ok: shared text opens the place from a cold start"
adb shell am start -W -a android.intent.action.PROCESS_TEXT -t text/plain -n $P/.MainActivity --es android.intent.extra.PROCESS_TEXT "'8.45000, 76.95000'"
wait_for '8.45'; echo "ok: selected text opens the place"
# The real thing depends on Google's site, so this reports without failing the build
adb shell am start -W -a android.intent.action.SEND -t text/plain -n $P/.MainActivity --es android.intent.extra.TEXT "'https://maps.app.goo.gl/BPeoRxtfiJHPYug69'"
sleep 12; echo "live link says: $(page 'document.querySelector("article,section h2,h2")?.innerText + " | " + [...document.querySelectorAll("h2,[role=status]")].map((e)=>e.innerText).join(" / ")' || true)"
adb shell input keyevent KEYCODE_BACK; sleep 1
! adb logcat -d | grep -q "FATAL EXCEPTION"; echo "ok: no crash"

# Unfolded, with the real keyboard: tapping a settings field must keep it, and what is typed must stay
adb shell settings put secure show_ime_with_hard_keyboard 1
adb shell wm size 1968x2184; adb shell wm density 420; sleep 4
adb shell am start -W -n $P/.MainActivity; sleep 3
page 'JSON.stringify({w:innerWidth,h:innerHeight,wide:document.documentElement.className})'
adb shell wm size 2184x1968; sleep 4
page '[...document.querySelectorAll("nav button")].find((b)=>b.innerText.trim()=="Settings").click()'; wait_for 'Google Maps key'
page '(()=>{const i=[...document.querySelectorAll("label")].find((l)=>l.innerText.startsWith("Google Maps key")).querySelector("input");i.id="probe";i.scrollIntoView({block:"center"})})()'; sleep 1
xy=$(page '(()=>{const r=document.getElementById("probe").getBoundingClientRect();return Math.round((r.x+60)*devicePixelRatio)+" "+Math.round((r.y+r.height/2+(screen.height-innerHeight)/2)*devicePixelRatio)})()')
before=$(page 'innerHeight'); adb shell input tap $xy; sleep 3; after=$(page 'innerHeight')
echo "page height $before, with keyboard $after"
[ "$(page 'document.activeElement.id')" = probe ]; adb shell input text mykey123; sleep 1
[ "$(page 'document.getElementById("probe").value')" = mykey123 ]; echo "ok: typing in settings works unfolded"
