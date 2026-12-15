#!/usr/bin/env node
// E2E for the bilingual UI (EN / 日本語), the mobile banner and the public-page basics.
//
//   node tools/e2e_i18n.mjs [path to index.html (default ../index.html)] [--verbose]
//
// Opens the real page headless (Edge/Chrome via tools/browser.mjs), clicks with the real mouse and checks:
//   - ?lang=en boots in English: no Japanese characters in any visible text (except the "日本語" toggle),
//     the editor holds the English world program, compile status / HUD / sliders / verification are English,
//     learning runs and the creature moves; layout fits 1400×850 without page scroll.
//   - every goal / terrain chip, freeze & inspect, the lab notebook, the program tabs, compile errors (English text).
//   - the EN / 日本語 toggle: an untouched default program is swapped to the other language with the brain kept;
//     a hand-edited program is never overwritten; the choice is saved and restored; ?lang= beats the saved value;
//     with nothing saved, navigator.language decides (ja* → ja, else en).
//   - the mobile banner shows only at phone width (and can be closed), not at desktop width.
//   - OGP / Twitter / description / favicon tags are present.
// Exit code: 0 = all passed / 1 = a step failed or the page logged an error / 2 = could not start the browser.

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch } from './browser.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const verbose = argv.includes('--verbose');
const target = path.resolve(argv.find(a => !a.startsWith('--')) || path.join(HERE, '..', 'index.html'));
const BASE = pathToFileURL(target).href;
const urlOf = q => BASE + (q || '');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const T0 = Date.now();
const rows = [];
let browser = null, page = null, fatal = null;
const assert = (c, m) => { if (!c) throw new Error(m); };
const JP = '[\\u3040-\\u30ff\\u3400-\\u9fff\\uff01-\\uff60]';

async function open(q) {
  await page.goto(urlOf(q), { timeout: 30000 });
  await page.waitFor('!!(window.__ac && window.__ac.lab && window.__acApi && window.AC.i18n)', { timeout: 15000 });
}
/** visible text of the page (innerText) minus the "日本語" toggle, and the Japanese characters found in it */
const jpLeft = (sel) => page.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel || 'body')}); const txt = el.innerText.replace(/日本語/g, ''); const m = txt.match(new RegExp(${JSON.stringify(JP)} + '+', 'g')); return m ? m.slice(0, 8) : []; })()`);
/** real mouse click at the center of an element */
async function click(sel) {
  const p = await page.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y); return { x, y, hit: !!hit && (hit === el || el.contains(hit)) }; })()`);
  assert(p, 'no element ' + sel);
  assert(p.hit, 'element is covered: ' + sel);
  await page.mouse('click', p.x, p.y);
}
const state = () => page.eval(`(() => { const S = window.__ac, el = document.getElementById('compileStatus'); let s = 0; const P = S.lab.model.P; for (let i = 0; i < P.length; i++) s += P[i] * (1 + (i % 7)); return { lang: document.documentElement.lang, objective: S.objective, ok: el.classList.contains('ok'), status: el.textContent, code: document.getElementById('code').value, source: S.source, iter: S.lab.trainer.iter, psum: s, nP: P.length, learn: document.getElementById('btnLearn').textContent, stored: (() => { try { return localStorage.getItem('adjointCreatures.lang'); } catch (e) { return 'ERR'; } })() }; })()`);
const isBuild = (id, lang) => page.eval(`document.getElementById('code').value === window.AC.i18n.build(${JSON.stringify(id)}, ${JSON.stringify(lang)})`);
async function waitRebuilt(prevLab) {
  await page.waitFor(`window.__ac.lab !== window.__e2ePrevLab || document.getElementById('compileStatus').classList.contains('ng')`, { timeout: 5000 }).catch(() => {});
  await sleep(150);
}
let enLayout = null;
const layoutProbe = () => page.eval(`(() => { const d = document.documentElement, q = s => document.querySelector(s).getBoundingClientRect(); return { lang: d.lang, sw: d.scrollWidth, sh: d.scrollHeight, w: innerWidth, h: innerHeight, banner: getComputedStyle(document.getElementById('mobileBanner')).display, header: q('#top').height, stage: q('.stage-wrap').height, analysis: q('.analysis').height, right: q('#right').width, left: q('#left').width }; })()`);
const markLab = () =>page.eval('window.__e2ePrevLab = window.__ac.lab, true');
async function setCode(text) {
  await markLab();
  await page.eval(`(() => { const c = document.getElementById('code'); c.value = ${JSON.stringify(text)}; c.dispatchEvent(new Event('input')); return true; })()`);
  await sleep(700);
}

