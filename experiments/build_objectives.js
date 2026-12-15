'use strict';
/* 目的関数・世界のバリエーションを既定世界から組み立て、検証し、objectives.json を書く。
 * 使い方: node experiments/build_objectives.js [check|train|all] [id,id,...]
 */
const fs = require('fs');
const path = require('path');
const AC = require('../src/core/index.js');
const BASE = AC.worlds.default;

function rep(src, a, b) {
  if (!src.includes(a)) throw new Error('anchor not found: ' + a);
  return src.replace(a, () => b);
}
const A_TITLE = '// ===== 世界プログラム =====';
const A_AMP = 'const amp = 0.3      range 0..0.5     "筋肉の伸縮幅"\n';
const A_STATE = 'state x[N], y[N], vx[N], vy[N]\n';
const A_STEP_END = "    y'[i] = y[i] + dt * wy\n  }\n}\n";
const A_LOSS = '// ---- 目的:';
const A_MU = 'const mu = 1.2       range 0..3       "地面の摩擦"';
const A_G = 'const g = 9.8        range 0..25      "重力"';
const A_DRAG = 'const drag = 0.2     range 0..3       "空気抵抗"';
const A_AX = 'let ax = fx[i] - drag * vx[i] + hold';
const A_AY = 'let ay = fy[i] - drag * vy[i] - g + hold';

const FORWARD_LOSS = (comment) => `// ---- 目的: ${comment} ----
loss {
  var sx = 0.0
  for i in 0..N { sx += x[i] }
  loss = -sx / N
}
`;

