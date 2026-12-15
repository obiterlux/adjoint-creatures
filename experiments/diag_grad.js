'use strict';
// 勾配ノルムと損失の揺れの診断（既定設定）
const L = require('./lib.js');
for (const id of ['hopper', 'dog', 'wheel']) {
  const lab = L.AC.createLab({ body: L.bodyOf(id), T: 500, seed: 1 });
  const gn = [], ds = [];
  for (let i = 0; i < 150; i++) { const r = lab.trainer.step(); gn.push(r.gnorm); ds.push(-r.loss); }
  const q = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(p * (s.length - 1))]; };
  const f = v => v.toExponential(2);
  console.log('DIAG', id, 'gnorm q10/q50/q90/max', f(q(gn, .1)), f(q(gn, .5)), f(q(gn, .9)), f(q(gn, 1)), '| dist iters 0,10,..', ds.filter((_, i) => i % 10 === 0).map(v => v.toFixed(2)).join(' '), '| best', (-lab.trainer.best.loss).toFixed(2));
}
