/* ∂L フロントエンドの堅牢性テスト（エラー品質）
 *
 * 方針: どんな入力でも AC.compile は「成功」か「AC.DLError（line/col つき）」のどちらかで、
 * TypeError / RangeError などの内部例外・ハングにならないこと。
 * 既知の実バグは test(..., { todo: 'bug: …' }, …) として残してある（直ったら todo を外す）。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const AC = require(path.join(__dirname, '..', 'src', 'core', 'index.js'));

/** src が DLError で拒否されることを確かめ、エラーを返す */
function expectDL(src, opts, want) {
  const t0 = Date.now();
  let err = null;
  try { AC.compile(src, opts || {}); } catch (e) { err = e; }
  const ms = Date.now() - t0;
  assert.ok(err, `拒否されるはずが受理された:\n${String(src).slice(0, 200)}`);
  assert.ok(err instanceof AC.DLError, `DLError ではなく ${err && err.name}: ${err && err.message}\n--- src ---\n${String(src).slice(0, 200)}`);
  assert.ok(Number.isInteger(err.line) && err.line >= 1, `line がない: ${err.message}`);
  assert.ok(Number.isInteger(err.col) && err.col >= 1, `col がない: ${err.message}`);
  assert.strictEqual(typeof err.rawMessage, 'string');
  assert.ok(err.rawMessage.length > 0);
  assert.ok(err.message.startsWith(`${err.line}:${err.col}: `), `message が 'line:col: ' で始まらない: ${err.message}`);
  assert.ok(ms < 3000, `エラーまでに ${ms}ms かかった`);
  if (want && want.line !== undefined) assert.strictEqual(err.line, want.line, `line: ${err.message}`);
  if (want && want.col !== undefined) assert.strictEqual(err.col, want.col, `col: ${err.message}`);
  if (want && want.re) assert.match(err.rawMessage, want.re);
  return err;
}
/** 成功するか DLError かのどちらか（内部例外は不可） */
function compileOrDL(src, opts) {
  try { AC.compile(src, opts || {}); return 'ok'; }
  catch (e) {
    if (e instanceof AC.DLError) {
      assert.ok(e.line >= 1 && e.col >= 1, `位置なしの DLError: ${e.message}`);
      return 'dl';
    }
    assert.fail(`内部例外 ${e.name}: ${e.message}\n--- src ---\n${String(src).slice(0, 300)}`);
  }
}
const wrap = body => `param p = 0.5\nstate x[2]\nstep { ${body} }\nloss { loss = x[0] }`;
const OK_SRC = `dim N = 4
const g = 9.8 range 0..25 "重力"
const sa[N]: int in 0..N
const grab: int = -1
param W[N, N] ~ 0.6
param b[N] = 0.1
state x[N]
temp f[N]
step {
  for i in 0..N {
    var s = b[i]
    for j in 0..N { s += W[i, j] * x[j] }
    f[i] = tanh(s) + sin(time) * g * 0.01
  }
  for i in 0..N { x'[i] = x[i] + 0.1 * f[sa[i]] }
}
loss {
  var e = 0
  for i in 0..N { e += sq(x[i] - 1) }
  loss = e
}`;

test('基準プログラムは受理される', () => {
  const p = AC.compile(OK_SRC);
  assert.ok(p.funcs.step && p.funcs.loss && p.funcs.step_adj && p.funcs.loss_adj);
});

test('空・ブロック欠落', () => {
  expectDL('', null, { line: 1, col: 1, re: /step/ });
  expectDL('   \n\n  // コメントだけ\n', null, { re: /step/ });
  expectDL('step { }', null, { re: /loss/ });
  expectDL('loss { loss = 1 }', null, { re: /step/ });
  expectDL('step { } loss { }', null, { re: /loss/ });
  expectDL('step { } step { } loss { loss = 1 }', null, { re: /2 回/ });
  expectDL('step { } loss { loss = 1 } loss { loss = 2 }', null, { re: /2 回/ });
});

