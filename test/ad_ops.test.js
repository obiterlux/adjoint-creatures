'use strict';
/* 演算子・関数ごとの導関数テスト。
 * 各ケースで (a) JIT と参照インタプリタの loss / 勾配 / 随伴が 1e-12 相対で一致、
 *           (b) param 勾配（Model.gradCheck）と初期状態随伴（adjStateView(0,…)）が有限差分と 1e-6 相対で一致、を確かめる。 */
const test = require('node:test');
const assert = require('node:assert');
const H = require('./helpers/adcheck.js');
const { AC } = H;

/** 1 つの式 EXPR を状態更新に埋め込む定型。式の中では x[i], y[i], p[i], q, c, i, time が使える。 */
function exprProgram(expr) {
  return `
dim N
const c = 0.37
param p[N] ~ 0.5
param q = 0.45
state x[N], y[N]
step {
  for i in 0..N {
    x'[i] = 0.8 * x[i] + 0.2 * (${expr})
    y'[i] = 0.9 * y[i] + 0.1 * x[i]
  }
}
loss {
  var s = 0.0
  for i in 0..N { s += x[i] * (i + 1) + 0.5 * y[i] * x[i] }
  loss = s
}
`;
}
const X0 = [0.31, -0.62, 0.93, 1.27];
const Y0 = [0.55, 0.21, -0.48, 0.77];
const P0 = [0.42, -0.83, 0.67, 1.11];

function runCase(spec, opts) {
  const r = H.fullCheck(spec, opts);
  assert.deepStrictEqual(r.problems, [], '\n' + spec.src);
  return r;
}
function exprCase(expr, opts) {
  return runCase({ src: exprProgram(expr), dims: { N: 4 }, T: 4, set: { x: X0, y: Y0, p: P0 } }, opts);
}

const EXPRS = {
  'add': 'x[i] + p[i]',
  'sub': 'x[i] - p[i] * q',
  'mul': 'x[i] * p[i] * y[i]',
  'mul same operand': 'x[i] * x[i] * p[i] * p[i]',
  'div (分子)': 'x[i] * p[i] / 1.7',
  'div (分母)': '1.3 / (2.0 + x[i] * p[i])',
  'div (両方)': '(x[i] + p[i]) / (2.5 + y[i] * q)',
  'div int/int は float': 'x[i] * (i + 1) / 3 + p[i] * (1 / 4)',
  'mod (左辺)': '(x[i] * 2.0 + p[i] + 7.13) % 0.9',
  'mod (負の左辺)': '(x[i] * 2.0 + p[i] - 7.13) % 0.9',
  'neg': '-x[i] * p[i] - (-q)',
  'sin': 'sin(x[i] * p[i] + q)',
  'cos': 'cos(x[i] * 1.5 + p[i])',
  'tanh': 'tanh(x[i] * p[i] - q)',
  'exp': 'exp(0.5 * x[i] * p[i])',
  'log': 'log(2.5 + x[i] * p[i])',
  'sqrt': 'sqrt(0.5 + x[i] * x[i] + p[i] * p[i])',
  'abs (+側 -側)': 'abs(x[i] * p[i] + y[i]) * q + abs(-3.0 + x[i]) * p[i] + abs(3.0 + x[i]) * p[i]',
  'sigmoid': 'sigmoid(2.0 * x[i] * p[i] + q)',
  'softplus (+)': 'softplus(1.5 + x[i] * p[i])',
  'softplus (-)': 'softplus(-1.5 + x[i] * p[i])',
  'softplus (大)': 'softplus(30.0 * x[i] + p[i]) * 0.01',
  'min': 'min(x[i] * p[i], y[i] + q)',
  'max': 'max(x[i] * p[i], y[i] + q)',
  'min/max 定数相手': 'min(x[i] * p[i], 0.1) + max(y[i] * q, -0.05)',
  'pow (底)': 'pow(2.5 + x[i] * p[i], 1.7)',
  'pow (指数)': 'pow(1.9, x[i] * p[i])',
  'pow (両方)': 'pow(2.5 + x[i], p[i] * q)',
  'pow (負の底・整数指数)': 'pow(-2.5 + 0.1 * x[i] * p[i], 2.0)',
  'atan2 (y)': 'atan2(x[i] * p[i], 1.5)',
  'atan2 (x)': 'atan2(0.7, 2.0 + x[i] * p[i])',
  'atan2 (第2・3象限)': 'atan2(x[i] + 2.2 * p[i], -3.0 + y[i] * q)',
  'hypot': 'hypot(x[i] * p[i], 0.5 + y[i] * q)',
  'clamp (内側/下/上)': 'clamp(x[i] * p[i] * 3.0, -0.4, 0.4) + clamp(y[i] + q, -5.0, 5.0)',
  'clamp (動く境界)': 'clamp(x[i], -abs(p[i]) * 0.5, abs(p[i]) * 0.5)',
  'sq': 'sq(x[i] * p[i] + q)',
  'relu': 'relu(x[i] * p[i]) + relu(-x[i] * p[i]) * 0.5',
  'select': 'select(x[i] > y[i], x[i] * p[i], y[i] * q)',
  '条件式': 'x[i] * p[i] > 0.05 ? sin(x[i]) * p[i] : cos(y[i]) * q',
  '条件式 (&& || !)': '(x[i] > 0.0 && p[i] > 0.0) || !(y[i] < 0.3) ? x[i] * p[i] : y[i] * q',
  '条件式 (int 条件, == !=)': '(i == 1 ? x[i] * p[i] : y[i] * q) + (i != 2 ? p[i] : x[i])',
  'floor (勾配 0)': 'floor(x[i] * 3.0) * p[i] + x[i] * q',
  'int/float 変換': 'float(int(x[i] * 2.0 + 5.0)) * p[i] + float(i) * x[i] * q',
  'pi と time': 'sin(pi * x[i] + 40.0 * time) * p[i] + time * q * x[i]',
  'float 定数': 'c * x[i] * p[i] + c * c * q',
  'int の % と abs/min/max': 'x[i] * ((i * 3) % 2 + abs(i - 2) + min(i, 2) + max(i, 1)) * p[i]',
  '同じ部分式の重複 (CSE)': 'sin(x[i] * p[i]) * sin(x[i] * p[i]) + (x[i] * p[i]) * (p[i] * x[i])',
  '定数畳み込み': '(2 * 3 + 1) * x[i] * p[i] + (1.5 - 0.5) * q - 0 * y[i] + 0.0 * x[i]',
  '負のゼロ・負の定数': '(-0.0) * x[i] + (-1.5) * p[i] * x[i] - (-2) * q',
};
for (const [name, expr] of Object.entries(EXPRS)) {
  test('式: ' + name, () => { exprCase(expr); });
}

