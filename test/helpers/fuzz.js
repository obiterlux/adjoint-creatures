'use strict';
/* ∂L コンパイラの差分 fuzz（種つき・再現可能）。
 *
 *   正の fuzz: 文法的にも静的規律的にも正しいプログラムを生成し、
 *     (a) 参照インタプリタと JIT のビット一致（loss / 軌道 / temp / 勾配 / 状態随伴 / temp 随伴 / 定数勾配）
 *     (b) 逆モード AD の勾配 vs 中心差分（刻みを 4 通り。どれも合わず差分同士は合う物だけ報告、差分同士が合わない物は折れ目として数える）
 *     (c) backwardWorld() の定数勾配 vs 中心差分
 *     (d) T = 1, 2, 7
 *     (e) コンパイル・表示・JIT が DLError 以外を投げない
 *   負の fuzz: 正しいプログラムの字句列を 1 か所壊す。DLError(行:列つき) を期待。
 *     DLError 以外の例外・位置なし DLError・通ってしまって実行時に壊れる物を報告。
 *
 * 使い方（--pos か --neg を付けた時だけ走る。require しただけ・引数なしでは何もしない）:
 *   node test/helpers/fuzz.js --pos 2000 --neg 1000 [--seed0 1] [--core <src/core/index.js>] [--out <dir>] [--tag <名>]
 *   node fuzz.js --dump 17            種 17 の正のプログラムを表示
 *   node fuzz.js --dumpneg 17         種 17 の負のプログラム（変異後）を表示
 * 対象の差し替え: --core か環境変数 AC_CORE。既定は本体の ../../src/core/index.js（このファイルは test/helpers/ に置く）。
 */
const path = require('node:path');
const fs = require('node:fs');

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function makeRng(seed) {
  const r = mulberry32(seed);
  return { f: r, int: (a, b) => a + Math.floor(r() * (b - a + 1)), pick: a => a[Math.floor(r() * a.length)], chance: p => r() < p };
}

// ---- コンパイラと同じ区間演算（生成器が添字の値域を自分で保証するため） ----
const m0 = (x, y) => (x === 0 || y === 0 ? 0 : x * y);
const IV = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1]],
  sub: (a, b) => [a[0] - b[1], a[1] - b[0]],
  mul: (a, b) => { const c = [m0(a[0], b[0]), m0(a[0], b[1]), m0(a[1], b[0]), m0(a[1], b[1])]; return [Math.min(...c), Math.max(...c)]; },
  mod: (a, b) => { const m = Math.max(Math.abs(b[0]), Math.abs(b[1])) - 1; if (!(m >= 0)) return [0, 0]; return a[0] >= 0 ? [0, Math.min(m, a[1])] : a[1] <= 0 ? [Math.max(-m, a[0]), 0] : [-m, m]; },
  neg: a => [-a[1], -a[0]],
  abs: a => (a[0] >= 0 ? a : a[1] <= 0 ? [-a[1], -a[0]] : [0, Math.max(-a[0], a[1])]),
  min: (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1])],
  max: (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1])],
  hull: (a, b) => [Math.min(a[0], b[0]), Math.max(a[1], b[1])],
};