test('構文エラー: 位置つき DLError', () => {
  expectDL('step {', null, { re: /\}/ });
  expectDL('step { } loss { loss = 1', null, { re: /\}/ });
  expectDL('step } loss { loss = 1 }');
  expectDL(wrap("x'[0] = (p + 1"), null, { line: 3 });
  expectDL(wrap("x'[0] = p + "), null, { line: 3 });
  expectDL(wrap("x'[0] = p +* 2"), null, { line: 3 });
  expectDL(wrap("x'[0 = p"), null, { line: 3 });
  expectDL(wrap("x'[] = p"), null, { line: 3 });
  expectDL(wrap("x'[0] p"), null, { line: 3, re: /代入演算子/ });
  expectDL(wrap("x'[0] == p"), null, { line: 3 });
  expectDL(wrap("x'[0] *= p"), null, { line: 3 });
  expectDL(wrap("x'[0] = sin(p"), null, { line: 3 });
  expectDL(wrap("x'[0] = sin(p,)"), null, { line: 3 });
  expectDL(wrap("x'[0] = p ? 1"), null, { line: 3 });
  expectDL(wrap("x'[0] = 1 < 2 < 3 ? p : 0"), null, { line: 3 });
  expectDL(wrap("for i in 0 { x'[0] += p }"), null, { line: 3 });
  expectDL(wrap("for i 0..2 { x'[0] += p }"), null, { line: 3 });
  expectDL(wrap("for in 0..2 { x'[0] += p }"), null, { line: 3 });
  expectDL(wrap("for i in 0..2 x'[0] += p"), null, { line: 3 });
  expectDL(wrap("let = 3"), null, { line: 3 });
  expectDL(wrap("let a 3"), null, { line: 3 });
  expectDL(wrap("var"), null, { line: 3 });
  expectDL(wrap("3 = p"), null, { line: 3, re: /文が必要/ });
  expectDL(wrap("x'[0] = p }"));
  expectDL('param\nstep { } loss { loss = 1 }', null, { line: 2 });
  expectDL('param W[2,3,4] ~ 1\nstep { } loss { loss = 1 }', null, { line: 1, re: /2 次元/ });
  expectDL('param W[2 ~ 1\nstep { } loss { loss = 1 }', null, { line: 1 });
  expectDL('param p: bool\nstep { } loss { loss = 1 }', null, { line: 1, re: /型/ });
  expectDL('const k: int in 0\nstep { } loss { loss = 1 }');
  expectDL('const g = 1 range 0\nstep { } loss { loss = 1 }');
  expectDL('dim\nstep { } loss { loss = 1 }');
  expectDL('dim N,\nstep { } loss { loss = 1 }');
  expectDL('hello\nstep { } loss { loss = 1 }', null, { line: 1, col: 1 });
  expectDL('step { } loss { loss = 1 } garbage', null, { line: 1 });
  expectDL('let a = 1\nstep { } loss { loss = 1 }', null, { line: 1 });
  expectDL(wrap('param q = 1'), null, { line: 3, re: /宣言/ });
});

test('字句エラー: 閉じ忘れ・不正な数値・不正な文字', () => {
  expectDL('/* 閉じない\nstep { } loss { loss = 1 }', null, { line: 1, col: 1, re: /コメント/ });
  expectDL('const g = 1 "閉じない\nstep { } loss { loss = 1 }', null, { line: 1, re: /文字列/ });
  expectDL('const g = 1 "改行\nまたぎ"\nstep { } loss { loss = 1 }', null, { line: 1 });
  for (const bad of ['1abc', '0x10', '1_000', '1e', '1e+', '12e3x', '3.14.15', '1.2.3e4', '.5.5q']) {
    expectDL(wrap(`x'[0] = ${bad}`), null, { line: 3 });
  }
  for (const ch of ['@', '#', '$', '^', '&', '|', '\\', '`', '\u0000', '\u0001', '\u0007', '\u001b', '\f', '\v', '\u007f']) {
    expectDL(wrap(`x'[0] = p ${ch} 1`), null, { line: 3 });
  }
  expectDL(wrap("x''[0] = p"), null, { line: 3 });
  expectDL(wrap("x'[0] = p'"), null, { line: 3 });
  expectDL(wrap("x'[0] = \"文字列\""), null, { line: 3 });
  // 行・桁の数え方（コメントと空行をまたぐ）
  expectDL('// c\n/* a\n b */\n\n  @', null, { line: 5, col: 3 });
});

