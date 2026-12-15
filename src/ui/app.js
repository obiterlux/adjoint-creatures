/* アプリ本体: 状態管理と 3 つのループ（舞台の実時間シミュレーション / 予知して学ぶ / 描画） */
(function () {
  'use strict';
  const AC = window.AC, R = AC.render, L10N = AC.i18n, tr = L10N.t;
  const $ = id => document.getElementById(id);
  const GW = 12, GH = 7, CP = 22;
  const PHYS = ['x', 'y', 'vx', 'vy'];

  const S = {
    grid: [], presetId: 'galloper', freeSpec: null,
    objective: 'go', terrainKind: 'flat', terrain: null, terra: null, sculpt: false, sculpting: null,
    goalX: 3, hasGoal: false, flagDrag: false, odoBase: 0,
    world: { on: true, mode: 'none', clock: 0, sens: {}, els: {}, gGround: null, gRest: null, design: false, ms: 0 }, terrainBase: null,
    inspect: null,
    twin: { on: true, P0: null, a: null, b: null, W: null, tau: 0, clock: 1e9 }, adjLines: [],
    source: L10N.build('go'),
    constOverrides: {},
    seed: 1, horizon: 200, lr: 0.02, budgetMs: 8,
    learning: true, showAdjoint: true, showGhost: true,
    lab: null, rest: null, live: null, replay: [],
    ghosts: [], adj0: null, pred: 0, vizOffset: 0,
    grab: null, cam: { x: 0, y: 0, ppm: 200, cx: 400, gy: 300 }, nan: 0, meterText: '', autoWup: false,
    hist: { speed: [], grad: [] }, track: [], speed: 0, odo0: 0,
    itersPerSec: 0, msPerIter: 0, _itAcc: 0, _itTime: 0, _msAcc: 0,
    acc: 0, last: 0, histClock: 0, heatClock: 0, statClock: 0,
    compileMs: 0, errorLine: 0, frames: 0,
    slowStart: !/[?&]fast\b/.test(location.search), slow: false, autoRescue: false, stall: 0, stallCount: 0,
  };
  window.__ac = S;

  // ---------- 小物 ----------
  let toastTimer = 0;
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }
  const fmt = (v, d) => (isFinite(v) ? v.toFixed(d === undefined ? 2 : d) : '—');
  const comOf = (buf, off, N) => { let a = 0; for (let i = 0; i < N; i++) a += buf[off + i]; return a / N; };

  // ---------- 体（マス絵） ----------
  function gridFromRows(rows) {
    const g = [];
    for (let r = 0; r < GH; r++) g.push(new Array(GW).fill('.'));
    const w = Math.max(...rows.map(s => s.length)), c0 = Math.max(0, Math.floor((GW - w) / 2)), r0 = GH - rows.length;
    rows.forEach((row, r) => { for (let c = 0; c < row.length; c++) if (r0 + r >= 0 && c0 + c < GW) g[r0 + r][c0 + c] = row[c] === ' ' ? '.' : row[c]; });
    return g;
  }
  function specFromGrid() {
    if (S.freeSpec) return { name: S.freeSpec.name, nodes: S.freeSpec.nodes.map(n => ({ x: n.x, y: n.y })), springs: S.freeSpec.springs.map(q => ({ a: q.a, b: q.b, muscle: q.muscle })) };
    return AC.creature.fromGrid(S.grid.map(r => r.join('')));
  }
  function drawPainter() {
    const cv = $('painter'), ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (let r = 0; r < GH; r++) for (let c = 0; c < GW; c++) {
      const ch = S.grid[r][c];
      ctx.fillStyle = ch === 'm' ? '#ff6b7a' : ch === '#' ? '#7aa2c8' : '#141a22';
      ctx.fillRect(c * CP + 1, r * CP + 1, CP - 2, CP - 2);
    }
    ctx.fillStyle = '#3a4656'; ctx.fillRect(0, GH * CP - 1, cv.width, 2);
    if (S.freeSpec) {
      // 自由形の体（格子ではない）の見取り図
      const ns = S.freeSpec.nodes;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const n of ns) { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); }
      const k = Math.min((cv.width - 40) / Math.max(0.1, x1 - x0), (cv.height - 40) / Math.max(0.1, y1 - y0));
      const X = n => cv.width / 2 + (n.x - (x0 + x1) / 2) * k, Y = n => cv.height - 20 - (n.y - y0) * k;
      ctx.fillStyle = 'rgba(11,14,19,0.82)'; ctx.fillRect(0, 0, cv.width, cv.height);
      for (const q of S.freeSpec.springs) {
        ctx.strokeStyle = q.muscle ? '#ff6b7a' : '#7aa2c8'; ctx.lineWidth = q.muscle ? 2 : 1.3;
        ctx.beginPath(); ctx.moveTo(X(ns[q.a]), Y(ns[q.a])); ctx.lineTo(X(ns[q.b]), Y(ns[q.b])); ctx.stroke();
      }
      ctx.fillStyle = '#e6edf5';
      for (const n of ns) { ctx.beginPath(); ctx.arc(X(n), Y(n), 2.5, 0, 6.2832); ctx.fill(); }
      ctx.fillStyle = '#8b98a9'; ctx.font = '11px sans-serif'; ctx.textAlign = 'left';
      ctx.fillText(tr('painter.free'), 6, 14);
    }
  }
  let paintTimer = 0;
  function initPainter() {
    const cv = $('painter');
    cv.width = GW * CP; cv.height = GH * CP;
    cv.style.width = cv.width + 'px'; cv.style.height = cv.height + 'px';
    let down = false;
    const paint = e => {
      const rc = cv.getBoundingClientRect();
      const c = Math.floor((e.clientX - rc.left) / CP), r = Math.floor((e.clientY - rc.top) / CP);
      if (c < 0 || c >= GW || r < 0 || r >= GH) return;
      const brush = document.querySelector('input[name=brush]:checked').value;
      if (S.freeSpec) {
        S.freeSpec = null; S.grid = gridFromRows(['.']);
        // 転がる体のために自動で 0 にした「姿勢を保つ重み」は、まっさらな自作の体へ持ち越さない
        if (S.autoWup) { delete S.constOverrides.wup; S.autoWup = false; }
      }
      if (S.grid[r][c] === brush) { drawPainter(); return; }
      S.grid[r][c] = brush;
      drawPainter();
      clearTimeout(paintTimer);
      paintTimer = setTimeout(() => {
        S.presetId = null; markPreset();
        if (!rebuild({ keepBrain: false, keepLive: false })) return;
        toast(tr('toast.reborn'));
      }, 450);
    };
    cv.addEventListener('pointerdown', e => { down = true; cv.setPointerCapture(e.pointerId); paint(e); });
    cv.addEventListener('pointermove', e => { if (down) paint(e); });
    cv.addEventListener('pointerup', () => { down = false; });
    cv.addEventListener('pointercancel', () => { down = false; });
  }
  function markPreset() {
    document.querySelectorAll('#presets button').forEach(b => b.classList.toggle('active', b.dataset.id === S.presetId));
  }
  function initPresets() {
    const box = $('presets');
    box.innerHTML = '';
    for (const [id, p] of Object.entries(AC.creature.PRESETS)) {
      const b = document.createElement('button');
      const tx = L10N.preset(id, p); b.textContent = tx.label; b.dataset.id = id; b.title = tx.note || '';
      b.addEventListener('click', () => {
        S.presetId = id;
        // 転がる体は、プリセットの consts（wup = 0）を当てる。計測の道具（tools/gait.js）も同じ値を当てる
        const roller = !!(p.consts && p.consts.wup === 0);
        if (roller) S.constOverrides.wup = 0; else if (S.autoWup) delete S.constOverrides.wup;
        S.autoWup = roller;
        if (roller) toast(tr('toast.rollerWup'));
        if (p.rows) { S.freeSpec = null; S.grid = gridFromRows(p.rows); }
        else { S.freeSpec = AC.creature.preset(id); S.grid = gridFromRows(['.']); }
        drawPainter(); markPreset();
        rebuild({ keepBrain: false, keepLive: false });
      });
      box.appendChild(b);
    }
    markPreset();
  }

  // ---------- コンパイルと再構築 ----------
  function hostError(key, vars, isDL) {
    const msg = tr(key, vars);
    const err = isDL ? new AC.DLError(msg, { line: 1, col: 1 }) : new Error(msg);
    err.i18nKey = key; err.i18nVars = vars;
    return err;
  }
  function hostContract(program, body) {
    for (const n of PHYS) {
      const a = Object.prototype.hasOwnProperty.call(program.arrays, n) ? program.arrays[n] : null;
      if (!a || a.kind !== 'state' || a.size !== body.N) throw hostError('err.stateDecl', { n }, true);
    }
  }
  function scalarConsts(program) {
    return program.arrayList.filter(a => a.kind === 'const' && a.type === 'float' && a.shape.length === 0 && !a.builtin && a.range);
  }
  function rebuild(opts) {
    opts = opts || {};
    exitInspect();
    const source = opts.source === undefined ? S.source : opts.source;
    const spec = specFromGrid();
    if (!spec.springs.length) { toast(tr('err.emptyBody')); showCompileError(hostError('err.emptyBody'), tr('status.prevBody'), 'prevBody'); return false; }
    let body, program;
    const t0 = performance.now();
    try {
      body = AC.creature.build(spec);
      program = AC.compile(source, { dims: { N: body.N, S: body.S } });
      hostContract(program, body);
    } catch (e) { showCompileError(e); return false; }
    let model;
    try {
      model = new AC.Model(program, { T: S.horizon, seed: S.seed });
      AC.creature.applyBody(model, body);
      // 文法は通っても舞台が成り立たない値は、理由を出して直前の世界のまま動かす
      if (!(model.dt > 0 && model.dt <= 0.02)) throw hostError('err.dt', { dt: model.dt });
      if (model.nP > 60000) throw hostError('err.nP', { n: model.nP.toLocaleString() });
    } catch (e) { showCompileError(e); return false; }
    S.compileMs = performance.now() - t0;
    // 目の位置（前・上のセル）
    body.eyeCell = -1;
    if (spec.cells && spec.cells.length) {
      let best = -Infinity;
      spec.cells.forEach((c, k) => { let ex = 0, ey = 0; for (const n of c.n) { ex += body.x0[n]; ey += body.y0[n]; } const sc = ex + 0.7 * ey; if (sc > best) { best = sc; body.eyeCell = k; } });
    }
    const prevProg = S.lab ? S.lab.program : null;
    for (const a of scalarConsts(program)) {
      const pa = prevProg && Object.prototype.hasOwnProperty.call(prevProg.arrays, a.name) ? prevProg.arrays[a.name] : null;
      const def = a.init ? a.init.value : 0;
      // ソース側で既定値が書き換えられた定数は、スライダーの上書きよりソースを優先する
      if (pa && pa.init && pa.init.value !== def) delete S.constOverrides[a.name];
      if (Object.prototype.hasOwnProperty.call(S.constOverrides, a.name)) model.set(a.name, Math.min(a.range[1], Math.max(a.range[0], S.constOverrides[a.name])));
    }
    // 地形（const ground[G], cell, gx0 があれば舞台の地形を流し込む）と旗（const goal）
    const own = n => Object.prototype.hasOwnProperty.call(program.arrays, n) ? program.arrays[n] : null;
    const ga = own('ground'), isScalar = n => { const a = own(n); return a && a.kind === 'const' && a.type === 'float' && a.shape.length === 0; };
    let terra = null;
    if (ga && ga.kind === 'const' && ga.type === 'float' && ga.shape.length === 1 && ga.size >= 2 && isScalar('cell') && isScalar('gx0') && model.get('cell') > 0) {
      const cell = model.get('cell'), gx0 = model.get('gx0');
      if (!S.terrain || S.terrain.length !== ga.size || !S.terra || S.terra.cell !== cell || S.terra.gx0 !== gx0) { S.terrain = AC.worlds.terrain(S.terrainKind, ga.size, cell, gx0); S.terrainBase = Float64Array.from(S.terrain); }
      model.set('ground', S.terrain);
      terra = { ground: S.terrain, gx0, cell };
    }
    const hasGoal = isScalar('goal');
    // ボール（世界プログラムが状態 bx, by, bvx, bvy と半径 brad を宣言している時だけ、舞台に描いてつかめるようにする）
    const isState = n => Object.prototype.hasOwnProperty.call(program.arrays, n) && program.arrays[n].space === 'S' && program.arrays[n].size === 1;
    S.ball = isState('bx') && isState('by') && isState('bvx') && isState('bvy') && isScalar('brad')
      ? { bx: model.arr('bx').off, by: model.arr('by').off, bvx: model.arr('bvx').off, bvy: model.arr('bvy').off, r: model.get('brad'), drag: null }
      : null;
    if (hasGoal) model.set('goal', S.goalX);
    const old = S.lab;
    let kept = 0;
    if (opts.keepBrain && old) {
      for (const a of program.arrayList) {
        if (a.space !== 'P') continue;
        const b = Object.prototype.hasOwnProperty.call(old.program.arrays, a.name) ? old.program.arrays[a.name] : null;
        if (b && b.space === 'P' && b.size === a.size) { model.P.set(old.model.P.subarray(b.off, b.off + b.size), a.off); kept++; }
      }
    }
    // 「学習前の自分」用に、生まれたての脳を取っておく（脳を引き継いだ時は、前の「生まれたて」をそのまま使う）
    if (!(kept > 0 && S.twin.P0 && S.twin.P0.length === model.nP)) S.twin.P0 = Float64Array.from(new AC.Model(program, { T: 1, seed: S.seed }).P);
    S.twin.a = new Float64Array(model.nS); S.twin.b = new Float64Array(model.nS); S.twin.W = new Float64Array(model.nW); S.twin.clock = 1e9;
    const trainer = new AC.Trainer(model, { lr: S.lr, clip: 1, online: true });
    if (opts.keepBrain && old) trainer.iter = old.trainer.iter;
    const rest = Float64Array.from(model.init);
    const live = { a: new Float64Array(model.nS), b: new Float64Array(model.nS), W: new Float64Array(model.nW), tau: 0, steps: 0 };
    live.a.set(rest);
    let placeAt = null;
    if (opts.keepLive && old && S.live && old.body.N === body.N) {
      for (const n of PHYS) {
        const ao = old.program.arrays[n], an = program.arrays[n];
        live.a.set(S.live.a.subarray(ao.off, ao.off + ao.size), an.off);
      }
      live.tau = S.live.tau; live.steps = S.live.steps;
      if (S.ball) {
        // ボール: 前の世界にもあれば位置を引き継ぎ、無ければ「いまの体」の少し前の地面に置く
        const had = n => Object.prototype.hasOwnProperty.call(old.program.arrays, n) && old.program.arrays[n].space === 'S' && old.program.arrays[n].size === 1;
        if (had('bx') && had('by') && had('bvx') && had('bvy')) {
          for (const n of ['bx', 'by', 'bvx', 'bvy']) live.a[program.arrays[n].off] = S.live.a[old.program.arrays[n].off];
        } else {
          let right = -Infinity;
          for (let i = 0; i < body.N; i++) right = Math.max(right, live.a[program.arrays.x.off + i]);
          const cl = model.has('cell') ? model.get('cell') : 0.25;
          const nx = (Math.floor((right + 0.7) / cl) + 0.5) * cl;   // 標本ちょうどの x は地形の折れ目なので避ける
          live.a[S.ball.bx] = nx; live.a[S.ball.by] = (terra ? AC.worlds.groundAt(terra, nx) : 0) + S.ball.r - 0.002;
          live.a[S.ball.bvx] = 0; live.a[S.ball.bvy] = 0;
        }
      }
    } else {
      let ox = 0;
      if (old && S.live) { const c = comOf(S.live.a, old.model.arr('x').off, old.body.N); if (Number.isFinite(c) && Math.abs(c) < 1e4) ox = c; }
      placeAt = ox;
      if (S.live) live.tau = S.live.tau;
      S.track = []; S.speed = 0;
    }
    S.terra = terra; S.hasGoal = hasGoal; S.nan = 0; S.meterText = '';
    S.world.sens = {}; S.world.gGround = null; S.world.gRest = null;
    try { S.worldStmts = AC.ir.countStmts(AC.worldAdjoint(program).funcs.step.body); } catch (e) { S.worldStmts = 0; }
    S.lab = { program, model, trainer, body };
    S.rest = rest; S.live = live; S.replay = []; S.ghosts = []; S.adj0 = null; S.grab = null;
    if (placeAt !== null) placeBody(placeAt);
    S.source = source; S.errorLine = 0;
    S.flipRescue = L10N.isDefaultSource(source, S.objective);
    S.autoRescue = S.flipRescue && ['go', 'back', 'eco', 'morph'].indexOf(S.objective) >= 0;
    // 転倒の番人（loss で見る）は、既定のままの「進む系」の目的だけで使う。書き換えた loss は大きさが分からないので使わない
    const oDef = AC.worlds.objectives.find(o => o.id === S.objective);
    S.fallMargin = oDef && oDef.fall && S.flipRescue ? oDef.fall : 0;
    S.stall = 0; S.stallCount = 0;
    buildSliders();
    // エディタの文が「いま動いている文」と違う（= 文法エラーのまま体だけ替えた）なら、成功と言わずエラーを出し続ける
    let editorErr = null;
    const edText = $('code').value;
    if (edText !== source) {
      try { hostContract(AC.compile(edText, { dims: { N: body.N, S: body.S } }), body); } catch (e) { editorErr = e; }
    }
    if (editorErr) showCompileError(editorErr, tr('status.bodyChanged'), 'bodyChanged');
    else showCompileOk(kept);
    refreshViewers();
    setTimeout(verify, 60);
    return true;
  }

  function showCompileOk(kept) {
    const st = S.lab.program.stats, m = S.lab.model;
    const el = $('compileStatus');
    S.lastStatus = { ok: true, kept };
    el.className = 'mono small ok';
    el.textContent = tr('status.ok', { ms: fmt(S.compileMs, 1), step: st.step, stepAdj: st.step_adj, world: S.worldStmts, loss: st.loss, lossAdj: st.loss_adj, nP: m.nP, nS: m.nS, kept: kept ? tr('status.kept') : '' });
    updateGutter();
  }
  /** noteKey: 言語を切り替えた時に注記を訳し直すための鍵（省略時は「直前の世界のまま」） */
  function showCompileError(e, note, noteKey) {
    const el = $('compileStatus');
    S.lastStatus = { ok: false, e, noteKey: noteKey || 'prevWorld' };
    el.className = 'mono small ng';
    const isDL = e && e.name === 'DLError';
    S.errorLine = isDL ? e.line : 0;
    const msg = e && e.i18nKey ? tr(e.i18nKey, e.i18nVars) : L10N.dlError(isDL ? e.rawMessage : (e && e.message ? e.message : e));
    el.textContent = (isDL ? `✗ ${e.line}:${e.col}  ${msg}` : `✗ ${msg}`) + '\n  ' + (note || tr('status.prevWorld'));
    updateGutter();
  }
  /** 言語を切り替えた時に、いまの状態表示を訳し直す */
  function redrawStatus() {
    const st = S.lastStatus;
    if (!st || !S.lab) return;
    if (st.ok) showCompileOk(st.kept); else showCompileError(st.e, tr('status.' + st.noteKey), st.noteKey);
  }
  function refreshViewers() {
    const p = S.lab.program;
    // 行の対応（source map）: コンパイラが随伴の各文に「元になった世界プログラムの行」を刻んでいる
    // lines = その印字行に溶け込んだ文の行もすべて（最適化で 1 つの式に畳まれた累積など）。無ければ line だけ
    const pl = f => (AC.printLines
      ? AC.printLines(f).map(l => ({ text: L10N.irText(l.text), line: l.line, lines: l.lines && l.lines.length ? l.lines : (l.line > 0 ? [l.line] : []) }))
      : L10N.irText(AC.print(f)).split('\n').map(text => ({ text, line: 0, lines: [] })));
    S.adjMap = pl(p.funcs.loss_adj).concat(pl(p.funcs.step_adj));
    S.adjLines = S.adjMap.map(l => l.text);
    S.hasMap = S.adjMap.some(l => l.line > 0);
    S.lineCount = {};
    for (const l of S.adjMap) if (l.text.trim() !== '}') for (const n of l.lines) S.lineCount[n] = (S.lineCount[n] || 0) + 1;
    renderAdjoint();
    updateGutter();
    showLineAdjoint();
    try {
      const W = AC.worldAdjoint(p);
      $('wadjText').textContent = tr('wadj.head') + L10N.irText(AC.print(W.funcs.loss) + '\n' + AC.print(W.funcs.step));
    } catch (e) { $('wadjText').textContent = tr('wadj.fail', { e: L10N.dlError(e && e.message ? e.message : e) }); }
    $('jsText').textContent = tr('js.head1') + p._jit.step_adj.source + tr('js.head2') + p._jit.step.source;
  }

  const escHtml = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  /** 随伴プログラムのタブ: 各文の左に「元になった世界プログラムの行」を出す。番号を押すとその行へ飛ぶ */
  function renderAdjoint() {
    let html = `<span class="cm">${escHtml(tr('adj.head1'))}</span>\n`;
    if (S.hasMap) html += `<span class="cm">${escHtml(tr('adj.head2'))}</span>\n`;
    html += '\n';
    for (let i = 0; i < S.adjMap.length; i++) {
      const l = S.adjMap[i];
      html += `<span class="al" data-l="${l.line}" data-ls="${l.lines.join(' ')}">${S.hasMap ? `<span class="src">${l.line > 0 ? 'L' + l.line : ''}</span>` : ''}${escHtml(l.text)}</span>\n`;
    }
    $('adjText').innerHTML = html;
    S.adjHit = -1;
  }
  /** 世界プログラムの ln 行目から作られた随伴の文を、随伴タブの中で光らせる */
  function markAdjointHits(ln) {
    if (S.adjHit === ln) return;
    S.adjHit = ln;
    const box = $('adjText');
    box.querySelectorAll('.al.hit').forEach(e => e.classList.remove('hit'));
    if (S.hasMap && ln > 0) box.querySelectorAll(`.al[data-ls~="${ln}"]`).forEach(e => e.classList.add('hit'));
  }
  function showTab(id) {
    const b = document.querySelector(`.tab[data-tab="${id}"]`);
    if (b && !b.classList.contains('active')) b.click();
  }
  /** エディタのカーソルを ln 行目へ移し、見える位置まで巻く */
  function jumpToLine(ln) {
    const code = $('code'), lines = code.value.split('\n');
    if (!(ln >= 1 && ln <= lines.length)) return;
    let pos = 0;
    for (let i = 0; i < ln - 1; i++) pos += lines[i].length + 1;
    showTab('src');
    code.focus();
    code.setSelectionRange(pos, pos + lines[ln - 1].length);
    const lh = parseFloat(getComputedStyle(code).lineHeight) || 18;
    code.scrollTop = Math.max(0, (ln - 1) * lh - code.clientHeight * 0.4);
    $('gutter').scrollTop = code.scrollTop; $('hl').scrollTop = code.scrollTop;
    showLineAdjoint();
  }

  // ---------- 定数スライダー ----------
  function buildSliders() {
    const box = $('sliders');
    box.innerHTML = '';
    const { program, model } = S.lab;
    S.world.els = {};
    for (const a of scalarConsts(program)) {
      const row = document.createElement('div'); row.className = 'row';
      const lab = document.createElement('label'); lab.textContent = L10N.sliderLabel(a.label) || a.name; lab.title = a.name;
      const inp = document.createElement('input'); inp.type = 'range'; inp.min = a.range[0]; inp.max = a.range[1]; inp.step = 'any'; inp.value = model.get(a.name);
      const val = document.createElement('span'); val.className = 'v';
      const show = v => {
        const oob = v < a.range[0] - 1e-9 || v > a.range[1] + 1e-9;   // エディタで range の外の値を書いた時（つまみは端に張り付く）
        val.textContent = (oob ? '⚠' : '') + (Math.abs(v) >= 1e5 ? v.toExponential(1) : Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2));
        val.classList.toggle('oob', oob);
        val.title = oob ? tr('slider.oob', { lo: a.range[0], hi: a.range[1] }) : '';
      };
      inp.addEventListener('input', () => {
        const q = (a.range[1] - a.range[0]) / 400, v = Math.min(a.range[1], Math.max(a.range[0], Math.round(+inp.value / q) * q));
        S.constOverrides[a.name] = v; S.lab.model.set(a.name, v); show(v);
        if (a.name === 'wup') S.autoWup = false;
        S.lab.trainer.resetLossWatch();   // 世界が変わったので「前の世界での最良の loss」とは比べない
      });
      show(model.get(a.name));
      const sens = document.createElement('span'); sens.className = 's'; sens.textContent = '▶';
      S.world.els[a.name] = sens;
      row.append(lab, inp, sens, val); box.appendChild(row);
    }
  }

  // ---------- 世界への随伴: 同じ逆伝播を、定数空間（世界の定数・地形・体の寸法）にも配る ----------
  function worldAdjoint() {
    const { model, program } = S.lab, L = S.live, Wd = S.world;
    const t0 = performance.now();
    model.init.set(L.a); model.t0 = L.tau;
    const loss = model.rollout();
    if (!Number.isFinite(loss)) return;
    const GC = model.backwardWorld();
    for (let i = 0; i < GC.length; i++) if (!Number.isFinite(GC[i])) return;
    for (const a of scalarConsts(program)) Wd.sens[a.name] = (Wd.sens[a.name] === undefined ? GC[a.off] : 0.95 * Wd.sens[a.name] + 0.05 * GC[a.off]);   // 約 3 秒の移動平均（歩調の 1 周期ごとに向きが変わるので）
    if (S.terra) {
      const ga = model.arr('ground');
      if (!Wd.gGround || Wd.gGround.length !== ga.size) Wd.gGround = new Float64Array(ga.size);
      for (let i = 0; i < ga.size; i++) Wd.gGround[i] = 0.7 * Wd.gGround[i] + 0.3 * GC[ga.off + i];
      if (Wd.mode !== 'none' && !S.sculpting) adaptTerrain(loss);
    }
    const ra = Object.prototype.hasOwnProperty.call(program.arrays, 'rest0') ? program.arrays.rest0 : null;
    if (ra && ra.space === 'C' && ra.size === S.lab.body.S) {
      if (!Wd.gRest || Wd.gRest.length !== ra.size) Wd.gRest = new Float64Array(ra.size);
      for (let i = 0; i < ra.size; i++) Wd.gRest[i] = 0.85 * Wd.gRest[i] + 0.15 * GC[ra.off + i];
    } else Wd.gRest = null;
    Wd.ms = performance.now() - t0;
    showSens();
    if (S.constLine && (Wd.tick = ((Wd.tick || 0) + 1) % 3) === 0) showLineAdjoint();   // const の行を見ている間は、約 0.4 秒ごとに数値を更新
  }
  function showSens() {
    const Wd = S.world, list = scalarConsts(S.lab.program);
    let mx = 0;
    const val = a => -(Wd.sens[a.name] || 0) * (a.range[1] - a.range[0]);
    for (const a of list) mx = Math.max(mx, Math.abs(val(a)));
    for (const a of list) {
      const el = Wd.els[a.name]; if (!el) continue;
      const v = val(a);
      if (!Wd.on || !(mx > 0)) { el.style.opacity = 0; continue; }
      el.textContent = v > 0 ? '▶' : '◀';
      el.style.opacity = (0.3 + 0.7 * Math.abs(v) / mx).toFixed(2);
      el.title = `∂loss/∂${a.name} = ${(Wd.sens[a.name] || 0).toExponential(2)}\n${tr(v > 0 ? 'sens.up' : 'sens.down')}\n${tr('sens.note')}`;
    }
  }
  /** 地形そのものを勾配で動かす（味方 = loss を下げる向き / 敵 = loss を上げる向き） */
  /* 接触を含む loss は、地形を 1 mm 動かすだけで勾配の線形近似から外れることがある（勾配そのものは差分と合う）。
     そこで歩幅を直線探索する: 30 mm から半分ずつ 5 段まで試し、「同じ状態・同じ脳での予知の loss」が
     本当に狙った向き（味方 = 下がる / 敵 = 上がる）へ動いた歩幅だけを採用する。どれも駄目なら動かさない。 */
  function adaptTerrain(loss) {
    const Wd = S.world, model = S.lab.model, n = Wd.gGround.length;
    if (!S.terrainBase || S.terrainBase.length !== n) S.terrainBase = Float64Array.from(S.terrain);
    if (!Wd.g0 || Wd.g0.length !== n) Wd.g0 = new Float64Array(n);
    Wd.g0.set(S.terra.ground);
    let rate = 0.03, ok = false, L1 = loss, moved = false;
    for (let k = 0; k < 5 && !ok; k++, rate *= 0.5) {
      S.terra.ground.set(Wd.g0);
      if (!AC.worlds.adaptTerrain(S.terra.ground, S.terrainBase, Wd.gGround, Wd.mode, { rate })) break;
      moved = true;
      model.set('ground', S.terrain);
      L1 = model.rollout();
      ok = Number.isFinite(L1) && (Wd.mode === 'help' ? L1 < loss : L1 > loss);
    }
    if (!ok && moved) { S.terra.ground.set(Wd.g0); model.set('ground', S.terrain); }
    Wd.tTry = 0.97 * (Wd.tTry || 0) + 1;
    Wd.tOk = 0.97 * (Wd.tOk || 0) + (ok ? 1 : 0);
    if (ok) Wd.tGain = Wd.tGain === undefined ? L1 - loss : 0.9 * Wd.tGain + 0.1 * (L1 - loss);
  }
  /** 地形がいまどれだけ元から動いているか（最大の変位 m） */
  function terrainDevNow() {
    if (!S.terra || !S.terrainBase) return 0;
    const g = S.terra.ground, b = S.terrainBase;
    let d = 0;
    for (let i = 0; i < g.length; i++) d = Math.max(d, Math.abs(g[i] - b[i]));
    return d;
  }

  // ---------- 解剖: 時間を止めて、予知（前進）と逆伝播（随伴の流れ）をコマ送りで見る ----------
  function enterInspect() {
    if (!S.lab || S.inspect) return;
    const { model, body } = S.lab, L = S.live;
    model.init.set(L.a); model.t0 = L.tau;
    const loss = model.rollout();
    let wild = !Number.isFinite(loss);
    for (let i = 0; i < model.TR.length && !wild; i++) if (!(Math.abs(model.TR[i]) < 1e6)) wild = true;
    if (wild) { toast(tr('toast.inspectDiverged')); return; }
    model.backward();
    const T = model.T, nS = model.nS, N = body.N;
    const I = { T, nS, nW: model.nW, loss, t: T, play: -1, hold: 0, TR: Float64Array.from(model.TR), aTR: Float64Array.from(model.aTR), WT: Float64Array.from(model.WT), aWT: Float64Array.from(model.aWT), np: new Float64Array(T + 1), nv: new Float64Array(T + 1), refP: 0, refV: 0 };
    const xo = model.arr('x').off, yo = model.arr('y').off, vxo = model.arr('vx').off, vyo = model.arr('vy').off;
    for (let t = 0; t <= T; t++) {
      let a = 0, b = 0;
      for (let i = 0; i < N; i++) {
        const o = t * nS;
        const p = Math.hypot(I.aTR[o + xo + i], I.aTR[o + yo + i]), v = Math.hypot(I.aTR[o + vxo + i], I.aTR[o + vyo + i]);
        a += p * p; b += v * v;
        if (p > I.refP) I.refP = p;
        if (v > I.refV) I.refV = v;
      }
      I.np[t] = Math.sqrt(a); I.nv[t] = Math.sqrt(b);
    }
    S.inspect = I;
    $('insT').max = T; $('insT').value = T;
    $('inspectBar').classList.add('show'); $('btnInspect').classList.add('active'); $('tips').style.opacity = 0;
    document.body.classList.add('inspecting');
    $('btnInspect').textContent = tr('inspect.exit');
    markPlay();
  }
  function exitInspect() {
    if (!S.inspect) return;
    S.inspect = null;
    $('inspectBar').classList.remove('show'); $('btnInspect').classList.remove('active');
    document.body.classList.remove('inspecting');
    $('btnInspect').textContent = tr('inspect.enter');
    S.acc = 0;
  }
  function markPlay() {
    const I = S.inspect; if (!I) return;
    $('insBack').classList.toggle('active', I.play < 0);
    $('insFwd').classList.toggle('active', I.play > 0);
    $('insPause').classList.toggle('active', I.play === 0);
  }
  function inspectTick(dtReal) {
    const I = S.inspect;
    if (I.play !== 0) {
      if (I.hold > 0) { I.hold -= dtReal; if (I.hold <= 0) I.t = I.play < 0 ? I.T : 0; }
      else {
        I.t += I.play * dtReal * I.T / 5;       // 予知の全長を 5 秒かけて流す
        if (I.t <= 0) { I.t = 0; I.hold = 0.9; } else if (I.t >= I.T) { I.t = I.T; I.hold = 0.9; }
      }
      $('insT').value = Math.round(I.t);
    }
  }
  function drawInspect(ctx, w, h, cam) {
    const I = S.inspect, { model, body } = S.lab, N = body.N;
    const t = Math.max(0, Math.min(I.T, Math.round(I.t))), o = t * I.nS;
    const xa = model.arr('x'), ya = model.arr('y'), vxa = model.arr('vx'), vya = model.arr('vy');
    const X = I.TR.subarray(o + xa.off, o + xa.off + N), Y = I.TR.subarray(o + ya.off, o + ya.off + N);
    const cxAt = tt => comOf(I.TR, tt * I.nS + xa.off, N), cyAt = tt => comOf(I.TR, tt * I.nS + ya.off, N);
    if (S.ball) {
      R.ball(ctx, cam, I.TR[I.T * I.nS + S.ball.bx], I.TR[I.T * I.nS + S.ball.by], S.ball.r, { ghost: true, alpha: 0.5 });
      R.ball(ctx, cam, I.TR[o + S.ball.bx], I.TR[o + S.ball.by], S.ball.r);
    }
    // 予知した重心の軌跡と、途中の姿
    ctx.save();
    ctx.strokeStyle = 'rgba(143,211,255,0.7)'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 3]); ctx.beginPath();
    for (let tt = 0; tt <= I.T; tt += 2) { const px = R.sx(cam, cxAt(tt)), py = R.sy(cam, cyAt(tt)); if (tt === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }
    ctx.stroke(); ctx.restore();
    for (const f of [0, 0.5, 1]) {
      const tt = Math.round(I.T * f); if (Math.abs(tt - t) < I.T * 0.08) continue;
      const oo = tt * I.nS;
      R.body(ctx, cam, body, I.TR.subarray(oo + xa.off, oo + xa.off + N), I.TR.subarray(oo + ya.off, oo + ya.off + N), { ghost: true, alpha: 0.28, color: '#8fd3ff' });
    }
    const hasAct = model.has('act') && model.arr('act').space === 'W' && model.arr('act').size === body.S && t < I.T;
    const act = hasAct ? I.WT.subarray(t * I.nW + model.arr('act').off, t * I.nW + model.arr('act').off + body.S) : null;
    R.body(ctx, cam, body, X, Y, { act, eye: true, lookX: 0.6, lookY: 0 });
    // 随伴: 位置（黄）と速度（水色）。全時刻で共通の基準で描くので、流れの大小がそのまま見える
    R.adjoint(ctx, cam, X, Y, I.aTR.subarray(o + vxa.off, o + vxa.off + N), I.aTR.subarray(o + vya.off, o + vya.off + N), N, { ref: I.refV, color: '#6fd6ff', len: 52 });
    R.adjoint(ctx, cam, X, Y, I.aTR.subarray(o + xa.off, o + xa.off + N), I.aTR.subarray(o + ya.off, o + ya.off + N), N, { ref: I.refP, color: '#ffd866', len: 52 });
    // 下端: 随伴の大きさの時間変化と、いまの時刻。系列ごとに自分の最大で割った線形の軸
    // （対数で 2 本を同じ軸に置くと、桁の違う 2 本がどちらも水平線に見えてしまう）
    const gx0 = 16, gx1 = w - 16, gy1 = h - 50, gh = 46;
    const series = [[I.np, '#ffd866', '255,216,102'], [I.nv, '#6fd6ff', '111,214,255']];
    let any = false;
    for (const sr of series) { let mx = 0; for (let k = 0; k <= I.T; k++) { const v = sr[0][k]; if (v > mx && isFinite(v)) mx = v; } sr.push(mx); if (mx > 0) any = true; }
    if (any) {
      ctx.save();
      ctx.fillStyle = 'rgba(10,13,18,0.6)'; ctx.fillRect(gx0 - 6, gy1 - gh - 16, gx1 - gx0 + 12, gh + 22);
      const cx = gx0 + (gx1 - gx0) * t / I.T;
      for (const [arr, col, rgb, mx] of series) {
        if (!(mx > 0)) continue;
        const X = k => gx0 + (gx1 - gx0) * k / I.T, Yv = k => gy1 - gh * Math.min(1, Math.max(0, arr[k] / mx || 0));
        // いまの時刻より未来側（まだ逆流してきていない側）を薄く塗る
        ctx.fillStyle = `rgba(${rgb},0.10)`; ctx.beginPath(); ctx.moveTo(X(t), gy1);
        for (let k = t; k <= I.T; k++) ctx.lineTo(X(k), Yv(k));
        ctx.lineTo(X(I.T), gy1); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = col; ctx.lineWidth = 1.4; ctx.beginPath();
        for (let k = 0; k <= I.T; k++) { if (k === 0) ctx.moveTo(X(k), Yv(k)); else ctx.lineTo(X(k), Yv(k)); }
        ctx.stroke();
      }
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(cx, gy1 - gh - 4); ctx.lineTo(cx, gy1 + 2); ctx.stroke();
      ctx.font = '10.5px Consolas, monospace'; ctx.fillStyle = '#aab6c5'; ctx.textAlign = 'left';
      ctx.fillText(tr('ins.axis', { p: series[0][3].toExponential(1), v: series[1][3].toExponential(1) }), gx0, gy1 - gh - 5);
      ctx.restore();
    }
    $('insLabel').textContent = tr('ins.label', { t: fmt(t * model.dt, 3), np: I.np[t].toExponential(1) });
    $('hud').textContent = tr('ins.hud', { h: fmt(I.T * model.dt, 2), loss: fmt(I.loss, 3) });
  }

  // ---------- 検証（AD vs 有限差分, JIT vs 参照インタプリタ） ----------
  function verify() {
    if (!S.lab) return;
    const { program, body, model } = S.lab;
    const el = $('verify');
    try {
      const mk = (T, engine) => {
        const m = new AC.Model(program, { T, engine, seed: S.seed });
        AC.creature.applyBody(m, body);
        m.C.set(model.C); m.K.set(model.K); m.P.set(model.P);
        if (m.has('grab')) m.set('grab', -1);
        if (m.has('kgrab')) m.set('kgrab', 0);
        return m;
      };
      const gc = mk(40, 'jit').gradCheck({ eps: 1e-6, seed: 7 });
      const mi = mk(6, 'interp'), mj = mk(6, 'jit');
      const li = mi.rollout(), lj = mj.rollout();
      mi.backward(); mj.backward();
      let dg = 0, gm = 0;
      for (let i = 0; i < mi.nP; i++) { dg = Math.max(dg, Math.abs(mi.G[i] - mj.G[i])); gm = Math.max(gm, Math.abs(mj.G[i])); }
      const ok1 = gc.relErr < 1e-4, ok2 = dg <= 1e-9 * Math.max(1, gm) && Math.abs(li - lj) <= 1e-12 * Math.max(1, Math.abs(lj));
      el.innerHTML = '';
      const line = (ok, text) => { const d = document.createElement('div'); d.className = ok ? 'ok' : 'ng'; d.textContent = (ok ? '✓ ' : '✗ ') + text; el.appendChild(d); };
      const ex = (v, d) => (Number.isFinite(v) ? v.toExponential(d) : tr('verify.diverged'));
      line(ok1, tr('verify.ad', { ad: ex(gc.ad, 6), fd: ex(gc.fd, 6), rel: ex(gc.relErr, 1) }));
      line(ok2, tr('verify.jit', { dg: ex(dg, 1) }));
      // 世界への随伴: 定数（先頭のスライダー定数・地形・ばねの自然長）についての勾配も有限差分と比べる
      let ok3 = true;
      const names = [];
      const sc = scalarConsts(program)[0]; if (sc) names.push(sc.name);
      for (const n of ['ground', 'rest0']) if (Object.prototype.hasOwnProperty.call(program.arrays, n) && program.arrays[n].space === 'C') names.push(n);
      if (names.length) {
        const mw = mk(40, 'jit'), parts = [];
        for (const n of names) { const r = mw.gradCheckConst(n, { eps: 1e-6, seed: 11 }); const good = r.relErr < 1e-3 || Math.abs(r.ad - r.fd) < 1e-9; ok3 = ok3 && good; parts.push(tr('verify.worldPart', { n, rel: ex(r.relErr, 1) })); }
        line(ok3, tr('verify.world', { parts: parts.join('\n') }));
      }
      S.verifyOk = ok1 && ok2 && ok3;
    } catch (e) {
      el.innerHTML = '';
      const d = document.createElement('div'); d.className = 'ng'; d.textContent = tr('verify.exc') + L10N.dlError(e && e.message ? e.message : e); el.appendChild(d);
      S.verifyOk = false;
    }
  }

  // ---------- 舞台の実時間シミュレーション ----------
  function setGrab(on) {
    const m = S.lab.model;
    if (!m.has('grab')) return;
    if (on && S.grab) {
      m.set('grab', S.grab.node);
      if (m.has('kgrab')) m.set('kgrab', 5000);
      if (m.has('mx')) m.set('mx', S.grab.mx);
      if (m.has('my')) m.set('my', S.grab.my);
    } else {
      m.set('grab', -1);
      if (m.has('kgrab')) m.set('kgrab', 0);
    }
  }
  function resetPose(keepPlace) {
    const { model, body } = S.lab;
    let cx = keepPlace ? comOf(S.live.a, model.arr('x').off, body.N) : 0;
    if (!Number.isFinite(cx) || Math.abs(cx) > 1e4) cx = 0;
    placeBody(cx);
  }
  /** 基準姿勢を、重心の x が cx になる位置の「地面の上」に置く */
  function placeBody(cx) {
    const { model, body } = S.lab, L = S.live;
    const xo = model.arr('x').off, yo = model.arr('y').off;
    L.a.set(S.rest);
    let top = -Infinity;
    for (let i = 0; i < body.N; i++) { L.a[xo + i] += cx; top = Math.max(top, AC.worlds.groundAt(S.terra, L.a[xo + i])); }
    if (S.terra && isFinite(top)) for (let i = 0; i < body.N; i++) L.a[yo + i] += top;
    if (S.ball) { L.a[S.ball.bx] += cx; L.a[S.ball.by] += AC.worlds.groundAt(S.terra, L.a[S.ball.bx]) || 0; S.ball.drag = null; }
    S.cam.y = AC.worlds.groundAt(S.terra, cx) || 0;   // カメラの高さも即座に合わせる（階段の上から出発点へ戻った時など）
    S.stall = 0; S.stallCount = 0;
    S.replay = []; S.ghosts = []; S.track = [];
    if (S.lab && S.lab.trainer) S.lab.trainer.resetLossWatch();   // 置き直した直後は止まった所から走り出すので、「前の最良」とは比べない
  }
  /** 世界の端に近づいたら、積算距離を保ったまま出発点へ戻す */
  function wrapWorld() {
    if (!S.terra || !S.lab) return;
    const { model, body } = S.lab;
    const cx = comOf(S.live.a, model.arr('x').off, body.N);
    const lo = S.terra.gx0 + 5, hi = S.terra.gx0 + (S.terra.ground.length - 1) * S.terra.cell - 8;
    if (!Number.isFinite(cx) || (cx > lo && cx < hi)) return;
    // まっ平らな地形（旗なし）なら、体勢も速度もそのままで反対側の端へ平行移動する。物理は x の平行移動で変わらないので、
    // 見た目にも学習にも切れ目が出ない（動くのは地面の目盛りだけ）。つかんでいる間は、離すまで待つ
    const g = S.terra.ground;
    let flat = !S.hasGoal;
    for (let i = 1; i < g.length && flat; i++) if (Math.abs(g[i] - g[0]) > 1e-9) flat = false;
    if (flat) {
      if (S.grab || (S.ball && S.ball.drag)) return;
      const dx = (cx >= hi ? lo + 3 : hi - 3) - cx, xo = model.arr('x').off, N = body.N;
      const shift = buf => { for (let i = 0; i < N; i++) buf[xo + i] += dx; if (S.ball) buf[S.ball.bx] += dx; };
      shift(S.live.a);
      for (const e of S.replay) shift(e.s);
      for (const G of S.ghosts) for (let i = 0; i < G.x.length; i++) G.x[i] += dx;
      for (const q of S.track) q.x += dx;
      if (S.twin.a && S.twin.a.length === S.live.a.length) { shift(S.twin.a); if (S.twin.x0 !== undefined) S.twin.x0 += dx; }
      S.cam.x += dx; S.odo0 += dx;
      if (Number.isFinite(S.comX)) S.comX += dx;
      return;
    }
    S.odoBase += cx - S.odo0; S.odo0 = 0;
    resetPose(false); S.cam.x = 0;
    toast(tr('toast.edge'));
  }
  /** つかんでいるボールを手（マウス）の位置に固定する */
  function holdBall(buf) {
    const b = S.ball, d = b.drag;
    buf[b.bx] = d.x; buf[b.by] = Math.max((AC.worlds.groundAt(S.terra, d.x) || 0) + b.r, d.y);
    buf[b.bvx] = 0; buf[b.bvy] = 0;
  }
  function liveStep(n) {
    const { model } = S.lab, L = S.live;
    if (S.hasGoal) model.set('goal', S.goalX);
    setGrab(true);
    for (let k = 0; k < n; k++) {
      L.W.fill(0); L.b.fill(0);
      if (S.ball && S.ball.drag) holdBall(L.a);
      model.stepOn(L.a, 0, L.b, 0, L.W, 0, L.tau);
      const t = L.a; L.a = L.b; L.b = t;
      L.tau += model.dt; L.steps++;
      if (L.steps % 50 === 0) {
        S.replay.push({ s: Float64Array.from(L.a), t: L.tau });
        if (S.replay.length > 40) S.replay.shift();
      }
    }
    setGrab(false);
    if (S.ball) {
      if (S.ball.drag) holdBall(L.a);
      // ボールを見失ったら（遠くへ飛んだ・数値が壊れた）、体の前へ置き直す
      const cxb = comOf(L.a, model.arr('x').off, S.lab.body.N), bx = L.a[S.ball.bx];
      if (Number.isFinite(cxb) && (!Number.isFinite(bx) || !Number.isFinite(L.a[S.ball.by]) || Math.abs(bx - cxb) > 14)) {
        const nx = cxb + 1.4;
        L.a[S.ball.bx] = nx; L.a[S.ball.by] = (AC.worlds.groundAt(S.terra, nx) || 0) + S.ball.r; L.a[S.ball.bvx] = 0; L.a[S.ball.bvy] = 0;
        toast(tr('toast.ballReset'));
      }
    }
    // 計器（meter）は舞台では使わないので、積もらないよう毎回 0 に戻す
    for (const a of model.meters) L.a.fill(0, a.off, a.off + a.size);
    let bad = false;
    for (let i = 0; i < L.a.length && !bad; i++) if (!Number.isFinite(L.a[i])) bad = true;
    for (const n of PHYS) { const a = model.arr(n); for (let i = 0; i < a.size && !bad; i++) if (Math.abs(L.a[a.off + i]) > 1e4) bad = true; }
    if (bad) {
      // 走行距離は、最後に正常だった位置までを積算に残す
      const last = Number.isFinite(S.comX) && Math.abs(S.comX) < 1e4 ? S.comX : S.odo0;
      S.odoBase += last - S.odo0; S.odo0 = 0;
      resetPose(false); S.cam.x = 0; S.comX = 0;
      const nowB = performance.now();
      S.blowN = nowB - (S.blowPrev || -1e9) < 4000 ? (S.blowN || 0) + 1 : 1;
      S.blowPrev = nowB;
      toast(tr('toast.blowup'));
      return;
    }
    // 空のかなたへ（重力を逆にした等）: 地面から 40 m を超えたら姿勢を戻す
    {
      const cxn = comOf(L.a, model.arr('x').off, S.lab.body.N), cyn = comOf(L.a, model.arr('y').off, S.lab.body.N);
      if (cyn - (AC.worlds.groundAt(S.terra, cxn) || 0) > 40) {
        resetPose(true);
        toast(tr('toast.sky'));
        return;
      }
    }
    wrapWorld();
  }

  // ---------- 学習前の自分: 生まれたての脳で、同じ体勢から動かした影（4 秒ごとに本体と同期） ----------
  function twinStep(n) {
    const { model } = S.lab, L = S.live, Tw = S.twin;
    if (!Tw.on || !Tw.P0 || Tw.P0.length !== model.nP) return;
    Tw.clock += n * model.dt;
    let bad = false;
    for (let i = 0; i < Tw.a.length && !bad; i++) if (!(Math.abs(Tw.a[i]) < 1e4)) bad = true;
    // 本体から 25 m 以上離れた影（発散しかけ・吹き飛んだ）は、長い線になって舞台を横切るので同期し直す
    const txo = model.arr('x').off, tyo = model.arr('y').off, tN = S.lab.body.N;
    if (!bad && (Math.abs(comOf(Tw.a, txo, tN) - comOf(L.a, txo, tN)) > 25 || Math.abs(comOf(Tw.a, tyo, tN) - comOf(L.a, tyo, tN)) > 25)) bad = true;
    if (Tw.clock > 4 || bad) { Tw.a.set(L.a); Tw.tau = L.tau; Tw.clock = 0; Tw.x0 = comOf(L.a, model.arr('x').off, S.lab.body.N); return; }
    const keep = model.P;
    model.P = Tw.P0;                       // 重みだけ差し替えて、同じ世界プログラムで進める
    try {
      for (let k = 0; k < n; k++) {
        Tw.W.fill(0); Tw.b.fill(0);
        model.stepOn(Tw.a, 0, Tw.b, 0, Tw.W, 0, Tw.tau);
        const t = Tw.a; Tw.a = Tw.b; Tw.b = t;
        Tw.tau += model.dt;
      }
    } finally { model.P = keep; }
    // 進めた結果が桁外れなら、この影は描かずに次で同期し直す（1 フレームの中で 1e52 まで飛ぶことがある）
    const cxT = comOf(Tw.a, txo, tN), cyT = comOf(Tw.a, tyo, tN);
    if (!(Math.abs(cxT) < 1e4) || !(Math.abs(cyT) < 1e4)) Tw.clock = 1e9;
  }

  // ---------- カーソル行の随伴: その行で作った値 X について、逆向きプログラムの ∂X の文を拾って見せる ----------
  function showLineAdjoint() {
    const el = $('lineAdj'), code = $('code');
    if (!el || !code) return;
    const upto = code.value.slice(0, code.selectionStart), ln = upto.split('\n').length;
    const text = (code.value.split('\n')[ln - 1] || '').replace(/\/\/.*$/, '');
    S.constLine = null;   // const の行にいる間だけ下で立て直す（式の行へ移ったあとに古い定数の表示へ書き戻さない）
    const names = [];
    let m;
    if ((m = /^\s*(?:let|var)\s+([A-Za-z_][A-Za-z_0-9]*)/.exec(text))) names.push(m[1]);
    else if ((m = /^\s*([A-Za-z_][A-Za-z_0-9]*'?)\s*(?:\[[^\]]*\])?\s*(?:\+=|-=|=)(?!=)/.exec(text))) names.push(m[1]);
    const escH = escHtml;
    // (1) 行の対応があるとき: この行から「実際に」作られた文を出す（編集中でソースとずれている間は使わない）
    const synced = code.value === S.source;
    if (S.curLine !== ln) { S.curLine = ln; markGutterCursor(); }
    if (S.hasMap && synced) {
      markAdjointHits(ln);
      const hits = S.adjMap.filter(l => l.lines.indexOf(ln) >= 0 && l.text.trim() && l.text.trim() !== '}').map(l => l.text.trim());
      if (hits.length) {
        const tok = names.length ? escH('∂' + names[0]) : null;
        const isRev = h => h.indexOf('∂') >= 0;
        const rev = hits.filter(isRev), fw = hits.filter(h => !isRev(h));
        const show = rev.concat(fw).slice(0, 16).map(h => isRev(h) ? (tok ? escH(h).split(tok).join(`<mark>${tok}</mark>`) : escH(h)) : `<span class="fw">${escH(h)}</span>`).join('\n');
        el.innerHTML = tr('la.hits', { ln, n: hits.length, rev: rev.length, fw: fw.length, more: hits.length > 16 ? tr('la.first16') : '' }) + `\n${show}`;
        el.scrollTop = 0;
        return;
      }
    } else markAdjointHits(-1);
    // (0) const の行: 世界への随伴が出している「この定数への勾配」のいまの値を出す
    const mc = /^\s*const\s+([A-Za-z_][A-Za-z_0-9]*)/.exec(text);
    if (mc && synced && S.world.sens[mc[1]] === undefined && scalarConsts(S.lab.program).some(a => a.name === mc[1])) {
      el.innerHTML = tr('la.constWait', { ln, name: escH(mc[1]), stopped: S.world.on || S.world.mode !== 'none' ? '' : tr('la.stopped') });
      S.constLine = mc[1];
      return;
    }
    if (mc && synced && S.world.sens[mc[1]] !== undefined) {
      const g = S.world.sens[mc[1]], nm = escH(mc[1]);
      el.innerHTML = tr('la.const', { ln, name: nm, g: g.toExponential(3), h: fmt(S.lab.model.T * S.lab.model.dt, 2) }) + tr(g < 0 ? 'la.constUp' : 'la.constDown', { name: nm });
      S.constLine = mc[1];
      return;
    }
    S.constLine = null;
    if (!names.length) {
      el.innerHTML = tr(S.hasMap ? 'la.hintMap' : 'la.hintNoMap');
      return;
    }
    const name = names[0], token = '∂' + name;
    const isId = c => /[A-Za-z0-9_']/.test(c);
    const hits = [];
    for (let i = 0; i < S.adjLines.length; i++) {
      const L = S.adjLines[i];
      let k = L.indexOf(token), found = false;
      while (k >= 0) { const nx = L[k + token.length]; if (nx === undefined || !isId(nx)) { found = true; break; } k = L.indexOf(token, k + 1); }
      if (found) hits.push(L.trim());
    }
    if (!hits.length) {
      el.innerHTML = tr('la.none', { ln, name: escH(name), token: escH(token) });
      return;
    }
    const show = hits.slice(0, 14).map(h => escH(h).split(escH(token)).join(`<mark>${escH(token)}</mark>`)).join('\n');
    el.innerHTML = tr('la.tok', { ln, name: escH(name), token: escH(token), n: hits.length, more: hits.length > 14 ? tr('la.first14') : '' }) + `\n${show}`;
    el.scrollTop = 0;
  }

  // ---------- 予知して学ぶ（いまの状態から horizon ステップ先までを前進 → 逆伝播 → 重み更新） ----------
  function trainOnce(fromLive) {
    const { model, trainer, body } = S.lab, L = S.live;
    let src = L.a, t0 = L.tau;
    if (!fromLive && S.replay.length > 4) { const e = S.replay[(Math.random() * S.replay.length) | 0]; src = e.s; t0 = e.t; }
    // つかんでいる間・地形が敵の間・立ち上がりの間は、loss が悪いのは脳のせいではないので番人を休ませる
    trainer.lossMargin = S.grab || (S.ball && S.ball.drag) || S.sculpting || S.world.mode === 'adv' || S.slow ? 0 : (S.fallMargin || 0);
    trainer.healthy = Math.abs(S.speed) > 1.5 && S.upright > 0.6;                  // 元気に走っている間は発動させない
    trainer.lossIters = Math.max(375, Math.round(3 * (S.itersPerSec || 0)));          // 「約 3 秒」を反復数に直す（速い PC では反復が多い）
    model.init.set(src);   // 計器（meter）は rollout が 0 に戻す。筋肉の活動などの状態はそのまま引き継ぐ
    model.t0 = t0;
    const r = trainer.step();
    S.nan = r.diverged ? S.nan + 1 : 0;
    if (r.rescued) toast(tr(r.fallen ? 'toast.rescueFall' : 'toast.rescueSat', { n: trainer.rescued }));
    if (fromLive && !r.diverged) captureViz();
    return r;
  }
  function captureViz() {
    const { model, body } = S.lab, N = body.N, T = model.T;
    const picks = [0.25, 0.5, 0.75, 1].map(f => Math.max(1, Math.round(T * f)));
    if (S.ghosts.length !== picks.length || S.ghosts[0].x.length !== N) S.ghosts = picks.map(() => ({ x: new Float64Array(N), y: new Float64Array(N) }));
    picks.forEach((t, k) => {
      const gx = model.stateView(t, 'x'), gy = model.stateView(t, 'y'), G = S.ghosts[k];
      for (let i = 0; i < N; i++) { G.x[i] = gx[i]; G.y[i] = gy[i]; }
    });
    if (!S.adj0 || S.adj0.x.length !== N) S.adj0 = { x: new Float64Array(N), y: new Float64Array(N) };
    S.adj0.x.set(model.adjStateView(0, 'x')); S.adj0.y.set(model.adjStateView(0, 'y'));
    S.pred = comOf(model.TR, T * model.nS + model.arr('x').off, N) - comOf(model.TR, model.arr('x').off, N);
    S.lastLoss = model.lastLoss;
    // 計器（meter）の、予知の終わりでの値
    const sig = v => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(3));
    {
      // 計器は 3 個ごとに改行する（多いと右上の表示オプションに重なる）
      const ms = model.meters.filter(a => a.size === 1).map(a => `${a.name} ${sig(model.TR[T * model.nS + a.off])}`), rows = [];
      for (let i = 0; i < ms.length; i += 3) rows.push(ms.slice(i, i + 3).join('   '));
      S.meterText = rows.join('\n' + ' '.repeat(+tr('hud.meterIndent') || 22));
    }
  }

  // ---------- 計測 ----------
  function updateMetrics(dtReal) {
    const { model, body, trainer } = S.lab, L = S.live;
    const cx = comOf(L.a, model.arr('x').off, body.N);
    S.comX = cx; S.comY = comOf(L.a, model.arr('y').off, body.N);
    // 直立度（基準姿勢を回して重ねた時の cos。1 = まっすぐ、0 = 横倒し、-1 = 逆さ）
    if (body.rx && body.ry) {
      const xo = model.arr('x').off, yo = model.arr('y').off;
      let A = 0, B = 0;
      for (let i = 0; i < body.N; i++) { const dx = L.a[xo + i] - cx, dy = L.a[yo + i] - S.comY; A += body.rx[i] * dy - body.ry[i] * dx; B += body.rx[i] * dx + body.ry[i] * dy; }
      S.upright = B / (Math.hypot(A, B) || 1);
    } else S.upright = 1;
    S.track.push({ t: L.tau, x: cx });
    while (S.track.length > 2 && L.tau - S.track[0].t > 2.0) S.track.shift();
    const f = S.track[0];
    S.speed = L.tau - f.t > 0.2 ? (cx - f.x) / (L.tau - f.t) : 0;
    S.histClock += dtReal;
    if (S.histClock >= 0.25) {
      S.histClock = 0;
      S.hist.speed.push(S.speed);
      S.hist.grad.push(trainer.lastGradNorm > 0 ? Math.log10(trainer.lastGradNorm) : NaN);
      if (S.hist.speed.length > 240) { S.hist.speed.shift(); S.hist.grad.shift(); }
    }
    S._itTime += dtReal;
    if (S._itTime >= 0.5) {
      S.itersPerSec = S._itAcc / S._itTime;
      if (S._itAcc) S.msPerIter = S._msAcc / S._itAcc; else if (!S.learning) S.msPerIter = 0;
      S._itAcc = 0; S._itTime = 0; S._msAcc = 0;
    }
  }

  /** 「学習前の自分」を別カメラで映す小窓。本体が走り去っても、同じ体勢から始めた 2 人の差が数字と絵で残る */
  function drawTwinInset(ctx, w, h) {
    const Tw = S.twin, { model, body } = S.lab;
    if (!Tw.on || !Tw.a || !Tw.P0 || Tw.clock >= 4 || Tw.a.length !== model.nS || !Number.isFinite(Tw.x0) || w < 400) return;
    const xa = model.arr('x'), ya = model.arr('y'), N = body.N;
    const TX = Tw.a.subarray(xa.off, xa.off + N), TY = Tw.a.subarray(ya.off, ya.off + N);
    let tx = 0, ty = 0;
    for (let i = 0; i < N; i++) { tx += TX[i]; ty += TY[i]; }
    tx /= N; ty /= N;
    if (!(Math.abs(tx) < 1e4) || !(Math.abs(ty) < 1e4)) return;   // 発散した影は描かない
    const W = Math.min(208, Math.round(w * 0.4)), H = 104, x0 = 12, y0 = ($('hud').offsetHeight || 60) + 20;
    if (y0 + H > h * 0.8 - 40) return;      // 舞台が低すぎて体に重なるなら出さない
    const gyT = AC.worlds.groundAt(S.terra, tx) || 0;
    const cam2 = { x: tx, y: Math.max(Math.min(gyT, ty - 0.15), ty - 0.9), ppm: 62, cx: W * 0.5, gy: H * 0.78, noLabels: true };   // 小窓では目盛りの数字を出さない（枠で欠けるため）
    ctx.save();
    ctx.beginPath(); ctx.rect(x0, y0, W, H); ctx.clip();
    ctx.translate(x0, y0);
    R.background(ctx, W, H, cam2, [], S.terra);
    if (S.ball) R.ball(ctx, cam2, Tw.a[S.ball.bx], Tw.a[S.ball.by], S.ball.r, { ghost: true, color: '#c79bff' });
    R.body(ctx, cam2, body, TX, TY, { ghost: true, alpha: 0.95, color: '#c79bff' });
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = 'rgba(199,155,255,0.65)'; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, y0 + 0.5, W - 1, H - 1);
    ctx.font = '10.5px "Segoe UI", "Yu Gothic UI", sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(13,17,23,0.72)'; ctx.fillRect(x0 + 1, y0 + 1, W - 2, 30);
    ctx.fillStyle = '#c79bff'; ctx.fillText(tr('twin.inset', { t: Tw.clock.toFixed(1) }), x0 + 6, y0 + 4);
    const dTwin = tx - Tw.x0, dNow = (S.comX || 0) - Tw.x0, sg = v => (v >= 0 ? '+' : '') + v.toFixed(1);
    ctx.fillStyle = '#d7dee8'; ctx.fillText(tr('twin.diff', { a: sg(dTwin), b: sg(dNow) }), x0 + 6, y0 + 17);
    ctx.restore();
  }

  // ---------- 描画 ----------
  function draw(dtReal) {
    const { ctx, w, h } = R.fit($('stage'));
    const cam = S.cam;
    cam.ppm = Math.max(110, Math.min(250, w / 5.4)); cam.cx = w * 0.42; cam.gy = Math.min(h * 0.8, h - 96);
    if (!S.lab) { ctx.fillStyle = '#0f1724'; ctx.fillRect(0, 0, w, h); return; }
    const { model, body } = S.lab, L = S.live;
    if (S.inspect) {
      cam.gy = h * 0.6;   // 下に随伴のグラフを置くぶん、地面を上げる
      const I = S.inspect, tt = Math.max(0, Math.min(I.T, Math.round(I.t)));
      const icx = comOf(I.TR, tt * I.nS + model.arr('x').off, body.N), icy = comOf(I.TR, tt * I.nS + model.arr('y').off, body.N);
      const target = icx + 0.45;
      cam.x += (target - cam.x) * Math.min(1, 6 * dtReal);
      const ity = Math.max(Math.min(AC.worlds.groundAt(S.terra, icx), icy - 0.15), icy - 0.7 * (cam.gy - 30) / cam.ppm);
      cam.y += (ity - cam.y) * Math.min(1, 6 * dtReal);
      const marks = [{ x: S.odo0, color: '#7ee787', label: 'START' }];
      if (S.hasGoal) marks.push({ x: S.goalX, color: '#ffb454', label: tr('mark.flag') });
      R.background(ctx, w, h, cam, marks, S.terra);
      drawInspect(ctx, w, h, cam);
      return;
    }
    let target = (S.comX || 0) + 0.45;
    if (S.ball) {
      // ボールと体の両方が画面に入るよう、間が開いたら引きの絵にして中間を映す
      const gap = Math.max(-6, Math.min(6, L.a[S.ball.bx] - (S.comX || 0)));
      if (Number.isFinite(gap)) {
        const want = Math.max(70, Math.min(cam.ppm, w / (Math.abs(gap) + 3.4)));
        S.ballZoom = (S.ballZoom || cam.ppm) + (want - (S.ballZoom || cam.ppm)) * Math.min(1, 3 * dtReal);
        cam.ppm = S.ballZoom;
        target = (S.comX || 0) + gap * 0.5 + (0.5 - 0.42) * w / cam.ppm;
      }
    }
    cam.x += (target - cam.x) * Math.min(1, 5 * dtReal);
    // 縦にも追う: ふだんは足元の地面の高さ。高く持ち上げられた／跳んだときは、体が画面の上 7 割に収まるように
    const cyNow = S.comY || 0;
    const ty = Math.max(Math.min(AC.worlds.groundAt(S.terra, S.comX || 0), cyNow - 0.15), cyNow - 0.7 * (cam.gy - 30) / cam.ppm);
    cam.y += (ty - cam.y) * Math.min(1, 4 * dtReal);
    { const lim = 0.7 * (cam.gy - 30) / cam.ppm; cam.y = Math.min(Math.max(cam.y, cyNow - lim), cyNow + 0.4); }   // 追従が遅れても体は必ず画面内
    const marks = [{ x: S.odo0, color: '#7ee787', label: 'START' }];
    if (S.hasGoal) marks.push({ x: S.goalX, color: '#ffb454', label: tr('mark.flagDrag') });
    R.background(ctx, w, h, cam, marks, S.terra);
    if (S.terra && S.terrainBase && (S.world.mode !== 'none' || terrainDevNow() > 0.002)) R.terrainBase(ctx, cam, S.terra, S.terrainBase, w);
    if (S.terra && S.world.on) R.terrainGrad(ctx, cam, S.terra, S.world.gGround, w);
    const xa = model.arr('x'), ya = model.arr('y');
    const X = L.a.subarray(xa.off, xa.off + body.N), Y = L.a.subarray(ya.off, ya.off + body.N);
    if (S.twin.on && S.twin.a && S.twin.P0 && S.twin.clock < 4 && S.twin.a.length === model.nS) {
      const TX = S.twin.a.subarray(xa.off, xa.off + body.N), TY = S.twin.a.subarray(ya.off, ya.off + body.N);
      R.body(ctx, cam, body, TX, TY, { ghost: true, alpha: 0.75, color: '#c79bff' });
      let tx = 0, ty = -Infinity;
      for (let i = 0; i < body.N; i++) { tx += TX[i]; if (TY[i] > ty) ty = TY[i]; }
      ctx.save(); ctx.fillStyle = 'rgba(199,155,255,0.9)'; ctx.font = '10.5px sans-serif'; ctx.textAlign = 'center';
      const lx = R.sx(cam, tx / body.N);   // 影が画面の外へ出たら名札は出さない。端にかかる時は欠けないよう内側へ寄せる
      if (lx > -50 && lx < w + 50) ctx.fillText(tr('twin.tag'), Math.max(42, Math.min(w - 42, lx)), R.sy(cam, ty) - 8);
      ctx.restore();
    }
    if (S.showGhost && S.learning && S.ghosts.length) {
      S.ghosts.forEach((G, k) => R.body(ctx, cam, body, G.x, G.y, { ghost: true, alpha: 0.5 - k * 0.09, color: '#8fd3ff' }));
    }
    const act = model.has('act') && model.arr('act').space === 'W' && model.arr('act').size === body.S ? L.W.subarray(model.arr('act').off, model.arr('act').off + body.S) : null;
    if (S.ball) {
      if (S.twin.on && S.twin.a && S.twin.P0 && S.twin.clock < 4 && S.twin.a.length === model.nS) R.ball(ctx, cam, S.twin.a[S.ball.bx], S.twin.a[S.ball.by], S.ball.r, { ghost: true, alpha: 0.75, color: '#c79bff' });
      R.ball(ctx, cam, L.a[S.ball.bx], L.a[S.ball.by], S.ball.r, { held: !!S.ball.drag });
    }
    R.body(ctx, cam, body, X, Y, { act, eye: true, lookX: S.speed * 0.8, lookY: 0 });
    if (S.world.on && S.world.design && S.world.gRest) R.design(ctx, cam, body, X, Y, S.world.gRest);
    if (S.showAdjoint && S.learning && S.adj0) R.adjoint(ctx, cam, X, Y, S.adj0.x, S.adj0.y, body.N);
    drawTwinInset(ctx, w, h);
    if (S.grab) {
      const i = S.grab.node;
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(R.sx(cam, X[i]), R.sy(cam, Y[i])); ctx.lineTo(R.sx(cam, S.grab.mx), R.sy(cam, S.grab.my)); ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(R.sx(cam, S.grab.mx), R.sy(cam, S.grab.my), 6, 0, 6.2832); ctx.stroke();
    }
    let extra = '';
    if (model.has('grow') && model.arr('grow').space === 'P') {
      const ga = model.arr('grow'); let mn = 0, mx = 0;
      for (let i = 0; i < ga.size; i++) { const v = 35 * Math.tanh(0.08 * model.P[ga.off + i]); if (v < mn) mn = v; if (v > mx) mx = v; }
      extra = tr('hud.grow', { mn: fmt(mn, 0), mx: fmt(mx, 0) });
    }
    if (S.learning && S.meterText) extra = tr('hud.meters', { m: S.meterText }) + extra;
    if (S.slow) extra += tr('hud.slow', { it: S.lab.trainer.iter, max: SLOW_ITERS });
    if (S.nan >= 3) extra += tr('hud.nan');
    if (S.nan < 3 && S.blowN >= 2 && performance.now() - S.blowPrev < 4000) extra += tr('hud.blow');
    if (S.heavy) extra += tr('hud.heavy', { ms: fmt(S.msPerIter, 0) });
    const lossTxt = Number.isFinite(S.lastLoss) && Math.abs(S.lastLoss) >= 1e5 ? S.lastLoss.toExponential(1) : fmt(S.lastLoss, 3);
    const predTxt = S.learning ? (S.nan >= 3 ? tr('hud.predNan', { h: fmt(model.T * model.dt, 2) }) : tr('hud.pred', { h: fmt(model.T * model.dt, 2), sign: S.pred >= 0 ? '+' : '', pred: fmt(S.pred), loss: lossTxt })) : tr('hud.paused');
    let terrTxt = '';
    if (S.world.mode !== 'none') {
      terrTxt = tr('hud.terrain', { mode: tr(S.world.mode === 'help' ? 'hud.terrainHelp' : 'hud.terrainAdv'), cm: fmt(100 * terrainDevNow(), 1) });
      if (S.world.tGain !== undefined) terrTxt += tr('hud.terrainGain', { sign: S.world.tGain >= 0 ? '+' : '', g: fmt(S.world.tGain, 3), pct: Math.round(100 * (S.world.tOk || 0) / Math.max(1e-9, S.world.tTry || 1)) });
    }
    $('hud').textContent = tr('hud.main', { v: fmt(S.speed), d: fmt((S.comX || 0) - S.odo0 + S.odoBase, 1) }) + predTxt + extra + terrTxt;

    S.heatClock += dtReal;
    if (S.heatClock > 0.12) {
      S.heatClock = 0;
      drawHeat();
      R.line($('chartSpeed'), S.hist.speed, { color: '#7ee787', includeZero: true, capacity: 240 });
      R.line($('chartGrad'), S.hist.grad, { color: '#ffb454', capacity: 240, digits: 1 });
    }
    S.statClock += dtReal;
    if (S.statClock > 0.3) { S.statClock = 0; drawStats(); }
  }
  function drawHeat() {
    const { model, body } = S.lab;
    if (!(model.has('act') && model.arr('act').space === 'W' && model.arr('act').size === body.S)) return;
    const rows = [];
    for (let s = 0; s < body.S; s++) if (body.muscle[s] > 0) rows.push(s);
    if (!rows.length) return;
    const T = model.T, nW = model.nW, off = model.arr('act').off, WT = model.WT, aWT = model.aWT;
    const cols = Math.min(T, 200), stride = T / cols;
    R.heat($('heatAct'), rows.length, cols, (r, c) => WT[Math.floor(c * stride) * nW + off + rows[r]], 1);
    R.heat($('heatAdj'), rows.length, cols, (r, c) => -aWT[Math.floor(c * stride) * nW + off + rows[r]]);
  }
  function drawStats() {
    const { model, body, trainer, program } = S.lab;
    let nm = 0; for (let s = 0; s < body.S; s++) if (body.muscle[s] > 0) nm++;
    $('stats').textContent =
      tr('stats.iter', { v: trainer.iter.toLocaleString() }) +
      tr('stats.rate', { v: fmt(S.itersPerSec, 0) }) +
      tr('stats.ms', { v: fmt(S.msPerIter, 1) }) +
      tr('stats.steps', { f: model.T, b: model.T }) +
      tr('stats.grad', { v: trainer.lastGradNorm ? trainer.lastGradNorm.toExponential(1) : '—' }) +
      tr('stats.lr', { v: trainer.opt.lr.toPrecision(2), down: trainer.lr0 && trainer.opt.lr < trainer.lr0 * 0.99 ? tr('stats.lrDown') : '' }) +
      tr('stats.ns', { n: body.N, s: body.S }) +
      tr('stats.muscles', { n: nm }) +
      tr('stats.weights', { n: model.nP.toLocaleString() }) +
      tr('stats.recover', { n: trainer.diverged });
  }

  // ---------- メインループ ----------
  const SLOW_ITERS = 150;
  /** 行き詰まりの見張り: 進む目的（既定のまま）で 4 秒動けなければ重みをゆるめて揺さぶり、それでも 4 秒動けなければ姿勢を戻す */
  /** マス絵の体で、裏返っている（符号つき面積が負の）セルの数 */
  function flippedCells() {
    const cells = S.lab.body.spec.cells || [];
    if (!cells.length) return 0;
    const a = S.live.a, xo = S.lab.model.arr('x').off, yo = S.lab.model.arr('y').off;
    let n = 0;
    for (const q of cells) {
      const p = q.n;
      if ((a[xo + p[2]] - a[xo + p[0]]) * (a[yo + p[3]] - a[yo + p[1]]) - (a[xo + p[3]] - a[xo + p[1]]) * (a[yo + p[2]] - a[yo + p[0]]) <= 0) n++;
    }
    return n;
  }
  function stallWatch(dtReal) {
    if (!S.flipRescue || !S.learning || S.slow || S.grab || (S.ball && S.ball.drag) || S.sculpting) { S.stall = 0; S.flipT = 0; return; }
    // 裏返ったセルは、ばねの網の安定な「裏の形」なので自力ではまず戻れない。5 秒続いたら置き直す
    // （「形を保つ重み」のスライダーを触っている間は、つぶれる様子を見る実験なので何もしない）
    S.flipClock = (S.flipClock || 0) + dtReal;
    if (S.flipClock > 0.5) {
      S.flipClock = 0;
      S.flipT = S.constOverrides.wshape === undefined && flippedCells() > 0 ? (S.flipT || 0) + 0.5 : 0;
      if (S.flipT >= 5) { S.flipT = 0; resetPose(true); toast(tr('toast.flip')); return; }
    }
    if (!S.autoRescue) { S.stall = 0; return; }
    // 行き詰まり = 直近 4 秒の正味の移動が 0.3 m 未満（その場で震えているだけの体も拾う）
    // 0.5 秒ごとに距離計を記録し、直近 4 秒ぶんの最大 − 最小を見る（ずらし窓。止まってから 4 秒で拾う）
    const od = (S.comX || 0) - S.odo0 + S.odoBase;
    if (!(S.stall > 0)) { S.stallBuf = [od]; S.stallNext = 0.5; }
    S.stall = (S.stall || 0) + dtReal;
    if (S.stall < S.stallNext) return;
    S.stallNext += 0.5;
    S.stallBuf.push(od);
    if (S.stallBuf.length > 9) S.stallBuf.shift();
    if (S.stallBuf.length < 9) return;
    let lo = Infinity, hi = -Infinity;
    for (const v of S.stallBuf) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const moved = hi - lo;
    if (moved >= 0.3) { if (moved > 2) S.stallCount = 0; return; }
    S.stall = 0;
    S.stallCount = (S.stallCount || 0) + 1;
    if (S.stallCount % 2 === 1) {
      S.lab.trainer.rescue(0.6, 0.03);
      toast(tr('toast.stallShake'));
    } else {
      resetPose(true);
      toast(tr('toast.stallReset'));
    }
  }
  function frame(now) {
    const dtReal = Math.min(0.05, Math.max(0, (now - S.last) / 1000));
    S.last = now;
    S.frames++;
    if (S.lab && S.inspect) inspectTick(dtReal);
    else if (S.lab) {
      const dt = S.lab.model.dt;
      S.acc += dtReal;
      let n = Math.floor(S.acc / dt);
      if (n > 14) { n = 14; S.acc = 0; } else S.acc -= n * dt;
      if (n > 0) { liveStep(n); twinStep(n); }
      // 立ち上がりの SLOW_ITERS 反復は、3 フレームに 1 反復だけ回す（全速だと 2 秒弱で学習が終わり、過程が目に入らない）
      S.slow = S.slowStart && S.learning && S.nan < 3 && S.lab.trainer.iter < SLOW_ITERS;   // 発散中は反復が進まないので、ゆっくり再生にしない
      // 1 反復が重い（脳が大きい）時は、学習するフレームを間引いて描画を止めない
      const skip = S.msPerIter > 24 ? Math.min(30, Math.ceil(S.msPerIter / 12)) : 1;
      S.heavy = skip > 1;
      if (S.learning && (!S.slow || S.frames % 3 === 0) && S.frames % skip === 0) {
        const t0 = performance.now();
        let first = true, it = 0;
        do { trainOnce(first || Math.random() < 0.35); first = false; it++; } while (!S.slow && performance.now() - t0 < S.budgetMs && it < 40);
        S._itAcc += it; S._msAcc += performance.now() - t0;
      }
      stallWatch(dtReal);
      S.world.clock += dtReal;
      if ((S.world.on || S.world.mode !== 'none') && S.world.clock > (S.heavy ? 0.7 : 0.14)) { S.world.clock = 0; worldAdjoint(); }
      updateMetrics(dtReal);
    }
    S.quests.clock += dtReal;
    if (S.quests.clock > 0.25) { S.quests.clock = 0; questTick(); }
    draw(dtReal);
    requestAnimationFrame(frame);
  }

  // ---------- 入力 ----------
  function clampGoal(x) {
    if (!S.terra) return x;
    return Math.max(S.terra.gx0 + 8, Math.min(S.terra.gx0 + (S.terra.ground.length - 1) * S.terra.cell - 10, x));
  }
  function initStageInput() {
    const cv = $('stage');
    const pos = e => { const rc = cv.getBoundingClientRect(); return R.toWorld(S.cam, e.clientX - rc.left, e.clientY - rc.top); };
    const sculptAt = (wx, wy) => {
      const T = S.terra; if (!T) return;
      const rad = 0.45, i0 = Math.max(0, Math.floor((wx - rad - T.gx0) / T.cell)), i1 = Math.min(T.ground.length - 1, Math.ceil((wx + rad - T.gx0) / T.cell));
      const y = Math.max(-1.2, Math.min(2.5, wy));
      for (let i = i0; i <= i1; i++) {
        const d = Math.abs(T.gx0 + i * T.cell - wx) / rad; if (d >= 1) continue;
        const k = 0.5 * (1 + Math.cos(Math.PI * d));
        T.ground[i] += (y - T.ground[i]) * 0.6 * k;
      }
      // 足元を盛り上げたときに体が地面の中へ埋まらないよう、埋まった質点は地表へ持ち上げる
      const { model, body } = S.lab, L = S.live, xo = model.arr('x').off, yo = model.arr('y').off, vyo = model.arr('vy').off;
      for (let i = 0; i < body.N; i++) {
        const hgt = AC.worlds.groundAt(T, L.a[xo + i]);
        if (L.a[yo + i] < hgt) { L.a[yo + i] = hgt; if (L.a[vyo + i] < 0) L.a[vyo + i] = 0; }
      }
      S.replay = [];
    };
    cv.addEventListener('pointerdown', e => {
      if (!S.lab || S.inspect) return;
      const [wx, wy] = pos(e);
      if (S.sculpt && S.terra) {
        S.sculpting = { x: wx, y: wy }; sculptAt(wx, wy); S.lab.model.set('ground', S.terrain);
        S.terrainKind = 'custom'; markTerrain();
        cv.setPointerCapture(e.pointerId); return;
      }
      const { model, body } = S.lab, L = S.live, xo = model.arr('x').off, yo = model.arr('y').off;
      if (S.ball && Math.hypot(L.a[S.ball.bx] - wx, L.a[S.ball.by] - wy) < S.ball.r * 1.5) {
        S.ball.drag = { x: wx, y: wy };
        cv.setPointerCapture(e.pointerId); cv.classList.add('grabbing'); return;
      }
      if (S.hasGoal) {
        // 旗の竿のあたりを押したら、体が重なっていても旗を優先する
        const up = wy - AC.worlds.groundAt(S.terra, S.goalX);
        if (Math.abs(wx - S.goalX) < 0.22 && up > -0.1 && up < 0.8) { S.flagDrag = true; cv.setPointerCapture(e.pointerId); return; }
      }
      let best = -1, bd = 0.35;
      for (let i = 0; i < body.N; i++) { const d = Math.hypot(L.a[xo + i] - wx, L.a[yo + i] - wy); if (d < bd) { bd = d; best = i; } }
      if (best >= 0) {
        S.grab = { node: best, mx: wx, my: wy };
        cv.setPointerCapture(e.pointerId); cv.classList.add('grabbing');
      } else if (S.hasGoal) {
        S.flagDrag = true; S.goalX = clampGoal(wx);
        cv.setPointerCapture(e.pointerId);
      }
    });
    cv.addEventListener('pointermove', e => {
      const [wx, wy] = pos(e);
      if (S.ball && S.ball.drag) { S.ball.drag.x = wx; S.ball.drag.y = wy; }
      else if (S.grab) { S.grab.mx = wx; S.grab.my = Math.max(AC.worlds.groundAt(S.terra, wx), wy); }
      else if (S.flagDrag) S.goalX = clampGoal(wx);
      else if (S.sculpting && S.terra) {
        const p = S.sculpting, n = Math.max(1, Math.ceil(Math.hypot(wx - p.x, wy - p.y) / 0.12));
        for (let k = 1; k <= n; k++) sculptAt(p.x + (wx - p.x) * k / n, p.y + (wy - p.y) * k / n);
        p.x = wx; p.y = wy;
        S.lab.model.set('ground', S.terrain);
      }
    });
    const up = () => { if (S.sculpting && S.terrain) { S.terrainBase = Float64Array.from(S.terrain); if (S.lab) S.lab.trainer.resetLossWatch(); } if (S.ball) S.ball.drag = null; S.grab = null; S.flagDrag = false; S.sculpting = null; cv.classList.remove('grabbing'); };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  }

  // ---------- エディタの色づけ（textarea の下に同じ字組みの pre を重ねる） ----------
  const HL_FN = new Set(['sin', 'cos', 'tanh', 'exp', 'log', 'sqrt', 'abs', 'sigmoid', 'softplus', 'floor', 'min', 'max', 'pow', 'atan2', 'hypot', 'clamp', 'sq', 'relu', 'select']);
  const HL_BUILTIN = new Set(['pi', 'time', 'loss']);
  const HL_RE = /(\/\/[^\n]*)|("[^"\n]*"?)|(\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|([A-Za-z_][A-Za-z_0-9]*)('?)/g;
  const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function highlightLine(src) {
    const KW = AC.KEYWORDS instanceof Set ? AC.KEYWORDS : new Set(AC.KEYWORDS || []);
    let out = '', last = 0, m;
    HL_RE.lastIndex = 0;
    while ((m = HL_RE.exec(src))) {
      out += esc(src.slice(last, m.index)); last = HL_RE.lastIndex;
      if (m[1]) out += `<span class="c">${esc(m[1])}</span>`;
      else if (m[2]) out += `<span class="s">${esc(m[2])}</span>`;
      else if (m[3]) out += `<span class="n">${m[3]}</span>`;
      else {
        const w = m[4], cls = KW.has(w) ? 'k' : HL_FN.has(w) ? 'f' : HL_BUILTIN.has(w) ? 'b' : '';
        out += cls ? `<span class="${cls}">${w}</span>` : w;
        if (m[5]) out += `<span class="p">'</span>`;
      }
    }
    return out + esc(src.slice(last));
  }
  function updateGutter() {
    const code = $('code'), lines = code.value.split('\n'), n = lines.length;
    let html = '', hl = '';
    const lc = S.hasMap && code.value === S.source ? S.lineCount : null;
    for (let i = 1; i <= n; i++) {
      html += i === S.errorLine ? `<span class="err">${i}</span>\n` : lc && lc[i] ? `<span class="has" data-n="${i}" title="${tr('gutter.has', { n: lc[i] })}">${i}</span>\n` : i + '\n';
      const L = highlightLine(lines[i - 1]);
      hl += (i === S.errorLine ? `<span class="errline">${L || ' '}</span>` : L) + '\n';
    }
    $('gutter').innerHTML = html;
    $('hl').innerHTML = hl + '\n';
    $('gutter').scrollTop = code.scrollTop;
    $('hl').scrollTop = code.scrollTop; $('hl').scrollLeft = code.scrollLeft;
    markGutterCursor();
  }
  function markGutterCursor() {
    const g = $('gutter');
    g.querySelectorAll('.cur').forEach(e => e.classList.remove('cur'));
    const e = g.querySelector(`.has[data-n="${S.curLine}"]`);
    if (e) e.classList.add('cur');
  }
  let codeTimer = 0;
  function initEditor() {
    const code = $('code');
    $('adjText').addEventListener('click', e => {
      const a = e.target.closest ? e.target.closest('.al') : null;
      if (a && +a.dataset.l > 0) jumpToLine(+a.dataset.l);
    });
    $('lineAdj').addEventListener('click', e => {
      if (e.target.dataset && e.target.dataset.go === 'wadj') {
        showTab('wadj');
        // いま見ている定数の随伴（∂名前）が最初に出る行まで送る
        const pre = $('wadjText'), ls = pre.textContent.split('\n');
        const reTok = S.constLine ? new RegExp('∂' + S.constLine + "(?![A-Za-z0-9_'])") : null;
        const k = reTok ? ls.findIndex(L => !/^\s*\/\//.test(L) && reTok.test(L)) : -1;
        if (k >= 0) pre.scrollTop = Math.max(0, k * pre.scrollHeight / ls.length - 60);
        return;
      }
      if (!e.target.dataset || e.target.dataset.go !== 'adj') return;
      showTab('adj');
      const hit = $('adjText').querySelector('.al.hit');
      if (hit) $('adjText').scrollTop = Math.max(0, hit.offsetTop - $('adjText').offsetTop - 60);
    });
    code.value = S.source;
    code.addEventListener('input', () => {
      updateGutter();
      clearTimeout(codeTimer);
      codeTimer = setTimeout(() => { rebuild({ keepBrain: true, keepLive: true, source: code.value }); }, 450);
    });
    let lineTimer = 0;
    const lineLater = () => { clearTimeout(lineTimer); lineTimer = setTimeout(showLineAdjoint, 90); };
    for (const ev of ['click', 'keyup', 'select', 'focus']) code.addEventListener(ev, lineLater);
    code.addEventListener('scroll', () => { $('gutter').scrollTop = code.scrollTop; $('hl').scrollTop = code.scrollTop; $('hl').scrollLeft = code.scrollLeft; });
    code.addEventListener('keydown', e => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const s = code.selectionStart, t = code.selectionEnd;
        code.value = code.value.slice(0, s) + '  ' + code.value.slice(t);
        code.selectionStart = code.selectionEnd = s + 2;
        code.dispatchEvent(new Event('input'));
      }
    });
    document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === b));
      document.querySelectorAll('.tabpane').forEach(x => x.classList.toggle('active', x.id === 'tab-' + b.dataset.tab));
    }));
    $('btnMinimal').addEventListener('click', () => {
      code.value = L10N.minimal();
      if (rebuild({ keepBrain: false, keepLive: true, source: code.value })) {
        toast(tr('toast.minimal'));
        S.minimal = true;
        showMinimalNote();
      }
      updateGutter();
    });
    $('btnRevert').addEventListener('click', () => {
      code.value = L10N.build(S.objective); S.constOverrides = {};
      if (rebuild({ keepBrain: true, keepLive: true, source: code.value })) markObjective();
      updateGutter();
    });
  }

  function markObjective() {
    S.minimal = false;
    document.querySelectorAll('#objectives button').forEach(b => b.classList.toggle('active', b.dataset.id === S.objective));
    const note = AC.worlds.objectives.some(q => q.id === S.objective) ? L10N.objective(S.objective).note : '';
    $('objNote').textContent = note; $('objNote').title = note;
  }
  function showMinimalNote() {
    document.querySelectorAll('#objectives button').forEach(b => b.classList.remove('active'));
    $('objNote').textContent = tr('note.minimal'); $('objNote').title = $('objNote').textContent;
  }
  function markTerrain() {
    document.querySelectorAll('#terrains button').forEach(b => b.classList.toggle('active', b.dataset.id === S.terrainKind));
  }
  function setObjective(id) {
    const src = L10N.build(id);
    const prev = S.objective, prevText = $('code').value;
    S.objective = id;
    $('code').value = src;   // 先に差し替える（rebuild は「エディタの文」も検査するので、壊れた前の文のエラーを残さない）
    if (!rebuild({ keepBrain: false, keepLive: true, source: src })) { S.objective = prev; $('code').value = prevText; updateGutter(); return false; }
    if (S.hasGoal) S.goalX = clampGoal((Number.isFinite(S.comX) ? S.comX : 0) + 3);
    updateGutter(); markObjective();
    return true;
  }
  function setTerrain(kind) {
    exitInspect();
    S.terrainKind = kind;
    if (S.terra) {
      S.terrain.set(AC.worlds.terrain(kind, S.terrain.length, S.terra.cell, S.terra.gx0));
      S.terrainBase = Float64Array.from(S.terrain);
      S.lab.model.set('ground', S.terrain);
      S.lab.trainer.resetLossWatch();
      resetPose(true);
    } else toast(tr('toast.noTerrainArrays'));
    markTerrain();
  }
  function initModes() {
    const ob = $('objectives'); ob.innerHTML = '';
    for (const o of AC.worlds.objectives) {
      const b = document.createElement('button');
      const tx = L10N.objective(o.id); b.textContent = tx.label; b.dataset.id = o.id; b.title = tx.note;
      b.addEventListener('click', () => setObjective(o.id));
      ob.appendChild(b);
    }
    const tb = $('terrains'); tb.innerHTML = '';
    for (const t of AC.worlds.terrains) {
      const b = document.createElement('button');
      b.textContent = L10N.terrain(t.id); b.dataset.id = t.id;
      b.addEventListener('click', () => setTerrain(t.id));
      tb.appendChild(b);
    }
    const tm = $('terrainModes'); tm.innerHTML = '';
    const markMode = () => tm.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.id === S.world.mode));
    for (const id of ['none', 'help', 'adv']) {
      const b = document.createElement('button');
      b.textContent = tr('tmode.' + id); b.dataset.id = id; b.title = tr('tmode.' + id + '.tip');
      b.addEventListener('click', () => {
        S.world.mode = id; markMode();
        S.world.tTry = 0; S.world.tOk = 0; S.world.tGain = undefined;
        if (S.lab) S.lab.trainer.resetLossWatch();
        if (id !== 'none' && !S.terra) toast(tr('toast.noTerrain'));
        else if (id !== 'none') toast(tr(id === 'help' ? 'toast.help' : 'toast.adv'));
      });
      tm.appendChild(b);
    }
    markMode();
    $('chkWorld').addEventListener('change', e => { S.world.on = e.target.checked; showSens(); });
    $('chkTwin').addEventListener('change', e => { S.twin.on = e.target.checked; S.twin.clock = 1e9; });
    $('chkDesign').addEventListener('change', e => { S.world.design = e.target.checked; if (e.target.checked && !S.world.on) { S.world.on = true; $('chkWorld').checked = true; } });
    $('btnSculpt').addEventListener('click', () => {
      S.sculpt = !S.sculpt;
      $('btnSculpt').classList.toggle('active', S.sculpt);
      $('stage').classList.toggle('sculpt', S.sculpt);
      if (S.sculpt) toast(tr('toast.sculpt'));
    });
    markObjective(); markTerrain();
  }
  window.__acApi = { setObjective, setTerrain, rebuild, resetPose, enterInspect, exitInspect, setTerrainMode: id => { const b = document.querySelector(`#terrainModes button[data-id="${id}"]`); if (b) b.click(); } };

  function initControls() {
    const hz = $('rngHorizon');
    const showH = () => { $('lblHorizon').textContent = S.lab ? fmt(S.horizon * S.lab.model.dt, 2) + tr('horizon.unit') : ''; };
    hz.value = S.horizon;
    hz.addEventListener('input', () => { S.horizon = +hz.value; if (S.lab) { exitInspect(); S.lab.model.setHorizon(S.horizon); S.lab.trainer.resetLossWatch(); S.ghosts = []; } showH(); });
    $('btnLearn').addEventListener('click', () => {
      S.learning = !S.learning;
      $('btnLearn').textContent = tr(S.learning ? 'learn.stop' : 'learn.resume');
    });
    $('btnPose').addEventListener('click', () => { if (S.lab) { exitInspect(); resetPose(true); toast(tr('toast.pose')); } });
    $('btnInspect').addEventListener('click', () => { if (S.inspect) exitInspect(); else enterInspect(); });
    $('insClose').addEventListener('click', exitInspect);
    window.addEventListener('keydown', e => {
      const I = S.inspect, tag = e.target && e.target.tagName;
      const typing = tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && !/^(range|checkbox|radio)$/.test(e.target.type));
      if (!I || typing) return;
      // スライダーは Esc と Space だけ、チェックボックスと丸ボタンは Esc だけを解剖に渡す（←/→ や Space の標準の動きは奪わない）
      if (tag === 'INPUT' && e.key !== 'Escape' && !(e.target.type === 'range' && e.key === ' ')) return;
      if (e.key === 'Escape') { exitInspect(); e.preventDefault(); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { I.play = 0; I.hold = 0; I.t = Math.max(0, Math.min(I.T, Math.round(I.t) + (e.key === 'ArrowLeft' ? -1 : 1))); $('insT').value = I.t; markPlay(); e.preventDefault(); }
      else if (e.key === ' ') { I.play = I.play === 0 ? -1 : 0; I.hold = 0; if (I.play < 0 && I.t <= 0) I.t = I.T; markPlay(); e.preventDefault(); }
    });
    $('insBack').addEventListener('click', () => { const I = S.inspect; if (!I) return; I.play = -1; I.hold = 0; if (I.t <= 0) I.t = I.T; markPlay(); });
    $('insFwd').addEventListener('click', () => { const I = S.inspect; if (!I) return; I.play = 1; I.hold = 0; if (I.t >= I.T) I.t = 0; markPlay(); });
    $('insPause').addEventListener('click', () => { const I = S.inspect; if (!I) return; I.play = 0; markPlay(); });
    $('insT').addEventListener('input', e => { const I = S.inspect; if (!I) return; I.play = 0; I.hold = 0; I.t = +e.target.value; markPlay(); });
    $('btnBrain').addEventListener('click', () => {
      if (!S.lab) return;
      exitInspect();
      S.seed++;
      S.lab.model.initParams(S.seed);
      S.twin.P0 = Float64Array.from(S.lab.model.P); S.twin.clock = 1e9;
      S.lab.trainer = new AC.Trainer(S.lab.model, { lr: S.lr, clip: 1, online: true });
      toast(tr('toast.brain', { seed: S.seed }));
    });
    $('chkAdjoint').addEventListener('change', e => { S.showAdjoint = e.target.checked; });
    $('chkGhost').addEventListener('change', e => { S.showGhost = e.target.checked; });
    $('btnVerify').addEventListener('click', verify);
    S._showH = showH;
  }

  function initTips() {
    const el = $('tips'); let k = 0;
    const show = () => { el.style.opacity = 0; setTimeout(() => { const tips = L10N.tips(); el.innerHTML = tr('tips.prefix') + tips[k % tips.length]; k++; el.style.opacity = S.inspect ? 0 : 1; }, 600); };
    show(); setInterval(show, 9000);
    S._showTip = () => { const tips = L10N.tips(); el.innerHTML = tr('tips.prefix') + tips[(k + tips.length - 1) % tips.length]; };
  }

  // ---------- 実験ノート: 触って驚く所への道案内。達成は画面の状態から自動で判定する ----------
  const heightAboveGround = () => (S.comY || 0) - (S.terra ? AC.worlds.groundAt(S.terra, S.comX || 0) : 0);
  // 判定の本体は src/ui/quests.js（言語に依存しない）。文言は i18n.js の QUESTS
  const QUESTS = AC.quests.list.filter(q => q.id !== 'line' || typeof AC.printLines === 'function').map(q => ({ id: q.id, test: q.test, st: {} }));
  const qTitle = q => L10N.quest(q.id).title;
  /** 実験ノートの判定に使う観測値（0.25 秒ごと） */
  function questCtx() {
    const model = S.lab.model;
    return {
      odo: (S.comX || 0) - S.odo0 + S.odoBase, speed: S.speed, objective: S.objective, source: S.source,
      inspect: S.inspect ? { play: S.inspect.play, t: S.inspect.t, T: S.inspect.T } : null,
      hasMap: S.hasMap, adjHit: S.adjHit, adjTab: !!document.querySelector('.tab.active[data-tab="adj"]'), adjHitShown: !!document.querySelector('#adjText .al.hit'),
      g: model.has('g') ? model.get('g') : NaN, height: heightAboveGround(), presetId: S.presetId, grab: !!S.grab, comY: S.comY || 0,
      ballX: S.ball ? S.live.a[S.ball.bx] : null, ballDrag: !!(S.ball && S.ball.drag),
      worldMode: S.world.mode, terrainDev: terrainDevNow(), sliderNames: scalarConsts(S.lab.program).map(a => a.name),
    };
  }
  const QUEST_KEY = 'adjointCreatures.quests.v1';
  S.quests = { done: {}, open: false, clock: 0 };
  function saveQuests() { try { localStorage.setItem(QUEST_KEY, JSON.stringify(S.quests.done)); } catch (e) { /* file:// で保存できない環境は覚えないだけ */ } }
  function renderQuests() {
    const n = QUESTS.filter(q => S.quests.done[q.id]).length, next = QUESTS.find(q => !S.quests.done[q.id]);
    $('questBar').innerHTML = tr('quest.bar', { n, total: QUESTS.length }) + (next ? tr('quest.next', { title: qTitle(next) }) : tr('quest.all')) + `<span class="more">${tr(S.quests.open ? 'quest.open' : 'quest.closed')}</span>`;
    const list = $('questList');
    list.classList.toggle('show', S.quests.open);
    if (!S.quests.open) return;
    list.innerHTML = QUESTS.map(q => {
      const done = !!S.quests.done[q.id];
      const tx = L10N.quest(q.id);
      return `<div class="q${done ? ' done' : ''}${q === next ? ' next' : ''}" data-id="${q.id}"><span class="ck">${done ? '☑' : '☐'}</span><div><div class="t">${tx.title}</div><div class="h">${tx.how}</div></div></div>`;
    }).join('') + `<div class="foot"><button id="questReset" class="small" title="${tr('quest.reset.title')}">${tr('quest.reset')}</button></div>`;
  }
  function questTick() {
    if (!S.lab) return;
    let changed = false, c = null;
    try { c = questCtx(); } catch (e) { return; }
    for (const q of QUESTS) {
      if (S.quests.done[q.id]) continue;
      let ok = false;
      try { ok = !!q.test(c, q.st); } catch (e) { ok = false; }
      q._n = ok ? (q._n || 0) + 1 : 0;      // 一瞬の数値のぶれで達成にしない: 連続 3 回（約 0.75 秒）
      if (q._n >= 3) { S.quests.done[q.id] = true; changed = true; toast(tr('toast.quest', { title: qTitle(q) })); }
    }
    if (changed) { saveQuests(); renderQuests(); }
  }
  function initQuests() {
    try { const d = JSON.parse(localStorage.getItem(QUEST_KEY) || '{}'); if (d && typeof d === 'object') S.quests.done = d; } catch (e) { S.quests.done = {}; }
    $('questBar').addEventListener('click', () => { S.quests.open = !S.quests.open; renderQuests(); });
    $('questList').addEventListener('click', e => {
      if (e.target.id !== 'questReset') return;
      S.quests.done = {}; for (const q of QUESTS) q._n = 0;
      saveQuests(); renderQuests();
    });
    renderQuests();
  }

  // ---------- 表示言語（EN / 日本語）。文言はすべて src/ui/i18n.js ----------
  /** index.html の data-i18n（textContent）・data-i18n-html（innerHTML）・data-i18n-title（title）を訳す */
  function applyStatic() {
    document.title = tr('doc.title');
    document.querySelectorAll('[data-i18n]').forEach(e => { e.textContent = tr(e.dataset.i18n); });
    document.querySelectorAll('[data-i18n-html]').forEach(e => { e.innerHTML = tr(e.dataset.i18nHtml); });
    document.querySelectorAll('[data-i18n-title]').forEach(e => { e.title = tr(e.dataset.i18nTitle); });
    document.querySelectorAll('[data-i18n-aria]').forEach(e => { e.setAttribute('aria-label', tr(e.dataset.i18nAria)); });
    document.querySelectorAll('#langToggle button').forEach(b => { const on = b.dataset.lang === L10N.lang; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    $('btnLearn').textContent = tr(S.learning ? 'learn.stop' : 'learn.resume');
    $('btnInspect').textContent = tr(S.inspect ? 'inspect.exit' : 'inspect.enter');
  }
  /** 言語を切り替える。エディタの文が「既定の世界のまま」の時だけ、その言語の既定ソースへ差し替える（手で書き換えた文には触れない） */
  function setLanguage(lang, opts) {
    opts = opts || {};
    if (L10N.LANGS.indexOf(lang) < 0) return false;
    const code = $('code'), untouched = S.lab && code.value === S.source;
    const which = untouched ? L10N.whichDefault(S.source, S.objective) : null;
    L10N.setLang(lang, { save: opts.save !== false });
    applyStatic();
    document.querySelectorAll('#presets button').forEach(b => { const tx = L10N.preset(b.dataset.id); b.textContent = tx.label; b.title = tx.note || ''; });
    document.querySelectorAll('#objectives button').forEach(b => { const tx = L10N.objective(b.dataset.id); b.textContent = tx.label; b.title = tx.note; });
    document.querySelectorAll('#terrains button').forEach(b => { b.textContent = L10N.terrain(b.dataset.id); });
    document.querySelectorAll('#terrainModes button').forEach(b => { b.textContent = tr('tmode.' + b.dataset.id); b.title = tr('tmode.' + b.dataset.id + '.tip'); });
    drawPainter();
    let swapped = false;
    if (which) {
      const src = which.kind === 'minimal' ? L10N.minimal() : L10N.build(which.id);
      if (src !== S.source) {
        // コメントと "ラベル" だけが違う同じプログラムなので、脳も舞台の状態もそのまま引き継ぐ
        code.value = src;
        swapped = rebuild({ keepBrain: true, keepLive: true, source: src });
        if (!swapped) code.value = S.source;
      }
    }
    if (S.lab && !swapped) { buildSliders(); showSens(); redrawStatus(); refreshViewers(); verify(); }
    updateGutter();
    if (S.minimal) showMinimalNote(); else markObjective();
    if (S._showH) S._showH();
    if (S._showTip) S._showTip();
    renderQuests();
    if (opts.toast) toast(tr('toast.lang'));
    return true;
  }
  function initLanguage() {
    applyStatic();
    document.querySelectorAll('#langToggle button').forEach(b => b.addEventListener('click', () => {
      if (b.dataset.lang !== L10N.lang) setLanguage(b.dataset.lang, { save: true, toast: true });
    }));
    // スマホ幅の案内バー（閉じたら、このタブを開いている間は出さない）
    const bar = $('mobileBanner');
    if (bar) {
      let hidden = false;
      try { hidden = sessionStorage.getItem('adjointCreatures.mobileBanner') === 'closed'; } catch (e) { hidden = false; }
      if (hidden) document.body.classList.add('banner-closed');
      $('mobileBannerClose').addEventListener('click', () => {
        document.body.classList.add('banner-closed');
        try { sessionStorage.setItem('adjointCreatures.mobileBanner', 'closed'); } catch (e) { /* 覚えないだけ */ }
      });
    }
  }
  window.__acApi.setLanguage = setLanguage;

  function boot() {
    S.grid = gridFromRows(AC.creature.PRESETS[S.presetId].rows);
    initLanguage();
    initPainter(); drawPainter(); initPresets(); initEditor(); initControls(); initModes(); initStageInput(); initTips(); initQuests();
    rebuild({});
    S._showH();
    S.last = performance.now();
    requestAnimationFrame(frame);
  }
  window.addEventListener('error', e => { const el = $('compileStatus'); if (el) { el.className = 'mono small ng'; el.textContent = tr('status.internal') + e.message; } });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
