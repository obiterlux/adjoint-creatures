'use strict';
/* 日英対応（src/ui/i18n.js）と実験ノートの判定（src/ui/quests.js）の検査。
 *   - 言語の決め方（?lang= > 保存値 > navigator.language、既定は en）
 *   - 辞書の日英の鍵・差し込み口 {名前}・実験ノート・プリセット・目的・地形の過不足
 *   - 英語の世界プログラム: コメントと "ラベル" 以外は日本語版と 1 文字も違わず、コンパイル結果・随伴・学習が完全に同じ
 *   - コンパイラのエラー文の英訳（負の fuzz と世界プログラムの変異で網羅的に）
 *   - 実験ノートの判定が英語の世界プログラムでも同じに働く */
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const AC = require(path.join(__dirname, '..', 'src', 'core', 'index.js'));
const I = require(path.join(__dirname, '..', 'src', 'ui', 'i18n.js'));
const Q = require(path.join(__dirname, '..', 'src', 'ui', 'quests.js'));
const F = require('./helpers/fuzz.js');

const JP = /[぀-ヿ㐀-鿿！-｠]/;
const withLang = (lang, fn) => { const prev = I.lang; I.lang = lang; try { return fn(); } finally { I.lang = prev; } };
const body = AC.creature.build(AC.creature.preset('galloper'));
const dims = { dims: { N: body.N, S: body.S } };
const sources = () => [{ id: 'minimal', ja: AC.worlds.minimal, en: I.minimal('en') }]
  .concat(AC.worlds.objectives.map(o => ({ id: o.id, ja: AC.worlds.build(o.id), en: I.build(o.id, 'en') })));
/** コメントと文字列を消した 1 行（∂L の文字列はエスケープなしの "…"） */
const codeOnly = line => { let out = ''; for (let i = 0; i < line.length; i++) { const c = line[i]; if (c === '"') { const j = line.indexOf('"', i + 1); out += '""'; i = j < 0 ? line.length : j; continue; } if (c === '/' && line[i + 1] === '/') break; out += c; } return out.replace(/\s+$/, ''); };

test('言語の決め方: ?lang= > 保存値 > navigator.language（ja で始まれば ja、それ以外は en）', () => {
  assert.strictEqual(I.detect({ search: '?lang=en', stored: 'ja', navLang: 'ja-JP' }), 'en');
  assert.strictEqual(I.detect({ search: '?fast&lang=ja', stored: 'en', navLang: 'en-US' }), 'ja');
  assert.strictEqual(I.detect({ search: '?lang=JA' }), 'ja');
  assert.strictEqual(I.detect({ search: '?lang=fr', stored: 'ja', navLang: 'en' }), 'ja', '知らない言語の指定は無視して保存値へ');
  assert.strictEqual(I.detect({ search: '?language=ja', navLang: 'en-GB' }), 'en', 'lang= の部分一致では決めない');
  assert.strictEqual(I.detect({ search: '?lang=english', navLang: 'ja' }), 'ja', 'lang=english は en ではない');
  assert.strictEqual(I.detect({ search: '', stored: 'en', navLang: 'ja-JP' }), 'en');
  assert.strictEqual(I.detect({ search: '', stored: 'xx', navLang: 'ja-JP' }), 'ja');
  assert.strictEqual(I.detect({ navLang: 'ja' }), 'ja');
  for (const nav of ['en-US', 'de-DE', 'zh-CN', 'ko', '', undefined, 'jax']) assert.strictEqual(I.detect({ navLang: nav }), 'en', String(nav));
  assert.strictEqual(I.detect(), 'en');
});