test('数値の境界: 巨大・非有限', () => {
  expectDL('dim K = 1e400\nstep { } loss { loss = 1 }', null, { line: 1, re: /整数|大きすぎ/ });
  expectDL('dim K = 1.5\nstep { } loss { loss = 1 }', null, { re: /整数/ });
  expectDL('dim K = -1\nstep { } loss { loss = 1 }', null, { re: /0 以上/ });
  expectDL('dim K = 5 % 0\nstep { } loss { loss = 1 }');
  expectDL('dim K = 1 / 0\nstep { } loss { loss = 1 }');
  expectDL('dim K = min()\nstep { } loss { loss = 1 }');
  expectDL('param W[2.5]\nstep { } loss { loss = 1 }', null, { re: /整数/ });
  expectDL('param W[0 - 3]\nstep { } loss { loss = 1 }');
  expectDL('const g = 1 range 5..5\nstep { } loss { loss = 1 }', null, { re: /range/ });
  expectDL('const g = 1 range 0/0..1\nstep { } loss { loss = 1 }');
  expectDL('const k: int in 0.5..3\nstep { } loss { loss = 1 }', null, { re: /整数/ });
  expectDL(wrap("x'[0] = p[99999999999999999999]"));
  expectDL(wrap("x'[9007199254740993] = p"));
  expectDL(wrap("let a = 99999999999999999999999 * 99999999999999999999999 * 1e300 * 1e300 x'[int(a)] = p"));
  // int の % は全域関数（除数 0 のとき 0）なので、定数畳み込みでもエラーにならない
  AC.compile(wrap("let k = 7 % 0  x'[0] = p"));
  // 非有限になるリテラル・安全な整数を超える整数リテラルは字句の段階で拒否（∞ は実行時の値としてだけ現れ得る）
  expectDL(wrap("x'[0] = 1e999 * p"), null, { re: /大きすぎ/ });
  expectDL(wrap("x'[0] = 99999999999999999999999 * p"), null, { re: /大きすぎ/ });
  assert.strictEqual(compileOrDL(wrap("x'[0] = 1e300 * 1e300 * p + 99999999999999999999999.0 * p")), 'ok');
});

