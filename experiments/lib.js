'use strict';
// 実験共通ライブラリ: 体型候補・外側の学習ループ（src/core は変更しない）
const path = require('path');
const AC = require(path.join(__dirname, '..', 'src', 'core', 'index.js'));

// ---- 自由形の体 ----
function wheel(n, r) {
  const nodes = [{ x: 0, y: 0 }], springs = [];
  for (let i = 0; i < n; i++) nodes.push({ x: r * Math.cos(2 * Math.PI * i / n), y: r * Math.sin(2 * Math.PI * i / n) });
  for (let i = 0; i < n; i++) {
    springs.push({ a: 0, b: 1 + i, muscle: true });                    // スポーク = 筋肉
    springs.push({ a: 1 + i, b: 1 + (i + 1) % n, muscle: false });     // リム
    springs.push({ a: 1 + i, b: 1 + (i + 2) % n, muscle: false });     // 1 つ飛ばし（形を保つ）
  }
  return { nodes, springs };
}
function truss(nb, w, h) {
  const nodes = [], springs = [];
  for (let i = 0; i < nb; i++) nodes.push({ x: i * w, y: 0 });
  for (let i = 0; i < nb - 1; i++) nodes.push({ x: (i + 0.5) * w, y: h });
  for (let i = 0; i < nb - 1; i++) springs.push({ a: i, b: i + 1, muscle: true });
  for (let i = 0; i < nb - 2; i++) springs.push({ a: nb + i, b: nb + i + 1, muscle: true });
  for (let i = 0; i < nb - 1; i++) { springs.push({ a: i, b: nb + i, muscle: false }); springs.push({ a: i + 1, b: nb + i, muscle: false }); }
  return { nodes, springs };
}
function triangle(side) {
  const hgt = side * Math.sqrt(3) / 2;
  const V = [{ x: 0, y: 0 }, { x: side, y: 0 }, { x: side / 2, y: hgt }];
  const mid = (p, q) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  const nodes = [V[0], V[1], V[2], mid(V[0], V[1]), mid(V[1], V[2]), mid(V[2], V[0]), { x: side / 2, y: hgt / 3 }];
  const springs = [];
  const e = (a, b, m) => springs.push({ a, b, muscle: m });
  e(0, 3, true); e(3, 1, true); e(1, 4, true); e(4, 2, true); e(2, 5, true); e(5, 0, true);
  for (let i = 0; i < 6; i++) e(i, 6, true);
  e(3, 4, false); e(4, 5, false); e(5, 3, false);
  return { nodes, springs };
}
function star(arms, rin, rout) {
  const nodes = [{ x: 0, y: 0 }], springs = [];
  for (let i = 0; i < arms; i++) nodes.push({ x: rin * Math.cos(2 * Math.PI * i / arms + Math.PI / 2), y: rin * Math.sin(2 * Math.PI * i / arms + Math.PI / 2) });
  for (let i = 0; i < arms; i++) { const a = 2 * Math.PI * (i + 0.5) / arms + Math.PI / 2; nodes.push({ x: rout * Math.cos(a), y: rout * Math.sin(a) }); }
  for (let i = 0; i < arms; i++) {
    const j = (i + 1) % arms;
    springs.push({ a: 0, b: 1 + i, muscle: false });
    springs.push({ a: 1 + i, b: 1 + j, muscle: false });
    springs.push({ a: 1 + i, b: 1 + arms + i, muscle: true });
    springs.push({ a: 1 + j, b: 1 + arms + i, muscle: true });
  }
  return { nodes, springs };
}
const r3 = v => Math.round(v * 1000) / 1000;
const tidy = s => ({ nodes: s.nodes.map(n => ({ x: r3(n.x), y: r3(n.y) })), springs: s.springs.map(p => ({ a: p.a, b: p.b, muscle: !!p.muscle })) });

