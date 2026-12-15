'use strict';
// 使い方: node eval_body.js <bodyId> [cfgJSON] [tag]  → results/eval_<tag>_<bodyId>.json
const fs = require('fs'), path = require('path');
const L = require('./lib.js');
const id = process.argv[2], cfg = process.argv[3] ? JSON.parse(process.argv[3]) : {}, tag = process.argv[4] || 'base';
const seeds = cfg.seeds || [1, 2, 3], marks = [150, 400];
const t0 = Date.now(); const out = { id, cfg, tag, seeds, dist150: [], dist400: [], div: [], gaits: [], words: [] };
const b = L.bodyOf(id); out.N = b.N; out.S = b.S; out.muscles = Array.from(b.muscle).reduce((a, v) => a + v, 0);
for (const seed of seeds) {
  const lab = L.makeLab(id, seed, cfg);
  const r = L.train(lab, cfg, marks);
  out.dist150.push(+r.dist[0].toFixed(2)); out.dist400.push(+r.dist[1].toFixed(2)); out.div.push(r.div);
  const g = L.gait(lab, r.best.P); out.gaits.push(g); out.words.push(L.gaitWord(g));
}
out.ms = Date.now() - t0; out.msPerIter = +(out.ms / (seeds.length * 400)).toFixed(1);
fs.writeFileSync(path.join(__dirname, 'results', `eval_${tag}_${id}.json`), JSON.stringify(out, null, 1));
console.log(id.padEnd(12), 'N', b.N, 'S', b.S, 'd150', JSON.stringify(out.dist150), 'd400', JSON.stringify(out.dist400), 'div', JSON.stringify(out.div), out.words.join(' / '), 'vmax', out.gaits.map(g => g.vmax).join(','), 'strain', out.gaits.map(g => g.strainMax).join(','), out.msPerIter + 'ms/it');