test('未宣言・型不一致・書き込み規則', () => {
  expectDL(wrap("x'[0] = q"), null, { line: 3, re: /宣言されていません/ });
  expectDL(wrap("q[0] = p"), null, { line: 3, re: /宣言されていません/ });
  expectDL(wrap("x'[0] = foo(p)"), null, { line: 3, re: /関数/ });
  expectDL(wrap("x'[0] = sin()"), null, { re: /引数/ });
  expectDL(wrap("x'[0] = sin(p, p)"), null, { re: /引数/ });
  expectDL(wrap("x'[0] = clamp(p, 0)"), null, { re: /引数/ });
  expectDL(wrap("x'[0] = p > 0"), null, { re: /数値/ });
  expectDL(wrap("x'[0] = (p > 0) + 1"), null, { re: /数値/ });
  expectDL(wrap("x'[0] = !p"), null, { re: /真偽/ });
  expectDL(wrap("x'[0] = p && p ? 1 : 0"), null, { re: /真偽/ });
  expectDL(wrap("x'[0] = p ? 1 : 0"), null, { re: /条件/ });
  expectDL(wrap("x'[0] = p > 0 ? p > 1 : 0"), null, { re: /両枝/ });
  expectDL(wrap("x'[0] = sin(p > 0)"), null, { re: /数値/ });
  expectDL(wrap("x'[0] = (p > 0) == (p > 1) ? 1 : 0"), null, { re: /数値/ });
  expectDL(wrap("var v = p > 0  x'[0] = p"), null, { re: /数値/ });
  expectDL(wrap("x'[0.5] = p"), null, { re: /int/ });
  expectDL(wrap("x'[p] = p"), null, { re: /int/ });
  expectDL(wrap("for i in 0..2.0 { x'[i] = p }"), null, { re: /int/ });
  expectDL(wrap("for i in 0..p { x'[0] += p }"), null, { re: /int/ });
  expectDL(wrap("x'[0, 1] = p"), null, { re: /次元/ });
  expectDL(wrap("x' = p"), null, { re: /添字/ });
  expectDL(wrap("x'[0] = p[0]"), null, { re: /スカラ/ });
  expectDL(wrap("x'[0] = x"), null, { re: /添字/ });
  expectDL(wrap("x[0] = p"), null, { re: /読み取り専用/ });
  expectDL(wrap("p = 1  x'[0] = p"), null, { re: /書き込めません/ });
  expectDL(wrap("time = 1  x'[0] = p"), null, { re: /書き込めません/ });
  expectDL(wrap("p' = 1"), null, { line: 3 });
  expectDL(wrap("x'[0] = p'"), null, { line: 3 });
  expectDL(wrap("x'[0] = pi[0]"), null, { line: 3 });
  expectDL(wrap("x'[0] = time[0]"), null, { re: /スカラ/ });
  expectDL(wrap("loss = 1  x'[0] = p"), null, { re: /loss/ });
  expectDL(wrap("let a = 1  a = 2  x'[0] = p"), null, { re: /let/ });
  expectDL(wrap("let a = 1  a += 2  x'[0] = p"), null, { re: /let/ });
  expectDL(wrap("for i in 0..2 { i += 1 }  x'[0] = p"), null, { re: /ループ変数/ });
  expectDL(wrap("let a = 1  x'[0] = a[0]"), null, { re: /スカラ/ });
  expectDL(wrap("let a = 1  x'[0] = a'"), null, { line: 3 });
  expectDL('param p = 1\nstate x[2]\nstep { }\nloss { loss = x[0] }', null, { line: 2, re: /書かれていません/ });
  expectDL("param p = 1\nstate x[2]\nstep { x'[0] = p }\nloss { let a = x'[0]  loss = a }", null, { line: 4, re: /step/ });
  expectDL("param p = 1\nstate x[2]\nstep { x'[0] = p }\nloss { x'[0] = 1  loss = 1 }", null, { line: 4, re: /step/ });
  expectDL("param p = 1\nstate x[2]\nstep { x'[0] = p }\nloss { let a = loss  loss = 1 }", null, { line: 4 });
  expectDL("param p = 1\nstate x[2]\nstep { x'[0] = p }\nloss { loss[0] = 1 }", null, { line: 4, re: /スカラ/ });
});

test('宣言の誤り', () => {
  expectDL('dim N\nstep { } loss { loss = 1 }', null, { line: 1, col: 5, re: /ホスト/ });
  expectDL('dim N = 2, N = 3\nstep { } loss { loss = 1 }', null, { re: /重複/ });
  expectDL('dim N = M\ndim M = 2\nstep { } loss { loss = 1 }', null, { line: 1 });
  expectDL('dim N = N\nstep { } loss { loss = 1 }', null, { line: 1 });
  expectDL('dim pi = 3\nstep { } loss { loss = 1 }');
  expectDL('dim time = 3\nstep { } loss { loss = 1 }');
  expectDL('dim N = 2\nparam N\nstep { } loss { loss = 1 }', null, { line: 2, re: /既に/ });
  expectDL('param a\nstate a\nstep { } loss { loss = 1 }', null, { line: 2, re: /既に/ });
  expectDL('param time\nstep { } loss { loss = 1 }', null, { re: /既に/ });
  expectDL('param pi\nstep { } loss { loss = 1 }');
  expectDL('param a: int\nstep { } loss { loss = 1 }', null, { re: /int/ });
  expectDL('state a: int\nstep { } loss { loss = 1 }', null, { re: /int/ });
  expectDL('state a = 1\nstep { } loss { loss = 1 }', null, { re: /初期値/ });
  expectDL('temp a = 1\nstep { } loss { loss = 1 }', null, { re: /初期値/ });
  expectDL('const a ~ 1\nstep { } loss { loss = 1 }', null, { re: /param/ });
  expectDL('param a[q]\nstep { } loss { loss = 1 }', null, { re: /dim/ });
  expectDL('param b = 1\nparam a[b]\nstep { } loss { loss = 1 }', null, { line: 2, re: /dim/ });
  expectDL('param a = b[0]\nstep { } loss { loss = 1 }', null, { re: /定数式/ });
  expectDL('param a = 1 < 2\nstep { } loss { loss = 1 }', null, { re: /定数式/ });
  expectDL('param a = 1 > 0 ? 1 : 2\nstep { } loss { loss = 1 }', null, { re: /定数式/ });
  expectDL('param a = tanh2(1)\nstep { } loss { loss = 1 }', null, { re: /関数/ });
  expectDL('param a = sigmoid(1)\nstep { } loss { loss = 1 }', null, { re: /関数/ });
  // ホストが与える dim の異常値
  for (const bad of ['3', 2.5, -1, NaN, Infinity, null, undefined, [], {}, true]) {
    expectDL('dim N\nstep { } loss { loss = 1 }', { dims: { N: bad } }, { line: 1, col: 5 });
  }
});

