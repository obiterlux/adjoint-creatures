// 依存ゼロのヘッドレスブラウザ試験基盤（Edge / Chrome を CDP で操作する）
//
//   import { launch } from './browser.mjs';
//   const browser = await launch({ size: { width: 1400, height: 900 } });
//   try {
//     const page = await browser.newPage('C:/path/to/index.html');   // パスでも URL でもよい
//     await page.waitFor('window.ready === true', { timeout: 5000 });
//     const v = await page.eval('document.title');
//     await page.screenshot('.tmp/shot.png');                          // → { path, width, height, nonBlackRatio, … }
//     console.log(page.errors, page.logs);
//   } finally { await browser.close(); }                              // プロセス終了とプロファイル削除まで行う
//
// Node 組み込みの WebSocket / child_process / zlib だけを使う。プロファイルは毎回
// <プロジェクト>/.tmp/browser-profile-<pid>-<連番> に新しく作り、ユーザーの既存プロファイルには触れない。
// 既定では DNS を localhost 以外すべて不達にして、ブラウザ自身の外部通信も止める（allowNetwork: true で解除）。

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TMP = path.join(ROOT, '.tmp');

const BROWSER_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** HTML のパスか URL を、ブラウザへ渡す URL にする（Windows パス・日本語・空白に対応）。 */
export function toUrl(target) {
  const s = String(target);
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s) || /^(about|data|blob|javascript):/i.test(s)) return s;
  return pathToFileURL(path.resolve(s)).href;
}

export function findBrowser() {
  for (const p of BROWSER_CANDIDATES) if (fs.existsSync(p)) return p;
  throw new Error('ブラウザが見つからない: ' + BROWSER_CANDIDATES.join(' / '));
}

// ───────────────────────── CDP 接続 ─────────────────────────

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map(); // sessionId（ブラウザ直は ''）→ Set<fn(method, params)>
    this.closed = false;
    ws.addEventListener('message', (ev) => this._onMessage(ev.data));
    const onClose = () => {
      this.closed = true;
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error('CDP 接続が閉じた（' + p.method + '）'));
      }
      this.pending.clear();
    };
    ws.addEventListener('close', onClose);
    ws.addEventListener('error', onClose);
  }

  static connect(url, timeout = 10000) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('CDP へ接続できない（時間切れ）: ' + url)); }, timeout);
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(new CDP(ws)); }, { once: true });
      ws.addEventListener('error', (ev) => { clearTimeout(timer); reject(new Error('CDP へ接続できない: ' + url + ' ' + (ev?.message || ''))); }, { once: true });
    });
  }

  _onMessage(data) {
    let msg;
    try { msg = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString('utf8')); } catch { return; }
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(`CDP ${p.method}: ${msg.error.message}${msg.error.data ? ' (' + msg.error.data + ')' : ''}`));
      else p.resolve(msg.result);
      return;
    }
    const set = this.handlers.get(msg.sessionId || '');
    if (set) for (const fn of [...set]) { try { fn(msg.method, msg.params || {}); } catch {} }
  }

  send(method, params = {}, sessionId, timeout = 30000) {
    if (this.closed) return Promise.reject(new Error('CDP 接続が閉じている（' + method + '）'));
    const id = this.nextId++;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method}: ${timeout}ms 応答なし`));
      }, timeout);
      this.pending.set(id, { resolve, reject, method, timer });
      try { this.ws.send(JSON.stringify(msg)); } catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
    });
  }

  on(sessionId, fn) {
    const key = sessionId || '';
    if (!this.handlers.has(key)) this.handlers.set(key, new Set());
    this.handlers.get(key).add(fn);
    return () => this.handlers.get(key)?.delete(fn);
  }

  close() { try { this.ws.close(); } catch {} }
}

// ───────────────────────── プロセスと掃除 ─────────────────────────

const live = new Set(); // 生きている Browser（プロセス終了時の最後の掃除用）
let seq = 0;
let hooksInstalled = false;

function assertInsideTmp(dir) {
  const rel = path.relative(TMP, dir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !/^browser-profile-\d+-\d+$/.test(rel)) {
    throw new Error('掃除対象が .tmp/browser-profile-* ではない: ' + dir);
  }
}

/** 自分が起動した PID の木だけを止める。 */
function killTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else process.kill(pid, 'SIGKILL');
  } catch {}
}

function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function profileQuery(profileDir) {
  assertInsideTmp(profileDir);
  // このプロファイル（毎回一意の名前）を --user-data-dir に持つ Edge / Chrome だけ。ユーザーのブラウザには当たらない。
  return `Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'msedge.exe' -or $_.Name -eq 'chrome.exe') -and $_.CommandLine -and $_.CommandLine.Contains('${profileDir.replace(/'/g, "''")}') }`;
}

