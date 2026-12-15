'use strict';
/* ランダムプログラムによる自動微分と実行系のファジング（seed 固定・再現可能）。
 *  (a) JIT と参照インタプリタ: loss / 勾配 / 軌道 / 状態随伴 / temp 随伴 が 1e-12 相対で一致
 *      （参照インタプリタは境界・単一代入を動的検査するので、例外が出たらそれも失敗として拾う）
 *  (b) param 勾配（Model.gradCheck）と初期状態随伴（aTR[0]）を有限差分と照合
 *      滑らかな組: 刻み 2e-4 / 1e-4 の中心差分を Richardson 補外し、相対 1e-6 未満を要求
 *      非滑らかな組: 刻み 1e-5 / 1e-7 の差分が互いに合わない点（折れ点・不連続点の近く）を除外し、相対 2e-5 を要求
 * 再現: node -e "console.log(require('./test/helpers/fuzzgen.js').genProgram(SEED,{smooth:true}).src)"
 *       node -e "console.log(require('./test/helpers/fuzzgen2.js').genChain(SEED).src)" */
const test = require('node:test');
const assert = require('node:assert');
const H = require('./helpers/adcheck.js');
const { AC } = H;
const { genProgram } = require('./helpers/fuzzgen.js');
const { genChain } = require('./helpers/fuzzgen2.js');

const close = (a, b, tol, atol) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b)) + atol;

/** 有限差分の照合。戻り値 { problems, kink } */
function fdProblems(model, smooth) {
  const problems = [];
  let kink = false;
  const dirs = [
    ['param', 12345, (eps, seed) => model.gradCheck({ eps, seed })],
    ['param', 4242, (eps, seed) => model.gradCheck({ eps, seed })],
    ['state', 777, (eps, seed) => H.stateCheck(model, eps, seed)],
    ['state', 31, (eps, seed) => H.stateCheck(model, eps, seed)],
  ];
  for (const [what, seed, f] of dirs) {
    if (what === 'param' && model.nP === 0) continue;
    if (smooth) {
      const a = f(2e-4, seed), b = f(1e-4, seed);
      const fd = (4 * b.fd - a.fd) / 3;
      if (close(a.ad, fd, 1e-6, 1e-10)) continue;
      // 曲率の大きい組では刻み 1e-4 の打ち切り誤差が残る。刻みを詰めた差分のどれかが 1e-6 で合えば AD は正しい
      // （AD が本当に誤っていれば、どの刻みでも合わない）
      const c = f(1e-6, seed), d = f(1e-7, seed);
      if (close(a.ad, c.fd, 1e-6, 1e-10) || close(a.ad, d.fd, 1e-6, 1e-10)) continue;
      problems.push(`${what} seed=${seed} ad=${a.ad} fd(Richardson)=${fd} fd(1e-6)=${c.fd} fd(1e-7)=${d.fd}`);
    } else {
      const a = f(1e-5, seed), b = f(1e-7, seed);
      if (!close(a.fd, b.fd, 1e-4, 1e-6)) { kink = true; continue; }
      if (!close(a.ad, a.fd, 2e-5, 1e-8) && !close(b.ad, b.fd, 2e-5, 1e-8)) problems.push(`${what} seed=${seed} ad=${a.ad} fd(1e-5)=${a.fd} fd(1e-7)=${b.fd}`);
    }
  }
  return { problems, kink };
}

function campaign(gen, from, count, smooth) {
  const failures = [];
  let kinks = 0, ran = 0, bit = 0;
  for (let seed = from; seed < from + count; seed++) {
    const spec = gen(seed);
    const r = H.fullCheck(spec, { tol: Infinity, atol: Infinity, seeds: [] });   // 実行系どうしの突き合わせ + 動的検査
    ran++;
    if (r.bitIdentical) bit++;
    let problems = r.problems.slice();
    if (r.models && problems.length === 0) {
      const f = fdProblems(r.models.jit, smooth);
      if (f.kink) kinks++;
      problems = problems.concat(f.problems);
    }
    if (problems.length) failures.push({ seed, problems, src: spec.src });
  }
  return { failures, kinks, ran, bit };
}
const show = fs => fs.slice(0, 3).map(f => `seed=${f.seed}\n  ${f.problems.join('\n  ')}\n${f.src}`).join('\n----\n');