test('式: mod の右辺が param（d(a % b)/db = -trunc(a/b)）', () => {
  exprCase('7.3 % (2.0 + 0.1 * p[i] * x[i])');
});

// ---- 構造 ----
const STRUCT = {
  '2 次元添字 (param) と var 累積・入れ子ループ': {
    src: `
dim N, M
param W[M, N] ~ 0.5
param V[N, M] ~ 0.5
param b[M] = 0.1
state x[N]
temp h[M]
step {
  for m in 0..M {
    var a = b[m]
    for i in 0..N { a += W[m, i] * x[i] }
    h[m] = tanh(a)
  }
  for i in 0..N {
    var a2 = 0.0
    for m in 0..M { a2 += V[i, m] * h[m] }
    x'[i] = 0.7 * x[i] + 0.3 * a2
  }
}
loss { var s = 0.0
  for i in 0..N { s += x[i] * x[i] }
  loss = s }`,
    dims: { N: 3, M: 4 }, set: { x: [0.3, -0.5, 0.8] },
  },
  '2 次元の state / temp': {
    src: `
dim N, M
param W[N, M] ~ 0.5
state g[N, M]
temp t[M, N]
step {
  for i in 0..N { for j in 0..M { t[j, i] = g[i, j] * W[i, j] + sin(g[i, (j + 1) % M]) } }
  for j in 0..M { for i in 0..N { g'[i, j] = 0.5 * g[i, j] + 0.5 * t[j, i] * t[(j + 1) % M, i] } }
}
loss { for i in 0..N { for j in 0..M { loss += g[i, j] * (i + 2 * j + 1) } } }`,
    dims: { N: 2, M: 3 }, set: { g: [0.3, -0.5, 0.8, 0.2, 0.9, -0.4] },
  },
  '外側の var を二重ループの内側で累積し、後段のループで読む': {
    src: `
dim N, M
param W[M, N] ~ 0.5
state x[N]
step {
  var tot = 0.5
  for m in 0..M { for i in 0..N { tot += W[m, i] * x[i] * x[i] } }
  tot += 0.25
  let mean = tot / (N * M)
  for i in 0..N { x'[i] = 0.9 * x[i] + 0.1 * sin(mean) * tot }
}
loss { var s = 0.0
  for i in 0..N { s += x[i] }
  loss = s * s }`,
    dims: { N: 3, M: 2 }, set: { x: [0.3, -0.5, 0.8] },
  },
  'var の -= と、初期値が能動な var': {
    src: `
dim N
param p[N] ~ 0.5
state x[N]
step {
  for i in 0..N {
    var a = x[i] * p[i]
    a -= sin(x[i])
    a += p[i]
    for j in 0..N { a -= 0.1 * x[j] * p[j] }
    x'[i] = 0.9 * x[i] + 0.1 * a
  }
}
loss { var s = 1.0
  for i in 0..N { s -= x[i] * x[i] }
  loss = s }`,
    dims: { N: 3 }, set: { x: [0.3, -0.5, 0.8] },
  },
  "x' の読み戻し": {
    src: `
dim N
param p[N] ~ 0.5
state x[N], y[N]
step {
  for i in 0..N { x'[i] = 0.8 * x[i] + 0.2 * sin(y[i] * p[i]) }
  for i in 0..N { y'[i] = 0.5 * y[i] + 0.5 * x'[i] * x'[(i + 1) % N] + 0.1 * x[i] }
}
loss { for i in 0..N { loss += y[i] * x[i] } }`,
    dims: { N: 3 }, set: { x: [0.3, -0.5, 0.8], y: [0.2, 0.9, -0.4] },
  },
  'loss += を複数箇所・loss が param を直接読む': {
    src: `
dim N
param p[N] ~ 0.5
param q = 0.3
state x[N]
step { for i in 0..N { x'[i] = 0.8 * x[i] + 0.2 * p[i] } }
loss {
  loss += q * q
  for i in 0..N { loss += x[i] * p[i] }
  for i in 0..N { loss -= 0.1 * x[i] * x[i] }
  loss += sin(q)
}`,
    dims: { N: 3 }, set: { x: [0.3, -0.5, 0.8] },
  },
  'loss ブロックの temp と入れ子': {
    src: `
dim N
param p[N] ~ 0.5
state x[N]
temp w[N]
step { for i in 0..N { x'[i] = 0.8 * x[i] + 0.2 * p[i] * x[(i + 1) % N] } }
loss {
  for i in 0..N { w[i] = x[i] * p[i] }
  var s = 0.0
  for i in 0..N { for j in 0..N { s += w[i] * w[j] * (i == j ? 2.0 : 0.5) } }
  loss = s
}`,
    dims: { N: 3 }, set: { x: [0.3, -0.5, 0.8] },
  },
  'gather / scatter (int 配列経由)': {
    src: `
dim N, S
const sa[S]: int in 0..N, sb[S]: int in 0..N
const k[S]
param m[S] ~ 0.5
state x[N], v[N]
temp f[N]
step {
  for s in 0..S {
    let i = sa[s]
    let j = sb[s]
    let d = x[j] - x[i]
    let fo = k[s] * (d - m[s]) + 0.3 * (v[j] - v[i])
    f[i] += fo
    f[j] -= fo
  }
  for i in 0..N {
    v'[i] = 0.9 * v[i] + 0.05 * f[i]
    x'[i] = x[i] + 0.05 * v[i]
  }
}
loss { for i in 0..N { loss += x[i] * x[i] + 0.5 * v[i] } }`,
    dims: { N: 4, S: 5 }, set: { x: [0.3, -0.5, 0.8, 0.1], v: [0.2, 0.9, -0.4, 0.0], sa: [0, 1, 2, 3, 0], sb: [1, 2, 3, 0, 0], k: [1, 2, 0.5, 1.5, 3] },
  },
  '同じ要素への scatter の重複 (sa == sb, 複数ばねが同じ点)': {
    src: `
dim N, S
const sa[S]: int in 0..N
param m[S] ~ 0.5
state x[N]
temp f[N]
step {
  for s in 0..S { f[sa[s]] += m[s] * x[sa[s]]
    f[sa[s]] += sin(x[sa[(s + 1) % S]]) }
  for i in 0..N { x'[i] = 0.5 * x[i] + 0.5 * tanh(f[i]) }
}
loss { for i in 0..N { loss += x[i] * (i + 1) } }`,
    dims: { N: 3, S: 5 }, set: { x: [0.3, -0.5, 0.8], sa: [2, 2, 0, 2, 0] },
  },
  'clamp した int 添字・int(...) 添字': {
    src: `
dim N
param p[N] ~ 0.5
state x[N]
step {
  for i in 0..N {
    let j = clamp(i + 1, 0, N - 1)
    let k = clamp(int(x[i] * 4.0), 0, N - 1)
    x'[i] = 0.6 * x[i] + 0.2 * x[j] * p[k] + 0.2 * p[min(i, 1)] * x[max(i - 1, 0)]
  }
}
loss { for i in 0..N { loss += x[i] * x[i] } }`,
    dims: { N: 4 }, set: { x: [0.33, 0.61, 0.87, 0.14] },
  },
  'スカラ state / temp と定数添字の = 書き込み': {
    src: `
dim N
param p[N] ~ 0.5
param q = 0.7
state e, x[N]
temp s, w[N]
step {
  var a = 0.0
  for i in 0..N { a += x[i] * p[i] }
  s = a * q
  w[0] = s * 2.0
  w[1] = sin(s)
  w[N - 1] = e
  for i in 0..N { x'[i] = 0.7 * x[i] + 0.1 * w[i] + 0.1 * s }
  e' = 0.9 * e + 0.1 * s + w[1]
}
loss { loss = e * e + x[1] * 0.5
  }`,
    dims: { N: 3 }, set: { x: [0.3, -0.5, 0.8], e: 0.4 },
  },
  "state への += と部分書き込み": {
    src: `
dim N
param p[N] ~ 0.5
state x[N], y[N]
step {
  for i in 0..N { x'[i] += 0.5 * x[i]
    x'[(i + 1) % N] += 0.3 * x[i] * p[i] }
  y'[0] = y[0] * p[0] + x[1]
}
loss { for i in 0..N { loss += x[i] * x[i] + y[i] } }`,
    dims: { N: 3 }, set: { x: [0.3, -0.5, 0.8], y: [0.2, 0.9, -0.4] },
  },
  '多段 temp と 3 重ループ': {
    src: `
dim N, M
param W[M, N] ~ 0.4
state x[N]
temp a[M], b[M], c[N]
step {
  for m in 0..M { for i in 0..N { a[m] += W[m, i] * x[i] } }
  for m in 0..M { b[m] = tanh(a[m]) + a[(m + 1) % M] }
  for i in 0..N { for m in 0..M { for l in 0..M { c[i] += W[m, i] * b[l] * a[m] * 0.2 } } }
  for i in 0..N { x'[i] = 0.5 * x[i] + 0.5 * sin(c[i]) }
}
loss { for i in 0..N { loss += x[i] } }`,
    dims: { N: 3, M: 2 }, set: { x: [0.3, -0.5, 0.8] },
  },
  'ループ変数に依存する範囲 (三角ループ)': {
    src: `
dim N
param p[N] ~ 0.5
state x[N]
temp c[N]
step {
  for i in 0..N { for j in 0..i + 1 { c[i] += x[j] * p[j] } }
  for i in 0..N { var a = 0.0
    for j in i..N { a += c[j] }
    x'[i] = 0.6 * x[i] + 0.2 * tanh(a) }
}
loss { for i in 0..N { loss += x[i] * (i + 1) } }`,
    dims: { N: 4 }, set: { x: [0.3, -0.5, 0.8, 0.2] },
  },
  '空のループ・大きさ 0 の配列': {
    src: `
dim N, Z
param p[N] ~ 0.5
param e[Z] ~ 1
state x[N]
step {
  var a = 0.3
  for z in 0..Z { a += e[z] }
  for i in 2..2 { a += x[i] }
  for i in 0..N { x'[i] = 0.8 * x[i] + a * p[i] }
}
loss { for i in 0..N { loss += x[i] * x[i] } }`,
    dims: { N: 3, Z: 0 }, set: { x: [0.3, -0.5, 0.8] },
  },
  '使われない値・勾配 0 の param': {
    src: `
dim N
param p[N] ~ 0.5
param dead[N] ~ 0.5
state x[N]
temp u[N]
step {
  for i in 0..N { let unused = sin(dead[i]) * x[i]
    u[i] = dead[i] * x[i]
    x'[i] = 0.8 * x[i] + 0.2 * p[i] }
}
loss { for i in 0..N { loss += x[i] * x[i] } }`,
    dims: { N: 3 }, set: { x: [0.3, -0.5, 0.8] },
  },
};
for (const [name, spec] of Object.entries(STRUCT)) {
  test('構造: ' + name, () => { runCase(Object.assign({ T: 4 }, spec)); });
}

