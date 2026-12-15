'use strict';
/* 定式化の比較実験（使い捨て）。node experiments/variants.js <name> */
const B = require('./build_objectives.js');
const get = (id) => B.DEFS.find((d) => d.id === id);
const run = (label, o, consts) => {
  const t0 = Date.now();
  const src = B.makeSource(o);
  const runs = B.train(o, src, 200, consts);
  for (const r of runs) console.log(label.padEnd(16), r.body.padEnd(8), 'seed', r.seed, 'loss', r.loss0, '->', r.lossBest, 'div', r.diverged, JSON.stringify(r.metrics));
  console.log(label, (Date.now() - t0) + 'ms');
};
const which = process.argv[2];
if (which === 'tall1') run('tall wair1', get('tall'), { wair: 1 });
if (which === 'tall2') run('tall wair2', get('tall'));
if (which === 'eco0') run('eco w0', get('eco'), { weff: 0 });
if (which === 'eco2') run('eco w2', get('eco'), { weff: 2 });
if (which === 'eco3') run('eco w3', get('eco'), { weff: 3 });
if (which === 'ecoratio') {
  const o = Object.assign({}, get('eco'), {
    consts: 'const ebase = 0.5    range 0.1..3     "基礎代謝"\n',
    loss: `// ---- 目的: 使ったエネルギーあたりの距離（燃費）----
loss {
  var sx = 0.0
  for i in 0..N { sx += x[i] }
  loss = -(sx / N) / (ebase + effort)
}
`,
  });
  run('eco ratio', o);
}
if (which === 'target') run('target', get('target'));