/** 正しい ∂L プログラムを 1 本作る → { src, dims, feat } */
function genProgram(seed) {
  const R = makeRng((seed * 2654435761) >>> 0);
  const feat = Object.create(null);
  const hit = (k, n) => { feat[k] = (feat[k] || 0) + (n || 1); };
  const N = R.int(2, 4), M = R.int(1, 3);
  const HF = [['N + M', (n, m) => n + m], ['N * 2', n => n * 2], ['max(N, M) + 1', (n, m) => Math.max(n, m) + 1],
    ['floor(sqrt(N * N + 0.5)) + M', (n, m) => n + m], ['6 / 2 + N % 2', n => 3 + n % 2], ['pow(2, M)', (n, m) => 2 ** m],
    ['abs(M - N) + 2', (n, m) => Math.abs(m - n) + 2], ['-(-N) + min(M, 2)', (n, m) => n + Math.min(m, 2)]];
  const hf = R.pick(HF), H = hf[1](N, M);
  const dims = {};
  const head = [`// fuzz seed=${seed}`];
  const dmode = R.int(0, 3);
  if (dmode === 0) { head.push('dim N'); dims.N = N; hit('dim:ホストのみ'); }
  else if (dmode === 1) { head.push(`dim N = ${N + 3}  /* ホストが上書き */`); dims.N = N; hit('dim:ホスト上書き'); }
  else head.push(`dim N = ${N}`);
  head.push(`dim M = ${M}, H = ${hf[0]}`);
  head.push('dim Z = N - N');
  hit('dim:定数式 ' + hf[0]);
  const hasQ = R.chance(0.7), hasS = R.chance(0.7), hasDt = R.chance(0.6);
  // dt は 0.047: time = t·dt が生成器の float リテラル（0.1, 0.2, 0.25, 0.3 など）とちょうど同値にならない値にする。
  // 0.05 だと max(time, 0.1) が t = 2 で同値（折れ目の真上）になり、「同値は第 1 引数」の AD と中心差分（左右の平均）が合わない誤検出になる
  if (hasDt) head.push('const dt = 0.047');
  head.push(R.chance(0.5) ? 'const cs = 0.77 range 0..2 "係数"' : 'const cs: float = 0.77');
  head.push(R.chance(0.5) ? 'const ca[N] = 0.3, cm[N, M] range -1..1 "行列"' : 'const ca[N]\nconst cm[N, M]: float');
  head.push('const ia[N]: int in 0..N, ib[H]: int in 0..M');
  head.push('const io[N]: int in -1..2');
  head.push('const kk: int in 0..N = 1; const md: int = 2');
  head.push('const nlo: int in 0..2');
  head.push('const nhi: int in 1..N + 1 = N');
  head.push('param w[N] ~ 0.5');
  head.push('param W[H, N] ~ 0.4, b = 0.13');
  head.push('param u[M] ~ 0.3');
  head.push('param pz[Z]');
  head.push('state x[N]');
  if (hasQ) head.push('state q[N, M]');
  if (hasS) head.push('state s');
  head.push('meter work');
  head.push('temp f[N], h[H]');
  head.push('temp g[N, M], ts, e2[N]');

  const AR = Object.create(null);
  const def = (name, cls, sh, sym, extra) => { AR[name] = Object.assign({ name, cls, sh, sym }, extra || {}); };
  def('cs', 'const', [], []); def('ca', 'const', [N], ['N']); def('cm', 'const', [N, M], ['N', 'M']);
  if (hasDt) def('dt', 'const', [], []);
  def('w', 'param', [N], ['N']); def('W', 'param', [H, N], ['H', 'N']); def('b', 'param', [], []); def('u', 'param', [M], ['M']); def('pz', 'param', [0], ['Z']);
  def('x', 'state', [N], ['N']); if (hasQ) def('q', 'state', [N, M], ['N', 'M']); if (hasS) def('s', 'state', [], []);
  def('work', 'state', [], [], { meter: true });
  def('f', 'temp', [N], ['N']); def('h', 'temp', [H], ['H']); def('g', 'temp', [N, M], ['N', 'M']); def('ts', 'temp', [], []); def('e2', 'temp', [N], ['N']);
  const DIMV = { N, M, H, Z: 0 };

  function genBlock(fname) {
    const lines = [];
    const scopes = [{ names: [], cur: 0, dead: false }];
    const AS = Object.create(null);
    const ast = key => AS[key] || (AS[key] = { written: false, read: false, mode: null, lastTop: -1, style: null, done: false });
    let cnt = 0, budget = 0;
    const topCur = () => scopes[0].cur;
    const cur = () => scopes[scopes.length - 1];
    const dead = () => cur().dead;
    const vis = () => { const L = []; for (const s of scopes) for (const n of s.names) L.push(n); return L; };
    const emit = s => lines.push('  '.repeat(scopes.length) + s);
    const P = (e, lv) => (e.lv < lv || R.chance(0.06) ? '(' + e.s + ')' : e.s);
    const flit = () => ({ s: R.pick(['0.5', '1.', '.25', '2e-1', '1.5', '0.75', '3.0e-1', '2.0', '1E0', '0.1']), lv: 7 });
    const key = (n, p) => n + (p ? "'" : '');

    function canRead(name, prime) {
      const a = AR[name];
      if (prime) { if (fname !== 'step' || a.cls !== 'state') return false; const t = ast(name + "'"); return t.written && t.lastTop !== topCur(); }
      if (a.cls === 'temp') { const t = ast(name); return t.written && t.lastTop !== topCur(); }
      return true;
    }
    function readArr(name, prime, d) {
      const a = AR[name];
      if (prime) { ast(name + "'").read = true; hit("読む:x'（次時刻の読み戻し）"); }
      else if (a.cls === 'temp') { ast(name).read = true; hit('読む:temp'); }
      else hit('読む:' + a.cls + (a.meter ? '(meter)' : '') + (a.sh.length === 2 ? ' 2次元' : a.sh.length === 1 ? ' 1次元' : ' スカラ'));
      let s = name + (prime ? "'" : '');
      if (a.sh.length) s += '[' + a.sh.map((n, k) => IDX(n, a.sym[k], d)).join(', ') + ']';
      return { s, lv: 7 };
    }

    function atomF(d) {
      const c = R.int(0, 13);
      switch (c) {
        case 0: hit('float リテラル'); return flit();
        case 1: { const nm = R.pick(['pi', 'time', 'cs', 'b', hasDt ? 'dt' : 'cs']); hit(nm === 'pi' || nm === 'time' ? nm : '読む:スカラ ' + nm); return { s: nm, lv: 7 }; }
        case 2: case 3: {
          const L = vis().filter(n => n.type === 'float' && (n.kind !== 'var' || n.lastWrite !== n.sc.cur));
          if (!L.length) return flit();
          const n = R.pick(L);
          if (n.kind === 'var') { n.read = true; hit('読む:var'); } else hit('読む:let(float)');
          return { s: n.name, lv: 7 };
        }
        case 4: { const e = IE(1); hit('float(int)'); return { s: `float(${e.s})`, lv: 7 }; }
        case 5: { const e = IE(1); hit('int と float の混合算術'); return { s: `${P(e, 5)} * 0.5`, lv: 5 }; }
        default: {
          const cand = [];
          for (const nm of Object.keys(AR)) {
            const a = AR[nm];
            if (a.sh.some(n => n === 0) && !dead()) continue;
            if (canRead(nm, false)) cand.push([nm, false]);
            if (canRead(nm, true)) cand.push([nm, true], [nm, true]);
          }
          const [nm, pr] = R.pick(cand);
          return readArr(nm, pr, d);
        }
      }
    }
    function FE(d) {
      if (--budget < 0 || d <= 0 || R.chance(0.2)) return atomF(d);
      const A = () => FE(d - 1);
      const c = R.int(0, 34);
      const f1 = (nm, s) => { hit('関数:' + nm); return { s: `${nm}(${s})`, lv: 7 }; };
      switch (c) {
        case 0: case 1: { const a = A(), b = A(); hit('演算:+'); return { s: `${P(a, 4)} + ${P(b, 5)}`, lv: 4 }; }
        case 2: { const a = A(), b = A(); hit('演算:-'); return { s: `${P(a, 4)} - ${P(b, 5)}`, lv: 4 }; }
        case 3: case 4: { const a = A(), b = A(); hit('演算:*'); return { s: `${P(a, 5)} * ${P(b, 6)}`, lv: 5 }; }
        case 5: { const a = A(), b = A(); hit('演算:/'); return { s: `${P(a, 5)} / (1.5 + sq(${b.s}))`, lv: 5 }; }
        case 6: { const a = A(), b = A(); hit('演算:/'); return { s: `${P(a, 5)} / (2.0 + cos(${b.s}))`, lv: 5 }; }
        case 7: { const a = A(); hit('演算:%(float)'); return { s: `${P(a, 5)} % 0.7`, lv: 5 }; }
        case 8: { const a = A(), b = A(); hit('演算:%(float, 右辺も式)'); return { s: `${P(a, 5)} % (1.5 + sq(${b.s}))`, lv: 5 }; }
        case 9: { const a = A(); hit('演算:単項-'); return { s: `-${P(a, 6)}`, lv: 6 }; }
        case 10: return f1('sin', A().s);
        case 11: return f1('cos', A().s);
        case 12: return f1('tanh', A().s);
        case 13: hit('関数:tanh'); return f1('exp', `tanh(${A().s})`);
        case 14: hit('関数:sq'); return f1('log', `1.5 + sq(${A().s})`);
        case 15: hit('関数:sq'); return f1('sqrt', `0.5 + sq(${A().s})`);
        case 16: return f1('abs', A().s);
        case 17: return f1('floor', `${P(A(), 5)} * 3.0`);
        case 18: return f1('sigmoid', A().s);
        case 19: return f1('softplus', A().s);
        case 20: return f1('sq', A().s);
        case 21: return f1('relu', A().s);
        case 22: return f1('min', `${A().s}, ${A().s}`);
        case 23: return f1('max', `${A().s}, ${A().s}`);
        case 24: hit('関数:tanh', 2); return f1('pow', `1.5 + tanh(${A().s}), 2.0 * tanh(${A().s})`);
        case 25: hit('関数:abs'); return f1('pow', `0.5 + abs(${A().s}), 2.0`);
        case 26: return R.chance(0.4) ? f1('atan2', `${A().s}, ${A().s}`) : f1('atan2', `${A().s}, 1.5 + sq(${A().s})`);
        case 27: return f1('hypot', `${A().s}, ${A().s}`);
        case 28: return f1('clamp', `${A().s}, -0.5, 0.5`);
        case 29: { const cnd = BE(2), a = A(), b = A(); hit('条件式 ?:'); return { s: `${P(cnd, 1)} ? ${P(a, 1)} : ${P(b, 0)}`, lv: 0 }; }
        case 30: { const cnd = BE(2); return f1('select', `${cnd.s}, ${A().s}, ${A().s}`); }
        case 31: hit('関数:int'); return f1('float', `int(${P(A(), 5)} * 3.0)`);
        case 32: { const b = A(); return f1('clamp', `${A().s}, ${P(b, 4)} - 1.0, ${P(b, 4)} + 1.0`); }
        case 33: hit('関数:sq'); return f1('exp', `-sq(${A().s})`);
        default: return atomF(d);
      }
    }
    function BE(d) {
      if (--budget < 0 || d <= 0) { const a = atomF(0), b = atomF(0); hit('比較(float)'); return { s: `${P(a, 4)} < ${P(b, 4)}`, lv: 3 }; }
      const c = R.int(0, 10);
      if (c <= 3) { const a = FE(1), b = FE(1); const op = R.pick(['<', '<=', '>', '>=', '<', '>', '==', '!=']); hit('比較(float) ' + op); return { s: `${P(a, 4)} ${op} ${P(b, 4)}`, lv: 3 }; }
      if (c <= 5) { const a = IE(1), b = IE(1); const op = R.pick(['<', '<=', '>', '>=', '==', '!=']); hit('比較(int) ' + op); return { s: `${P(a, 4)} ${op} ${P(b, 4)}`, lv: 3 }; }
      if (c === 6) { const a = BE(d - 1); hit('論理:!'); return { s: `!${P(a, 6)}`, lv: 6 }; }
      if (c === 7) { const a = BE(d - 1), b = BE(d - 1); hit('論理:&&'); return { s: `${P(a, 3)} && ${P(b, 3)}`, lv: 2 }; }
      if (c === 8) { const a = BE(d - 1), b = BE(d - 1); hit('論理:||'); return { s: `${P(a, 2)} || ${P(b, 2)}`, lv: 1 }; }
      const L = vis().filter(n => n.type === 'bool');
      if (L.length) { hit('読む:let(bool)'); return { s: R.pick(L).name, lv: 7 }; }
      return BE(0);
    }
    const bound = e => (Math.max(Math.abs(e.r[0]), Math.abs(e.r[1])) > 1e5 ? { s: `clamp(${e.s}, -3, 3)`, lv: 7, r: [-3, 3] } : e);
    function atomI(d) {
      const c = R.int(0, 11);
      const lit = () => { const v = R.int(0, 4); return { s: String(v), lv: 7, r: [v, v] }; };
      switch (c) {
        case 0: case 1: return lit();
        case 2: case 3: case 4: { const L = vis().filter(n => n.type === 'int'); if (!L.length) return lit(); const n = R.pick(L); hit(n.kind === 'iv' ? '読む:ループ変数' : '読む:let(int)'); return { s: n.name, lv: 7, r: n.r.slice() }; }
        case 5: { const nm = R.pick(['N', 'M', 'H', 'Z']); hit('読む:dim'); return { s: nm, lv: 7, r: [DIMV[nm], DIMV[nm]] }; }
        case 6: hit('読む:int スカラ定数'); return R.pick([{ s: 'kk', lv: 7, r: [0, N - 1] }, { s: 'nlo', lv: 7, r: [0, 1] }, { s: 'nhi', lv: 7, r: [1, N] }]);
        case 7: if (d <= 0 || budget < 0) return lit(); hit('読む:int 配列（間接添字の元）'); return { s: `ia[${IDX(N, 'N', d - 1)}]`, lv: 7, r: [0, N - 1] };
        case 8: if (d <= 0 || budget < 0) return lit(); hit('読む:int 配列（間接添字の元）'); return { s: `ib[${IDX(H, 'H', d - 1)}]`, lv: 7, r: [0, M - 1] };
        case 9: if (d <= 0 || budget < 0) return lit(); hit('読む:int 配列（負を含む値域）'); return { s: `io[${IDX(N, 'N', d - 1)}]`, lv: 7, r: [-1, 1] };
        case 10: hit('値域なし int 定数を clamp'); return { s: 'clamp(md, -2, 3)', lv: 7, r: [-2, 3] };
        default: if (d <= 0 || budget < 0) return lit(); hit('clamp(int(float式))'); return { s: `clamp(int(${P(FE(1), 5)} * 4.0), -3, 3)`, lv: 7, r: [-3, 3] };
      }
    }
    function IE(d) {
      if (--budget < 0 || d <= 0 || R.chance(0.3)) return atomI(d);
      const c = R.int(0, 11);
      const A = () => IE(d - 1);
      switch (c) {
        case 0: { const a = A(), b = A(); hit('int:+'); return bound({ s: `${P(a, 4)} + ${P(b, 5)}`, lv: 4, r: IV.add(a.r, b.r) }); }
        case 1: { const a = A(), b = A(); hit('int:-'); return bound({ s: `${P(a, 4)} - ${P(b, 5)}`, lv: 4, r: IV.sub(a.r, b.r) }); }
        case 2: { const a = A(), b = A(); hit('int:*'); return bound({ s: `${P(a, 5)} * ${P(b, 6)}`, lv: 5, r: IV.mul(a.r, b.r) }); }
        case 3: { const a = A(), b = A(); hit('int:%'); return bound({ s: `${P(a, 5)} % ${P(b, 6)}`, lv: 5, r: IV.mod(a.r, b.r) }); }
        case 4: { const a = A(); hit('int:単項-'); return { s: `-${P(a, 6)}`, lv: 6, r: IV.neg(a.r) }; }
        case 5: { const a = A(); hit('int:abs'); return { s: `abs(${a.s})`, lv: 7, r: IV.abs(a.r) }; }
        case 6: { const a = A(), b = A(); hit('int:min'); return { s: `min(${a.s}, ${b.s})`, lv: 7, r: IV.min(a.r, b.r) }; }
        case 7: { const a = A(), b = A(); hit('int:max'); return { s: `max(${a.s}, ${b.s})`, lv: 7, r: IV.max(a.r, b.r) }; }
        case 8: { const a = A(); const lo = R.int(-2, 1), hi = lo + R.int(0, 3); hit('int:clamp'); return { s: `clamp(${a.s}, ${lo}, ${hi})`, lv: 7, r: IV.min(IV.max(a.r, [lo, lo]), [hi, hi]) }; }
        case 9: { const a = A(); hit('int:sq'); return bound({ s: `sq(${a.s})`, lv: 7, r: IV.mul(a.r, a.r) }); }
        case 10: { const cnd = BE(1), a = A(), b = A(); hit('int:条件式 ?:'); return { s: `${P(cnd, 1)} ? ${P(a, 1)} : ${P(b, 0)}`, lv: 0, r: IV.hull(a.r, b.r) }; }
        default: { const cnd = BE(1), a = A(), b = A(); hit('int:select'); return { s: `select(${cnd.s}, ${a.s}, ${b.s})`, lv: 7, r: IV.hull(a.r, b.r) }; }
      }
    }
    function IDX(n, sym, d) {
      d = d === undefined ? 1 : d;
      if (n <= 0 || (dead() && R.chance(0.3))) { hit('死んだループ内の検査されない添字'); return IE(1).s; }
      const hiS = sym && R.chance(0.5) ? `${sym} - 1` : String(n - 1);
      const nS = sym && R.chance(0.5) ? sym : String(n);
      if (R.chance(0.5)) {
        const L = vis().filter(v => v.type === 'int' && v.r[0] >= 0 && v.r[1] <= n - 1);
        if (L.length) { hit('添字:ループ変数/let そのまま'); return R.pick(L).name; }
      }
      if (--budget < 0 || d <= 0) { hit('添字:定数'); return String(R.int(0, n - 1)); }
      const e = IE(d);
      if (e.r[0] >= 0 && e.r[1] <= n - 1) { hit('添字:値域内と分かる int 式'); return e.s; }
      switch (R.int(0, 5)) {
        case 0: hit('添字:clamp(式, 0, n-1)'); return `clamp(${e.s}, 0, ${hiS})`;
        case 1: hit('添字:min(max())'); return `min(max(${e.s}, 0), ${hiS})`;
        case 2: hit('添字:abs() % n'); return `abs(${e.s}) % ${nS}`;
        case 3: hit('添字:% n'); return e.r[0] >= 0 ? `${P(e, 5)} % ${nS}` : `max(${e.s}, 0) % ${nS}`;
        case 4: hit('添字:片側だけ min / max'); return e.r[0] >= 0 ? `min(${e.s}, ${hiS})` : e.r[1] <= n - 1 ? `max(${e.s}, 0)` : `clamp(${e.s}, 0, ${hiS})`;
        default: hit('添字:clamp(int(float式), 0, n-1)'); return `clamp(int(${P(FE(1), 5)} * 3.0), 0, ${hiS})`;
      }
    }

    const targets = fname === 'step'
      ? Object.keys(AR).filter(n => AR[n].cls === 'state').map(n => [n, true]).concat(Object.keys(AR).filter(n => AR[n].cls === 'temp').map(n => [n, false]))
      : [['loss', false]].concat(Object.keys(AR).filter(n => AR[n].cls === 'temp').map(n => [n, false]));
    const meta = n => (n === 'loss' ? { sh: [], sym: [], cls: 'out' } : AR[n]);
    const styleOf = (n, p) => { const t = ast(key(n, p)); if (!t.style) t.style = R.chance(0.5) ? 'set' : 'add'; return t.style; };
    function rhs(n, mode, idxS) {
      budget = 40;
      const e = FE(R.int(1, 3));
      const a = meta(n);
      if (a.cls !== 'state') return e.s;
      if (a.meter) return mode === 'set' ? `work + 0.1 * sq(tanh(${e.s}))` : `0.1 * sq(tanh(${e.s}))`;
      if (mode === 'set') return R.chance(0.7) ? `0.6 * ${n}${idxS} + 0.4 * tanh(${e.s})` : `tanh(${e.s})`;
      return `0.3 * tanh(${e.s})`;
    }
    const endStmt = () => { cur().cur++; };

    function loopRange(n, sym) {     // n: 添字に使う配列の大きさ（null なら自由）
      budget = 20;
      if (n === null) {
        const c = R.int(0, 9);
        if (c === 0) { hit('for:0 回ループ (0..Z)'); return { lo: '0', hi: 'Z', r: [0, 0], dead: true }; }
        if (c === 1) { hit('for:0 回ループ (2..1)'); return { lo: '2', hi: '1', r: [2, 2], dead: true }; }
        if (c === 2) {
          const L = vis().filter(v => v.type === 'int' && v.r[0] >= 0 && v.r[1] <= 6);
          if (L.length) { const v = R.pick(L); hit('for:三角ループ (0..i + 1)'); return { lo: '0', hi: `${v.name} + 1`, r: [0, v.r[1]], dead: false }; }
        }
        if (c === 3) {
          const L = vis().filter(v => v.type === 'int' && v.r[0] >= 0 && v.r[1] <= N);
          if (L.length) { const v = R.pick(L); hit('for:三角ループ (i..N)'); const emp = N <= v.r[0]; return { lo: v.name, hi: 'N', r: emp ? [v.r[0], v.r[0]] : [v.r[0], N - 1], dead: emp }; }
        }
        if (c === 4) {
          const a = IE(1), b = IE(1);
          if (b.r[1] - a.r[0] <= 8 && a.r[0] >= -8) { const emp = b.r[1] <= a.r[0]; hit(emp ? 'for:0 回ループ (int 式の境界)' : 'for:int 式の境界'); return { lo: P(a, 1), hi: P(b, 1), r: emp ? [a.r[0], a.r[0]] : [a.r[0], b.r[1] - 1], dead: emp }; }
        }
        const [s, v] = R.pick([['N', N], ['M', M], ['H', H]]);
        return loopRange(v, s);
      }
      const c = R.int(0, 7);
      if (c === 0 && n >= 2) { hit('for:1..N'); return { lo: '1', hi: sym, r: [1, n - 1], dead: false }; }
      if (c === 1 && n >= 2) { hit('for:0..N - 1'); return { lo: '0', hi: `${sym} - 1`, r: [0, n - 2], dead: false }; }
      if (c === 2) { const emp = Math.min(n, 2) <= 0; hit('for:0..min(dim, 2)'); return { lo: '0', hi: `min(${sym}, 2)`, r: emp ? [0, 0] : [0, Math.min(n, 2) - 1], dead: emp }; }
      if (c === 3 && n >= N) { hit('for:int 定数の境界 (nlo..nhi)'); return { lo: 'nlo', hi: 'nhi', r: [0, N - 1], dead: false }; }
      if (c === 4 && n >= N) { hit('for:int 定数の境界 (0..kk + 1)'); return { lo: '0', hi: 'kk + 1', r: [0, N - 1], dead: false }; }
      if (c === 5) { hit('for:float に依存する回数 (0..clamp(int(…), 0, N))'); return { lo: '0', hi: `clamp(int(${P(FE(1), 5)} * 3.0), 0, ${sym})`, r: [0, n - 1], dead: false }; }
      hit('for:0..dim'); return { lo: '0', hi: sym, r: [0, n - 1], dead: false };
    }
    function openLoop(rg) {
      const used = new Set(vis().map(v => v.name));
      const iv = ['i', 'j', 'k', 'l', 'ii', 'jj', 'kk2'].find(nm => !used.has(nm));
      emit(`for ${iv} in ${rg.lo}..${rg.hi} {`);
      const wasDead = dead();
      scopes.push({ names: [{ name: iv, kind: 'iv', type: 'int', r: rg.r }], cur: 0, dead: wasDead || rg.dead });
      hit('for:深さ ' + (scopes.length - 1));
      return iv;
    }
    function closeLoop() { scopes.pop(); emit('}'); }

    function addStmt() {
      const cands = targets.filter(([n, p]) => { const t = ast(key(n, p)); return !t.read && styleOf(n, p) === 'add' && (!meta(n).sh.some(z => z === 0) || dead()); });
      if (!cands.length) return false;
      const [n, p] = R.pick(cands), t = ast(key(n, p)), a = meta(n);
      t.written = true; t.mode = 'add'; t.lastTop = topCur();
      budget = 30;
      const idx = a.sh.map((z, k) => IDX(z, a.sym[k], 1));
      const lhs = key(n, p) + (idx.length ? `[${idx.join(', ')}]` : '');
      const op = R.chance(0.75) ? '+=' : '-=';
      hit(`書く:${a.cls === 'state' ? "x'" : a.cls} ${op}（深さ ${scopes.length - 1}）`);
      emit(`${lhs} ${op} ${rhs(n, 'add', '')}`);
      endStmt();
      return true;
    }
    function setConstruct(n, p) {
      const k = key(n, p), t = ast(k), a = meta(n);
      t.mode = 'set'; t.written = true; t.done = true; t.lastTop = topCur();
      const what = a.cls === 'state' ? "x'" : a.cls;
      if (a.sh.length === 0) { hit(`書く:${what} = スカラ`); emit(`${k} = ${rhs(n, 'set', '')}`); endStmt(); return; }
      if (a.sh.length === 1) {
        if (R.chance(0.75)) {
          const iv = openLoop(loopRange(a.sh[0], a.sym[0]));
          inner(R.int(0, 2));
          hit(`書く:${what}[i] = （ループ）`);
          emit(`${k}[${iv}] = ${rhs(n, 'set', `[${iv}]`)}`); endStmt();
          if (R.chance(0.2)) inner(1);
          closeLoop(); endStmt();
        } else {
          const order = [...Array(a.sh[0]).keys()].sort(() => R.f() - 0.5).slice(0, R.int(1, a.sh[0]));
          for (const i of order) { t.lastTop = topCur(); hit(`書く:${what}[定数] = を並べる`); emit(`${k}[${i}] = ${rhs(n, 'set', `[${i}]`)}`); endStmt(); }
        }
        return;
      }
      const c = R.int(0, 3);
      if (c === 0 || c === 1) {       // 2 重ループ（c === 1 は列が外側）
        const o = c === 0 ? [0, 1] : [1, 0];
        const v0 = openLoop(loopRange(a.sh[o[0]], a.sym[o[0]]));
        inner(R.int(0, 1));
        const v1 = openLoop(loopRange(a.sh[o[1]], a.sym[o[1]]));
        inner(R.int(0, 1));
        const ix = c === 0 ? `[${v0}, ${v1}]` : `[${v1}, ${v0}]`;
        hit(`書く:${what}[i, j] = （2 重ループ${c === 1 ? '・添字の順が逆' : ''}）`);
        emit(`${k}${ix} = ${rhs(n, 'set', ix)}`); endStmt();
        closeLoop(); endStmt();
        closeLoop(); endStmt();
      } else if (c === 2) {            // 1 重ループ + 定数の列
        const v0 = openLoop(loopRange(a.sh[0], a.sym[0]));
        const cols = [...Array(a.sh[1]).keys()].filter(() => R.chance(0.7));
        if (!cols.length) cols.push(0);
        for (const j of cols) { const ix = `[${v0}, ${j}]`; hit(`書く:${what}[i, 定数] = を並べる`); emit(`${k}${ix} = ${rhs(n, 'set', ix)}`); endStmt(); }
        closeLoop(); endStmt();
      } else {                         // 1 重ループ + 定数の行
        const v1 = openLoop(loopRange(a.sh[1], a.sym[1]));
        const rows = [...Array(a.sh[0]).keys()].filter(() => R.chance(0.6));
        if (!rows.length) rows.push(0);
        for (const i of rows) { const ix = `[${i}, ${v1}]`; hit(`書く:${what}[定数, j] = を並べる`); emit(`${k}${ix} = ${rhs(n, 'set', ix)}`); endStmt(); }
        closeLoop(); endStmt();
      }
    }
    function accStmt(forceInt) {
      const L = vis().filter(v => v.kind === 'var' && !v.read);
      if (!L.length) return false;
      const v = R.pick(L);
      v.lastWrite = v.sc.cur;
      budget = 30;
      const op = R.chance(0.75) ? '+=' : '-=';
      const same = v.sc === cur();
      hit(`var ${op}（${same ? '宣言と同じブロック＝昇格される' : '内側のループから＝昇格されない'}）`);
      if (forceInt) { hit('var に int を累積'); emit(`${v.name} ${op} ${IE(1).s}`); }
      else emit(`${v.name} ${op} ${FE(R.int(1, 2)).s}`);
      endStmt();
      return true;
    }
    function genStmt() {
      const depth = scopes.length - 1;
      for (let tries = 0; tries < 6; tries++) {
        const c = R.int(0, 19);
        if (c <= 2) { budget = 40; const e = FE(R.int(1, 3)); const nm = 'a' + (cnt++); emit(`let ${nm} = ${e.s}`); cur().names.push({ name: nm, kind: 'let', type: 'float' }); hit('let(float)'); endStmt(); return; }
        if (c === 3) { budget = 20; const e = IE(2); const nm = 'n' + (cnt++); emit(`let ${nm} = ${e.s}`); cur().names.push({ name: nm, kind: 'let', type: 'int', r: e.r }); hit('let(int)'); endStmt(); return; }
        if (c === 4) { budget = 20; const e = BE(2); const nm = 'c' + (cnt++); emit(`let ${nm} = ${e.s}`); cur().names.push({ name: nm, kind: 'let', type: 'bool' }); hit('let(bool)'); endStmt(); return; }
        if (c <= 6) {
          budget = 20;
          const k = R.int(0, 4);
          const init = k === 0 ? '0' : k === 1 ? '0.0' : k === 2 ? String(R.int(1, 3)) : k === 3 ? FE(1).s : IE(1).s;
          const nm = 'v' + (cnt++);
          emit(`var ${nm} = ${init}`);
          cur().names.push({ name: nm, kind: 'var', type: 'float', sc: cur(), lastWrite: -1, read: false });
          hit('var 宣言（初期値 ' + ['int 0', 'float 0.0', 'int 定数', 'float 式', 'int 式'][k] + '）'); endStmt(); return;
        }
        if (c <= 9) { if (accStmt(R.chance(0.1))) return; continue; }
        if (c <= 12) { if (addStmt()) return; continue; }
        if (c <= 14) {
          if (depth >= 3) continue;
          const iv = openLoop(loopRange(null));
          void iv;
          inner(R.int(1, 3));
          closeLoop(); endStmt(); return;
        }
        if (c === 15) {     // var をループで累積する決まった形
          const L = vis().filter(v => v.kind === 'var' && !v.read);
          if (!L.length || depth >= 3) continue;
          openLoop(loopRange(null));
          accStmt(false);
          closeLoop(); endStmt(); return;
        }
        if (depth !== 0) continue;
        const cands = targets.filter(([n, p]) => { const t = ast(key(n, p)); return !t.read && !t.written && !t.done && styleOf(n, p) === 'set' && n !== 'loss'; });
        if (!cands.length) continue;
        const [n, p] = R.pick(cands);
        setConstruct(n, p);
        return;
      }
      budget = 20; const nm = 'a' + (cnt++); emit(`let ${nm} = ${FE(1).s}`); cur().names.push({ name: nm, kind: 'let', type: 'float' }); endStmt();
    }
    function inner(k) { for (let i = 0; i < k; i++) genStmt(); }

    inner(R.int(3, 9));
    if (fname === 'step') {
      for (const n of Object.keys(AR)) {
        const a = AR[n];
        if (a.cls !== 'state') continue;
        const t = ast(n + "'");
        if (t.read) continue;
        if (!t.written && styleOf(n, true) === 'set') { setConstruct(n, true); continue; }
        if (t.style === 'add') {        // 持ち越し分を足す
          t.written = true; t.lastTop = topCur();
          hit("書く:x' += 持ち越し");
          if (a.sh.length === 0) { emit(`${n}' += ${a.meter ? n : '0.5 * ' + n}`); endStmt(); }
          else if (a.sh.length === 1) { emit(`for i9 in 0..N { ${n}'[i9] += 0.5 * ${n}[i9] }`); endStmt(); }
          else { emit(`for i9 in 0..N { for j9 in 0..M { ${n}'[i9, j9] += 0.5 * ${n}[i9, j9] } }`); endStmt(); }
        }
      }
      if (R.chance(0.5)) inner(R.int(1, 3));      // 書き終えた x' や temp を読む文を後ろに足す
      for (const n of Object.keys(AR)) { if (AR[n].cls === 'state' && !ast(n + "'").written) throw new Error('生成器の不整合: ' + n + "' を書いていない"); }
    } else {
      const t = ast('loss');
      const tail = ` + 0.3 * x[${R.int(0, N - 1)}]${hasS ? ' + 0.2 * s' : ''} + 0.1 * work${hasQ ? ' + 0.2 * q[0, 0]' : ''}`;
      if (!t.written && styleOf('loss', false) === 'set') {
        emit('var tot = 0'); endStmt();
        emit('for i9 in 0..N { tot += x[i9] * (0.5 + 0.25 * i9) * w[i9] }'); endStmt();
        t.written = true; t.mode = 'set'; t.lastTop = topCur();
        hit('書く:loss ='); emit(`loss = tot + ${P({ s: rhs('loss', 'set', ''), lv: 0 }, 5)}${tail}`); endStmt();
      } else {
        t.written = true; t.lastTop = topCur();
        hit('書く:loss +='); emit(`for i9 in 0..N { loss += x[i9] * (0.5 + 0.25 * i9) * w[i9] }`); endStmt();
        emit(`loss += ${P({ s: rhs('loss', 'add', ''), lv: 0 }, 5)}${tail}`); endStmt();
      }
    }
    return lines;
  }
  // rhs は文字列を返すので P に渡す形へ合わせる
  const stepLines = genBlock('step');
  const lossLines = genBlock('loss');
  const sep = R.chance(0.2) ? ';\n' : '\n';
  const src = head.join('\n') + '\nstep {\n' + stepLines.join(sep) + '\n}\nloss {\n' + lossLines.join(sep) + '\n}\n';
  return { src, dims, feat, N, M, H };
}