test('要素ごと: param 勾配と初期状態随伴 adjStateView(0, name) を 1 要素ずつ有限差分と照合', () => {
  const spec = Object.assign({ T: 5 }, STRUCT['gather / scatter (int 配列経由)']);
  const { jit, interp } = H.makeModels(spec);
  for (const e of H.paramElemCheck(jit, 1e-6)) assert.ok(H.fdErr(e.ad, e.fd) < 1e-6 || Math.abs(e.ad - e.fd) < 1e-9, `param[${e.i}] ad=${e.ad} fd=${e.fd}`);
  for (const name of ['x', 'v']) {
    for (const e of H.stateElemCheck(jit, name, 1e-6)) assert.ok(H.fdErr(e.ad, e.fd) < 1e-6 || Math.abs(e.ad - e.fd) < 1e-9, `${name}[${e.i}] ad=${e.ad} fd=${e.fd}`);
    interp.rollout(); interp.backward();
    assert.ok(H.maxRel(jit.adjStateView(0, name), interp.adjStateView(0, name)) <= 1e-12);
  }
});

test('解析解: 線形漸化式 x\' = a x の随伴は a^T', () => {
  const src = `
param a = 0.9
state x
step { x' = a * x }
loss { loss = x }`;
  for (const engine of ['jit', 'interp']) {
    const m = new AC.Model(AC.compile(src, {}), { T: 7, engine });
    m.set('x', 2);
    const L = m.rollout();
    const G = m.backward();
    assert.ok(Math.abs(L - 2 * Math.pow(0.9, 7)) < 1e-14);
    assert.ok(Math.abs(G[0] - 2 * 7 * Math.pow(0.9, 6)) < 1e-13, 'dL/da');
    assert.ok(Math.abs(m.adjStateView(0, 'x')[0] - Math.pow(0.9, 7)) < 1e-14, 'dL/dx0');
    assert.ok(Math.abs(m.adjStateView(7, 'x')[0] - 1) < 1e-15, 'dL/dxT');
  }
});

