'use strict';
/* ∂L コンパイラの差分 fuzz の回帰試験（固定の種・少数・全体で 5 秒以内）。
 *   生成器・検査器・変異器の本体は test/helpers/fuzz.js。
 *   別の場所で回す時は環境変数 AC_CORE に src/core/index.js の絶対パスを入れる。
 *   大きく回す: node test/helpers/fuzz.js --pos 8000 --neg 6000 --core src/core/index.js --out <出力先>
 *   再現:       node test/helpers/fuzz.js --dump <種> / --dumpneg <種>
 * 下の「回帰」は 2026-12-15 の探索（正 8000・負 6000 本と手書きの探り）で見つけて直した不具合の最小再現。 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const AC = require(process.env.AC_CORE || path.join(__dirname, '..', 'src', 'core', 'index.js'));
const F = require('./helpers/fuzz.js');

const show = fs_ => fs_.slice(0, 3).map(f => `seed=${f.seed}${f.kind ? ' [' + f.kind + ']' : ''}\n  ${f.problems.slice(0, 4).join('\n  ')}\n${f.src}`).join('\n----\n');

test('正の fuzz 60 本: 全部コンパイルでき、JIT≡参照インタプリタ（ビット一致）、AD≡中心差分、T=1,2,7', () => {
  assert.deepStrictEqual(F.genProgram(7).src, F.genProgram(7).src, '生成器は再現可能');
  const r = F.runPositive(AC, 1, 60);
  assert.strictEqual(r.rejected, 0, '正しいはずのプログラムが拒否された: ' + JSON.stringify(r.rejects.slice(0, 3)));
  assert.strictEqual(r.internal, 0, show(r.failures));
  assert.strictEqual(r.withProblems, 0, show(r.failures));
  assert.ok(r.fdChecks > 600, '有限差分の照合が少なすぎる: ' + r.fdChecks);
  assert.ok(r.kinks < r.fdChecks * 0.05, `折れ目として除外した照合が多すぎる: ${r.kinks}/${r.fdChecks}`);
});

test('正の fuzz の被覆: 仕様の組み込み関数・演算子・宣言・文の形が 60 本の中に全部現れる', () => {
  const r = F.runPositive(AC, 1, 60, { Ts: [1] });
  const need = ['sin', 'cos', 'tanh', 'exp', 'log', 'sqrt', 'abs', 'floor', 'sigmoid', 'softplus', 'min', 'max', 'pow', 'atan2', 'hypot', 'clamp', 'sq', 'relu', 'select', 'int', 'float'].map(f => '字句:関数 ' + f)
    .concat(['dim', 'const', 'param', 'state', 'meter', 'temp', 'step', 'loss', 'let', 'var', 'for', 'in', 'range', 'int', 'float'].map(k => '字句:予約語 ' + k))
    .concat(['+', '-', '*', '/', '%', '<', '<=', '>', '>=', '==', '!=', '&&', '||', '!', '?', ':', '=', '+=', '-=', '..', '~'].map(p => '字句:記号 ' + p))
    .concat(["字句:名前'", '字句:pi', '字句:time', '字句:ラベル文字列']);
  const missing = need.filter(k => !r.tok[k]);
  assert.deepStrictEqual(missing, []);
  const needGen = ["読む:x'（次時刻の読み戻し）", '読む:temp', '読む:var', '読む:let(bool)', '読む:int 配列（間接添字の元）', '添字:clamp(int(float式), 0, n-1)', '死んだループ内の検査されない添字',
    'for:0 回ループ (0..Z)', 'for:0 回ループ (2..1)', 'for:三角ループ (0..i + 1)', 'for:int 定数の境界 (nlo..nhi)', 'for:float に依存する回数 (0..clamp(int(…), 0, N))', 'for:深さ 3',
    'var +=（宣言と同じブロック＝昇格される）', 'var +=（内側のループから＝昇格されない）', 'var -=（内側のループから＝昇格されない）', 'var に int を累積',
    "書く:x'[i, j] = （2 重ループ）", "書く:x'[i, 定数] = を並べる", "書く:x'[定数] = を並べる", '書く:temp[i] = （ループ）', '書く:loss =', '書く:loss +=', 'dim:ホストのみ', 'dim:ホスト上書き'];
  assert.deepStrictEqual(needGen.filter(k => !r.feat[k]), []);
});

test('負の fuzz 250 本: 1 か所壊したプログラムは DLError（行:列つき）か、通るなら実行しても健全', () => {
  const r = F.runNegative(AC, 1, 250);
  assert.strictEqual(r.internal, 0, 'DLError 以外の例外:\n' + show(r.failures));
  assert.strictEqual(r.stillValidProblems, 0, '通ってしまって実行時に壊れる:\n' + show(r.failures));
  assert.strictEqual(r.slow, 0, show(r.failures));
  assert.ok(r.dlerror > 200, 'DLError になった数が少なすぎる: ' + r.dlerror);
  // 位置なしの DLError は 1 本も無いこと
  assert.deepStrictEqual(r.noPosList, []);
  assert.strictEqual(r.noPos, 0);
});

test('字句列の往復: lex → 文字列 → compile で loss と勾配がビット一致（20 本）', () => {
  for (let seed = 1; seed <= 20; seed++) assert.strictEqual(F.roundTrip(AC, seed), null, 'seed ' + seed);
});

// ---- 見つけて直した不具合の最小再現（回帰試験） ----
const model = (src, T, dims) => new AC.Model(AC.compile(src, { dims: dims || {} }), { T: T || 1 });

test('回帰: time を使うプログラムでも backwardWorld の ∂loss/∂dt が中心差分と合う（time = t0 + t·dt の経路）', () => {
  const m = model(`
const dt = 0.1
param p = 1
state x
step { x' = x + p * sin(3.0 * time) }
loss { loss = x }`, 5);
  const r = m.gradCheckConst('dt');
  assert.ok(r.relErr < 1e-5, `ad=${r.ad} fd=${r.fd}`);
});

test('回帰: 巨大な dim / in 値域は、宣言の行:列つきの DLError になる', () => {
  for (const src of [
    `dim N = 1e16\nparam p = 1\nstate x\nstep { x' = x + p * N }\nloss { loss = x }`,
    `const j: int in 0..1e17\nparam p = 1\nstate x\nstep { x' = x + p * j }\nloss { loss = x }`,
  ]) {
    assert.throws(() => AC.compile(src), e => { assert.ok(e instanceof AC.DLError); assert.ok(e.line > 0 && e.col > 0, '位置なし: ' + e.message); assert.match(e.message, /^\d+:\d+: /); return true; });
  }
});

test('回帰: pow(a, b) の b = 0 では ∂a = 0（a = 0 でも NaN にならない）', () => {
  const m = model(`
param p = 0.0
state x
step { x' = x + pow(p, 0.0) + p }
loss { loss = x }`);
  assert.strictEqual(m.rollout(), 1);
  assert.strictEqual(m.backward()[0], 1);
});

test('回帰: int に -0 は無い（-0、0 * (0 - 1)、実行時の k * (0 - 1) で割っても +Infinity）', () => {
  for (const e of ['-0', '0 * (0 - 1)', 'k * (0 - 1)']) {
    const m = model(`
const k: int in 0..3
param p = 1
state x
step { x' = x + p / (${e}) }
loss { loss = x }`);
    assert.strictEqual(m.rollout(), Infinity, e);
  }
});

test('回帰: 改行が CR だけのソースでも // コメントは行末で終わる', () => {
  assert.doesNotThrow(() => AC.compile("param p = 1 // 注釈\rstate x\rstep { x' = x + p }\rloss { loss = x }"));
});

// ---- 上の 4 件の直しの境目（2026-12-15 に足した試験） ----
const TAIL = `\nparam p = 1\nstate x\nstep { x' = x + p * V }\nloss { loss = x }`;
const posErr = (fn, line, re) => assert.throws(fn, e => {
  assert.ok(e instanceof AC.DLError, String(e));
  assert.match(e.message, /^\d+:\d+: /);
  assert.ok(e.col > 0, '桁なし: ' + e.message);
  assert.strictEqual(e.line, line, e.message);
  assert.match(e.message, re);
  return true;
});

test('dim と in 値域の上限: 32 ビットの端までは通り、超えると宣言の行でエラー', () => {
  assert.doesNotThrow(() => AC.compile('// 1 行目\ndim V = 2147483647' + TAIL));
  posErr(() => AC.compile('// 1 行目\ndim V = 2147483648' + TAIL), 2, /dim 'V' が大きすぎます/);
  posErr(() => AC.compile('// 1 行目\n\ndim V' + TAIL, { dims: { V: 1e16 } }), 3, /dim 'V' が大きすぎます/);   // ホストが与えた値でも同じ
  assert.doesNotThrow(() => AC.compile('const V: int in -2147483648..2147483648' + TAIL));
  posErr(() => AC.compile('// 1 行目\nconst V: int in 0..2147483649' + TAIL), 2, /32 ビット整数の範囲を超えています/);
  posErr(() => AC.compile('// 1 行目\nconst V: int in -2147483649..0' + TAIL), 2, /32 ビット整数の範囲を超えています/);
  // 宣言は通るが式の値域が 2^53 を超える時は、その式の位置で止まる
  posErr(() => AC.compile(`dim V = 2147483647\nparam p = 1\nstate x\nstep {\n  x' = x + p * (V * V * V)\n}\nloss { loss = x }`), 5, /整数の値域が大きくなりすぎます|整数の定数演算の結果が大きすぎます/);
  posErr(() => AC.compile(`const V: int\nparam p = 1\nstate x\nstep {\n  x' = x + p * (V * V * V)\n}\nloss { loss = x }`), 5, /整数の値域が大きくなりすぎます/);
});

test('int に -0 は無い: 畳み込み・JIT・参照インタプリタのどれでも 1 / (int の 0) は +∞', () => {
  const exprs = ['-0', '0 * (0 - 1)', '(0 - 3) % 3', 'Z', '-Z', 'k * (0 - 1)', '(0 - 1) * k', '-k', '(k - 3) % 3', 'int(-0.0)', 'int(0.0 * (0.0 - p))',
    'max(-k, 0 * (0 - 1))', 'clamp(int(0.0 * (0.0 - p)), 0, 3)', '(n * k) % 2', 'abs(-k)', 'k - k', 'k > 5 ? 1 : -k'];
  for (const e of exprs) {
    for (const engine of ['jit', 'interp']) {
      const m = new AC.Model(AC.compile(`
dim Z = 0 * (0 - 1)
const k: int in 0..3
const n: int in -4..0 = -2
param p = 1
state x
step { x' = x + p / (${e}) }
loss { loss = x }`), { T: 1, engine });
      assert.strictEqual(m.rollout(), Infinity, `${e} [${engine}]`);
    }
  }
  // float の -0.0 はそのまま（int だけを正規化する）
  const mf = model(`param p = 1\nstate x\nstep { x' = x + p / (0.0 * (0.0 - p)) }\nloss { loss = x }`);
  assert.strictEqual(mf.rollout(), -Infinity);
});

test('int の -0 の正規化は、-0 になり得ない計算（非負どうしの添字計算）の JIT を変えない', () => {
  const prog = AC.compile(`
dim N = 3, M = 2
const k: int in 0..3
const n: int in -4..0 = -2
param w[N, M] = 0.5
state x
step {
  var s = 0.0
  for i in 0..N { for j in 0..M { s += w[i, j] * float(i * M + j) } }
  x' = x + s + float(k * n) + float((n + k) % 2) + float(-k)
}
loss { loss = x }`);
  const js = AC.jit(prog.funcs.step).source;
  assert.doesNotMatch(js, /= v\d+ \* 2 \+ 0;/, '非負の i * M に + 0 が付いている');
  assert.match(js, /\* v\d+ \+ 0;/, 'k * n（0 × 負があり得る）は + 0 で正規化する');
  assert.match(js, /% 2 \+ 0;/, '(n + k) % 2（被除数が負になり得る）は + 0 で正規化する');
  assert.match(js, /= 0 - v\d+;/, '-k（k = 0 があり得る）は 0 - k で計算する');
});

test('pow(a, b) の b = 0: 実行時に 0 になる b（int 定数・float 定数）でも ∂a = 0、JIT と参照インタプリタで同じ', () => {
  for (const [decl, b] of [['', '0.0'], ['', '0'], ['const k: int in 0..3', 'k'], ['const c = 0.0', 'c'], ['', '0.0 * (0.0 - 1.0)']]) {
    for (const engine of ['jit', 'interp']) {
      const m = new AC.Model(AC.compile(`${decl}\nparam p = 0.0\nstate x\nstep { x' = x + pow(p, ${b}) + p }\nloss { loss = x }`), { T: 1, engine });
      assert.strictEqual(m.rollout(), 1, `${b} [${engine}]`);
      assert.strictEqual(m.backward()[0], 1, `${b} [${engine}]`);
    }
  }
  // b ≠ 0 の勾配は変わらない: d/dp pow(p, 3) @ p = 2 は 12
  const m = model(`param p = 2.0\nstate x\nstep { x' = x + pow(p, 3.0) }\nloss { loss = x }`);
  m.rollout();
  assert.strictEqual(m.backward()[0], 12);
});

test('改行: CR 単独・CRLF・U+2028・U+2029 でも // コメントは行末で終わり、行番号が進む（CRLF は 1 行）', () => {
  const lines = ['param p = 1 // 注釈', 'state x // 注釈 2', "step { x' = x + q }", 'loss { loss = x }'];
  for (const [name, nl] of [['LF', '\n'], ['CR', '\r'], ['CRLF', '\r\n'], ['U+2028', ' '], ['U+2029', ' ']]) {
    assert.throws(() => AC.compile(lines.join(nl)), e => {
      assert.ok(e instanceof AC.DLError, name);
      assert.match(e.message, /'q' は宣言されていません/, name + ': ' + e.message);
      assert.strictEqual(e.line, 3, name + ': ' + e.message);
      assert.strictEqual(e.col, 17, name + ': ' + e.message);
      return true;
    });
    const ok = AC.compile(lines.join(nl).replace('+ q', '+ p'));
    assert.deepStrictEqual(ok.funcs.step.body.filter(st => st.s === 'store').map(st => st.line), [3], name + ': IR の line');
  }
  // 混在: CR, CRLF, LF, U+2028 の順に 1 行ずつ
  assert.throws(() => AC.compile("// a\r// b\r\n// c\n// d param p = 1\nstate x\nstep { x' = x + q }\nloss { loss = x }"), e => e instanceof AC.DLError && e.line === 7);
  // 文字列（ラベル）も行をまたげない
  assert.throws(() => AC.compile('const c = 1 "ラベル\rparam p = 1\rstate x\rstep { x\' = x + p }\rloss { loss = x }'), e => e instanceof AC.DLError && e.line === 1 && /文字列が閉じていません/.test(e.message));
});
