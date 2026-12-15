/* ∂L の「規律検査の健全性」への攻撃テスト
 *
 * (A) 自動微分の前提（'=' の単射性・配列の単相性・var の読み書き順・添字の範囲）を壊す
 *     プログラムは、必ずコンパイル時に DLError で拒否されること。
 * (B) 受理されたきわどいプログラムは、参照インタプリタ（動的検査つき）と JIT の結果が一致し、
 *     勾配が有限差分と合うこと。
 * (C) 見つかった健全性の穴は test(..., { todo: 'bug: …' }, …) として残す。
 * (D) 「正しいのに拒否される」代表例は todo（不当な拒否）として残す。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const AC = require(path.join(__dirname, '..', 'src', 'core', 'index.js'));

function rejects(src, re, opts) {
  let err = null;
  try { AC.compile(src, opts || {}); } catch (e) { err = e; }
  assert.ok(err, `受理されてしまった（健全性の穴の疑い）:\n${src}`);
  assert.ok(err instanceof AC.DLError, `DLError ではなく ${err.name}: ${err.message}\n${src}`);
  assert.ok(err.line >= 1 && err.col >= 1, `位置なし: ${err.message}`);
  if (re) assert.match(err.rawMessage, re, src);
  return err;
}

/** 両エンジンで前進・後退・勾配検査を行う */
function runBoth(src, o) {
  o = o || {};
  const prog = AC.compile(src, { dims: o.dims || {} });
  const out = { prog };
  for (const engine of ['interp', 'jit']) {
    const m = new AC.Model(prog, { T: o.T || 3, engine, seed: o.seed === undefined ? 3 : o.seed });
    if (o.setup) o.setup(m);
    if (!o.noValidate) m.validate();
    const loss = m.rollout();
    const G = Float64Array.from(m.backward());
    const gc = m.nP ? m.gradCheck({ eps: o.eps || 1e-6 }) : { relErr: 0, ad: 0, fd: 0 };
    out[engine] = { loss, G, gc, model: m };
  }
  return out;
}
const close = (a, b, tol) => a === b || Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
/** 受理 → 両エンジン一致 → gradCheck。r を返す */
function sound(src, o) {
  o = o || {};
  const r = runBoth(src, o);
  assert.ok(Number.isFinite(r.interp.loss), `loss が有限でない: ${r.interp.loss}\n${src}`);
  assert.ok(close(r.interp.loss, r.jit.loss, 1e-12), `loss 不一致 interp=${r.interp.loss} jit=${r.jit.loss}\n${src}`);
  assert.strictEqual(r.interp.G.length, r.jit.G.length);
  for (let i = 0; i < r.jit.G.length; i++) {
    assert.ok(close(r.interp.G[i], r.jit.G[i], 1e-10), `G[${i}] 不一致 interp=${r.interp.G[i]} jit=${r.jit.G[i]}\n${src}`);
  }
  for (const e of ['interp', 'jit']) {
    assert.ok(r[e].gc.relErr < (o.tol || 1e-5), `${e}: gradCheck 不一致 ad=${r[e].gc.ad} fd=${r[e].gc.fd} rel=${r[e].gc.relErr}\n${src}`);
  }
  return r;
}

const H = 'dim N = 4\nparam p[N] ~ 0.5\nstate x[N]\ntemp f[N]\n';
const L = '\nloss { var s = 0  for i in 0..N { s += x[i] * (i + 1) }  loss = s }';
const S = body => H + `step { ${body} }` + L;
const H2 = 'dim N = 3, M = 2\nparam p[N, M] ~ 0.5\nstate m[N, M]\ntemp g[N, M]\n';
const L2 = '\nloss { var s = 0  for i in 0..N { for j in 0..M { s += m[i, j] * (i + 2 * j + 1) } }  loss = s }';
const S2 = body => H2 + `step { ${body} }` + L2;

// ───────────────────────── (A) 拒否されるべき攻撃 ─────────────────────────

