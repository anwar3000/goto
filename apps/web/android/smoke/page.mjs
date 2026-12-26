// Evaluates an expression inside the app's page: node page.mjs 'document.body.innerText'
import { execSync } from 'node:child_process';
const pid = execSync('adb shell pidof cc.thepetals.gotoapp').toString().trim().split(/\s+/)[0];
execSync(`adb forward tcp:9333 localabstract:webview_devtools_remote_${pid}`);
const [t] = (await (await fetch('http://127.0.0.1:9333/json')).json()).filter((x) => x.type === 'page');
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: process.argv[2], returnByValue: true, awaitPromise: true, userGesture: true } }));
const r = await new Promise((ok) => { ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id === 1) ok(m.result); }; });
if (r.exceptionDetails) { console.error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); process.exit(1); }
console.log(typeof r.result.value === 'string' ? r.result.value : JSON.stringify(r.result.value));
process.exit(0);
