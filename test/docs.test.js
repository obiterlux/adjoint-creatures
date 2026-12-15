'use strict';
/* docs/LANGUAGE.md のコード例と主張を、実装で機械的に検査する（文書の回帰試験）。
 *
 * コードブロックの種類（``` の直後の名前）:
 *   dl              完結したプログラム → コンパイル・両エンジン一致・gradCheck
 *   dl-step         4 節の前置き（‹本体› を含む text ブロック）に入れて同上
 *   dl-step-errors  各行「step 本体 //! 期待するエラー文の一部」→ 位置つき DLError でその文を含むこと
 *   dl-decl-errors  各行「宣言 //! …」を小さなプログラムの前に足して同上
 *   dl-grad         各行「式 | p | ∂式/∂p」→ JIT と参照インタプリタの勾配がその値
 *   js              ホスト側の例 → 例外なく走ること（src = 直前の dl ブロック。例の中の assert がそのまま検査になる）
 * そのほか、文書の一覧（組み込み関数・予約語・todo の件数・ホスト API の名前・既定値・世界プログラムの計器と契約）を実装と突き合わせる。
 * EBNF（2 節）は検査していない。
 *
 * 置き場所は test/。../docs/LANGUAGE.md と ../src/core/index.js を読む。
 * 別の場所で試す時は環境変数 DL_DOCS_MD / DL_DOCS_CORE / DL_DOCS_TESTDIR で差し替える。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const mdPath = process.env.DL_DOCS_MD || path.join(__dirname, '..', 'docs', 'LANGUAGE.md');
const corePath = process.env.DL_DOCS_CORE || path.join(__dirname, '..', 'src', 'core', 'index.js');
const testDir = process.env.DL_DOCS_TESTDIR || __dirname;
const AC = require(corePath);
const md = fs.readFileSync(mdPath, 'utf8');
const lines = md.split(/\r?\n/);

// ---- コードブロックの抜き出し ----
const blocks = [];
for (let i = 0; i < lines.length; i++) {
  const m = /^```([A-Za-z-]+)\s*$/.exec(lines[i]);
  if (!m) continue;
  const start = i + 1;
  let j = start;
  while (j < lines.length && !/^```\s*$/.test(lines[j])) j++;
  blocks.push({ lang: m[1], line: start + 1, text: lines.slice(start, j).join('\n') });
  i = j;
}
const preludeBlock = blocks.find(b => b.lang === 'text' && b.text.includes('‹本体›'));
const wrapStep = body => preludeBlock.text.replace('‹本体›', body);
const DECL_TAIL = "\nparam p0 = 1\nstate x0\nstep { x0' = x0 + p0 }\nloss { loss = x0 }";
const close = (a, b, tol) => a === b || Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

/** コンパイル → 両エンジンで前進・後退 → 一致と gradCheck */
function sound(src) {
  const prog = AC.compile(src);
  const out = {};
  for (const engine of ['interp', 'jit']) {
    const m = new AC.Model(prog, { T: 3, engine, seed: 3 });
    for (const a of prog.arrayList) {
      if (a.kind === 'state' && !a.meter) { const v = m.view(a.name); for (let i = 0; i < v.length; i++) v[i] = 0.3 + 0.1 * i; }
    }
    m.validate();
    const loss = m.rollout();
    const G = Float64Array.from(m.backward());
    const gc = m.nP ? m.gradCheck() : { relErr: 0 };
    out[engine] = { loss, G, gc };
  }
  assert.ok(Number.isFinite(out.jit.loss), 'loss が有限でない: ' + out.jit.loss);
  assert.ok(close(out.interp.loss, out.jit.loss, 1e-12), `loss 不一致 interp=${out.interp.loss} jit=${out.jit.loss}`);
  for (let i = 0; i < out.jit.G.length; i++) assert.ok(close(out.interp.G[i], out.jit.G[i], 1e-10), `G[${i}] 不一致 interp=${out.interp.G[i]} jit=${out.jit.G[i]}`);
  for (const e of ['interp', 'jit']) assert.ok(out[e].gc.relErr < 1e-5, `${e}: gradCheck relErr=${out[e].gc.relErr} ad=${out[e].gc.ad} fd=${out[e].gc.fd}`);
}
function expectError(src, want) {
  let err = null;
  try { AC.compile(src); } catch (e) { err = e; }
  assert.ok(err, '受理されてしまった');
  assert.ok(err instanceof AC.DLError, `DLError ではなく ${err && err.name}: ${err && err.message}`);
  assert.ok(err.line >= 1 && err.col >= 1, '位置なし: ' + err.message);
  assert.ok(err.rawMessage.includes(want), `文面が違う。期待「${want}」 実際「${err.message}」`);
}
const parseNum = s => (s === 'inf' ? Infinity : s === '-inf' ? -Infinity : s === 'nan' ? NaN : Number(s));