const DEFS = [
  {
    id: 'jump', label: '高く跳ぶ',
    description: '重心がいちばん高く上がった瞬間の高さを最大にします。「最大」は微分できるように、exp をかけて時間積分し最後に log をとる滑らかな最大で測ります。',
    metric: '重心の最高到達高さ[m]（loss は滑らかな最大の符号反転）',
    consts: 'const sharp = 8      range 2..20      "最高点の鋭さ"\n',
    states: 'state top                // exp(sharp × 重心の高さ) の時間積分\n',
    stepExtra: "  // ---- 記録: 重心の高さの「滑らかな最大」の材料をためる ----\n  top' = top + dt * exp(sharp * cy)\n",
    loss: `// ---- 目的: 重心の最高到達高さ（log-sum-exp による滑らかな最大）----
loss {
  loss = -log(top / time) / sharp
}
`,
    show(lab) { return { maxCy: maxCom(lab, 'y'), finalCx: com(lab, lab.model.T, 'x') }; },
    key: 'maxCy', unit: 'm',
  },
  {
    id: 'back', label: '後ろへ進む',
    description: '終わりの時刻に重心がどれだけ左（後ろ）にいるかを最大にします。同じ体が前進とは逆向きの歩き方を学び直します。',
    metric: '後退した距離[m]（= loss の符号反転）',
    loss: `// ---- 目的: 終わりの時刻に重心がどれだけ左（後ろ）にいるか ----
loss {
  var sx = 0.0
  for i in 0..N { sx += x[i] }
  loss = sx / N
}
`,
    show(lab) { return { finalCx: com(lab, lab.model.T, 'x') }; },
    key: 'finalCx', unit: 'm',
  },
  {
    id: 'eco', label: '省エネで進む',
    description: '進んだ距離から、筋肉の指令の二乗の時間積分（筋肉 1 本あたりの平均）に重みを掛けて引きます。重みを上げるほど、力まず少ない動きで進む歩き方になります。',
    metric: '距離[m] − 省エネの重み × 筋肉の仕事（loss の符号反転）。仕事は 0〜（経過秒数）',
    consts: 'const weff = 3       range 0..6       "省エネの重み"\n',
    states: 'state effort             // 筋肉の仕事（指令の二乗の時間積分）\n',
    stepExtra: `  // ---- 記録: 筋肉の仕事（筋肉 1 本あたりの指令の二乗）を時間積分 ----
  var nm = 0.0
  var e2 = 0.0
  for s in 0..S { nm += muscle[s]; e2 += act[s] * act[s] }
  effort' = effort + dt * e2 / (nm + 1e-9)
`,
    loss: `// ---- 目的: 進んだ距離 − 重み × 筋肉の仕事 ----
loss {
  var sx = 0.0
  for i in 0..N { sx += x[i] }
  loss = -sx / N + weff * effort
}
`,
    show(lab) { return { finalCx: com(lab, lab.model.T, 'x'), effort: lab.model.stateView(lab.model.T, 'effort')[0] }; },
    key: 'finalCx', unit: 'm',
  },
  {
    id: 'tall', label: '背伸び',
    description: 'いちばん高い質点の高さを、後の時刻ほど重く時間平均して最大にします。足が地面から浮くと減点、最後に動いていても減点なので、跳ぶのではなく伸び上がって立ち続ける姿勢を学びます。',
    metric: '終盤重視で時間平均した（最上点の高さ − 浮いたときの減点 × 最下点の高さ）[m]（loss の符号反転。高さは滑らかな最大・最小で測るので実寸より 0.1〜0.3 小さく出る）',
    consts: 'const sharp = 12     range 4..30      "最上点の鋭さ"\nconst wair = 1       range 0..5       "浮いたときの減点"\nconst wstill = 0.05  range 0..0.5     "最後に静止する重み"\n',
    states: 'state tall               // (最上点の高さ − 浮いた分の減点) × 時刻 の時間積分\n',
    stepExtra: `  // ---- 記録: 最上点の高さ − 浮いた分の減点（どちらも滑らかな最大・最小）を、後の時刻ほど重く積算 ----
  var es = 0.0
  var eb = 0.0
  for i in 0..N { es += exp(sharp * y[i]); eb += exp(-sharp * y[i]) }
  let topy = log(es / N) / sharp
  let boty = -log(eb / N) / sharp
  tall' = tall + dt * time * (topy - wair * boty)
`,
    loss: `// ---- 目的: 終盤ほど重い時間平均の（最上点の高さ − 浮いた分の減点）− 最後の運動の減点 ----
loss {
  var v2 = 0.0
  for i in 0..N { v2 += vx[i] * vx[i] + vy[i] * vy[i] }
  loss = -tall / (0.5 * time * time) + wstill * v2 / N
}
`,
    show(lab) { return { finalTop: maxNode(lab, lab.model.T, 'y'), minTopLate: minTopLate(lab), finalBottom: -maxNodeNeg(lab, lab.model.T), finalSpeed2: meanV2(lab, lab.model.T) }; },
    key: 'minTopLate', unit: 'm',
  },
  {
    id: 'spin', label: '回る',
    description: '重心まわりの角速度（角運動量 ÷ 慣性モーメント）を時間積分した回転角を最大にします。向きの定数が正なら反時計回り、負なら時計回りに回ろうとします。',
    metric: '回転角[rad]（向き × 回転角 = loss の符号反転。2π で 1 回転）',
    consts: 'const spindir = 1    range -1..1      "回る向き（正: 反時計回り）"\n',
    states: 'state turn               // 重心まわりの回転角 [rad]\n',
    stepExtra: `  // ---- 記録: 重心まわりの角速度 = 角運動量 ÷ 慣性モーメント を時間積分 ----
  var angmom = 0.0
  var inertia = 0.0
  for i in 0..N {
    let rx = x[i] - cx
    let ry = y[i] - cy
    angmom += rx * vy[i] - ry * vx[i]
    inertia += rx * rx + ry * ry
  }
  turn' = turn + dt * angmom / (inertia + 1e-9)
`,
    loss: `// ---- 目的: 重心まわりにどれだけ回ったか ----
loss {
  loss = -spindir * turn
}
`,
    show(lab) { return { turn: lab.model.stateView(lab.model.T, 'turn')[0], geoTurn: geoTurn(lab), finalCx: com(lab, lab.model.T, 'x') }; },
    key: 'turn', unit: 'rad',
  },
  {
    id: 'ice', label: '氷の上を進む',
    description: '地面の摩擦を 0.15 まで下げた、つるつるの世界で前進します。蹴っても滑るので、既定の世界とは違う進み方が必要になります。',
    metric: '進んだ距離[m]（= loss の符号反転）',
    edits: [[A_MU, 'const mu = 0.15      range 0..3       "地面の摩擦"']],
    loss: FORWARD_LOSS('氷の上で、終わりの時刻に重心がどれだけ右にいるか'),
    show(lab) { return { finalCx: com(lab, lab.model.T, 'x') }; },
    key: 'finalCx', unit: 'm',
  },
  {
    id: 'hill', label: '坂を登る',
    description: '重力を傾けて、地面を登り坂にした世界です（x 軸が坂の面に沿います）。坂に沿ってどれだけ登れたかを最大にします。',
    metric: '坂に沿って登った距離[m]（= loss の符号反転）',
    consts: 'const slope = 0.25   range 0..0.6     "坂の傾き [rad]"\n',
    edits: [
      [A_AX, 'let ax = fx[i] - drag * vx[i] - g * sin(slope) + hold'],
      [A_AY, 'let ay = fy[i] - drag * vy[i] - g * cos(slope) + hold'],
    ],
    loss: FORWARD_LOSS('坂に沿って、終わりの時刻に重心がどれだけ登ったか'),
    show(lab) { return { finalCx: com(lab, lab.model.T, 'x') }; },
    key: 'finalCx', unit: 'm',
  },
  {
    id: 'target', label: '目標にぴったり止まる',
    description: '終わりの時刻に重心が目標地点 x にどれだけ近いか（ずれの二乗）に、終盤もそこに留まっているか・最後に止まっているかの減点を足します。走りすぎても足りなくても減点です。',
    metric: '最後のずれの二乗[m²] + 終盤重視で時間平均したずれの二乗 + 止まる重み × 最後の速さの二乗の平均（= loss、小さいほど良い。移動にかかる時間のぶん 0 にはならない）',
    consts: 'const goal = 2       range -3..5      "目標地点 x"\nconst wpath = 1      range 0..3       "早く着いて留まる重み"\nconst wstill = 0.2   range 0..1       "止まる重み"\n',
    states: 'state late               // 目標からのずれの二乗 × 時刻² の時間積分\n',
    stepExtra: "  // ---- 記録: 目標からのずれの二乗を、後の時刻ほど重く積算 ----\n  late' = late + dt * time * time * (cx - goal) * (cx - goal)\n",
    loss: `// ---- 目的: 終わりの時刻に重心が目標地点にいて、止まっていて、終盤もそこに留まっていること ----
loss {
  var sx = 0.0
  var v2 = 0.0
  for i in 0..N { sx += x[i]; v2 += vx[i] * vx[i] + vy[i] * vy[i] }
  let miss = sx / N - goal
  loss = miss * miss + wpath * 3 * late / (time * time * time) + wstill * v2 / N
}
`,
    show(lab) { return { finalCx: com(lab, lab.model.T, 'x'), finalSpeed2: meanV2(lab, lab.model.T) }; },
    key: 'finalCx', unit: 'm',
  },
  {
    id: 'moon', label: '月面を進む',
    description: '重力を月と同じ 1.62 にした世界で前進します。体が軽く浮くので、地上とは違う跳ねるような進み方を学びます。',
    metric: '進んだ距離[m]（= loss の符号反転）',
    edits: [[A_G, 'const g = 1.62       range 0..25      "重力"']],
    loss: FORWARD_LOSS('月面で、終わりの時刻に重心がどれだけ右にいるか'),
    show(lab) { return { finalCx: com(lab, lab.model.T, 'x') }; },
    key: 'finalCx', unit: 'm',
  },
  {
    id: 'wind', label: '向かい風に逆らう',
    description: '左向きの風が吹く世界です（空気抵抗が風との相対速度にかかります）。何もしないと押し戻される中で、どれだけ前へ進めるかを最大にします。',
    metric: '進んだ距離[m]（= loss の符号反転）',
    consts: 'const wind = -3      range -10..10    "風の速さ（負は向かい風）"\n',
    edits: [
      [A_DRAG, 'const drag = 1       range 0..3       "空気抵抗"'],
      [A_AX, 'let ax = fx[i] - drag * (vx[i] - wind) + hold'],
    ],
    loss: FORWARD_LOSS('向かい風の中で、終わりの時刻に重心がどれだけ右にいるか'),
    show(lab) { return { finalCx: com(lab, lab.model.T, 'x') }; },
    key: 'finalCx', unit: 'm',
  },
];