function runPowerShell(script) {
  for (const exe of ['powershell', 'pwsh']) {
    const r = spawnSync(exe, ['-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    if (!r.error) return r.stdout || '';
  }
  return null;
}

/** このプロファイルで動いているブラウザのプロセス ID 一覧（Windows のみ。調べられない時は null）。 */
export function processesUsingProfile(profileDir) {
  if (process.platform !== 'win32') return null;
  const out = runPowerShell(profileQuery(profileDir) + ' | ForEach-Object { $_.ProcessId }');
  return out === null ? null : out.split(/\s+/).filter((s) => /^\d+$/.test(s)).map(Number);
}

/** このプロファイルで動いているプロセスだけを止める（起動役が即終了して本体の PID を掴めない時・残党が居る時の手段）。 */
function killByProfile(profileDir) {
  if (process.platform !== 'win32') return;
  try { runPowerShell(profileQuery(profileDir) + ' | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }'); } catch {}
}

function tryRemove(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  return !fs.existsSync(dir);
}

async function removeProfile(dir) {
  assertInsideTmp(dir);
  for (let i = 0; i < 60; i++) {
    if (tryRemove(dir)) return true;
    if (i === 25) killByProfile(dir);
    await sleep(150);
  }
  return tryRemove(dir);
}

const childDone = (child) => child.exitCode !== null || child.signalCode !== null;

/** 起動した子と、ブラウザ本体（起動役が本体を別プロセスで立てる Edge では別 PID）の両方が消えるまで待つ。 */
async function waitGone(browser, ms) {
  const t0 = Date.now();
  for (;;) {
    if (childDone(browser.child) && !alive(browser.browserPid)) return true;
    if (Date.now() - t0 >= ms) return false;
    await sleep(40);
  }
}

function forceKill(browser) {
  if (!childDone(browser.child)) killTree(browser.child.pid);
  // 起動役が先に終わっている時は PID の木を辿れないので、プロファイルのパスで本体と子を特定して止める。
  // 接続前に失敗した時（本体の PID を知らない）も、本体だけが残らないよう必ずここを通す。
  if (browser.relaunched || !browser.browserPid || alive(browser.browserPid)) killByProfile(browser.profileDir);
}

function installHooks() {
  if (hooksInstalled) return;
  hooksInstalled = true;
  const sweep = () => {
    for (const b of live) {
      try { forceKill(b); } catch {}
      try { assertInsideTmp(b.profileDir); for (let i = 0; i < 20 && !tryRemove(b.profileDir); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); } catch {}
    }
    live.clear();
  };
  process.on('exit', sweep);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) {
    try { process.on(sig, () => { sweep(); process.exit(130); }); } catch {}
  }
}

// ───────────────────────── launch ─────────────────────────

/**
 * @param {object} [o]
 * @param {{width:number,height:number,deviceScaleFactor?:number}} [o.size]  既定 1400x900
 * @param {boolean} [o.headless]      既定 true（--headless=new）
 * @param {boolean} [o.allowNetwork]  既定 false（DNS を localhost 以外不達にする）
 * @param {string}  [o.executablePath]
 * @param {string[]} [o.args]         追加の起動フラグ
 * @param {number}  [o.timeout]       起動待ち ms（既定 30000）
 */
export async function launch({ size = { width: 1400, height: 900 }, headless = true, allowNetwork = false, executablePath, args = [], timeout = 30000 } = {}) {
  const width = Math.max(1, Math.round(size?.width ?? 1400));
  const height = Math.max(1, Math.round(size?.height ?? 900));
  const deviceScaleFactor = size?.deviceScaleFactor ?? 1;
  const exe = executablePath || findBrowser();

  fs.mkdirSync(TMP, { recursive: true });
  const profileDir = path.join(TMP, `browser-profile-${process.pid}-${++seq}`);
  assertInsideTmp(profileDir);
  tryRemove(profileDir);
  fs.mkdirSync(profileDir, { recursive: true });

  const flags = [
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    `--window-size=${width},${height}`,
    `--force-device-scale-factor=${deviceScaleFactor}`,
    '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--disable-default-apps', '--disable-extensions', '--mute-audio',
    '--disable-client-side-phishing-detection', '--disable-domain-reliability', '--disable-breakpad',
    '--metrics-recording-only', '--no-pings', '--no-service-autorun', '--password-store=basic',
    '--disable-features=Translate,MediaRouter,DialMediaRouteProvider,OptimizationHints,AutofillServerCommunication,CertificateTransparencyComponentUpdater',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--disable-popup-blocking', '--disable-prompt-on-repost', '--disable-hang-monitor',
    '--force-color-profile=srgb', '--hide-scrollbars',
  ];
  if (headless) flags.push('--headless=new');
  if (!allowNetwork) flags.push('--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost');
  flags.push(...args, 'about:blank');

  installHooks();
  const child = spawn(exe, flags, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  const browser = new Browser({ child, profileDir, size: { width, height, deviceScaleFactor }, exe });
  live.add(browser);

  let stderrText = '';
  let wsFromStderr = null;
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => {
    if (stderrText.length < 20000) stderrText += d;
    const m = /DevTools listening on (ws:\/\/\S+)/.exec(stderrText);
    if (m) wsFromStderr = m[1];
  });
  let spawnError = null;
  child.once('error', (e) => { spawnError = e; });

  try {
    // 接続先は user-data-dir の DevToolsActivePort（1 行目 = ポート, 2 行目 = パス）か stderr から得る
    const portFile = path.join(profileDir, 'DevToolsActivePort');
    const t0 = Date.now();
    let wsUrl = null;
    while (!wsUrl) {
      if (spawnError) throw new Error('ブラウザを起動できない: ' + spawnError.message);
      // Edge は起動役のプロセスが exit 0 で即終了し、本体が別 PID で立つことがある（その時は stderr も来ない）。
      // exit 0 は失敗扱いにせず、DevToolsActivePort を待ち続ける。
      if (childDone(child)) {
        if (child.exitCode !== 0) throw new Error(`ブラウザが起動直後に終了した（exit ${child.exitCode ?? child.signalCode}）\n${stderrText.slice(-2000)}`);
        browser.relaunched = true;
      }
      if (wsFromStderr) { wsUrl = wsFromStderr; break; }
      try {
        const lines = fs.readFileSync(portFile, 'utf8').split(/\r?\n/);
        if (/^\d+$/.test(lines[0] || '') && (lines[1] || '').startsWith('/')) wsUrl = `ws://127.0.0.1:${lines[0]}${lines[1]}`;
      } catch {}
      if (wsUrl) break;
      if (Date.now() - t0 > timeout) throw new Error(`DevTools のポートが ${timeout}ms 以内に得られない\n${stderrText.slice(-2000)}`);
      await sleep(40);
    }
    browser.wsUrl = wsUrl;
    browser.port = Number(new URL(wsUrl).port);
    browser.cdp = await CDP.connect(wsUrl);
    browser.version = await browser.cdp.send('Browser.getVersion').catch(() => null);
    // ブラウザ本体の PID（起動した子と違うことがある）
    const info = await browser.cdp.send('SystemInfo.getProcessInfo', {}, undefined, 5000).catch(() => null);
    const main = info?.processInfo?.find((p) => p.type === 'browser');
    if (main?.id) { browser.browserPid = main.id; browser.pid = main.id; }
    if (childDone(child)) browser.relaunched = true;
    return browser;
  } catch (e) {
    await browser.close();
    throw e;
  }
}

class Browser {
  constructor({ child, profileDir, size, exe }) {
    this.child = child;
    this.spawnPid = child.pid; // 起動したプロセス
    this.pid = child.pid;      // ブラウザ本体（接続後に SystemInfo で確定）
    this.browserPid = null;
    this.relaunched = false;   // 起動役が先に終わり、本体が別 PID で動いている
    this.profileDir = profileDir;
    this.size = size;
    this.executablePath = exe;
    this.pages = [];
    this.cdp = null;
    this._closing = null;
  }

  /** 新しいタブを開いて url（パスでも可）を読み込み、load まで待つ。 */
  async newPage(url = 'about:blank', opts = {}) {
    const { targetId } = await this.cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await this.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const page = new Page(this, targetId, sessionId);
    this.pages.push(page);
    await page._init();
    if (url && url !== 'about:blank') await page.goto(url, opts);
    return page;
  }

  /** プロセス終了とプロファイル削除まで行う。何度呼んでもよい。→ { pid, exited, profileRemoved } */
  close() {
    if (!this._closing) this._closing = this._close();
    return this._closing;
  }

  async _close() {
    const child = this.child;
    let exited = false;
    let forced = false;
    try {
      const connected = this.cdp && !this.cdp.closed;
      if (connected) await this.cdp.send('Browser.close', {}, undefined, 3000).catch(() => {});
      // 本体の PID を掴めていない（接続前に失敗した）時は、待たずにプロファイルのパスで止める
      const known = this.browserPid !== null || !childDone(child);
      if (connected && known) exited = await waitGone(this, 6000);
      if (!exited) { forced = true; forceKill(this); exited = await waitGone(this, 6000); }
    } finally {
      this.cdp?.close();
      try { child.stderr?.destroy(); } catch {}
    }
    const profileRemoved = await removeProfile(this.profileDir).catch(() => false);
    if (!profileRemoved) process.stderr.write(`[browser.mjs] プロファイルを消せなかった: ${this.profileDir}\n`);
    live.delete(this);
    return { pid: this.pid, spawnPid: this.spawnPid, exited, forced, profileRemoved };
  }
}

// ───────────────────────── Page ─────────────────────────

const BUTTON_BIT = { left: 1, right: 2, middle: 4, none: 0 };
const MOD_BIT = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Shift: 8 };
const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', vk: 9 },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  Delete: { key: 'Delete', code: 'Delete', vk: 46 },
  Space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  Home: { key: 'Home', code: 'Home', vk: 36 },
  End: { key: 'End', code: 'End', vk: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', vk: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', vk: 34 },
  Shift: { key: 'Shift', code: 'ShiftLeft', vk: 16 },
  Control: { key: 'Control', code: 'ControlLeft', vk: 17 },
  Alt: { key: 'Alt', code: 'AltLeft', vk: 18 },
  Meta: { key: 'Meta', code: 'MetaLeft', vk: 91 },
};
KEYS.Esc = KEYS.Escape; KEYS.Return = KEYS.Enter; KEYS[' '] = KEYS.Space;
KEYS.Left = KEYS.ArrowLeft; KEYS.Right = KEYS.ArrowRight; KEYS.Up = KEYS.ArrowUp; KEYS.Down = KEYS.ArrowDown;
for (let i = 1; i <= 12; i++) KEYS['F' + i] = { key: 'F' + i, code: 'F' + i, vk: 111 + i };

