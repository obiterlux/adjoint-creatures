'use strict';
// 使い方: node cfg_run.js <name> <cfgJSON> [seedsCSV] [tag] → results/cfg_<tag>_<name>.json
// 全体型 × seed を 300 反復学習し、100/300 反復時点の最良距離の平均・最小と発散回数を出す。
const fs = require('fs'), path = require('path');
const L = require('./lib.js');
const BODIES = ['galloper', 'inchworm', 'biped', 'hopper', 'wheel', 'onigiri', 'truss', 'starfish', 'dog', 'caterpillar', 'pogo', 'slug', 'scorpion', 'tower'];
const name = process.argv[2], cfg = JSON.parse(process.argv[3] || '{}');
const seeds = (process.argv[4] || '1,2,3').split(',').map(Number), tag = process.argv[5] || 'p1';
const marks = [100, 300], t0 = Date.now();
const runs = []; let div = 0;
for (const id of BODIES) for (const seed of seeds) {
  const lab = L.makeLab(id, seed, cfg);
  const r = L.train(lab, cfg, marks);
  div += r.div;
  runs.push({ id, seed, d100: +r.dist[0].toFixed(3), d300: +r.dist[1].toFixed(3), tail: +r.tail.toFixed(3), div: r.div, drops: r.drops });
}
const col = k => runs.map(r => r[k]);
const mean = a => +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2), min = a => +Math.min(...a).toFixed(2);
const out = { name, cfg, seeds, tag, n: runs.length, mean100: mean(col('d100')), mean300: mean(col('d300')), min100: min(col('d100')), min300: min(col('d300')), tailMean: mean(col('tail')), tailMin: min(col('tail')), below15at100: col('d100').filter(d => !(d >= 1.5)).length, div, ms: Date.now() - t0, runs };
fs.writeFileSync(path.join(__dirname, 'results', `cfg_${tag}_${name}.json`), JSON.stringify(out));
console.log(name.padEnd(16), 'mean100', out.mean100, 'mean300', out.mean300, 'min100', out.min100, 'min300', out.min300, 'tail', out.tailMean, out.tailMin, 'below1.5@100', out.below15at100, 'div', div, Math.round(out.ms / 1000) + 's');
