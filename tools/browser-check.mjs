#!/usr/bin/env node
// ページを実際にヘッドレスで開いて、エラーが出ていないかを確かめる CLI。
//
//   node tools/browser-check.mjs <html パスか URL> [--size 1400x900] [--wait ms] [--wait-for "式"] [--timeout ms]
//        [--eval "式"]… [--screenshot out.png] [--expect-no-errors] [--allow-errors] [--allow-network] [--max-logs N]
//
// 結果は JSON 1 個を標準出力へ。終了コード: 0 = 問題なし / 1 = ページのエラー・eval 失敗・待ち条件の時間切れ / 2 = 使い方の誤り・ブラウザを起動できない等
// （--allow-errors を付けた時だけ、ページのエラーがあっても 0。--expect-no-errors は既定の動作を明示するだけ。）

import fs from 'node:fs';
import path from 'node:path';
import { launch, toUrl } from './browser.mjs';

const USAGE = 'usage: node tools/browser-check.mjs <html パスか URL> [--size WxH] [--wait ms] [--wait-for "式"] [--timeout ms] [--eval "式"]… [--screenshot out.png] [--expect-no-errors] [--allow-errors] [--allow-network] [--max-logs N]';

function parseArgs(argv) {
  const o = { target: null, size: { width: 1400, height: 900 }, wait: 500, waitFor: [], timeout: 10000, evals: [], screenshot: null, allowErrors: false, allowNetwork: false, maxLogs: 200 };
  const need = (i, name) => { if (i >= argv.length) throw new Error(name + ' に値がない'); return argv[i]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--size') {
      const m = /^(\d+)[xX,](\d+)$/.exec(need(++i, a));
      if (!m) throw new Error('--size は 1400x900 の形で書く');
      o.size = { width: +m[1], height: +m[2] };
    } else if (a === '--wait') { o.wait = Number(need(++i, a)); if (!(o.wait >= 0)) throw new Error('--wait は 0 以上の ms'); }
    else if (a === '--wait-for') o.waitFor.push(need(++i, a));
    else if (a === '--timeout') { o.timeout = Number(need(++i, a)); if (!(o.timeout > 0)) throw new Error('--timeout は正の ms'); }
    else if (a === '--eval') o.evals.push(need(++i, a));
    else if (a === '--screenshot') o.screenshot = need(++i, a);
    else if (a === '--expect-no-errors') o.allowErrors = false;
    else if (a === '--allow-errors') o.allowErrors = true;
    else if (a === '--allow-network') o.allowNetwork = true;
    else if (a === '--max-logs') o.maxLogs = Number(need(++i, a));
    else if (a === '--help' || a === '-h') o.help = true;
    else if (a.startsWith('--')) throw new Error('知らないオプション: ' + a);
    else if (o.target === null) o.target = a;
    else throw new Error('対象は 1 つだけ: ' + a);
  }
  return o;
}

async function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (e) { process.stderr.write(e.message + '\n' + USAGE + '\n'); return 2; }
  if (opts.help || !opts.target) { process.stderr.write(USAGE + '\n'); return opts.help ? 0 : 2; }

  const t0 = Date.now();
  const result = { ok: false, target: opts.target, url: toUrl(opts.target), size: opts.size, title: null, evals: [], screenshot: null, errors: [], logs: [], logsTotal: 0, toolError: null, elapsedMs: 0 };
  const isFile = result.url.startsWith('file:');
  if (isFile && !fs.existsSync(path.resolve(opts.target))) {
    result.toolError = 'ファイルが無い: ' + path.resolve(opts.target);
    result.elapsedMs = Date.now() - t0;
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return 2;
  }

  let failed = false; // eval 失敗・待ち条件の時間切れ
  let code = 0;
  let browser = null;
  let page = null;
  try {
    browser = await launch({ size: opts.size, headless: true, allowNetwork: opts.allowNetwork });
    result.browser = browser.version?.product || path.basename(browser.executablePath);
    page = await browser.newPage(opts.target, { timeout: Math.max(opts.timeout, 30000) });
    for (const expr of opts.waitFor) {
      try { await page.waitFor(expr, { timeout: opts.timeout }); }
      catch (e) { failed = true; result.evals.push({ kind: 'wait-for', expression: expr, ok: false, error: e.message }); }
    }
    if (opts.wait > 0) await page.wait(opts.wait);
    try { result.title = await page.eval('document.title', { timeout: 5000 }); } catch {}
    for (const expr of opts.evals) {
      try { result.evals.push({ kind: 'eval', expression: expr, ok: true, value: await page.eval(expr, { awaitPromise: true, timeout: opts.timeout }) }); }
      catch (e) { failed = true; result.evals.push({ kind: 'eval', expression: expr, ok: false, error: e.message }); }
    }
    if (opts.screenshot) {
      try { result.screenshot = await page.screenshot(opts.screenshot); }
      catch (e) { failed = true; result.screenshot = { path: path.resolve(opts.screenshot), error: e.message }; }
    }
    await page.wait(30); // 直前の操作が出した console / 例外のイベントを受け取る
  } catch (e) {
    result.toolError = e.stack || String(e);
    code = 2;
  } finally {
    if (page) {
      result.errors = page.errors;
      result.logsTotal = page.logs.length;
      result.logs = opts.maxLogs >= 0 && page.logs.length > opts.maxLogs ? page.logs.slice(0, opts.maxLogs) : page.logs;
    }
    if (browser) {
      try { result.cleanup = await browser.close(); }
      catch (e) { result.cleanup = { error: e.message }; }
    }
  }
  if (code === 0 && (failed || (!opts.allowErrors && result.errors.length > 0))) code = 1;
  result.ok = code === 0;
  result.errorCount = result.errors.length;
  result.elapsedMs = Date.now() - t0;
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  return code;
}

main().then(
  (code) => { process.exitCode = code; },
  (e) => { process.stderr.write((e?.stack || String(e)) + '\n'); process.exitCode = 2; },
);