test("'=' の単射性: すり抜けの試みは全て拒否される", () => {
  const INJ = /'='|1 つの文|2 回|混在/;
  rejects(S("for i in 0..N { x'[0] = p[i] }"), INJ);
  rejects(S("for i in 0..N { for j in 0..N { x'[i] = p[j] } }"), INJ);
  rejects(S("for i in 0..N { for j in 0..N { x'[j] = p[i] } }"), INJ);
  rejects(S("for i in 0..N { for j in 0..1 { x'[i] = p[j] } }"), INJ);
  rejects(S("for i in 0..N { x'[i] = p[i] } for i in 0..N { x'[i] = p[i] }"), INJ);
  rejects(S("for i in 0..2 { x'[i] = p[i] } for i in 2..N { x'[i] = p[i] }"), INJ);
  rejects(S("x'[0] = p[0]  x'[0] = p[1]"), INJ);
  rejects(S("x'[0] = p[0]  x'[1 - 1] = p[1]"), INJ);
  rejects(S("x'[0] = p[0]  x'[-0] = p[1]"), INJ);
  rejects(S("x'[1] = p[0]  x'[N - 3] = p[1]"), INJ);
  rejects(S("x'[0] = p[0]  for i in 0..N { x'[i] = p[i] }"), INJ);
  rejects(S("for i in 0..N { x'[i] = p[i] }  x'[0] = p[0]"), INJ);
  rejects(S("for i in 1..N { x'[i] = p[i] }  x'[0] = p[0]"), INJ);
  rejects(S("for i in 0..N { x'[i] = p[i] }  x'[0] += p[0]"), INJ);
  rejects(S("x'[0] += p[0]  for i in 0..N { x'[i] = p[i] }"), INJ);
  rejects(S("for i in 0..N { x'[i] = p[i]  x'[i] = p[0] }"), INJ);
  // 添字がループ変数そのものでない（値としては単射でも構文で保証できない形）
  rejects(S("for i in 0..N { x'[min(i, 2)] = p[i] }"), INJ);
  rejects(S("for i in 0..N { x'[i % 2] = p[i] }"), INJ);
  rejects(S("for i in 0..N { x'[i / 2 > 0.5 ? 1 : 0] = p[i] }"), INJ);
  rejects(S("for i in 0..N { x'[clamp(i, 0, 1)] = p[i] }"), INJ);
  rejects(S("for i in 0..N { let k = i % 2  x'[k] = p[i] }"), INJ);
  rejects(S("for i in 0..N { let k = 0  x'[k] = p[i] }"), INJ);
  rejects(S("for i in 0..N { for j in i..i + 1 { x'[j] = p[i] } }"), INJ);
  rejects(S("for i in 0..N { for j in 0..N { let k = j  x'[k] = p[i] } }"), INJ);
  // スカラ（0 次元）をループの中で '='
  rejects('param p[3] ~ 1\nstate s\nstep { for i in 0..3 { s\' = p[i] } }\nloss { loss = s }', INJ);
  rejects('param p[3] ~ 1\nstate s\ntemp t\nstep { for i in 0..3 { t = p[i] }  s\' = t }\nloss { loss = s }', INJ);
  rejects('param p[3] ~ 1\nstate s\nstep { s\' = p[0]  s\' = p[1] }\nloss { loss = s }', INJ);
  rejects('param p[3] ~ 1\nstate s\nstep { s\' = p[0] }\nloss { loss = s  loss = 2 * s }', INJ);
  rejects('param p[3] ~ 1\nstate s\nstep { s\' = p[0] }\nloss { for i in 0..3 { loss = s * p[i] } }', INJ);
  rejects('param p[3] ~ 1\nstate s\nstep { s\' = p[0] }\nloss { loss = s  loss += 1 }', INJ);
});

test("'=' の単射性: 2 次元配列（同じ変数 2 回・境界ぎりぎり・片方だけ）", () => {
  const INJ = /'='|1 つの文|2 回|混在/;
  rejects(S2("for i in 0..M { for j in 0..M { m'[i, i] = p[i, j] } }"), INJ);
  rejects(S2("for i in 0..M { for j in 0..M { m'[j, j] = p[i, j] } }"), INJ);
  rejects(S2("for i in 0..M { m'[i, i] = p[i, i] }"), INJ);
  // 定数の列への '=' は、書く要素が重ならないと分かるので受理される（別の列を別の文で書ける）
  sound(S2("for i in 0..N { m'[i, 0] = p[i, 0] }  for i in 0..N { m'[i, 1] = 2 * p[i, 1] }"));
  rejects(S2("for i in 0..N { m'[i, 0] = p[i, 0] }  for i in 0..N { m'[i, 0] = 2 * p[i, 1] }"), INJ);
  rejects(S2("for i in 0..N { m'[i, 0] = p[i, 0] }  for i in 0..N { for j in 0..M { m'[i, j] = p[i, j] } }"), INJ);
  rejects(S2("for i in 0..N { for j in 0..M { for k in 0..2 { m'[i, j] = p[i, j] } } }"), INJ);
  rejects(S2("for i in 0..N { for j in 0..M { m'[i, 0] = p[i, j] } }"), INJ);
  rejects(S2("m'[0, 1] = 1  m'[0, 1] = 2"), INJ);
  rejects(S2("m'[1, 0] = 1  m'[1, 1 - 1] = 2"), INJ);
  // 列の添字が境界を越えると別の行の要素に化ける（m[0,2] は m[1,0] と同じ場所）→ 添字検査で拒否
  rejects(S2("m'[0, 2] = 1  m'[1, 0] = 2"), /範囲外/);
  rejects(S2("m'[0, M] = 1"), /範囲外/);
  rejects(S2("m'[N, 0] = 1"), /範囲外/);
  rejects(S2("for i in 0..N { for j in 0..M { m'[j, i] = p[i, j] } }"), /範囲外/);
  rejects(S2("for i in 0..N { for j in 0..M + 1 { m'[i, j] = 1 } }"), /範囲外/);
  rejects(S2("for i in 0..N { for j in 0..M { m'[i, j] = p[i, j + 1] } }"), /範囲外/);
  rejects(S2("for i in 0..N { for j in 0..M { m'[i, j] = p[j, i] } }"), /範囲外/);
  rejects(S2("for i in 0..N * M { m'[i] = 1 }"), /次元/);
  rejects(S2("for i in 0..N { for j in 0..M { m'[i, j] = m[i] } }"), /次元/);
});