// ---- 実行と検査 ----
const sameBits = (a, b) => Object.is(a, b) || (a !== a && b !== b);
function diffArr(A, B) {
  if (A.length !== B.length) return 'length';
  for (let i = 0; i < A.length; i++) if (!sameBits(A[i], B[i])) return `[${i}] ${A[i]} vs ${B[i]}`;
  return null;
}
const close = (a, b, rtol, atol) => Math.abs(a - b) <= rtol * Math.max(Math.abs(a), Math.abs(b)) + atol;
const allFinite = A => { for (let i = 0; i < A.length; i++) if (!Number.isFinite(A[i])) return false; return true; };

function fillModel(m, seed) {
  const r = mulberry32((seed ^ 0x5bd1e995) >>> 0);
  for (const a of m.program.arrayList) {
    if (a.builtin || a.size === 0) continue;
    if (a.space === 'C') {
      if (a.name === 'dt') { if (!a.init) m.set('dt', 0.047); continue; }
      if (a.init && a.size === 1) continue;
      const v = m.view(a.name); for (let i = 0; i < v.length; i++) v[i] = r() * 2 - 1;
    } else if (a.space === 'K') {
      if (!a.intRange) continue;
      const lo = Math.max(a.intRange[0], -1e6), hi = Math.min(a.intRange[1], 1e6);
      const v = m.view(a.name); for (let i = 0; i < v.length; i++) v[i] = lo + Math.floor(r() * (hi - lo + 1));
    } else if (a.space === 'S' && !a.meter) {
      const v = m.view(a.name); for (let i = 0; i < v.length; i++) v[i] = r() * 2 - 1;
    }
  }
}

