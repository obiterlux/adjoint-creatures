'use strict';
// 長時間の受け入れ試験: 舞台と同じオンライン学習を長く回し、5 秒窓ごとの
//   速さ / 重心の高さ / 直立度 / 裏返ったセルの数 / 学習率 を並べる。
// 「最初は速いが、だんだん体が壊れて遅くなる」型の劣化を見つけるための道具。
//   node tools/longrun.js [目的ID=go] [体,体,...] [地形=flat] [秒=45] [定数の上書き JSON] [seed=1]
const AC = require('../src/core/index.js');
const { online } = require('./gait.js');

function flipped(s, c, body) {
  const cells = body.spec.cells || [];
  let n = 0;
  for (const q of cells) {
    const [a, b, cc, d] = q.n;
    const A = (s[c.xo + cc] - s[c.xo + a]) * (s[c.yo + d] - s[c.yo + b]) - (s[c.xo + d] - s[c.xo + b]) * (s[c.yo + cc] - s[c.yo + a]);
    if (A <= 0) n++;
  }
  return n;
}

function run(objective, name, kind, secs, consts, seed) {
  const win = [];
  let x0 = null, ySum = 0, cnt = 0, flipMax = 0, flipNow = 0;
  const probe = (s, steps, c) => {
    const N = c.body.N;
    let cx = 0, cy = 0;
    for (let i = 0; i < N; i++) { cx += s[c.xo + i]; cy += s[c.yo + i]; }
    cx /= N; cy /= N;
    if (x0 === null) x0 = cx;
    ySum += cy; cnt++;
    if (steps % 25 === 0) { flipNow = flipped(s, c, c.body); flipMax = Math.max(flipMax, flipNow); }
    if (steps % 1250 === 0) {
      win.push({ t: steps / 250, v: (cx - x0) / 5, y: ySum / cnt, flipMax, flipNow, lr: c.trainer.opt.lr, cells: (c.body.spec.cells || []).length });
      x0 = cx; ySum = 0; cnt = 0; flipMax = 0;
    }
  };
  const r = online(name, seed, { objective, terrain: kind, learnS: secs, frozenS: 0, consts, probe });
  return { win, r };
}
module.exports = { run };

if (require.main === module) {
  const objective = process.argv[2] || 'go';
  const bodies = (process.argv[3] || 'galloper,biped,hopper').split(',');
  const kind = process.argv[4] || 'flat';
  const secs = +(process.argv[5] || 45);
  const consts = process.argv[6] ? JSON.parse(process.argv[6]) : {};
  const seed = +(process.argv[7] || 1);
  for (const b of bodies) {
    const { win, r } = run(objective, b, kind, secs, consts, seed);
    console.log(`${objective} ${b} ${kind}  セル ${win[0] ? win[0].cells : 0}  div ${r.div}`);
    console.log('   t(s)  ' + win.map(w => String(w.t).padStart(6)).join(''));
    console.log('   v     ' + win.map(w => w.v.toFixed(2).padStart(6)).join(''));
    console.log('   高さ  ' + win.map(w => w.y.toFixed(2).padStart(6)).join(''));
    console.log('   裏返り' + win.map(w => (w.flipNow + '/' + w.flipMax).padStart(6)).join(''));
  }
}