function keyDef(name) {
  if (KEYS[name]) return { ...KEYS[name], modifiers: 0 };
  const ch = [...name];
  if (ch.length !== 1) throw new Error('知らないキー名: ' + name);
  const c = ch[0];
  if (/^[a-zA-Z]$/.test(c)) return { key: c, code: 'Key' + c.toUpperCase(), vk: c.toUpperCase().charCodeAt(0), text: c, modifiers: c !== c.toLowerCase() ? 8 : 0 };
  if (/^[0-9]$/.test(c)) return { key: c, code: 'Digit' + c, vk: c.charCodeAt(0), text: c, modifiers: 0 };
  return { key: c, code: '', vk: 0, text: c, modifiers: 0 };
}

function remoteToText(o) {
  if (!o) return '';
  if (o.type === 'string') return o.value;
  if (o.unserializableValue !== undefined) return o.unserializableValue;
  if (o.type === 'undefined') return 'undefined';
  if (o.subtype === 'null') return 'null';
  if (o.subtype === 'error') return o.description || 'Error';
  if ('value' in o) { try { return typeof o.value === 'object' ? JSON.stringify(o.value) : String(o.value); } catch { return String(o.value); } }
  if (o.preview && Array.isArray(o.preview.properties)) {
    const body = o.preview.properties.map((p) => (o.subtype === 'array' ? p.value : `${p.name}: ${p.value}`)).join(', ');
    return o.subtype === 'array' ? `[${body}${o.preview.overflow ? ', …' : ''}]` : `{${body}${o.preview.overflow ? ', …' : ''}}`;
  }
  return o.description || o.type;
}