test('生成器は必須の構文要素を毎回含み、再現可能', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const { src } = genProgram(seed, { smooth: true });
    assert.match(src, /for m in 0\.\.M \{\n\s+var a = /, '入れ子ループと var');
    assert.match(src, /W\[m, i\]/, '2 次元 param');
    assert.match(src, /let i = ia\[s\]/, 'gather');
    assert.match(src, /f\[i\] \+= d/, 'scatter');
    assert.match(src, /g\[i\] = /, 'temp の多段受け渡し');
    assert.match(src, /tot \+= /, '外側 var');
    assert.match(src, /x'\[/, "x' の読み戻し");
  }
  assert.deepStrictEqual(genProgram(7, { smooth: true }), genProgram(7, { smooth: true }));
  assert.deepStrictEqual(genChain(7), genChain(7));
});

test('ファジング: 滑らかな演算だけのランダムプログラム 200 本（FD 相対 1e-6）', () => {
  const r = campaign(s => genProgram(s, { smooth: true }), 1, 200, true);
  assert.strictEqual(r.failures.length, 0, `${r.failures.length}/${r.ran} 本が不一致\n` + show(r.failures));
  assert.strictEqual(r.bit, r.ran, 'JIT と参照インタプリタはビット一致するはず');
});

test('ファジング: 非滑らかな演算 (abs/min/max/clamp/条件/%/floor) を混ぜたランダムプログラム 150 本', () => {
  const r = campaign(s => genProgram(s, { smooth: false }), 1001, 150, false);
  assert.strictEqual(r.failures.length, 0, `${r.failures.length}/${r.ran} 本が不一致\n` + show(r.failures));
  assert.ok(r.kinks < r.ran * 0.3, `折れ点として除外した組が多すぎる: ${r.kinks}/${r.ran}`);
  assert.strictEqual(r.bit, r.ran, 'JIT と参照インタプリタはビット一致するはず');
});

test('ファジング: 文の並びも乱数の自由形プログラム 250 本（FD 相対 1e-6）', () => {
  const r = campaign(genChain, 1, 250, true);
  assert.strictEqual(r.failures.length, 0, `${r.failures.length}/${r.ran} 本が不一致\n` + show(r.failures));
  assert.strictEqual(r.bit, r.ran, 'JIT と参照インタプリタはビット一致するはず');
});

// ---- 探索で見つかった不具合の最小再現（直るまで todo。直ったら todo を外す） ----
const mk = (src, opts, set, engine) => {
  const m = new AC.Model(AC.compile(src, { dims: (opts && opts.dims) || {} }), { T: (opts && opts.T) || 2, engine: engine || 'jit' });
  for (const k of Object.keys(set || {})) m.set(k, set[k]);
  return m.validate();
};

test('不具合: 条件式で守った特異点（選ばれない枝の 0/0）で勾配が NaN になる', () => {
  const src = `
param p = 0.5
state x, y
step {
  let len = abs(y)
  let u = len > 0.0 ? x / len : 0.0
  x' = x * p + u
  y' = y
}
loss { loss = x }`;
  const m = mk(src, { T: 2 }, { x: 0.7, y: 0.0 });
  assert.strictEqual(m.rollout(), 0.7 * 0.25);
  const G = m.backward();
  assert.ok(Math.abs(G[0] - 0.7) < 1e-12, 'dL/dp = 2·x·p = 0.7 のはずが ' + G[0]);
  assert.ok(Number.isFinite(m.adjStateView(0, 'x')[0]));
});

test('不具合: log を条件式で守っても勾配が NaN', () => {
  const src = `
param p = 0.0
state x
step { x' = x + (p > 0.0 ? log(p) : 2.0 * p) }
loss { loss = x }`;
  const m = mk(src, { T: 1 }, { x: 0.7 });
  m.rollout();
  assert.strictEqual(m.backward()[0], 2);
});

