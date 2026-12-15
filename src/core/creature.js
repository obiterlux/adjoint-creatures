/* 生きものの体: 質点とばね（一部は筋肉）のグラフ。 */
(function (g) {
  'use strict';
  const AC = g.AC || (g.AC = {});

  const CELL = 0.25;

  /** 文字の格子から体を作る。'#' = 受動セル, 'm' = 筋肉セル, '.' = 空。各セルは 4 質点 + 辺 4 本 + 対角 2 本。 */
  function fromGrid(rows, opts) {
    opts = opts || {};
    const cell = opts.cell || CELL;
    const H = rows.length;
    const nodeId = new Map(), nodes = [], springMap = new Map(), cells = [];
    const node = (ix, iy) => {
      const key = ix + ',' + iy;
      if (!nodeId.has(key)) { nodeId.set(key, nodes.length); nodes.push({ x: ix * cell, y: iy * cell }); }
      return nodeId.get(key);
    };
    const spring = (a, b, muscle) => {
      const key = a < b ? a + '-' + b : b + '-' + a;
      const s = springMap.get(key);
      if (s) s.muscle = s.muscle || muscle;
      else springMap.set(key, { a: Math.min(a, b), b: Math.max(a, b), muscle });
    };
    for (let r = 0; r < H; r++) {
      const row = rows[r];
      for (let c = 0; c < row.length; c++) {
        const ch = row[c];
        if (ch === '.' || ch === ' ') continue;
        const m = ch === 'm';
        const iy = H - 1 - r;
        const n00 = node(c, iy), n10 = node(c + 1, iy), n01 = node(c, iy + 1), n11 = node(c + 1, iy + 1);
        spring(n00, n10, m); spring(n01, n11, m); spring(n00, n01, m); spring(n10, n11, m);
        spring(n00, n11, m); spring(n10, n01, m);
        cells.push({ n: [n00, n10, n11, n01], muscle: m });
      }
    }
    return { name: opts.name || '', nodes, springs: [...springMap.values()], cells };
  }

  /** 体の記述 → 配列。重心 x を 0 に、最下点を lift の高さに置く。 */
  function build(spec, opts) {
    opts = opts || {};
    const lift = opts.lift === undefined ? 0.01 : opts.lift;
    const N = spec.nodes.length, S = spec.springs.length;
    if (N < 2 || S < 1) throw new Error('体には質点 2 個以上・ばね 1 本以上が必要です');
    const x0 = new Float64Array(N), y0 = new Float64Array(N);
    let cx = 0, miny = Infinity;
    for (let i = 0; i < N; i++) { cx += spec.nodes[i].x; miny = Math.min(miny, spec.nodes[i].y); }
    cx /= N;
    for (let i = 0; i < N; i++) { x0[i] = spec.nodes[i].x - cx; y0[i] = spec.nodes[i].y - miny + lift; }
    const sa = new Int32Array(S), sb = new Int32Array(S), rest0 = new Float64Array(S), muscle = new Float64Array(S);
    for (let s = 0; s < S; s++) {
      const sp = spec.springs[s];
      if (!(sp.a >= 0 && sp.a < N && sp.b >= 0 && sp.b < N) || sp.a === sp.b) throw new Error(`ばね ${s} の端点が不正です`);
      sa[s] = sp.a; sb[s] = sp.b;
      rest0[s] = Math.hypot(x0[sp.a] - x0[sp.b], y0[sp.a] - y0[sp.b]);
      muscle[s] = sp.muscle ? 1 : 0;
    }
    // 基準姿勢（重心から見た各質点の位置）。世界プログラムが体の傾きを測るのに使う
    const rx = new Float64Array(N), ry = new Float64Array(N);
    let my = 0;
    for (let i = 0; i < N; i++) my += y0[i];
    my /= N;
    for (let i = 0; i < N; i++) { rx[i] = x0[i]; ry[i] = y0[i] - my; }
    return { name: spec.name || '', N, S, sa, sb, rest0, muscle, x0, y0, rx, ry, spec };
  }

  /** 体の配列をモデルへ流し込む（プログラムが宣言している名前だけ） */
  function applyBody(model, body) {
    const put = (name, v) => { if (model.has(name)) model.set(name, v); };
    put('sa', body.sa); put('sb', body.sb); put('rest0', body.rest0); put('muscle', body.muscle);
    put('rx', body.rx); put('ry', body.ry);
    put('x', body.x0); put('y', body.y0);
    if (model.has('vx')) model.set('vx', 0);
    if (model.has('vy')) model.set('vy', 0);
    // ボール（世界プログラムが bx, by, brad を宣言している時）: 体の少し前の地面に置く。
    // 2 mm だけ沈めて「接地している側」に置く（接地の折れ目ちょうどだと有限差分との照合がぶれる）
    if (model.has('bx') && model.has('by') && model.has('brad')) {
      let right = -Infinity;
      for (let i = 0; i < body.N; i++) right = Math.max(right, body.x0[i]);
      const cl = model.has('cell') ? model.get('cell') : 0.25;
      model.set('bx', (Math.floor((right + 0.7) / cl) + 0.5) * cl);   // 地形の標本ちょうど（折れ目）を避け、標本と標本のまん中へ
      model.set('by', model.get('brad') - 0.002);
      if (model.has('bvx')) model.set('bvx', 0);
      if (model.has('bvy')) model.set('bvy', 0);
    }
    model.validate();
    return model;
  }

  // 体型プリセットの中身は presets.js が AC.creature.PRESETS に入れる
  function preset(name) {
    const P = AC.creature.PRESETS;
    const p = Object.prototype.hasOwnProperty.call(P, name) ? P[name] : null;
    if (!p) throw new Error('未知のプリセット: ' + name);
    if (p.rows) return fromGrid(p.rows, { name: p.label });
    return { name: p.label, nodes: p.spec.nodes.map(n => ({ x: n.x, y: n.y })), springs: p.spec.springs.map(q => ({ a: q.a, b: q.b, muscle: !!q.muscle })) };
  }

  /** ソース + 体 → コンパイル済みモデルと学習器 */
  function createLab(opts) {
    const body = opts.body || build(opts.spec);
    const dims = Object.assign({ N: body.N, S: body.S }, opts.dims || {});
    const program = AC.compile(opts.source || AC.worlds.default, { dims });
    const model = new AC.Model(program, { T: opts.T || 500, engine: opts.engine || 'jit', seed: opts.seed });
    applyBody(model, body);
    const trainer = new AC.Trainer(model, { lr: opts.lr, clip: opts.clip });
    return { program, model, trainer, body };
  }

  AC.creature = { CELL, fromGrid, build, applyBody, preset, PRESETS: { galloper: { label: 'ギャロッパー', rows: ['#mm#', 'm..m', 'm..m'] } } };
  AC.createLab = createLab;
  if (typeof module !== 'undefined' && module.exports) module.exports = AC;
})(typeof globalThis !== 'undefined' ? globalThis : this);