function makeSource(o) {
  let s = BASE;
  s = rep(s, A_TITLE, `// ===== 世界プログラム: ${o.label} =====`);
  if (o.consts) s = rep(s, A_AMP, A_AMP + o.consts);
  if (o.states) s = rep(s, A_STATE, A_STATE + o.states);
  if (o.stepExtra) s = rep(s, A_STEP_END, "    y'[i] = y[i] + dt * wy\n  }\n\n" + o.stepExtra + '}\n');
  for (const [a, b] of o.edits || []) s = rep(s, a, b);
  const k = s.indexOf(A_LOSS);
  if (k < 0) throw new Error('loss anchor not found');
  return s.slice(0, k) + o.loss;
}

// ---- 指標 ----
function com(lab, t, name) { const v = lab.model.stateView(t, name); let s = 0; for (let i = 0; i < v.length; i++) s += v[i]; return s / v.length; }
function maxNode(lab, t, name) { const v = lab.model.stateView(t, name); let m = -Infinity; for (let i = 0; i < v.length; i++) m = Math.max(m, v[i]); return m; }
function maxCom(lab, name) { let m = -Infinity; for (let t = 0; t <= lab.model.T; t++) m = Math.max(m, com(lab, t, name)); return m; }
function minTopLate(lab) { let m = Infinity; const T = lab.model.T; for (let t = (T * 0.75) | 0; t <= T; t++) m = Math.min(m, maxNode(lab, t, 'y')); return m; }
function maxNodeNeg(lab, t) { const v = lab.model.stateView(t, 'y'); let m = -Infinity; for (let i = 0; i < v.length; i++) m = Math.max(m, -v[i]); return m; }
function meanV2(lab, t) { const a = lab.model.stateView(t, 'vx'), b = lab.model.stateView(t, 'vy'); let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i] + b[i] * b[i]; return s / a.length; }
/* 実際に体が回ったかの独立な確認: 最初にいちばん離れている 2 質点を結ぶ向きの、巻き戻しなしの回転角 */
function geoTurn(lab) {
  const m = lab.model, x0 = m.stateView(0, 'x'), y0 = m.stateView(0, 'y');
  let a = 0, b = 1, best = -1;
  for (let i = 0; i < x0.length; i++) for (let j = i + 1; j < x0.length; j++) { const d = Math.hypot(x0[i] - x0[j], y0[i] - y0[j]); if (d > best) { best = d; a = i; b = j; } }
  let prev = Math.atan2(y0[b] - y0[a], x0[b] - x0[a]), tot = 0;
  for (let t = 1; t <= m.T; t++) {
    const x = m.stateView(t, 'x'), y = m.stateView(t, 'y');
    const ang = Math.atan2(y[b] - y[a], x[b] - x[a]);
    let d = ang - prev; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    tot += d; prev = ang;
  }
  return tot;
}
const r3 = (v) => Math.round(v * 1000) / 1000;
const sci = (v) => Number(v).toExponential(1);