test('不具合: 区間解析は通るのに添字が NaN になり、参照インタプリタの境界検査が発火する（JIT は黙って NaN）', () => {
  const src = `
dim N
state x[N]
step { for i in 0..N { x'[i] = x[max(int(1.0 / x[i]), 0) % N] } }
loss { loss = x[0] + x[1] + x[2] }`;
  const set = { x: [0, 1, 2] };   // 1/0 = +Infinity → int → Infinity % N = NaN
  const a = mk(src, { dims: { N: 3 }, T: 1 }, set, 'interp');
  assert.doesNotThrow(() => a.rollout());
  const b = mk(src, { dims: { N: 3 }, T: 1 }, set, 'jit');
  assert.ok(Number.isFinite(b.rollout()));
});

test('不具合: mod の右辺に関する導関数が 0 扱い', () => {
  const src = `
param p = 2.0
state x
step { x' = x + 7.3 % p }
loss { loss = x }`;
  const m = mk(src, { T: 1 }, { x: 0 });
  assert.ok(Math.abs(m.rollout() - 1.3) < 1e-12);
  assert.ok(Math.abs(m.backward()[0] - (-3)) < 1e-12, 'd(7.3 % p)/dp = -3 のはずが ' + m.G[0]);
});

test('不具合: loss ブロックで step の temp を読むと、エラーにならず黙って 0 が読まれる', () => {
  const src = `
param p = 0.5
state x
temp t
step { t = x * p
  x' = t }
loss { loss = x + t }`;
  assert.throws(() => AC.compile(src, {}), AC.DLError);
});

// ---- 生成器が作らない形の補完（手書き）----
const EXTRA = {
  'int 定数のループ範囲・ずらした添字・loss 内の time・dt 定数': {
    src: `
dim N
const dt = 0.01
const n: int in 0..N + 1
const lo: int in 0..2
param p[N] ~ 0.5
state x[N]
temp c[N]
step {
  for i in lo..n { c[i] += x[i] * p[i] + time }
  for i in 1..N { c[i - 1] += x[i] * x[i - 1] }
  for i in 0..N { x'[i] = 0.7 * x[i] + 0.3 * sin(c[i]) }
}
loss { for i in 0..N { loss += x[i] * (1.0 + time) } }`,
    dims: { N: 4 }, T: 3, set: { x: [0.3, -0.5, 0.8, 0.2], n: 3, lo: 1 },
  },
  'ループ内 var を 2 重内側で累積し、後続の 2 重ループで読む': {
    src: `
dim N
param p[N] ~ 0.5
state x[N]
temp c[N]
step {
  for i in 0..N {
    var a = p[i]
    for j in 0..N { for k in 0..N { a += x[j] * x[k] * 0.1 } }
    let b = sin(a)
    for j in 0..N { for k in 0..N { c[k] += a * b * p[j] * x[k] * 0.1 } }
  }
  for i in 0..N { x'[i] = 0.7 * x[i] + 0.3 * tanh(c[i]) }
}
loss { for i in 0..N { loss += x[i] * x[i] } }`,
    dims: { N: 3 }, T: 3, set: { x: [0.3, -0.5, 0.8] },
  },
  'T=1・形 [1, N]・同じ値の多重使用': {
    src: `
dim N
param W[1, N] ~ 0.5
state x[N]
step {
  let a = W[0, 0] * x[0]
  let b = a * a + a
  for i in 0..N { x'[i] = b * W[0, i] + a * x[i] + b * b }
}
loss { loss = x[0] * x[1] + x[2] }`,
    dims: { N: 3 }, T: 1, set: { x: [0.3, -0.5, 0.8] },
  },
};
for (const [name, spec] of Object.entries(EXTRA)) {
  test('補完: ' + name, () => {
    const r = H.fullCheck(spec);
    assert.deepStrictEqual(r.problems, []);
    assert.ok(r.bitIdentical);
  });
}