test('単相規律: 読み書きの混在は入れ子の深さ・別名・条件式を問わず拒否される', () => {
  const MONO = /同じ文|読み出した後|単相|書く前/;
  rejects(S("for i in 0..N { f[i] = p[i]  x'[i] = f[i] }"), MONO);
  rejects(S("for i in 0..N { f[i] += p[i]  x'[i] = f[0] }"), MONO);
  rejects(S("for i in 0..N { x'[i] = f[i] }  for i in 0..N { f[i] += p[i] }"), MONO);
  rejects(S("let a = f[0]  f[1] += a  for i in 0..N { x'[i] = p[i] }"), MONO);
  rejects(S("f[1] += f[0]  for i in 0..N { x'[i] = p[i] }"), MONO);
  rejects(S("f[0] += p[0]  let a = f[0]  f[1] += a  for i in 0..N { x'[i] = p[i] }"), MONO);
  rejects(S("f[0] += (p[0] > 0 ? f[1] : 0.0)  for i in 0..N { x'[i] = p[i] }"), MONO);
  rejects(S("f[int(f[0]) > 0 ? 1 : 0] += 1  for i in 0..N { x'[i] = p[i] }"), MONO);
  rejects(S("for i in 0..N { for j in 0..N { for k in 0..N { f[k] += p[i] } }  for j in 0..N { for k in 0..2 { x'[j] += f[k] } } }"), MONO);
  rejects(S("for i in 0..N { for j in 0..N { for k in 0..N { let q = f[k]  x'[j] += q } } }  for i in 0..N { for j in 0..1 { for k in 0..1 { f[i] += 1 } } }"), MONO);
  rejects(S("for i in 1..N { f[i] += f[i - 1] + p[i] }  for i in 0..N { x'[i] = f[i] }"), MONO);
  rejects(S("for i in 0..clamp(int(f[0]), 0, N) { f[i] += 1 }  for i in 0..N { x'[i] = p[i] }"), MONO);
  // x と x' の混同
  rejects(S("let a = x'[0]  for i in 0..N { x'[i] = p[i] + a }"), MONO);
  rejects(S("for i in 0..N { x'[i] = p[i] + x'[i] }"), MONO);
  rejects(S("for i in 0..N { x'[i] += p[i] }  let a = x'[0]  x'[1] += a"), MONO);
  rejects(S("for i in 0..N { x'[i] += p[i]  f[i] += x'[i] }"), MONO);
  rejects(S("for i in 1..N { x'[i] += x'[i - 1] + p[i] }"), MONO);
  rejects(S("for i in 0..N { x[i] = p[i] }"), /読み取り専用/);
  rejects(S("for i in 0..N { x'[i] = p[i] }  for i in 0..N { f'[i] = 1 }"), /state/);
  rejects(S("for i in 0..N { x'[i] = p'[i] }"), /state/);
  // loss ブロック
  rejects(H + "step { for i in 0..N { x'[i] = p[i] } }\nloss { for i in 0..N { f[i] += x[i]  loss += f[i] } }", MONO);
  rejects(H + "step { for i in 0..N { x'[i] = p[i] } }\nloss { let a = f[0]  f[0] += x[0]  loss = a }", MONO);
  rejects(H + "step { for i in 0..N { x'[i] = p[i] } }\nloss { loss = x'[0] }", /step/);
  rejects(H + "step { for i in 0..N { x'[i] = p[i] } }\nloss { x'[0] += 1  loss = x[0] }", /step/);
  rejects(H + "step { for i in 0..N { x'[i] = p[i] } }\nloss { loss += x[0]  let a = loss }");
});

test('var の規律: 読んだ後の累積・累積中の読み・再代入は拒否される', () => {
  const VAR = /var/;
  rejects(S("var s = 0  s = p[0]  for i in 0..N { x'[i] = s }"), VAR);
  rejects(S("var s = 0  s += s  for i in 0..N { x'[i] = s }"), VAR);
  rejects(S("var s = 0  s += p[0]  let a = s  s += p[1]  for i in 0..N { x'[i] = a * s }"), VAR);
  rejects(S("var s = 0  for i in 0..N { s += p[i]  x'[i] = s }"), VAR);
  rejects(S("var s = 0  for i in 0..N { x'[i] = s  s += p[i] }"), VAR);
  rejects(S("var s = 0  for i in 0..N { for j in 0..N { s += p[j] }  x'[i] = s }"), VAR);
  rejects(S("var s = 0  for i in 0..N { for j in 0..N { s += p[j] }  for j in 0..2 { f[j] += s } }  for i in 0..N { x'[i] = f[i] }"), VAR);
  rejects(S("var s = 0  let a = s  for i in 0..N { s += p[i] }  for i in 0..N { x'[i] = a + s }"), VAR);
  rejects(S("var s = 0  var t = s  s += p[0]  for i in 0..N { x'[i] = t + s }"), VAR);
  rejects(S("var s = 0  for i in 0..clamp(int(s) + 1, 0, N) { s += p[i] }  for i in 0..N { x'[i] = s }"), VAR);
  rejects(S("var s = 0  s += p[0]  for i in 0..N { x'[i] = s }  s += 1"), VAR);
  rejects(S("for i in 0..N { var s = 0  for j in 0..N { s += p[j]  f[j] += s } }  for i in 0..N { x'[i] = f[i] }"), VAR);
  rejects(S("var s = 0  s[0] += 1  for i in 0..N { x'[i] = s }"), /スカラ/);
  rejects(S("var s = p[0] > 0  for i in 0..N { x'[i] = p[i] }"), /数値/);
  rejects(S("var s = 0  s += p[0] > 0  for i in 0..N { x'[i] = p[i] }"), /数値/);
});

