#!/usr/bin/env node
// 回帰用 E2E: ページを実際にヘッドレスで開き、実マウス・実キー入力で一通り触って合否の表を出す。
//
//   node tools/e2e.mjs [index.html のパス（省略時は ../index.html）] [--screenshot out.png] [--verbose] [--strict] [--from N] [--shots dir]
//
// 名前が「既知:」で始まる行は、いま分かっている本体の不具合の見張り。再現している間は「既知」と出るだけで合否に入れない
// （--strict を付けると「既知NG」と出して不合格にする。集計では「失敗」と分けて数える。本体が直れば OK に変わる）。
// 終了コード: 0 = 全部通った / 1 = どれかのステップが失敗、またはページのエラー（console.error・例外）/ 2 = ブラウザを起動できない等
// 各ステップの後に「状態が有限（__ac.live.a と重みに NaN/∞ が無い）」「ページのエラー 0」「発散トースト無し」を確かめる。
// ページに足すのは観測用のもの（トーストの記録、クリック直後の採寸リスナー、検証結果の null 戻し）だけ。
//
// 拡張版（25 番以降）: 時間を止めて解剖（ボタンとキー）／ボールを運ぶ／表示オプション／地形も学ぶ／世界への随伴／
// カーソル行の随伴と随伴タブの L 番号／最小の世界／loss の符号の反転／文法エラー中の操作／空の体／発散／
// 実験ノート／立ち上がりのゆっくり再生／長回し 30 秒。
// ページは「?fast」付きで開く（学習の立ち上がりのゆっくり再生を切る）。ゆっくり再生の確認と長回しだけは「?fast」無し（＝利用者が見る既定）で読み込み直す。
// 開始時に実験ノートの記録（localStorage adjointCreatures.quests.v1）を消す。
//   --from N    N 番目のステップから実行する（1 番の起動は必ず走る。作る時の確認用）
//   --shots dir 要所のスクリーンショットを dir に残す（inspect / ball / viewopts-all-on / terrain-adv-10s / diverge / quests / boot-10s。
//               地形も学ぶ（敵）は 10 秒待ってから撮るので、付けると所要が 8 秒ほど延びる）
// 所要の目標は 200 秒（超えたら報告に書く。360 秒で打ち切る）。
// トーストには id が無いので、種類だけは文言で見分ける（TOAST_KIND）。暴走に数えるのは「発散」と「世界の端」だけで、
// 実験ノートの達成・行き詰まりの見張り・空からの姿勢リセット・ボールの置き直しは、数えて報告に出すだけ。

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch } from './browser.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
let target = null, shotPath = null, verbose = false, strict = false, fromStep = 1, shotsDir = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--screenshot') shotPath = argv[++i];
  else if (argv[i] === '--verbose') verbose = true;
  else if (argv[i] === '--strict') strict = true;
  else if (argv[i] === '--from') fromStep = Math.max(1, +argv[++i] || 1);
  else if (argv[i] === '--shots') shotsDir = path.resolve(argv[++i]);
  else if (!target) target = argv[i];
}
const isUrl = s => /^[a-zA-Z][a-zA-Z0-9+.-]*:[/][/]/.test(String(s));
if (!target || !isUrl(target)) target = path.resolve(target || path.join(HERE, '..', 'index.html'));
/** 開く URL。fast = true なら「?fast」を付ける（立ち上がりのゆっくり再生を切る） */
// 表示言語は日本語に固定する（この試験は日本語の文言で見分ける所がある。英語表示と言語の切り替えは tools/e2e_i18n.mjs）
const urlOf = (fast) => { const u = new URL(isUrl(target) ? target : pathToFileURL(target).href); u.search = fast ? '?fast&lang=ja' : '?lang=ja'; u.hash = ''; return u.href; };
const QUEST_KEY = 'adjointCreatures.quests.v1';
if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const T0 = Date.now();
const rows = [];
let browser = null, page = null, errSeen = 0, toastSeen = 0, fatal = null, maxDiv = 0, stepNo = 0;
const tailLines = [];
/** 読み込み直す前までに出たトースト（読み込み直すとページ側の記録が消えるので、こちらに貯める） */
const toastLog = [];
const TOAST_HOOK = `(() => { window.__e2eToasts = []; const t = document.getElementById('toast'); new MutationObserver(() => { const s = t.textContent; const a = window.__e2eToasts; if (s && a[a.length - 1] !== s) a.push(s); }).observe(t, { childList: true, characterData: true, subtree: true }); })()`;
/** トーストの分類（トーストには id が無いので、ここだけは文言で見分ける）。暴走扱いにするのは「発散」と「世界の端」だけ。
 *  実験ノートの達成・行き詰まりの見張り（揺さぶり／置き直し）・空へ飛んだ時の姿勢リセット・ボールの置き直しは、正常な案内として数えるだけ */
const TOAST_KIND = { quest: t => t.includes('実験ノート'), stallShake: t => t.includes('動けなかった'), stallReset: t => t.includes('行き詰まった'), sky: t => t.includes('空のかなた'), ballReset: t => t.includes('ボールが遠く'), diverged: t => t.includes('発散'), edge: t => t.includes('世界の端') };
const isRunaway = t => TOAST_KIND.diverged(t) || TOAST_KIND.edge(t);
/** ページを読み込み直す（fast = false なら「?fast」無し）。トーストの記録を貯めてから移り、観測のフックを付け直す */
async function reload(fast) {
  try { toastLog.push(...(await page.eval('window.__e2eToasts || []'))); } catch {}
  await page.goto(urlOf(fast), { timeout: 30000 });
  await page.waitFor('!!(window.__ac && window.__ac.lab && window.__acApi)', { timeout: 15000 });
  await page.eval(TOAST_HOOK);
  toastSeen = 0;
}

/** ページ側で関数を呼ぶ（引数は JSON で渡す） */
const call = (fn, ...a) => page.eval(`(${fn})(${a.map(x => JSON.stringify(x)).join(',')})`);
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const f2 = v => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(2) : String(v));

// ---------- ページ側の小物 ----------
const P = {
  finite: () => {
    const S = window.__ac;
    if (!S || !S.live || !S.lab) return { ok: false, why: '__ac.live が無い' };
    const a = S.live.a, m = S.lab.model, N = S.lab.body.N;
    for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return { ok: false, why: 'live.a[' + i + ']=' + a[i] };
    const p = m.P;
    for (let i = 0; i < p.length; i++) if (!Number.isFinite(p[i])) return { ok: false, why: '重み P[' + i + ']=' + p[i] };
    // 有限でも桁外れ（暴走）なら失敗にする。速度 1000 m/s 超は物理として壊れている
    let vmax = 0;
    for (const n of ['vx', 'vy']) { const o = m.arr(n).off; for (let i = 0; i < N; i++) vmax = Math.max(vmax, Math.abs(a[o + i])); }
    return { ok: vmax < 1e3, why: '質点の速度が桁外れ（' + vmax.toExponential(1) + ' m/s）', vmax, diverged: S.lab.trainer.diverged };
  },
  compile: () => {
    const el = document.getElementById('compileStatus');
    return { ok: el.classList.contains('ok') && el.textContent.startsWith('✓ コンパイル成功'), ng: el.classList.contains('ng'), text: el.textContent };
  },
  snap: () => {
    const S = window.__ac, m = S.lab.model, N = S.lab.body.N, xo = m.arr('x').off, yo = m.arr('y').off;
    let cx = 0, cy = 0;
    for (let i = 0; i < N; i++) { cx += S.live.a[xo + i]; cy += S.live.a[yo + i]; }
    return {
      x: Array.from(S.live.a.subarray(xo, xo + N)), y: Array.from(S.live.a.subarray(yo, yo + N)),
      comX: cx / N, comY: cy / N, steps: S.live.steps, frames: S.frames, iter: S.lab.trainer.iter, N, S: S.lab.body.S,
      learning: S.learning, grab: !!S.grab, flagDrag: !!S.flagDrag, goalX: S.goalX, hasGoal: S.hasGoal, objective: S.objective,
      terrainKind: S.terrainKind, presetId: S.presetId, errorLine: S.errorLine, verifyOk: S.verifyOk, nP: m.nP, T: m.T, horizon: S.horizon, seed: S.seed,
    };
  },
  /** 要素の中の割合位置の画面座標と、そこに本当にその要素が出ているか */
  point: (sel, fx, fy) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const rc = el.getBoundingClientRect();
    const x = rc.left + rc.width * fx, y = rc.top + rc.height * fy;
    const hit = document.elementFromPoint(x, y);
    return { x, y, w: rc.width, h: rc.height, left: rc.left, top: rc.top, hit: !!hit && (hit === el || el.contains(hit)), hitTag: hit ? hit.tagName + '#' + hit.id : 'なし' };
  },
  /** 舞台の世界座標 → 画面座標 */
  stagePoint: (wx, wy) => {
    const S = window.__ac, R = window.AC.render, rc = document.getElementById('stage').getBoundingClientRect();
    return { x: rc.left + R.sx(S.cam, wx), y: rc.top + R.sy(S.cam, wy), left: rc.left, top: rc.top, right: rc.right, bottom: rc.bottom, ppm: S.cam.ppm };
  },
  mark: () => { const S = window.__ac; window.__e2eLab = S.lab; S.verifyOk = null; return true; },
  rebuilt: () => {
    const S = window.__ac, el = document.getElementById('compileStatus');
    return S.lab !== window.__e2eLab && el.classList.contains('ok') && el.textContent.startsWith('✓ コンパイル成功');
  },
  verifyText: () => document.getElementById('verify').textContent,
  toasts: () => window.__e2eToasts || [],
};

async function clickSel(sel, fx = 0.5, fy = 0.5) {
  const p = await call(P.point, sel, fx, fy);
  assert(p, '要素が無い: ' + sel);
  assert(p.hit, `要素がクリック位置に出ていない: ${sel}（そこにあるのは ${p.hitTag}）`);
  await page.mouse('click', p.x, p.y);
  return p;
}
/** 再構築を起こすクリック。新しい lab とコンパイル成功、検証 ✓ まで待つ */
async function clickRebuild(sel, { verify = true, timeout = 6000 } = {}) {
  await call(P.mark);
  await clickSel(sel);
  await waitRebuilt(timeout, sel);
  if (verify) await waitVerify(sel);
}
async function waitRebuilt(timeout, what) {
  try { await page.waitFor(`(${P.rebuilt})()`, { timeout, interval: 25 }); }
  catch { const c = await call(P.compile); throw new Error(`${what}: 再構築されない / コンパイル表示「${c.text.split('\n')[0]}」`); }
}
async function waitVerify(what) {
  try { await page.waitFor('window.__ac.verifyOk !== null && window.__ac.verifyOk !== undefined', { timeout: 6000, interval: 25 }); }
  catch { throw new Error(`${what}: 検証が 6 秒たっても終わらない`); }
  const ok = await page.eval('window.__ac.verifyOk');
  if (ok !== true) throw new Error(`${what}: 検証 ✗ ${(await call(P.verifyText)).replace(/\s+/g, ' ')}`);
}

async function step(name, fn, { known = false } = {}) {
  const t0 = Date.now();
  let ok = true, note = '', warn = false;
  if (++stepNo < fromStep && stepNo !== 1) return;
  if (!page) { rows.push({ name, ok: false, ms: 0, note: '（ページが無いので未実行）' }); return; }
  try { note = (await fn()) || ''; } catch (e) { if (known && !strict) warn = true; else ok = false; note = String(e && e.message ? e.message : e).split('\n')[0]; }
  try {
    await sleep(40);
    const fin = await call(P.finite);
    if (!fin.ok) { if (known && !strict) warn = true; else ok = false; note += ' ／ 状態が壊れている: ' + fin.why; }
    const ts = await call(P.toasts);
    // 「世界の端」は +71.75 m。既定の体でも 20 秒ほど走り続ければ着くので、長く走らせるステップは頭で出発点へ戻している。
    // それでも出たら、状態の暴走（位置が一気に飛んだ）を疑う。実験ノート・行き詰まりの見張り・空からの復帰のトーストは暴走に数えない
    const bad = ts.slice(toastSeen).filter(isRunaway);
    toastSeen = ts.length;
    if (bad.length) { if (known && !strict) warn = true; else ok = false; note += ' ／ 暴走を示すトースト: ' + bad[0]; }
    if (!known && fin.ok) maxDiv = Math.max(maxDiv, fin.diverged || 0);
  } catch (e) { ok = false; note += ' ／ 事後確認に失敗: ' + e.message.split('\n')[0]; }
  const errs = page.errors.slice(errSeen); errSeen = page.errors.length;
  if (errs.length) { ok = false; note += ` ／ ページのエラー ${errs.length} 件: ${errs[0].kind} ${errs[0].text}`; }
  rows.push({ name, ok, warn: ok && warn, known, ms: Date.now() - t0, note });
  if (verbose) process.stderr.write(`${ok ? 'OK  ' : 'FAIL'} ${name}  ${note}\n`);
}

