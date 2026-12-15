'use strict';
// 目的「ボールを運ぶ」の計測: 舞台と同じオンライン学習を模擬し、ボールが何 m 運ばれたかを 5 秒窓で出す。
//   node tools/ball.js [体,体,...] [秒=30] [定数の上書き JSON] [seed=1] [地形=flat]
const AC = require('../src/core/index.js');
const { online } = require('./gait.js');

function run(name, secs, consts, seed, kind) {
  const win = [];
  let b0 = null, c0 = null, touch = 0, cnt = 0;
  const probe = (s, steps, c) => {
    const m = c.model, N = c.body.N;
    const bx = s[m.arr('bx').off], by = s[m.arr('by').off], brad = m.get('brad');
    let cx = 0, near = false;
    for (let i = 0; i < N; i++) { cx += s[c.xo + i]; if (Math.hypot(s[c.xo + i] - bx, s[c.yo + i] - by) < brad) near = true; }
    cx /= N;
    if (b0 === null) { b0 = bx; c0 = cx; }
    if (near) touch++;
    cnt++;
    if (steps % 1250 === 0) { win.push({ t: steps / 250, vb: (bx - b0) / 5, vc: (cx - c0) / 5, gap: bx - cx, by, touch: touch / cnt }); b0 = bx; c0 = cx; touch = 0; cnt = 0; }
  };
  const r = online(name, seed, { objective: 'ball', terrain: kind, learnS: secs, frozenS: 0, consts, probe });
  return { win, r };
}

if (require.main === module) {
  const bodies = (process.argv[2] || 'galloper,biped,dog').split(',');
  const secs = +(process.argv[3] || 30);
  const consts = process.argv[4] ? JSON.parse(process.argv[4]) : {};
  const seed = +(process.argv[5] || 1);
  const kind = process.argv[6] || 'flat';
  for (const b of bodies) {
    const { win, r } = run(b, secs, consts, seed, kind);
    console.log(`ball ${b} ${kind}  div ${r.div}`);
    console.log('   t(s)        ' + win.map(w => String(w.t).padStart(6)).join(''));
    console.log('   ボール m/s  ' + win.map(w => w.vb.toFixed(2).padStart(6)).join(''));
    console.log('   体 m/s      ' + win.map(w => w.vc.toFixed(2).padStart(6)).join(''));
    console.log('   ボール−体 m ' + win.map(w => w.gap.toFixed(2).padStart(6)).join(''));
    console.log('   接触の割合  ' + win.map(w => w.touch.toFixed(2).padStart(6)).join(''));
  }
}