test('区間解析: 範囲外になり得る添字は全て拒否される', () => {
  const OOB = /範囲外/;
  for (const idx of [
    'N', '-1', 'i + 1', 'i - 1', 'i * 2', 'N - i', '0 - i', 'i % N - 1', '(0 - i) % N', '(i - 1) % N', 'i % (N + 2) + 1',
    'min(i + 1, N)', 'max(i - 1, -1)', 'max(i, 5)', 'clamp(i + 1, 0, N)', 'clamp(i - 2, -1, 2)', 'clamp(int(x[i]), 0, N)', 'min(int(x[i]), N - 1)', 'max(int(x[i]), 0)',
    'int(x[i])', 'int(p[i] * 2)', 'int(i / 2)', 'int(floor(1.5))', 'abs(i - N)', 'abs(int(x[i]))', 'abs(int(x[i])) % (N + 1)', 'int(x[i]) % N',
    'i > 0 ? i : N', 'i > 100 ? 100 : i + 1', 'select(i > 0, i - 1, i)', 'i + int(time)', 'i * i', 'N * N - 1', '9007199254740991',
    'sa[i]', 'sb[i] + 1', 'sb[sb[i]] + 1', 'sb[i] - 1', 'sb[i] * 2', 'sc[i]', 'sc[i] + 3', 'sd',
  ]) {
    const src = `dim N = 4\nconst sa[N]: int\nconst sb[N]: int in 0..N\nconst sc[N]: int in -1..N\nconst sd: int\nparam p[N] ~ 0.5\nstate x[N]\nstep { for i in 0..N { x'[i] = p[${idx}] } }` + L;
    rejects(src, OOB);
  }
  // 安全な整数（2^53 未満）を超えるリテラルは字句の段階で拒否
  for (const idx of ['9007199254740992', '(i + 9007199254740993) - 9007199254740992', '(i + 9007199254740990) - 9007199254740989']) {
    rejects(S(`for i in 0..N { x'[i] = p[${idx}] }`), /大きすぎ|大きくなりすぎ/);
  }
  // float の添字
  for (const idx of ['1.0', 'i * 1.0', 'i / 1', 'floor(1.5)', 'x[i]', 'float(i)', 'min(i, 1.0)', 'i > 0 ? i : 0.0', 'pow(i, 1)']) {
    rejects(S(`for i in 0..N { x'[i] = p[${idx}] }`), /int/);
  }
  // ループ範囲からはみ出す
  rejects(S("for i in 0..N + 1 { x'[i] = p[0] }"), OOB);
  rejects(S("for i in -1..N { x'[i] = p[0] }"), OOB);
  rejects(S("for i in 0..N { for j in i..N + 1 { x'[i] += p[j] } }"), OOB);
  rejects(S("for i in 0..N { for j in i - 1..N { x'[i] += p[j] } }"), OOB);
  rejects(S("for i in 0..int(p[0]) { x'[i] += 1 }"), OOB);
  rejects(S("for i in int(p[0])..N { x'[i] += 1 }"), OOB);
  rejects(S("for i in 0..N { x'[i] = p[i] }  let k = int(time)  x'[k] += 1"), /混在|範囲外/);
  // dim が 0・大きさ 0 の配列
  rejects('dim N\nparam p[N]\nstate x[N]\nstate y\nstep { y\' = y + p[0] }\nloss { loss = y }', OOB, { dims: { N: 0 } });
  rejects('dim N\nparam p[N]\nstate x[N]\nstate y\nstep { y\' = y  x\'[0] = 1 }\nloss { loss = y }', OOB, { dims: { N: 0 } });
  rejects('dim N\nparam p[N]\nstate x[N]\nstate y\nstep { y\' = y  for i in 0..1 { x\'[i] = 1 } }\nloss { loss = y }', OOB, { dims: { N: 0 } });
  rejects('dim N\nparam p[N, 3]\nstate y\nstep { y\' = y + p[0, 0] }\nloss { loss = y }', OOB, { dims: { N: 0 } });
  rejects('dim N\nparam p[3, N]\nstate y\nstep { for i in 0..3 { y\' += p[i, 0] } }\nloss { loss = y }', OOB, { dims: { N: 0 } });
});

// ───────────────────────── (B) 受理されるきわどいプログラムの健全性 ─────────────────────────