const BODIES = ['galloper', 'hopper'];
const SEEDS = [1, 2];

function check(o, src) {
  const out = { compile: false };
  const body0 = AC.creature.build(AC.creature.preset('galloper'));
  try { AC.compile(src, { dims: { N: body0.N, S: body0.S } }); out.compile = true; }
  catch (e) { out.error = `${e.line}:${e.col} ${e.rawMessage || e.message}`; return out; }
  // interp と jit の一致（T=30）
  let dLoss = 0, dGrad = 0;
  for (const name of BODIES) {
    const body = AC.creature.build(AC.creature.preset(name));
    const A = AC.createLab({ body, T: 30, seed: 3, source: src, engine: 'jit' });
    const B = AC.createLab({ body, T: 30, seed: 3, source: src, engine: 'interp' });
    const la = A.model.rollout(), lb = B.model.rollout();
    const ga = A.model.backward(), gb = B.model.backward();
    let gmax = 1e-300, d = 0;
    for (let i = 0; i < ga.length; i++) { gmax = Math.max(gmax, Math.abs(ga[i])); d = Math.max(d, Math.abs(ga[i] - gb[i])); }
    dLoss = Math.max(dLoss, Math.abs(la - lb));
    dGrad = Math.max(dGrad, d / gmax);
    if (!Number.isFinite(la) || !Number.isFinite(lb)) dLoss = NaN;
  }
  out.interpVsJit = { lossAbsDiff: dLoss, gradRelDiff: dGrad };
  // 有限差分との突き合わせ
  const gc = [];
  for (const name of BODIES) {
    const body = AC.creature.build(AC.creature.preset(name));
    for (const T of [30, 60]) {
      const L = AC.createLab({ body, T, seed: 1, source: src });
      const r = L.model.gradCheck({ eps: 1e-6, seed: 7 });
      gc.push({ body: name, T, relErr: r.relErr, ad: r.ad, fd: r.fd });
    }
  }
  out.gradCheck = gc;
  out.gradCheckMax = Math.max(...gc.map((r) => r.relErr));
  return out;
}