test('予約語は名前に使えない', () => {
  for (const kw of ['dim', 'const', 'param', 'state', 'temp', 'step', 'loss', 'let', 'var', 'for', 'in', 'range', 'int', 'float']) {
    expectDL(`param ${kw} = 1\nstep { } loss { loss = 1 }`, null, { line: 1, col: 7, re: /予約語/ });
    expectDL(`dim ${kw} = 1\nstep { } loss { loss = 1 }`, null, { line: 1, col: 5, re: /予約語/ });
    expectDL(wrap(`let ${kw} = 1  x'[0] = p`), null, { line: 3, re: /予約語/ });
    expectDL(wrap(`for ${kw} in 0..2 { x'[0] += p }`), null, { line: 3, re: /予約語/ });
    if (kw !== 'int' && kw !== 'float') expectDL(wrap(`x'[0] = ${kw} + 1`), null, { line: 3 });
    if (kw !== 'loss') expectDL(wrap(`${kw}[0] = 1`), null, { line: 3 });
  }
});

test('シャドーイング・再定義は拒否', () => {
  expectDL(wrap("let a = 1  let a = 2  x'[0] = p"), null, { re: /既に/ });
  expectDL(wrap("let a = 1  var a = 2  x'[0] = p"), null, { re: /既に/ });
  expectDL(wrap("let a = 1  for a in 0..2 { x'[a] = p }"), null, { re: /既に/ });
  expectDL(wrap("for i in 0..2 { for i in 0..2 { x'[i] += p } }"), null, { re: /既に/ });
  expectDL(wrap("let a = 1  for i in 0..2 { let a = 2  x'[i] = p }"), null, { re: /既に/ });
  expectDL(wrap("let p = 1  x'[0] = p"), null, { re: /既に/ });
  expectDL(wrap("let x = 1  x'[0] = p"), null, { line: 3 });
  expectDL(wrap("let pi = 3  x'[0] = p"), null, { re: /既に/ });
  expectDL(wrap("let time = 3  x'[0] = p"), null, { re: /既に/ });
  expectDL('dim N = 2\nparam p = 1\nstate x[N]\nstep { for N in 0..2 { x\'[N] = p } }\nloss { loss = x[0] }', null, { line: 4, re: /既に/ });
});