test('受理: 手計算と一致する（最適化 CSE / var 昇格 / コピー伝播 / DCE が意味を変えない）', () => {
  const src = 'dim N = 3\nparam p[N] = 2\nstate x[N]\ntemp f[N]\n' +
    "step { var s = 0  for i in 0..N { s += p[i] * (i + 1)  f[i] += x[i] + 1 }  for i in 0..N { f[N - 1 - i] += i }  let t = s  var dead = 5  dead += t  for i in 0..N { let unused = f[i] * 7  x'[i] = f[i] * t + f[i] } }\n" +
    'loss { var q = 1  for i in 0..N { q += x[i] }  loss = q }';
  const r = sound(src, { T: 2 });
  let x = [0, 0, 0];
  const p = [2, 2, 2];
  for (let t = 0; t < 2; t++) {
    let s = 0;
    const f = [0, 0, 0];
    for (let i = 0; i < 3; i++) { s += p[i] * (i + 1); f[i] += x[i] + 1; }
    for (let i = 0; i < 3; i++) f[2 - i] += i;
    x = f.map(v => v * s + v);
  }
  assert.strictEqual(r.jit.loss, 1 + x[0] + x[1] + x[2]);
  assert.strictEqual(r.interp.loss, r.jit.loss);
});

test("受理: '=' のきわどい形（別名・依存する範囲・空ループ・定数添字）", () => {
  sound(S("for i in 0..N { let k = i  x'[k] = p[i] * x[k] + p[k] }"));
  sound(S("x'[0] = p[0]  x'[N - 1] = p[1] * p[0]  x'[1] = sin(p[2])  x'[2] = x[2] + p[3]"));
  sound(S("for i in 0..N { x'[i] = p[i] }  for i in 0..0 { x'[i] = 5 }"));
  sound(S("for i in 0..0 { x'[0] = 5 }  for i in 3..1 { x'[0] = 7  x'[0] = 8 }  for i in 0..N { x'[i] = p[i] * p[i] }"));
  sound(S("for i in 0..N { for j in 0..0 { x'[i] = 1 } }  for i in 0..N { x'[i] = p[i] + x[i] }"));
  sound('dim N = 4, Z = 0\nparam p[N] ~ 0.5\nstate x[N]\ntemp f[N]\nstep { for z in 0..Z { for i in 0..N { x\'[0] = 5  x\'[9] = 2  f[z + 100] += p[z + 50] } }  for i in 0..N { x\'[i] = p[i] * 3 } }' + L);
  sound(S2("for i in 0..N { for j in 0..M { m'[i, j] = m[i, j] * 0.5 + p[i, j] * p[N - 1 - i, M - 1 - j] } }"));
  sound(S2("for j in 0..M { for i in 0..N { m'[i, j] = p[i, j] + m[i, j] } }"));
  sound(S2("for i in 0..N { for j in 0..M { g[i, j] = p[i, j] * p[i, j] } }  for i in 0..N { for j in 0..M { m'[i, j] += g[N - 1 - i, j] + m[i, M - 1 - j] * 0.3 } }"));
  sound(S2("m'[0, 1] = p[0, 0]  m'[1, 0] = p[0, 1] * p[1, 1]  m'[N - 1, M - 1] = m[2, 1] + p[2, 0]"));
  // ループ範囲が外側のループ変数に依存する三角形
  sound('dim N = 4\nparam p[N, N] ~ 0.5\nstate m[N, N]\nstep { for i in 0..N { for j in i..N { m\'[j, i] = m[i, j] * 0.5 + p[i, j] * p[j, i] } } }\nloss { var s = 0  for i in 0..N { for j in 0..N { s += m[i, j] * m[i, j] + m[i, j] } }  loss = s }');
  sound('dim N = 4\nparam p[N, N] ~ 0.5\nstate m[N, N]\nstep { for i in 0..N { for j in 0..i { m\'[i, j] = p[i, j] + m[j, i] } }  }\nloss { var s = 0  for i in 0..N { for j in 0..N { s += m[i, j] * (i + j) } }  loss = s }');
});

test("受理: 単相規律のきわどい形（x' を書いた後に読む・temp を loss で使う・深い入れ子）", () => {
  sound('dim N = 4\nparam p[N] ~ 0.5\nstate x[N]\nstate y[N]\nstep { for i in 0..N { x\'[i] = x[i] + p[i] }  for i in 0..N { y\'[i] = y[i] + x\'[N - 1 - i] * x\'[i] * p[i] + x[i] } }\nloss { loss = y[0] + 2 * y[2] + x[1] }');
  sound(S("for i in 0..N { f[i] += p[i] }  for i in 0..N { f[N - 1 - i] += p[i] * p[i] }  for i in 0..N { for j in 0..N { for k in j..N { x'[i] += f[k] * f[j] * 0.1 } } }  for i in 0..N { x'[i] += f[i] * x[i] }"));
  sound(H + "step { for i in 0..N { x'[i] = x[i] + p[i] } }\nloss { for i in 0..N { f[i] = x[i] * x[i] }  var s = 0  for i in 0..N { s += f[i] * p[i] + f[N - 1 - i] }  loss = s }");
  sound(S("for i in 0..N { x'[i] += p[i] }  for i in 0..N { x'[(i + 1) % N] += p[i] * x[i] }  let a = x'[0] * x'[N - 1]  f[0] += a"));
  // 読まれない temp / 書かれない temp（0 のまま）
  rejects(S("for i in 0..N { x'[i] = p[i] + f[i] }"), /書く前/);
  // step の temp は loss からは見えない: 黙って 0 を読ませず、コンパイルエラーにする
  rejects(H + "step { for i in 0..N { f[i] = p[i] }  for i in 0..N { x'[i] = f[i] } }\nloss { loss = f[0] * 100 + x[1] }", /書く前/);
});

