'use strict';
// 既定の世界プログラム（目的 9 種）と、世界への随伴（定数空間 C についての勾配）の検査
const test = require('node:test');
const assert = require('node:assert');
const AC = require('../src/core/index.js');

function lab(name, T, engine, opts) {
  opts = opts || {};
  const body = AC.creature.build(AC.creature.preset(name));
  const program = AC.compile(AC.worlds.build(opts.objective || 'go'), { dims: { N: body.N, S: body.S } });
  const m = new AC.Model(program, { T, seed: opts.seed || 3, engine });
  AC.creature.applyBody(m, body);
  if (opts.terrain) m.set('ground', AC.worlds.terrain(opts.terrain, m.arr('ground').size, m.get('cell'), m.get('gx0')));
  if (opts.x0 !== undefined) {
    // 出発点を地形の途中へ移し、少し沈めて最初から接地させる（接地の瞬間が差分の刻みをまたがないように）
    const x = m.view('x'), y = m.view('y');
    const T0 = { ground: m.view('ground'), gx0: m.get('gx0'), cell: m.get('cell') };
    let top = -Infinity;
    for (let i = 0; i < x.length; i++) { x[i] += opts.x0; top = Math.max(top, AC.worlds.groundAt(T0, x[i])); }
    for (let i = 0; i < y.length; i++) y[i] += top - 0.006;
  }
  return m;
}

test('目的 9 種: コンパイルでき、AD と有限差分・JIT とインタプリタが一致する', () => {
  assert.strictEqual(AC.worlds.objectives.length, 9);
  for (const o of AC.worlds.objectives) {
    const m = lab('galloper', 40, 'jit', { objective: o.id });
    const gc = m.gradCheck({ eps: 1e-6, seed: 3 });
    assert.ok(Number.isFinite(gc.loss), `${o.id}: loss が有限`);
    assert.ok(gc.relErr < 1e-5, `${o.id}: AD vs FD 相対誤差 ${gc.relErr}`);
    const mi = lab('galloper', 6, 'interp', { objective: o.id }), mj = lab('galloper', 6, 'jit', { objective: o.id });
    assert.strictEqual(mi.rollout(), mj.rollout(), `${o.id}: loss が実行系で一致`);
    mi.backward(); mj.backward();
    for (let i = 0; i < mi.nP; i++) assert.strictEqual(mi.G[i], mj.G[i], `${o.id}: 勾配 ${i} が実行系で一致`);
  }
});

test('ボール: 質点がめり込むと押し返され、反作用でボールが動く。接触を通した勾配も有限差分と一致する', () => {
  // 体の右端の質点にボールを 5 cm めり込ませて置く
  const place = m => {
    const x = m.view('x'), y = m.view('y');
    let k = 0;
    for (let i = 1; i < x.length; i++) if (x[i] > x[k] || (x[i] === x[k] && y[i] < y[k])) k = i;
    m.set('bx', x[k] + m.get('brad') - 0.05); m.set('by', Math.max(y[k], m.get('brad') - 0.002));
    return k;
  };
  const m = lab('galloper', 40, 'jit', { objective: 'ball' });
  const b0 = m.get('bx');
  assert.ok(b0 > 0.5 && Math.abs(m.get('by') - (m.get('brad') - 0.002)) < 1e-12, 'applyBody がボールを体の前の地面に置く');
  place(m);
  const bx0 = m.get('bx');
  m.P.fill(0);                      // 脳は黙らせて、接触の力だけを見る
  assert.ok(Number.isFinite(m.rollout()));
  const bxT = m.TR[m.T * m.nS + m.arr('bx').off], bgone = m.TR[m.T * m.nS + m.arr('bgone').off];
  assert.ok(bxT > bx0 + 0.01, `ボールは右へ押し出される（${bx0} → ${bxT}）`);
  assert.ok(Math.abs(bgone - (bxT - bx0)) < 1e-9, '計器 bgone はボールの変位に一致する');
  // 接触している状態からの勾配（重み・ボールの重さ・ばねの自然長）
  const m2 = lab('galloper', 40, 'jit', { objective: 'ball', seed: 5 });
  place(m2);
  const gc = m2.gradCheck({ eps: 1e-6, seed: 9 });
  assert.ok(gc.relErr < 1e-4, `AD vs FD 相対誤差 ${gc.relErr}`);
  for (const n of ['bmass', 'rest0', 'kspring']) {
    const r = m2.gradCheckConst(n, { eps: 1e-6, seed: 11 });
    assert.ok(r.relErr < 1e-3 || Math.abs(r.ad - r.fd) < 1e-9, `∂loss/∂${n}: 相対誤差 ${r.relErr}`);
  }
  // 他の目的のソースはボールの追加で 1 文字も変わらない（差し込み口が空なら空行にもならない）
  assert.ok(!/bx|kball/.test(AC.worlds.build('go')));
});

test('地形つきでも AD と有限差分が一致する（丘・坂・階段の途中から）', () => {
  for (const [name, kind, x0] of [['galloper', 'hills', 4.3], ['biped', 'hills', 6.1], ['dog', 'slope', 3.0], ['inchworm', 'rough', 5.2]]) {
    const m = lab(name, 60, 'jit', { terrain: kind, x0 });
    const gc = m.gradCheck({ eps: 1e-6, seed: 5 });
    assert.ok(gc.relErr < 1e-4, `${name}/${kind}: 相対誤差 ${gc.relErr}`);
  }
});

