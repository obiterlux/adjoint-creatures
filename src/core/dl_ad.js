/* ∂L 言語 — 逆モード自動微分（IR → IR 変換）
 *
 * 入力 F は dl_compile.js の規律を満たす構造化 SSA。
 * 出力は「随伴プログラム」で、同じ IR で書かれている（＝同じ JIT / インタプリタで走り、原理的には再び微分できる）。
 *
 * 方式: テープを持たない。各スコープで
 *   (1) そのスコープのスカラ値を再計算する（配列書き込みは除く。配列は単相なので前進時の値がそのまま残っている）
 *   (2) 各 float 値 v に随伴 d_v (var) を 0 で用意する
 *   (3) 文を逆順にたどり、連鎖律で随伴を配る
 * とする。配列の読み出しは随伴配列への '+='、書き込みは随伴配列からの読み出しになる。
 * 余計な再計算は最後に DCE で消える（＝逆向きスライス）。
 *
 * source map: 作る文はどれも、微分元の文の line（∂L ソースの行）を引き継ぐ。前進の写しも、逆掃引の随伴文も、for の枠も。
 * 対応する元の文が無い合成文（随伴の 0 初期化）は line = 0。
 */
(function (g) {
  'use strict';
  const AC = g.AC || (g.AC = {});

  const ADJ_SPACE = { S: 'aS', SN: 'aSN', P: 'aP', W: 'aW', O: 'aO' };
  const adjCache = new Map();
  /** withC: float 定数（空間 C）の読み出しにも随伴 aC を配る（＝世界の定数・地形・体の寸法についての勾配） */
  function adjArr(arr, withC) {
    const sp = arr.space === 'C' ? (withC ? 'aC' : null) : ADJ_SPACE[arr.space];
    if (!sp) return null;
    const key = sp + '|' + arr.off + '|' + arr.size + '|' + arr.name;
    if (!adjCache.has(key)) adjCache.set(key, { space: sp, off: arr.off, size: arr.size, name: '∂' + arr.name });
    return adjCache.get(key);
  }

  function differentiate(F, opts) {
    const fields = AC.ir.operandFields;
    const withC = !!(opts && opts.consts);
    const A = { name: F.name + (withC ? '_adjw' : '_adj'), vals: [], body: [] };
    const newVal = (type, kind, name, range) => { A.vals.push({ type, kind, name: name || null, range: range || null }); return A.vals.length - 1; };
    let curLine = 0; // いま逆向きに処理している微分元の文の行。emit / give が作る文へ刻む
    const emit = (out, node, type, name) => { const id = newVal(type, 'def', name || null, null); node.s = 'def'; node.id = id; node.line = curLine; out.push(node); return id; };
    const konst = (out, v) => emit(out, { k: 'const', v }, 'float');

    function makeEnv(parent) {
      const env = { pm: new Map(), am: new Map(), parent };
      env.P = id => { for (let e = env; e; e = e.parent) { if (e.pm.has(id)) return e.pm.get(id); } throw new Error('AD 内部エラー: 再計算されていない値 v' + id); };
      env.A = id => { for (let e = env; e; e = e.parent) { if (e.am.has(id)) return e.am.get(id); } return undefined; };
      return env;
    }

    /** 前進計算の複製（配列書き込みを除く）。localVars: この複製範囲で宣言された var の集合 */
    function cloneNoStore(st, env, out, localVars) {
      switch (st.s) {
        case 'def': {
          const v = F.vals[st.id];
          const node = Object.assign({}, st); // line もここで写る
          node.line = st.line || 0;
          for (const f of fields(st)) node[f] = env.P(st[f]);
          const id = newVal(v.type, 'def', v.name, v.range);
          node.id = id;
          out.push(node);
          env.pm.set(st.id, id);
          return;
        }
        case 'var': {
          const id = newVal('float', 'var', F.vals[st.id].name);
          out.push({ s: 'var', id, init: env.P(st.init), line: st.line || 0 });
          env.pm.set(st.id, id);
          localVars.add(st.id);
          return;
        }
        case 'acc':
          // 外側スコープの var への累積は、そのスコープの再計算で済んでいるので複製しない
          if (localVars.has(st.id)) out.push({ s: 'acc', id: env.P(st.id), val: env.P(st.val), line: st.line || 0 });
          return;
        case 'store': return;
        case 'for': {
          const child = makeEnv(env);
          const iv = newVal('int', 'iv', F.vals[st.iv].name, F.vals[st.iv].range);
          child.pm.set(st.iv, iv);
          const body = [];
          for (const s of st.body) cloneNoStore(s, child, body, localVars);
          out.push({ s: 'for', iv, lo: env.P(st.lo), hi: env.P(st.hi), body, line: st.line || 0 });
          return;
        }
      }
    }

    function adjBlock(stmts, env, out) {
      const localVars = new Set();
      for (const st of stmts) cloneNoStore(st, env, out, localVars);
      let zero = -1;
      curLine = 0; // 随伴の 0 初期化は元の文を持たない合成文
      for (const st of stmts) {
        const active = (st.s === 'def' && st.k !== 'const' && F.vals[st.id].type === 'float') || st.s === 'var';
        if (!active) continue;
        if (zero < 0) zero = konst(out, 0);
        const nm = F.vals[st.id].name;
        const a = newVal('float', 'var', nm ? '∂' + nm : null);
        out.push({ s: 'var', id: a, init: zero, line: 0 });
        env.am.set(st.id, a);
      }
      for (let i = stmts.length - 1; i >= 0; i--) reverseStmt(stmts[i], env, out);
    }

    function reverseStmt(st, env, out) {
      const P = env.P, Aof = env.A;
      const line = st.line || 0;
      curLine = line;
      const act = id => Aof(id) !== undefined;
      const give = (id, val) => { const a = Aof(id); if (a !== undefined) out.push({ s: 'acc', id: a, val, line }); };
      const bin = (f, a, b) => emit(out, { k: 'bin', f, a, b }, 'float');
      const un = (f, a) => emit(out, { k: 'un', f, a }, 'float');
      const cmp = (f, a, b) => emit(out, { k: 'cmp', f, a, b }, 'bool');
      const sel = (c, a, b) => emit(out, { k: 'sel', c, a, b }, 'float');
      const call2 = (f, a, b) => emit(out, { k: 'call2', f, a, b }, 'float');
      // 偏導関数が非有限になり得る演算は、流れてくる随伴が 0 のとき（＝条件式で選ばれなかった枝）0 を配る。
      // これが無いと `len > 0 ? x / len : 0` のような自然な書き方が後退でだけ 0·∞ = NaN になる。
      const live = d => cmp('!=', d, konst(out, 0));
      const guard = (d, val) => sel(live(d), val, konst(out, 0));

      switch (st.s) {
        case 'var': give(st.init, Aof(st.id)); return;
        case 'acc': give(st.val, Aof(st.id)); return;
        case 'store': {
          const aa = adjArr(st.arr, withC);
          if (!aa || !act(st.val)) return;
          const t = emit(out, { k: 'load', arr: aa, idx: P(st.idx) }, 'float');
          give(st.val, t);
          return;
        }
        case 'for': {
          const child = makeEnv(env);
          const iv = newVal('int', 'iv', F.vals[st.iv].name, F.vals[st.iv].range);
          child.pm.set(st.iv, iv);
          const body = [];
          adjBlock(st.body, child, body);
          out.push({ s: 'for', iv, lo: P(st.lo), hi: P(st.hi), body, rev: true, line });
          return;
        }
      }
      // def
      const dv = Aof(st.id);
      if (dv === undefined) return;
      const v = () => P(st.id);
      switch (st.k) {
        case 'load': {
          const aa = adjArr(st.arr, withC);
          if (aa) out.push({ s: 'store', arr: aa, idx: P(st.idx), val: dv, mode: 'add', line });
          return;
        }
        case 'bin': {
          const a = st.a, b = st.b;
          switch (st.f) {
            case '+': give(a, dv); give(b, dv); return;
            case '-': give(a, dv); if (act(b)) give(b, un('neg', dv)); return;
            case '*':
              if (act(a)) give(a, bin('*', dv, P(b)));
              if (act(b)) give(b, bin('*', dv, P(a)));
              return;
            case '/': {
              if (!act(a) && !act(b)) return;
              const q = guard(dv, bin('/', dv, P(b)));
              give(a, q);
              if (act(b)) give(b, guard(dv, un('neg', bin('*', q, v()))));
              return;
            }
            case '%': // a mod b = a − trunc(a/b)·b  →  ∂/∂a = 1, ∂/∂b = −trunc(a/b) = −(a − v)/b
              give(a, dv);
              if (act(b)) give(b, guard(dv, un('neg', bin('*', dv, bin('/', bin('-', P(a), v()), P(b))))));
              return;
          }
          return;
        }
        case 'un': {
          const a = st.a;
          if (!act(a)) return;
          switch (st.f) {
            case 'neg': give(a, un('neg', dv)); return;
            case 'copy': give(a, dv); return;
            case 'sin': give(a, bin('*', dv, un('cos', P(a)))); return;
            case 'cos': give(a, un('neg', bin('*', dv, un('sin', P(a))))); return;
            case 'tanh': { const y = v(); give(a, bin('*', dv, bin('-', konst(out, 1), bin('*', y, y)))); return; }
            case 'exp': give(a, bin('*', dv, v())); return;
            case 'log': give(a, guard(dv, bin('/', dv, P(a)))); return;
            case 'sqrt': {
              const y = v();
              const d = bin('/', bin('*', dv, konst(out, 0.5)), y);
              give(a, sel(cmp('>', y, konst(out, 0)), d, konst(out, 0)));
              return;
            }
            case 'abs': give(a, sel(cmp('>=', P(a), konst(out, 0)), dv, un('neg', dv))); return;
            case 'sigmoid': { const y = v(); give(a, bin('*', dv, bin('*', y, bin('-', konst(out, 1), y)))); return; }
            case 'softplus': give(a, bin('*', dv, un('sigmoid', P(a)))); return;
            case 'floor': case 'tofloat': case 'toint': return;
          }
          return;
        }
        case 'call2': {
          const a = st.a, b = st.b;
          switch (st.f) {
            case 'min': case 'max': {
              const c = cmp(st.f === 'min' ? '<=' : '>=', P(a), P(b));
              const z = konst(out, 0);
              if (act(a)) give(a, sel(c, dv, z));
              if (act(b)) give(b, sel(c, z, dv));
              return;
            }
            case 'pow': {
              // b = 0 なら pow(a, 0) ≡ 1 なので ∂a = 0（式のままだと a = 0 で 0·∞ = NaN になる）
              if (act(a)) {
                const d = bin('*', dv, bin('*', P(b), call2('pow', P(a), bin('-', P(b), konst(out, 1)))));
                give(a, guard(dv, sel(cmp('!=', P(b), konst(out, 0)), d, konst(out, 0))));
              }
              if (act(b)) {
                const d = bin('*', dv, bin('*', v(), un('log', P(a))));
                give(b, guard(dv, sel(cmp('>', P(a), konst(out, 0)), d, konst(out, 0))));
              }
              return;
            }
            case 'atan2': { // v = atan2(a=y, b=x)
              if (!act(a) && !act(b)) return;
              const r2 = bin('+', bin('*', P(a), P(a)), bin('*', P(b), P(b)));
              const q = bin('/', dv, r2);
              const ok = cmp('>', r2, konst(out, 0));
              const z = konst(out, 0);
              if (act(a)) give(a, sel(ok, bin('*', q, P(b)), z));
              if (act(b)) give(b, sel(ok, un('neg', bin('*', q, P(a))), z));
              return;
            }
            case 'hypot': {
              if (!act(a) && !act(b)) return;
              const y = v();
              const q = bin('/', dv, y);
              const ok = cmp('>', y, konst(out, 0));
              const z = konst(out, 0);
              if (act(a)) give(a, sel(ok, bin('*', q, P(a)), z));
              if (act(b)) give(b, sel(ok, bin('*', q, P(b)), z));
              return;
            }
          }
          return;
        }
        case 'sel': {
          const z = konst(out, 0);
          if (act(st.a)) give(st.a, sel(P(st.c), dv, z));
          if (act(st.b)) give(st.b, sel(P(st.c), z, dv));
          return;
        }
      }
    }

    adjBlock(F.body, makeEnv(null), A.body);
    AC.ir.optimize(A);
    return A;
  }

  /** 世界への随伴（定数空間 C についても微分した随伴プログラム）。必要になった時に 1 度だけ作る */
  function worldAdjoint(program) {
    if (!program._world) {
      const funcs = { step: differentiate(program.funcs.step, { consts: true }), loss: differentiate(program.funcs.loss, { consts: true }) };
      program._world = { funcs, jit: AC.jit ? { step: AC.jit(funcs.step), loss: AC.jit(funcs.loss) } : null };
    }
    return program._world;
  }

  AC.differentiate = differentiate;
  AC.worldAdjoint = worldAdjoint;
  AC.adjSpaceOf = ADJ_SPACE;
  if (typeof module !== 'undefined' && module.exports) module.exports = AC;
})(typeof globalThis !== 'undefined' ? globalThis : this);
