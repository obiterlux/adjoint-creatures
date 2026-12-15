'use strict';
// 外側ループ(cfg={}) が AC.Trainer と同じ結果になることの確認
const L = require('./lib.js');
for (const id of ['hopper', 'wheel']) {
  const a = L.AC.createLab({ body: L.bodyOf(id), T: 500, seed: 2 });
  for (let i = 0; i < 40; i++) a.trainer.step();
  const b = L.makeLab(id, 2, {}); const r = L.train(b, {}, [40]);
  console.log(id, 'trainer', -a.trainer.best.loss, 'mine', r.dist[0], 'same', Math.abs(-a.trainer.best.loss - r.dist[0]) < 1e-12);
}
for (const c of L.CANDIDATES) { const b = L.bodyOf(c.id); if (b.N > 30 || b.S > 80) console.log('OVER LIMIT', c.id, b.N, b.S); }