function train(o, src, iters, consts) {
  const runs = [];
  for (const name of BODIES) {
    const body = AC.creature.build(AC.creature.preset(name));
    for (const seed of SEEDS) {
      const lab = AC.createLab({ body, T: 500, seed, source: src });
      for (const [k, v] of Object.entries(consts || {})) lab.model.set(k, v);
      let first = NaN, div = 0, nan = 0;
      for (let i = 0; i < iters; i++) {
        const r = lab.trainer.step();
        if (i === 0) first = r.loss;
        if (r.diverged) div++;
        if (!Number.isFinite(r.loss)) nan++;
      }
      lab.model.P.set(lab.trainer.best.P);
      const final = lab.model.rollout();
      const shown = o.show(lab);
      // 初期パラメータでの指標
      const lab0 = AC.createLab({ body, T: 500, seed, source: src });
      for (const [k, v] of Object.entries(consts || {})) lab0.model.set(k, v);
      lab0.model.rollout();
      const shown0 = o.show(lab0);
      const m = {}; for (const k of Object.keys(shown)) m[k] = [r3(shown0[k]), r3(shown[k])];
      runs.push({ body: name, seed, loss0: r3(first), lossBest: r3(lab.trainer.best.loss), lossReplay: r3(final), diverged: div, nan, metrics: m });
    }
  }
  return runs;
}

const METRIC_LABEL = {
  maxCy: ['重心の最高高さ', 'm'], finalCx: ['最後の重心 x', 'm'], effort: ['筋肉の仕事', ''], finalTop: ['最後の最上点', 'm'],
  minTopLate: ['終盤 1/4 の最上点の最小', 'm'], finalBottom: ['最後の最下点', 'm'], finalSpeed2: ['最後の速さ²の平均', 'm²/s²'],
  turn: ['回転角(積分)', 'rad'], geoTurn: ['回転角(2 質点の向きで実測)', 'rad'],
};
const EXTRA = {
  jump: { ev: ['maxCy'] },
  back: { ev: ['finalCx'] },
  eco: { ev: ['finalCx', 'effort'], note: '重み違いの比較（同条件・別実行）: 重み 0 では距離 2.1〜3.4m・仕事 1.25〜1.58、重み 3（既定）では距離 1.4〜2.2m・仕事 0.81〜0.89 で、仕事は約 4 割減る代わりに距離も減る。重み 1 では仕事は減らず（1.40〜1.54）、重み 2 では galloper/seed2 が 200 反復のあいだ初期値（loss 0.154）から一度も改善しなかった（重みに対して単調でなく、この目的は地形が荒い）。' },
  tall: { ev: ['finalTop', 'minTopLate', 'finalBottom'], note: '体の静止時の高さは約 0.75m、筋肉の伸び 30% から静的な上限は 0.9m 台なので、改善幅はもともと小さい。浮きの減点が無い旧案は「終盤に跳ぶ」に化けた（hopper/seed2 は最後に重心 2.0m の空中）ため不採用。' },
  spin: { ev: ['turn', 'geoTurn'], note: '積分した回転角とは独立に、最も離れた 2 質点を結ぶ向きの回転角でも実際に回っていることを確認。' },
  ice: { ev: ['finalCx'], note: '摩擦 0.15 では重心の加速度の上限が mu×g ≈ 1.47 m/s² なので、2 秒での理論上限は約 2.9m。galloper/seed2 は初期値が偶然良く、改善は小さい。' },
  hill: { ev: ['finalCx'], note: '初期の乱数の脳は坂を後ろへずり落ちる（x が負）ことが多い。hopper/seed2 は「落ちなくなった」止まりで、登れてはいない。' },
  target: { ev: ['finalCx', 'finalSpeed2'], note: '目標は x=2。体内時計で筋肉が動き続けるので、最後の速さは 0 にはならない。最後のずれだけを見る旧案（終盤の積算なし）は 200 反復でのずれが 0.11〜0.33m と大きかった（現行案は 0.04〜0.15m）。' },
  moon: { ev: ['finalCx'] },
  wind: { ev: ['finalCx'], note: '何もしないと風に押し戻される（初期値の x が負）。hopper/seed2 は「押し戻されなくなった」止まり。' },
};