const EPS = [1e-6, 1e-5, 1e-7, 1e-4];
/** f(eps) → {ad, fd}。戻り値 'ok' | 'kink' | 説明文字列（AD≠FD） */
function fdVerdict(f) {
  const seen = [];
  let noisy = false;
  for (const eps of EPS) {
    const r = f(eps);
    if (!Number.isFinite(r.ad) || !Number.isFinite(r.fd)) return 'nonfinite';
    const round = 8 * 2.3e-16 * Math.abs(r.loss || 0) / eps;
    if (close(r.ad, r.fd, 5e-6, 2e-9 + round)) return 'ok';
    if (round > 1e-6 * Math.max(Math.abs(r.ad), Math.abs(r.fd))) noisy = true;
    seen.push(r);
  }
  const consistent = close(seen[0].fd, seen[1].fd, 1e-4, 1e-7) && close(seen[0].fd, seen[2].fd, 1e-4, 1e-7);
  if (!consistent || noisy) return 'kink';
  return `ad=${seen[0].ad} fd(1e-6)=${seen[0].fd} fd(1e-5)=${seen[1].fd} fd(1e-7)=${seen[2].fd} fd(1e-4)=${seen[3].fd}`;
}

/** 1 本のプログラムを全部検査する */
function checkProgram(AC, src, dims, seed, opt) {
  opt = opt || {};
  const Ts = opt.Ts || [1, 2, 7];
  const res = { status: 'ok', problems: [], kinks: 0, nonfinite: 0, fdChecks: 0, dtSkew: 0, compileMs: 0 };
  let prog;
  const t0 = Date.now();
  try { prog = AC.compile(src, { dims: dims || {} }); }
  catch (e) {
    res.compileMs = Date.now() - t0;
    if (e instanceof AC.DLError) { res.status = 'reject'; res.msg = e.message; res.line = e.line; res.col = e.col; return res; }
    res.status = 'internal'; res.msg = String((e && e.stack) || e).split('\n').slice(0, 4).join(' | '); return res;
  }
  res.compileMs = Date.now() - t0;
  res.stats = prog.stats;
  try { for (const k of Object.keys(prog.funcs)) AC.print(prog.funcs[k]); const W = AC.worldAdjoint(prog); AC.print(W.funcs.step); AC.print(W.funcs.loss); }
  catch (e) { res.problems.push('内部エラー(print/worldAdjoint): ' + String((e && e.stack) || e).split('\n').slice(0, 3).join(' | ')); return res; }
  const usesTime = /\btime\b/.test(src);
  for (const T of Ts) {
    let mj, mi;
    try {
      mj = new AC.Model(prog, { T, engine: 'jit', seed }); mi = new AC.Model(prog, { T, engine: 'interp', seed });
      fillModel(mj, seed); fillModel(mi, seed);
    } catch (e) { res.problems.push(`T=${T} Model 構築で例外: ${e && e.message}`); continue; }
    let lj, li;
    try { lj = mj.rollout(); mj.backward(); } catch (e) { res.problems.push(`T=${T} JIT 実行で例外: ${e && e.message}`); continue; }
    try { li = mi.rollout(); mi.backward(); } catch (e) { res.problems.push(`T=${T} 参照インタプリタが例外（健全性）: ${e && e.message}`); continue; }
    if (!sameBits(lj, li)) res.problems.push(`T=${T} loss が JIT≠interp: ${lj} vs ${li}`);
    for (const nm of ['TR', 'WT', 'G', 'aTR', 'aWT']) { const d = diffArr(mj[nm], mi[nm]); if (d) res.problems.push(`T=${T} ${nm} が JIT≠interp: ${d}`); }
    if (!Number.isFinite(lj) || !allFinite(mj.G) || !allFinite(mj.TR)) { res.nonfinite++; continue; }
    // (b) param 勾配
    if (mj.nP > 0) {
      for (const ds of [12345, 4242]) {
        const v = fdVerdict(eps => mj.gradCheck({ eps, seed: ds }));
        res.fdChecks++;
        if (v === 'kink') res.kinks++; else if (v === 'nonfinite') res.nonfinite++; else if (v !== 'ok') res.problems.push(`T=${T} param 勾配 AD≠FD (dir ${ds}): ${v}`);
      }
    }
    // (c) 定数勾配
    try {
      mj.rollout(); mj.backwardWorld(); mi.rollout(); mi.backwardWorld();
      const d = diffArr(mj.GC, mi.GC); if (d) res.problems.push(`T=${T} GC が JIT≠interp: ${d}`);
      const d2 = diffArr(mj.G, mi.G); if (d2) res.problems.push(`T=${T} backwardWorld の G が JIT≠interp: ${d2}`);
      mj.rollout(); const Gw = Float64Array.from(mj.backwardWorld() && mj.G); const Gp = Float64Array.from(mj.backward());
      const d3 = diffArr(Gw, Gp); if (d3) res.problems.push(`T=${T} backwardWorld と backward で G が違う: ${d3}`);
      for (const a of prog.arrayList) {
        if (a.space !== 'C' || a.builtin || a.size === 0) continue;
        const v = fdVerdict(eps => mj.gradCheckConst(a.name, { eps, seed: 99 }));
        res.fdChecks++;
        if (v === 'kink') res.kinks++;
        else if (v === 'nonfinite') res.nonfinite++;
        else if (v !== 'ok') {
          // dt も他の定数と同じに扱う（time = t0 + t·dt の経路は backwardWorld が dt へ配る）。dtSkew は「dt かつ time を使う」不一致の内数
          if (a.name === 'dt' && usesTime) res.dtSkew++;
          res.problems.push(`T=${T} 定数 ${a.name} の勾配 AD≠FD: ${v}`);
        }
      }
    } catch (e) { res.problems.push(`T=${T} backwardWorld / gradCheckConst で例外: ${e && e.message}`); }
  }
  return res;
}