const CANDIDATES = [
  { id: 'galloper', label: 'ギャロッパー', rows: ['#mm#', 'm..m', 'm..m'], existing: true },
  { id: 'inchworm', label: 'シャクトリ', rows: ['mmmmm'], existing: true },
  { id: 'biped', label: '二脚', rows: ['.##.', 'mmmm', 'm..m', 'm..m'], existing: true },
  { id: 'hopper', label: 'ホッパー', rows: ['##', 'mm', 'mm'], existing: true },
  { id: 'tripod', label: '三本脚', rows: ['mmmmm', 'm.m.m'] },
  { id: 'caterpillar', label: 'イモムシ', rows: ['#mm#mm#', 'm..m..m'] },
  { id: 'arch', label: 'アーチ', rows: ['mmm', 'm.m'] },
  { id: 'scorpion', label: 'サソリ', rows: ['...mm', 'mmmmm'] },
  { id: 'tower', label: 'タワー', rows: ['m', 'm', 'm', 'm'] },
  { id: 'pogo', label: 'ポゴ', rows: ['mmm', '.m.', '.m.'] },
  { id: 'dog', label: 'イヌ', rows: ['...m', 'mmmm', 'm..m'] },
  { id: 'slug', label: 'ナメクジ', rows: ['mmmmmm', 'mmmmmm'] },
  { id: 'hook', label: 'フック', rows: ['mmm', 'm..', 'mmm'] },
  { id: 'wheel', label: '車輪', spec: tidy(wheel(8, 0.3)) },
  { id: 'truss', label: 'トラス', spec: tidy(truss(5, 0.3, 0.26)) },
  { id: 'onigiri', label: 'おむすび', spec: tidy(triangle(0.6)) },
  { id: 'starfish', label: 'ヒトデ', spec: tidy(star(5, 0.2, 0.45)) },
  { id: 'kangaroo', label: 'カンガルー', rows: ['..mm', '..mm', 'mmm.', '..m.'] },
];
function specOf(c) { return c.spec ? c.spec : AC.creature.fromGrid(c.rows, { name: c.label }); }
function bodyOf(id) { const c = CANDIDATES.find(c => c.id === id); if (!c) throw new Error('no body ' + id); return AC.creature.build(specOf(c)); }

/** 外側の学習ループ。cfg = {} なら AC.Trainer と同じ挙動（lr .02, clip 1, 非有限で最良点へ戻し lr 半減）。 */
function makeLab(id, seed, cfg) {
  cfg = cfg || {};
  let src = AC.worlds.default;
  for (const [a, b] of cfg.replace || []) { if (!src.includes(a)) throw new Error('no ' + a); src = src.replace(a, b); }
  const lab = AC.createLab({ body: bodyOf(id), T: cfg.T || 500, seed, source: src, dims: cfg.dims });
  for (const [k, v] of Object.entries(cfg.consts || {})) lab.model.set(k, v);
  return lab;
}
function train(lab, cfg, marks) {
  cfg = cfg || {};
  const m = lab.model, Tfull = m.T, iters = marks[marks.length - 1];
  const lr0 = cfg.lr === undefined ? 0.02 : cfg.lr;
  const opt = new AC.Adam(m.nP, { lr: lr0, b1: cfg.b1, b2: cfg.b2 });
  const clip = cfg.clip === undefined ? 1 : (cfg.clip === null ? Infinity : cfg.clip);
  const best = { loss: Infinity, P: new Float64Array(m.nP), iter: -1 };   // 全地平線での最良
  let cur = { loss: Infinity, P: new Float64Array(m.nP), T: -1 };         // 現在の地平線での最良
  let div = 0, since = 0, drops = 0, lrScale = 1, maxG = 0;
  const dist = [], hist = [];
  const recover = () => { if (cur.loss < Infinity) m.P.set(cur.P); opt.reset(); lrScale *= 0.5; };
  for (let i = 0; i < iters; i++) {
    let T = Tfull;
    if (cfg.curr) for (const [until, t] of cfg.curr) if (i < until) { T = t; break; }
    if (T !== m.T) m.T = T;                       // バッファは Tfull ぶん確保済みなので短くするだけ
    if (cur.T !== T) { cur.loss = Infinity; cur.T = T; since = 0; }
    const sched = cfg.decayTo ? Math.pow(cfg.decayTo, i / iters) : 1;
    const warm = cfg.warmup ? Math.min(1, (i + 1) / cfg.warmup) : 1;
    opt.lr = lr0 * lrScale * sched * warm;
    const loss = m.rollout();
    if (T === Tfull) hist.push(Number.isFinite(loss) ? -loss : NaN);
    let ok = Number.isFinite(loss), G = null, gn = 0;
    if (ok) {
      if (loss < cur.loss) { cur.loss = loss; cur.P.set(m.P); since = 0; } else since++;
      if (T === Tfull && loss < best.loss) { best.loss = loss; best.P.set(m.P); best.iter = i; }
      G = m.backward();
      let s = 0; for (let k = 0; k < G.length; k++) s += G[k] * G[k];
      gn = Math.sqrt(s); ok = Number.isFinite(gn);
    }
    if (!ok) { div++; recover(); }
    else {
      if (gn > maxG) maxG = gn;
      if (cfg.patience && since >= cfg.patience) {   // 停滞: 最良点へ戻して学習率を下げる
        m.P.set(cur.P); opt.reset(); lrScale *= (cfg.plateauFactor || 0.5); since = 0; drops++;
      } else opt.step(m.P, G, gn > clip ? clip / gn : 1);
    }
    if (marks.indexOf(i + 1) >= 0) dist.push(best.loss < Infinity ? -best.loss : NaN);
  }
  m.T = Tfull;
  const tl = hist.slice(-20).filter(Number.isFinite);
  const tail = tl.length ? tl.reduce((a, b) => a + b, 0) / tl.length : NaN;   // 最後の 20 反復の平均距離（学習の安定度）
  return { dist, div, drops, best, maxG, tail, lrEnd: lr0 * lrScale };
}