test('辞書: 日英で鍵と差し込み口 {名前} が揃い、英語に日本語が混ざらない', () => {
  const en = I.STRINGS.en, ja = I.STRINGS.ja;
  assert.deepStrictEqual(Object.keys(en).sort(), Object.keys(ja).sort());
  const holes = s => (String(s).match(/\{\w+\}/g) || []).sort().join(' ');
  for (const k of Object.keys(ja)) {
    assert.strictEqual(holes(en[k]), holes(ja[k]), `差し込み口が違う: ${k}`);
    if (k !== 'lang.title') assert.ok(!JP.test(en[k]), `英語に日本語: ${k} = ${en[k]}`);
  }
  assert.strictEqual(I.TIPS.en.length, I.TIPS.ja.length);
  for (const s of I.TIPS.en) assert.ok(!JP.test(s), s);
  const ids = Q.list.map(q => q.id);
  assert.deepStrictEqual(Object.keys(I.QUESTS.en), ids);
  assert.deepStrictEqual(Object.keys(I.QUESTS.ja), ids);
  for (const id of ids) for (const f of ['title', 'how']) {
    assert.ok(I.QUESTS.en[id][f] && !JP.test(I.QUESTS.en[id][f]), `実験 ${id}.${f}`);
    assert.ok(I.QUESTS.ja[id][f], `実験 ${id}.${f}（日本語）`);
  }
  assert.deepStrictEqual(Object.keys(I.PRESETS_EN).sort(), Object.keys(AC.creature.PRESETS).sort(), 'プリセットの英語');
  for (const p of Object.values(I.PRESETS_EN)) assert.ok(p.label && p.note && !JP.test(p.label + p.note));
  assert.deepStrictEqual(Object.keys(I.OBJECTIVES_EN).sort(), AC.worlds.objectives.map(o => o.id).sort(), '目的の英語');
  for (const o of Object.values(I.OBJECTIVES_EN)) assert.ok(o.label && o.note && o.head && !JP.test(o.label + o.note + o.head));
  assert.deepStrictEqual(Object.keys(I.TERRAINS_EN).sort(), AC.worlds.terrains.map(t => t.id).sort(), '地形の英語');
});

test('t(): 差し込み・言語の切り替え・日本語への後退・既存の日本語文言はそのまま', () => {
  withLang('en', () => {
    assert.strictEqual(I.t('toast.brain', { seed: 7 }), 'Brain re-initialized (seed 7)');
    assert.strictEqual(I.t('no.such.key'), 'no.such.key');
    assert.strictEqual(I.preset('galloper').label, 'Galloper');
    assert.strictEqual(I.objective('back').label, 'Move left');
    assert.strictEqual(I.terrain('slope'), 'Uphill');
    assert.strictEqual(I.quest('flip').title, 'Invert the goal with one character');
  });
  withLang('ja', () => {
    assert.strictEqual(I.t('toast.brain', { seed: 7 }), '脳を初期化しました（乱数の種 7）');
    assert.strictEqual(I.t('status.ok', { ms: '1.0', step: 1, stepAdj: 2, world: 3, loss: 4, lossAdj: 5, nP: 6, nS: 7, kept: '' }).slice(0, 9), '✓ コンパイル成功');
    // 日本語の名前・説明は、元データ（presets.js / worlds.js）の文をそのまま使う
    assert.strictEqual(I.preset('galloper').label, AC.creature.PRESETS.galloper.label);
    assert.strictEqual(I.objective('ball').note, AC.worlds.objectives.find(o => o.id === 'ball').note);
    assert.strictEqual(I.terrain('gaps'), '溝');
  });
});

test('英語の世界プログラム: 日本語が残らず、コメントと "ラベル" 以外は 1 文字も違わない（行番号も同じ）', () => {
  for (const s of sources()) {
    const a = s.ja.split('\n'), b = s.en.split('\n');
    assert.strictEqual(b.length, a.length, `${s.id}: 行数`);
    for (let i = 0; i < a.length; i++) {
      assert.ok(!JP.test(b[i]), `${s.id}: ${i + 1} 行目に日本語: ${b[i]}`);
      assert.strictEqual(codeOnly(b[i]), codeOnly(a[i]), `${s.id}: ${i + 1} 行目のコードが違う`);
    }
    assert.strictEqual(I.localizeSource(s.ja, 'ja'), s.ja, '日本語ではそのまま');
    // 実験ノート（flip）は loss ブロックの文字で判定するので、英語のコメントに -gone や "loss {" を書かない
    assert.strictEqual(s.en.split('loss {').length, s.ja.split('loss {').length, `${s.id}: "loss {" の数`);
    assert.strictEqual((s.en.match(/-\s*gone\b/g) || []).length, (s.ja.match(/-\s*gone\b/g) || []).length, `${s.id}: -gone の数`);
  }
});