test("プロトタイプ名を識別子に使っても内部例外にならない（'constructor' 'toString' 'hasOwnProperty' 'valueOf'）", () => {
  for (const nm of ['constructor', 'toString', 'hasOwnProperty', 'valueOf', 'isPrototypeOf', '__defineGetter__', 'prototype', 'length', 'name']) {
    // 配列名・dim 名・let 名として合法
    const p = AC.compile(`dim ${nm} = 2\nparam q[${nm}] = 1.5\nstate x[${nm}]\nstep { for i in 0..${nm} { let v = q[i]  x'[i] = x[i] + v } }\nloss { loss = x[${nm} - 1] }`);
    assert.strictEqual(p.dims[nm], 2);
    const p2 = AC.compile(`param ${nm}[2] = 1.5\nstate x[2]\nstep { for i in 0..2 { x'[i] = x[i] + ${nm}[i] } }\nloss { loss = x[1] }`);
    const m = new AC.Model(p2, { T: 2, engine: 'interp' });
    assert.strictEqual(m.rollout(), 3);
    assert.ok(m.has(nm));
    const p3 = AC.compile(wrap(`let ${nm} = 2.0  x'[0] = ${nm} * p`));
    assert.ok(p3.funcs.step);
    // 未宣言なら「宣言されていません」、関数としては「ありません」
    expectDL(wrap(`x'[0] = ${nm}`), null, { line: 3, re: /宣言されていません/ });
    expectDL(wrap(`x'[0] = ${nm}[0]`), null, { line: 3, re: /宣言されていません/ });
    expectDL(wrap(`${nm} = 1`), null, { line: 3, re: /宣言されていません/ });
    expectDL(wrap(`x'[0] = ${nm}(p)`), null, { line: 3, re: /関数/ });
    // 重複宣言は検出される
    expectDL(`param ${nm}\nparam ${nm}\nstep { } loss { loss = 1 }`, null, { line: 2, re: /既に/ });
    expectDL(`dim ${nm} = 1, ${nm} = 2\nstep { } loss { loss = 1 }`, null, { re: /重複/ });
  }
  // __proto__ も「未宣言の参照」「関数呼び出し」「ローカル変数」としては正しく扱われる
  expectDL(wrap("x'[0] = __proto__"), null, { re: /宣言されていません/ });
  expectDL(wrap("x'[0] = __proto__(p)"), null, { re: /関数/ });
  assert.ok(AC.compile(wrap("let __proto__ = 2.0  x'[0] = __proto__ * p")));
  // ホスト側 dims に余計なプロトタイプ名があっても無視される
  assert.ok(AC.compile('dim N\nstate x[N]\nstep { for i in 0..N { x\'[i] = 1 } }\nloss { loss = x[0] }', { dims: { N: 2, constructor: 5, toString: 1 } }));
});

test("bug: 定数式で Object.prototype の関数名を呼ぶと TypeError（DLError になるべき）", () => {
  for (const nm of ['hasOwnProperty', 'valueOf', '__proto__', 'isPrototypeOf', 'toLocaleString', 'propertyIsEnumerable']) {
    expectDL(`dim K = ${nm}(1)\nstep { } loss { loss = 1 }`, null, { line: 1, re: /関数/ });
    expectDL(`param q = ${nm}(1)\nstep { } loss { loss = 1 }`, null, { line: 1, re: /関数/ });
  }
});

test("bug: 定数式の toString(1) / constructor(1) が受理され、初期値が文字列やオブジェクトになる", () => {
  expectDL('const g = toString(1)\nstep { } loss { loss = g }', null, { line: 1, re: /関数/ });
  expectDL('const g = constructor(1)\nstep { } loss { loss = g }', null, { line: 1, re: /関数/ });
  expectDL('dim K = constructor(3)\nstep { } loss { loss = 1 }', null, { line: 1, re: /関数/ });
});

test("bug: '__proto__' という名前の dim / 配列は宣言しても登録されない", () => {
  // 宣言したのに使えない
  const p = AC.compile('dim __proto__ = 3\nparam W[__proto__] = 1\nstate x\nstep { x\' = x + W[2] }\nloss { loss = x }');
  assert.strictEqual(p.arrays.W.size, 3);
  const p2 = AC.compile('const __proto__ = 3\nstate x\nstep { x\' = x + __proto__ }\nloss { loss = x }');
  assert.ok(p2.funcs.step);
  // 重複が検出されない
  expectDL('dim __proto__ = 3, __proto__ = 4\nstep { } loss { loss = 1 }', null, { re: /重複/ });
  expectDL('const __proto__ = 3\nconst __proto__ = 4\nstep { } loss { loss = 1 }', null, { re: /既に/ });
});