async function main() {
  if (!isUrl(target) && !fs.existsSync(target)) { process.stderr.write('ファイルが無い: ' + target + '\n'); return 2; }
  try {
    browser = await launch({ size: { width: 1500, height: 900 }, headless: true });
    page = await browser.newPage(urlOf(true), { timeout: 30000 });
  } catch (e) { fatal = e; rows.push({ name: '起動', ok: false, ms: Date.now() - T0, note: String(e.message).split('\n')[0] }); return 2; }

  await step('起動', async () => {
    await page.waitFor('!!(window.__ac && window.__ac.lab && window.__acApi)', { timeout: 15000 });
    // 実験ノートの記録を消してから始める（前の実行の記録が残っていたら、消して読み込み直す）
    const had = await page.eval(`(() => { let v = null; try { v = localStorage.getItem(${JSON.stringify(QUEST_KEY)}); localStorage.removeItem(${JSON.stringify(QUEST_KEY)}); } catch (e) {} return { stored: v, done: Object.keys(window.__ac.quests ? window.__ac.quests.done : {}).length }; })()`);
    if (had.stored && had.stored !== '{}' && had.done > 0) { await page.goto(urlOf(true), { timeout: 30000 }); await page.waitFor('!!(window.__ac && window.__ac.lab && window.__acApi)', { timeout: 15000 }); }
    await page.eval(TOAST_HOOK);
    const s = await call(P.snap);
    const q = await page.eval(`({ slowStart: window.__ac.slowStart, done: Object.keys(window.__ac.quests ? window.__ac.quests.done : {}).length, bar: !!document.getElementById('questBar') })`);
    assert(q.slowStart === false, '「?fast」を付けて開いたのに __ac.slowStart が false でない: ' + q.slowStart);
    assert(q.bar && q.done === 0, `実験ノートが無い、または記録を消しても達成が残っている（#questBar=${q.bar}, 達成 ${q.done} 個）`);
    return `質点 ${s.N}・ばね ${s.S}・重み ${s.nP}（?fast・実験ノートの記録は空）`;
  });

  await step('コンパイル成功の表示', async () => {
    const c = await call(P.compile);
    assert(c.ok, 'コンパイル表示: ' + c.text.split('\n')[0]);
    return c.text.split('\n')[0].slice(0, 60);
  });

  await step('検証 ✓', async () => {
    await page.waitFor('window.__ac.verifyOk === true', { timeout: 8000 }).catch(async () => { throw new Error('verifyOk が true にならない: ' + (await call(P.verifyText)).replace(/\s+/g, ' ')); });
    const n = await page.eval(`document.querySelectorAll('#verify .ok').length + ':' + document.querySelectorAll('#verify .ng').length`);
    const [nOk, nNg] = n.split(':').map(Number);
    assert(nOk >= 2 && nNg === 0, '検証欄の ✓:✗ = ' + n + '（✓ 2 行以上・✗ 0 行のはず）');
    const t = (await call(P.verifyText)).match(/相対誤差 ([0-9.eE+-]+)/);
    return '相対誤差 ' + (t ? t[1] : '?');
  });

  await step('学習が進む', async () => {
    const a = await call(P.snap); await sleep(600); const b = await call(P.snap);
    assert(b.iter > a.iter, `trainer.iter が増えない（${a.iter} → ${b.iter}）`);
    return `iter ${a.iter} → ${b.iter}（0.6 秒）`;
  });

  await step('生きものが動く', async () => {
    const a = await call(P.snap); await sleep(1500); const b = await call(P.snap);
    let d = 0; for (let i = 0; i < a.N; i++) d = Math.max(d, Math.abs(a.x[i] - b.x[i]), Math.abs(a.y[i] - b.y[i]));
    assert(b.steps > a.steps && b.frames > a.frames, `舞台が進んでいない（steps ${a.steps} → ${b.steps}, frames ${a.frames} → ${b.frames}）`);
    assert(d > 0.005, `質点がほぼ動いていない（最大変位 ${d.toExponential(2)} m）`);
    return `1.5 秒で最大変位 ${f2(d)} m・重心 x ${f2(a.comX)} → ${f2(b.comX)}・${b.frames - a.frames} フレーム`;
  });

  await step('目的 9 個を実クリックで切替', async () => {
    const ids = await page.eval(`window.AC.worlds.objectives.map(o => o.id)`);
    assert(ids.length === 9 && ids.includes('ball'), '目的が 9 個（ball を含む）でない: ' + ids.join(','));
    const order = ids.filter(i => i !== 'go').concat('go');
    for (const id of order) {
      await clickRebuild(`#objectives button[data-id="${id}"]`);
      const r = await page.eval(`(() => { const S = window.__ac, id = ${JSON.stringify(id)}; const b = document.querySelector('#objectives button[data-id="' + id + '"]'); return { obj: S.objective, active: b.classList.contains('active'), code: document.getElementById('code').value === window.AC.worlds.build(id), src: S.source === window.AC.worlds.build(id), note: document.getElementById('objNote').textContent.length }; })()`);
      assert(r.obj === id && r.active, `目的 ${id}: 切り替わらない（objective=${r.obj}, active=${r.active}）`);
      assert(r.code && r.src, `目的 ${id}: エディタの内容が目的の世界プログラムと違う`);
      await sleep(250);
      const fin = await call(P.finite); assert(fin.ok, `目的 ${id}: ${fin.why}`);
    }
    return order.join(' → ') + '（各コンパイル成功・検証 ✓）';
  });

  await step('地形 6 種', async () => {
    const ids = await page.eval(`window.AC.worlds.terrains.map(o => o.id)`);
    assert(ids.length === 6, '地形の数が 6 でない: ' + ids.length);
    const sig = {};
    for (const id of ids.filter(i => i !== 'flat').concat('flat')) {
      await clickSel(`#terrains button[data-id="${id}"]`);
      await sleep(350);
      const r = await page.eval(`(() => { const S = window.__ac, id = ${JSON.stringify(id)}; const b = document.querySelector('#terrains button[data-id="' + id + '"]'); let s = 0, mn = Infinity, mx = -Infinity, fin = true; for (let i = 0; i < S.terrain.length; i++) { const v = S.terrain[i]; if (!Number.isFinite(v)) fin = false; s += v * ((i % 13) + 1); mn = Math.min(mn, v); mx = Math.max(mx, v); } return { kind: S.terrainKind, active: b.classList.contains('active'), s, mn, mx, fin, n: S.terrain.length, same: S.terra && S.terra.ground === S.terrain }; })()`);
      assert(r.kind === id && r.active, `地形 ${id}: 切り替わらない（terrainKind=${r.kind}）`);
      assert(r.fin && r.same, `地形 ${id}: 地形の配列が有限でない、または舞台の地形と別物`);
      if (id !== 'flat') assert(r.mx - r.mn > 0.02, `地形 ${id}: 平らなまま（高低差 ${r.mx - r.mn}）`);
      else assert(r.mx === 0 && r.mn === 0, `地形 flat: 0 でない値が残る（${r.mn}〜${r.mx}）`);
      sig[id] = r.s.toFixed(3);
      const fin = await call(P.finite); assert(fin.ok, `地形 ${id}: ${fin.why}`);
    }
    assert(new Set(Object.values(sig)).size === ids.length, '地形どうしが同じ中身: ' + JSON.stringify(sig));
    return ids.join(', ') + '（中身はすべて別・最後は平地）';
  });

  await step('プリセット全部を実クリック', async () => {
    const ids = await page.eval(`Object.keys(window.AC.creature.PRESETS)`);
    const order = ids.filter(i => i !== 'galloper').concat('galloper');
    const sizes = [];
    for (const id of order) {
      await clickRebuild(`#presets button[data-id="${id}"]`);
      await sleep(200);
      const s = await call(P.snap);
      assert(s.presetId === id, `プリセット ${id}: presetId=${s.presetId}`);
      const act = await page.eval(`document.querySelector('#presets button[data-id="${id}"]').classList.contains('active')`);
      assert(act, `プリセット ${id}: ボタンが active にならない`);
      const fin = await call(P.finite); assert(fin.ok, `プリセット ${id}: ${fin.why}`);
      const b = await call(P.snap);
      assert(b.iter > 0, `プリセット ${id}: 学習が始まらない（iter ${b.iter}）`);
      sizes.push(s.N);
    }
    return `${order.length} 体（質点 ${Math.min(...sizes)}〜${Math.max(...sizes)}）各コンパイル成功・検証 ✓・有限`;
  });

  await step('マス絵を実マウスで描く', async () => {
    const CP = 22;
    const a = await call(P.snap);
    const g0 = await page.eval(`window.__ac.grid.map(r => r.join(''))`);
    const rc = await call(P.point, '#painter', 0, 0);
    assert(Math.abs(rc.w - 264) < 1 && Math.abs(rc.h - 154) < 1, `マス絵のキャンバスが縮んで表示されている（${rc.w}x${rc.h}、想定 264x154）。マスの判定がずれる`);
    const cell = (r, c) => [rc.left + (c + 0.5) * CP, rc.top + (r + 0.5) * CP];
    // 既定の筆（筋肉）で、ギャロッパーの背の上（行 3 の列 4〜7）をなぞる
    await call(P.mark);
    const [x0, y0] = cell(3, 4), [x1, y1] = cell(3, 7);
    await page.drag(x0, y0, x1, y1, { steps: 9, delay: 15 });
    await waitRebuilt(4000, 'マス絵（筋肉でなぞる）'); await waitVerify('マス絵（筋肉でなぞる）');
    const b = await call(P.snap);
    const g1 = await page.eval(`window.__ac.grid.map(r => r.join(''))`);
    assert(g1[3].slice(4, 8) === 'mmmm', `なぞったマスが筋肉にならない: 行 3 = "${g1[3]}"（前 "${g0[3]}"）`);
    assert(b.N !== a.N && b.S !== a.S, `体が変わらない（質点 ${a.N} → ${b.N}）`);
    assert(b.presetId === null, 'プリセットの選択が外れない: ' + b.presetId);
    // 「消す」を実クリックで選び、1 マス消す
    await clickSel('input[name=brush][value="."]');
    await call(P.mark);
    const [x2, y2] = cell(3, 7);
    await page.mouse('click', x2, y2);
    await waitRebuilt(4000, 'マス絵（消す）'); await waitVerify('マス絵（消す）');
    const c = await call(P.snap);
    const g2 = await page.eval(`window.__ac.grid.map(r => r.join(''))`);
    assert(g2[3][7] === '.' && c.N < b.N, `消えない: 行 3 = "${g2[3]}", 質点 ${b.N} → ${c.N}`);
    await clickSel('input[name=brush][value="m"]');
    return `質点 ${a.N} → ${b.N}（筋肉 4 マス）→ ${c.N}（1 マス消す）`;
  });

  await step('質点をつかんで上へドラッグ', async () => {
    await clickRebuild('#presets button[data-id="galloper"]');
    await sleep(800);
    const a = await call(P.snap);
    let top = 0; for (let i = 1; i < a.N; i++) if (a.y[i] > a.y[top]) top = i;
    const p = await call(P.stagePoint, a.x[top], a.y[top]);
    const hit = await page.eval(`(() => { const h = document.elementFromPoint(${p.x}, ${p.y}); return h ? h.id : ''; })()`);
    assert(hit === 'stage', `質点の位置にあるのが舞台のキャンバスでない: #${hit}`);
    const yEnd = Math.max(p.top + 12, p.y - 170);
    await page.mouse('move', p.x, p.y);
    await page.mouse('down', p.x, p.y);
    const g0 = await call(P.snap);
    for (let i = 1; i <= 12; i++) { await page.mouse('move', p.x, p.y + (yEnd - p.y) * i / 12); await sleep(30); }
    await sleep(700);
    const h = await call(P.snap);
    const cls = await page.eval(`document.getElementById('stage').classList.contains('grabbing')`);
    await page.mouse('up', p.x, yEnd);
    await sleep(60);
    const r = await call(P.snap);
    assert(g0.grab, 'ボタンを押しても質点をつかめない（__ac.grab が null）');
    assert(h.grab && cls, 'ドラッグ中につかみが外れた');
    assert(!r.grab, '離してもつかんだまま');
    const lift = (p.y - yEnd) / p.ppm;
    assert(h.comY - a.comY > 0.15, `重心が上がらない（${f2(a.comY)} → ${f2(h.comY)} m、マウスは ${f2(lift)} m 上へ）`);
    return `重心 y ${f2(a.comY)} → ${f2(h.comY)} m（マウスを ${f2(lift)} m 上へ）`;
  });

  await step('旗をドラッグして追わせる', async () => {
    await clickRebuild('#presets button[data-id="galloper"]', { verify: false }); // 出発点から始める（直前につかんで放った体が遠くにいることがある）
    await clickRebuild('#objectives button[data-id="flag"]');
    assert(await page.eval('window.__ac.hasGoal === true'), '旗を追う目的なのに hasGoal が false');
    // まず最初の旗の所まで来るのを待つ（走っている最中はカメラが流れて、ドラッグの判定がぶれる）
    const s0 = await call(P.snap);
    await page.waitFor(`(() => { const S = window.__ac; return Math.abs(S.comX - S.goalX) < 0.5 && Math.abs(S.speed) < 0.8; })()`, { timeout: 12000, interval: 100 })
      .catch(async () => { const s = await call(P.snap); throw new Error(`最初の旗（x=${f2(s.goalX)}）へ 12 秒たっても着かない（重心 x ${f2(s0.comX)} → ${f2(s.comX)}）`); });
    const a = await call(P.snap);
    // 生きものから 1 m ほど離れた何もない所（画面で余地の広い側。左右が同じくらいなら後ろ = 左）を押し、さらに外へ引く
    const c = await call(P.stagePoint, a.comX, 0.45);
    const roomL = c.x - c.left - 16, roomR = c.right - c.x - 16;
    const dir = roomL >= Math.min(roomR, 1.7 * c.ppm) ? -1 : 1, room = dir < 0 ? roomL : roomR;
    assert(room > 0.9 * c.ppm, `舞台に旗を置く余地が無い（左 ${f2(roomL / c.ppm)} m・右 ${f2(roomR / c.ppm)} m）`);
    const off0 = Math.min(1.0 * c.ppm, room - 0.3 * c.ppm), off1 = Math.min(off0 + 0.7 * c.ppm, room);
    const p0 = { x: c.x + dir * off0, y: c.y }, p1x = c.x + dir * off1, pulled = (off1 - off0) / c.ppm;
    await page.mouse('move', p0.x, p0.y);
    await page.mouse('down', p0.x, p0.y);
    const d0 = await call(P.snap);
    for (let i = 1; i <= 8; i++) { await page.mouse('move', p0.x + (p1x - p0.x) * i / 8, p0.y); await sleep(20); }
    const d1 = await call(P.snap);
    const under = await page.eval(`(() => { const S = window.__ac, rc = document.getElementById('stage').getBoundingClientRect(); return window.AC.render.toWorld(S.cam, ${p1x} - rc.left, ${p0.y} - rc.top)[0]; })()`);
    await page.mouse('up', p1x, p0.y);
    const b = await call(P.snap);
    assert(d0.flagDrag && !d0.grab, `旗をつかめない（flagDrag=${d0.flagDrag}, grab=${d0.grab}）`);
    assert(Math.abs(d0.goalX - a.goalX) > 0.05, `押しても goalX が変わらない（${f2(a.goalX)} → ${f2(d0.goalX)}）`);
    assert(Math.abs(d1.goalX - under) < 0.35, `旗がマウスの下に来ない（goalX ${f2(d1.goalX)}、マウスの下は x=${f2(under)}）`);
    // カメラが生きものを追って流れるので、引いた向きと量は「マウスの下に旗がある」ことで確かめる（上の行）。ここは動いたことだけ見る
    assert(Math.abs(d1.goalX - d0.goalX) > 0.03, `引いても goalX が動かない（${f2(d0.goalX)} → ${f2(d1.goalX)}、マウスは ${dir < 0 ? '左' : '右'}へ ${f2(pulled)} m）`);
    assert(!b.flagDrag, '離しても旗をつかんだまま');
    const goal = b.goalX, dist0 = Math.abs(b.comX - goal);
    // 旗へ向かう: 旗から 0.4 m 以内に来るまで（最長 12 秒。実測では 1.5〜2 秒で着く）
    let best = dist0, t = Date.now(), now = b;
    while (Date.now() - t < 12000) {
      await sleep(250);
      now = await call(P.snap);
      best = Math.min(best, Math.abs(now.comX - now.goalX));
      if (best < 0.4) break;
    }
    const sec = ((Date.now() - t) / 1000).toFixed(1);
    assert(Math.abs(now.goalX - goal) < 1e-9, '旗が勝手に動いた');
    assert(dist0 > 0.7, `旗が近すぎて判定できない（距離 ${f2(dist0)} m）`);
    assert(best < 0.4, `旗（x=${f2(goal)}）へ着かない: 距離 ${f2(dist0)} → 最小 ${f2(best)} m（${sec} 秒）`);
    return `${dir < 0 ? '左' : '右'}へ置く: goalX ${f2(a.goalX)} → ${f2(goal)}、旗までの距離 ${f2(dist0)} → ${f2(best)} m（${sec} 秒）`;
  });

  await step('なぞって描くで地形が変わる', async () => {
    const a = await call(P.snap);
    assert(await page.eval('!!window.__ac.terra'), 'この世界に地形が無い');
    await clickSel('#btnSculpt');
    assert(await page.eval(`window.__ac.sculpt === true && document.getElementById('btnSculpt').classList.contains('active')`), '「なぞって描く」が入らない');
    await page.eval('window.__e2eT = Float64Array.from(window.__ac.terrain)');
    const p0 = await call(P.stagePoint, a.comX + 0.9, 0.5), p1 = await call(P.stagePoint, a.comX + 1.7, 0.5);
    const xe = Math.min(p1.x, p0.right - 14);
    await page.drag(p0.x, p0.y, xe, p0.y, { steps: 10, delay: 15 });
    const r = await page.eval(`(() => { const S = window.__ac, t = window.__e2eT; let d = 0, mx = 0, n = 0, fin = true; for (let i = 0; i < t.length; i++) { const v = Math.abs(S.terrain[i] - t[i]); if (!Number.isFinite(S.terrain[i])) fin = false; d += v; if (v > 1e-9) n++; mx = Math.max(mx, S.terrain[i]); } return { d, mx, n, fin, kind: S.terrainKind, grab: !!S.grab, sculpting: !!S.sculpting, act: !!document.querySelector('#terrains button.active') }; })()`);
    assert(r.fin, '地形に非有限の値');
    assert(r.n > 0 && r.d > 0.05, `地形が変わらない（変わった点 ${r.n}、差の合計 ${r.d}）`);
    assert(r.kind === 'custom', '地形の種類が custom にならない: ' + r.kind);
    assert(!r.sculpting && !r.grab, '離しても描画中のまま');
    await clickSel('#btnSculpt');
    assert(await page.eval('window.__ac.sculpt === false'), '「なぞって描く」が外れない');
    await clickSel('#terrains button[data-id="flat"]');
    await sleep(200);
    assert(await page.eval(`window.__ac.terrainKind === 'flat' && window.__ac.terrain.every(v => v === 0)`), '平地に戻らない');
    return `${r.n} 点が変化（最高 ${f2(r.mx)} m）、種類 = custom → 平地へ戻した`;
  });

  let srcBefore = '';
  await step('エディタに文法エラー', async () => {
    srcBefore = await page.eval(`document.getElementById('code').value`);
    await page.eval('window.__e2eLab = window.__ac.lab');
    await clickSel('#code', 0.5, 0.3);
    assert(await page.eval(`document.activeElement === document.getElementById('code')`), 'クリックしてもエディタにフォーカスが入らない');
    await page.key('Control+End');
    let atEnd = await page.eval(`(() => { const c = document.getElementById('code'); return c.selectionStart === c.value.length && c.selectionEnd === c.value.length; })()`);
    if (!atEnd) await page.eval(`(() => { const c = document.getElementById('code'); c.setSelectionRange(c.value.length, c.value.length); })()`);
    await page.type('\n@@ (');
    const typed = await page.eval(`document.getElementById('code').value`);
    assert(typed === srcBefore + '\n@@ (', 'キー入力がエディタに入らない');
    await page.waitFor(`document.getElementById('compileStatus').classList.contains('ng')`, { timeout: 4000 }).catch(() => { throw new Error('エラー表示にならない'); });
    const a = await call(P.snap);
    const r = await page.eval(`(() => { const S = window.__ac, el = document.getElementById('compileStatus'), g = document.getElementById('gutter'), sp = g.querySelectorAll('span.err'); let vis = null; if (sp.length) { const a = sp[0].getBoundingClientRect(), b = g.getBoundingClientRect(); vis = a.top >= b.top - 1 && a.bottom <= b.bottom + 1; } return { text: el.textContent, n: sp.length, line: sp.length ? sp[0].textContent : '', vis, lines: document.getElementById('code').value.split('\\n').length, sameLab: S.lab === window.__e2eLab, color: sp.length ? getComputedStyle(sp[0]).color + '/' + getComputedStyle(sp[0]).backgroundColor : '', base: getComputedStyle(g).color }; })()`);
    assert(r.text.startsWith('✗'), 'エラー文が ✗ で始まらない: ' + r.text.split('\n')[0]);
    assert(r.text.includes('直前の世界のまま'), '「直前の世界のまま」の案内が無い');
    assert(a.errorLine === r.lines, `エラー行が打った行でない（errorLine=${a.errorLine}, 打ったのは ${r.lines} 行目）`);
    assert(r.n === 1 && r.line === String(a.errorLine), `行番号の強調が無い、または行が違う（span.err ${r.n} 個, "${r.line}"）`);
    assert(r.color.split('/')[0] !== r.base || !/rgba\(0, 0, 0, 0\)/.test(r.color.split('/')[1]), '強調行の見た目が他の行と同じ');
    assert(r.vis, 'エラー行の強調が行番号欄の見える範囲に無い');
    assert(r.sameLab, 'エラーなのに世界が差し替わった');
    await sleep(500);
    const b = await call(P.snap);
    assert(b.steps > a.steps && b.iter > a.iter, `エラー中に舞台が止まった（steps ${a.steps} → ${b.steps}, iter ${a.iter} → ${b.iter}）`);
    return `${r.text.split('\n')[0]}／行 ${a.errorLine} を強調／舞台は継続${atEnd ? '' : '（Ctrl+End が効かず、キャレットは直接置いた）'}`;
  });

  await step('直す', async () => {
    await call(P.mark);
    for (let i = 0; i < 5; i++) await page.key('Backspace');
    const v = await page.eval(`document.getElementById('code').value`);
    assert(v === srcBefore, 'Backspace で元の文に戻らない');
    await waitRebuilt(4000, '直した後'); await waitVerify('直した後');
    const r = await page.eval(`({ line: window.__ac.errorLine, n: document.querySelectorAll('#gutter span.err').length })`);
    assert(r.line === 0 && r.n === 0, `エラー行の強調が残る（errorLine=${r.line}, span.err ${r.n}）`);
    return 'コンパイル成功に戻り、強調も消えた';
  });

  await step('スライダー操作', async () => {
    const info = await page.eval(`(() => { const rows = [...document.querySelectorAll('#sliders .row')]; let k = rows.findIndex(r => r.querySelector('label').title === 'mu'); if (k < 0) k = 0; const r = rows[k]; return { n: rows.length, k, name: r.querySelector('label').title, before: window.__ac.lab.model.get(r.querySelector('label').title), min: +r.querySelector('input').min, max: +r.querySelector('input').max }; })()`);
    assert(info.n > 0, '定数スライダーが 1 本も無い');
    const sel = `#sliders .row:nth-child(${info.k + 1}) input`;
    await clickSel(sel, 0.85, 0.5);
    await sleep(120);
    const r = await page.eval(`(() => { const S = window.__ac, r = document.querySelectorAll('#sliders .row')[${info.k}], name = ${JSON.stringify(info.name)}; return { v: S.lab.model.get(name), inp: +r.querySelector('input').value, ov: S.constOverrides[name], shown: r.querySelector('.v').textContent }; })()`);
    assert(r.v !== info.before, `${info.name}: スライダーを押しても定数が変わらない（${info.before}）`);
    // 本体が値をきりのいい刻みに丸めることがあるので、スライダーの生の値とは範囲の 1% まで許す
    assert(Math.abs(r.v - r.inp) <= (info.max - info.min) / 100 && r.ov === r.v, `${info.name}: model=${r.v}, スライダー=${r.inp}, 上書き=${r.ov} が揃わない`);
    assert(Math.abs(+r.shown - r.inp) <= 0.006, `${info.name}: 表示 "${r.shown}" が値 ${r.inp} と違う`);
    await sleep(500);
    return `${info.name}: ${info.before} → ${r.v}（${info.n} 本中 ${info.k + 1} 本目、範囲 ${info.min}〜${info.max}）`;
  });

  await step('既定の世界に戻す', async () => {
    await clickRebuild('#btnRevert');
    const r = await page.eval(`(() => { const S = window.__ac; return { ov: Object.keys(S.constOverrides).length, mu: S.lab.model.has('mu') ? S.lab.model.get('mu') : null, code: document.getElementById('code').value === window.AC.worlds.build(S.objective) }; })()`);
    assert(r.ov === 0 && r.code, '上書きやエディタが既定に戻らない');
    return `定数の上書き 0 個、mu = ${r.mu}`;
  });

  await step('学習停止/再開', async () => {
    await clickSel('#btnLearn');
    await sleep(80);
    const a = await call(P.snap); await sleep(500); const b = await call(P.snap);
    const t1 = await page.eval(`document.getElementById('btnLearn').textContent + '|' + document.getElementById('hud').textContent`);
    assert(!a.learning, '止まらない（learning が true のまま）');
    assert(b.iter === a.iter, `止めたのに iter が増える（${a.iter} → ${b.iter}）`);
    assert(b.steps > a.steps, '学習を止めたら舞台まで止まった');
    assert(t1.includes('再開') && t1.includes('学習は停止中'), 'ボタンか HUD の表示が停止中にならない: ' + t1.replace(/\s+/g, ' ').slice(0, 80));
    await clickSel('#btnLearn');
    await sleep(80);
    const c = await call(P.snap); await sleep(500); const d = await call(P.snap);
    assert(c.learning && d.iter > c.iter, `再開しない（iter ${c.iter} → ${d.iter}）`);
    return `停止中 iter ${a.iter} のまま・舞台は継続 → 再開後 ${c.iter} → ${d.iter}`;
  });

  await step('姿勢を戻す', async () => {
    // クリックの処理が終わった直後（同じイベントの中）に、形が休みの姿勢と一致するかを採寸する
    await page.eval(`(() => { const shape = () => { const S = window.__ac, m = S.lab.model, N = S.lab.body.N, xo = m.arr('x').off, yo = m.arr('y').off, a = S.live.a, r = S.rest; let d = 0; for (let i = 0; i < N; i++) d = Math.max(d, Math.abs((a[xo + i] - a[xo]) - (r[xo + i] - r[xo])), Math.abs((a[yo + i] - a[yo]) - (r[yo + i] - r[yo]))); let cx = 0; for (let i = 0; i < N; i++) cx += a[xo + i]; return { d, cx: cx / N }; }; window.__e2ePoseBefore = shape(); document.getElementById('btnPose').addEventListener('click', () => { window.__e2ePoseAfter = shape(); }, { once: true }); })()`);
    await clickSel('#btnPose');
    await sleep(60);
    const r = await page.eval(`({ b: window.__e2ePoseBefore, a: window.__e2ePoseAfter || null, toast: document.getElementById('toast').textContent, show: document.getElementById('toast').classList.contains('show'), last: (window.__e2eToasts || []).slice(-3) })`);
    assert(r.a, 'クリックが届かない');
    assert(r.a.d < 1e-9, `休みの姿勢に戻らない（形のずれ ${r.a.d.toExponential(2)} m）`);
    // 同じ瞬間に実験ノートの達成トーストが重なることがあるので、直近の記録に入っていればよい
    assert((r.toast === '姿勢を戻しました' || r.last.includes('姿勢を戻しました')) && r.show, 'トーストが出ない: ' + r.toast);
    return `形のずれ ${r.b.d.toExponential(1)} → ${r.a.d.toExponential(1)} m、重心 x ${f2(r.b.cx)} → ${f2(r.a.cx)}（場所はそのまま）`;
  });

  await step('脳を初期化', async () => {
    await page.waitFor('window.__ac.lab.trainer.iter > 150', { timeout: 6000 });
    const hash = `(() => { const p = window.__ac.lab.model.P; let s = 0; for (let i = 0; i < p.length; i++) s += Math.abs(p[i]) * ((i % 7) + 1); return s; })()`;
    const a = await call(P.snap), ha = await page.eval(hash);
    await clickSel('#btnBrain');
    await sleep(50);
    const b = await call(P.snap), hb = await page.eval(hash);
    const toast = await page.eval(`document.getElementById('toast').textContent + ' ／ ' + (window.__e2eToasts || []).slice(-3).join(' ／ ')`);   // 実験ノートの達成トーストが重なっても見落とさないよう、直近の記録も見る
    assert(b.seed === a.seed + 1, `乱数の種が進まない（${a.seed} → ${b.seed}）`);
    assert(Math.abs(ha - hb) > 1e-9, '重みが変わらない');
    assert(b.iter < a.iter, `反復の数が戻らない（${a.iter} → ${b.iter}）`);
    assert(toast.includes('脳を初期化しました'), 'トーストが出ない: ' + toast);
    await sleep(400);
    const c = await call(P.snap);
    assert(c.iter > b.iter, '初期化の後に学習が進まない');
    return `種 ${a.seed} → ${b.seed}、iter ${a.iter} → ${b.iter} → ${c.iter}`;
  });

  await step('予知スライダー', async () => {
    const a = await call(P.snap);
    await clickSel('#rngHorizon', 0.8, 0.5);
    await sleep(100);
    const b = await call(P.snap);
    const r = await page.eval(`({ v: +document.getElementById('rngHorizon').value, lbl: document.getElementById('lblHorizon').textContent, dt: window.__ac.lab.model.dt, hud: document.getElementById('hud').textContent })`);
    assert(b.horizon !== a.horizon && b.horizon === r.v, `予知の長さが変わらない（${a.horizon} → ${b.horizon}, スライダー ${r.v}）`);
    assert(b.T === b.horizon, `model.T（${b.T}）が予知の長さ（${b.horizon}）と違う`);
    assert(r.lbl === (b.horizon * r.dt).toFixed(2) + ' 秒', `表示 "${r.lbl}" が ${(b.horizon * r.dt).toFixed(2)} 秒でない`);
    await sleep(600);
    const c = await call(P.snap);
    assert(c.iter > b.iter, `予知を変えたら学習が止まった（iter ${b.iter} → ${c.iter}）`);
    return `${a.horizon} → ${b.horizon} ステップ（${r.lbl}）、学習は継続`;
  });

  await step('タブ切替', async () => {
    const look = `(id) => { const pane = document.getElementById('tab-' + id), pre = pane.querySelector('pre.viewer, textarea'); const t = pre.tagName === 'TEXTAREA' ? pre.value : pre.textContent; return { active: pane.classList.contains('active'), n: [...document.querySelectorAll('.tabpane.active')].length, shown: pre.getBoundingClientRect().height > 50, len: t.length, lines: t.split('\\n').length, tab: document.querySelector('.tab[data-tab="' + id + '"]').classList.contains('active') }; }`;
    const out = [];
    for (const id of ['adj', 'js', 'src']) {
      await clickSel(`.tab[data-tab="${id}"]`);
      await sleep(60);
      const r = await call(look, id);
      assert(r.active && r.tab && r.n === 1, `タブ ${id}: 切り替わらない`);
      assert(r.shown, `タブ ${id}: 中身が画面に出ていない`);
      assert(r.len > 300 && r.lines > 10, `タブ ${id}: 中身が空に近い（${r.len} 文字）`);
      out.push(`${id} ${r.lines} 行`);
    }
    const kw = await page.eval(`({ adj: /step_adj|loss_adj/.test(document.getElementById('adjText').textContent), js: /function|=>|for \\(/.test(document.getElementById('jsText').textContent) })`);
    assert(kw.adj && kw.js, '随伴プログラムか生成 JS の中身がそれらしくない');
    return out.join('、');
  });

  // ---------- 既知の不具合の見張り（合否には入れない。--strict で不合格にする） ----------
  const setSlider = async (name, fx) => {
    const k = await page.eval(`[...document.querySelectorAll('#sliders .row')].findIndex(r => r.querySelector('label').title === ${JSON.stringify(name)})`);
    assert(k >= 0, 'スライダーが無い: ' + name);
    await clickSel(`#sliders .row:nth-child(${k + 1}) input`, fx, 0.5);
    await sleep(100);
    return page.eval(`window.__ac.lab.model.get(${JSON.stringify(name)})`);
  };
  const caretToEnd = `(() => { const c = document.getElementById('code'); c.setSelectionRange(c.value.length, c.value.length); })()`;

  await step('既知: エラー中に体を替えると成功表示', async () => {
    const src0 = await page.eval(`document.getElementById('code').value`);
    await clickSel('#code', 0.5, 0.3);
    await page.eval(caretToEnd);
    await page.type('\n@@ (');
    await page.waitFor(`document.getElementById('compileStatus').classList.contains('ng')`, { timeout: 4000 });
    await clickSel('#presets button[data-id="biped"]');
    await sleep(700);
    const r = await page.eval(`(() => { const S = window.__ac, el = document.getElementById('compileStatus'); return { ok: el.classList.contains('ok'), text: el.textContent.slice(0, 22), same: document.getElementById('code').value === S.source, errSpans: document.querySelectorAll('#gutter span.err').length }; })()`);
    // 後始末: 打った 5 文字を消して元の文へ
    await clickSel('#code', 0.5, 0.3);
    await page.eval(caretToEnd);
    for (let i = 0; i < 5; i++) await page.key('Backspace');
    await sleep(800);
    assert((await page.eval(`document.getElementById('code').value`)) === src0 && (await call(P.compile)).ok, '後始末でエディタが元に戻らない');
    assert(!(r.ok && !r.same), `エディタは文法エラーのままなのに「${r.text}…」と表示し、エラー行の強調も消える（span.err ${r.errSpans} 個）。動いているのは直前の世界`);
    return 'エラー表示のまま体だけ替わる';
  }, { known: true });

  await step('既知: スライダーの上書きがエディタの値に勝つ', async () => {
    const lit = 'const g = 9.8 ';
    assert(await page.eval(`document.getElementById('code').value.includes(${JSON.stringify(lit)})`), '世界プログラムに "const g = 9.8" が無い（見張りの前提が変わった）');
    const v1 = await setSlider('g', 0.8);
    await call(P.mark);
    await page.eval(`(() => { const c = document.getElementById('code'); c.value = c.value.replace(${JSON.stringify(lit)}, 'const g = 3.0 '); c.dispatchEvent(new Event('input')); })()`);
    await waitRebuilt(4000, 'g を 3.0 に書き換え');
    const r = await page.eval(`({ g: window.__ac.lab.model.get('g'), src: window.__ac.source.includes('const g = 3.0 ') })`);
    await clickRebuild('#btnRevert', { verify: false });
    assert(r.src && Math.abs(r.g - 3) < 1e-9, `スライダーで g = ${v1} にした後、エディタで const g = 3.0 と書いてコンパイル成功しても g は ${r.g} のまま（書いた値が黙って無視される）`);
    return 'エディタで書いた値が反映される';
  }, { known: true });

  await step('既知: ばねの減衰を最大にすると発散', async () => {
    await clickRebuild('#objectives button[data-id="go"]', { verify: false });
    await clickRebuild('#presets button[data-id="galloper"]', { verify: false });
    await sleep(1500);
    const a = await call(P.finite);
    const v = await setSlider('cdamp', 0.995);
    let vmax = 0;
    for (let k = 0; k < 20; k++) { await sleep(150); vmax = Math.max(vmax, (await call(P.finite)).vmax || 0); }
    const b = await call(P.finite);
    const gn = await page.eval('window.__ac.lab.trainer.lastGradNorm');
    const hud = await page.eval(`(document.getElementById('hud').textContent.match(/進んだ距離 [^ ]+ m/) || [''])[0]`);
    const wrapped = (await call(P.toasts)).slice(toastSeen).some(t => t.includes('世界の端'));
    await clickRebuild('#btnRevert', { verify: false });
    await clickRebuild('#presets button[data-id="galloper"]', { verify: false }); // 暴走した状態を持ち越さない
    assert(b.diverged - a.diverged === 0 && gn < 1e6 && vmax < 1e3 && !wrapped, `ばねの減衰 cdamp = ${v}（スライダーの右端）で 3 秒: 質点の最大速度 ${vmax.toExponential(1)} m/s、学習の発散回復 +${b.diverged - a.diverged} 回、勾配 ${Number(gn).toExponential(1)}${wrapped ? '、「世界の端まで来たので…」の誤ったトースト' : ''}、HUD「${hud}」`);
    return `cdamp = ${v} でも暴走なし（最大速度 ${vmax.toFixed(1)} m/s、勾配 ${Number(gn).toExponential(1)}）`;
  }, { known: true });

  // ====================================================================
  // 拡張（25 番以降）: 解剖・表示オプション・地形も学ぶ・世界への随伴・カーソル行の随伴・最小の世界・
  //   世界プログラムの書き換え・エラー中の操作・空の体・発散・長回し
  // 要素は id / data-id で引く。表示の文言には頼らず、クラス（ok / ng / active / show）と内部状態で確かめる
  // （例外: トーストの分類「発散」「世界の端」だけは、既存の流儀どおり文言で見分ける）。
  // ====================================================================
  const shot = async (name) => { if (!shotsDir) return; try { await page.screenshot(path.join(shotsDir, name + '.png'), { stats: false }); } catch {} };
  const Q = {
    ins: () => {
      const S = window.__ac, I = S.inspect, bar = document.getElementById('inspectBar'), sl = document.getElementById('insT');
      return {
        on: !!I, t: I ? I.t : null, T: I ? I.T : null, play: I ? I.play : null, hold: I ? I.hold : null, loss: I ? I.loss : null,
        bar: getComputedStyle(bar).display !== 'none' && bar.getBoundingClientRect().height > 0, slider: +sl.value, max: +sl.max,
        label: document.getElementById('insLabel').textContent, btn: document.getElementById('btnInspect').classList.contains('active'),
        modelT: S.lab.model.T, iter: S.lab.trainer.iter, steps: S.live.steps, frames: S.frames,
      };
    },
    /** いまの地形と、window.__e2eT（測り始めの写し）との差 */
    terr: () => {
      const S = window.__ac, t = S.terrain, b = window.__e2eT;
      let mx = 0, n = 0, fin = true, bmx = 0, sig = 0;
      for (let i = 0; i < t.length; i++) {
        if (!Number.isFinite(t[i])) fin = false;
        const d = Math.abs(t[i] - b[i]); if (d > mx) mx = d; if (d > 1e-9) n++;
        if (S.terrainBase) bmx = Math.max(bmx, Math.abs(S.terrainBase[i] - b[i]));
        sig += t[i] * ((i % 13) + 1);
      }
      const ga = S.lab.model.arr('ground'), C = S.lab.model.C;
      let cm = 0;
      if (ga.space === 'C') for (let i = 0; i < ga.size; i++) cm = Math.max(cm, Math.abs(C[ga.off + i] - t[i]));
      const act = document.querySelector('#terrainModes button.active');
      return { mx, n, fin, bmx, cm, sig, mode: S.world.mode, act: act ? act.dataset.id : null, kind: S.terrainKind };
    },
    opt: (id) => {
      const S = window.__ac, el = document.getElementById(id);
      const flag = { chkAdjoint: S.showAdjoint, chkGhost: S.showGhost, chkTwin: S.twin.on, chkWorld: S.world.on, chkDesign: S.world.design }[id];
      return { has: !!el, checked: el ? el.checked : null, flag, frames: S.frames, steps: S.live.steps, iter: S.lab.trainer.iter };
    },
    sens: () => {
      const S = window.__ac, rows = [];
      for (const r of document.querySelectorAll('#sliders .row')) {
        const n = r.querySelector('label').title, s = r.querySelector('span.s');
        if (!s) { rows.push({ name: n, missing: true }); continue; }
        const a = S.lab.program.arrays[n], g = S.world.sens[n];
        rows.push({ name: n, ch: s.textContent, op: +getComputedStyle(s).opacity, title: s.title, g: Number.isFinite(g) ? g : null, want: Number.isFinite(g) ? (-g * (a.range[1] - a.range[0]) > 0 ? '▶' : '◀') : null });
      }
      return { rows, on: S.world.on, checked: document.getElementById('chkWorld').checked, ms: S.world.ms };
    },
    lineAdj: () => {
      const el = document.getElementById('lineAdj'), c = document.getElementById('code'), h = el.querySelector('.h');
      return { html: el.innerHTML, hint: !!el.querySelector('p.hint'), head: h ? h.textContent : '', marks: [...el.querySelectorAll('mark')].map(m => m.textContent), go: !!el.querySelector('[data-go="adj"]'), ln: c.value.slice(0, c.selectionStart).split('\n').length, shown: el.getBoundingClientRect().height > 20 };
    },
    findLine: (reSrc) => {
      const lines = document.getElementById('code').value.split('\n'), re = new RegExp(reSrc);
      for (let i = 0; i < lines.length; i++) if (re.test(lines[i])) return i + 1;
      return -1;
    },
    /** エディタの ln 行目を見える所へ送り、その行の画面座標を返す */
    linePoint: (ln) => {
      const c = document.getElementById('code'), cs = getComputedStyle(c);
      let lh = parseFloat(cs.lineHeight); if (!Number.isFinite(lh)) lh = parseFloat(cs.fontSize) * 1.2;
      const pt = parseFloat(cs.paddingTop) || 0, pl = parseFloat(cs.paddingLeft) || 0, y = pt + (ln - 1) * lh;
      c.scrollTop = Math.max(0, y - c.clientHeight / 2); c.scrollLeft = 0;
      const rc = c.getBoundingClientRect();
      return { x: rc.left + c.clientLeft + pl + 30, y: rc.top + c.clientTop + y - c.scrollTop + lh / 2, top: rc.top, bottom: rc.bottom, lh };
    },
    status: () => {
      const S = window.__ac, el = document.getElementById('compileStatus'), c = document.getElementById('code');
      return {
        ok: el.classList.contains('ok'), ng: el.classList.contains('ng'), text: el.textContent.split('\n')[0].slice(0, 70),
        errSpans: document.querySelectorAll('#gutter span.err').length, errorLine: S.errorLine, lines: c.value.split('\n').length,
        sameSrc: c.value === S.source, preset: S.presetId, objective: S.objective, N: S.lab.body.N, steps: S.live.steps, iter: S.lab.trainer.iter,
        newLab: S.lab !== window.__e2eLab, empty: S.grid.every(r => r.every(ch => ch === '.')), toastShow: document.getElementById('toast').classList.contains('show'),
      };
    },
    /** HUD の 1 行目の末尾「… m」の数字（= 進んだ距離の表示）と、同じ量を状態から計算したもの */
    hud: () => {
      const S = window.__ac, line = document.getElementById('hud').textContent.split('\n')[0], m = /(\S+) m\s*$/.exec(line), tr = S.lab.trainer;
      return { shown: m ? m[1] : null, odo: (S.comX || 0) - S.odo0 + S.odoBase, speed: S.speed, nan: S.nan, div: tr.diverged, lr: tr.opt.lr, kspring: S.lab.model.has('kspring') ? S.lab.model.get('kspring') : null };
    },
    long: () => {
      const S = window.__ac, tr = S.lab.trainer;
      return { speed: S.speed, comX: S.comX, comY: S.comY, iter: tr.iter, div: tr.diverged, resc: tr.rescued, lr: tr.opt.lr, gn: tr.lastGradNorm, frames: S.frames, steps: S.live.steps, loss: S.lastLoss, odo: (S.comX || 0) - S.odo0 + S.odoBase, learning: S.learning, slow: !!S.slow, stallCount: S.stallCount || 0 };
    },
  };
  /** 追加分（ボール・実験ノート・ゆっくり再生・随伴タブの L 番号）のページ側の小物 */
  const N = {
    ball: () => {
      const S = window.__ac, b = S.ball, A = S.lab.program.arrays, has = n => Object.prototype.hasOwnProperty.call(A, n);
      const decl = ['bx', 'by', 'bvx', 'bvy', 'bgone'].filter(has);
      if (!b) return { ball: false, decl, objective: S.objective };
      const a = S.live.a, R = window.AC.render, cv = document.getElementById('stage'), rc = cv.getBoundingClientRect();
      const px = R.sx(S.cam, a[b.bx]), py = R.sy(S.cam, a[b.by]);
      let rgb = null;
      try { const k = cv.width / rc.width, d = cv.getContext('2d').getImageData(Math.round(px * k), Math.round(py * k), 1, 1).data; rgb = [d[0], d[1], d[2]]; } catch (e) { rgb = null; }
      return { ball: true, decl, bx: a[b.bx], by: a[b.by], bvx: a[b.bvx], bvy: a[b.bvy], r: b.r, drag: !!b.drag, px, py, pr: b.r * S.cam.ppm,
        inView: px > 0 && px < rc.width && py > 0 && py < rc.height, rgb, comX: S.comX, ground: window.AC.worlds.groundAt(S.terra, a[b.bx]) || 0, objective: S.objective };
    },
    quests: () => {
      const S = window.__ac, bar = document.getElementById('questBar'), list = document.getElementById('questList');
      let stored = null; try { stored = localStorage.getItem('adjointCreatures.quests.v1'); } catch (e) { stored = '(読めない)'; }
      const lr = list.getBoundingClientRect(), br = bar.getBoundingClientRect();
      return {
        bar: !!bar && br.height > 0 && br.width > 0, open: S.quests.open, listShown: list.classList.contains('show') && lr.height > 0 && getComputedStyle(list).display !== 'none',
        done: Object.assign({}, S.quests.done), nDone: Object.keys(S.quests.done).filter(k => S.quests.done[k]).length,
        items: [...list.querySelectorAll('.q')].map(e => ({ id: e.dataset.id, done: e.classList.contains('done'), next: e.classList.contains('next') })),
        reset: !!document.getElementById('questReset'), stored, barText: bar.textContent,
        listBox: { top: lr.top, bottom: lr.bottom, left: lr.left, right: lr.right }, speed: S.speed, objective: S.objective,
      };
    },
    /** HUD の採寸: 行が幅からはみ出して切れている量（px）と、表示オプションの枠との重なり */
    hudClip: () => {
      const h = document.getElementById('hud'), r = h.getBoundingClientRect(), v = document.getElementById('viewOpts').getBoundingClientRect();
      return { over: h.scrollWidth - h.clientWidth, lines: h.textContent.split('\n').length, right: getComputedStyle(h).right,
        overlap: !(r.right <= v.left || r.left >= v.right || r.bottom <= v.top || r.top >= v.bottom), hudRight: r.right, optLeft: v.left };
    },
    slow: () => {
      const S = window.__ac, hud = document.getElementById('hud').textContent;
      return { slowStart: S.slowStart, slow: S.slow, iter: S.lab.trainer.iter, frames: S.frames, steps: S.live.steps, hudLines: hud.split('\n').length, learning: S.learning };
    },
    adjHits: (ln) => {
      const S = window.__ac, box = document.getElementById('adjText'), hits = [...box.querySelectorAll('.al.hit')], rc = box.getBoundingClientRect();
      const first = hits[0] ? hits[0].getBoundingClientRect() : null;
      return { tab: !!document.querySelector('.tab.active[data-tab="adj"]'), pane: document.getElementById('tab-adj').classList.contains('active'), n: document.querySelectorAll('.tabpane.active').length,
        hits: hits.length, allFromLine: hits.every(e => (e.dataset.ls || '').split(' ').includes(String(ln))), want: box.querySelectorAll('.al[data-ls~="' + ln + '"]').length,
        firstVisible: !!first && first.bottom > rc.top && first.top < rc.bottom, adjHit: S.adjHit };
    },
    adjInfo: () => {
      const S = window.__ac, els = [...document.querySelectorAll('#adjText .al')], withL = els.filter(e => +e.dataset.l > 0 && e.querySelector('.src'));
      return { hasMap: S.hasMap, n: els.length, nL: withL.length, lines: [...new Set(withL.map(e => +e.dataset.l))].sort((a, b) => a - b), srcLines: document.getElementById('code').value.split('\n').length,
        label: withL.every(e => e.querySelector('.src').textContent === 'L' + e.dataset.l), ls: withL.every(e => (e.dataset.ls || '').split(' ').includes(e.dataset.l)) };
    },
    caret: () => {
      const S = window.__ac, c = document.getElementById('code'), cs = getComputedStyle(c), v = c.value, ln = v.slice(0, c.selectionStart).split('\n').length, line = v.split('\n')[ln - 1] || '';
      let lh = parseFloat(cs.lineHeight); if (!Number.isFinite(lh)) lh = parseFloat(cs.fontSize) * 1.2;
      const y = (parseFloat(cs.paddingTop) || 0) + (ln - 1) * lh, h = document.querySelector('#lineAdj .h');
      return { ln, sel: c.selectionEnd - c.selectionStart, lineLen: line.length, line: line.trim().slice(0, 36), focus: document.activeElement === c,
        tab: !!document.querySelector('.tab.active[data-tab="src"]'), pane: document.getElementById('tab-src').classList.contains('active'),
        visible: y >= c.scrollTop - 1 && y + lh <= c.scrollTop + c.clientHeight + 1, curLine: S.curLine, head: h ? h.textContent : '' };
    },
  };
  const codeVal = () => page.eval(`document.getElementById('code').value`);
  const setCaret = (a, b = a) => page.eval(`(() => { const c = document.getElementById('code'); c.focus(); c.setSelectionRange(${a}, ${b}); })()`);
  const setHorizon200 = async () => {
    if ((await page.eval('window.__ac.horizon')) === 200) return;
    await clickSel('#rngHorizon', 0.375, 0.5); await sleep(60);
    for (let i = 0; i < 40; i++) { const h = await page.eval('window.__ac.horizon'); if (h === 200) break; await page.key(h < 200 ? 'ArrowRight' : 'ArrowLeft'); await sleep(20); }
    assert((await page.eval('window.__ac.horizon')) === 200, '予知の長さを既定（200 ステップ）に戻せない: ' + (await page.eval('window.__ac.horizon')));
  };
  /** 出発点（x = 0）へ置き直す。世界の端は +71.75 m にあり、3〜4 m/s で走る体は 20 秒ほどで着いてしまうので、ステップの頭で戻す（試験の準備。操作の試験ではない） */
  const home = () => page.eval(`(() => { window.__acApi.resetPose(false); return true; })()`);
  /** 既定の状態へ: 既定の世界・目的 go・ギャロッパー・平地・地形は学ばない・学習中・解剖なし・予知 200 */
  const toDefault = async () => {
    if (await page.eval('!!window.__ac.inspect')) { await clickSel('#insClose'); await sleep(60); }
    await clickSel('#presets button[data-id="galloper"]'); await sleep(150);   // 体が空・エディタがエラーのままでも先へ進めるよう、まず体を戻す
    await clickRebuild('#btnRevert', { verify: false });
    await clickRebuild('#objectives button[data-id="go"]', { verify: false });
    await clickSel('#terrainModes button[data-id="none"]');
    await clickSel('#terrains button[data-id="flat"]');
    await clickSel('.tab[data-tab="src"]');
    if (!(await page.eval('window.__ac.learning'))) await clickSel('#btnLearn');
    await setHorizon200();
    await home();
    await sleep(120);
  };

  const hudClip = {};   // HUD の採寸（ふつう・解剖中・地形も学ぶ）。下の「既知:」の行で使う
  // ---------- 時間を止めて解剖 ----------
  await step('解剖: 入る → 学習と舞台が止まる', async () => {
    await toDefault();
    await sleep(1000);
    const z = await call(Q.ins);
    assert(!z.on && !z.bar && !z.btn, '入る前から解剖の表示が出ている');
    await clickSel('#btnInspect');
    await sleep(80);
    const a = await call(Q.ins);
    assert(a.on && a.bar && a.btn, `解剖に入らない（inspect=${a.on}, バーの表示=${a.bar}, ボタン active=${a.btn}）`);
    assert(a.T === a.modelT && a.max === a.T, `解剖の長さ（${a.T}）・スライダーの上限（${a.max}）が予知の長さ（${a.modelT}）と違う`);
    assert(Number.isFinite(a.loss), '解剖した予知の loss が有限でない: ' + a.loss);
    assert(a.play === -1, `入った直後が逆再生でない（play=${a.play}）`);
    await sleep(600);
    const b = await call(Q.ins);
    assert(b.on, '0.6 秒で解剖が勝手に終わった');
    assert(b.iter === a.iter, `解剖中なのに学習が進む（iter ${a.iter} → ${b.iter}）`);
    assert(b.steps === a.steps, `解剖中なのに舞台が進む（steps ${a.steps} → ${b.steps}）`);
    assert(b.frames > a.frames + 3, `解剖中に描画まで止まった（frames ${a.frames} → ${b.frames}）`);
    assert(b.t < a.t - 1, `逆再生で時刻が過去へ流れない（t ${f2(a.t)} → ${f2(b.t)}）`);
    assert(b.slider === Math.round(b.t), `スライダー（${b.slider}）が時刻（${f2(b.t)}）に付いてこない`);
    // 解剖中は舞台をつかめない
    const c = await call(P.point, '#stage', 0.42, 0.5);
    await page.mouse('move', c.x, c.y); await page.mouse('down', c.x, c.y);
    const g = await call(P.snap);
    await page.mouse('up', c.x, c.y);
    assert(!g.grab && !g.flagDrag, '解剖中なのに舞台をつかめた');
    await shot('inspect');
    hudClip.inspect = await call(N.hudClip);
    return `予知 ${a.T} ステップ・loss ${f2(a.loss)}、0.6 秒で iter ${a.iter}・steps ${a.steps} のまま、描画 +${b.frames - a.frames} フレーム、t ${f2(a.t)} → ${f2(b.t)}（逆再生）`;
  });

  await step('解剖: ⏸・スライダー・コマ送り・再生・逆再生', async () => {
    const p = await call(Q.ins);
    assert(p.on, '前提: 解剖中でない');
    await clickSel('#insPause'); await sleep(60);
    const p0 = await call(Q.ins); await sleep(300); const p1 = await call(Q.ins);
    assert(p0.play === 0 && p1.t === p0.t, `⏸ で止まらない（play=${p0.play}, t ${f2(p0.t)} → ${f2(p1.t)}）`);
    await clickSel('#insT', 0.25, 0.5); await sleep(100);
    const s = await call(Q.ins);
    assert(s.play === 0 && s.t === s.slider, `スライダーを押しても時刻が合わない（t=${s.t}, スライダー=${s.slider}, play=${s.play}）`);
    assert(Math.abs(s.t - 0.25 * s.T) <= 0.08 * s.T, `スライダーの 25% を押したのに t=${s.t}（全長 ${s.T}）`);
    assert(s.label !== p1.label, 'スライダーを動かしても時刻の表示（#insLabel）が変わらない');
    for (let i = 0; i < 3; i++) await page.key('ArrowRight');
    await sleep(80);
    const k1 = await call(Q.ins);
    await page.key('ArrowLeft'); await sleep(80);
    const k2 = await call(Q.ins);
    assert(k1.t === s.t + 3 && k2.t === s.t + 2, `キーのコマ送りが効かない（t ${s.t} → →×3 で ${k1.t} → ←×1 で ${k2.t}）`);
    assert(k2.label !== s.label, 'コマ送りしても時刻の表示が変わらない');
    await clickSel('#insFwd'); await sleep(60); const f0 = await call(Q.ins); await sleep(450); const f1 = await call(Q.ins);
    assert(f1.play === 1 && f1.t > f0.t + 1, `再生 ▶ で時刻が未来へ進まない（play=${f1.play}, t ${f2(f0.t)} → ${f2(f1.t)}）`);
    await clickSel('#insBack'); await sleep(60); const r0 = await call(Q.ins); await sleep(450); const r1 = await call(Q.ins);
    assert(r1.play === -1 && r1.t < r0.t - 1, `◀ 逆再生で時刻が過去へ戻らない（play=${r1.play}, t ${f2(r0.t)} → ${f2(r1.t)}）`);
    assert(r1.iter === p.iter && r1.steps === p.steps, `解剖中に学習か舞台が進んだ（iter ${p.iter} → ${r1.iter}, steps ${p.steps} → ${r1.steps}）`);
    return `⏸ t=${f2(p0.t)} で静止 → スライダー 25% で t=${s.t} → キー →×3 ←×1 で ${k2.t} → 再生 ${f2(f0.t)} → ${f2(f1.t)} → 逆再生 ${f2(r0.t)} → ${f2(r1.t)}`;
  });

  await step('解剖: 閉じると学習が再開', async () => {
    assert((await call(Q.ins)).on, '前提: 解剖中でない');
    await clickSel('#insClose'); await sleep(80);
    const c = await call(Q.ins);
    assert(!c.on && !c.bar && !c.btn, `閉じても解剖の表示が残る（inspect=${c.on}, バー=${c.bar}, ボタン active=${c.btn}）`);
    await sleep(600);
    const d = await call(Q.ins);
    assert(d.iter > c.iter && d.steps > c.steps, `閉じても再開しない（iter ${c.iter} → ${d.iter}, steps ${c.steps} → ${d.steps}）`);
    const fin = await call(P.finite); assert(fin.ok, fin.why);
    // ボタンのトグルでも出入りでき、「姿勢を戻す」を押すと解剖が終わる
    await clickSel('#btnInspect'); await sleep(80); const e = await call(Q.ins);
    await clickSel('#btnInspect'); await sleep(80); const f = await call(Q.ins);
    assert(e.on && !f.on && !f.bar, `#btnInspect のトグルで出入りできない（1 回目 ${e.on}, 2 回目 ${f.on}）`);
    await clickSel('#btnInspect'); await sleep(80);
    await clickSel('#btnPose'); await sleep(80);
    const g = await call(Q.ins);
    assert(!g.on && !g.bar, '解剖中に「姿勢を戻す」（#btnPose）を押しても解剖が終わらない');
    await sleep(400);
    const h = await call(Q.ins);
    assert(h.iter > g.iter && h.steps > g.steps, '解剖を抜けた後に学習か舞台が進まない');
    return `閉じて 0.6 秒で iter ${c.iter} → ${d.iter}・steps ${c.steps} → ${d.steps}、最大速度 ${f2(fin.vmax)} m/s、トグルと #btnPose でも抜ける`;
  });

  let keyObs = null;
  await step('解剖: キー操作（Space = 再生/停止、←/→ = 1 コマ、Esc = 終了）', async () => {
    assert(!(await call(Q.ins)).on, '前提: 解剖が終わっていない');
    // 実クリックで入る。フォーカスは押したボタン（#btnInspect）に残る = 利用者がボタンを押した直後と同じ状態でキーを打つ
    await clickSel('#btnInspect'); await sleep(120);
    const a = await call(Q.ins);
    assert(a.on && a.play === -1, `解剖に入らない／入った直後が逆再生でない（inspect=${a.on}, play=${a.play}）`);
    const focus = await page.eval(`document.activeElement ? document.activeElement.tagName + '#' + document.activeElement.id : ''`);
    await page.key('Space'); await sleep(120);
    const s0 = await call(Q.ins); await sleep(300); const s1 = await call(Q.ins);
    assert(s0.on, `Space を押したら解剖が終わった（フォーカスは ${focus}。ボタンの上の Space が「ボタンを押す」としても効いている）`);
    assert(s0.play === 0 && s1.t === s0.t, `Space で止まらない（play=${s0.play}, t ${f2(s0.t)} → ${f2(s1.t)}、フォーカスは ${focus}）`);
    await page.key('ArrowRight'); await page.key('ArrowRight'); await sleep(80);
    const r = await call(Q.ins);
    await page.key('ArrowLeft'); await sleep(80);
    const l = await call(Q.ins);
    const base = Math.round(s1.t);
    assert(r.on && l.on, '←/→ を押したら解剖が終わった');
    assert(r.t === Math.min(r.T, base + 2) && l.t === r.t - 1 && l.play === 0, `←/→ のコマ送りが 1 コマずつでない（t ${f2(s1.t)} → →×2 で ${r.t} → ←×1 で ${l.t}、play=${l.play}）`);
    assert(l.label !== s1.label, `コマ送りしても時刻の表示（#insLabel）が変わらない（t=${l.t}、表示「${l.label}」）`);
    keyObs = { t: l.t, slider: l.slider, paused: Math.round(s1.t), focus };   // スライダーの追従は、次の「既知:」の行で見る
    await page.key('Space'); await sleep(80);
    const p0 = await call(Q.ins); await sleep(400); const p1 = await call(Q.ins);
    assert(p1.on && p1.play === -1 && p1.t < p0.t - 1, `もう一度 Space で逆再生が始まらない（play=${p1.play}, t ${f2(p0.t)} → ${f2(p1.t)}）`);
    assert(p1.iter === a.iter && p1.steps === a.steps, `キー操作の間に学習か舞台が進んだ（iter ${a.iter} → ${p1.iter}, steps ${a.steps} → ${p1.steps}）`);
    await page.key('Escape'); await sleep(120);
    const e = await call(Q.ins);
    assert(!e.on && !e.bar && !e.btn, `Esc で解剖が終わらない（inspect=${e.on}, バー=${e.bar}, ボタン active=${e.btn}）`);
    await sleep(500);
    const g = await call(Q.ins);
    assert(g.iter > e.iter && g.steps > e.steps, `Esc で抜けた後に学習か舞台が進まない（iter ${e.iter} → ${g.iter}）`);
    // 解剖していない時は、←/→/Esc が何も起こさない（舞台も学習も止まらない）。Space は、フォーカスの残ったボタンを押すブラウザ標準の動きがあるので打たない
    await page.key('ArrowLeft'); await page.key('ArrowRight'); await page.key('Escape'); await sleep(300);
    const h = await call(Q.ins);
    assert(!h.on && h.iter > g.iter && h.steps > g.steps, `解剖していない時に ←/→/Esc を押したら、解剖に入ったか舞台が止まった（inspect=${h.on}）`);
    return `フォーカス ${focus} のまま Space → t=${f2(s0.t)} で停止 → →×2 ←×1 で ${r.t} → ${l.t} → Space で逆再生（${f2(p0.t)} → ${f2(p1.t)}）→ Esc で終了、学習が再開（iter ${e.iter} → ${g.iter}）`;
  });

  await step('既知: 解剖を止めて ←/→ でコマ送りすると、スライダー（#insT）が付いてこない', async () => {
    assert(keyObs, '（キー操作の観測が無いので判定できない）');
    assert(keyObs.slider === keyObs.t, `Space で止めて（t=${keyObs.paused}）→×2 ←×1 と打つと、時刻は t=${keyObs.t} へ進み舞台の絵も動くが、スライダー #insT は ${keyObs.slider} のまま（フォーカスは ${keyObs.focus}）。src/ui/app.js の inspectTick がスライダーを書き換えるのは再生中（I.play !== 0）だけで、window の keydown（←/→）は I.t だけを変えるため`);
    return `止めてコマ送りした後、スライダー ${keyObs.slider} = 時刻 ${keyObs.t}`;
  }, { known: true });

  // ---------- ボールを運ぶ ----------
  await step('ボールを運ぶ: 目的 ball → ボールが出て 15 秒以内に 1 m 進む → go で消える', async () => {
    await toDefault();
    const z = await call(N.ball);
    assert(!z.ball && z.decl.length === 0, `前提: 目的 go なのにボールの状態がある（__ac.ball=${z.ball}, 宣言 ${z.decl.join(',')}）`);
    const e0 = page.errors.length, toasts0 = (await call(P.toasts)).length;
    await clickRebuild('#objectives button[data-id="ball"]');
    await sleep(300);
    const a = await call(N.ball);
    assert(a.ball && a.objective === 'ball', `目的 ball にしても __ac.ball ができない（objective=${a.objective}）。ボールが舞台に描かれない`);
    assert(a.decl.length === 5, '世界プログラムに state bx, by, bvx, bvy と meter bgone が揃っていない: ' + a.decl.join(','));
    assert(Number.isFinite(a.bx) && Number.isFinite(a.by) && a.r > 0, `ボールの位置か半径がおかしい（bx=${a.bx}, by=${a.by}, 半径 ${a.r}）`);
    assert(a.inView && a.pr >= 2, `ボールが舞台の見える範囲に無い、または小さすぎる（画面上 ${f2(a.px)}, ${f2(a.py)}・半径 ${f2(a.pr)} px）`);
    assert(a.by - a.ground > -0.1 && a.by - a.ground < 3, `ボールが地面から離れすぎ（高さ ${f2(a.by - a.ground)} m）`);
    let prev = a.bx, moved = 0, best = 0, tReach = null, now = a, vmax = 0; const t0 = Date.now(), colors = [a.rgb];
    while (Date.now() - t0 < 15000) {
      await sleep(250);
      now = await call(N.ball);
      assert(now.ball, '途中でボールの状態が消えた');
      assert(Number.isFinite(now.bx) && Number.isFinite(now.by) && Number.isFinite(now.bvx), `ボールの状態が有限でない（bx=${now.bx}, by=${now.by}, bvx=${now.bvx}）`);
      const d = now.bx - prev; prev = now.bx;
      if (Math.abs(d) < 2.5) moved += d;     // 置き直し・世界の端の折り返しで飛んだ分は数えない
      best = Math.max(best, moved); vmax = Math.max(vmax, Math.abs(now.bvx));
      if (now.rgb) colors.push(now.rgb);
      if (best >= 1) { tReach = (Date.now() - t0) / 1000; break; }
    }
    await shot('ball');
    const ts = (await call(P.toasts)).slice(toasts0);
    const resets = ts.filter(TOAST_KIND.ballReset).length;
    // ボールの中心の画素（参考。橙なら 赤 > 緑 > 青）
    const orange = colors.filter(c => c && c[0] > 150 && c[0] > c[1] && c[1] > c[2]).length;
    const errs = page.errors.length - e0;
    await clickRebuild('#objectives button[data-id="go"]');
    const g = await call(N.ball);
    assert(errs === 0, `ボールの世界でページのエラー ${errs} 件: ${page.errors[e0] ? page.errors[e0].text : ''}`);
    assert(tReach !== null, `15 秒たってもボールが 1 m 進まない（最大 +${f2(best)} m、いまの速さ ${f2(now.bvx)} m/s、置き直し ${resets} 回）`);
    assert(!g.ball && g.decl.length === 0 && g.objective === 'go', `目的を go に戻してもボールの状態が残る（__ac.ball=${g.ball}, 宣言 ${g.decl.join(',')}）`);
    return `ボール 半径 ${f2(a.r)} m・画面上 ${f2(a.pr)} px、${tReach.toFixed(1)} 秒で +${f2(best)} m（最大 ${f2(vmax)} m/s）、置き直し ${resets} 回、中心の画素が橙 ${orange}/${colors.filter(Boolean).length} 回、エラー 0 → go に戻すとボールの状態なし`;
  });

  // ---------- 表示オプション ----------
  await step('表示オプション 5 個を 1 個ずつ切替', async () => {
    await home();
    await sleep(300);
    hudClip.normal = await call(N.hudClip);
    assert(!hudClip.normal.overlap, `HUD（#hud、右端 ${f2(hudClip.normal.hudRight)} px）が表示オプションの枠（#viewOpts、左端 ${f2(hudClip.normal.optLeft)} px）に重なる`);
    const want = ['chkAdjoint', 'chkGhost', 'chkTwin', 'chkWorld', 'chkDesign'];
    const ids = await page.eval(`[...document.querySelectorAll('#viewOpts input[type=checkbox]')].map(e => e.id)`);
    assert(want.every(i => ids.includes(i)), '#viewOpts のチェックボックスが足りない: ' + ids.join(','));
    const e0 = page.errors.length;
    const init = {};
    for (const id of want) {
      const a = await call(Q.opt, id);
      init[id] = a.checked;
      assert(a.checked === a.flag, `${id}: チェック（${a.checked}）と内部の状態（${a.flag}）が初めから食い違う`);
      await clickSel('#' + id); await sleep(320);
      const b = await call(Q.opt, id);
      assert(b.checked === !a.checked && b.flag === b.checked, `${id}: 押しても切り替わらない（チェック ${a.checked} → ${b.checked}, 状態 ${b.flag}）`);
      assert(b.frames > a.frames + 3 && b.steps > a.steps, `${id}: 切り替えたら描画か舞台が止まった（frames ${a.frames} → ${b.frames}）`);
      assert(page.errors.length === e0, `${id}: 切り替えでページのエラー: ${page.errors[e0] ? page.errors[e0].text : ''}`);
      await clickSel('#' + id); await sleep(220);
      const c = await call(Q.opt, id);
      assert(c.checked === a.checked && c.flag === a.flag && c.frames > b.frames, `${id}: 押し直しても元に戻らない`);
      assert(page.errors.length === e0, `${id}: 戻したらページのエラー: ${page.errors[e0] ? page.errors[e0].text : ''}`);
    }
    // 全部オン → 全部オフ（世界への随伴を切ると ◀▶ も消える）→ 元へ
    const setAll = async (on) => { for (const id of want) if ((await call(Q.opt, id)).checked !== on) await clickSel('#' + id); };
    await setAll(true); await sleep(450); await shot('viewopts-all-on');
    const on = await call(Q.opt, 'chkDesign');
    await setAll(false); await sleep(450);
    const off = await call(Q.opt, 'chkDesign');
    assert(off.frames > on.frames + 3 && off.iter > on.iter, '全部オフにしたら描画か学習が止まった');
    const opOff = await page.eval(`[...document.querySelectorAll('#sliders .row span.s')].map(s => +getComputedStyle(s).opacity)`);
    assert(opOff.every(v => v === 0), '「世界への随伴」を切ってもスライダー横の ◀▶ が残る: ' + opOff.join(','));
    // 「体の設計勾配」を入れると、世界への随伴が自動で入る
    await clickSel('#chkDesign'); await sleep(120);
    const dep = await call(Q.opt, 'chkWorld');
    assert(dep.checked && dep.flag, '「体の設計勾配」を入れても「世界への随伴」が入らない（設計勾配が描かれない）');
    for (const id of want) if ((await call(Q.opt, id)).checked !== init[id]) await clickSel('#' + id);
    await sleep(200);
    for (const id of want) { const z = await call(Q.opt, id); assert(z.checked === init[id] && z.flag === init[id], `${id}: 既定に戻らない`); }
    assert(page.errors.length === e0, 'ページのエラー: ' + (page.errors[e0] ? page.errors[e0].text : ''));
    return `${want.join(' / ')} を各 1 往復、全部オン・全部オフ、設計勾配 → 世界への随伴の連動。エラー 0・描画は継続`;
  });

  // ---------- 地形も学ぶ ----------
  await step('地形も学ぶ: 敵 → 味方 → しない → 平地で元通り', async () => {
    await home();
    await clickSel('#terrains button[data-id="flat"]'); await sleep(200);
    const ids = await page.eval(`[...document.querySelectorAll('#terrainModes button')].map(b => b.dataset.id)`);
    assert(ids.join(',') === 'none,help,adv', '#terrainModes のボタンが none / help / adv でない: ' + ids.join(','));
    await page.eval('window.__e2eT = Float64Array.from(window.__ac.terrain)');
    const z = await call(Q.terr);
    assert(z.mode === 'none' && z.act === 'none' && z.mx === 0, `前提: 地形を学ばない状態でない（mode=${z.mode}）`);
    await clickSel('#terrainModes button[data-id="adv"]');
    let adv = null, first = null; const t0 = Date.now();
    while (Date.now() - t0 < 4000) {
      await sleep(200);
      adv = await call(Q.terr);
      if (adv.mx >= 1e-3 && first === null) first = (Date.now() - t0) / 1000;
      if (first !== null && Date.now() - t0 >= 2500) break;
    }
    if (shotsDir) { while (Date.now() - t0 < 10000) await sleep(200); adv = await call(Q.terr); await shot('terrain-adv-10s'); }   // 画面を残す時だけ 10 秒まで待つ
    hudClip.adv = await call(N.hudClip);
    const advSec = ((Date.now() - t0) / 1000).toFixed(1);
    assert(adv.mode === 'adv' && adv.act === 'adv', `「敵」に切り替わらない（mode=${adv.mode}, active=${adv.act}）`);
    assert(adv.fin, '敵: 地形に非有限の値');
    assert(first !== null, `敵にして 4 秒たっても地形が 1 mm 以上動かない（最大変位 ${adv.mx} m）`);
    assert(adv.mx <= 0.6 + 1e-9, `敵: 地形の変位 ${adv.mx} m が上限 0.6 m を超えた`);
    assert(adv.bmx === 0, `敵: 元の地形（terrainBase）まで動いた（${adv.bmx}）`);
    const fa = await call(P.finite); assert(fa.ok, '敵: ' + fa.why);
    await clickSel('#terrainModes button[data-id="help"]');
    const h0 = await call(Q.terr); await sleep(1000); const h1 = await call(Q.terr);
    assert(h1.mode === 'help' && h1.act === 'help', `「味方」に切り替わらない（mode=${h1.mode}, active=${h1.act}）`);
    assert(h1.fin && h1.mx <= 0.6 + 1e-9, `味方: 地形が有限でない／上限超え（最大変位 ${h1.mx}）`);
    const fh = await call(P.finite); assert(fh.ok, '味方: ' + fh.why);
    await clickSel('#terrainModes button[data-id="none"]'); await sleep(250);
    const n0 = await call(Q.terr); await sleep(600); const n1 = await call(Q.terr);
    assert(n1.mode === 'none' && n1.act === 'none', `「しない」に切り替わらない（mode=${n1.mode}）`);
    assert(n1.sig === n0.sig, '「しない」にしても地形が動き続ける');
    await clickSel('#terrains button[data-id="flat"]'); await sleep(200);
    const f = await call(Q.terr);
    assert(f.kind === 'flat' && f.mx === 0 && f.cm === 0 && f.bmx === 0, `平地へ戻しても元通りにならない（最大変位 ${f.mx}, モデルとの差 ${f.cm}, 元の地形の差 ${f.bmx}）`);
    return `敵 ${advSec} 秒: ${first} 秒で動き始め、最大変位 ${adv.mx.toFixed(3)} m・${adv.n} 点（上限 0.6 m 以内、モデルの ground との差 ${adv.cm}）→ 味方 1.0 秒${h1.sig !== h0.sig ? '' : '（動かず）'}: 最大 ${h1.mx.toFixed(3)} m → しない: 静止（変形は残る ${n1.mx.toFixed(3)} m）→ 平地: 差 0`;
  });

  await step('既知: HUD の行が右端で切れない（ふつう・解剖中・地形も学ぶ 敵）', async () => {
    const names = { normal: 'ふつう', inspect: '解剖中', adv: '地形も学ぶ（敵）' }, have = Object.keys(names).filter(k => hudClip[k]);
    assert(have.length === 3, '（HUD の採寸が揃っていないので判定できない: ' + have.join(',') + '）');
    const cut = have.filter(k => hudClip[k].over > 1);
    assert(!cut.length, `HUD（#hud は right: ${hudClip.normal.right}・overflow: hidden・white-space: pre）の行が右端で切れて、終わりが読めない: ` + cut.map(k => `${names[k]} で ${hudClip[k].over} px ぶん（HUD ${hudClip[k].lines} 行）`).join('、') + `。切れない状態: ${have.filter(k => !cut.includes(k)).map(k => names[k]).join('、') || 'なし'}`);
    return `HUD の全行が幅に収まる（はみ出し: ${have.map(k => names[k] + ' ' + hudClip[k].over + ' px').join('、')}）`;
  }, { known: true });

  // ---------- 世界への随伴 ----------
  await step('世界への随伴: ◀▶・タブ・検証の 3 行目', async () => {
    await home();
    const pre = await call(Q.sens);
    assert(pre.on && pre.checked, '前提: 「世界への随伴」がオンでない');
    await page.waitFor(`[...document.querySelectorAll('#sliders .row span.s')].some(s => +getComputedStyle(s).opacity > 0.5)`, { timeout: 4000 })
      .catch(() => { throw new Error('スライダー横の ◀▶ が 4 秒たっても出ない（すべて透明）'); });
    const a = await call(Q.sens);
    assert(a.rows.length > 0 && a.rows.every(r => !r.missing), 'スライダーの行に ◀▶ の要素（span.s）が無い: ' + a.rows.filter(r => r.missing).map(r => r.name).join(','));
    assert(a.rows.every(r => r.ch === '◀' || r.ch === '▶'), '◀▶ 以外の中身: ' + a.rows.map(r => r.ch).join(''));
    const vis = a.rows.filter(r => r.op > 0.05);
    assert(vis.length >= 1 && a.rows.some(r => r.op >= 0.99), `◀▶ がほとんど見えない（不透明度 ${a.rows.map(r => r.op).join(',')}）`);
    const wrong = a.rows.filter(r => r.g === null || r.ch !== r.want);
    assert(!wrong.length, '◀▶ の向きが感度の符号と合わない: ' + wrong.map(r => `${r.name}（表示 ${r.ch}, ∂loss/∂=${r.g}）`).join(' / '));
    assert(vis.every(r => r.title.includes(r.name) && /\d/.test(r.title)), '◀▶ の説明（title）に定数名と数値が無い');
    // チェックを外すと消え、入れ直すと戻る
    await clickSel('#chkWorld'); await sleep(200);
    const off = await call(Q.sens);
    assert(!off.on && off.rows.every(r => r.op === 0), '「世界への随伴」を切っても ◀▶ が消えない');
    await clickSel('#chkWorld');
    await page.waitFor(`[...document.querySelectorAll('#sliders .row span.s')].some(s => +getComputedStyle(s).opacity > 0.5)`, { timeout: 3000 }).catch(() => { throw new Error('入れ直しても ◀▶ が戻らない'); });
    // タブ
    await clickSel('.tab[data-tab="wadj"]'); await sleep(80);
    const t = await page.eval(`(() => { const S = window.__ac, pane = document.getElementById('tab-wadj'), pre = document.getElementById('wadjText'), txt = pre.textContent, adj = document.getElementById('adjText').textContent; return { active: pane.classList.contains('active'), n: document.querySelectorAll('.tabpane.active').length, shown: pre.getBoundingClientRect().height > 50, len: txt.length, lines: txt.split('\\n').length, adjLines: adj.split('\\n').length, ground: txt.includes('∂ground'), rest0: txt.includes('∂rest0'), g: /∂g\\b/.test(txt), same: txt === adj, stmts: S.worldStmts, stepAdj: S.lab.program.stats.step_adj }; })()`);
    assert(t.active && t.n === 1 && t.shown, 'タブ「世界への随伴」に切り替わらない／中身が画面に出ていない');
    assert(t.len > 300 && t.lines > 10, `#wadjText が空に近い（${t.len} 文字・${t.lines} 行）`);
    assert(t.ground && t.rest0 && t.g, `#wadjText に定数への随伴が無い（∂ground ${t.ground}, ∂rest0 ${t.rest0}, ∂g ${t.g}）`);
    assert(!t.same && t.stmts > t.stepAdj, `世界への随伴がふつうの随伴と同じ大きさ（${t.stmts} 文 vs ${t.stepAdj} 文）`);
    await clickSel('.tab[data-tab="src"]');
    // 検証欄
    await page.eval('window.__ac.verifyOk = null');
    await clickSel('#btnVerify');
    await page.waitFor('window.__ac.verifyOk !== null', { timeout: 6000 }).catch(() => { throw new Error('#btnVerify を押しても検証が 6 秒で終わらない'); });
    const v = await page.eval(`[...document.querySelectorAll('#verify > div')].map(d => ({ cls: d.className, text: d.textContent }))`);
    assert(v.length >= 3, `検証欄が ${v.length} 行しか無い（3 行目 = 世界への随伴 vs 有限差分 が無い）`);
    assert(v[2].cls === 'ok' && v[2].text.startsWith('✓'), '検証欄の 3 行目が ✓ でない: ' + v[2].text.replace(/\s+/g, ' '));
    const rel = [...v[2].text.matchAll(/∂\/∂(\w+)\s+\S+\s+([0-9.]+e[-+]?\d+)/g)].map(m => `${m[1]} ${m[2]}`);
    assert(rel.length >= 2, '検証欄の 3 行目に相対誤差が 2 つ以上無い: ' + v[2].text.replace(/\s+/g, ' '));
    return `◀▶ ${a.rows.length} 本（見えるもの ${vis.length}、向きは感度の符号どおり: ${a.rows.map(r => r.ch).join('')}）／#wadjText ${t.lines} 行（随伴 ${t.adjLines} 行）・${t.stmts} 文／検証 3 行目 ✓ 相対誤差 ${rel.join(', ')}／1 回 ${f2(a.ms)} ms`;
  });

  // ---------- カーソル行の随伴 ----------
  await step('カーソル行の随伴（#lineAdj）', async () => {
    await home();
    await clickSel('.tab[data-tab="src"]');
    let fallback = 0;
    const gotoLine = async (ln) => {
      const g = await call(Q.linePoint, ln);
      assert(g.y > g.top && g.y < g.bottom, `エディタの ${ln} 行目が見える範囲に来ない`);
      await page.mouse('click', g.x, g.y);
      await sleep(220);
      let r = await call(Q.lineAdj);
      if (r.ln !== ln) {   // 実クリックで行が合わない時は、キャレットを直接置いて実キーで動かす
        fallback++;
        const off = await page.eval(`document.getElementById('code').value.split('\\n').slice(0, ${ln - 1}).join('\\n').length + ${ln > 1 ? 1 : 0}`);
        await setCaret(off); await page.key('ArrowRight'); await sleep(220);
        r = await call(Q.lineAdj);
      }
      assert(r.ln === ln, `キャレットを ${ln} 行目に置けない（${r.ln} 行目）`);
      return r;
    };
    const lnCx = await call(Q.findLine, '^\\s*let\\s+cx\\b'), lnRr = await call(Q.findLine, '^\\s*let\\s+rr\\b');
    assert(lnCx > 0 && lnRr > 0, '前提: 世界プログラムに let cx / let rr の行が無い');
    const c0 = await gotoLine(1);
    assert(c0.shown, '#lineAdj が画面に出ていない');
    assert(c0.hint && c0.marks.length === 0, 'コメント行なのに随伴が表示されている');
    const c1 = await gotoLine(lnCx);
    assert(c1.html !== c0.html, `let の行（${lnCx} 行目）にカーソルを置いても #lineAdj の中身が変わらない`);
    assert(!c1.hint && c1.marks.length >= 1 && c1.marks.every(m => m === '∂cx'), `let cx の行で ∂cx が強調されない（mark: ${c1.marks.slice(0, 4).join(',')}）`);
    assert(c1.head.includes(String(lnCx)), '見出し（#lineAdj .h）に行番号が無い: ' + c1.head);
    assert(c1.go, '#lineAdj に「タブで見る」（[data-go="adj"]）が無い');
    const inAdj = await page.eval(`document.getElementById('adjText').textContent.includes('∂cx')`);
    assert(inAdj, '表示された ∂cx が随伴プログラム（#adjText）に無い');
    // 「タブで見る」を実クリック → 随伴タブへ移り、この行から作られた文が光って、見える所にある
    await clickSel('#lineAdj [data-go="adj"]'); await sleep(150);
    const tv = await call(N.adjHits, lnCx);
    assert(tv.tab && tv.pane && tv.n === 1, '「タブで見る」を押しても随伴プログラムのタブへ移らない');
    assert(tv.hits >= 1 && tv.allFromLine && tv.hits === tv.want, `随伴タブで ${lnCx} 行目の文が光らない／別の行の文が光る（.hit ${tv.hits} 個・その行の文 ${tv.want} 個）`);
    assert(tv.firstVisible, '光った文が随伴タブの見える範囲に無い（そこまで送られない）');
    await clickSel('.tab[data-tab="src"]'); await sleep(60);
    await gotoLine(lnCx);
    // 実キーで 1 行下（let cy）へ
    await page.key('ArrowDown'); await sleep(220);
    const c2 = await call(Q.lineAdj);
    assert(c2.ln === lnCx + 1 && c2.html !== c1.html && c2.marks.length >= 1 && c2.marks.every(m => m === '∂cy'), `↓ キーで次の行（let cy）へ移っても中身が付いてこない（${c2.ln} 行目, mark: ${c2.marks.slice(0, 3).join(',')}）`);
    const c3 = await gotoLine(lnRr);
    assert(c3.html !== c2.html && c3.marks.length >= 1 && c3.marks.every(m => m === '∂rr'), `let rr の行で ∂rr が強調されない（mark: ${c3.marks.slice(0, 4).join(',')}）`);
    const c4 = await gotoLine(1);
    assert(c4.hint, 'コメント行へ戻しても案内に戻らない');
    return `${lnCx} 行目 let cx → ∂cx ${c1.marks.length} か所（「タブで見る」で随伴タブの ${tv.hits} 文が光る）／↓ キーで let cy → ∂cy ${c2.marks.length} か所／${lnRr} 行目 let rr → ∂rr ${c3.marks.length} か所／コメント行では案内${fallback ? `（実クリックで行が合わず、キャレットを直接置いた ${fallback} 回）` : '（すべて実クリック）'}`;
  });

  await step('随伴タブの L 番号を実クリック → エディタのその行へ飛ぶ', async () => {
    await clickSel('.tab[data-tab="adj"]'); await sleep(80);
    const info = await call(N.adjInfo);
    assert(info.hasMap, '行の対応（__ac.hasMap）が無い。L 番号の列が出ない');
    assert(info.nL >= 10 && info.lines.length >= 5, `随伴タブに L 番号つきの文がほとんど無い（.al ${info.n} 個のうち L 番号つき ${info.nL} 個・${info.lines.length} 種の行）`);
    assert(info.label, 'L 番号の表示（.al > .src）が data-l と食い違う');
    assert(info.lines.every(l => l >= 1 && l <= info.srcLines), `L 番号が世界プログラムの行数（${info.srcLines}）の外を指す`);
    const picks = [...new Set([info.lines[info.lines.length - 1], info.lines[Math.floor(info.lines.length / 2)], info.lines[0]])];
    const out = [];
    for (const ln of picks) {
      await clickSel('.tab[data-tab="adj"]'); await sleep(60);
      await clickSel(`#adjText .al[data-l="${ln}"] .src`); await sleep(220);
      const c = await call(N.caret);
      assert(c.tab && c.pane, `L${ln} を押しても世界プログラムのタブへ移らない`);
      assert(c.ln === ln, `L${ln} を押したのに、キャレットは ${c.ln} 行目`);
      assert(c.focus && c.sel === c.lineLen, `L${ln}: エディタにフォーカスが入らない、またはその行が選択されない（選択 ${c.sel} 文字・行は ${c.lineLen} 文字）`);
      assert(c.visible, `L${ln} へ飛んだが、その行がエディタの見える範囲に無い`);
      assert(c.curLine === ln && c.head.includes(String(ln)), `L${ln}: 下の「この行の随伴」（#lineAdj）がその行に付いてこない（curLine=${c.curLine}, 見出し「${c.head}」）`);
      const hv = await call(N.adjHits, ln);
      assert(hv.hits >= 1 && hv.allFromLine, `L${ln} へ飛んだ後、随伴タブでその行の文が光らない（.hit ${hv.hits} 個）`);
      out.push(`L${ln}「${c.line}」`);
    }
    return `L 番号つき ${info.nL} 文（${info.lines.length} 種の行）のうち ${out.join(' / ')} を押す → タブが世界プログラムへ移り、その行が選択されて見える`;
  });

  // ---------- 最小の世界 ----------
  await step('最小の世界（約 60 行）→ 既定の世界に戻す', async () => {
    await home();
    const before = await call(P.snap);
    await clickRebuild('#btnMinimal');
    const r = await page.eval(`(() => { const S = window.__ac, c = document.getElementById('code'), ls = c.value.replace(/\\n+$/, '').split('\\n'); return { same: c.value === window.AC.worlds.minimal, src: S.source === window.AC.worlds.minimal, lines: ls.length, codeLines: ls.filter(l => l.trim() && !l.trim().startsWith('//')).length, terra: !!S.terra, sliders: document.querySelectorAll('#sliders .row').length, nP: S.lab.model.nP, gut: document.getElementById('gutter').textContent.replace(/\\n+$/, '').split('\\n').length, edLines: c.value.split('\\n').length, err: S.errorLine, vrows: document.querySelectorAll('#verify > div').length, vng: document.querySelectorAll('#verify .ng').length, wadj: document.getElementById('wadjText').textContent.includes('∂rest0') }; })()`);
    assert(r.same && r.src, 'エディタか動いている文が、最小の世界プログラムと違う');
    assert(!r.terra, '最小の世界なのに地形がある');
    assert(r.err === 0 && r.gut === r.edLines, `行番号欄がエディタと合わない（行番号 ${r.gut} 行, エディタ ${r.edLines} 行）`);
    assert(r.vng === 0 && r.vrows >= 3, `最小の世界で検証が ✓ 3 行にならない（${r.vrows} 行・✗ ${r.vng}）`);
    assert(r.wadj, '最小の世界の「世界への随伴」に ∂rest0 が無い');
    const a = await call(P.snap); await sleep(1500); const b = await call(P.snap);
    let d = 0; for (let i = 0; i < a.N; i++) d = Math.max(d, Math.abs(a.x[i] - b.x[i]), Math.abs(a.y[i] - b.y[i]));
    assert(b.steps > a.steps && b.frames > a.frames && b.iter > a.iter, `最小の世界で舞台か学習が進まない（steps ${a.steps} → ${b.steps}, iter ${a.iter} → ${b.iter}）`);
    assert(d > 0.005, `最小の世界で生きものがほぼ動かない（最大変位 ${d.toExponential(2)} m）`);
    const fin = await call(P.finite); assert(fin.ok, '最小の世界: ' + fin.why);
    // 地形の無い世界で、地形のボタン・地形も学ぶ・解剖を押してもエラーにならない
    await clickSel('#terrains button[data-id="hills"]'); await sleep(120);
    await clickSel('#terrainModes button[data-id="adv"]'); await sleep(300);
    await clickSel('#terrainModes button[data-id="none"]');
    await clickSel('#terrains button[data-id="flat"]'); await sleep(120);
    await clickSel('#btnInspect'); await sleep(250);
    const ins = await call(Q.ins);
    await clickSel(ins.on ? '#insClose' : '#btnLearn'); if (!ins.on) await clickSel('#btnLearn');
    assert(ins.on, '最小の世界で解剖に入れない');
    const speedMin = await page.eval('window.__ac.speed');
    await home();   // 地形の無い世界には端が無い。走った先から既定の世界へ戻ると端の外に出るので、先に出発点へ
    await clickRebuild('#btnRevert');
    const z = await page.eval(`(() => { const S = window.__ac; return { code: document.getElementById('code').value === window.AC.worlds.build(S.objective), terra: !!S.terra, flat: !!S.terrain && S.terrain.every(v => v === 0), kind: S.terrainKind, sliders: document.querySelectorAll('#sliders .row').length, nP: S.lab.model.nP }; })()`);
    assert(z.code && z.terra, '「既定の世界に戻す」で既定の世界プログラム・地形に戻らない');
    assert(z.kind === 'flat' && z.flat, `戻した後の地形が平地でない（${z.kind}）`);
    assert(z.nP === before.nP, `戻した後の重みの数が違う（${before.nP} → ${z.nP}）`);
    return `最小の世界: ${r.lines} 行（空行とコメントを除くと ${r.codeLines} 行）・重み ${r.nP} 個・スライダー ${r.sliders} 本・地形なし、1.5 秒で最大変位 ${f2(d)} m・重心 x ${f2(a.comX)} → ${f2(b.comX)}、速さ ${f2(speedMin)} m/s → 既定へ戻す（重み ${z.nP} 個・スライダー ${z.sliders} 本）`;
  });

  // ---------- 世界プログラムの書き換え ----------
  await step('loss の符号を反転 → 10 秒以内に速さが負 → 元へ戻す', async () => {
    await toDefault();
    const src0 = await codeVal();
    // loss ブロックの中の「loss = -…」の '-' の位置
    const pos = await page.eval(`(() => { const v = document.getElementById('code').value, k = v.lastIndexOf('loss {'); if (k < 0) return -1; const m = /\\n\\s*loss\\s*=\\s*-/.exec(v.slice(k)); return m ? k + m.index + m[0].length - 1 : -1; })()`);
    assert(pos >= 0 && src0[pos] === '-', '前提: loss ブロックに「loss = -…」の行が無い');
    // まず前へ歩けるようになるのを待つ
    const tA = Date.now();
    await page.waitFor('window.__ac.speed > 0.3', { timeout: 10000, interval: 100 }).catch(async () => { throw new Error(`前提: 既定の世界で 10 秒たっても前へ進まない（速さ ${f2(await page.eval('window.__ac.speed'))} m/s）`); });
    const v0 = await page.eval('window.__ac.speed'), secA = ((Date.now() - tA) / 1000).toFixed(1);
    // 実キーで '-' を 1 文字消す
    await clickSel('#code', 0.5, 0.3);
    await call(P.mark);
    await setCaret(pos + 1); await page.key('Backspace');
    assert((await codeVal()) === src0.slice(0, pos) + src0.slice(pos + 1), "'-' を 1 文字消せない（キー入力がエディタに入らない）");
    await waitRebuilt(4000, '符号を反転した後'); await waitVerify('符号を反転した後');
    const t0 = Date.now(); let vmin = Infinity, tNeg = null; const seq = [];
    while (Date.now() - t0 < 10000) {
      await sleep(200);
      const v = await page.eval('window.__ac.speed'); seq.push(v); vmin = Math.min(vmin, v);
      if (v < -0.05) { tNeg = (Date.now() - t0) / 1000; break; }
    }
    const fin = await call(P.finite);
    // 元へ戻す（同じ位置に '-' を打つ）
    await call(P.mark);
    await setCaret(pos); await page.type('-');
    const back = (await codeVal()) === src0;
    if (back) { await waitRebuilt(4000, '符号を戻した後'); await waitVerify('符号を戻した後'); }
    else await clickRebuild('#btnRevert', { verify: false });
    assert(fin.ok, '符号を反転した世界: ' + fin.why);
    assert(tNeg !== null, `loss の符号を反転して 10 秒たっても速さが負にならない（${f2(v0)} m/s → 最小 ${f2(vmin)} m/s。学習が効いていない疑い）`);
    assert(back, "'-' を打ち直してもエディタが元の文に戻らない");
    // 参考: 戻したあと、また正になるまで（最長 6 秒。合否には入れない）
    const t1 = Date.now(); let tPos = null;
    while (Date.now() - t1 < 6000) { await sleep(200); if ((await page.eval('window.__ac.speed')) > 0.05) { tPos = (Date.now() - t1) / 1000; break; } }
    return `前進 ${f2(v0)} m/s（${secA} 秒で）→ '-' を消すと ${tNeg.toFixed(1)} 秒で ${f2(seq[seq.length - 1])} m/s（負）→ '-' を戻すと ${tPos === null ? '6 秒では正に戻らず（参考）' : tPos.toFixed(1) + ' 秒で正に戻る'}`;
  });

  // ---------- 文法エラー中の操作 ----------
  await step('文法エラー中にプリセットを押す → エラー表示が残る', async () => {
    await clickRebuild('#presets button[data-id="galloper"]', { verify: false });
    await home();
    const src0 = await codeVal();
    await clickSel('#code', 0.5, 0.3);
    await page.eval(caretToEnd);
    await page.type('\n@@ (');
    await page.waitFor(`document.getElementById('compileStatus').classList.contains('ng')`, { timeout: 4000 }).catch(() => { throw new Error('文法エラーを打ってもエラー表示にならない'); });
    await page.eval('window.__e2eLab = window.__ac.lab');
    const e = await call(Q.status);
    await clickSel('#presets button[data-id="biped"]');
    await sleep(700);
    const r = await call(Q.status);
    await sleep(1500);
    const r2 = await call(Q.status);
    // 後始末: 打った 5 文字を消して元の文へ、体も戻す
    await clickSel('#code', 0.5, 0.3);
    await page.eval(caretToEnd);
    await call(P.mark);
    for (let i = 0; i < 5; i++) await page.key('Backspace');
    const fixed = (await codeVal()) === src0;
    if (fixed) await waitRebuilt(4000, 'エラーを直した後').catch(() => {});
    const after = await call(Q.status);
    await clickRebuild('#presets button[data-id="galloper"]', { verify: false });
    assert(r.ng && !r.ok, `文法エラー中にプリセットを押したら成功表示になった（「${r.text}」）`);
    assert(r.errSpans === 1 && r.errorLine === e.errorLine && r.errorLine === r.lines, `エラー行の強調が消えた／行が違う（span.err ${r.errSpans} 個, errorLine ${r.errorLine}, 打ったのは ${r.lines} 行目）`);
    assert(r.preset === 'biped' && r.newLab && r.N !== e.N, `体が替わっていない（presetId=${r.preset}, 質点 ${e.N} → ${r.N}）`);
    assert(!r.sameSrc, 'エディタのエラー文がそのまま動いていることになっている');
    assert(r2.ng && !r2.ok && r2.errSpans === 1 && r2.steps > r.steps && r2.iter > r.iter, `1.5 秒後にエラー表示が消えた、または舞台が止まった（ng=${r2.ng}, span.err ${r2.errSpans}, steps ${r.steps} → ${r2.steps}）`);
    assert(fixed && after.ok && after.errSpans === 0 && after.sameSrc, `エラーを直しても成功表示に戻らない（「${after.text}」）`);
    return `「${e.text}」のまま体だけ ギャロッパー → 二足（質点 ${e.N} → ${r.N}）、エラー表示と行 ${r.errorLine} の強調は 2.2 秒後も残る → 直すと成功表示`;
  });

  await step('文法エラー中に目的を替える → エラー表示が消えて新しい目的で動く', async () => {
    await home();
    const src0 = await codeVal();
    await clickSel('#code', 0.5, 0.3);
    await page.eval(caretToEnd);
    await page.type('\n@@ (');
    await page.waitFor(`document.getElementById('compileStatus').classList.contains('ng')`, { timeout: 4000 });
    const e = await call(Q.status);
    await clickSel('#objectives button[data-id="back"]');
    await sleep(700);
    const r = await call(Q.status);
    const isBuild = await page.eval(`document.getElementById('code').value === window.AC.worlds.build('back')`);
    // 後始末
    await clickRebuild('#btnRevert', { verify: false });
    await clickRebuild('#objectives button[data-id="go"]', { verify: false });
    assert((await call(Q.status)).ok, '後始末で成功表示に戻らない');
    assert(r.objective === 'back' && isBuild && r.sameSrc, `目的が替わらない（objective=${r.objective}, エディタが新しい目的の文=${isBuild}）`);
    assert(!(r.ng || r.errSpans > 0 || r.errorLine > 0), `エディタは新しい目的（back）の正しい文に差し替わり、その文で動いているのに、前の文のエラー「${r.text}」が出たまま（span.err ${r.errSpans} 個・errorLine ${r.errorLine} / 新しい文は ${r.lines} 行）。src/ui/app.js の setObjective が rebuild の後でエディタを書き換えるため`);
    return `目的を替えるとエディタごと差し替わり、成功表示になる（前のエラー「${e.text}」は消える）`;
  });

  // ---------- 空の体 ----------
  await step('マス絵を全部消す → 体が空の表示が残る → 1 マスで復帰', async () => {
    await clickRebuild('#presets button[data-id="galloper"]', { verify: false });
    await home();
    const CP = 22;
    let rc = await call(P.point, '#painter', 0, 0);
    const cell = (r, c) => [rc.left + (c + 0.5) * CP, rc.top + (r + 0.5) * CP];
    const g0 = await page.eval(`window.__ac.grid.map(r => r.join(''))`);
    const s0 = await call(P.snap);
    try {
    await clickSel('input[name=brush][value="."]');
    await page.eval('window.__e2eLab = window.__ac.lab');
    for (let r = 0; r < g0.length; r++) {
      const cols = [...g0[r]].map((ch, c) => (ch !== '.' ? c : -1)).filter(c => c >= 0);
      if (!cols.length) continue;
      const [xa, ya] = cell(r, cols[0]), [xb, yb] = cell(r, cols[cols.length - 1]);
      if (cols.length === 1) await page.mouse('click', xa, ya);
      else await page.drag(xa, ya, xb, yb, { steps: 2 * (cols[cols.length - 1] - cols[0]) + 1, delay: 4 });
    }
    const g1 = await page.eval(`window.__ac.grid.map(r => r.join(''))`);
    assert(g1.every(row => /^\.+$/.test(row)), 'なぞってもマスが残る: ' + g1.join('|'));
    await sleep(800);   // 最後のマスから 450 ms 後に再構築が試みられる
    const a = await call(Q.status);
    assert(a.empty && a.ng && !a.ok, `体が空なのにエラー表示にならない（「${a.text}」）`);
    assert(!a.newLab, '体が空なのに世界が差し替わった');
    await sleep(3000);  // トースト（2.6 秒）が消えた後も、表示欄には残っていること
    const b = await call(Q.status);
    assert(!b.toastShow, 'トーストが 3 秒たっても消えない');
    assert(b.ng && !b.ok && b.text === a.text, `「体が空」の表示が 3 秒で消えた（「${b.text}」）`);
    assert(b.steps > a.steps && b.iter > a.iter && !b.newLab, '体が空の間、前の体の舞台か学習が止まった');
    // ほかの操作（姿勢を戻す・勾配を検証し直す）でも消えない
    await clickSel('#btnPose'); await clickSel('#btnVerify'); await sleep(300);
    const c = await call(Q.status);
    assert(c.ng && !c.ok && c.text === a.text, `「体が空」の表示が、姿勢を戻す／検証し直すで消えた（「${c.text}」）`);
    // 1 マス描けば復帰
    await clickSel('input[name=brush][value="m"]');
    rc = await call(P.point, '#painter', 0, 0);   // #btnVerify を押した時に左の欄が送られているので、位置を取り直す
    await call(P.mark);
    const [x, y] = cell(5, 5);
    await page.mouse('click', x, y);
    await waitRebuilt(4000, '1 マス描いた後'); await waitVerify('1 マス描いた後');
    const d = await call(P.snap), st = await call(Q.status);
    assert(st.ok && !st.ng && d.N >= 3 && d.N < s0.N, `1 マス描いても復帰しない（「${st.text}」, 質点 ${d.N}）`);
    const fin = await call(P.finite); assert(fin.ok, '1 マスの体: ' + fin.why);
    return `全 ${g0.join('').replace(/\./g, '').length} マスを消す →「${a.text}」が 3 秒後も、姿勢を戻す・検証し直すの後も残る（舞台は前の体で継続）→ 1 マス描くと質点 ${d.N}・ばね ${d.S} で復帰`;
    } finally {   // 失敗しても、空の体と「消す」の筆を次のステップへ持ち越さない
      await clickSel('input[name=brush][value="m"]').catch(() => {});
      await clickSel('#presets button[data-id="galloper"]').catch(() => {});
      await sleep(250);
    }
  });

  // ---------- 発散 ----------
  let divObs = null;
  await step('発散の扱い: ばねの硬さを 10 倍に書き換える → 例外 0・戻せば復帰', async () => {
    await toDefault(); await sleep(600);
    const v0 = await codeVal(), key = 'const kspring = 6000', i0 = v0.indexOf(key);
    assert(i0 >= 0 && v0.indexOf(key, i0 + 1) < 0 && /^ +range 2000\.\.10000/.test(v0.slice(i0 + key.length)), '前提: 世界プログラムに「const kspring = 6000 range 2000..10000」が無い');
    const h0 = await call(Q.hud);
    const errs0 = page.errors.length, toasts0 = (await call(P.toasts)).length;
    await clickSel('#code', 0.5, 0.3);
    await call(P.mark);
    await setCaret(i0 + key.length); await page.type('0');
    assert((await codeVal()) === v0.slice(0, i0) + key + '0' + v0.slice(i0 + key.length), 'キー入力がエディタに入らない');
    await sleep(900);
    let st = await call(Q.status), widened = false; const first = st.text;
    if (st.ng) {   // 範囲の外の値はコンパイルエラーになるなら、範囲も 10 倍に広げる
      const v1 = await codeVal(), j = v1.indexOf('2000..10000', i0);
      await setCaret(j + '2000..10000'.length); await page.type('0'); widened = true;
      await waitRebuilt(4000, '範囲を 2000..100000 に広げた後');
      st = await call(Q.status);
    }
    const samples = [], t0 = Date.now();
    while (Date.now() - t0 < 4000) {
      await sleep(200);
      const h = await call(Q.hud), fin = await call(P.finite);
      samples.push({ t: (Date.now() - t0) / 1000, shown: h.shown, odo: h.odo, speed: h.speed, nan: h.nan, div: h.div, vmax: fin.vmax, finOk: fin.ok });
    }
    const k = await call(Q.hud);
    const toastsDuring = (await call(P.toasts)).slice(toasts0), errsDuring = page.errors.length - errs0;
    await shot('diverge');
    // 元へ戻す
    await clickRebuild('#btnRevert', { verify: false });
    let rec = null; const t1 = Date.now();
    while (Date.now() - t1 < 6000) {
      const a = await call(P.finite), ha = await call(Q.hud), sa = await call(P.snap);
      await sleep(500);
      const b = await call(P.finite), hb = await call(Q.hud), sb = await call(P.snap);
      if (a.ok && b.ok && hb.div === ha.div && hb.nan === 0 && sb.iter > sa.iter && sb.steps > sa.steps) { rec = (Date.now() - t1) / 1000; break; }
    }
    const hEnd = await call(Q.hud);
    const tsAll = await call(P.toasts);
    toastSeen = tsAll.length;   // ここまでの「発散」トーストは、わざと壊した結果。共通検査には数えさせない
    const vmax = Math.max(0, ...samples.map(s => (Number.isFinite(s.vmax) ? s.vmax : Infinity)));
    const nDivToast = toastsDuring.filter(t => t.includes('発散')).length;
    const induced = nDivToast > 0 || k.div > 0 || samples.some(s => s.nan >= 3 || !s.finOk);
    divObs = { samples, odo0: h0.odo, shown0: h0.shown, induced, vmax, end: hEnd, toasts: toastsDuring };
    assert(st.ok && k.kspring === 60000, `kspring が 60000 にならない（${k.kspring}, 「${st.text}」）`);
    assert(errsDuring === 0, `壊れた世界でページのエラー ${errsDuring} 件: ${page.errors[errs0] ? page.errors[errs0].text : ''}`);
    assert(rec !== null, '既定の世界に戻しても 6 秒で復帰しない（状態が有限でない／学習の発散が続く／舞台が進まない）');
    assert((await codeVal()) === v0, '既定の世界に戻してもエディタが元の文に戻らない');
    return `kspring 6000 → 60000${widened ? `（範囲の外はコンパイルエラー「${first}」なので範囲も広げた）` : '（範囲 2000..10000 の外だがコンパイル成功）'}: 4 秒間 ${induced ? `発散した（最大速度 ${vmax.toExponential(1)} m/s、発散トースト ${nDivToast} 種、学習の発散回復 ${k.div} 回、HUD の発散警告 ${samples.some(s => s.nan >= 3) ? 'あり' : 'なし'}）` : `発散しなかった（最大速度 ${f2(vmax)} m/s。この書き換えでは壊れない）`}・例外 0 → 戻して ${rec.toFixed(1)} 秒で復帰`;
  });

  await step('既知: 発散中に HUD の距離・速さが飛ばない', async () => {
    assert(divObs, '（発散の観測が無いので判定できない）');
    const num = s => (s === null ? NaN : +s);
    const bad = divObs.samples.filter(s => !Number.isFinite(num(s.shown)) || Math.abs(num(s.shown) - num(divObs.shown0)) > 30 || !Number.isFinite(s.speed) || Math.abs(s.speed) > 20);
    const endBad = !Number.isFinite(num(divObs.end.shown)) || Math.abs(num(divObs.end.shown) - num(divObs.shown0)) > 40;
    const range = `HUD の距離 ${divObs.shown0} m → 4 秒間の表示 ${Math.min(...divObs.samples.map(s => num(s.shown)))}〜${Math.max(...divObs.samples.map(s => num(s.shown)))} m、速さ ${Math.min(...divObs.samples.map(s => s.speed)).toFixed(1)}〜${Math.max(...divObs.samples.map(s => s.speed)).toFixed(1)} m/s、戻した後 ${divObs.end.shown} m`;
    assert(!bad.length && !endBad, `kspring = 60000 で壊した 4 秒間に、HUD の「進んだ距離」か速さが異常（${bad.length}/${divObs.samples.length} 回の採取で、距離が 30 m 以上飛ぶ・非有限・速さ 20 m/s 超）: ${range}。例: t=${bad.length ? bad[0].t.toFixed(1) : '-'} 秒 距離「${bad.length ? bad[0].shown : divObs.end.shown}」速さ ${bad.length ? f2(bad[0].speed) : '-'}`);
    return range + (divObs.induced ? '' : '（発散しなかったので、見張りとしては弱い）');
  }, { known: true });

  await step('桁外れの定数（kspring = 1e8）・負の dt を書いても画面が止まらない', async () => {
    await toDefault();
    const setCode = (re, to) => page.eval(`(() => { const c = document.getElementById('code'); c.value = c.value.replace(${re}, ${JSON.stringify(to)}); c.dispatchEvent(new Event('input')); return c.value.indexOf(${JSON.stringify(to)}) >= 0; })()`, { timeout: 8000 });
    const f0 = await page.eval(`window.__ac.frames`);
    assert(await setCode('/const kspring = [0-9.e+]+/', 'const kspring = 1e8'), 'エディタに kspring の行が無い');
    await sleep(3000);
    // 固まっていれば、この eval が時間切れで落ちる
    const r = await page.eval(`(() => { const S = window.__ac; return { frames: S.frames, hud: document.getElementById('hud').textContent, kspring: S.lab.model.get('kspring') }; })()`, { timeout: 8000 });
    assert(r.kspring === 1e8, `kspring = 1e8 が舞台に届いていない（${r.kspring}）`);
    assert(r.frames - f0 > 60, `kspring = 1e8 の 3 秒間に ${r.frames - f0} フレームしか描けていない（画面が止まっている）`);
    assert(/発散/.test(r.hud), `発散しているのに HUD に出ていない: ${r.hud.replace(/\n/g, ' / ').slice(0, 120)}`);
    // 発散中の解剖は断る（桁外れの軌道を描きに行かない）
    await page.eval(`window.__acApi.enterInspect()`, { timeout: 8000 });
    await sleep(300);
    assert(!(await page.eval(`!!window.__ac.inspect`, { timeout: 8000 })), '発散中なのに解剖に入った');
    // 負の dt はコンパイルエラーとして断り、舞台は前の世界のまま動く
    await setCode('/const kspring = 1e8/', 'const kspring = 6000');
    await sleep(900);
    assert(await setCode('/const dt = [0-9.e+]+/', 'const dt = -0.004'), 'エディタに dt の行が無い');
    await sleep(1200);
    const d = await page.eval(`(() => { const S = window.__ac; return { dt: S.lab.model.dt, status: document.getElementById('compileStatus').textContent, f: S.frames }; })()`, { timeout: 8000 });
    assert(d.dt > 0, `負の dt が舞台に入った（dt = ${d.dt}）`);
    assert(/dt/.test(d.status) && /✗/.test(d.status), `負の dt を断った表示が出ていない: ${d.status.slice(0, 100)}`);
    await sleep(600);
    const f2n = await page.eval(`window.__ac.frames`, { timeout: 8000 });
    assert(f2n > d.f, '負の dt を書いた後に舞台が止まった');
    await toDefault();
    // このステップはわざと発散させている。出た「発散」のトーストは、ステップ末の暴走の検査に数えさせない
    await sleep(200);
    toastSeen = (await call(P.toasts)).length;
    return `kspring = 1e8 の 3 秒間に ${r.frames - f0} フレーム描画・HUD に「発散」・解剖は断る ／ dt = -0.004 は「${d.status.replace(/\s+/g, ' ').slice(0, 60)}」で断り、舞台は dt = ${d.dt} のまま継続`;
  });

  // ---------- 実験ノート ----------
  await step('実験ノート: 開く → 記録を消す → loss の符号を変えて達成 → 読み込み直しても残る', async () => {
    await toDefault();
    const q0 = await call(N.quests);
    assert(q0.bar, '#questBar が画面に出ていない');
    if (q0.open) { await clickSel('#questBar'); await sleep(80); }
    await clickSel('#questBar'); await sleep(120);
    const q1 = await call(N.quests);
    assert(q1.open && q1.listShown, `#questBar を押しても一覧（#questList）が開かない（open=${q1.open}, 表示=${q1.listShown}）`);
    assert(q1.items.length >= 5 && q1.items.some(i => i.id === 'flip') && q1.reset, `一覧の中身が足りない（.q ${q1.items.length} 個、flip ${q1.items.some(i => i.id === 'flip')}、#questReset ${q1.reset}）`);
    assert(q1.items.filter(i => i.done).length === q1.nDone, `一覧の達成の印（${q1.items.filter(i => i.done).length} 個）が内部の記録（${q1.nDone} 個）と違う`);
    const before = q1.items.filter(i => i.done).map(i => i.id);
    // 記録を消す（実クリック）
    await clickSel('#questReset'); await sleep(100);
    const q2 = await call(N.quests);
    assert(q2.nDone === 0 && q2.items.every(i => !i.done), `「記録を消す」を押しても達成が残る（${q2.nDone} 個）`);
    assert(q2.stored === '{}' || q2.stored === null, '「記録を消す」を押しても localStorage に残る: ' + q2.stored);
    // flip の条件（app.js の QUESTS）: 目的 go のまま・世界プログラムが既定と違う・速さ < −0.8 m/s が続く。loss の '-' を実キーで 1 文字消す
    const src0 = await codeVal();
    const pos = await page.eval(`(() => { const v = document.getElementById('code').value, k = v.lastIndexOf('loss {'); if (k < 0) return -1; const m = /\\n\\s*loss\\s*=\\s*-/.exec(v.slice(k)); return m ? k + m.index + m[0].length - 1 : -1; })()`);
    assert(pos >= 0 && src0[pos] === '-', '前提: loss ブロックに「loss = -…」の行が無い');
    const toasts0 = (await call(P.toasts)).length;
    await clickSel('#code', 0.5, 0.3);
    await call(P.mark);
    await setCaret(pos + 1); await page.key('Backspace');
    assert((await codeVal()) === src0.slice(0, pos) + src0.slice(pos + 1), "'-' を 1 文字消せない");
    await waitRebuilt(4000, '符号を変えた後');
    const t0 = Date.now(); let vmin = Infinity, tDone = null;
    while (Date.now() - t0 < 20000) {
      await sleep(200);
      const s = await page.eval('({ v: window.__ac.speed, d: window.__ac.quests.done.flip === true })');
      vmin = Math.min(vmin, s.v);
      if (s.d) { tDone = (Date.now() - t0) / 1000; break; }
    }
    await sleep(150);
    const q3 = await call(N.quests);
    const ts = (await call(P.toasts)).slice(toasts0);
    if (shotsDir) { await page.eval(`document.getElementById('questList').scrollTop = 0`); await sleep(60); await shot('quests'); }   // 「記録を消す」を押す時に一覧が下へ送られているので、頭へ戻してから撮る
    // 元へ戻す（同じ位置に '-' を打つ）
    await call(P.mark);
    await setCaret(pos); await page.type('-');
    const back = (await codeVal()) === src0;
    if (back) await waitRebuilt(4000, '符号を戻した後'); else await clickRebuild('#btnRevert', { verify: false });
    assert(tDone !== null, `loss の符号を変えて 20 秒たっても「flip」が達成にならない（速さの最小 ${f2(vmin)} m/s。条件は −0.8 m/s 未満が続くこと）`);
    assert(ts.some(TOAST_KIND.quest), '達成したのにトーストが出ない: ' + ts.join(' ／ '));
    assert(!ts.some(TOAST_KIND.diverged), '実験の途中で「発散」のトースト: ' + ts.filter(TOAST_KIND.diverged)[0]);
    const it = q3.items.find(i => i.id === 'flip');
    assert(it && it.done, '達成しても一覧の flip に印（.done）が付かない');
    let saved = null; try { saved = JSON.parse(q3.stored); } catch { saved = null; }
    assert(saved && saved.flip === true, '達成が localStorage に保存されない: ' + q3.stored);
    assert(back, "'-' を打ち直してもエディタが元の文に戻らない");
    const doneIds = Object.keys(q3.done).filter(k => q3.done[k]);
    // 読み込み直しても残る
    await reload(true);
    await page.waitFor("document.getElementById('stats').textContent.length > 10", { timeout: 2000, interval: 25 }).catch(() => {});
    const q4 = await call(N.quests);
    assert(q4.done.flip === true, '読み込み直すと flip の達成が消える（記録: ' + q4.stored + '）');
    assert(!q4.open && !q4.listShown, '読み込み直した直後から一覧が開いている');
    await clickSel('#questBar'); await sleep(120);
    const q5 = await call(N.quests);
    const it5 = q5.items.find(i => i.id === 'flip');
    assert(q5.listShown && it5 && it5.done, '読み込み直した後の一覧で flip に印が無い');
    await clickSel('#questBar'); await sleep(80);
    assert(!(await call(N.quests)).listShown, '#questBar をもう一度押しても一覧が閉じない');
    const edge = ts.filter(TOAST_KIND.edge).length;
    return `一覧 ${q1.items.length} 件（それまでの達成: ${before.join(',') || 'なし'}）→ 記録を消す → '-' を消して ${tDone.toFixed(1)} 秒で flip 達成（速さの最小 ${f2(vmin)} m/s、トーストあり、この間の達成: ${doneIds.join(',')}）→ 読み込み直しても残る${edge ? `（後ろ向きに走って世界の端の折り返し ${edge} 回）` : ''}`;
  });

  // ---------- 立ち上がりのゆっくり再生 ----------
  await step('立ち上がりのゆっくり再生: ?fast 無しで出て、反復 150 で全速に戻る', async () => {
    await reload(false);
    const tLoad = Date.now();
    await page.waitFor('window.__ac.slow === true', { timeout: 3000, interval: 25 }).catch(async () => { const s = await call(N.slow); throw new Error(`「?fast」無しで開いても、ゆっくり再生にならない（slowStart=${s.slowStart}, slow=${s.slow}, iter ${s.iter}）`); });
    const a = await call(N.slow); await sleep(1500); const b = await call(N.slow);
    assert(a.slowStart === true && b.slow === true, `1.5 秒後にはもう、ゆっくり再生が終わっている（slow=${b.slow}, iter ${b.iter}）`);
    const di = b.iter - a.iter, df = b.frames - a.frames;
    assert(di >= 2 && di <= df / 3 + 2, `ゆっくり再生中の反復が「3 フレームに 1 回」でない（${df} フレームで ${di} 反復）`);
    assert(b.steps > a.steps, 'ゆっくり再生中に舞台まで止まった');
    await page.waitFor('window.__ac.lab.trainer.iter >= 150 && window.__ac.slow === false', { timeout: 20000, interval: 40 }).catch(async () => { const s = await call(N.slow); throw new Error(`20 秒たっても全速に戻らない（iter ${s.iter}, slow=${s.slow}）`); });
    const tFull = (Date.now() - tLoad) / 1000;
    const c = await call(N.slow); await sleep(600); const d = await call(N.slow);
    assert(!d.slow, '反復 150 を超えたのに、ゆっくり再生のまま');
    assert(c.iter < 150 + 150,`全速に戻った直後の反復が 150 を大きく超えている（${c.iter}）。ゆっくり再生が早く終わった疑い`);
    assert(d.iter - c.iter > (d.frames - c.frames) * 0.8, `反復 150 の後も学習が遅いまま（${d.frames - c.frames} フレームで ${d.iter - c.iter} 反復）`);
    assert(b.hudLines > d.hudLines, `ゆっくり再生中の案内が HUD に出ていない（HUD の行数: 再生中 ${b.hudLines}・全速 ${d.hudLines}）`);
    // 「脳を初期化」でもう一度ゆっくりになり、__ac.slowStart = false で切れる
    await clickSel('#btnBrain'); await sleep(200);
    const e = await call(N.slow);
    assert(e.slow === true && e.iter < 150, `「脳を初期化」の後に、ゆっくり再生にならない（slow=${e.slow}, iter ${e.iter}）`);
    await page.eval('window.__ac.slowStart = false'); await sleep(150);
    const f = await call(N.slow);
    assert(f.slow === false, '__ac.slowStart = false にしても、ゆっくり再生が切れない');
    return `ゆっくり再生中: ${df} フレームで ${di} 反復（HUD ${b.hudLines} 行）→ 読み込みから ${tFull.toFixed(1)} 秒で反復 150・全速（${d.frames - c.frames} フレームで ${d.iter - c.iter} 反復、HUD ${d.hudLines} 行）→ 脳を初期化でもう一度（iter ${e.iter}）→ slowStart = false で切れる`;
  });

  // ---------- 長回し ----------
  let longRec = null, longIssues = [];
  await step('長回し: 既定のまま（?fast 無し）30 秒放置（1 秒ごとに記録）', async () => {
    // 読み込み直して、何も触らない既定の状態から測る
    await reload(false);   // 「?fast」無し = 利用者が見る既定（立ち上がりはゆっくり再生から始まる）
    const errs0 = page.errors.length, rec = [], t0 = Date.now();
    for (let k = 1; k <= 30; k++) {
      const w = t0 + k * 1000 - Date.now(); if (w > 0) await sleep(w);
      const s = await call(Q.long), fin = await call(P.finite);
      rec.push({ t: (Date.now() - t0) / 1000, ...s, fin: fin.ok, why: fin.ok ? '' : fin.why, vmax: fin.vmax, errs: page.errors.length - errs0 });
      if (k === 10) await shot('boot-10s');
    }
    longRec = rec;
    const ts = await call(P.toasts);
    const wraps = ts.filter(t => t.includes('世界の端')).length, divT = ts.filter(t => t.includes('発散')).length;
    // 行き詰まりの見張り（揺さぶり／置き直し）・空からの姿勢リセット・実験ノートの達成は、暴走ではないので数えて報告するだけ
    const nShake = ts.filter(TOAST_KIND.stallShake).length, nReset = ts.filter(TOAST_KIND.stallReset).length, nSky = ts.filter(TOAST_KIND.sky).length, nQuest = ts.filter(TOAST_KIND.quest).length, slowSec = rec.filter(r => r.slow).length;
    const maxX = Math.max(...rec.map(r => r.comX));
    toastSeen = ts.length;   // 「世界の端」は、30 秒走れば本当に着くことがある。下で自分で判定する
    // 記録の表（報告の末尾に出す）
    tailLines.push('長回しの記録（1 秒ごと）:  t[s]  速さ[m/s]  重心x[m]  距離[m]  iter  勾配  学習率  発散  固まり対策  fps  最大速度[m/s]  有限  エラー');
    rec.forEach((r, i) => {
      const p = i ? rec[i - 1] : null, fps = p ? (r.frames - p.frames) / (r.t - p.t) : NaN;
      tailLines.push(`  ${r.t.toFixed(1).padStart(5)}  ${r.speed.toFixed(2).padStart(6)}  ${r.comX.toFixed(2).padStart(7)}  ${r.odo.toFixed(1).padStart(6)}  ${String(r.iter).padStart(5)}  ${Number(r.gn).toExponential(1)}  ${Number(r.lr).toPrecision(2)}  ${r.div}  ${r.resc}  ${Number.isFinite(fps) ? fps.toFixed(0) : '-'}  ${Number.isFinite(r.vmax) ? r.vmax.toFixed(1) : r.vmax}  ${r.fin ? 'ok' : 'NG'}  ${r.errs}`);
    });
    // 失速・停止の検出（次の「既知:」の行で報告する）
    const sp = rec.map(r => r.speed), best = Math.max(...sp);
    const runs = (pred, minLen, from) => { const out = []; let s = -1; for (let i = Math.max(0, from); i <= rec.length; i++) { const hit = i < rec.length && pred(rec[i]); if (hit && s < 0) s = i; if (!hit && s >= 0) { if (i - s >= minLen) out.push([s, i - 1]); s = -1; } } return out; };
    const span = ([a, b]) => `${rec[a].t.toFixed(0)}〜${rec[b].t.toFixed(0)} 秒（速さ ${rec.slice(a, b + 1).map(r => r.speed.toFixed(2)).join(', ')} m/s、勾配 ${Number(rec[a].gn).toExponential(1)}〜${Number(rec[b].gn).toExponential(1)}、発散回復 ${rec[b].div} 回、固まり対策 ${rec[b].resc} 回）`;
    const i8 = rec.findIndex(r => r.t >= 8);
    longIssues = [];
    for (const r of runs(q => Math.abs(q.speed) < 0.05, 3, i8)) longIssues.push('停止（|速さ| < 0.05 m/s が 3 秒以上）: ' + span(r));
    if (best >= 0.3) { const iUp = sp.findIndex(v => v >= 0.7 * best); for (const r of runs(q => q.speed < 0.35 * best, 3, iUp + 1)) longIssues.push(`失速（最大 ${best.toFixed(2)} m/s の 35% 未満が 3 秒以上）: ` + span(r)); }
    else longIssues.push(`30 秒たっても歩けるようにならない（最大の速さ ${best.toFixed(2)} m/s）`);
    for (const r of runs(q => q.speed < -0.05, 2, i8)) longIssues.push('後退（速さ < −0.05 m/s が 2 秒以上）: ' + span(r));
    // 合否に入れるもの
    const nf = rec.find(r => !r.fin);
    assert(!nf, `t=${nf ? nf.t.toFixed(0) : ''} 秒で状態が壊れた: ${nf ? nf.why : ''}`);
    const last = rec[rec.length - 1];
    assert(last.errs === 0, `30 秒の間にページのエラー ${last.errs} 件: ${page.errors[errs0] ? page.errors[errs0].text : ''}`);
    assert(divT === 0, '30 秒の間に「発散」のトーストが出た');
    for (let i = 1; i < rec.length; i++) {
      assert(rec[i].iter > rec[i - 1].iter, `t=${rec[i].t.toFixed(0)} 秒で学習が止まった（iter ${rec[i - 1].iter} のまま）`);
      assert(rec[i].frames > rec[i - 1].frames && rec[i].steps > rec[i - 1].steps, `t=${rec[i].t.toFixed(0)} 秒で描画か舞台が止まった（frames ${rec[i - 1].frames} → ${rec[i].frames}）`);
    }
    if (wraps) assert(maxX > 55, `世界の端まで行っていない（重心 x の最大 ${f2(maxX)} m）のに「世界の端」のトーストが出た`);
    const at = s => { const r = rec.find(q => q.t >= s - 0.01) || last; return r.speed.toFixed(2); };
    const fpsAll = (last.frames - rec[0].frames) / (last.t - rec[0].t);
    return `速さ 5 秒 ${at(5)} / 10 秒 ${at(10)} / 20 秒 ${at(20)} / 30 秒 ${at(30)} m/s（最大 ${best.toFixed(2)}・最小 ${Math.min(...sp).toFixed(2)}）、進んだ距離 ${last.odo.toFixed(1)} m、iter ${last.iter}、発散回復 ${last.div} 回、固まり対策 ${last.resc} 回、平均 ${fpsAll.toFixed(0)} fps、エラー 0、ゆっくり再生 ${slowSec} 秒、行き詰まりの見張り: 揺さぶり ${nShake} 回・置き直し ${nReset} 回、空からの姿勢リセット ${nSky} 回、実験ノートの達成 ${nQuest} 個${wraps ? `、世界の端で折り返し ${wraps} 回` : ''}`;
  });

  await step('既知: 長回しで失速・停止しない', async () => {
    assert(longRec, '（長回しの記録が無いので判定できない）');
    assert(!longIssues.length, longIssues.join(' ／ '));
    return '30 秒の間、失速（最大の 35% 未満が 3 秒以上）・停止・後退は無し';
  }, { known: true });

  if (shotPath) { try { await page.screenshot(shotPath); } catch (e) { process.stderr.write('スクリーンショット失敗: ' + e.message + '\n'); } }
  return 0;
}

