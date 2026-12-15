'use strict';
// 勾配の正しさ（AD と有限差分）: 初期点と学習後の点
const L = require('./lib.js');
for (const id of ['hopper', 'wheel']) {
  const lab = L.AC.createLab({ body: L.bodyOf(id), T: 500, seed: 1 });
  const a = lab.model.gradCheck({ eps: 1e-6 });
  for (let i = 0; i < 60; i++) lab.trainer.step();
  const b = lab.model.gradCheck({ eps: 1e-6 }), c = lab.model.gradCheck({ eps: 1e-8 });
  const short = L.AC.createLab({ body: L.bodyOf(id), T: 100, seed: 1 }).model.gradCheck({ eps: 1e-6 });
  console.log('GC', id, 'init relErr', a.relErr.toExponential(2), '| after60 eps1e-6', b.relErr.toExponential(2), 'ad', b.ad.toExponential(2), 'fd', b.fd.toExponential(2), '| eps1e-8', c.relErr.toExponential(2), '| T=100 init', short.relErr.toExponential(2));
}
