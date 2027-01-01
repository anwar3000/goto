#!/usr/bin/env bash
# Drives a route with turns on an emulator: the sign must count down, the voice must speak, also with another app in front.
set -uo pipefail
P=cc.thepetals.gotoapp; BAD=0
# The emulator's connection drops now and then: try again instead of failing on that
adb() { local n; for n in 1 2 3 4; do timeout 150 "$(type -P adb)" "$@" && return 0; sleep 3; timeout 60 "$(type -P adb)" wait-for-device; done; return 1; }
page() { node smoke/page.mjs "$1" 2>/dev/null || { sleep 2; node smoke/page.mjs "$1"; }; }
check() { if [ "$2" = yes ]; then echo "ok: $1"; else echo "FAILED: $1"; BAD=1; fi; }
has() { grep -q -- "$1" <<<"$2" && echo yes || echo no; }
wait_for() { for _ in $(seq 40); do page 'document.body.innerText' 2>/dev/null | grep -q "$1" && return 0; sleep 2; done; echo "never saw: $1"; page 'document.body.innerText' || true; return 1; }
sign() { page '(document.querySelector("section[aria-label=Navigation]")||{innerText:"no sign"}).innerText.replace(/\s+/g," ")'; }
click() { page "[...document.querySelectorAll('button')].find((b)=>b.innerText.trim()=='$1'||b.getAttribute('aria-label')=='$1').click()"; }
fix() { adb emu geo fix "$1" "$2" 10 9 25 >/dev/null; sleep 1; }
north() { for i in $(seq "$1" "$2"); do fix 76.9000 "$(awk "BEGIN{printf \"%.5f\", 8.5+$i*0.00015}")"; done; }
voice() { adb shell "logcat -d -s GoTo:* | grep -c 'voice: $1'; true" | tr -d '\r' | tail -1; }
log() { adb shell "logcat -d -s GoTo:* AndroidRuntime:E | tail -40"; }

adb install -r app/build/outputs/apk/debug/app-debug.apk >/dev/null
start() {
  adb shell pm clear $P >/dev/null; adb logcat -c
  for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS; do adb shell pm grant $P android.permission.$p; done
  adb emu geo fix 76.9000 8.5000 >/dev/null
  adb shell am start -W -n $P/.MainActivity >/dev/null; wait_for 'Create account' || exit 1; click 'Use without an account'; sleep 1
  # The routing service is stood in for, so this needs no outside server: 1.1 km north, right, 1.1 km east
  page '(()=>{const real=window.fetch,enc=(ps)=>{let o="",a=0,b=0;const f=(v)=>{v=v<0?~(v<<1):v<<1;let s="";while(v>=32){s+=String.fromCharCode((32|(v&31))+63);v>>=5}return s+String.fromCharCode(v+63)};for(const [x,y] of ps){const X=Math.round(x*1e6),Y=Math.round(y*1e6);o+=f(X-a)+f(Y-b);a=X;b=Y}return o};
    const shape=enc([[8.5,76.9],[8.505,76.9],[8.51,76.9],[8.51,76.905],[8.51,76.91]]);
    window.fetch=(u,i)=>{const s=String(u.url||u);if(/valhalla/.test(s)&&/\/route/.test(s))return Promise.resolve(new Response(JSON.stringify({trip:{summary:{length:2.21,time:180},legs:[{shape,maneuvers:[{type:1,instruction:"Drive north on Beach Road.",begin_shape_index:0},{type:10,instruction:"Turn right onto Temple Road.",street_names:["Temple Road"],begin_shape_index:2},{type:4,instruction:"You have arrived.",begin_shape_index:4}]}]}}),{status:200}));if(/valhalla|routing\.openstreetmap|overpass/.test(s))return Promise.reject(new Error("offline"));return real(u,i)};return "routes ready"})()'
}
go() { adb shell am start -a android.intent.action.VIEW -d "'geo:8.51,76.91?q=8.51,76.91(Lighthouse)'" $P >/dev/null; wait_for 'Lighthouse' || exit 1; click 'Drive me'; sleep 4; }

echo "--- a drive with GoTo on screen"
start; go; s=$(sign); echo "sign: $s"; check "the first turn shows at once" "$(has 'Turn right onto Temple Road' "$s")"
north 1 20; a=$(sign); echo "sign: $a"
if grep -q 'Finding GPS' <<<"$a"; then echo "NO POSITION. What the phone says:"; log; adb shell "dumpsys location | grep -nE 'gps provider|fused provider|gotoapp|last location|last fix|enabled|service:' | head -60"; fi
 north 21 50; b=$(sign); echo "sign: $b"
check "the distance counts down" "$([ "$a" != "$b" ] && has 'Turn right' "$b")"
north 51 62; sleep 2; adb shell screencap -p /sdcard/drive.png; adb pull /sdcard/drive.png /tmp/drive.png >/dev/null 2>&1; north 63 66
for i in $(seq 1 12); do fix "$(awk "BEGIN{printf \"%.5f\", 76.9+$i*0.00015}")" 8.51; done
c=$(sign); echo "sign: $c"; check "after the turn the next step shows" "$(has 'arrive' "$c")"
n=$(voice speaking); echo "spoken: $n"; check "the voice speaks the directions" "$([ "${n:-0}" -ge 4 ] && echo yes || echo no)"; log

echo "--- a drive without recording, with another app in front"
start; page '[...document.querySelectorAll("nav button")].find((b)=>b.innerText.trim()=="History").click()'; wait_for 'Record automatically'; page 'document.querySelector("[role=switch]").click()'; wait_for 'Stop automatic recording'; page '[...document.querySelectorAll("dialog button")].find((b)=>b.innerText=="Stop recording").click()'; sleep 4
check "recording is off" "$(adb shell dumpsys activity services $P | grep -q isForeground=true && echo no || echo yes)"
page '[...document.querySelectorAll("nav button")].find((b)=>b.innerText.trim()=="Map").click()'
adb shell am start -a android.intent.action.VIEW -d "'geo:8.51,76.91?q=8.51,76.91(Lighthouse)'" $P >/dev/null; wait_for 'Lighthouse' || exit 1
click 'Choose a route'; wait_for 'Record this journey'; page '[...document.querySelectorAll("[role=switch]")].find((b)=>b.innerText.includes("Record this journey")||(b.getAttribute("aria-label")||"").includes("Record this journey")).click()'; click 'Start navigation'; sleep 4
north 1 10; echo "sign: $(sign)"; adb shell input keyevent KEYCODE_HOME; sleep 2; adb logcat -c
north 11 62; s=$(sign); echo "sign while hidden: $s"; n=$(voice speaking); echo "spoken while hidden: $n"; log
check "the voice goes on with another app in front" "$([ "${n:-0}" -ge 1 ] && echo yes || echo no)"
adb shell am start -W -n $P/.MainActivity >/dev/null; sleep 2; echo "recording label: $(page 'document.body.innerText.includes("still being recorded")')"
click 'Stop'; sleep 3; check "nothing keeps running after Stop" "$(adb shell dumpsys activity services $P | grep -q isForeground=true && echo no || echo yes)"
check "directions go on with another app in front" "$(grep -qE '^(([0-9]|[1-9][0-9]|1[0-9][0-9]|2[0-9][0-9]) m) ' <<<"$s" && echo yes || echo no)"
adb shell "logcat -d -s AndroidRuntime:E" | grep "FATAL EXCEPTION" && BAD=1
adb shell pm clear $P >/dev/null
exit $BAD