function report(extra) {
  const w = s => [...String(s)].reduce((n, ch) => n + (ch.charCodeAt(0) > 0xff ? 2 : 1), 0);
  const pad = (s, n) => String(s) + ' '.repeat(Math.max(0, n - w(s)));
  const nameW = Math.max(8, ...rows.map(r => w(r.name)));
  const lines = [];
  lines.push(`E2E: ${target}`);
  lines.push(`${pad(' #', 3)} | ${pad('結果', 6)} | ${pad('ms', 6)} | ${pad('ステップ', nameW)} | 詳細`);
  lines.push('-'.repeat(3) + '-+-' + '-'.repeat(6) + '-+-' + '-'.repeat(6) + '-+-' + '-'.repeat(nameW) + '-+-' + '-'.repeat(40));
  rows.forEach((r, i) => lines.push(`${String(i + 1).padStart(2)}  | ${pad(!r.ok ? (r.known ? '既知NG' : 'NG') : r.warn ? '既知' : 'OK', 6)} | ${String(r.ms).padStart(6)} | ${pad(r.name, nameW)} | ${r.note}`));
  const ngK = rows.filter(r => !r.ok && r.known).length, ng = rows.filter(r => !r.ok && !r.known).length, wn = rows.filter(r => r.warn).length;
  lines.push('');
  lines.push(`合計 ${rows.length} ステップ: 成功 ${rows.length - ng - ngK - wn} / 失敗 ${ng} / 既知の不具合 ${wn + ngK}${ngK ? '（「既知:」の見張りが再現。--strict なので不合格）' : ''}　ページのエラー ${extra.errors} 件　学習の発散回復（既知を除く各ステップ末の最大）${maxDiv} 回　所要 ${((Date.now() - T0) / 1000).toFixed(1)} 秒${extra.over ? '（目標の 200 秒を超えた）' : ''}`);
  for (const e of extra.errorList) lines.push(`  [${e.kind}] ${e.text}${e.url ? ' (' + e.url + ':' + e.line + ')' : ''}`);
  for (const l of tailLines) lines.push(l);
  const allToasts = [...toastLog, ...extra.toasts];
  if (allToasts.length) lines.push('トースト（全体・重複を除く）: ' + [...new Set(allToasts)].join(' ／ '));
  lines.push('トーストの内訳（連続する同じ文は 1 回に数える）: ' + Object.keys(TOAST_KIND).map(k => k + ' ' + allToasts.filter(TOAST_KIND[k]).length).join('・'));
  const wn2 = rows.filter(r => r.warn).length;
  const onlyKnown = extra.code === 1 && ng === 0 && ngK > 0 && extra.errors === 0;
  lines.push(extra.code === 0 ? '結果: 合格' + (wn2 ? `（既知の不具合 ${wn2} 件は合否に入れていない。--strict で不合格）` : '') : onlyKnown ? `結果: 不合格（--strict。落ちたのは「既知:」の見張り ${ngK} 件だけで、それ以外の失敗は 0）` : '結果: 不合格');
  process.stdout.write(lines.join('\n') + '\n');
}

const watchdog = setTimeout(async () => {
  process.stderr.write('[e2e] 360 秒を超えたので打ち切る\n');
  try { if (browser) await browser.close(); } catch {}
  process.exit(1);
}, 360000);

let code = 2;
const extra = { errors: 0, errorList: [], diverged: '?', toasts: [], over: false, code: 2 };
try {
  code = await main();
} catch (e) {
  fatal = e; code = 2;
} finally {
  if (page) {
    try { extra.diverged = await page.eval('window.__ac.lab.trainer.diverged', { timeout: 3000 }); } catch {}
    try { extra.toasts = await page.eval('window.__e2eToasts || []', { timeout: 3000 }); } catch {}
    extra.errors = page.errors.length;
    extra.errorList = page.errors.slice(0, 10);
  }
  if (browser) { try { await browser.close(); } catch (e) { process.stderr.write('[e2e] ブラウザを閉じられない: ' + e.message + '\n'); } }
  clearTimeout(watchdog);
}
extra.over = Date.now() - T0 > 200000;
if (code === 0 && (rows.some(r => !r.ok) || extra.errors > 0)) code = 1;
extra.code = code;
report(extra);
if (fatal) process.stderr.write((fatal.stack || String(fatal)) + '\n');
process.exitCode = code;