function evidence(o, c, runs) {
  const ex = EXTRA[o.id] || { ev: [o.key] };
  const per = runs.map((r) => {
    const ms = ex.ev.map((k) => `${METRIC_LABEL[k][0]} ${r.metrics[k][0]} → ${r.metrics[k][1]}${METRIC_LABEL[k][1] ? ' ' + METRIC_LABEL[k][1] : ''}`).join(', ');
    return `${r.body}/seed${r.seed}: loss ${r.loss0} → ${r.lossBest}（${ms}）`;
  }).join('、');
  const div = runs.reduce((s2, r) => s2 + r.diverged, 0);
  const nan = runs.reduce((s2, r) => s2 + r.nan, 0);
  return `T=500・200 反復・lr 0.02・clip 1（矢印は 初期値 → 200 反復中の最良）。${per}。発散による巻き戻し ${div} 回、NaN ${nan} 回。interp と jit の差（T=30）: loss ${sci(c.interpVsJit.lossAbsDiff)}、勾配の相対差 ${sci(c.interpVsJit.gradRelDiff)}。有限差分との相対誤差（T=30/60・2 体型）最大 ${sci(c.gradCheckMax)}。${ex.note ? ex.note : ''}`;
}

function main() {
  const mode = process.argv[2] || 'all';
  const only = process.argv[3] ? process.argv[3].split(',') : null;
  const outDir = __dirname;
  const resPath = path.join(outDir, 'objectives_results.json');
  const results = fs.existsSync(resPath) ? JSON.parse(fs.readFileSync(resPath, 'utf8')) : {};
  for (const o of DEFS) {
    if (only && !only.includes(o.id)) continue;
    const t0 = Date.now();
    const src = makeSource(o);
    const R = results[o.id] || (results[o.id] = {});
    R.source = src;
    if (mode === 'check' || mode === 'all') {
      R.check = check(o, src);
      const c = R.check;
      if (!c.compile) { console.log(o.id.padEnd(7), 'COMPILE ERROR', c.error); continue; }
      console.log(o.id.padEnd(7), 'interp/jit dLoss', sci(c.interpVsJit.lossAbsDiff), 'dGrad', sci(c.interpVsJit.gradRelDiff), '| gradCheck', c.gradCheck.map((r) => `${r.body[0]}${r.T}:${sci(r.relErr)}`).join(' '));
    }
    if (mode === 'train' || mode === 'all') {
      R.runs = train(o, src, 200);
      for (const r of R.runs) console.log(o.id.padEnd(7), r.body.padEnd(8), 'seed', r.seed, 'loss', r.loss0, '->', r.lossBest, 'div', r.diverged, 'nan', r.nan, JSON.stringify(r.metrics));
    }
    console.log(o.id.padEnd(7), (Date.now() - t0) + 'ms');
  }
  fs.writeFileSync(resPath, JSON.stringify(results, null, 1));
  // 検証と学習の両方がそろった案だけ objectives.json に出す
  const objectives = [];
  for (const o of DEFS) {
    const R = results[o.id];
    if (!R || !R.check || !R.check.compile || !R.runs) continue;
    objectives.push({ id: o.id, label: o.label, description: o.description, source: R.source, metric: o.metric, evidence: evidence(o, R.check, R.runs) });
  }
  fs.writeFileSync(path.join(outDir, 'objectives.json'), JSON.stringify({ objectives }, null, 2));
  console.log('wrote objectives.json with', objectives.length, 'objectives');
}
module.exports = { DEFS, makeSource, train, check, com, maxNode, maxCom, minTopLate, meanV2, AC };
if (require.main === module) main();