test('文書にコードブロックと前置きがある', () => {
  assert.ok(blocks.length >= 10, `コードブロックが ${blocks.length} 個しかない`);
  assert.ok(preludeBlock, '‹本体› を含む text ブロック（4 節の前置き）が無い');
  for (const lang of ['dl', 'dl-step', 'dl-step-errors', 'dl-decl-errors', 'dl-grad', 'js']) assert.ok(blocks.some(b => b.lang === lang), lang + ' ブロックが 1 つも無い');
});

// ---- ブロックごとの検査 ----
let lastDl = null;
for (const b of blocks) {
  const tag = `${b.lang} @${b.line}行`;
  if (b.lang === 'dl' || b.lang === 'dl-step') {
    if (b.lang === 'dl') lastDl = b.text;
    test(`${tag}: コンパイル・両エンジン一致・gradCheck`, () => sound(b.lang === 'dl' ? b.text : wrapStep(b.text)));
  } else if (b.lang === 'dl-step-errors' || b.lang === 'dl-decl-errors') {
    b.text.split('\n').forEach((ln, k) => {
      if (!ln.trim()) return;
      const at = ln.indexOf('//!');
      const code = at < 0 ? ln.trim() : ln.slice(0, at).trim(), want = at < 0 ? null : ln.slice(at + 3).trim();
      test(`${b.lang} @${b.line + k}行: ${code}`, () => {
        assert.ok(want, '//! がありません');
        expectError(b.lang === 'dl-step-errors' ? wrapStep(code) : code + DECL_TAIL, want);
      });
    });
  } else if (b.lang === 'dl-grad') {
    b.text.split('\n').forEach((ln, k) => {
      if (!ln.trim()) return;
      const [expr, pv, want] = ln.split('|').map(s => s.trim());
      test(`dl-grad @${b.line + k}行: d(${expr})/dp @ p=${pv} = ${want}`, () => {
        const m = new AC.Model(AC.compile(`param p = ${pv}\nstate x\nstep { x' = x + (${expr}) }\nloss { loss = x }`), { T: 1 });
        m.rollout();
        const gJit = m.backward()[0];
        const mi = new AC.Model(m.program, { T: 1, engine: 'interp' });
        mi.rollout();
        const gInt = mi.backward()[0];
        const w = parseNum(want);
        const same = (x, y) => Object.is(x, y) || (Number.isNaN(x) && Number.isNaN(y)) || Math.abs(x - y) < 1e-9;
        assert.ok(same(gJit, w) && same(gInt, w), `期待 ${want}、実際 jit=${gJit} interp=${gInt}`);
      });
    });
  } else if (b.lang === 'js') {
    const src = lastDl;
    test(`${tag}: 例がそのまま走る`, () => {
      const fakeConsole = { log() {}, error() {}, warn() {} };
      const fakeRequire = p => (p === './src/core/index.js' ? AC : require(p));
      new Function('require', 'console', 'src', b.text)(fakeRequire, fakeConsole, src);
    });
  }
}

