'use strict';
/* 自動微分と 2 つの実行系（JIT / 参照インタプリタ）を突き合わせる共通ヘルパ。 */
const path = require('node:path');
const AC = require(path.join(__dirname, '..', '..', 'src', 'core', 'index.js'));

const relDiff = (a, b) => {
  if (Object.is(a, b) || a === b) return 0;
  if (Number.isNaN(a) && Number.isNaN(b)) return 0;
  return Math.abs(a - b) / Math.max(1e-300, Math.abs(a), Math.abs(b));
};
function maxRel(A, B) {
  let m = 0;
  if (A.length !== B.length) return Infinity;
  for (let i = 0; i < A.length; i++) { const r = relDiff(A[i], B[i]); if (!(r <= m)) m = r; }
  return m;
}

/** spec = { src, dims, T, seed, set:{name: 数値|配列} } → 同じ中身の JIT / インタプリタ両モデル */
function makeModels(spec) {
  const program = AC.compile(spec.src, { dims: spec.dims || {} });
  const mk = engine => {
    const m = new AC.Model(program, { T: spec.T || 3, engine, seed: spec.seed === undefined ? 1 : spec.seed, dt: spec.dt });
    for (const k of Object.keys(spec.set || {})) m.set(k, spec.set[k]);
    m.validate();
    return m;
  };
  return { program, jit: mk('jit'), interp: mk('interp') };
}

/** 初期状態に関する方向微分: AD (aTR[0]·d) と中心差分 */
function stateCheck(model, eps, seed) {
  const n = model.nS;
  if (n === 0) return { ad: 0, fd: 0 };
  const rand = AC.mulberry32(seed === undefined ? 777 : seed);
  const d = new Float64Array(n);
  let norm = 0;
  for (let i = 0; i < n; i++) { d[i] = AC.gaussian(rand); norm += d[i] * d[i]; }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < n; i++) d[i] /= norm;
  const x0 = Float64Array.from(model.init);
  model.rollout(); model.backward();
  let ad = 0;
  for (let i = 0; i < n; i++) ad += model.aTR[i] * d[i];
  for (let i = 0; i < n; i++) model.init[i] = x0[i] + eps * d[i];
  const lp = model.rollout();
  for (let i = 0; i < n; i++) model.init[i] = x0[i] - eps * d[i];
  const lm = model.rollout();
  model.init.set(x0);
  model.rollout(); model.backward();
  return { ad, fd: (lp - lm) / (2 * eps) };
}

/** 要素ごとの初期状態随伴 (adjStateView(0,name)) と有限差分 */
function stateElemCheck(model, name, eps) {
  model.rollout(); model.backward();
  const adj = Float64Array.from(model.adjStateView(0, name));
  const v = model.view(name);
  const out = [];
  for (let i = 0; i < v.length; i++) {
    const keep = v[i];
    v[i] = keep + eps; const lp = model.rollout();
    v[i] = keep - eps; const lm = model.rollout();
    v[i] = keep;
    out.push({ i, ad: adj[i], fd: (lp - lm) / (2 * eps) });
  }
  model.rollout(); model.backward();
  return out;
}

/** 要素ごとの param 勾配と有限差分 */
function paramElemCheck(model, eps) {
  model.rollout();
  const G = Float64Array.from(model.backward());
  const out = [];
  for (let i = 0; i < model.nP; i++) {
    const keep = model.P[i];
    model.P[i] = keep + eps; const lp = model.rollout();
    model.P[i] = keep - eps; const lm = model.rollout();
    model.P[i] = keep;
    out.push({ i, ad: G[i], fd: (lp - lm) / (2 * eps) });
  }
  model.rollout(); model.backward();
  return out;
}

const fdErr = (ad, fd) => Math.abs(ad - fd) / Math.max(1e-12, Math.abs(ad), Math.abs(fd));

/**
 * 総合検査。戻り値に問題点の配列 problems（空なら合格）を入れる。
 * opts: { tol (FD 相対), atol (FD 絶対), engTol (実行系の相対差), eps }
 */
function fullCheck(spec, opts) {
  opts = opts || {};
  const tol = opts.tol === undefined ? 1e-6 : opts.tol;
  const atol = opts.atol === undefined ? 1e-9 : opts.atol;
  const engTol = opts.engTol === undefined ? 1e-12 : opts.engTol;
  const eps = opts.eps || 1e-6;
  const problems = [];
  const res = { problems };
  let ms;
  try { ms = makeModels(spec); } catch (e) { problems.push('compile: ' + (e.rawMessage || e.message)); return res; }
  const { jit, interp } = ms;
  res.models = ms;
  const lj = jit.rollout();
  const Gj = Float64Array.from(jit.backward());
  let li, Gi;
  try {
    li = interp.rollout();
    Gi = Float64Array.from(interp.backward());
  } catch (e) { problems.push('interp-check: ' + e.message); return res; }
  res.loss = lj;
  if (!Number.isFinite(lj)) problems.push('loss が有限でない: ' + lj);
  if (relDiff(lj, li) > engTol) problems.push(`engine loss 不一致 jit=${lj} interp=${li}`);
  const gr = maxRel(Gj, Gi);
  if (gr > engTol) problems.push(`engine G 不一致 maxRel=${gr}`);
  const tr = maxRel(jit.TR, interp.TR);
  if (tr > engTol) problems.push(`engine 軌道 不一致 maxRel=${tr}`);
  const ar = maxRel(jit.aTR, interp.aTR);
  if (ar > engTol) problems.push(`engine 状態随伴 不一致 maxRel=${ar}`);
  const wr = maxRel(jit.aWT, interp.aWT);
  if (wr > engTol) problems.push(`engine temp 随伴 不一致 maxRel=${wr}`);
  res.bitIdentical = lj === li && Gj.every((v, i) => Object.is(v, Gi[i]) || v === Gi[i]);

  // param 方向微分（Model.gradCheck そのもの）
  const gc = [];
  if (jit.nP > 0) {
    for (const s of opts.seeds || [12345, 99]) {
      const r = jit.gradCheck({ eps, seed: s });
      gc.push(r);
      if (!(Math.abs(r.ad - r.fd) <= tol * Math.max(Math.abs(r.ad), Math.abs(r.fd)) + atol)) problems.push(`gradCheck(param) seed=${s} ad=${r.ad} fd=${r.fd} relErr=${r.relErr}`);
    }
  }
  res.gradChecks = gc;
  // 初期状態 方向微分
  const sc = [];
  for (const s of opts.seeds || [777, 31]) {
    const r = stateCheck(jit, eps, s);
    sc.push(r);
    if (!(Math.abs(r.ad - r.fd) <= tol * Math.max(Math.abs(r.ad), Math.abs(r.fd)) + atol)) problems.push(`stateCheck seed=${s} ad=${r.ad} fd=${r.fd} relErr=${fdErr(r.ad, r.fd)}`);
  }
  res.stateChecks = sc;
  return res;
}

module.exports = { AC, relDiff, maxRel, makeModels, stateCheck, stateElemCheck, paramElemCheck, fullCheck, fdErr };