// ---- 負の fuzz: 字句列の変異 ----
function tokText(t) {
  if (t.t === 'id') return t.v + (t.prime ? "'" : '');
  if (t.t === 'num') return t.isFloat ? (Number.isInteger(t.v) ? t.v.toFixed(1) : String(t.v)) : String(t.v);
  if (t.t === 'str') return '"' + t.v + '"';
  return t.v;
}
const BREAK_BEFORE = new Set(['dim', 'const', 'param', 'state', 'meter', 'temp', 'step', 'let', 'var', 'for']);
function serialize(toks) {
  let s = '';
  for (const t of toks) {
    if (t.t === 'eof') continue;
    const x = tokText(t);
    if (t.t === 'id' && BREAK_BEFORE.has(t.v)) s += '\n';
    s += x + (x === '{' || x === '}' ? '\n' : ' ');
  }
  return s + '\n';
}
const ID = v => ({ t: 'id', v, prime: false });
const PU = v => ({ t: 'p', v });
const NUM = (v, isFloat) => ({ t: 'num', v, isFloat: !!isFloat });
const MUTATIONS = ['削除', '隣と入れ替え', '重複', '名前の取り違え', '未定義の名前', "' の付け外し", '演算子の差し替え', '数値の差し替え', '字句の挿入',
  '添字を +1', '添字を足す/外す', 'loss で state を書く', 'step で state の今の値を書く', 'var を = で更新', 'step で loss を書く', '宣言の種類を替える', '次元を増やす', 'ホストの dims を変える'];
