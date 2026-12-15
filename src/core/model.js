/* ランタイム: コンパイル済みプログラムにメモリを与え、時間発展（前進）と離散随伴（後退）を回す。
 *
 * 記憶域:
 *   TR  (T+1)×nS  状態の全軌道            aTR  同形の随伴（∂loss/∂状態(t)）
 *   WT   T×nW     各ステップの作業配列    aWT  同形の随伴（∂loss/∂作業値(t)）
 *   P   パラメータ   G  勾配 (∂loss/∂P)   C  float 定数   K  int 定数
 * 後退は時刻を逆にたどり、各 t で step_adj を 1 回呼ぶだけ（前進の再実行は不要：軌道が全部残っているため）。
 */
(function (g) {
  'use strict';
  const AC = g.AC || (g.AC = {});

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
  function gaussian(rand) {
    let u = 0;
    while (u < 1e-12) u = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
  }

  class Model {
    constructor(program, opts) {
      opts = opts || {};
      this.program = program;
      this.engine = opts.engine || 'jit';
      const sz = program.size;
      this.nS = sz.S; this.nW = sz.W; this.nP = sz.P; this.nC = sz.C; this.nK = sz.K;
      this.P = new Float64Array(this.nP);
      this.G = new Float64Array(this.nP);
      this.C = new Float64Array(this.nC);
      this.K = new Int32Array(this.nK);
      this.init = new Float64Array(this.nS);
      this.O = new Float64Array(1);
      this.aO = new Float64Array(1);
      this.LW = new Float64Array(this.nW);
      this.aLW = new Float64Array(this.nW);
      this.timeOff = program.arrays.time.off;
      this.meters = program.arrayList.filter(a => a.meter);
      this._kDirty = true; // int 定数が書き換えられたら、次の実行前に値域を検査し直す
      this.dtDefault = opts.dt || 0.004;
      this.fn = {};
      if (this.engine === 'jit') {
        if (!program._jit) { program._jit = {}; for (const k of Object.keys(program.funcs)) program._jit[k] = AC.jit(program.funcs[k]); }
        for (const k of Object.keys(program.funcs)) this.fn[k] = program._jit[k].fn;
      }
      this.T = 0;
      this.t0 = 0; // 試行の開始時刻（秒）。体内時計 time = t0 + t·dt
      this.setHorizon(opts.T || 500);
      this.applyDefaults();
      this.initParams(opts.seed === undefined ? 1 : opts.seed);
      this.lastLoss = NaN;
    }

    get dt() {
      const a = this.program.arrays.dt;
      return a && a.space === 'C' ? this.C[a.off] : this.dtDefault;
    }

    setHorizon(T) {
      T = Math.max(1, T | 0);
      if (T === this.T) return;
      this.T = T;
      this.TR = new Float64Array((T + 1) * this.nS);
      this.aTR = new Float64Array((T + 1) * this.nS);
      this.WT = new Float64Array(T * this.nW);
      this.aWT = new Float64Array(T * this.nW);
    }

    applyDefaults() {
      for (const a of this.program.arrayList) {
        if (!a.init || a.init.mode !== 'fill') continue;
        if (a.space === 'C') this.C.fill(a.init.value, a.off, a.off + a.size);
        else if (a.space === 'K') this.K.fill(a.init.value, a.off, a.off + a.size);
        else if (a.space === 'P') this.P.fill(a.init.value, a.off, a.off + a.size);
      }
    }

    /** param の初期化（'= 値' は埋め、'~ σ' は正規乱数。宣言ごとに独立した乱数列で、配列の増減が他へ波及しない） */
    initParams(seed) {
      let k = 0;
      for (const a of this.program.arrayList) {
        if (a.space !== 'P') continue;
        k++;
        if (a.init && a.init.mode === 'randn') {
          const rand = mulberry32((seed | 0) * 7919 + k * 104729);
          for (let i = 0; i < a.size; i++) this.P[a.off + i] = a.init.value * gaussian(rand);
        } else this.P.fill(a.init ? a.init.value : 0, a.off, a.off + a.size);
      }
    }

    arr(name) {
      const a = this.program.arrays[name];
      if (!a || !Object.prototype.hasOwnProperty.call(this.program.arrays, name)) throw new Error(`配列 '${name}' はプログラムに宣言されていません`);
      return a;
    }
    has(name) { return Object.prototype.hasOwnProperty.call(this.program.arrays, name); }
    _buf(space) { return space === 'P' ? this.P : space === 'C' ? this.C : space === 'K' ? this.K : space === 'S' ? this.init : null; }

    /** param / const / state(初期値) の配列ビュー */
    view(name) {
      const a = this.arr(name);
      const buf = this._buf(a.space);
      if (!buf) throw new Error(`'${name}' (${a.kind}) は直接は参照できません`);
      if (a.space === 'K') this._kDirty = true;
      return buf.subarray(a.off, a.off + a.size);
    }
    set(name, value) {
      const v = this.view(name);
      if (typeof value === 'number') v.fill(value);
      else {
        if (value.length !== v.length) throw new Error(`'${name}' の長さが違います（必要 ${v.length}, 与えられた ${value.length}）`);
        v.set(value);
      }
      return this;
    }
    get(name) { return this.view(name)[0]; }
    gradView(name) { const a = this.arr(name); return this.G.subarray(a.off, a.off + a.size); }
    stateView(t, name) { const a = this.arr(name); const b = t * this.nS + a.off; return this.TR.subarray(b, b + a.size); }
    adjStateView(t, name) { const a = this.arr(name); const b = t * this.nS + a.off; return this.aTR.subarray(b, b + a.size); }
    tempView(t, name) { const a = this.arr(name); const b = t * this.nW + a.off; return this.WT.subarray(b, b + a.size); }
    adjTempView(t, name) { const a = this.arr(name); const b = t * this.nW + a.off; return this.aWT.subarray(b, b + a.size); }

    /** int 定数が宣言した値域 (in lo..hi) に収まっているか検査する。JIT は境界検査をしないので実行前に必ず通す。 */
    validate() {
      for (const a of this.program.arrayList) {
        if (a.space !== 'K' || !a.intRange) continue;
        for (let i = 0; i < a.size; i++) {
          const v = this.K[a.off + i];
          if (v < a.intRange[0] || v > a.intRange[1]) throw new Error(`int 定数 ${a.name}[${i}] = ${v} が宣言した値域 [${a.intRange[0]}, ${a.intRange[1]}] の外です`);
        }
      }
      this._kDirty = false;
      return this;
    }

    _interp(name, t, loss, F) {
      const nS = this.nS, nW = this.nW, T = this.T;
      const env = {
        P: { buf: this.P, base: 0 }, C: { buf: this.C, base: 0 }, K: { buf: this.K, base: 0 },
        aP: { buf: this.G, base: 0 },
      };
      if (this.GC) env.aC = { buf: this.GC, base: 0 };
      if (loss) {
        env.S = { buf: this.TR, base: T * nS }; env.W = { buf: this.LW, base: 0 }; env.O = { buf: this.O, base: 0 };
        env.aS = { buf: this.aTR, base: T * nS }; env.aW = { buf: this.aLW, base: 0 }; env.aO = { buf: this.aO, base: 0 };
      } else {
        env.S = { buf: this.TR, base: t * nS }; env.SN = { buf: this.TR, base: (t + 1) * nS }; env.W = { buf: this.WT, base: t * nW };
        env.aS = { buf: this.aTR, base: t * nS }; env.aSN = { buf: this.aTR, base: (t + 1) * nS }; env.aW = { buf: this.aWT, base: t * nW };
      }
      AC.interpret(F || this.program.funcs[name], env, { check: true });
    }

    /** 前進: 初期状態から T ステップ進め、loss を返す */
    rollout() {
      const TR = this.TR, WT = this.WT, nS = this.nS, nW = this.nW, P = this.P, C = this.C, K = this.K, T = this.T;
      this.validate();   // view() で得た配列を後から書き換えられても気づけるよう、毎回検査する（int 定数は少ないので軽い）
      TR.set(this.init, 0);
      for (const a of this.meters) TR.fill(0, a.off, a.off + a.size); // 計器は試行ごとに 0 から
      TR.fill(0, nS);
      WT.fill(0);
      const dt = this.dt, to = this.timeOff, t0 = this.t0;
      if (this.engine === 'jit') {
        const f = this.fn.step;
        for (let t = 0; t < T; t++) {
          C[to] = t0 + t * dt;
          f(TR, t * nS, TR, (t + 1) * nS, P, 0, C, 0, K, 0, WT, t * nW);
        }
      } else {
        for (let t = 0; t < T; t++) { C[to] = t0 + t * dt; this._interp('step', t, false); }
      }
      this.LW.fill(0);
      this.O[0] = 0;
      C[to] = t0 + T * dt;
      if (this.engine === 'jit') this.fn.loss(TR, T * nS, null, 0, P, 0, C, 0, K, 0, this.LW, 0, this.O, 0);
      else this._interp('loss', 0, true);
      this.lastLoss = this.O[0];
      return this.lastLoss;
    }

    /** 後退: 直前の rollout() の軌道に沿って随伴を時間逆向きに伝播し、G = ∂loss/∂P を得る */
    backward() {
      const TR = this.TR, WT = this.WT, aTR = this.aTR, aWT = this.aWT, nS = this.nS, nW = this.nW;
      const P = this.P, C = this.C, K = this.K, G = this.G, T = this.T;
      this.validate();   // rollout() の後で view() 経由の書き換えがあっても、範囲外の添字のまま逆伝播しない
      G.fill(0); aTR.fill(0); aWT.fill(0); this.aLW.fill(0);
      this.aO[0] = 1;
      const dt = this.dt, to = this.timeOff, t0 = this.t0;
      C[to] = t0 + T * dt;
      if (this.engine === 'jit') {
        this.fn.loss_adj(TR, T * nS, null, 0, P, 0, C, 0, K, 0, this.LW, 0, this.O, 0, aTR, T * nS, null, 0, G, 0, this.aLW, 0, this.aO, 0);
        const f = this.fn.step_adj;
        for (let t = T - 1; t >= 0; t--) {
          C[to] = t0 + t * dt;
          f(TR, t * nS, TR, (t + 1) * nS, P, 0, C, 0, K, 0, WT, t * nW, null, 0, aTR, t * nS, aTR, (t + 1) * nS, G, 0, aWT, t * nW, null, 0);
        }
      } else {
        this._interp('loss_adj', 0, true);
        for (let t = T - 1; t >= 0; t--) { C[to] = t0 + t * dt; this._interp('step_adj', t, false); }
      }
      return G;
    }

    /** 後退（世界への随伴つき）: G = ∂loss/∂P に加えて、GC = ∂loss/∂C（float 定数すべて: 世界の定数・地形・体の寸法）も得る。
     *  学習用の backward() とは別の随伴プログラム（定数空間にも随伴を配る版）を、最初に呼ばれた時に 1 度だけ作る。 */
    backwardWorld() {
      const W = AC.worldAdjoint(this.program);
      const TR = this.TR, WT = this.WT, aTR = this.aTR, aWT = this.aWT, nS = this.nS, nW = this.nW;
      const P = this.P, C = this.C, K = this.K, G = this.G, T = this.T;
      if (!this.GC) this.GC = new Float64Array(this.nC);
      const GC = this.GC;
      this.validate();
      G.fill(0); GC.fill(0); aTR.fill(0); aWT.fill(0); this.aLW.fill(0);
      this.aO[0] = 1;
      const dt = this.dt, to = this.timeOff, t0 = this.t0;
      // time は言語の外でホストが time_t = t0 + t·dt として作っている。だから ∂loss/∂dt には、
      // プログラムの中の dt の読み出しぶんに加えて、time 経由の Σ_t t·∂loss/∂time_t を足す必要がある。
      // GC[to]（time への随伴）が各時刻でどれだけ増えたかを見て、その時刻の t を掛けて積む。
      let viaTime = 0, g0 = 0;
      C[to] = t0 + T * dt;
      if (this.engine === 'jit') {
        W.jit.loss.fn(TR, T * nS, null, 0, P, 0, C, 0, K, 0, this.LW, 0, this.O, 0, aTR, T * nS, null, 0, G, 0, this.aLW, 0, this.aO, 0, GC, 0);
        viaTime += T * GC[to];
        const f = W.jit.step.fn;
        for (let t = T - 1; t >= 0; t--) {
          C[to] = t0 + t * dt;
          g0 = GC[to];
          f(TR, t * nS, TR, (t + 1) * nS, P, 0, C, 0, K, 0, WT, t * nW, null, 0, aTR, t * nS, aTR, (t + 1) * nS, G, 0, aWT, t * nW, null, 0, GC, 0);
          viaTime += t * (GC[to] - g0);
        }
      } else {
        this._interp('loss_adj', 0, true, W.funcs.loss);
        viaTime += T * GC[to];
        for (let t = T - 1; t >= 0; t--) {
          C[to] = t0 + t * dt;
          g0 = GC[to];
          this._interp('step_adj', t, false, W.funcs.step);
          viaTime += t * (GC[to] - g0);
        }
      }
      const da = this.program.arrays.dt;
      if (da && da.space === 'C' && da.size === 1) GC[da.off] += viaTime;
      return GC;
    }
    /** 直前の backwardWorld() で得た ∂loss/∂(定数 name) */
    constGradView(name) {
      const a = this.arr(name);
      if (a.space !== 'C') throw new Error(`'${name}' は float の定数ではありません`);
      if (!this.GC) throw new Error('先に backwardWorld() を呼んでください');
      return this.GC.subarray(a.off, a.off + a.size);
    }
    /** 定数についての有限差分との突き合わせ: 定数配列 name の方向 d（省略時は乱数）について ∇·d (AD) と中心差分を比べる */
    gradCheckConst(name, opts) {
      opts = opts || {};
      const a = this.arr(name);
      if (a.space !== 'C') throw new Error(`'${name}' は float の定数ではありません`);
      const n = a.size, off = a.off;
      // 刻みは値の大きさに比例させる（kspring = 6000 のような大きい定数で、差分が丸め誤差に埋もれないように）
      let scale = 1;
      for (let i = 0; i < n; i++) scale = Math.max(scale, Math.abs(this.C[off + i]));
      const eps = opts.eps || 1e-6 * scale;
      const rand = mulberry32(opts.seed === undefined ? 4321 : opts.seed);
      const d = new Float64Array(n);
      let norm = 0;
      for (let i = 0; i < n; i++) { d[i] = opts.dir ? opts.dir[i] : gaussian(rand); norm += d[i] * d[i]; }
      norm = Math.sqrt(norm) || 1;
      for (let i = 0; i < n; i++) d[i] /= norm;
      const C0 = Float64Array.from(this.C.subarray(off, off + n));
      const base = this.rollout();
      this.backwardWorld();
      let ad = 0;
      for (let i = 0; i < n; i++) ad += this.GC[off + i] * d[i];
      for (let i = 0; i < n; i++) this.C[off + i] = C0[i] + eps * d[i];
      const lp = this.rollout();
      for (let i = 0; i < n; i++) this.C[off + i] = C0[i] - eps * d[i];
      const lm = this.rollout();
      this.C.set(C0, off);
      const fd = (lp - lm) / (2 * eps);
      const relErr = Math.abs(ad - fd) / Math.max(1e-12, Math.abs(ad), Math.abs(fd));
      return { ad, fd, relErr, loss: base };
    }

    /** 1 ステップだけ任意のバッファ上で進める（対話ステージ用）。W は呼び出し側で 0 にしておく */
    stepOn(S, s0, SN, sn0, W, w0, time) {
      this.validate();
      this.C[this.timeOff] = time;
      if (this.engine === 'jit') this.fn.step(S, s0, SN, sn0, this.P, 0, this.C, 0, this.K, 0, W, w0);
      else AC.interpret(this.program.funcs.step, {
        S: { buf: S, base: s0 }, SN: { buf: SN, base: sn0 }, P: { buf: this.P, base: 0 }, C: { buf: this.C, base: 0 }, K: { buf: this.K, base: 0 }, W: { buf: W, base: w0 },
      }, { check: true });
    }

    /** 有限差分との突き合わせ: ランダムな方向 d について ∇L·d (AD) と中心差分を比べる */
    gradCheck(opts) {
      opts = opts || {};
      const eps = opts.eps || 1e-6;
      const rand = mulberry32(opts.seed === undefined ? 12345 : opts.seed);
      const n = this.nP;
      const d = new Float64Array(n);
      let norm = 0;
      for (let i = 0; i < n; i++) { d[i] = gaussian(rand); norm += d[i] * d[i]; }
      norm = Math.sqrt(norm) || 1;
      for (let i = 0; i < n; i++) d[i] /= norm;
      const P0 = Float64Array.from(this.P);
      const base = this.rollout();
      this.backward();
      let ad = 0;
      for (let i = 0; i < n; i++) ad += this.G[i] * d[i];
      for (let i = 0; i < n; i++) this.P[i] = P0[i] + eps * d[i];
      const lp = this.rollout();
      for (let i = 0; i < n; i++) this.P[i] = P0[i] - eps * d[i];
      const lm = this.rollout();
      this.P.set(P0);
      const fd = (lp - lm) / (2 * eps);
      const relErr = Math.abs(ad - fd) / Math.max(1e-12, Math.abs(ad), Math.abs(fd));
      return { ad, fd, relErr, loss: base };
    }
  }

  class Adam {
    constructor(n, opts) {
      opts = opts || {};
      this.n = n;
      this.lr = opts.lr === undefined ? 0.02 : opts.lr;
      this.b1 = opts.b1 === undefined ? 0.9 : opts.b1;
      this.b2 = opts.b2 === undefined ? 0.999 : opts.b2;
      this.eps = opts.eps === undefined ? 1e-8 : opts.eps;
      this.m = new Float64Array(n);
      this.v = new Float64Array(n);
      this.lrMul = new Float64Array(n).fill(1);
      this.t = 0;
    }
    reset() { this.m.fill(0); this.v.fill(0); this.t = 0; }
    step(P, G, gscale) {
      gscale = gscale === undefined ? 1 : gscale;
      this.t++;
      const { m, v, b1, b2, eps, lrMul } = this;
      const c1 = 1 - Math.pow(b1, this.t), c2 = 1 - Math.pow(b2, this.t);
      const lr = this.lr;
      for (let i = 0; i < this.n; i++) {
        const gi = G[i] * gscale;
        m[i] = b1 * m[i] + (1 - b1) * gi;
        v[i] = b2 * v[i] + (1 - b2) * gi * gi;
        P[i] -= lr * lrMul[i] * (m[i] / c1) / (Math.sqrt(v[i] / c2) + eps);
      }
    }
  }

  /** 勾配降下の 1 反復 = 前進 → 後退 → 勾配クリップ → Adam。発散時は最良点へ巻き戻して学習率を落とす。 */
  class Trainer {
    constructor(model, opts) {
      opts = opts || {};
      this.model = model;
      this.opt = new Adam(model.nP, { lr: opts.lr === undefined ? 0.02 : opts.lr });
      this.lr0 = this.opt.lr;
      // 固まりの番人（オンライン学習のみ）: 勾配ノルムが watchdogEps 未満のまま watchdogIters 反復続いたら、
      // 重みを一律 0.6 倍にして tanh の飽和をほどく（筋肉の指令が端に張り付くと勾配が消えて二度と動かなくなるため）
      this.watchdog = opts.watchdog !== false;
      this.watchdogEps = opts.watchdogEps === undefined ? 3e-3 : opts.watchdogEps;
      this.watchdogIters = opts.watchdogIters === undefined ? 200 : opts.watchdogIters;
      this.rescued = 0; this._low = 0; this._lastRescue = -1e9;
      // 転倒の番人（オンライン学習のみ）: 転んで動けない体は、勾配が小さくならない（0.1〜0.4 ある）ので上の番人では見つからない。
      // loss の移動平均が「最近の最良」より lossMargin 以上悪いまま lossIters 反復（約 3 秒）続いたら、同じ rescue() で脳をゆるめる。
      // 最良は少しずつ今の値へ寄せる（時定数 2000 反復）ので、世界が変わって二度と届かない時は数回で諦める
      this.lossMargin = opts.lossMargin === undefined ? 1 : opts.lossMargin;
      this.lossIters = opts.lossIters === undefined ? 375 : opts.lossIters;
      this.lossRescued = 0;
      this.healthy = false;
      this.resetLossWatch();
      this.clip = opts.clip === undefined ? 1 : opts.clip;
      this.iter = 0;
      this.online = !!opts.online; // true: 開始状態が毎回違うので loss 同士を比べない（最良点の代わりに定期スナップショットへ戻る）
      this.best = { loss: Infinity, P: null, iter: -1 };
      this.history = [];
      this.diverged = 0;
      this.lastGradNorm = 0;
    }
    setGroupLr(name, mul) {
      const a = this.model.arr(name);
      this.opt.lrMul.fill(mul, a.off, a.off + a.size);
    }
    _recover() {
      this.diverged++;
      if (this.best.P) this.model.P.set(this.best.P);
      this.opt.reset();
      // オンライン学習では、発散の原因が世界側（不安定な定数、つかまれた等）のことも多い。
      // 学習率は下げすぎず（下限 1/16）、落ち着いたら step() で元へ戻す
      this.opt.lr = this.online ? Math.max(this.lr0 / 16, this.opt.lr * 0.5) : this.opt.lr * 0.5;
    }
    /** loss の番人の記憶を消す（目的・地形・定数を替えた時に呼ぶ。「前の世界での最良」と比べないため） */
    resetLossWatch() { this._n = 0; this.lossEma = 0; this.lossBest = Infinity; this._bad = 0; }
    /** 固まった脳をゆるめる: 重みを scale 倍に縮め（飽和した tanh を戻す）、小さな雑音を足し、Adam の履歴を消す */
    rescue(scale, noise) {
      const P = this.model.P;
      const sc = scale === undefined ? 0.6 : scale, nz = noise || 0;
      for (let i = 0; i < P.length; i++) P[i] = P[i] * sc + (nz ? nz * (Math.random() * 2 - 1) : 0);
      this.opt.reset();
      this.rescued++; this._low = 0; this._bad = 0; this._lastRescue = this.iter;
    }

    step() {
      const m = this.model;
      const loss = m.rollout();
      if (!Number.isFinite(loss)) { this._recover(); return { loss: NaN, gnorm: NaN, diverged: true, iter: this.iter }; }
      if (this.online ? this.iter % 25 === 0 : loss < this.best.loss) {
        this.best.loss = loss; this.best.iter = this.iter;
        if (!this.best.P) this.best.P = new Float64Array(m.nP);
        this.best.P.set(m.P);
      }
      const G = m.backward();
      let s = 0;
      for (let i = 0; i < G.length; i++) s += G[i] * G[i];
      const gn = Math.sqrt(s);
      if (!Number.isFinite(gn)) { this._recover(); return { loss, gnorm: NaN, diverged: true, iter: this.iter }; }
      this.lastGradNorm = gn;
      if (this.online && this.watchdog) {
        this._low = gn < this.watchdogEps ? this._low + 1 : 0;
        if (this._low >= this.watchdogIters && this.iter - this._lastRescue > 3 * this.watchdogIters) {
          this.rescue();
          this.iter++;
          return { loss, gnorm: gn, diverged: false, rescued: true, iter: this.iter };
        }
        if (this.lossMargin > 0) {
          this._n++;
          this.lossEma = this._n === 1 ? loss : 0.98 * this.lossEma + 0.02 * loss;
          if (this._n > 300) {
            if (this.lossEma < this.lossBest) this.lossBest = this.lossEma;
            else this.lossBest += 0.0005 * (this.lossEma - this.lossBest);
            // healthy: ホストが「いまは元気に動いている」と分かる時に立てる旗（舞台と tools/gait.js は、速さ > 1.5 m/s かつ直立のとき）。
            // 「最近の最良」は全力疾走の瞬間を覚えているので、ふつうの走りでも余裕を超えることがある。その誤発動を防ぐ
            // 旗が立っている間は数えるのを止めるだけで、リセットはしない（転がりながら進んでいる体への反応を遅らせないため）
            if (!(this.lossEma > this.lossBest + this.lossMargin)) this._bad = 0;
            else if (!this.healthy) this._bad++;
            if (this._bad >= this.lossIters && !this.healthy && this.iter - this._lastRescue > 2 * this.lossIters) {
              this.rescue();
              this.lossRescued++;
              this.iter++;
              return { loss, gnorm: gn, diverged: false, rescued: true, fallen: true, iter: this.iter };
            }
          }
        } else this._bad = 0;   // 番人を止めている間（つかんでいる・敵の地形 など）の数えは持ち越さない
      }
      this.opt.step(m.P, G, gn > this.clip ? this.clip / gn : 1);
      if (this.online && this.opt.lr < this.lr0) this.opt.lr = Math.min(this.lr0, this.opt.lr * 1.01);
      if (this.online && this.history.length > 4096) this.history.length = 0;
      this.history.push(loss);
      this.iter++;
      return { loss, gnorm: gn, diverged: false, iter: this.iter };
    }
  }

  AC.mulberry32 = mulberry32;
  AC.gaussian = gaussian;
  AC.Model = Model;
  AC.Adam = Adam;
  AC.Trainer = Trainer;
  if (typeof module !== 'undefined' && module.exports) module.exports = AC;
})(typeof globalThis !== 'undefined' ? globalThis : this);