async function step(name, fn) {
  const t0 = Date.now();
  const e0 = page ? page.errors.length : 0;
  let ok = true, note = '';
  try { note = (await fn()) || ''; } catch (e) { ok = false; note = e.message; }
  if (page && page.errors.length > e0) { ok = false; note += ' | page errors: ' + page.errors.slice(e0).map(e => e.text).join(' / ').slice(0, 300); }
  if (ok && page) {
    const fin = await page.eval(`(() => { const S = window.__ac; if (!S || !S.live) return true; const a = S.live.a; for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false; return true; })()`).catch(() => true);
    if (!fin) { ok = false; note += ' | state is not finite'; }
  }
  rows.push({ name, ok, ms: Date.now() - t0, note });
  console.log(`${ok ? 'OK ' : 'NG '} ${String(Date.now() - t0).padStart(6)} ms  ${name}${note && (verbose || !ok) ? '  — ' + note : ''}`);
  return ok;
}

try {
  try { browser = await launch({ size: { width: 1400, height: 850 }, headless: true }); }
  catch (e) { console.error('cannot start the browser: ' + e.message); process.exit(2); }
  page = await browser.newPage(urlOf('?lang=en&fast'), { timeout: 30000 });
  await page.waitFor('!!(window.__ac && window.__ac.lab && window.__acApi && window.AC.i18n)', { timeout: 15000 });
  await page.eval(`(() => { try { localStorage.removeItem('adjointCreatures.lang'); localStorage.removeItem('adjointCreatures.quests.v1'); sessionStorage.clear(); } catch (e) {} return true; })()`);
  await open('?lang=en&fast');

  await step('meta: description / OGP / Twitter card / favicon', async () => {
    const m = await page.eval(`(() => { const q = s => { const e = document.querySelector(s); return e ? e.getAttribute('content') || e.getAttribute('href') : null; }; return { desc: q('meta[name="description"]'), type: q('meta[property="og:type"]'), title: q('meta[property="og:title"]'), d: q('meta[property="og:description"]'), img: q('meta[property="og:image"]'), card: q('meta[name="twitter:card"]'), timg: q('meta[name="twitter:image"]'), icon: q('link[rel="icon"]') }; })()`);
    assert(m.desc && m.desc.length > 60, 'description');
    assert(m.type === 'website' && m.title && m.d, 'og:type/title/description');
    assert(/assets\/ogp\.png$/.test(m.img) && /assets\/ogp\.png$/.test(m.timg), 'og:image / twitter:image → assets/ogp.png');
    assert(m.card === 'summary_large_image', 'twitter:card');
    assert(/^data:image\/svg\+xml/.test(m.icon || ''), 'inline SVG favicon');
    assert(fs.existsSync(path.join(path.dirname(target), 'assets', 'ogp.png')), 'assets/ogp.png exists');
    return 'ok';
  });

  await step('EN boot: English UI, English world program, no Japanese in visible text', async () => {
    const s = await state();
    assert(s.lang === 'en', 'html lang = ' + s.lang);
    assert(s.ok && s.status.startsWith('✓ Compiled'), 'compile status: ' + s.status.slice(0, 60));
    assert(await isBuild('go', 'en'), 'editor holds the English default program');
    assert(s.source === s.code, 'source = editor');
    assert(s.learn === '⏸ Pause learning', 'learn button: ' + s.learn);
    const title = await page.eval('document.title');
    assert(!new RegExp(JP).test(title), 'title is English: ' + title);
    const jp = await jpLeft();
    assert(jp.length === 0, 'Japanese left in visible text: ' + jp.join(' | '));
    const tog = await page.eval(`[...document.querySelectorAll('#langToggle button')].map(b => b.textContent + (b.classList.contains('active') ? '*' : '')).join(' ')`);
    assert(tog === 'EN* 日本語', 'toggle: ' + tog);
    return tog;
  });

  await step('EN layout at 1400×850: no extra page scroll, header on one row, mobile banner hidden', async () => {
    const r = enLayout = await layoutProbe();
    // The original (pre-i18n) page is already 2 px taller than 850 (#layout assumes a 58 px header; it is 60 px).
    // That is kept as is; English must not add anything on top of it.
    assert(r.sw <= r.w && r.sh <= r.h + 2, `page scrolls: ${r.sw}×${r.sh} in ${r.w}×${r.h}`);
    assert(r.banner === 'none', 'banner display = ' + r.banner);
    assert(r.header <= 60, 'header height ' + r.header);
    assert(r.right >= 380, 'editor column width ' + r.right);
    return JSON.stringify(r);
  });

  await step('EN learning: weights update and the creature moves; HUD / stats / verify / sliders are English', async () => {
    await page.waitFor('window.__ac.lab.trainer.iter > 150 && Math.abs(window.__ac.speed) > 0.3', { timeout: 20000 });
    await page.waitFor(`document.querySelectorAll('#verify > div').length >= 2`, { timeout: 8000 });
    const r = await page.eval(`(() => { const S = window.__ac; return { hud: document.getElementById('hud').textContent, stats: document.getElementById('stats').textContent, verify: document.getElementById('verify').textContent, vng: document.querySelectorAll('#verify .ng').length, sliders: [...document.querySelectorAll('#sliders label')].map(l => l.textContent), iter: S.lab.trainer.iter, speed: S.speed }; })()`);
    assert(r.hud.startsWith('Speed '), 'HUD: ' + r.hud.slice(0, 40));
    assert(r.stats.startsWith('Iterations'), 'stats: ' + r.stats.slice(0, 30));
    assert(r.verify.includes('Autodiff vs finite differences') && r.vng === 0, 'verify: ' + r.verify.slice(0, 80));
    assert(r.sliders.includes('Gravity') && r.sliders.length >= 12, 'slider labels: ' + r.sliders.join(','));
    const jp = await jpLeft();
    assert(jp.length === 0, 'Japanese left: ' + jp.join(' | '));
    return `iter ${r.iter}, speed ${r.speed.toFixed(2)} m/s`;
  });

  await step('EN goals: every goal chip (real clicks) loads its English program and compiles', async () => {
    const ids = await page.eval('window.AC.worlds.objectives.map(o => o.id)');
    const out = [];
    for (const id of ids) {
      await markLab();
      await click(`#objectives button[data-id="${id}"]`);
      await waitRebuilt();
      const s = await state();
      assert(s.objective === id && s.ok && s.status.startsWith('✓ Compiled'), `${id}: ${s.status.slice(0, 60)}`);
      assert(await isBuild(id, 'en'), id + ': editor is not the English program');
      const jp = await jpLeft();
      assert(jp.length === 0, id + ': Japanese left: ' + jp.join(' | '));
      out.push(await page.eval(`document.querySelector('#objectives button[data-id="${id}"]').textContent`));
    }
    await click('#objectives button[data-id="go"]');
    await sleep(300);
    return out.join(' / ');
  });

  await step('EN terrains + terrain learning chips', async () => {
    const ids = await page.eval('window.AC.worlds.terrains.map(o => o.id)');
    const out = [];
    for (const id of ids) {
      await click(`#terrains button[data-id="${id}"]`);
      await sleep(120);
      assert(await page.eval(`window.__ac.terrainKind === ${JSON.stringify(id)}`), 'terrain ' + id);
      out.push(await page.eval(`document.querySelector('#terrains button[data-id="${id}"]').textContent`));
    }
    await click('#terrainModes button[data-id="adv"]');
    await sleep(600);
    const hud = await page.eval(`document.getElementById('hud').textContent`);
    assert(/Terrain is learning too \(adversary/.test(hud), 'terrain HUD: ' + hud.slice(-120));
    await click('#terrainModes button[data-id="none"]');
    await click('#terrains button[data-id="flat"]');
    await sleep(200);
    return out.join(' / ');
  });

  await step('EN freeze & inspect (button, rewind, close)', async () => {
    await click('#btnInspect');
    await page.waitFor('!!window.__ac.inspect', { timeout: 3000 });
    await click('#insBack');
    await sleep(500);
    const r = await page.eval(`({ btn: document.getElementById('btnInspect').textContent, hud: document.getElementById('hud').textContent, lab: document.getElementById('insLabel').textContent })`);
    assert(r.btn === '▶ Resume time', 'inspect button: ' + r.btn);
    assert(r.hud.startsWith('Inspecting (time is frozen)') && r.lab.startsWith('t = +'), 'inspect HUD: ' + r.hud.slice(0, 50));
    const jp = await jpLeft();
    assert(jp.length === 0, 'Japanese left: ' + jp.join(' | '));
    await click('#insClose');
    await page.waitFor('!window.__ac.inspect', { timeout: 3000 });
    return r.lab;
  });

  await step('EN lab notebook list and program tabs', async () => {
    await click('#questBar');
    await sleep(150);
    const q = await page.eval(`({ n: document.querySelectorAll('#questList .q').length, bar: document.getElementById('questBar').textContent })`);
    assert(q.n === 10 && q.bar.includes('Lab notebook'), 'quests: ' + q.n + ' ' + q.bar);
    let jp = await jpLeft();
    assert(jp.length === 0, 'Japanese in the quest list: ' + jp.join(' | '));
    await click('#questBar');
    for (const tab of ['adj', 'wadj', 'js']) {
      await click(`.tab[data-tab="${tab}"]`);
      await sleep(120);
      jp = await jpLeft();
      assert(jp.length === 0, `Japanese in tab ${tab}: ` + jp.join(' | '));
    }
    await click('.tab[data-tab="src"]');
    return q.bar;
  });

  await step('EN compile errors are shown in English (and the stage keeps running)', async () => {
    const good = await page.eval('window.AC.i18n.build("go", "en")');
    const cases = [
      ['undeclared', good.replace('let cx = sx / N', 'let cx = sx / Nope'), /is not declared/],
      ['missing brace', good.replace(/\}\s*$/, ''), /Missing '\}'|Expected/],
      ['full-width', good.replace('const dt = 0.004', 'const dt = 0．004'), /Full-width/],
      ['var reassign', good.replace('sx += x[i]; sy += y[i]', 'sx = x[i]; sy += y[i]'), /var 'sx'/],
    ];
    const out = [];
    for (const [name, src, re] of cases) {
      await setCode(src);
      const r = await page.eval(`({ ng: document.getElementById('compileStatus').classList.contains('ng'), text: document.getElementById('compileStatus').textContent })`);
      assert(r.ng, name + ': not rejected');
      // the user's own full-width character may be quoted back ('．'); everything else must be English
      assert(!new RegExp(JP).test(r.text.replace(/'[^']'/g, '')), name + ': Japanese in the error: ' + r.text);
      assert(re.test(r.text), name + ': unexpected message: ' + r.text);
      out.push(r.text.split('\n')[0]);
    }
    await markLab();
    await click('#btnRevert');
    await waitRebuilt();
    const s = await state();
    assert(s.ok && (await isBuild('go', 'en')), 'restore default world');
    return out.join(' | ');
  });

  await step('toggle: untouched default program swaps language, brain and stage are kept', async () => {
    await sleep(300);
    const before = await state();
    await click('#langToggle button[data-lang="ja"]');
    await sleep(400);
    const s = await state();
    assert(s.lang === 'ja' && s.stored === 'ja', `lang ${s.lang}, stored ${s.stored}`);
    assert(await isBuild('go', 'ja'), 'editor should now hold the Japanese default program: ' + JSON.stringify({ before: { same: before.code === before.source, en: before.code === (await page.eval('window.AC.i18n.build("go", "en")')), obj: before.objective }, first: s.code.split('\n')[0], obj: s.objective }));
    assert(s.ok && s.status.startsWith('✓ コンパイル成功') && s.status.includes('（脳は引き継ぎ）'), 'status: ' + s.status.slice(0, 80));
    assert(s.learn === '⏸ 学習を止める', 'learn button ' + s.learn);
    assert(s.iter >= before.iter && s.nP === before.nP, 'trainer kept');
    const r = await page.eval(`({ sliders: [...document.querySelectorAll('#sliders label')].map(l => l.textContent), chip: document.querySelector('#objectives button[data-id="go"]').textContent, preset: document.querySelector('#presets button[data-id="galloper"]').textContent, title: document.title, hud: document.getElementById('hud').textContent })`);
    assert(r.sliders.includes('重力') && r.chip === '右へ進む' && r.preset === 'ギャロッパー', 'Japanese chips/sliders: ' + JSON.stringify(r).slice(0, 200));
    assert(r.hud.startsWith('速さ'), 'HUD ' + r.hud.slice(0, 20));
    await click('#langToggle button[data-lang="en"]');
    await sleep(400);
    const s2 = await state();
    assert(s2.lang === 'en' && s2.stored === 'en' && (await isBuild('go', 'en')) && s2.status.startsWith('✓ Compiled'), 'back to English');
    const jp = await jpLeft();
    assert(jp.length === 0, 'Japanese left after toggling back: ' + jp.join(' | '));
    return `iter ${before.iter} → ${s.iter} → ${s2.iter}`;
  });

  await step('toggle: a hand-edited program is never overwritten (only labels around it change)', async () => {
    const edited = (await page.eval('window.AC.i18n.build("go", "en")')).replace('const g = 9.8 ', 'const g = 9.6 ') + '\n// my note\n';
    await setCode(edited);
    let s = await state();
    assert(s.ok && s.code === edited && s.source === edited, 'edited program compiled');
    await click('#langToggle button[data-lang="ja"]');
    await sleep(400);
    s = await state();
    assert(s.lang === 'ja' && s.code === edited && s.source === edited, 'edited code was replaced by the toggle!');
    const lab = await page.eval(`[...document.querySelectorAll('#sliders label')].map(l => l.textContent)`);
    assert(lab.includes('重力'), 'known slider labels follow the language even in edited code');
    assert(s.status.startsWith('✓ コンパイル成功'), 'status redrawn in Japanese');
    await click('#langToggle button[data-lang="en"]');
    await sleep(400);
    s = await state();
    assert(s.lang === 'en' && s.code === edited, 'edited code kept after toggling back');
    // an edited program with a compile error keeps its (translated) error across the toggle
    await setCode(edited.replace('let cx = sx / N', 'let cx = sx / Nope'));
    await click('#langToggle button[data-lang="ja"]');
    await sleep(300);
    const ja = await page.eval(`document.getElementById('compileStatus').textContent`);
    assert(/'Nope' は宣言されていません/.test(ja), 'Japanese error after toggle: ' + ja);
    await click('#langToggle button[data-lang="en"]');
    await sleep(300);
    const en = await page.eval(`document.getElementById('compileStatus').textContent`);
    assert(/'Nope' is not declared/.test(en), 'English error after toggle: ' + en);
    await markLab();
    await click('#btnRevert');
    await waitRebuilt();
    return 'kept';
  });

  await step('toggle: minimal world follows the language when untouched', async () => {
    await markLab();
    await click('#btnMinimal');
    await waitRebuilt();
    assert(await page.eval(`document.getElementById('code').value === window.AC.i18n.minimal('en')`), 'English minimal world');
    await click('#langToggle button[data-lang="ja"]');
    await sleep(400);
    assert(await page.eval(`document.getElementById('code').value === window.AC.worlds.minimal`), 'Japanese minimal world');
    const note = await page.eval(`document.getElementById('objNote').textContent`);
    assert(note.startsWith('最小の世界'), 'note ' + note);
    await click('#langToggle button[data-lang="en"]');
    await sleep(400);
    assert(await page.eval(`document.getElementById('code').value === window.AC.i18n.minimal('en')`), 'back to English minimal world');
    await click('#objectives button[data-id="go"]');
    await sleep(400);
    return 'ok';
  });

  await step('language choice: saved value, ?lang= override, navigator.language fallback', async () => {
    await open('?fast');
    let s = await state();
    assert(s.lang === 'en', 'saved "en" restored: ' + s.lang);
    await page.eval(`localStorage.setItem('adjointCreatures.lang', 'ja'), true`);
    await open('?fast');
    s = await state();
    assert(s.lang === 'ja' && (await isBuild('go', 'ja')) && s.status.startsWith('✓ コンパイル成功'), 'saved "ja" restored');
    await open('?lang=en&fast');
    s = await state();
    assert(s.lang === 'en' && (await isBuild('go', 'en')), '?lang=en beats saved ja');
    assert(s.stored === 'ja', '?lang= does not overwrite the saved choice');
    await page.eval(`localStorage.removeItem('adjointCreatures.lang'), true`);
    await open('?fast');
    const r = await page.eval(`({ nav: navigator.language, lang: document.documentElement.lang, want: window.AC.i18n.detect({ navLang: navigator.language }) })`);
    assert(r.lang === r.want && r.want === (/^ja/i.test(r.nav) ? 'ja' : 'en'), JSON.stringify(r));
    return `navigator.language=${r.nav} → ${r.lang}`;
  });

  await step('mobile width (390×844): banner shown in the page language, closable', async () => {
    await page._send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await open('?lang=en&fast');
    let r = await page.eval(`(() => { const b = document.getElementById('mobileBanner'), rc = b.getBoundingClientRect(); return { d: getComputedStyle(b).display, h: rc.height, top: rc.top, text: b.innerText.trim(), sw: document.documentElement.scrollWidth, w: innerWidth }; })()`);
    assert(r.d === 'flex' && r.h > 20 && r.top <= 1, 'banner visible at top: ' + JSON.stringify(r));
    assert(/Desktop browser recommended/.test(r.text), 'English banner text: ' + r.text);
    assert(r.sw <= r.w + 1, `no horizontal overflow (${r.sw} > ${r.w})`);
    await click('#mobileBannerClose');
    await sleep(100);
    r = await page.eval(`getComputedStyle(document.getElementById('mobileBanner')).display`);
    assert(r === 'none', 'closed banner still visible');
    await open('?lang=ja&fast');
    r = await page.eval(`getComputedStyle(document.getElementById('mobileBanner')).display`);
    assert(r === 'none', 'closed banner stays closed in this tab');
    await page.eval(`sessionStorage.clear(), true`);
    await open('?lang=ja&fast');
    r = await page.eval(`document.getElementById('mobileBanner').innerText.trim()`);
    assert(r.startsWith('エディタと随伴の解剖'), 'Japanese banner: ' + r);
    await page._send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 850, deviceScaleFactor: 1, mobile: false });
    await open('?lang=ja&fast');
    r = await page.eval(`getComputedStyle(document.getElementById('mobileBanner')).display`);
    assert(r === 'none', 'banner must not show at desktop width');
    return 'ok';
  });

  await step('JA layout at 1400×850: same panel geometry as EN, no extra page scroll', async () => {
    const r = await layoutProbe();
    assert(r.lang === 'ja', 'lang ' + r.lang);
    assert(r.sw <= r.w && r.sh <= r.h + 2 && r.header <= 60, JSON.stringify(r));
    if (enLayout) for (const k of ['header', 'stage', 'analysis', 'right', 'left']) assert(Math.abs(r[k] - enLayout[k]) <= 1, `${k}: ja ${r[k]} vs en ${enLayout[k]}`);
    return JSON.stringify(r);
  });
} catch (e) {
  fatal = e;
  console.error('fatal: ' + (e && e.stack || e));
} finally {
  try { if (page) await page.eval(`(() => { try { localStorage.removeItem('adjointCreatures.lang'); localStorage.removeItem('adjointCreatures.quests.v1'); sessionStorage.clear(); } catch (e) {} return true; })()`); } catch {}
  if (browser) await browser.close().catch(() => {});
}
const ng = rows.filter(r => !r.ok).length;
console.log(`\n${rows.length - ng}/${rows.length} passed in ${((Date.now() - T0) / 1000).toFixed(1)} s${page ? `, page errors ${page.errors.length}` : ''}`);
if (page && page.errors.length) for (const e of page.errors.slice(0, 5)) console.log('  page error: ' + e.text);
console.log(ng || fatal || (page && page.errors.length) ? 'RESULT: FAIL' : 'RESULT: PASS');
process.exit(ng || fatal || (page && page.errors.length) ? 1 : 0);
