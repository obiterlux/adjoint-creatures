// 手元確認用: コンパイル → JIT/参照インタプリタ一致 → 有限差分との勾配照合 → 学習
'use strict';
const AC = require('../src/core/index.js');
const name = process.argv[2] || 'galloper';
const iters = +(process.argv[3] || 60);
const T = +(process.argv[4] || 500);

const body = AC.creature.build(AC.creature.preset(name));
let t0 = Date.now();
const lab = AC.createLab({ body, T, seed: 3 });
console.log(`compile+jit ${Date.now() - t0}ms  N=${body.N} S=${body.S} nP=${lab.model.nP} nS=${lab.model.nS} nW=${lab.model.nW}`, lab.program.stats);

// JIT vs 参照インタプリタ
const li = AC.createLab({ body, T: 40, seed: 3, engine: 'interp' });
const lj = AC.createLab({ body, T: 40, seed: 3 });
const a = li.model.rollout(), b = lj.model.rollout();
li.model.backward(); lj.model.backward();
let dg = 0, gn = 0;
for (let i = 0; i < li.model.nP; i++) { dg = Math.max(dg, Math.abs(li.model.G[i] - lj.model.G[i])); gn = Math.max(gn, Math.abs(lj.model.G[i])); }
console.log(`interp loss ${a}  jit loss ${b}  |Δgrad|max ${dg} (|grad|max ${gn})`);

// 勾配照合（短い地平と本番の地平）
for (const TT of [40, 150]) {
  const l = AC.createLab({ body, T: TT, seed: 3 });
  for (const eps of [1e-5, 1e-7]) console.log(`gradcheck T=${TT} eps=${eps}`, l.model.gradCheck({ eps }));
}

t0 = Date.now();
for (let i = 0; i < iters; i++) {
  const r = lab.trainer.step();
  if (i % 10 === 0 || i === iters - 1) console.log(`iter ${i} loss ${r.loss.toFixed(4)} |g| ${r.gnorm.toExponential(2)}${r.diverged ? ' DIVERGED' : ''}`);
}
const ms = Date.now() - t0;
console.log(`${iters} iters in ${ms}ms (${(ms / iters).toFixed(1)} ms/iter), best ${lab.trainer.best.loss.toFixed(4)}`);