test('受理: var のきわどい形（入れ子の累積・反復ごとの var・int 初期値・別名）', () => {
  sound(S("var s = 0  s += p[0]  let a = s  for i in 0..N { x'[i] = a * p[i] + s }"));
  sound(S("var s = 0.5  for i in 0..N { for j in 0..i { s += p[i] * p[j] } }  for i in 0..N { x'[i] = x[i] + s * p[i] }"));
  sound(S("for i in 0..N { var s = p[i]  for j in 0..N { s += p[j] * x[j] }  s -= 2 * p[0]  x'[i] = tanh(s) }"));
  sound(S("var s = 0  for i in 0..N { s += i }  var t = 0  t += N  t += p[1]  for i in 0..N { x'[i] = s * p[i] / t }"));
  sound(S("var s = 0  s += p[0]  s += p[1]  var u = 1  var w = p[2]  var z = 0  for i in 0..N { x'[i] = s * u * p[i] + w + z }"));
  sound(S("var s = 0  for i in 0..N { var t = 0  for j in 0..N { t += p[j] * (i + j) }  s += t * t  f[i] += t }  var u = s  u -= p[0]  for i in 0..N { x'[i] = u + f[i] + s }"));
  sound(S("var a = p[0]  var b = a  b += p[1]  var c = b  c += a  for i in 0..N { x'[i] = a * b * c + x[i] * 0.5 }"));
  sound(H + "step { for i in 0..N { x'[i] = x[i] + p[i] } }\nloss { var s = 0  for i in 0..N { var t = x[i]  t += p[i]  s += t * t }  let a = s  loss += a  loss += s * 0.5  loss -= p[0] }");
});

test('受理: 区間解析のきわどい形（% と負数・clamp・条件式・int 配列・dim 0）', () => {
  sound(S("for i in 0..N { x'[i] = p[((i - 7) % N + N) % N] + p[abs((0 - i) % N)] * 2 + p[N - 1 - i] * 3 + p[(i * 94906267) % N] + p[i % 0] + p[i % (0 - N)] }"));
  sound(S("for i in 0..N { let k = clamp(int(x[i] * 3), 0, N - 1)  x'[i] = x[k] + p[k] * 0.5 + 0.3 }"));
  sound(S("for i in 0..N { let k = clamp(int(x[i] * 3 - 100), 0, N - 1)  let h = min(max(int(x[i] * 1e30), 0), N - 1)  x'[i] = x[k] * 0.1 + p[h] + p[i > 1 ? 0 : i] + 0.2 }"));
  sound(S("for i in 0..N { x'[i] = p[max(i - 1, 0)] + p[min(i + 1, N - 1)] + p[abs(i - (N - 1))] + p[i % 2] + p[i > 2 ? 0 : i] + p[i % (N + 1)] + p[i % (i + 1)] }"));
  sound('dim N = 4, S = 3\nconst sa[S]: int in 0..N\nconst sb[S]: int in 0..N\nconst k: int in 0..S = 1\nparam p[N] ~ 0.5\nstate x[N]\nstep { for s in 0..S { x\'[sa[s]] += p[sb[s]] * p[sa[sb[k] % S]] + x[sb[s]] * 0.5 }  for s in 0..k + 1 { x\'[s] += p[sa[k]] } }' + L,
    { setup: m => { m.set('sa', [3, 0, 3]); m.set('sb', [0, 2, 1]); } });
  sound('dim N\nparam p[N] ~ 0.5\nparam q = 2\nstate x[N]\nstate y\ntemp f[N]\nstep { for i in 0..N { f[i] += 1 }  for i in 0..N { x\'[i] = p[i] + f[i] }  y\' = y + q * q }\nloss { var s = 0  for i in 0..N { s += x[i] }  loss = y + s }', { dims: { N: 0 } });
  sound('dim N\nconst sa[N]: int in 0..0\nparam q = 2\nstate x[N]\nstate y\nstep { for i in 0..N { x\'[sa[i]] += q }  y\' = y + q }\nloss { loss = y }', { dims: { N: 0 } });
  // int 定数の値域は validate() が実行前に検査する
  const prog = AC.compile('dim N = 4\nconst k: int in 0..N\nparam p[N] ~ 0.5\nstate x[N]\nstep { for i in 0..N { x\'[i] += p[i] }  x\'[k] += 1 }' + L);
  for (const bad of [4, 7, -1]) {
    const m = new AC.Model(prog, { T: 2 });
    m.set('k', bad);
    assert.throws(() => m.validate(), /値域/);
  }
});