function stackToText(st) {
  if (!st || !Array.isArray(st.callFrames)) return '';
  return st.callFrames.map((f) => `    at ${f.functionName || '(anonymous)'} (${f.url || '<eval>'}:${f.lineNumber + 1}:${f.columnNumber + 1})`).join('\n');
}

class Page {
  constructor(browser, targetId, sessionId) {
    this.browser = browser;
    this.targetId = targetId;
    this.sessionId = sessionId;
    this.url = 'about:blank';
    /** 例外・console.error・Log の error。{ time, ms, kind, text, stack, url, line, col } */
    this.errors = [];
    /** console 全部（と Log の全項目）。{ time, ms, type, text, stack? } */
    this.logs = [];
    this._t0 = Date.now();
    this._buttons = 0;
    this._mouse = { x: 0, y: 0 };
    this._waiters = new Set();
  }

  _send(method, params = {}, timeout) { return this.browser.cdp.send(method, params, this.sessionId, timeout); }

  _stamp() { return { time: new Date().toISOString(), ms: Date.now() - this._t0 }; }

  async _init() {
    this.browser.cdp.on(this.sessionId, (method, params) => this._onEvent(method, params));
    await this._send('Page.enable');
    await this._send('Runtime.enable');
    await this._send('Log.enable');
    const { width, height, deviceScaleFactor } = this.browser.size;
    await this._send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
    await this._send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  }