/** 正しいプログラムの字句列を 1 か所壊す → { src, kind } */
function mutate(AC, src, seed) {
  const R = makeRng((seed * 40503 + 17) >>> 0);
  const toks = AC.lex(src).filter(t => t.t !== 'eof').map(t => Object.assign({}, t));
  const kind = R.pick(MUTATIONS);
  const n = toks.length;
  const idxOf = pred => { const L = []; for (let i = 0; i < n; i++) if (pred(toks[i], i)) L.push(i); return L.length ? R.pick(L) : -1; };
  const isId = t => t.t === 'id';
  const stepAt = toks.findIndex((t, i) => t.t === 'id' && t.v === 'step' && toks[i + 1] && toks[i + 1].v === '{');
  const lossAt = toks.findIndex((t, i) => i > stepAt && t.t === 'id' && t.v === 'loss' && toks[i + 1] && toks[i + 1].v === '{');
  let i;
  switch (kind) {
    case '削除': i = R.int(0, n - 1); toks.splice(i, 1); break;
    case '隣と入れ替え': i = R.int(0, n - 2); { const x = toks[i]; toks[i] = toks[i + 1]; toks[i + 1] = x; } break;
    case '重複': i = R.int(0, n - 1); toks.splice(i, 0, Object.assign({}, toks[i])); break;
    case '名前の取り違え': { i = idxOf(isId); const j = idxOf(t => isId(t) && t.v !== toks[i].v); if (j >= 0) toks[i] = Object.assign({}, toks[i], { v: toks[j].v }); break; }
    case '未定義の名前': i = idxOf(isId); toks[i] = Object.assign({}, toks[i], { v: 'zz9' }); break;
    case "' の付け外し": i = idxOf(isId); toks[i] = Object.assign({}, toks[i], { prime: !toks[i].prime }); break;
    case '演算子の差し替え': {
      i = idxOf(t => t.t === 'p');
      const v = toks[i].v;
      const alt = v === '+=' || v === '-=' ? ['=', '+', '=='] : v === '=' ? ['+=', '==', '~', ':'] : v === '..' ? [',', '.', '-', ':'] : v === '[' ? ['(', '{'] : v === ']' ? [')', '}'] : v === '(' ? ['[', '{'] : v === ')' ? [']'] : v === '{' ? ['(', '['] : v === '}' ? [')', ']'] : ['/', '%', '<', '&&', '||', '?', ':', '!', '=', ',', '~', '==', '*', '-', '..'];
      toks[i] = PU(R.pick(alt.filter(a => a !== v))); break;
    }
    case '数値の差し替え': {
      i = idxOf(t => t.t === 'num');
      if (i < 0) break;
      const alt = R.pick([[ID('N')], [NUM(99)], [PU('-'), NUM(1)], [NUM(2.5, true)], [NUM(0)], [ID('time')], [ID('x')], [NUM(7)], [ID('H')], [NUM(0, true)], [NUM(1e17, true)]]);
      toks.splice(i, 1, ...alt); break;
    }
    case '字句の挿入': {
      i = R.int(0, n);
      const ins = R.pick([PU('('), PU(')'), PU('['), PU(']'), PU('{'), PU('}'), PU(','), PU('+'), PU('-'), PU('='), PU('+='), ID('x'), NUM(0), NUM(1.5, true), ID('let'), ID('var'), ID('for'), ID('in'), PU('..'), PU('?'), PU(':'), PU('!'), PU('~'), ID('int'), ID('loss'), ID('time'), ID('pi'), ID('step'), ID('state'), ID('dim'), { t: 'str', v: 'ラベル' }, Object.assign(ID('x'), { prime: true })]);
      toks.splice(i, 0, ins); break;
    }
    case '添字を +1': { i = idxOf((t, k) => t.v === ']' && k > stepAt); if (i >= 0) toks.splice(i, 0, PU('+'), NUM(R.pick([1, 1, 2, 5]))); break; }
    case '添字を足す/外す': {
      if (R.chance(0.5)) { i = idxOf((t, k) => isId(t) && k > stepAt && toks[k + 1] && toks[k + 1].v !== '(' && toks[k + 1].v !== '['); if (i >= 0) toks.splice(i + 1, 0, PU('['), NUM(0), PU(']')); }
      else { i = idxOf((t, k) => t.v === '[' && k > stepAt); if (i >= 0) { let j = i, dpt = 0; for (; j < toks.length; j++) { if (toks[j].v === '[') dpt++; if (toks[j].v === ']' && --dpt === 0) break; } toks.splice(i, j - i + 1); } }
      break;
    }
    case 'loss で state を書く': toks.splice(lossAt + 2, 0, Object.assign(ID('x'), { prime: true }), PU('['), NUM(0), PU(']'), PU(R.pick(['=', '+='])), NUM(1, true)); break;
    case 'step で state の今の値を書く': toks.splice(stepAt + 2, 0, ID(R.pick(['x', 'w', 'cs', 'ia', 'N', 'pi', 'time', 'work'])), PU(R.pick(['=', '+='])), NUM(1, true)); break;
    case 'var を = で更新': { i = idxOf((t, k) => (t.v === '+=' || t.v === '-=') && toks[k - 1] && isId(toks[k - 1]) && /^v\d+$|^tot$/.test(toks[k - 1].v)); if (i >= 0) toks[i] = PU('='); else toks.splice(stepAt + 2, 0, ID('var'), ID('vv'), PU('='), NUM(0), ID('vv'), PU('='), NUM(1, true)); break; }
    case 'step で loss を書く': toks.splice(stepAt + 2, 0, ID('loss'), PU(R.pick(['=', '+='])), NUM(1, true)); break;
    case '宣言の種類を替える': { i = idxOf((t, k) => isId(t) && k < stepAt && ['const', 'param', 'state', 'meter', 'temp', 'dim'].includes(t.v)); const v = R.pick(['const', 'param', 'state', 'meter', 'temp', 'dim'].filter(x => x !== toks[i].v)); toks[i] = ID(v); break; }
    case '次元を増やす': { i = idxOf((t, k) => t.v === ']' && k < stepAt); if (i >= 0) toks.splice(i, 0, PU(','), R.pick([NUM(2), ID('M'), NUM(0), NUM(1.5, true), PU('-')])); break; }
  }
  return { src: serialize(toks), kind, dims: kind === 'ホストの dims を変える' ? R.pick([{ N: 0 }, { N: 1 }, { N: 6 }, { M: 0 }, { M: 5 }, { N: 1, M: 0 }, { Z: 2 }, { H: 1 }, { H: 0 }, { N: 3, M: 2 }]) : null };
}