test('受理: 関数ひととおり・負のリテラル・time（JIT とインタプリタの一致と勾配）', () => {
  sound(S("for i in 0..N { let a = p[i] + 0.1 * x[i]  x'[i] = sin(a) * cos(a * 2) + tanh(a) + exp(a * 0.3) + log(a * a + 1) + sqrt(a * a + 0.5) + sigmoid(a) + softplus(a) + pow(a * a + 0.2, p[0] * 0.5 + 1) + atan2(a, p[1] + 2) + hypot(a, p[2]) + sq(a) + abs(a) + relu(a) + min(a, 0.2) + max(a, 0.1) + clamp(a, -0.3, 0.3) + select(a > 0, a * 2, a * 3) + a / (p[3] * p[3] + 1) - (a > 0.1 && a < 0.5 || !(a > 0) ? a * a : 0.0) + float(i) * a + a % 0.37 }"), { tol: 1e-4 });
  sound(S("for i in 0..N { let a = p[i]  x'[i] = a - -3 - -a + -(-a) * -2.5 + 2 - (0 - 3) * a + sigmoid(-1.5) * a + a * -0.0 + a * (1 / 0 > 0 ? 1 : 2) + a * pi * sin(time * 50 + i) }"));
});

test('受理: ループ範囲・書き込み先が実行時の値に依存する形（temp / state / time 由来）と 3 段の var', () => {
  sound(S("f[0] += 2.5 + p[0] * 0.01  for i in 0..clamp(int(f[0]), 0, N) { x'[i] += p[i] * f[0] }  for i in clamp(int(f[0]), 0, N)..N { x'[i] += 2 * p[i] + x[i] }"));
  sound(S("for i in 0..N { let k = clamp(int(x[i] * 2 + i), 0, N - 1)  x'[k] += p[i] * (x[i] + 1) }"));
  sound(S("var a = 0  for i in 0..N { var b = 0  for j in 0..N { var c = p[j]  for k in 0..j + 1 { c += p[k] * x[i] }  b += c * c }  a += b * p[i]  f[i] += b }  for i in 0..N { x'[i] = a * 0.01 + f[i] * 0.1 }"));
  sound(S("for i in 0..N { x'[i] = x[i] + p[clamp(int(time * 1000) % N + i, 0, N - 1)] * time }"), { T: 5 });
  sound(S("for i in 0..N { x'[i] = (i > 1 ? p[i] : 0) + (i > 2 ? 1 : p[0]) + min(p[i], 1) + max(2, p[i]) * i }"));
  sound(H + "step { for i in 0..N { x'[i] = x[i] + p[i] } }\nloss { for i in 0..N { for j in 0..N { f[j] += x[i] * x[j] } }  for i in 0..N { loss += f[i] * p[i] }  loss -= x[0] }");
  sound('dim N = 3, Z = 0\nparam w[N, Z]\nparam q = 1.5\nstate y\ntemp g[Z, N]\nstep { var s = 0  for i in 0..N { for j in 0..Z { s += w[i, j]  g[j, i] = 1 } }  y\' = y + q + s }\nloss { loss = y }');
  // x' を範囲に使った後で x' に書くのは単相違反として拒否される
  rejects(S("x'[0] += 2.2  for i in 1..clamp(int(x'[0]) + 1, 1, N) { f[i] += p[i] }  for i in 1..N { x'[i] += f[i] }"), /読み出した後/);
});

// ───────────────────────── (C) 見つかった健全性の穴 ─────────────────────────

test('bug: 区間解析が NaN を見落とす（int だけの式）— 添字 NaN が「範囲内」と証明されてしまう', () => {
  const src = S("for i in 0..N { for j in 0..N { x'[i] += p[min(N - 1, abs(i % j))] } }");
  let compiled = true;
  try { AC.compile(src); } catch (e) { assert.ok(e instanceof AC.DLError); compiled = false; }
  if (compiled) sound(src); // 受理するなら両エンジンで健全に走るべき
  // 同じ穴の別経路: 310 桁の整数リテラルは int 型の ∞ になり、0 * ∞ = NaN（区間演算は 0 * ∞ = 0 として扱う）
  const src2 = S(`for i in 0..N { x'[i] = p[min(N - 1, i * 1${'0'.repeat(310)})] }`);
  let compiled2 = true;
  try { AC.compile(src2); } catch (e) { assert.ok(e instanceof AC.DLError); compiled2 = false; }
  if (compiled2) sound(src2);
});

test('bug: 区間解析が NaN / ∞ を見落とす（int(x) 経由）— 状態や重みが発散すると JIT とインタプリタが食い違う', () => {
  const cases = [
    [S("let k = max(0, min(N - 1, int(log(p[0] - 10))))  for i in 0..N { x'[i] = p[i] + x[k] }"), null],
    [S("let k = abs(int(p[0] * 1e308 * 100) % N)  for i in 0..N { x'[i] = p[i] + x[k] }"), m => m.set('p', [1, 1, 1, 1])],
    [S("let k = (int(p[0] / 0 * 0) % N + N) % N  x'[k] += p[1]  x'[0] += p[2]"), null],
  ];
  for (const [src, setup] of cases) {
    const prog = AC.compile(src);
    const run = engine => {
      const m = new AC.Model(prog, { T: 2, engine, seed: 3 });
      if (setup) setup(m);
      try { return { loss: m.rollout() }; } catch (e) { return { err: e.message }; }
    };
    const a = run('interp'), b = run('jit');
    assert.ok(!a.err, `インタプリタが動的検査で停止（コンパイラは受理済み）: ${a.err}\n${src}`);
    assert.ok(Object.is(a.loss, b.loss), `interp=${a.loss} jit=${b.loss}`);
  }
});