  _onEvent(method, p) {
    if (method === 'Runtime.exceptionThrown') {
      const d = p.exceptionDetails || {};
      const desc = d.exception ? (d.exception.description || remoteToText(d.exception)) : '';
      const first = desc.split('\n')[0];
      const text = [d.text, first].filter(Boolean).join(' ') || 'Uncaught exception';
      this.errors.push({ ...this._stamp(), kind: 'exception', text, stack: (desc.includes('\n') ? desc : '') || stackToText(d.stackTrace), url: d.url || d.stackTrace?.callFrames?.[0]?.url || '', line: (d.lineNumber ?? -1) + 1, col: (d.columnNumber ?? -1) + 1 });
    } else if (method === 'Runtime.consoleAPICalled') {
      const text = (p.args || []).map(remoteToText).join(' ');
      const stack = stackToText(p.stackTrace);
      const top = p.stackTrace?.callFrames?.[0];
      this.logs.push({ ...this._stamp(), type: p.type, text });
      if (p.type === 'error' || p.type === 'assert') {
        this.errors.push({ ...this._stamp(), kind: 'console.' + p.type, text, stack, url: top?.url || '', line: top ? top.lineNumber + 1 : 0, col: top ? top.columnNumber + 1 : 0 });
      }
    } else if (method === 'Log.entryAdded') {
      const e = p.entry || {};
      this.logs.push({ ...this._stamp(), type: 'log.' + e.level, text: `[${e.source}] ${e.text}${e.url ? ' (' + e.url + ')' : ''}` });
      if (e.level === 'error') {
        this.errors.push({ ...this._stamp(), kind: 'log.' + (e.source || 'error'), text: e.text || '', stack: stackToText(e.stackTrace), url: e.url || '', line: e.lineNumber !== undefined ? e.lineNumber + 1 : 0, col: 0 });
      }
    } else if (method === 'Page.javascriptDialogOpening') {
      // alert / confirm / prompt で止まらないよう、記録して自動で閉じる
      this.logs.push({ ...this._stamp(), type: 'dialog.' + p.type, text: p.message || '' });
      this._send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
    } else if (method === 'Inspector.targetCrashed') {
      this.errors.push({ ...this._stamp(), kind: 'crash', text: 'ページのレンダラが落ちた', stack: '', url: this.url, line: 0, col: 0 });
    }
    for (const w of [...this._waiters]) if (w.method === method) { this._waiters.delete(w); w.resolve(p); }
  }

  _waitEvent(method, timeout) {
    return new Promise((resolve) => {
      const w = { method, resolve: (v) => { clearTimeout(timer); resolve(v); } };
      const timer = setTimeout(() => { this._waiters.delete(w); resolve(null); }, timeout);
      this._waiters.add(w);
    });
  }

