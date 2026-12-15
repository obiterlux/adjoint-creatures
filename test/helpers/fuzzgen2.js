'use strict';
/* 第 2 の生成器: 文の並び自体を乱数で決める「自由形」。
 * トップレベルに let / var(+入れ子ループでの累積) / temp の '=' 埋め / temp への '+=' 散布 を乱数個並べ、
 * 後ろの文ほど前の文の結果（スカラ・temp）を読む。最適化（CSE / var 昇格 / copy 伝播 / DCE）と随伴生成の組合せを狙う。 */
const { AC } = require('./adcheck.js');

function genChain(seed) {
  const rnd = AC.mulberry32(seed * 40503 + 977);
  const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const pick = arr => arr[Math.floor(rnd() * arr.length)];
  const chance = p => rnd() < p;
  const N = ri(2, 4);
  let uid = 0;
  const nm = p => p + (uid++);

  function E(depth, atoms) {
    if (depth <= 0 || chance(0.2)) return chance(0.9) ? pick(atoms) : (ri(1, 19) / 10 + 0.03).toFixed(2);
    const a = () => E(depth - 1, atoms);
    return pick([
      () => `(${a()} + ${a()})`, () => `(${a()} - ${a()})`, () => `(${a()} * ${a()})`, () => `(${a()} * ${a()})`,
      () => `sin(${a()})`, () => `cos(${a()})`, () => `tanh(${a()})`, () => `(${a()} / (1.5 + sq(${a()})))`,
      () => `sigmoid(${a()})`, () => `sqrt(0.6 + sq(${a()}))`, () => `(-${a()})`, () => `softplus(${a()})`,
      () => `log(1.3 + sq(${a()}))`, () => `atan2(${a()}, 1.4 + sq(${a()}))`, () => `(0.5 * ${a()})`,
    ])();
  }
  const scal = ['q', 'x[0]', `x[${N - 1}]`, 'p[0]', 'c0'];   // トップレベルで読めるスカラ
  const temps = [];                                            // 書き終わった temp の名前
  const allTemps = ['t0', 't1', 't2', 't3', 't4', 't5'];
  let nextTemp = 0;
  const iAtoms = v => ['x[' + v + ']', 'p[' + v + ']', `x[(${v} + 1) % N]`, `x[N - 1 - ${v}]`].concat(temps.map(t => `${t}[${v}]`), temps.length ? [`${temps[temps.length - 1]}[ix[${v}]]`] : [], [`x[ix[${v}]]`]);
  const ijAtoms = (i, j) => [`W[${i}, ${j}]`, `W[${j}, ${i}]`].concat(iAtoms(j), iAtoms(i));
  const L = [];
  const nStmt = ri(3, 8);
  for (let k = 0; k < nStmt; k++) {
    const kind = ri(0, 3);
    if (kind === 0) {
      const n = nm('s');
      L.push(`  let ${n} = ${E(ri(1, 3), scal.concat(temps.map(t => `${t}[${ri(0, N - 1)}]`)))}`);
      scal.push(n);
    } else if (kind === 1) {
      const v = nm('v');
      L.push(`  var ${v} = ${E(1, scal)}`);
      if (chance(0.4)) L.push(`  ${v} ${chance(0.5) ? '+=' : '-='} ${E(1, scal)}`);
      const inner = chance(0.7), l = nm('l');
      L.push(`  for i in 0..N {`);
      if (chance(0.5)) { L.push(`    let ${l} = ${E(2, iAtoms('i').concat(scal))}`); L.push(`    ${v} += ${l} * ${E(1, iAtoms('i'))}`); }
      else L.push(`    ${v} ${chance(0.5) ? '+=' : '-='} ${E(2, iAtoms('i').concat(scal))}`);
      if (inner) {
        const deep = chance(0.4);
        L.push(`    for j in ${chance(0.3) ? 'i' : '0'}..N { ${v} += ${E(2, ijAtoms('i', 'j'))}${deep ? `\n      for k in 0..j + 1 { ${v} -= 0.1 * ${E(1, ijAtoms('j', 'k'))} }` : ''} }`);
      }
      L.push('  }');
      if (chance(0.4)) L.push(`  ${v} += ${E(1, scal)}`);
      scal.push(v);
    } else if (kind === 2 && nextTemp < allTemps.length) {
      const t = allTemps[nextTemp++], l = nm('l'), w = nm('w');
      const extra = [];
      L.push('  for i in 0..N {');
      if (chance(0.6)) { L.push(`    let ${l} = ${E(2, iAtoms('i').concat(scal))}`); extra.push(l); }
      if (chance(0.6)) {
        L.push(`    var ${w} = ${chance(0.5) ? '0.0' : E(1, iAtoms('i').concat(extra))}`);
        L.push(`    for j in 0..N { ${w} += ${E(2, ijAtoms('i', 'j').concat(extra))} }`);
        if (chance(0.3)) L.push(`    ${w} -= ${E(1, iAtoms('i').concat(extra))}`);
        extra.push(w);
      }
      L.push(`    ${t}[i] = ${E(2, iAtoms('i').concat(scal, extra, extra))}`);
      L.push('  }');
      temps.push(t);
    } else if (nextTemp < allTemps.length) {
      const t = allTemps[nextTemp++];
      const idx = pick(['j', '(i + j) % N', 'ix[j]', 'N - 1 - i', 'ix[(i + j) % N]']);
      L.push(`  for i in 0..N { for j in 0..N { ${t}[${idx}] += ${E(2, ijAtoms('i', 'j').concat(scal))} } }`);
      if (chance(0.4)) L.push(`  ${t}[${ri(0, N - 1)}] += ${E(1, scal)}`);
      temps.push(t);
    }
  }
  L.push(`  for i in 0..N { x'[i] = 0.6 * x[i] + 0.4 * tanh(${E(2, iAtoms('i').concat(scal, scal))}) }`);
  const src = `dim N
const c0 = 0.7
const ix[N]: int in 0..N
param p[N] ~ 0.5
param W[N, N] ~ 0.5
param q = 0.291
state x[N]
temp t0[N], t1[N], t2[N], t3[N], t4[N], t5[N]
step {
${L.join('\n')}
}
loss {
  var s = 0.0
  for i in 0..N { s += ${E(2, ['x[i]', 'p[i]', 'q'])} + x[i] * (i + 1) }
  loss = s
}
`;
  return {
    seed, src, dims: { N }, T: ri(2, 4),
    set: { x: Array.from({ length: N }, () => rnd() * 2 - 1), ix: Array.from({ length: N }, () => ri(0, N - 1)) },
  };
}

module.exports = { genChain };
