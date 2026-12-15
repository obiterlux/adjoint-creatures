'use strict';
// 歩容の計測: 舞台と同じ「いまの状態から予知して学ぶ」オンライン学習を Node で模擬し、
// 速さ / 学習を止めた後の速さ / 直立度 / 最大速度 / 最大ひずみ / 滞空率 を測る。
//   node tools/gait.js [目的ID=go] [体,体,...] [地形=flat|hills|stairs|rough|slope|gaps] [秒=25] [定数の上書き JSON] [地形の学習=none|help|adv]
const AC = require('../src/core/index.js');

const terrain = AC.worlds.terrain;

function online(name, seed, o) {
  o = o || {};
  const body = AC.creature.build(AC.creature.preset(name));
  const lab = AC.createLab({ body, T: o.Hz || 200, seed, lr: o.lr, source: o.source || AC.worlds.build(o.objective || 'go') });
  const m = lab.model, tr = lab.trainer, nS = m.nS, N = body.N, S = body.S;
  // 舞台と同じく、プリセットが持つ定数（転がる体の wup = 0 など）を先に当て、引数の上書きを後から当てる
  const pc = (AC.creature.PRESETS[name] || {}).consts || {};
  for (const [k, v] of Object.entries(pc)) if (m.has(k)) m.set(k, v);
  for (const [k, v] of Object.entries(o.consts || {})) m.set(k, v);
  if (o.init) o.init(m, body);
  if (o.terrain && o.terrain !== 'flat' && m.has('ground')) m.set('ground', terrain(o.terrain, m.arr('ground').size, m.get('cell'), m.get('gx0')));
  tr.online = true;
  // 舞台と同じく、転倒の番人（loss で見る）は「進む系」の目的だけで使う
  const od = AC.worlds.objectives.find(q => q.id === (o.objective || 'go'));
  tr.lossMargin = o.lossMargin !== undefined ? o.lossMargin : (od && od.fall && !o.source ? od.fall : 0);
  if (o.lossIters) tr.lossIters = o.lossIters;   // 転倒の番人が待つ反復数（既定 375 = 舞台の約 3 秒）
  const live = [new Float64Array(nS), new Float64Array(nS)], W = new Float64Array(m.nW);
  live[0].set(m.init);
  let cur = 0, tau = 0, steps = 0;
  const xo = m.arr('x').off, yo = m.arr('y').off, vxo = m.arr('vx').off, vyo = m.arr('vy').off;
  const com = (s, off) => { let a = 0; for (let i = 0; i < N; i++) a += s[off + i]; return a / N; };
  const cosT = s => { const cx = com(s, xo), cy = com(s, yo); let A = 0, B = 0; for (let i = 0; i < N; i++) { A += body.rx[i] * (s[yo + i] - cy) - body.ry[i] * (s[xo + i] - cx); B += body.rx[i] * (s[xo + i] - cx) + body.ry[i] * (s[yo + i] - cy); } return B / Math.hypot(A, B); };
  const buf = [], xs = [], rand = AC.mulberry32(seed * 31 + 7);
  const learnS = o.learnS || 25, frozenS = o.frozenS === undefined ? 10 : o.frozenS, warm = 5;
  // 地形も学ぶ（0.14 秒ごとに世界への随伴を取り、地形を固定の歩幅で 1 歩動かす。
  // 舞台はこれに加えて歩幅を直線探索し、予知の loss が狙った向きへ動いた一歩だけ採用する。この道具に直線探索は無い）
  const tmode = o.terrainMode && o.terrainMode !== 'none' && m.has('ground') ? o.terrainMode : null;
  const ground = tmode ? m.view('ground') : null, gbase = tmode ? Float64Array.from(ground) : null, gG = tmode ? new Float64Array(ground.length) : null, goff = tmode ? m.arr('ground').off : 0;
  const total = (learnS + frozenS) * 250, learnEnd = learnS * 250;
  let xW = 0, xL = 0, up = 0, upF = 0, vmax = 0, strain = 0, air = 0, cnt = 0, yMax = 0, yAvg = 0, crush = 0, sat = 0, satN = 0;
  const mo = m.has('m') ? m.arr('m').off : -1;
  let R2 = 0; for (let i = 0; i < N; i++) R2 += body.rx[i] * body.rx[i] + body.ry[i] * body.ry[i];
  const crushOf = s => { const cx = com(s, xo), cy = com(s, yo); let A = 0, B = 0, D2 = 0; for (let i = 0; i < N; i++) { const dx = s[xo + i] - cx, dy = s[yo + i] - cy; A += body.rx[i] * dy - body.ry[i] * dx; B += body.rx[i] * dx + body.ry[i] * dy; D2 += dx * dx + dy * dy; } return (D2 + R2 - 2 * Math.hypot(A, B)) / N; };
  while (steps < total) {
    for (let k = 0; k < 4; k++) {
      W.fill(0); live[1 - cur].fill(0);
      m.stepOn(live[cur], 0, live[1 - cur], 0, W, 0, tau);
      cur = 1 - cur; tau += m.dt; steps++;
      const s = live[cur];
      // 舞台と同じ考えの「元気に動いている」の旗（直近 1 秒の速さ > 1.5 m/s かつ直立度 > 0.6）。転倒の番人の誤発動を防ぐ。
      // 舞台は速さを最大 2 秒ぶんの平均で見て、待つ反復数も max(375, 3 秒ぶん) にするので、発動の回数は舞台と一致はしない
      if (steps % 25 === 0) {
        xs.push(com(s, xo)); if (xs.length > 11) xs.shift();
        tr.healthy = o.healthy !== false && xs.length > 10 && Math.abs(xs[10] - xs[0]) > 1.5 && cosT(s) > 0.6;
      }
      if (o.probe) o.probe(s, steps, { xo, yo, vxo, vyo, body, model: m, trainer: tr });
      if (steps % 50 === 0) { buf.push({ s: Float64Array.from(s), t: tau }); if (buf.length > 40) buf.shift(); }
      if (steps === warm * 250) xW = com(s, xo);
      if (steps === learnEnd) xL = com(s, xo);
      if (steps > warm * 250 && steps <= learnEnd) {
        up += cosT(s); cnt++;
        if (steps % 5 === 0) { crush += crushOf(s) * 5; if (mo >= 0) for (let q = 0; q < S; q++) if (body.muscle[q] > 0) { satN++; if (Math.abs(s[mo + q]) > 0.95) sat++; } }
        const cy = com(s, yo); yMax = Math.max(yMax, cy); yAvg += cy;
        let touching = false;
        for (let i = 0; i < N; i++) { vmax = Math.max(vmax, Math.hypot(s[vxo + i], s[vyo + i])); if (s[yo + i] < 0.005) touching = true; }
        if (!touching) air++;
        if (steps % 5 === 0) for (let q = 0; q < S; q++) { const a = body.sa[q], b = body.sb[q]; strain = Math.max(strain, Math.abs(Math.hypot(s[xo + a] - s[xo + b], s[yo + a] - s[yo + b]) / body.rest0[q] - 1)); }
      } else if (steps > learnEnd) upF += cosT(s);
    }
    if (tmode && steps < learnEnd && steps % 36 === 0) {
      m.init.set(live[cur]); m.t0 = tau;
      if (Number.isFinite(m.rollout())) {
        const GC = m.backwardWorld();
        for (let i = 0; i < gG.length; i++) gG[i] = 0.7 * gG[i] + 0.3 * GC[goff + i];
        AC.worlds.adaptTerrain(ground, gbase, gG, tmode);
      }
    }
    if (steps < learnEnd) {
      for (let j = 0; j < 2; j++) {
        let src = live[cur], t = tau;
        if (j > 0 && buf.length > 4 && rand() < 0.65) { const e = buf[(rand() * buf.length) | 0]; src = e.s; t = e.t; }
        m.init.set(src); m.t0 = t;
        tr.step();
      }
    }
  }
  let dev = 0;
  if (tmode) for (let i = 0; i < ground.length; i++) dev = Math.max(dev, Math.abs(ground[i] - gbase[i]));
  return { dev, crush: Math.sqrt(crush / cnt), sat: satN ? sat / satN : 0, gn: tr.lastGradNorm, vL: (xL - xW) / (learnS - warm), vF: frozenS ? (com(live[cur], xo) - xL) / frozenS : 0, up: up / cnt, upF: frozenS ? upF / (frozenS * 250) : 0, vmax, strain, air: air / cnt, div: tr.diverged, yMax, yAvg: yAvg / cnt, xEnd: com(live[cur], xo) };
}
module.exports = { online, terrain };

