'use strict';
/* objectives.json の最終確認: 形式・全プリセットでのコンパイル・必須宣言・短い前進と後退が有限か。 */
const fs = require('fs');
const path = require('path');
const AC = require('../src/core/index.js');
const J = JSON.parse(fs.readFileSync(path.join(__dirname, 'objectives.json'), 'utf8'));
const KEEP = [
  'dim N, S', 'dim K = 6', 'dim H = 20', 'const dt = 0.004',
  'const sa[S]: int in 0..N, sb[S]: int in 0..N', 'const rest0[S], muscle[S]',
  'const grab: int = -1', 'const kgrab = 0, mx = 0, my = 0', 'state x[N], y[N], vx[N], vy[N]',
];
const BASE_CONSTS = ['dt', 'g', 'mu', 'kspring', 'cdamp', 'drag', 'omega', 'amp'];
let bad = 0;
for (const o of J.objectives) {
  const miss = ['id', 'label', 'description', 'source', 'metric', 'evidence'].filter((k) => typeof o[k] !== 'string' || !o[k]);
  const lost = KEEP.filter((k) => !o.source.includes(k));
  const msgs = [];
  if (miss.length) msgs.push('missing fields ' + miss.join(','));
  if (lost.length) msgs.push('lost declarations ' + lost.join(' | '));
  for (const name of Object.keys(AC.creature.PRESETS)) {
    const body = AC.creature.build(AC.creature.preset(name));
    try {
      const lab = AC.createLab({ body, T: 20, seed: 1, source: o.source });
      for (const c of BASE_CONSTS) if (!lab.model.has(c)) msgs.push('const ' + c + ' missing');
      const l = lab.model.rollout();
      const G = lab.model.backward();
      let ok = Number.isFinite(l);
      for (let i = 0; i < G.length; i++) if (!Number.isFinite(G[i])) ok = false;
      if (!ok) msgs.push(name + ': non-finite loss/grad');
    } catch (e) { msgs.push(name + ': ' + (e.rawMessage || e.message)); }
  }
  // スライダーになる定数（range つきスカラ）の一覧
  const sliders = (o.source.match(/^const \w+ = [-\d.]+\s+range [^\n]*$/gm) || []).length;
  if (msgs.length) bad++;
  console.log(o.id.padEnd(7), o.label.padEnd(12), 'sliders', sliders, 'src', o.source.length + 'ch', msgs.length ? 'NG: ' + msgs.join('; ') : 'ok');
}
console.log(bad ? 'FAILED ' + bad : 'all ok', '| objectives', J.objectives.length);
if (process.argv[2]) console.log(J.objectives.find((o) => o.id === process.argv[2]).source);