test('計器（meter）は試行の頭で 0 に戻り、状態は引き継がれる', () => {
  const m = lab('galloper', 30, 'jit', {});
  const a = m.arr('tilt'), mm = m.arr('m');
  m.init[a.off] = 123;            // 前の試行の残り（オンライン学習では舞台の状態をそのまま渡す）
  m.init[mm.off] = 0.5;
  const l1 = m.rollout();
  assert.strictEqual(m.TR[a.off], 0, 'tilt は 0 から');
  assert.strictEqual(m.TR[mm.off], 0.5, '筋肉の活動は引き継ぐ');
  m.init[a.off] = 0;
  assert.strictEqual(m.rollout(), l1, '計器の初期値は結果に影響しない');
});

test('世界への随伴: 定数・地形・体の寸法についての勾配が有限差分と一致する', () => {
  for (const [name, kind, x0] of [['galloper', null, 0], ['galloper', 'hills', 4.3], ['dog', 'slope', 3.0]]) {
    const m = lab(name, 60, 'jit', { terrain: kind, x0 });
    for (const c of ['g', 'mu', 'wind', 'kspring', 'cdamp', 'drag', 'omega', 'amp', 'tau', 'wup', 'rest0', 'rx', 'ground']) {
      const r = m.gradCheckConst(c, { eps: c === 'kspring' ? 1e-3 : 1e-6, seed: 5 });
      assert.ok(r.relErr < 1e-3 || Math.abs(r.ad - r.fd) < 1e-10, `${name}/${kind || 'flat'} ∂/∂${c}: AD ${r.ad} FD ${r.fd}`);
    }
  }
});

test('世界への随伴: param の勾配は学習用の backward() と同じで、JIT とインタプリタも一致する', () => {
  const m = lab('biped', 40, 'jit', { terrain: 'hills', x0: 4.3 });
  m.rollout(); m.backward();
  const G1 = Float64Array.from(m.G);
  m.backwardWorld();
  for (let i = 0; i < G1.length; i++) assert.strictEqual(m.G[i], G1[i]);
  const mi = lab('biped', 5, 'interp', { terrain: 'hills', x0: 4.3 }), mj = lab('biped', 5, 'jit', { terrain: 'hills', x0: 4.3 });
  mi.rollout(); mi.backwardWorld(); mj.rollout(); mj.backwardWorld();
  let nz = 0;
  for (let i = 0; i < mi.GC.length; i++) { assert.strictEqual(mi.GC[i], mj.GC[i], `GC[${i}]`); if (mj.GC[i] !== 0) nz++; }
  assert.ok(nz > 20, '定数への勾配が実際に配られている');
});

test('学習用の随伴は定数空間へ書かない（aC を渡さなくても動く）', () => {
  const body = AC.creature.build(AC.creature.preset('hopper'));
  const program = AC.compile(AC.worlds.default, { dims: { N: body.N, S: body.S } });
  const uses = F => { let n = 0; (function scan(b) { for (const st of b) { if (st.s === 'for') scan(st.body); else if (st.arr && st.arr.space === 'aC') n++; } })(F.body); return n; };
  assert.strictEqual(uses(program.funcs.step_adj), 0);
  assert.strictEqual(uses(program.funcs.loss_adj), 0);
  assert.ok(uses(AC.worldAdjoint(program).funcs.step) > 0);
});

test('地形の補間: ホスト側 groundAt と ∂L の式が同じ高さを返す', () => {
  const src = `
dim G = 12
const ground[G]
const cell = 0.25, gx0 = -1
state q
step {
  let u = (q - gx0) / cell
  let gi = clamp(int(u), 0, G - 2)
  let f = clamp(u - gi, 0, 1)
  q' = ground[gi] + (ground[gi + 1] - ground[gi]) * f
}
loss { loss = q }
`;
  const p = AC.compile(src, {});
  const m = new AC.Model(p, { T: 1 });
  const g = new Float64Array(12);
  for (let i = 0; i < 12; i++) g[i] = Math.sin(i * 1.7);
  m.set('ground', g);
  const T = { ground: g, gx0: -1, cell: 0.25 };
  for (const x of [-5, -1, -0.99, -0.3, 0, 0.13, 1.74, 1.75, 1.76, 9]) {
    m.set('q', x);
    assert.ok(Math.abs(m.rollout() - AC.worlds.groundAt(T, x)) < 1e-12, `x = ${x}`);
  }
});

test('地形の学習: 敵は loss を上げ、味方は下げる向きへ動き、元の地形から大きくは離れない', () => {
  const m = lab('galloper', 60, 'jit', { x0: 0 });
  const l0 = m.rollout();
  m.backwardWorld();
  const g = Float64Array.from(m.constGradView('ground'));
  const ground = m.view('ground'), base = Float64Array.from(ground);
  assert.ok(g.some(v => v !== 0), '地形への勾配が出ている');
  assert.strictEqual(AC.worlds.adaptTerrain(ground, base, g, 'adv', { rate: 2e-4 }), true);
  const lAdv = m.rollout();
  ground.set(base);
  AC.worlds.adaptTerrain(ground, base, g, 'help', { rate: 2e-4 });
  const lHelp = m.rollout();
  assert.ok(lAdv > l0, `敵: ${lAdv} > ${l0}`);
  assert.ok(lHelp < l0, `味方: ${lHelp} < ${l0}`);
  ground.set(base);
  for (let k = 0; k < 300; k++) AC.worlds.adaptTerrain(ground, base, g, 'adv', { rate: 0.05, limit: 0.3 });
  for (let i = 0; i < ground.length; i++) assert.ok(Math.abs(ground[i] - base[i]) <= 0.3 + 1e-9, `ground[${i}] = ${ground[i]}`);
  assert.strictEqual(AC.worlds.adaptTerrain(ground, base, new Float64Array(ground.length), 'adv'), false, '勾配が 0 なら動かさない');
});