  /** url（パスでも可）へ移動して load を待つ。読み込み失敗は例外にせず errors に積む。 */
  async goto(target, { timeout = 30000 } = {}) {
    const url = toUrl(target);
    this.url = url;
    this._t0 = Date.now();
    const loaded = this._waitEvent('Page.loadEventFired', timeout);
    const r = await this._send('Page.navigate', { url });
    if (r.errorText) {
      this.errors.push({ ...this._stamp(), kind: 'navigation', text: `${r.errorText}: ${url}`, stack: '', url, line: 0, col: 0 });
      return this;
    }
    if (!(await loaded)) this.errors.push({ ...this._stamp(), kind: 'navigation', text: `load イベントが ${timeout}ms 以内に来ない: ${url}`, stack: '', url, line: 0, col: 0 });
    return this;
  }

  /** 式を評価して値を返す（returnByValue）。awaitPromise は既定 true。式が例外を投げたら Error を投げる。 */
  async eval(expression, { awaitPromise = true, timeout = 30000 } = {}) {
    const r = await this._send('Runtime.evaluate', { expression: String(expression), returnByValue: true, awaitPromise, userGesture: true }, timeout);
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      const desc = d.exception ? (d.exception.description || remoteToText(d.exception)) : '';
      const err = new Error(`page.eval: ${[d.text, desc].filter(Boolean).join(' ')}`);
      err.pageException = d;
      throw err;
    }
    const o = r.result || {};
    if (o.unserializableValue !== undefined) {
      const u = o.unserializableValue;
      if (u === 'NaN') return NaN;
      if (u === 'Infinity') return Infinity;
      if (u === '-Infinity') return -Infinity;
      if (u === '-0') return -0;
      return u; // BigInt は '123n' の文字列のまま
    }
    return o.value;
  }

  /** PNG を保存し、中身の統計を返す。→ { path, bytes, width, height, nonBlackRatio, distinctColors, meanLuma, uniform } */
  async screenshot(pngPath, { stats = true } = {}) {
    const r = await this._send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, 60000);
    const buf = Buffer.from(r.data, 'base64');
    const out = path.resolve(pngPath);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, buf);
    const info = { path: out, bytes: buf.length };
    if (stats) { try { Object.assign(info, pngStats(buf)); } catch (e) { info.statsError = e.message; } }
    return info;
  }

  /** page.mouse('move'|'down'|'up'|'click', x, y, { button, clickCount, modifiers }) */
  async mouse(action, x = this._mouse.x, y = this._mouse.y, { button = 'left', clickCount = 1, modifiers = 0 } = {}) {
    const bit = BUTTON_BIT[button];
    if (bit === undefined) throw new Error('知らないボタン: ' + button);
    const base = { x, y, modifiers, pointerType: 'mouse' };
    const move = () => this._send('Input.dispatchMouseEvent', { ...base, type: 'mouseMoved', button: this._buttons ? button : 'none', buttons: this._buttons });
    const down = () => { this._buttons |= bit; return this._send('Input.dispatchMouseEvent', { ...base, type: 'mousePressed', button, buttons: this._buttons, clickCount }); };
    const up = () => { this._buttons &= ~bit; return this._send('Input.dispatchMouseEvent', { ...base, type: 'mouseReleased', button, buttons: this._buttons, clickCount }); };
    this._mouse = { x, y };
    if (action === 'move') await move();
    else if (action === 'down') await down();
    else if (action === 'up') await up();
    else if (action === 'click') { await move(); await down(); await up(); }
    else throw new Error('知らないマウス操作: ' + action);
  }

  /** 始点から終点まで押したまま動かす（steps 分割）。 */
  async drag(x0, y0, x1, y1, { steps = 10, button = 'left', delay = 0 } = {}) {
    await this.mouse('move', x0, y0);
    await this.mouse('down', x0, y0, { button });
    for (let i = 1; i <= steps; i++) {
      await this.mouse('move', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, { button });
      if (delay) await sleep(delay);
    }
    await this.mouse('up', x1, y1, { button });
  }

  async wheel(x, y, deltaX = 0, deltaY = 0) {
    await this._send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY, pointerType: 'mouse' });
  }

  /** page.key('Enter' | 'a' | 'Shift+ArrowLeft', { action: 'press'|'down'|'up' }) */
  async key(name, { action = 'press' } = {}) {
    let main = String(name);
    let modifiers = 0;
    if (main.length > 1 && main.includes('+') && !KEYS[main]) {
      const parts = main.split('+');
      main = parts.pop() || '+';
      for (const m of parts) {
        if (MOD_BIT[m] === undefined) throw new Error('知らない修飾キー: ' + m);
        modifiers |= MOD_BIT[m];
      }
    }
    const k = keyDef(main);
    modifiers |= k.modifiers;
    const sendText = k.text !== undefined && !(modifiers & 7);
    const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers };
    if (action === 'press' || action === 'down') {
      await this._send('Input.dispatchKeyEvent', sendText ? { ...base, type: 'keyDown', text: k.text, unmodifiedText: k.text } : { ...base, type: 'rawKeyDown' });
    }
    if (action === 'press' || action === 'up') await this._send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
  }

  /** 文字列を打つ（ASCII は 1 文字ずつキーイベント、それ以外は insertText）。 */
  async type(text, { delay = 0 } = {}) {
    for (const c of [...String(text)]) {
      if (c === '\n') await this.key('Enter');
      else if (c === '\t') await this.key('Tab');
      else if (/^[\x20-\x7e]$/.test(c)) await this.key(c);
      else await this._send('Input.insertText', { text: c });
      if (delay) await sleep(delay);
    }
  }

  wait(ms) { return sleep(ms); }

  /** 式が truthy になるまで待って、その値を返す。時間切れは Error。 */
  async waitFor(expression, { timeout = 10000, interval = 50 } = {}) {
    const t0 = Date.now();
    let lastError = null;
    for (;;) {
      try {
        const v = await this.eval(expression, { awaitPromise: true, timeout: Math.max(1000, timeout) });
        if (v) return v;
        lastError = null;
      } catch (e) { lastError = e; }
      if (Date.now() - t0 >= timeout) throw new Error(`page.waitFor: ${timeout}ms 待っても真にならない: ${expression}${lastError ? '（最後の例外: ' + lastError.message + '）' : ''}`);
      await sleep(interval);
    }
  }

  async close() {
    await this.browser.cdp.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {});
    const i = this.browser.pages.indexOf(this);
    if (i >= 0) this.browser.pages.splice(i, 1);
  }
}