test('非 ASCII・全角空白・日本語識別子', () => {
  const p = AC.compile('param 重み[2] = 1.5 "ラベル：重み"\nstate 位置[2]\nstep {　for i in 0..2 { 位置\'[i] = 位置[i] + 重み[i] }　}\nloss { loss = 位置[0] } // 終わり');
  assert.ok(p.arrays['重み'] && p.arrays['位置']);
  assert.ok(AC.compile('param 😀 = 1\nstate x\nstep { x\' = x + 😀 }\nloss { loss = x }'));
  expectDL('param 重み = 1\nstate x\nstep { x\' = x + 重さ }\nloss { loss = x }', null, { line: 3, re: /重さ/ });
  // 全角記号は演算子ではない → 位置つきのエラー（識別子の一部として読まれる）
  expectDL(wrap("x'[0] = p ＋ 1"), null, { line: 3 });
  expectDL(wrap("x'[0] = p；"), null, { line: 3 });
  // 孤立サロゲート・結合文字・RTL 制御文字でも内部例外にならない
  for (const s of ['\ud800', '\udfff', 'e\u0301', '\u202e', '\u200b', '\ufffd', '\u2028', '\u2029']) {
    compileOrDL(wrap(`x'[0] = p ${s} 1`));
    compileOrDL(`param ${s} = 1\nstep { } loss { loss = ${s} }`);
  }
});

test('ソースが文字列でなくても DLError', () => {
  for (const v of [null, undefined, 42, {}, [], true, NaN]) expectDL(v);
  assert.strictEqual(compileOrDL(['step { } loss { loss = 1 }']), 'ok'); // String() 化されて通る
  expectDL('step { } loss { loss = 1 }\ndim N', { dims: null });
});

test('深い入れ子・長い式（中程度）はハングせず処理される', () => {
  const t0 = Date.now();
  assert.strictEqual(compileOrDL(wrap(`x'[0] = ${'('.repeat(300)}p${')'.repeat(300)}`)), 'ok');
  assert.strictEqual(compileOrDL(wrap(`x'[0] = p${' + p'.repeat(500)}`)), 'ok');
  assert.strictEqual(compileOrDL(wrap(`x'[0] = ${'-'.repeat(500)}p`)), 'ok');
  assert.strictEqual(compileOrDL(wrap(`x'[0] = ${'p > 0 ? 1 : '.repeat(300)} 2`)), 'ok');
  assert.strictEqual(compileOrDL(wrap(`x'[0] = ${'sin('.repeat(300)}p${')'.repeat(300)}`)), 'ok');
  let s = '', e = '';
  for (let i = 0; i < 30; i++) { s += `for i${i} in 0..1 { `; e += '}'; }
  assert.strictEqual(compileOrDL(`param p = 0.5\nstate x[2]\ntemp f\nstep { ${s} f += p ${e} x'[0] = f }\nloss { loss = x[0] }`), 'ok');
  // 閉じ忘れの深い入れ子は位置つきエラー
  expectDL(wrap(`x'[0] = ${'('.repeat(300)}p`), null, { line: 3 });
  expectDL(`param p = 0.5\nstate x[2]\ntemp f\nstep { ${s} f += p  x'[0] = f }\nloss { loss = x[0] }`);
  // 大きいが平坦な入力（1 万文）
  let big = 'param p = 0.5\nstate x[2]\nstep {\n';
  for (let i = 0; i < 1500; i++) big += `  let a${i} = p * ${i} + 1\n`;
  big += "  x'[0] = a0 + a1499\n}\nloss { loss = x[0] }\n" + '// pad\n'.repeat(5000);
  assert.strictEqual(compileOrDL(big), 'ok');
  expectDL(big + '\n@', null, { line: big.split('\n').length + 1, col: 1 });
  assert.ok(Date.now() - t0 < 6000, `合計 ${Date.now() - t0}ms`);
});