test('英語の世界プログラム: コンパイル結果（文の数・随伴・世界への随伴・JIT）が日本語版と同一で、スライダー名は英語', () => {
  for (const s of sources()) {
    const pj = AC.compile(s.ja, dims), pe = AC.compile(s.en, dims);
    assert.deepStrictEqual(pe.stats, pj.stats, `${s.id}: stats`);
    for (const f of ['step', 'loss', 'step_adj', 'loss_adj']) assert.strictEqual(AC.print(pe.funcs[f]), AC.print(pj.funcs[f]), `${s.id}: ${f}`);
    new AC.Model(pe, { T: 2 }); new AC.Model(pj, { T: 2 });   // JIT はモデルを作る時に生成される
    for (const f of ['step', 'step_adj', 'loss', 'loss_adj']) assert.strictEqual(pe._jit[f].source, pj._jit[f].source, `${s.id}: JIT ${f}`);
    assert.strictEqual(AC.print(AC.worldAdjoint(pe).funcs.step), AC.print(AC.worldAdjoint(pj).funcs.step), `${s.id}: 世界への随伴`);
    const cj = pj.arrayList.filter(a => a.range), ce = pe.arrayList.filter(a => a.range);
    assert.deepStrictEqual(ce.map(a => [a.name, a.range]), cj.map(a => [a.name, a.range]));
    for (let k = 0; k < ce.length; k++) {
      assert.ok(ce[k].label && !JP.test(ce[k].label), `${s.id}: ${ce[k].name} のラベル ${ce[k].label}`);
      assert.strictEqual(withLang('en', () => I.sliderLabel(cj[k].label)), ce[k].label, 'スライダー欄の訳 = ソースの英語ラベル');
      assert.strictEqual(withLang('ja', () => I.sliderLabel(ce[k].label)), cj[k].label, '英語のラベルも日本語表示では日本語に');
    }
  }
});

test('英語の世界プログラム: 学習（前進・逆伝播・定数への勾配・Adam の 5 反復）がビット単位で日本語版と一致する', () => {
  for (const id of ['go', 'ball', 'morph']) {
    const run = src => {
      const m = new AC.Model(AC.compile(src, dims), { T: 60, seed: 4 });
      AC.creature.applyBody(m, body);
      const tr = new AC.Trainer(m, { lr: 0.02, clip: 1 });
      const losses = [];
      for (let k = 0; k < 5; k++) losses.push(tr.step().loss);
      m.rollout();
      return { losses, P: Array.from(m.P), G: Array.from(m.backward()), GC: Array.from(m.backwardWorld()) };
    };
    const a = run(AC.worlds.build(id)), b = run(I.build(id, 'en'));
    assert.deepStrictEqual(b.losses, a.losses, `${id}: loss`);
    assert.deepStrictEqual(b.P, a.P, `${id}: 重み`);
    assert.deepStrictEqual(b.G, a.G, `${id}: 勾配`);
    assert.deepStrictEqual(b.GC, a.GC, `${id}: 定数への勾配`);
  }
});

test('既定の世界の見分け: 日英どちらの既定ソースも「既定のまま」、1 文字でも変えたら既定ではない', () => {
  for (const o of AC.worlds.objectives) {
    assert.ok(I.isDefaultSource(AC.worlds.build(o.id), o.id) && I.isDefaultSource(I.build(o.id, 'en'), o.id), o.id);
    assert.deepStrictEqual(I.whichDefault(I.build(o.id, 'en'), 'go'), { kind: 'objective', id: o.id });
    assert.deepStrictEqual(I.whichDefault(AC.worlds.build(o.id)), { kind: 'objective', id: o.id });
    assert.ok(!I.isDefaultSource(I.build(o.id, 'en') + ' ', o.id));
  }
  // 「進む」と「省エネで進む」は loss の式が同じで weff の既定値だけが違う。目的の取り違えが無いこと
  assert.ok(!I.isDefaultSource(I.build('eco', 'en'), 'go') && !I.isDefaultSource(I.build('go', 'en'), 'eco'));
  assert.deepStrictEqual(I.whichDefault(I.minimal('en')), { kind: 'minimal' });
  assert.deepStrictEqual(I.whichDefault(AC.worlds.minimal, 'go'), { kind: 'minimal' });
  assert.strictEqual(I.whichDefault(I.build('go', 'en').replace('const g = 9.8', 'const g = 9.7')), null);
});