// ───────────────────────── PNG の簡易デコード（スクリーンショットの検査用） ─────────────────────────

/** 8bit・非インターレースの PNG（Chrome の出力）を RGBA/RGB の生画素へ。→ { width, height, channels, data } */
export function decodePng(input) {
  const buf = Buffer.isBuffer(input) ? input : fs.readFileSync(input);
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) throw new Error('PNG ではない');
  let pos = 8, width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; interlace = data[12]; }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (bitDepth !== 8 || !channels || interlace) throw new Error(`未対応の PNG 形式（bitDepth ${bitDepth}, colorType ${colorType}, interlace ${interlace}）`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[o + x - channels] : 0;
      const b = y > 0 ? out[o - stride + x] : 0;
      const c = x >= channels && y > 0 ? out[o - stride + x - channels] : 0;
      let v = raw[src + x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[o + x] = v & 255;
    }
  }
  return { width, height, channels, data: out };
}

/**
 * 画像が「真っ黒・単色でない」かの判定材料。
 * nonBlackRatio = どれかの色成分が threshold を超える画素の割合 / distinctColors = 色数（4096 で打ち切り）/ uniform = 全画素同色
 * region = { x, y, width, height } で一部だけ見ることもできる。
 */
export function pngStats(input, { threshold = 16, region } = {}) {
  const { width, height, channels, data } = decodePng(input);
  const x0 = Math.max(0, Math.floor(region?.x ?? 0)), y0 = Math.max(0, Math.floor(region?.y ?? 0));
  const x1 = Math.min(width, x0 + Math.floor(region?.width ?? width)), y1 = Math.min(height, y0 + Math.floor(region?.height ?? height));
  const colors = new Set();
  let nonBlack = 0, luma = 0, n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * channels;
      const r = data[i], g = channels >= 3 ? data[i + 1] : r, b = channels >= 3 ? data[i + 2] : r;
      if (r > threshold || g > threshold || b > threshold) nonBlack++;
      luma += 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (colors.size < 4096) colors.add((r << 16) | (g << 8) | b);
      n++;
    }
  }
  return {
    width, height,
    nonBlackRatio: n ? +(nonBlack / n).toFixed(6) : 0,
    distinctColors: colors.size,
    meanLuma: n ? +(luma / n).toFixed(3) : 0,
    uniform: colors.size <= 1,
  };
}