test('折れ点での劣勾配の約束: abs(0), max(a,a), sqrt(0), hypot(0,0), atan2(0,0) が有限', () => {
  const src = `
param p = 0.0
state x
step { x' = x + abs(p) + max(p, 0.0) + min(p, p) + sqrt(p * p) + hypot(p, 0.0) + atan2(p, 0.0 * p) + relu(p) + clamp(p, 0.0, 0.0) }
loss { loss = x }`;
  for (const engine of ['jit', 'interp']) {
    const m = new AC.Model(AC.compile(src, {}), { T: 2, engine });
    m.set('x', 1);
    assert.ok(Number.isFinite(m.rollout()));
    const G = m.backward();
    assert.ok(Number.isFinite(G[0]), 'G=' + G[0]);
  }
});

test('既定の世界（歩く生きもの）: JIT と参照インタプリタの一致と勾配照合', () => {
  const body = AC.creature.build(AC.creature.preset(Object.keys(AC.creature.presets || {})[0] || 'galloper'));
  const mk = engine => AC.createLab({ body, T: 30, seed: 3, engine }).model;
  const a = mk('jit'), b = mk('interp');
  const la = a.rollout(), lb = b.rollout();
  const Ga = a.backward(), Gb = b.backward();
  assert.ok(H.relDiff(la, lb) <= 1e-12, `loss ${la} vs ${lb}`);
  assert.ok(H.maxRel(Ga, Gb) <= 1e-12, 'G');
  assert.ok(H.maxRel(a.aTR, b.aTR) <= 1e-12, 'aTR');
  const r = a.gradCheck({ eps: 1e-6 });
  assert.ok(r.relErr < 1e-4, JSON.stringify(r));
});