// ---- 被覆の集計 ----
function tokenFeatures(AC, src, into) {
  const toks = AC.lex(src);
  const hit = k => { into[k] = (into[k] || 0) + 1; };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i], nx = toks[i + 1];
    if (t.t === 'id' && nx && nx.v === '(') hit('字句:関数 ' + t.v);
    else if (t.t === 'id' && AC.KEYWORDS.has(t.v)) hit('字句:予約語 ' + t.v);
    else if (t.t === 'id' && t.prime) hit("字句:名前'");
    else if (t.t === 'id' && (t.v === 'pi' || t.v === 'time')) hit('字句:' + t.v);
    else if (t.t === 'p' && !'()[]{},'.includes(t.v)) hit('字句:記号 ' + t.v);
    else if (t.t === 'str') hit('字句:ラベル文字列');
    else if (t.t === 'num') hit(t.isFloat ? '字句:float リテラル' : '字句:int リテラル');
  }
}

function loadCore(p) {
  const cands = [p, process.env.AC_CORE, path.join(__dirname, '..', '..', 'src', 'core', 'index.js')].filter(Boolean);
  for (const c of cands) { const f = path.resolve(c); if (fs.existsSync(f)) return require(f); }
  throw new Error('core が見つかりません: ' + cands.join(', '));
}