/** 最良パラメータの軌道から歩容の指標を出す */
function gait(lab, P) {
  const m = lab.model, N = lab.body.N, T = m.T;
  const keep = Float64Array.from(m.P); m.P.set(P); const loss = m.rollout();
  let air = 0, contactSum = 0, rot = 0, prevAng = null, cyMin = Infinity, cyMax = -Infinity, vmax = 0, strainMax = 0, yMin = Infinity, back = 0, cxPrev = 0;
  for (let t = 0; t <= T; t++) {
    const x = m.stateView(t, 'x'), y = m.stateView(t, 'y'), vx = m.stateView(t, 'vx'), vy = m.stateView(t, 'vy');
    let cx = 0, cy = 0, nc = 0;
    for (let i = 0; i < N; i++) { cx += x[i]; cy += y[i]; if (y[i] < 0.002) nc++; if (y[i] < yMin) yMin = y[i]; const v = Math.hypot(vx[i], vy[i]); if (v > vmax) vmax = v; }
    cx /= N; cy /= N; if (nc === 0) air++; contactSum += nc / N;
    if (cy < cyMin) cyMin = cy; if (cy > cyMax) cyMax = cy;
    const ang = Math.atan2(y[0] - cy, x[0] - cx);
    if (prevAng !== null) { let d = ang - prevAng; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; rot += d; }
    prevAng = ang;
    if (t > 0 && cx < cxPrev) back++; cxPrev = cx;
    for (let s = 0; s < lab.body.S; s++) { const a = lab.body.sa[s], b = lab.body.sb[s]; const L = Math.hypot(x[a] - x[b], y[a] - y[b]); const e = Math.abs(L / lab.body.rest0[s] - 1); if (e > strainMax) strainMax = e; }
  }
  m.P.set(keep);
  const f = v => +v.toFixed(3);
  return { dist: f(-loss), airFrac: f(air / (T + 1)), contactFrac: f(contactSum / (T + 1)), turns: f(rot / (2 * Math.PI)), cyRange: f(cyMax - cyMin), cyMax: f(cyMax), vmax: f(vmax), strainMax: f(strainMax), yMin: f(yMin), backFrac: f(back / T) };
}
function gaitWord(g) {
  if (Math.abs(g.turns) >= 0.75) return (g.airFrac > 0.25 ? '跳ねながら転がる' : '転がる') + `（${Math.abs(g.turns).toFixed(1)} 回転）`;
  if (g.airFrac > 0.35) return '跳ねる';
  if (g.airFrac > 0.1) return '小さく跳ねながら走る';
  if (g.contactFrac > 0.3) return '這う';
  return '歩く（すり足）';
}
module.exports = { AC, CANDIDATES, specOf, bodyOf, makeLab, train, gait, gaitWord };
