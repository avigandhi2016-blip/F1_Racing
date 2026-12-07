/**
 * Runs one of the browser test pages properly. Needs the server running.
 *
 *   node tools/runBrowserTest.mjs championshipFlow
 *   node tools/runBrowserTest.mjs playthrough --timeout 900
 *   node tools/runBrowserTest.mjs browserTest
 *
 * Why this exists: the obvious way to run these pages is
 *   chrome --headless --virtual-time-budget=... --dump-dom page.html
 * but that prints the page as soon as the virtual clock decides the page is idle,
 * which lands in the MIDDLE of a test that is still running. Every long run was
 * silently truncated - the playthrough looked like it stopped at the countdown when
 * really the browser had just stopped listening.
 *
 * So instead: run Chrome at normal speed, talk to it over the DevTools protocol, and
 * ask the page when it has actually finished. Node has had a built-in WebSocket since
 * v22, so this needs nothing installed.
 *
 * Each page sets a done flag (window.__flowDone / __playthroughDone / __testsDone) and
 * puts its report in #report or #out.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PAGES = {
  championshipFlow: 'tools/championshipFlow.html',
  controlsFlow: 'tools/controlsFlow.html',
  mobileFlow: 'tools/mobileFlow.html',
  prizeFlow: 'tools/prizeFlow.html',
  multiFlow: 'tools/multiFlow.html',
  playthrough: 'tools/playthrough.html',
  browserTest: 'tools/browserTest.html',
  persistence: 'tools/persistence.html',
  weekendFlow: 'tools/weekendFlow.html',
  cardFlow: 'tools/cardFlow.html',
  qualifyingFlow: 'tools/qualifyingFlow.html',
};

const args = process.argv.slice(2);
const name = args[0] || 'championshipFlow';
const timeoutArg = args.indexOf('--timeout');
const TIMEOUT_S = timeoutArg >= 0 ? Number(args[timeoutArg + 1]) : 300;
const queryArg = args.indexOf('--query');
const query = queryArg >= 0 ? args[queryArg + 1] : '';
const shotArg = args.indexOf('--screenshot');
const shotPath = shotArg >= 0 ? args[shotArg + 1] : null;
const sizeArg = args.indexOf('--size');
const size = sizeArg >= 0 ? args[sizeArg + 1] : '900,600';

const page = PAGES[name] || name;
const url = `http://127.0.0.1:5173/${page}${query ? `?${query}` : ''}`;

const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];
const chrome = CHROME_CANDIDATES.find((p) => p && existsSync(p));
if (!chrome) {
  console.error('Could not find Chrome. Edit CHROME_CANDIDATES in this file.');
  process.exit(1);
}

const profileDir = mkdtempSync(join(tmpdir(), 'apex-browser-test-'));
const port = 9222 + Math.floor(Math.random() * 500);

const proc = spawn(chrome, [
  '--headless=new',
  '--enable-unsafe-swiftshader',      // software WebGL: slow, but it renders
  '--disable-gpu',
  '--no-sandbox',
  '--no-first-run',
  '--mute-audio',
  `--window-size=${size}`,
  `--user-data-dir=${profileDir}`,
  `--remote-debugging-port=${port}`,
  url,
], { stdio: ['ignore', 'ignore', 'pipe'] });

let chromeErr = '';
proc.stderr.on('data', (d) => { chromeErr += d.toString(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cleanUp(code) {
  try { proc.kill(); } catch { /* already gone */ }
  try { rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(code);
}

/** Waits for the debugging endpoint to come up and returns the page's socket URL. */
async function findPage() {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const target = list.find((t) => t.type === 'page' && t.url.includes(page));
      if (target?.webSocketDebuggerUrl) return target.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(200);
  }
  return null;
}

const socketUrl = await findPage();
if (!socketUrl) {
  console.error(`Chrome never opened ${url}.`);
  console.error('Is the server running? Start it with: node server.cjs');
  if (chromeErr.trim()) console.error(chromeErr.trim().split('\n').slice(-4).join('\n'));
  cleanUp(1);
}

const ws = new WebSocket(socketUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});

let nextId = 1;
const pending = new Map();
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  const waiting = pending.get(msg.id);
  if (waiting) { pending.delete(msg.id); waiting(msg); }
});

/** Evaluates an expression in the page and returns its value. */
function evaluate(expression) {
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, (msg) => resolve(msg.result?.result?.value));
    ws.send(JSON.stringify({
      id, method: 'Runtime.evaluate',
      params: { expression, returnByValue: true, awaitPromise: false },
    }));
  });
}

const DONE_FLAGS = '(window.__flowDone || window.__playthroughDone || window.__testsDone '
  + '|| /ALL PASSED|FAILED/.test(document.title))';
const REPORT = "(document.getElementById('report') || document.getElementById('out') "
  + "|| document.body).innerText";

const started = Date.now();
let lastLength = 0;
let done = false;

process.stdout.write(`running ${page} (up to ${TIMEOUT_S}s)\n\n`);

while ((Date.now() - started) / 1000 < TIMEOUT_S) {
  done = await evaluate(DONE_FLAGS);
  const report = (await evaluate(REPORT)) || '';
  // Stream new lines as they appear, so a long run shows progress.
  if (report.length > lastLength) {
    process.stdout.write(report.slice(lastLength));
    lastLength = report.length;
  }
  if (done) break;
  await sleep(1000);
}

const report = (await evaluate(REPORT)) || '';
const title = (await evaluate('document.title')) || '';
const elapsed = ((Date.now() - started) / 1000).toFixed(0);

// A picture of the finished page, for checking a layout by eye rather than by
// assertion. Pages that cover themselves with a report can hide it first.
if (shotPath) {
  await evaluate("document.getElementById('report')?.classList.add('away')");
  await sleep(300);
  const png = await new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, (msg) => resolve(msg.result?.data));
    ws.send(JSON.stringify({ id, method: 'Page.captureScreenshot', params: { format: 'png' } }));
  });
  if (png) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(shotPath, Buffer.from(png, 'base64'));
    console.log(`\nscreenshot written to ${shotPath}`);
  }
}

if (!done) {
  console.log(`\n\nTIMED OUT after ${elapsed}s. The report above is as far as it got.`);
  cleanUp(1);
}

const failed = /FAIL/.test(report) || /^FAILED/.test(title);
console.log(`\n\nfinished in ${elapsed}s — ${failed ? 'FAILURES' : 'all passed'}`);
cleanUp(failed ? 1 : 0);