/** 正の fuzz をまとめて回す */
function runPositive(AC, from, count, opt) {
  opt = opt || {};
  const sum = { ran: 0, ok: 0, rejected: 0, internal: 0, withProblems: 0, kinks: 0, nonfinite: 0, fdChecks: 0, dtSkew: 0, failures: [], rejects: [], feat: {}, featProg: {}, tok: {}, stmts: 0, maxCompileMs: 0 };
  for (let seed = from; seed < from + count; seed++) {
    if (opt.progress) opt.progress('pos', seed);
    const g = genProgram(seed);
    const r = checkProgram(AC, g.src, g.dims, seed, opt);
    sum.ran++;
    sum.maxCompileMs = Math.max(sum.maxCompileMs, r.compileMs);
    if (r.status === 'reject') { sum.rejected++; sum.rejects.push({ seed, msg: r.msg }); continue; }
    if (r.status === 'internal') { sum.internal++; sum.failures.push({ seed, problems: ['内部エラー: ' + r.msg], src: g.src }); continue; }
    sum.ok++;
    for (const k of Object.keys(g.feat)) { sum.feat[k] = (sum.feat[k] || 0) + g.feat[k]; sum.featProg[k] = (sum.featProg[k] || 0) + 1; }
    tokenFeatures(AC, g.src, sum.tok);
    sum.kinks += r.kinks; sum.nonfinite += r.nonfinite; sum.fdChecks += r.fdChecks; sum.dtSkew += r.dtSkew;
    sum.stmts += r.stats.step + r.stats.loss + r.stats.step_adj + r.stats.loss_adj;
    if (r.problems.length) { sum.withProblems++; sum.failures.push({ seed, problems: r.problems, src: g.src, dims: g.dims }); }
  }
  return sum;
}

/** 負の fuzz をまとめて回す */
function runNegative(AC, from, count, opt) {
  opt = opt || {};
  const sum = { ran: 0, dlerror: 0, noPos: 0, internal: 0, stillValid: 0, stillValidProblems: 0, roundTripFail: 0, slow: 0, byKind: {}, failures: [], noPosList: [], msgs: {} };
  for (let seed = from; seed < from + count; seed++) {
    if (opt.progress) opt.progress('neg', seed);
    const g = genProgram(seed);
    const mu = mutate(AC, g.src, seed);
    const bk = sum.byKind[mu.kind] || (sum.byKind[mu.kind] = { n: 0, dlerror: 0, valid: 0, bad: 0 });
    bk.n++;
    const t0 = Date.now();
    const mdims = Object.assign({}, g.dims, mu.dims || {});
    const r = checkProgram(AC, mu.src, mdims, seed, { Ts: [1, 3] });
    const ms = Date.now() - t0;
    sum.ran++;
    if (ms > 3000) { sum.slow++; sum.failures.push({ seed, kind: mu.kind, problems: [`遅い: ${ms} ms（コンパイル ${r.compileMs} ms）`], src: mu.src }); }
    if (r.status === 'reject') {
      sum.dlerror++; bk.dlerror++;
      const head = r.msg.replace(/^\d+:\d+: /, '').replace(/'[^']*'/g, "'…'").replace(/[-\d.]+/g, '#').slice(0, 28);
      sum.msgs[head] = (sum.msgs[head] || 0) + 1;
      if (!(r.line > 0 && r.col > 0) || !/^\d+:\d+: /.test(r.msg)) { sum.noPos++; sum.noPosList.push({ seed, kind: mu.kind, msg: r.msg }); }
      continue;
    }
    if (r.status === 'internal') { sum.internal++; bk.bad++; sum.failures.push({ seed, kind: mu.kind, problems: ['DLError 以外の例外: ' + r.msg], src: mu.src, dims: mdims }); continue; }
    sum.stillValid++; bk.valid++;
    if (r.problems.length) { sum.stillValidProblems++; bk.bad++; sum.failures.push({ seed, kind: mu.kind, problems: r.problems, src: mu.src, dims: mdims }); }
  }
  return sum;
}

/** 字句列の往復（lex → 文字列 → compile）で結果が変わらないこと */
function roundTrip(AC, seed) {
  const g = genProgram(seed);
  const src2 = serialize(AC.lex(g.src));
  const run = s => { const m = new AC.Model(AC.compile(s, { dims: g.dims }), { T: 3, seed }); fillModel(m, seed); const l = m.rollout(); return [l, ...m.backward()]; };
  const a = run(g.src), b = run(src2);
  return diffArr(a, b);
}

module.exports = { genProgram, checkProgram, mutate, serialize, runPositive, runNegative, roundTrip, fillModel, loadCore, mulberry32, MUTATIONS };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const arg = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
  const wants = ['pos', 'neg', 'dump', 'dumpneg'].some(k => argv.includes('--' + k));
  if (wants) {
    const AC = loadCore(arg('core'));
    if (argv.includes('--dump')) { const g = genProgram(+arg('dump')); console.log(g.src); console.log('// dims', JSON.stringify(g.dims)); }
    else if (argv.includes('--dumpneg')) { const g = genProgram(+arg('dumpneg')); const mu = mutate(AC, g.src, +arg('dumpneg')); console.log('// 変異: ' + mu.kind); console.log(mu.src); console.log('// dims', JSON.stringify(g.dims)); }
    else {
      const out = arg('out', __dirname);
      const seed0 = +arg('seed0', 1), nPos = +arg('pos', 0), nNeg = +arg('neg', 0);
      const tag = arg('tag', `s${seed0}`);
      const progFile = path.join(out, `progress_${tag}.txt`);
      const progress = (w, s) => { if (s % 20 === 0) fs.writeFileSync(progFile, `${w} ${s}\n`); };
      const t0 = Date.now();
      const pos = nPos ? runPositive(AC, seed0, nPos, { progress }) : null;
      const t1 = Date.now();
      const neg = nNeg ? runNegative(AC, seed0, nNeg, { progress }) : null;
      const t2 = Date.now();
      let rt = 0, rtFail = [];
      for (let s = seed0; s < seed0 + Math.min(200, nPos); s++) { try { const d = roundTrip(AC, s); rt++; if (d) rtFail.push({ seed: s, d }); } catch (e) { rtFail.push({ seed: s, d: String(e && e.message) }); } }
      const report = { seed0, nPos, nNeg, msPos: t1 - t0, msNeg: t2 - t1, pos, neg, roundTrip: { ran: rt, fail: rtFail } };
      fs.writeFileSync(path.join(out, `report_${tag}.json`), JSON.stringify(report, null, 1));
      const brief = {
        pos: pos && { ran: pos.ran, ok: pos.ok, rejected: pos.rejected, internal: pos.internal, withProblems: pos.withProblems, kinks: pos.kinks, nonfinite: pos.nonfinite, fdChecks: pos.fdChecks, dtSkew: pos.dtSkew, stmts: pos.stmts, maxCompileMs: pos.maxCompileMs, ms: t1 - t0 },
        neg: neg && { ran: neg.ran, dlerror: neg.dlerror, noPos: neg.noPos, internal: neg.internal, stillValid: neg.stillValid, stillValidProblems: neg.stillValidProblems, slow: neg.slow, ms: t2 - t1 },
        roundTrip: { ran: rt, fail: rtFail.length },
      };
      console.log(JSON.stringify(brief, null, 1));
      if (pos) { for (const f of pos.failures.slice(0, 5)) console.log('--- 正 seed=' + f.seed + '\n  ' + f.problems.slice(0, 4).join('\n  ')); for (const f of pos.rejects.slice(0, 5)) console.log('--- 正だが拒否 seed=' + f.seed + ' ' + f.msg); }
      if (neg) { for (const f of neg.failures.slice(0, 8)) console.log('--- 負 seed=' + f.seed + ' [' + f.kind + ']\n  ' + f.problems.slice(0, 3).join('\n  ')); for (const f of neg.noPosList.slice(0, 5)) console.log('--- 位置なし seed=' + f.seed + ' [' + f.kind + '] ' + f.msg); }
    }
  }
}