if (require.main === module) {
  const objective = process.argv[2] || 'go';
  const bodies = (process.argv[3] || 'galloper,biped,hopper').split(',');
  const kind = process.argv[4] || 'flat';
  const learnS = +(process.argv[5] || 25);
  const consts = process.argv[6] ? JSON.parse(process.argv[6]) : {};
  const terrainMode = process.argv[7] || 'none';
  const acc = { vL: 0, vF: 0, up: 0, upF: 0, vmax: 0, strain: 0, air: 0, div: 0, yMax: 0, yAvg: 0, dev: 0, crush: 0, sat: 0 };
  const seeds = (process.argv[8] || '1').split(',').map(Number);
  const parts = [];
  for (const b of bodies) for (const sd of seeds) {
    const r = online(b, sd, { objective, terrain: kind, learnS, consts, terrainMode });
    for (const k of Object.keys(acc)) acc[k] += r[k] / (bodies.length * seeds.length);
    parts.push(`${b}${seeds.length > 1 ? '#' + sd : ''}:${r.vL.toFixed(2)}/${r.up.toFixed(2)}/${(r.crush * 100).toFixed(0)}cm/${r.sat.toFixed(2)}`);
  }
  console.log(`${objective} ${kind} ${terrainMode}`.padEnd(20), `地形の変位 ${acc.dev.toFixed(3)}`, `v ${acc.vL.toFixed(2)} 凍結 ${acc.vF.toFixed(2)} 直立 ${acc.up.toFixed(2)}/${acc.upF.toFixed(2)} vmax ${acc.vmax.toFixed(1)} ひずみ ${acc.strain.toFixed(2)} 滞空 ${acc.air.toFixed(2)} 高さ ${acc.yAvg.toFixed(2)}/${acc.yMax.toFixed(2)} つぶれ ${(acc.crush * 100).toFixed(1)}cm 飽和 ${acc.sat.toFixed(2)} div ${acc.div.toFixed(1)}`, ' ', parts.join(' '));
}