test('bug: 極端に深い入れ子・長い式でスタックあふれ（RangeError）', () => {
  const run = src => {
    try { AC.compile(src); } catch (e) { assert.ok(e instanceof AC.DLError, `${e.name}: ${e.message}`); }
  };
  run(wrap(`x'[0] = ${'('.repeat(5000)}p${')'.repeat(5000)}`));
  run(wrap(`x'[0] = p${' + p'.repeat(20000)}`));
  run(wrap(`x'[0] = ${'-'.repeat(20000)}p`));
  run(`dim K = 1${' + 1'.repeat(20000)}\nstep { } loss { loss = 1 }`);
  let s = '', e = '';
  for (let i = 0; i < 3000; i++) { s += `for i${i} in 0..1 { `; e += '}'; }
  run(`param p = 0.5\nstate x[2]\ntemp f\nstep { ${s} f += p ${e} x'[0] = f }\nloss { loss = x[0] }`);
});

test('ファズ: 変異させた入力は「受理」か「位置つき DLError」のどちらか（内部例外・ハングなし）', () => {
  const rand = AC.mulberry32(20261215);
  const ri = n => Math.floor(rand() * n);
  const frags = ['{', '}', '(', ')', '[', ']', ',', ';', ':', '=', '+=', '-=', '+', '-', '*', '/', '%', '<', '>', '<=', '>=', '==', '!=', '&&', '||', '!', '?', '~', '..', "'",
    ' for ', ' in ', ' let ', ' var ', ' step ', ' loss ', ' dim ', ' const ', ' param ', ' state ', ' temp ', ' range ', ' int ', ' float ',
    ' x ', " x'", ' W ', ' f ', ' i ', ' j ', ' N ', ' s ', ' pi ', ' time ', ' sa ', ' 0 ', ' 1 ', ' 2.5 ', ' 1e3 ', ' -1 ', ' .5 ', ' 1..2 ', '"', '/*', '*/', '//', '\n',
    ' sin(', ' min(', ' clamp(', ' int(', ' select(', ' pow(', ' q ', ' 重 ', '\u0000', '@'];
  const t0 = Date.now();
  let ok = 0, dl = 0;
  for (let it = 0; it < 600; it++) {
    let s = OK_SRC;
    const nMut = 1 + ri(3);
    for (let k = 0; k < nMut; k++) {
      const at = ri(s.length + 1);
      const mode = ri(4);
      if (mode === 0) s = s.slice(0, at) + frags[ri(frags.length)] + s.slice(at);            // 挿入
      else if (mode === 1) s = s.slice(0, at) + s.slice(at + 1 + ri(6));                       // 削除
      else if (mode === 2) { const b = ri(s.length + 1); s = s.slice(0, Math.min(at, b)) + s.slice(Math.max(at, b)) + s.slice(Math.min(at, b), Math.max(at, b)); } // 入れ替え
      else s = s.slice(0, at);                                                                 // 切り詰め
    }
    if (compileOrDL(s) === 'ok') ok++; else dl++;
  }
  // 記号だけのランダム列
  for (let it = 0; it < 300; it++) {
    let s = '';
    const n = 1 + ri(40);
    for (let k = 0; k < n; k++) s += frags[ri(frags.length)];
    if (compileOrDL(s) === 'ok') ok++; else dl++;
  }
  assert.ok(dl > 300, `拒否 ${dl} / 受理 ${ok}`);
  assert.ok(Date.now() - t0 < 8000, `ファズに ${Date.now() - t0}ms`);
});

test("bug: 意味のない宣言が黙って受理される（int 定数の小数初期値・逆順の 'in'・loss'）", () => {
  expectDL('const k: int = 1.5\nstep { } loss { loss = 1 }', null, { line: 1 });
  expectDL('const k: int in 5..3\nstep { } loss { loss = 1 }', null, { line: 1 });
  expectDL("step { } loss { loss' = 1 }", null, { line: 1 });
});

test('不当な拒否: 先頭に BOM (U+FEFF) があるソース', () => {
  assert.ok(AC.compile('\uFEFFparam p = 1\nstate x\nstep { x\' = x + p }\nloss { loss = x }'));
});
