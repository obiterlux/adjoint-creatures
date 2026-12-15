/* 描画: 舞台・生きもの・随伴の矢印・ヒートマップ・折れ線 */
(function (g) {
  'use strict';
  const AC = g.AC;
  const R = {};

  R.fit = function (canvas) {
    const dpr = Math.min(2, g.devicePixelRatio || 1);
    const w = Math.max(50, canvas.clientWidth | 0), h = Math.max(50, canvas.clientHeight | 0);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  };

  const sx = (cam, x) => (x - cam.x) * cam.ppm + cam.cx;
  const sy = (cam, y) => cam.gy - (y - (cam.y || 0)) * cam.ppm;
  R.sx = sx; R.sy = sy;
  R.toWorld = (cam, px, py) => [(px - cam.cx) / cam.ppm + cam.x, (cam.gy - py) / cam.ppm + (cam.y || 0)];

  R.background = function (ctx, w, h, cam, marks, terra) {
    const GA = x => AC.worlds.groundAt(terra, x);
    const grd = ctx.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, '#0f1724'); grd.addColorStop(0.75, '#1a2536'); grd.addColorStop(1, '#141b26');
    ctx.fillStyle = grd; ctx.fillRect(0, 0, w, h);
    // カメラが桁外れの所（発散した状態を追った時）にいる間は、背景色だけ塗って戻る。
    // 1e52 のような x では x + 0.5 === x になり、下の目盛りのループが終わらなくなる
    if (!(Math.abs(cam.x) < 1e6) || !(Math.abs(cam.y) < 1e6) || !(cam.ppm > 0)) return;
    // 遠景の丘（視差）
    const layers = [{ par: 0.12, base: 0.56, amp: 26, col: '#17202e', k: 0.006 }, { par: 0.3, base: 0.68, amp: 18, col: '#131a25', k: 0.011 }];
    for (const L of layers) {
      const off = cam.x * cam.ppm * L.par;
      ctx.beginPath(); ctx.moveTo(0, h);
      for (let px = 0; px <= w; px += 8) {
        const u = (px + off) * L.k;
        ctx.lineTo(px, h * L.base - L.amp * (Math.sin(u) + 0.5 * Math.sin(u * 2.3 + 1.7)));
      }
      ctx.lineTo(w, h); ctx.closePath(); ctx.fillStyle = L.col; ctx.fill();
    }
    // 地面
    const xl = cam.x - cam.cx / cam.ppm, xr = cam.x + (w - cam.cx) / cam.ppm;
    const GY = x => sy(cam, GA(x)) + 4;
    const edge = () => {
      ctx.moveTo(0, GY(xl));
      if (terra) {
        const i0 = Math.max(0, Math.ceil((xl - terra.gx0) / terra.cell)), i1 = Math.min(terra.ground.length - 1, Math.floor((xr - terra.gx0) / terra.cell));
        for (let i = i0; i <= i1; i++) ctx.lineTo(sx(cam, terra.gx0 + i * terra.cell), sy(cam, terra.ground[i]) + 4);
      }
      ctx.lineTo(w, GY(xr));
    };
    ctx.beginPath(); edge(); ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
    ctx.fillStyle = '#0b0f15'; ctx.fill();
    ctx.strokeStyle = '#3a4656'; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.beginPath(); edge(); ctx.stroke();
    const x0 = Math.floor(xl * 2) / 2, x1 = xr;
    ctx.font = '11px Consolas, monospace'; ctx.textAlign = 'center';
    const nTick = Math.min(600, Math.ceil((x1 - x0) * 2));   // 回数で回す（浮動小数の足し算に終了を任せない）
    for (let kt = 0; kt <= nTick; kt++) {
      const x = x0 + kt * 0.5;
      const px = sx(cam, x), whole = Math.abs(x - Math.round(x)) < 1e-6, gy = GY(x);
      ctx.strokeStyle = whole ? '#4a586b' : '#2a3442'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(px, gy); ctx.lineTo(px, gy + (whole ? 10 : 5)); ctx.stroke();
      if (whole && !cam.noLabels) { ctx.fillStyle = '#5d6c80'; ctx.fillText(Math.round(x) + ' m', px, gy + 23); }
    }
    for (const m of marks || []) {
      const px = sx(cam, m.x), gy = GY(m.x);
      if (px < -40 || px > w + 40) continue;
      ctx.strokeStyle = m.color; ctx.lineWidth = 1.5; ctx.setLineDash(m.dash || []);
      ctx.beginPath(); ctx.moveTo(px, gy); ctx.lineTo(px, gy - 54); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = m.color; ctx.beginPath(); ctx.moveTo(px, gy - 54); ctx.lineTo(px + 16, gy - 48); ctx.lineTo(px, gy - 42); ctx.closePath(); ctx.fill();
      ctx.textAlign = 'left'; ctx.fillText(m.label, px + 4, gy - 60); ctx.textAlign = 'center';
    }
  };

  /** 体の寸法への随伴: ばねごとの −∂loss/∂自然長。緑の ＋ = 長いほど成績が上がる / 桃の − = 短いほど上がる（効きの大きいものだけ） */
  R.design = function (ctx, cam, body, x, y, grad) {
    if (!grad || grad.length !== body.S) return;
    let m = 0;
    for (let s = 0; s < body.S; s++) m = Math.max(m, Math.abs(grad[s]));
    if (!(m > 1e-14) || !isFinite(m)) return;
    ctx.save(); ctx.font = 'bold 12px Consolas, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let s = 0; s < body.S; s++) {
      const v = -grad[s] / m; if (Math.abs(v) < 0.3) continue;
      const a = body.sa[s], b = body.sb[s];
      const px = (sx(cam, x[a]) + sx(cam, x[b])) / 2, py = (sy(cam, y[a]) + sy(cam, y[b])) / 2, r = 4 + 4 * Math.abs(v);
      ctx.globalAlpha = 0.35 + 0.6 * Math.abs(v);
      ctx.fillStyle = '#0e1116'; ctx.beginPath(); ctx.arc(px, py, r, 0, 6.2832); ctx.fill();
      ctx.strokeStyle = ctx.fillStyle = v > 0 ? '#7ee787' : '#ff8fd0'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(px, py, r, 0, 6.2832); ctx.stroke();
      ctx.fillText(v > 0 ? '+' : '−', px, py + 0.5);
    }
    ctx.restore();
  };

  /** 地形への随伴: 各標本点で −∂loss/∂高さ（上向き = ここが高いほど成績が上がる） */
  R.terrainGrad = function (ctx, cam, terra, grad, w) {
    if (!terra || !grad) return;
    const xl = cam.x - cam.cx / cam.ppm, xr = cam.x + (w - cam.cx) / cam.ppm;
    const i0 = Math.max(0, Math.ceil((xl - terra.gx0) / terra.cell)), i1 = Math.min(terra.ground.length - 1, Math.floor((xr - terra.gx0) / terra.cell));
    let m = 0;
    for (let i = i0; i <= i1; i++) m = Math.max(m, Math.abs(grad[i]));
    if (!(m > 1e-14) || !isFinite(m)) return;
    ctx.save(); ctx.lineWidth = 2; ctx.lineCap = 'round';
    for (let i = i0; i <= i1; i++) {
      const v = -grad[i] / m; if (Math.abs(v) < 0.04) continue;
      const px = sx(cam, terra.gx0 + i * terra.cell), py = sy(cam, terra.ground[i]) + 4, len = v * 30;
      ctx.strokeStyle = ctx.fillStyle = v > 0 ? 'rgba(126,231,135,0.9)' : 'rgba(255,123,114,0.9)';
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px, py - len); ctx.stroke();
      const d = v > 0 ? -1 : 1;
      ctx.beginPath(); ctx.moveTo(px, py - len + d * 1); ctx.lineTo(px - 3.5, py - len - d * 5); ctx.lineTo(px + 3.5, py - len - d * 5); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  };
  /** 元の地形（地形が学んで変形する前）を破線で重ねる */
  R.terrainBase = function (ctx, cam, terra, base, w) {
    if (!terra || !base) return;
    const xl = cam.x - cam.cx / cam.ppm, xr = cam.x + (w - cam.cx) / cam.ppm;
    const i0 = Math.max(0, Math.floor((xl - terra.gx0) / terra.cell)), i1 = Math.min(base.length - 1, Math.ceil((xr - terra.gx0) / terra.cell));
    ctx.save();
    // 元の地形との差を塗る: 盛り上がった所 = 橙、掘れた所 = 水色（数 cm の変形でも見えるよう、地表の線も太く色づける）
    const g = terra.ground;
    for (let i = i0; i < i1; i++) {
      const d = 0.5 * (g[i] - base[i] + g[i + 1] - base[i + 1]);
      if (Math.abs(d) < 0.002) continue;
      const xa = sx(cam, terra.gx0 + i * terra.cell), xb = sx(cam, terra.gx0 + (i + 1) * terra.cell);
      const col = d > 0 ? '255,150,60' : '70,200,255', al = Math.min(0.9, 0.35 + Math.abs(d) / 0.12);
      ctx.fillStyle = `rgba(${col},${(al * 0.6).toFixed(2)})`;
      ctx.beginPath(); ctx.moveTo(xa, sy(cam, base[i])); ctx.lineTo(xb, sy(cam, base[i + 1])); ctx.lineTo(xb, sy(cam, g[i + 1])); ctx.lineTo(xa, sy(cam, g[i])); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = `rgba(${col},${al.toFixed(2)})`; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(xa, sy(cam, g[i])); ctx.lineTo(xb, sy(cam, g[i + 1])); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(160,175,195,0.45)'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
    ctx.beginPath();
    for (let i = i0; i <= i1; i++) { const px = sx(cam, terra.gx0 + i * terra.cell), py = sy(cam, base[i]) + 4; if (i === i0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }
    ctx.stroke(); ctx.restore();
  };

  const actColor = a => {
    // a > 0: 伸ばす（青） / a < 0: 縮める（赤）
    const m = Math.min(1, Math.abs(a));
    const base = [150, 160, 172], hot = a < 0 ? [255, 84, 104] : [84, 170, 255];
    const c = base.map((b, i) => Math.round(b + (hot[i] - b) * m));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  };

  /** 体を描く。opts: {act, alpha, ghost, eye, lookX} */
  R.body = function (ctx, cam, body, x, y, opts) {
    opts = opts || {};
    const alpha = opts.alpha === undefined ? 1 : opts.alpha;
    const cells = body.spec.cells;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    if (cells && cells.length) {
      for (const c of cells) {
        const n = c.n;
        ctx.beginPath();
        ctx.moveTo(sx(cam, x[n[0]]), sy(cam, y[n[0]]));
        for (let k = 1; k < 4; k++) ctx.lineTo(sx(cam, x[n[k]]), sy(cam, y[n[k]]));
        ctx.closePath();
        if (opts.ghost) { ctx.strokeStyle = opts.color || '#9fd0ff'; ctx.lineWidth = 1.2; ctx.stroke(); }
        else { ctx.fillStyle = c.muscle ? 'rgba(255,120,135,0.30)' : 'rgba(122,162,200,0.42)'; ctx.fill(); }
      }
    }
    if (!opts.ghost || !(cells && cells.length)) {
      const S = body.S, sa = body.sa, sb = body.sb, mus = body.muscle, act = opts.act;
      for (let s = 0; s < S; s++) {
        const a = sa[s], b = sb[s];
        const isM = mus[s] > 0;
        const v = isM && act ? act[s] : 0;
        ctx.strokeStyle = opts.ghost ? (opts.color || '#9fd0ff') : isM ? actColor(v * 1.6) : 'rgba(150,170,195,0.75)';
        ctx.lineWidth = opts.ghost ? 1 : isM ? 1.6 + 2.6 * Math.min(1, Math.abs(v)) : 1.3;
        ctx.beginPath(); ctx.moveTo(sx(cam, x[a]), sy(cam, y[a])); ctx.lineTo(sx(cam, x[b]), sy(cam, y[b])); ctx.stroke();
      }
    }
    if (!opts.ghost) {
      ctx.fillStyle = '#e6edf5';
      for (let i = 0; i < body.N; i++) { ctx.beginPath(); ctx.arc(sx(cam, x[i]), sy(cam, y[i]), 2.6, 0, 6.2832); ctx.fill(); }
      if (opts.eye && cells && cells.length && body.eyeCell >= 0) {
        const n = cells[body.eyeCell].n;
        let ex = 0, ey = 0;
        for (let k = 0; k < 4; k++) { ex += x[n[k]]; ey += y[n[k]]; }
        const px = sx(cam, ex / 4), py = sy(cam, ey / 4), r = Math.max(4, cam.ppm * 0.055);
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px, py, r, 0, 6.2832); ctx.fill();
        const lx = Math.max(-1, Math.min(1, (opts.lookX || 0)));
        ctx.fillStyle = '#10151c'; ctx.beginPath(); ctx.arc(px + lx * r * 0.45, py + (opts.lookY || 0) * r * 0.4, r * 0.5, 0, 6.2832); ctx.fill();
      }
    }
    ctx.restore();
  };

  /** 随伴の矢印: 各質点で −∂loss/∂位置（こちらへずれていれば成績が上がった、という向き） */
  R.adjoint = function (ctx, cam, x, y, ax, ay, N, opts) {
    opts = opts || {};
    let m = 0;
    for (let i = 0; i < N; i++) m = Math.max(m, Math.hypot(ax[i], ay[i]));
    if (!(m > 0) || !isFinite(m)) return;
    // ref を渡すと、全時刻で共通の基準に対する平方根圧縮（時刻ごとの大小が見える）。無ければその場の最大で正規化
    const ref = opts.ref > 0 ? opts.ref : 0, px0 = opts.len || 44;
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = opts.color || '#ffd866'; ctx.lineWidth = 1.6; ctx.globalAlpha = 0.9;
    for (let i = 0; i < N; i++) {
      const mag = Math.hypot(ax[i], ay[i]);
      if (!(mag > 0)) continue;
      const k = ref ? px0 * Math.sqrt(Math.min(1, mag / ref)) / mag : px0 / m;
      const dx = -ax[i] * k, dy = ay[i] * k; // 画面の y は下向き
      const len = Math.hypot(dx, dy);
      if (len < 3) continue;
      const px = sx(cam, x[i]), py = sy(cam, y[i]);
      const qx = px + dx, qy = py + dy, ux = dx / len, uy = dy / len;
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(qx, qy); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(qx, qy); ctx.lineTo(qx - ux * 6 - uy * 3, qy - uy * 6 + ux * 3); ctx.lineTo(qx - ux * 6 + uy * 3, qy - uy * 6 - ux * 3); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  };

  /** rows×cols の値を発散カラーマップで描く。get(r, c) が値を返す */
  R.heat = function (canvas, rows, cols, get, scale) {
    if (rows < 1 || cols < 1) return;
    if (canvas.width !== cols || canvas.height !== rows) { canvas.width = cols; canvas.height = rows; }
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(cols, rows), d = img.data;
    let m = scale || 0;
    if (!scale) {
      // 外れ値 1 個で全体が暗くならないよう、絶対値の 97 パーセンタイルを基準にする
      const abs = new Float64Array(rows * cols);
      let n = 0;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const v = Math.abs(get(r, c)); if (isFinite(v)) abs[n++] = v; }
      if (n) { const a = abs.subarray(0, n); a.sort(); m = a[Math.min(n - 1, Math.floor(n * 0.97))] || a[n - 1]; }
    }
    m = m || 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        let v = get(r, c) / m;
        if (!isFinite(v)) v = 0;
        const a = Math.min(1, Math.abs(v)), s = Math.sqrt(a);
        const o = (r * cols + c) * 4;
        if (v < 0) { d[o] = 20 + 235 * s; d[o + 1] = 22 + 62 * s; d[o + 2] = 30 + 74 * s; }
        else { d[o] = 20 + 64 * s; d[o + 1] = 22 + 148 * s; d[o + 2] = 30 + 225 * s; }
        d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  };

  R.line = function (canvas, data, opts) {
    opts = opts || {};
    // 表示上の大きさ × 画素密度に合わせる（固定 400px を縮めると目盛りの数字が潰れて読めない）
    const dpr = window.devicePixelRatio || 1;
    const cw = Math.max(40, Math.round((canvas.clientWidth || canvas.width) * dpr)), ch = Math.max(20, Math.round((canvas.clientHeight || canvas.height) * dpr));
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = cw / dpr, h = ch / dpr;
    ctx.clearRect(0, 0, w, h);
    let lo = opts.min, hi = opts.max;
    if (lo === undefined || hi === undefined) {
      lo = Infinity; hi = -Infinity;
      for (const v of data) { if (isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
      if (!isFinite(lo)) { lo = 0; hi = 1; }
      if (opts.includeZero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
      if (hi - lo < 1e-9) { hi += 0.5; lo -= 0.5; }
      const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
    }
    const Y = v => h - 2 - (v - lo) / (hi - lo) * (h - 4);
    if (lo < 0 && hi > 0) { ctx.strokeStyle = '#2f3a48'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, Y(0)); ctx.lineTo(w, Y(0)); ctx.stroke(); }
    const n = data.length;
    if (n > 1) {
      ctx.strokeStyle = opts.color || '#ffb454'; ctx.lineWidth = 1.6; ctx.beginPath();
      let pen = false;
      const cap = opts.capacity || n;
      for (let i = 0; i < n; i++) {
        const v = data[i];
        if (!isFinite(v)) { pen = false; continue; }
        const px = (i + (cap - n)) / (cap - 1) * (w - 2) + 1, py = Y(v);
        if (pen) ctx.lineTo(px, py); else { ctx.moveTo(px, py); pen = true; }
      }
      ctx.stroke();
    }
    ctx.fillStyle = '#8b98a9'; ctx.font = '10px Consolas, monospace'; ctx.textAlign = 'left';
    ctx.fillText(hi.toFixed(opts.digits === undefined ? 2 : opts.digits), 3, 10);
    ctx.fillText(lo.toFixed(opts.digits === undefined ? 2 : opts.digits), 3, h - 3);
    if (n) { ctx.textAlign = 'right'; ctx.fillStyle = opts.color || '#ffb454'; const lastV = data[n - 1]; if (isFinite(lastV)) ctx.fillText(lastV.toFixed(opts.digits === undefined ? 2 : opts.digits), w - 3, 10); }
  };

  /** ボール（世界プログラムが宣言した円）。転がりが見えるよう、進んだ距離に合わせて縫い目を回す */
  R.ball = function (ctx, cam, x, y, r, opts) {
    opts = opts || {};
    if (!isFinite(x) || !isFinite(y)) return;
    const px = sx(cam, x), py = sy(cam, y), pr = Math.max(2, r * cam.ppm);
    ctx.save();
    ctx.globalAlpha = opts.alpha === undefined ? 1 : opts.alpha;
    ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2);
    if (opts.ghost) { ctx.strokeStyle = opts.color || '#8fd3ff'; ctx.lineWidth = 1.2; ctx.stroke(); ctx.restore(); return; }
    const g = ctx.createRadialGradient(px - pr * 0.35, py - pr * 0.35, pr * 0.1, px, py, pr);
    g.addColorStop(0, '#fff3c4'); g.addColorStop(1, '#e8a33d');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = opts.held ? '#ffffff' : '#7a4c12'; ctx.lineWidth = opts.held ? 2 : 1.5; ctx.stroke();
    const a = x / r;
    ctx.strokeStyle = 'rgba(122,76,18,.75)'; ctx.lineWidth = 1.2; ctx.beginPath();
    ctx.moveTo(px + Math.cos(a) * pr, py + Math.sin(a) * pr); ctx.lineTo(px - Math.cos(a) * pr, py - Math.sin(a) * pr);
    ctx.moveTo(px - Math.sin(a) * pr, py + Math.cos(a) * pr); ctx.lineTo(px + Math.sin(a) * pr, py - Math.cos(a) * pr);
    ctx.stroke();
    ctx.restore();
  };

  AC.render = R;
})(typeof globalThis !== 'undefined' ? globalThis : this);