test("bug: a % b の b 側の微分が 0 扱い — b がパラメータに依存すると勾配が黙って間違う", () => {
  sound("param p = 0.7\nstate x\nstep { x' = x + 7.5 % p }\nloss { loss = x }");
});

test("bug: 充足不能な値域 'in 5..3' / 'in 0..0' が受理され、どんな添字も「範囲内」と証明される", () => {
  rejects('const k: int in 5..3 = 4\nparam p[3] ~ 1\nstate x\nstep { x\' = x + p[k] }\nloss { loss = x }');
  rejects('const k: int in 0..0\nparam p[3] ~ 1\nstate x\nstep { x\' = x + p[k] }\nloss { loss = x }');
});

test('bug: validate() を呼ばずに rollout() すると、値域外の int 定数で JIT が別の配列へ黙って書き込む', () => {
  const prog = AC.compile('dim N = 4\nconst k: int in 0..N\nparam p[N] ~ 0.5\nstate x[N]\nstate y[N]\nstep { for i in 0..N { x\'[i] += p[i]  y\'[i] += 1.0 }  x\'[k] += 100 * p[0] }\nloss { loss = x[0] + y[3] + y[0] }');
  const m = new AC.Model(prog, { T: 2, engine: 'jit' });
  m.set('k', 7);
  assert.throws(() => m.rollout(), /値域|範囲外/);
});

// ───────────────────────── (D) 正しいのに拒否される代表例 ─────────────────────────

test('不当な拒否 1: 条件式で守られた添字  i > 0 ? p[i - 1] : 0.0', { todo: '不当な拒否: 区間解析が条件式の条件で枝の値域を絞らない（両枝を先行評価する IR のため）。回避: p[max(i - 1, 0)]' }, () => {
  sound(S("for i in 0..N { x'[i] = i > 0 ? p[i - 1] : 0.0 }"));
});
test('不当な拒否 2: int(i / 2) や (i % 2 == 1 ? i - 1 : i) のように明らかに範囲内の添字', { todo: "不当な拒否: int() の値域が常に (-∞, +∞)、条件式は hull。整数除算がないので「半分の添字」は clamp を挟まないと書けない" }, () => {
  sound(S("for i in 0..N { x'[i] = p[int(i / 2)] + p[i % 2 == 1 ? i - 1 : i] }"));
});
test("不当な拒否 3: 2 次元配列の列を定数で指定する '='   q'[i, 0] = …; q'[i, 1] = …", () => {
  sound('dim N = 3\nparam p[N] ~ 1\nstate q[N, 2]\nstep { for i in 0..N { q\'[i, 0] = p[i]  q\'[i, 1] = 2 * p[i] } }\nloss { loss = q[0, 0] + q[1, 1] }');
});
test("不当な拒否 4: 重ならない 2 つのループからの '='（0..K と K..N）や 2*i+j・N-1-i のような単射な添字", { todo: "不当な拒否: '=' の単射性は構文形だけで判定し、区間が交わらないこと・アフィン単射であることは使わない" }, () => {
  sound('dim N = 4, K = 2\nparam p[N] ~ 1\nstate x[N]\nstep { for i in 0..K { x\'[i] = p[i] }  for i in K..N { x\'[i] = 2 * p[i] } }' + L);
  sound(S("for i in 0..N { x'[N - 1 - i] = p[i] }"));
  sound('dim N = 2\nparam p[4] ~ 1\nstate x[4]\nstep { for i in 0..N { for j in 0..2 { x\'[2 * i + j] = p[2 * i + j] } } }\nloss { loss = x[3] }');
});
test('不当な拒否 5: 前の要素を読む漸化式（累積和）  f[i] += f[i - 1] + p[i]', { todo: '不当な拒否: 単相規律は配列単位（要素単位ではない）。各要素は「書き終えてから読む」を満たすが、同じ配列の読み書きが 1 文に混在するので拒否。回避策は var での累積だけで、配列に途中経過を残せない' }, () => {
  sound(S("f[0] += p[0]  for i in 1..N { f[i] += f[i - 1] + p[i] }  for i in 0..N { x'[i] = f[i] }"));
});
test('不当な拒否 6: 読んだ後にさらに累積する var（途中経過を let で取り出す）', { todo: '不当な拒否: var は読んだ後は更新不可。let a = s（途中の値）→ s += … は SSA 的には問題ないが拒否される（running sum が書けない）' }, () => {
  sound(S("var s = 0  s += p[0]  let a = s  s += p[1]  for i in 0..N { x'[i] = a * s }"));
});
