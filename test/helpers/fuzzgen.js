'use strict';
/* 規律を満たす ∂L プログラムの乱数生成器（seed 固定で再現可能）。
 * 必ず含むもの: 入れ子ループ / var（内側ループで累積・外側 var を二重ループで累積）/ gather・scatter（int 配列経由）
 *              / temp の多段受け渡し (h → g, f → g, A → g, u → tot) / 2 次元 param (W[M,N], V[N,M]) / x' の読み戻し。 */
const { AC } = require('./adcheck.js');

function genProgram(seed, opts) {
  opts = opts || {};
  const smooth = opts.smooth !== false;
  const rnd = AC.mulberry32(seed * 2654435761 + 12345);
  const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const pick = arr => arr[Math.floor(rnd() * arr.length)];
  const chance = p => rnd() < p;
  const num = () => (ri(-15, 15) / 10 + 0.05).toFixed(2);
  const N = ri(2, 5), M = ri(2, 4), S = ri(2, 6);

  function E(depth, atoms) {
    if (depth <= 0 || chance(0.18)) return chance(0.85) ? pick(atoms) : num().replace(/^-(.*)$/, '(-$1)');
    const a = () => E(depth - 1, atoms);
    const sm = [
      () => `(${a()} + ${a()})`, () => `(${a()} - ${a()})`, () => `(${a()} * ${a()})`, () => `(${a()} * ${a()})`,
      () => `(${a()} / (1.5 + sq(${a()})))`, () => `sin(${a()})`, () => `cos(${a()})`, () => `tanh(${a()})`,
      () => `sigmoid(${a()})`, () => `softplus(${a()})`, () => `exp(0.3 * tanh(${a()}))`, () => `log(1.2 + sq(${a()}))`,
      () => `sqrt(0.7 + sq(${a()}))`, () => `sq(tanh(${a()}))`, () => `(-${a()})`, () => `atan2(${a()}, 1.5 + sq(${a()}))`,
      () => `hypot(${a()}, 0.8 + sq(${a()}))`, () => `pow(1.3 + sq(${a()}), tanh(${a()}))`, () => `pow(tanh(${a()}), 2.0)`,
      () => `(${num().replace('-', '')} * ${a()})`, () => `(${a()} * c0)`, () => `(${a()} + 0.5 * sin(31.0 * time))`,
    ];
    const ns = [
      () => `abs(${a()})`, () => `min(${a()}, ${a()})`, () => `max(${a()}, ${a()})`, () => `relu(${a()})`,
      () => `clamp(${a()}, -0.3, 0.4)`, () => `(${a()} > ${a()} ? ${a()} : ${a()})`, () => `select(${a()} < ${a()}, ${a()}, ${a()})`,
      () => `(${a()} % 0.83)`, () => `(floor(${a()} * 3.0) * 0.1 + ${a()})`, () => `(${a()} >= 0.1 && ${a()} < 0.6 ? ${a()} : ${a()})`,
      () => `(!(${a()} <= ${a()}) || ${a()} > 0.0 ? ${a()} : ${a()})`, () => `sqrt(abs(${a()}) + 0.05)`,
    ];
    return !smooth && chance(0.35) ? pick(ns)() : pick(sm)();
  }
  const D = () => ri(1, 3);

  const useA = chance(0.6), useU = chance(0.6), useK = chance(0.5), scatY = chance(0.3), revIdx = chance(0.5);
  const L = [];
  L.push('dim N, M, S');
  L.push('const c0 = 0.7');
  L.push('const ia[S]: int in 0..N, ib[S]: int in 0..N, ic[S]: int in 0..M');
  L.push('const cw[S]');
  L.push('param W[M, N] ~ 0.5');
  L.push('param V[N, M] ~ 0.5');
  L.push('param b1[M] = 0.137');   // 0.1 などの丸い値は式中のしきい値と厳密に一致して折れ点を踏むので避ける
  L.push('param r[S] ~ 0.5');
  L.push('param q = 0.291');
  L.push('state x[N], y[N], z[M]');
  L.push('temp h[M], f[N], g[N], u[S], A[M, N], k0[2], lw[N]');
  L.push('step {');
  // A: 密結合層（入れ子ループ + var + 2 次元 param）
  L.push('  for m in 0..M {');
  L.push(`    var a = ${chance(0.5) ? 'b1[m]' : E(1, ['b1[m]', 'z[m]', 'q'])}`);
  L.push(`    for i in 0..N { a += W[m, i] * ${E(D(), ['x[i]', 'y[i]', 'z[m]', revIdx ? 'x[N - 1 - i]' : 'y[(i + 1) % N]'])} }`);
  if (chance(0.5)) L.push(`    a ${chance(0.5) ? '+=' : '-='} ${E(D(), ['z[m]', 'b1[m]', 'q'])}`);
  L.push(`    h[m] = ${E(1, ['a'])}`);
  L.push('  }');
  if (useA) {
    L.push(`  for m in 0..M { for i in 0..N { A[m, i] = ${E(D(), ['W[m, i]', 'x[i]', 'z[m]', 'V[i, m]'])} } }`);
  }
  // B: gather / scatter
  L.push('  for s in 0..S {');
  L.push('    let i = ia[s]');
  L.push('    let j = ib[s]');
  L.push(`    let d = ${E(D(), ['x[i]', 'x[j]', 'y[i]', 'y[j]', 'cw[s]', 'r[s]', '(x[j] - x[i])'])}`);
  L.push(`    f[i] += d`);
  L.push(`    f[j] -= ${E(D(), ['d', 'x[j]', 'r[s]', 'h[ic[s]]'])}`);
  if (useU) L.push(`    u[s] = ${E(D(), ['d', 'h[ic[s]]', 'z[ic[s]]', 'r[s]'])}`);
  L.push('  }');
  // C: 2 段目の temp（h, f, A → g）
  L.push('  for i in 0..N {');
  L.push('    var a2 = 0.0');
  L.push(`    for m in 0..M { a2 += V[i, m] * ${E(D(), ['h[m]', 'f[i]', useA ? 'A[m, i]' : 'W[m, i]', 'x[i]'])} }`);
  L.push(`    g[i] = ${E(D(), ['a2', 'f[i]', 'x[i]', 'y[i]'])}`);
  L.push('  }');
  // D: 外側の var を二重ループの内側で累積
  L.push(`  var tot = ${E(1, ['q', 'c0'])}`);
  L.push(`  for i in 0..N { for m in 0..M { tot += ${E(D(), ['g[i]', 'h[m]', 'W[m, i]', 'V[i, m]'])} } }`);
  if (useU) L.push(`  for s in 0..S { tot += u[s] * r[s] }`);
  if (chance(0.4)) L.push(`  tot -= ${E(1, ['q', 'g[0]', 'h[M - 1]'])}`);
  L.push('  let mean = tot / (N * M)');
  if (useK) {
    L.push(`  k0[0] = ${E(D(), ['mean', 'q', 'g[1]'])}`);
    L.push(`  k0[1] = ${E(D(), ['mean', 'h[0]', 'f[N - 1]'])}`);
  }
  const kx = useK ? ['k0[0]', 'k0[1]', 'k0[i % 2]'] : [];
  // E: 状態更新（x' の読み戻しつき）
  L.push('  for i in 0..N {');
  L.push(`    let e1 = ${E(D(), ['g[i]', 'mean', 'x[i]', 'y[i]', 'f[i]'].concat(kx))}`);
  L.push(`    x'[i] = 0.7 * x[i] + 0.3 * tanh(e1)`);
  L.push('  }');
  if (scatY) {
    L.push(`  for s in 0..S { y'[ia[s]] += 0.2 * tanh(${E(D(), ["x'[ib[s]]", 'y[ia[s]]', 'g[ib[s]]', 'r[s]'])})`);
    L.push(`    y'[ib[s]] -= 0.1 * y[ib[s]] * cw[s] }`);
  } else {
    L.push(`  for i in 0..N { y'[i] = 0.6 * y[i] + 0.4 * tanh(${E(D(), ["x'[i]", "x'[(i + 1) % N]", 'g[i]', 'y[i]', 'mean'])}) }`);
  }
  L.push(`  for m in 0..M { z'[m] = 0.5 * z[m] + 0.5 * tanh(${E(D(), ['h[m]', 'z[m]', 'mean', "x'[clamp(m, 0, N - 1)]", "y'[min(m, N - 1)]"])}) }`);
  L.push('}');
  L.push('loss {');
  const lossKind = ri(0, 2);
  if (lossKind === 0) {
    L.push('  var s = 0.0');
    L.push(`  for i in 0..N { s += ${E(D(), ['x[i]', 'y[i]', 'q'])} }`);
    L.push(`  for m in 0..M { s += ${E(D(), ['z[m]', 'b1[m]'])} }`);
    L.push('  loss = s / N');
  } else if (lossKind === 1) {
    L.push(`  for i in 0..N { loss += ${E(D(), ['x[i]', 'y[i]', 'q'])} }`);
    L.push(`  for m in 0..M { loss -= 0.5 * ${E(D(), ['z[m]', 'b1[m]'])} }`);
    L.push(`  loss += ${E(1, ['q', 'z[0]'])}`);
  } else {
    L.push(`  for i in 0..N { lw[i] = ${E(D(), ['x[i]', 'y[i]', 'q'])} }`);
    L.push('  var s = 0.0');
    L.push(`  for i in 0..N { for j in 0..N { s += lw[i] * lw[j] * (i == j ? 1.0 : 0.25) } }`);
    L.push(`  for m in 0..M { s += z[m] * ${E(1, ['z[m]', 'b1[m]'])} }`);
    L.push('  loss = s');
  }
  L.push('}');

  const rv = n => Array.from({ length: n }, () => rnd() * 2 - 1);   // 丸めない（同じ値が 2 つ出ると min/max が厳密な同点＝折れ点になる）
  const rk = (n, hi) => Array.from({ length: n }, () => ri(0, hi - 1));
  return {
    seed, smooth,
    src: L.join('\n') + '\n',
    dims: { N, M, S },
    T: ri(2, 5),
    set: { x: rv(N), y: rv(N), z: rv(M), ia: rk(S, N), ib: rk(S, N), ic: rk(S, M), cw: rv(S) },
  };
}

module.exports = { genProgram };