test('コンパイラのエラー文: 負の fuzz 1500 本と世界プログラムの変異 300 本で、英語表示に日本語が残らない', () => {
  const raw = new Map();
  const add = e => { if (e instanceof AC.DLError) raw.set(e.rawMessage, (raw.get(e.rawMessage) || 0) + 1); };
  for (let seed = 1; seed <= 1500; seed++) {
    const g = F.genProgram(seed), mu = F.mutate(AC, g.src, seed);
    try { AC.compile(mu.src, { dims: Object.assign({}, g.dims, mu.dims || {}) }); } catch (e) { add(e); }
  }
  const en = I.build('go', 'en');
  for (let seed = 1; seed <= 300; seed++) {
    const mu = F.mutate(AC, en, seed);
    try { AC.compile(mu.src, dims); } catch (e) { add(e); }
  }
  // 手書きの代表例（fuzz では出にくい物）
  const extra = [
    'param p = 1\nstate x\nstep { x\' = x + p ＋ 1 }\nloss { loss = x }',
    'param p = 1\nstate x\nstep { x\' = x + "a }\nloss { loss = x }',
    'param p = 1\nstate x\nstep { x\' = x + p }',
    'param p = 1\nstate x\nloss { loss = x }',
    'param p = 1\nstate x, y\nstep { x\' = x + p }\nloss { loss = x }',
    'param p = 1\nstate x\nstep { x\' = x + p }\nloss { var s = 0.0 }',
    'param p = 1\nstate x\nstep { x\' = foo(x) }\nloss { loss = x }',
    'param p = 1 range 0..1\nstate x\nstep { x\' = x + p }\nloss { loss = x }',
    'const c = 1 range 2..1\nparam p = 1\nstate x\nstep { x\' = x + p * c }\nloss { loss = x }',
    'dim N = 2\nparam p[N] = 1\nstate x[N]\nstep { for i in 0..N { x\'[i] = x[i] + p[i + 1] } }\nloss { loss = x[0] }',
    'param p = 1\nstate x\nstep { let a = 1.0 a += p x\' = x + a }\nloss { loss = x }',
    'param p = 1\nstate x\nstep { x\' = x + p /* }\nloss { loss = x }',
  ];
  for (const s of extra) { try { AC.compile(s); } catch (e) { add(e); } }
  // ホスト側（体）のエラー
  try { AC.creature.build({ nodes: [{ x: 0, y: 0 }], springs: [] }); } catch (e) { raw.set(e.message, 1); }
  assert.ok(raw.size >= 40, `集まったエラー文の種類が少ない: ${raw.size}`);
  const left = [];
  withLang('en', () => {
    for (const m of raw.keys()) {
      const t = I.dlError(m);
      if (JP.test(t.replace(/'[^']*'/g, ''))) left.push(m);   // 引用された利用者の字句（全角文字・"ラベル" など）は除く
    }
  });
  assert.deepStrictEqual(left, [], '英訳の無いエラー文');
  withLang('ja', () => { for (const m of raw.keys()) assert.strictEqual(I.dlError(m), m, '日本語ではそのまま'); });
});

test('コンパイラのエラー文: dl_parse.js / dl_compile.js / creature.js / model.js に書かれた全テンプレートに英訳がある', () => {
  const fs = require('node:fs');
  const files = ['dl_parse.js', 'dl_compile.js', 'creature.js', 'model.js'].map(f => fs.readFileSync(path.join(__dirname, '..', 'src', 'core', f), 'utf8'));
  const msgs = new Set();
  for (const src of files) {
    // fail(`…`) / fail('…') / new DLError(`…`) / new Error('…') の最初の引数（日本語を含む物だけ）
    const re = /(?:\bfail|new (?:AC\.)?DLError|new Error)\(\s*(`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g;
    let m;
    while ((m = re.exec(src))) {
      let s = m[1].slice(1, -1);
      if (!JP.test(s)) continue;
      // ${…} を見本の値で埋める: 条件式は最初の枝、what は配列の例、describe は字句の例、ほかは 1
      s = s.replace(/\$\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g, (all, e) => {
        const alt = /\?\s*'([^']*)'\s*:/.exec(e);
        if (alt) return alt[1];
        if (/^\s*what\s*$/.test(e)) return "配列 'a' ";
        if (/describe\(/.test(e)) return "'x'";
        return '1';
      });
      msgs.add(s.replace(/\\'/g, "'"));
    }
  }
  assert.ok(msgs.size >= 90, `テンプレートが少ない（抜き出しの失敗）: ${msgs.size}`);
  const left = withLang('en', () => [...msgs].filter(s => JP.test(I.dlError(s).replace(/'[^']*'/g, ''))));
  // 内部エラー（利用者には出ない）と、引用の中身だけが日本語の物は対象外
  const internal = s => /^(AD 内部エラー|JIT:|\[参照インタプリタ\]|未知のプリセット)/.test(s);
  assert.deepStrictEqual(left.filter(s => !internal(s)), [], '英訳の無いテンプレート');
});

test('実験ノートの判定: 英語の世界プログラムでも「目的の反転」「法則を足す」が日本語と同じに判定される', () => {
  const st = {};
  const flip = Q.list.find(q => q.id === 'flip'), law = Q.list.find(q => q.id === 'law');
  for (const lang of ['ja', 'en']) {
    const go = I.build('go', lang);
    const flipped = go.replace('loss = -gone', 'loss = gone');
    assert.notStrictEqual(flipped, go);
    AC.compile(flipped, dims);   // 反転した文もコンパイルできる
    const c = src => ({ objective: 'go', speed: -1.2, source: src });
    assert.strictEqual(flip.test(c(go), st), false, `${lang}: 既定のままでは達成しない`);
    assert.strictEqual(flip.test(c(flipped), st), true, `${lang}: -gone → gone で達成`);
    assert.strictEqual(flip.test(Object.assign(c(flipped), { speed: 0.5 }), st), false, `${lang}: 後ろへ進んでいなければ未達`);
    assert.strictEqual(flip.test(c(go.replace('const g = 9.8', 'const g = 9.7')), st), false, `${lang}: 別の所を書き換えただけでは未達`);
    // 法則を足す: 実験ノートのやり方どおりに 2 か所を書き換えた英語/日本語のソース
    const label = lang === 'en' ? 'Buoyancy' : '浮力';
    const withBuoy = go.replace(/(const weff[^\n]*\n)/, `$1const buoy = 0 range 0..15 "${label}"\n`).replace(/(let ay = [^\n]*)/, '$1 + buoy');
    assert.notStrictEqual(withBuoy.indexOf('+ buoy'), -1, 'let ay の式を書き換えられた');
    const prog = AC.compile(withBuoy, dims);
    const names = prog.arrayList.filter(a => a.kind === 'const' && a.range).map(a => a.name);
    assert.ok(names.includes('buoy'));
    assert.strictEqual(law.test({ sliderNames: names }), true, `${lang}: 新しいスライダーで達成`);
    assert.strictEqual(law.test({ sliderNames: AC.compile(go, dims).arrayList.filter(a => a.kind === 'const' && a.range).map(a => a.name) }), false, `${lang}: 既定のスライダーだけなら未達`);
    assert.strictEqual(withLang(lang, () => I.sliderLabel(prog.arrays.buoy.label)), label);
    // 「法則を足す」の文言どおりの宣言がコンパイルできること（英語版の文言を確認）
    assert.ok(I.QUESTS[lang].law.how.includes(`const buoy = 0 range 0..15 "${label}"`));
  }
});

test('実験ノートの判定: 観測値だけで決まり、言語に依存しない（10 件すべて）', () => {
  const L = Object.fromEntries(Q.list.map(q => [q.id, q]));
  const st = {};
  assert.ok(L.walk.test({ odo: 10 }) && !L.walk.test({ odo: 9.9 }));
  assert.ok(L.inspect.test({ inspect: { play: -1, t: 10, T: 200 } }) && !L.inspect.test({ inspect: { play: 1, t: 10, T: 200 } }) && !L.inspect.test({ inspect: null }));
  assert.ok(L.line.test({ hasMap: true, adjHit: 12, adjTab: true, adjHitShown: true }) && !L.line.test({ hasMap: true, adjHit: 12, adjTab: false, adjHitShown: true }));
  assert.ok(L.moon.test({ objective: 'jump', g: 2.5, height: 2.6, grab: false }) && !L.moon.test({ objective: 'jump', g: NaN, height: 3, grab: false }) && !L.moon.test({ objective: 'jump', g: 2, height: 3, grab: true }));
  assert.ok(L.body.test({ presetId: null, speed: -1.6, grab: false }) && !L.body.test({ presetId: 'dog', speed: 2, grab: false }));
  assert.ok(L.climb.test({ comY: 3.1, height: 0.5, grab: false }) && !L.climb.test({ comY: 3.1, height: 2, grab: false }));
  assert.ok(!L.ball.test({ ballX: 1, ballDrag: false }, st) && !L.ball.test({ ballX: 8.9, ballDrag: false }, st) && L.ball.test({ ballX: 9, ballDrag: false }, st));
  assert.ok(!L.ball.test({ ballX: 20, ballDrag: true }, st) && !L.ball.test({ ballX: 27, ballDrag: false }, st) && L.ball.test({ ballX: 28, ballDrag: false }, st), 'つかんで置き直すと数え直し');
  assert.ok(!L.ball.test({ ballX: null }, st) && st.from === null);
  assert.ok(L.adv.test({ worldMode: 'adv', speed: 0.6, terrainDev: 0.05 }) && !L.adv.test({ worldMode: 'help', speed: 0.6, terrainDev: 0.05 }));
  assert.ok(Q.builtinSliders().has('g') && Q.builtinSliders().has('bmass') && !Q.builtinSliders().has('buoy'));
});