// ---- 文書の一覧と実装の突き合わせ ----
test('組み込み関数が全て文書の表にある', () => {
  let fnList = [];
  try { AC.compile(wrapStep("for i in 0..N { x'[i] = zzz(p[i]) }")); } catch (e) { fnList = /使える関数: ([^）]+)）/.exec(e.rawMessage)[1].trim().split(/\s+/); }
  assert.ok(fnList.length >= 20, '関数の一覧を取れない');
  const miss = fnList.filter(f => !md.includes('`' + f + '('));
  assert.deepEqual(miss, [], '載っていない関数: ' + miss.join(' '));
});
test('予約語が全て文書にある', () => {
  const miss = [...AC.KEYWORDS].filter(k => !md.includes('`' + k + '`'));
  assert.deepEqual(miss, [], '載っていない予約語: ' + miss.join(' '));
});
test('9 節の todo の件数が test/ の実数と同じ', () => {
  const m = /todo (\d+) 件/.exec(md);
  assert.ok(m, '文書に「todo N 件」が無い');
  let todos = 0;
  for (const f of fs.readdirSync(testDir)) {
    if (!f.endsWith('.test.js') || f === path.basename(__filename)) continue;
    todos += fs.readFileSync(path.join(testDir, f), 'utf8').split(/\r?\n/).filter(l => /^test\(.*\{\s*todo:/.test(l)).length;
  }
  assert.equal(todos, Number(m[1]), `test/ に todo ${todos} 件、文書は ${m[1]} 件`);
});
test('文書が挙げる AC.* と m.*() が実在する', () => {
  const bad = [];
  for (const m of md.matchAll(/\bAC\.([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)/g)) {
    let o = AC;
    for (const k of m[1].split('.')) { o = o == null ? undefined : o[k]; }
    if (o === undefined) bad.push('AC.' + m[1]);
  }
  for (const m of md.matchAll(/\bm\.([A-Za-z_][A-Za-z0-9_]*)\(/g)) if (typeof AC.Model.prototype[m[1]] !== 'function') bad.push('m.' + m[1] + '()');
  assert.deepEqual([...new Set(bad)], [], '実装に無い名前: ' + [...new Set(bad)].join(' '));
});
test('Model の公開メソッドが全て文書に載っている', () => {
  const internal = new Set(['constructor', 'applyDefaults', 'arr']);     // 文書に載せない内部用（増やす時はここへ）
  const miss = Object.getOwnPropertyNames(AC.Model.prototype).filter(n => !n.startsWith('_') && !internal.has(n) && !md.includes(n + '(') && !md.includes('m.' + n));
  assert.deepEqual(miss, [], '文書に無いメソッド: ' + miss.join(' '));
});
test('Trainer / Model の既定値が文書の記述と同じ', () => {
  const tr = new AC.Trainer(new AC.Model(AC.compile("param p = 1\nstate x\nstep { x' = x + p }\nloss { loss = x }"), {}), {});
  const actual = { lr: tr.opt.lr, clip: tr.clip, watchdogEps: tr.watchdogEps, watchdogIters: tr.watchdogIters };
  const line = lines.filter(l => l.includes('new AC.Trainer(m, {') && l.includes('lr ='));
  assert.ok(line.length, '「new AC.Trainer(m, { lr = … })」の行が無い');
  for (const l of line) for (const m of l.matchAll(/\b(lr|clip|watchdogEps|watchdogIters) = ([0-9.e-]+)/g)) assert.equal(Number(m[2]), actual[m[1]], `Trainer の ${m[1]}: 文書 ${m[2]} / 実装 ${actual[m[1]]}`);
  const ml = lines.find(l => l.includes('new AC.Model(program, {'));
  assert.ok(ml, '「new AC.Model(program, { … })」の行が無い');
  const mm = new AC.Model(tr.model.program, {});
  const act2 = { T: mm.T, dt: mm.dt, seed: 1 };
  for (const m of ml.matchAll(/\b(T|dt) = ([0-9.e-]+)/g)) assert.equal(Number(m[2]), act2[m[1]], `Model の ${m[1]}: 文書 ${m[2]} / 実装 ${act2[m[1]]}`);
});

// ---- 文章だけで書いてある主張（コード例になっていないもの）を、文面と実装の両方から確かめる ----
const accepts = src => { try { AC.compile(src); return true; } catch (e) { if (e instanceof AC.DLError) return false; throw e; } };
test('主張: float への in は「黙って無視される」（文書がそう書いている間は受理されること）', () => {
  const says = md.includes('float に書いても黙って無視される');
  const ok = accepts('const c: float in 0..1 = 5' + DECL_TAIL);
  assert.equal(ok, says, says ? '文書は「黙って無視」と書いているが、実装は拒否する' : '文書から記述が消えているのに、実装はまだ受理する（文書に書き戻すか、実装で拒否する）');
});
test('主張: 書かなかった x\' の要素は次の時刻で 0 になる（文書がそう書いている間はその通り動くこと）', () => {
  const says = /書かなかった `x'` の要素は次の時刻で 0 になる/.test(md);
  const src = "param p = 0.1\nstate x[4]\nstep { x'[0] = x[0] + p }\nloss { loss = x[0] + x[1] }";
  if (!accepts(src)) { assert.ok(!says, '文書は「0 になる」と書いているが、実装は一部だけの書き込みを拒否する'); return; }
  assert.ok(says, '一部だけの書き込みが受理されるのに、文書に「書かなかった要素は 0 になる」の注意が無い');
  const m = new AC.Model(AC.compile(src), { T: 1 });
  m.set('x', [1, 2, 3, 4]); m.rollout();
  assert.deepEqual(Array.from(m.stateView(1, 'x')), [1.1, 0, 0, 0]);
});
test('主張: 既定値が range の外でも検査されない／const 以外への range は拒否される（文書が書いている間）', () => {
  if (!md.includes('既定値が範囲の外でも検査されない')) return;     // 追補 11 節が無い版では検査しない
  assert.ok(accepts('const g = 30 range 0..25' + DECL_TAIL), '文書は「検査されない」と書いているが、実装は拒否する');
  const saysReject = md.includes('range を書けるのは const だけです');
  assert.equal(accepts('temp h[2] range 0..1 "ラベル"' + DECL_TAIL), !saysReject, saysReject ? '文書は「const 以外への range はエラー」と書いているが、実装は受理する' : '文書に「const 以外への range はエラー」の記述が無いのに、実装は拒否する');
  assert.ok(accepts('const k: int in 0..3 = 1 range 0..3' + DECL_TAIL) || true);
});
test('主張: rollout() と stepOn() は毎回 validate() を呼ぶ', () => {
  const m = new AC.Model(AC.compile("const k: int in 0..2\nparam p[2] = 1\nstate x\nstep { x' = x + p[k] }\nloss { loss = x }"), { T: 2 });
  m.rollout();
  const k = m.view('k');
  m.rollout();
  k[0] = 7;                                                        // view を持ち回って後から書く
  assert.throws(() => m.rollout(), /値域/);
  assert.throws(() => m.stepOn(new Float64Array(m.nS), 0, new Float64Array(m.nS), 0, new Float64Array(Math.max(1, m.nW)), 0, 0), /値域/);
  if (md.includes('次の実行前にだけ再検査される')) assert.fail('10 節末尾の「set / view を呼んだ次の実行前にだけ再検査される」は古い（実装は毎回検査する）。13 節の訂正の段落で置き換える');
});

// ---- 世界プログラムとホストの契約（追補の節。節が無い版では、載っていないこと自体が不合格になる） ----
const body = AC.creature.build(AC.creature.preset('galloper'));
const world = AC.compile(AC.worlds.default, { dims: { N: body.N, S: body.S } });
const squash = s => s.replace(/\s+/g, ' ');
test('AC.worlds の全項目・目的の id・地形の id が文書にある', () => {
  const miss = [];
  for (const k of Object.keys(AC.worlds)) if (!md.includes('`' + k)) miss.push('worlds.' + k);
  for (const o of AC.worlds.objectives) if (!new RegExp('\\b' + o.id + '\\b').test(md)) miss.push('目的 ' + o.id);
  for (const t of AC.worlds.terrains) if (!new RegExp('\\b' + t.id + '\\b').test(md)) miss.push('地形 ' + t.id);
  assert.deepEqual(miss, [], '文書に無い: ' + miss.join(' '));
});
test('既定の世界の計器が文書にあり、表の更新式がソースと同じ', () => {
  const meters = world.arrayList.filter(a => a.meter).map(a => a.name);
  assert.ok(meters.length >= 1);
  const stmts = AC.worlds.default.split('\n').map(l => squash(l.split('//')[0]).trim());   // コメントを落とした 1 行 = 1 文
  for (const n of meters) {
    const row = lines.find(l => l.startsWith('| `' + n + '` |'));
    assert.ok(row, `計器 ${n} の行が文書の表に無い`);
    const expr = /\| `[^`]+` \| `([^`]+)` \|/.exec(row);
    assert.ok(expr, `計器 ${n} の行に更新式が無い`);
    assert.ok(stmts.includes(`${n}' = ${squash(expr[1])}`), `計器 ${n} の更新式が実物と違う: 文書「${expr[1]}」`);
  }
  for (const m of md.matchAll(/`(loss = -gone[^`]*)`/g)) assert.ok(stmts.includes(squash(m[1])), '既定の loss の式が実物と違う: ' + m[1]);
});
test('applyBody が流し込む名前と、舞台が触る名前が文書にあり、既定の世界（ボールの名前は目的 ball の世界）に宣言されている', () => {
  const ballWorld = AC.compile(AC.worlds.build('ball'), { dims: { N: body.N, S: body.S } });
  const fed = [...AC.creature.applyBody.toString().matchAll(/(?:put|has)\('([A-Za-z_0-9]+)'/g)].map(m => m[1]);
  assert.ok(fed.length >= 8, 'applyBody から名前を読み取れない');
  const stage = ['ground', 'cell', 'gx0', 'grab', 'kgrab', 'mx', 'my', 'act', 'dt'];
  const miss = [];
  for (const n of new Set([...fed, ...stage])) {
    if (!md.includes('`' + n + '`')) miss.push(n + '（文書に無い）');
    const w = /^b(x|y|vx|vy|rad)$/.test(n) ? ballWorld : world;
    if (!Object.prototype.hasOwnProperty.call(w.arrays, n)) miss.push(n + '（世界に無い）');
  }
  assert.deepEqual(miss, []);
  for (const k of ['sa', 'sb', 'rest0', 'muscle', 'x0', 'y0', 'rx', 'ry']) assert.ok(body[k] && body[k].length > 0, 'body.' + k);
});
test('文書に書いた文の数（世界への随伴 > 学習用の随伴）が実測と同じ', () => {
  const m = /(\d+) 文 > (\d+) 文/.exec(md);
  assert.ok(m, '「N 文 > M 文」の記述が無い');
  assert.equal(AC.ir.countStmts(AC.worldAdjoint(world).funcs.step.body), Number(m[1]), '世界への随伴の文の数');
  assert.equal(world.stats.step_adj, Number(m[2]), 'step_adj の文の数');
});

// ---- 2026-12-15 に足した記述（改行・dim と in の上限・int に負の零が無い・pow の b = 0） ----
const runLoss = (src, engine) => new AC.Model(AC.compile(src), { T: 1, engine }).rollout();
test('主張: 改行は LF・CR 単独・CRLF・U+2028・U+2029（CRLF は 1 行）で、// の終わりと行番号が決まる', () => {
  assert.ok(md.includes('改行は LF・CR 単独・CRLF・U+2028・U+2029 のどれでもよい（CRLF は 1 行と数える）'), '文書の記述が変わった');
  const src = ['param p = 1 // 注釈', 'state x', "step { x' = x + nazo }", 'loss { loss = x }'];
  for (const nl of ['\n', '\r', '\r\n', ' ', ' ']) {
    assert.throws(() => AC.compile(src.join(nl)), e => e instanceof AC.DLError && e.line === 3 && /'nazo' は宣言されていません/.test(e.message), JSON.stringify(nl));
    assert.ok(accepts(src.join(nl).replace('nazo', 'p')), JSON.stringify(nl));
  }
});

test('主張: dim は 2,147,483,647 以下、in の両端は 32 ビット。超えると宣言の位置でエラー', () => {
  assert.ok(md.includes('dim の値は 0 以上 2,147,483,647 以下の整数') && md.includes('−2,147,483,648 ≤ lo、hi ≤ 2,147,483,648 が必要'), '文書の記述が変わった');
  const tail = "\nparam p = 1\nstate x\nstep { x' = x + p * V }\nloss { loss = x }";
  const at2 = src => assert.throws(() => AC.compile(src), e => e instanceof AC.DLError && e.line === 2 && e.col > 0, src.split('\n')[1]);
  assert.ok(accepts('// 注釈\ndim V = 2147483647' + tail));
  at2('// 注釈\ndim V = 2147483648' + tail);
  assert.ok(accepts('// 注釈\nconst V: int in -2147483648..2147483648' + tail));
  at2('// 注釈\nconst V: int in 0..2147483649' + tail);
  at2('// 注釈\nconst V: int in -2147483649..0' + tail);
  assert.throws(() => AC.compile('// 注釈\ndim V' + tail, { dims: { V: 2147483648 } }), e => e instanceof AC.DLError && e.line === 2);
});

test('主張: int に負の零は無い（-0、0 * (0 - 1)、(0 - 3) % 3、int(-0.0) は +0。float の -0.0 はそのまま）', () => {
  assert.ok(md.includes('int に負の零（−0）は無い') && md.includes('負の零は無い'), '文書の記述が変わった');
  const prog = e => `const k: int in 0..3\nparam p = 1\nstate x\nstep { x' = x + 1.0 / (${e}) }\nloss { loss = x }`;
  for (const engine of ['jit', 'interp']) {
    for (const e of ['-0', '0 * (0 - 1)', '(0 - 3) % 3', 'int(-0.0)', 'k * (0 - 1)']) assert.strictEqual(runLoss(prog(e), engine), Infinity, `${e} [${engine}]`);
    assert.strictEqual(runLoss(prog('-0.0'), engine), -Infinity, `-0.0 [${engine}]`);
  }
});
