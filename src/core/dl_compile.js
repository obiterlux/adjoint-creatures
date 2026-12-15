/* ∂L 言語 — 意味解析と IR 化
 *
 * IR は「構造化 SSA」。各関数は文のリストで、文は次のいずれか:
 *   {s:'def', id, k:..., ...}          純粋なスカラ定義 (k: const/load/bin/un/cmp/bool/sel/call2)
 *   {s:'var', id, init}                累積用スカラ (float)。更新は acc のみ
 *   {s:'acc', id, val}                 id += val
 *   {s:'store', arr, idx, val, mode}   配列書き込み (mode: 'set' | 'add')
 *   {s:'for', iv, lo, hi, body, rev?}  for iv in lo..hi
 * どの文も line（その文の元になった ∂L ソースの 1 始まりの行番号。対応する行が無い合成文は 0）を持つ。
 * 最適化パスは文オブジェクトを使い回すので line はそのまま残る。新しく文を作る箇所（promote）は元の文の line を写す。
 * promote が和に畳んだ文は also（文にならずに溶けた累積の行の配列）を持つことがある。実行系は line も also も読まない。
 *
 * 自動微分が「テープなし・再計算だけ」で正しくなるよう、次の規律を静的に検査する:
 *   (1) 配列は単相: 全ての書き込みが全ての読み出しより前。同じ文(ループ)内での読み書き混在は不可
 *   (2) '=' の書き込みは単射（各要素に高々 1 回）であると構文から分かる形だけ。他は '+='
 *   (3) var は += のみ。読んだ後は更新不可
 *   (4) 添字は区間解析で配列境界内にあると証明できること（JIT は境界検査を出さない）
 */
(function (g) {
  'use strict';
  const AC = g.AC || (g.AC = {});
  const DLError = AC.DLError;

  const UNARY = new Set(['sin', 'cos', 'tanh', 'exp', 'log', 'sqrt', 'abs', 'sigmoid', 'softplus', 'floor']);
  const BINARY = new Set(['min', 'max', 'pow', 'atan2', 'hypot']);
  const INF = Infinity;

  const INT_MAX = Number.MAX_SAFE_INTEGER; // 2^53 − 1: これを超え得る int は認めない（＝ int は常に有限で正確な整数）
  const I32 = () => [-2147483648, 2147483647];
  const CONST_FN = {
    __proto__: null,
    sqrt: Math.sqrt, floor: Math.floor, exp: Math.exp, log: Math.log, abs: Math.abs,
    sin: Math.sin, cos: Math.cos, tanh: Math.tanh, min: Math.min, max: Math.max, pow: Math.pow,
  };

  function constEval(e, dims) {
    switch (e.k) {
      case 'num': return e.v;
      case 'ref':
        if (e.idx || e.prime) throw new DLError('定数式に配列は使えません', e.pos);
        if (e.name === 'pi') return Math.PI;
        if (Object.prototype.hasOwnProperty.call(dims, e.name)) return dims[e.name];
        throw new DLError(`定数式の中の '${e.name}' は dim ではありません`, e.pos);
      case 'un': {
        if (e.op !== '-') throw new DLError('定数式に ! は使えません', e.pos);
        return -constEval(e.a, dims);
      }
      case 'bin': {
        const a = constEval(e.a, dims), b = constEval(e.b, dims);
        switch (e.op) {
          case '+': return a + b; case '-': return a - b; case '*': return a * b;
          case '/': return a / b; case '%': return a % b;
        }
        throw new DLError(`定数式に '${e.op}' は使えません`, e.pos);
      }
      case 'call': {
        const f = CONST_FN[e.name];
        if (!f) throw new DLError(`定数式で関数 '${e.name}' は使えません`, e.pos);
        const need = e.name === 'min' || e.name === 'max' || e.name === 'pow' ? 2 : 1;
        if (e.args.length !== need) throw new DLError(`${e.name}() の引数は ${need} 個です`, e.pos);
        return f(...e.args.map(a => constEval(a, dims)));
      }
    }
    throw new DLError('定数式として評価できません', e.pos);
  }

  // ---- 区間演算（int の値域） ----
  const m0 = (x, y) => (x === 0 || y === 0 ? 0 : x * y);
  const R = {
    add: (a, b) => [a[0] + b[0], a[1] + b[1]],
    sub: (a, b) => [a[0] - b[1], a[1] - b[0]],
    mul: (a, b) => { const c = [m0(a[0], b[0]), m0(a[0], b[1]), m0(a[1], b[0]), m0(a[1], b[1])]; return [Math.min(...c), Math.max(...c)]; },
    // int の % は全域関数（除数 0 のとき 0）。符号は被除数に従う
    mod: (a, b) => { const m = Math.max(Math.abs(b[0]), Math.abs(b[1])) - 1; if (!(m >= 0)) return [0, 0]; return a[0] >= 0 ? [0, Math.min(m, a[1])] : a[1] <= 0 ? [Math.max(-m, a[0]), 0] : [-m, m]; },
    neg: a => [-a[1], -a[0]],
    abs: a => (a[0] >= 0 ? a : a[1] <= 0 ? [-a[1], -a[0]] : [0, Math.max(-a[0], a[1])]),
    min: (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1])],
    max: (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1])],
    hull: (a, b) => [Math.min(a[0], b[0]), Math.max(a[1], b[1])],
  };
  const ANY = () => [-INF, INF];

  /** 文のオペランド（値 id）が入っているフィールド名 */
  function operandFields(st) {
    switch (st.s) {
      case 'def':
        switch (st.k) {
          case 'const': return [];
          case 'load': return ['idx'];
          case 'un': return ['a'];
          case 'bool': return st.f === 'not' ? ['a'] : ['a', 'b'];
          case 'sel': return ['c', 'a', 'b'];
          default: return ['a', 'b']; // bin, cmp, call2
        }
      case 'var': return ['init'];
      case 'acc': return ['val'];
      case 'store': return ['idx', 'val'];
      case 'for': return ['lo', 'hi'];
    }
    return [];
  }

  /** 死んだ定義を消す。store を根として到達可能な文だけ残す。 */
  function dce(F) {
    const defOf = new Map(), accs = new Map(), parentFor = new Map(), stores = [];
    (function walk(stmts, pf) {
      for (const st of stmts) {
        parentFor.set(st, pf);
        if (st.s === 'def' || st.s === 'var') defOf.set(st.id, st);
        else if (st.s === 'acc') { if (!accs.has(st.id)) accs.set(st.id, []); accs.get(st.id).push(st); }
        else if (st.s === 'store') stores.push(st);
        else if (st.s === 'for') walk(st.body, st);
      }
    })(F.body, null);
    const live = new Set(), work = [];
    const mark = st => { if (st && !live.has(st)) { live.add(st); work.push(st); } };
    stores.forEach(mark);
    while (work.length) {
      const st = work.pop();
      for (const f of operandFields(st)) mark(defOf.get(st[f]));
      if (st.s === 'var') for (const a of accs.get(st.id) || []) mark(a);
      if (st.s === 'acc') mark(defOf.get(st.id));
      mark(parentFor.get(st));
    }
    const sweep = stmts => stmts.filter(st => live.has(st)).map(st => { if (st.s === 'for') st.body = sweep(st.body); return st; });
    F.body = sweep(F.body);
    return F;
  }

  /** 共通部分式の除去（スコープ付き値番号付け）。配列が単相なので load も純粋として扱える。 */
  function cse(F) {
    const rename = new Map();
    const res = id => { while (rename.has(id)) id = rename.get(id); return id; };
    const keyOf = st => {
      switch (st.k) {
        case 'const': return 'c|' + (Object.is(st.v, -0) ? '-0' : String(st.v)) + '|' + F.vals[st.id].type;
        case 'load': return 'l|' + st.arr.space + '|' + st.arr.off + '|' + st.idx;
        case 'bin': return (st.f === '+' || st.f === '*') && st.a > st.b ? `b|${st.f}|${st.b}|${st.a}` : `b|${st.f}|${st.a}|${st.b}`;
        case 'un': return `u|${st.f}|${st.a}`;
        case 'cmp': return `p|${st.f}|${st.a}|${st.b}`;
        case 'bool': return `o|${st.f}|${st.a}|${st.b}`;
        case 'sel': return `s|${st.c}|${st.a}|${st.b}`;
        case 'call2': return `k|${st.f}|${st.a}|${st.b}`;
      }
      return 'x|' + st.id;
    };
    const walk = (stmts, scope) => {
      const out = [];
      for (const st of stmts) {
        for (const f of operandFields(st)) st[f] = res(st[f]);
        if (st.s === 'def') {
          const key = keyOf(st);
          let found;
          for (let sc = scope; sc; sc = sc.parent) { if (sc.map.has(key)) { found = sc.map.get(key); break; } }
          if (found !== undefined) {
            rename.set(st.id, found);
            if (!F.vals[found].name && F.vals[st.id].name) F.vals[found].name = F.vals[st.id].name;
            continue;
          }
          scope.map.set(key, st.id);
        } else if (st.s === 'for') st.body = walk(st.body, { map: new Map(), parent: scope });
        out.push(st);
      }
      return out;
    };
    F.body = walk(F.body, { map: new Map(), parent: null });
    return F;
  }

  /** 累積が宣言と同じブロック内だけで済む var を SSA の和へ昇格する（随伴コードの大半はこれで素直な式になる） */
  function promote(F) {
    const info = new Map(), constOf = new Map();
    (function scan(stmts) {
      for (const st of stmts) {
        if (st.s === 'def' && st.k === 'const') constOf.set(st.id, st.v);
        else if (st.s === 'var') info.set(st.id, { block: stmts, n: 0, ok: true });
        else if (st.s === 'acc') { const e = info.get(st.id); if (e) { if (e.block !== stmts) e.ok = false; else e.n++; } }
        else if (st.s === 'for') scan(st.body);
      }
    })(F.body);
    const newDef = (out, node, name) => { F.vals.push({ type: 'float', kind: 'def', name: name || null, range: null }); node.s = 'def'; node.id = F.vals.length - 1; out.push(node); return node.id; };
    const rewrite = stmts => {
      const out = [];
      for (const st of stmts) {
        if (st.s === 'var' && info.get(st.id).ok) {
          const e = info.get(st.id);
          e.cur = st.init; e.zero = constOf.get(st.init) === 0; e.seen = 0;
          F.vals[st.id].kind = 'def';
          if (e.n === 0) out.push({ s: 'def', id: st.id, k: 'un', f: 'copy', a: st.init, line: st.line || 0 });
          continue;
        }
        if (st.s === 'acc' && info.has(st.id) && info.get(st.id).ok) {
          const e = info.get(st.id);
          if (e.zero) { e.cur = st.val; e.zero = false; e.first = st.line || 0; } // 0 への最初の累積は文にならず、値そのものになる
          else {
            const node = { k: 'bin', f: '+', a: e.cur, b: st.val, line: st.line || 0 };
            // 文にならなかった最初の累積の行を、和の最初の文へ also として残す（印字の lines に出る）
            if (e.first && e.first !== node.line) node.also = [e.first];
            e.first = 0;
            e.cur = newDef(out, node);
          }
          if (++e.seen === e.n) out.push({ s: 'def', id: st.id, k: 'un', f: 'copy', a: e.cur, line: st.line || 0 });
          continue;
        }
        if (st.s === 'for') st.body = rewrite(st.body);
        out.push(st);
      }
      return out;
    };
    F.body = rewrite(F.body);
    return F;
  }

  /** copy 定義を使用箇所へ伝播して消す */
  function copyprop(F) {
    const rename = new Map();
    (function scan(stmts) {
      for (const st of stmts) {
        if (st.s === 'def' && st.k === 'un' && st.f === 'copy') rename.set(st.id, st.a);
        else if (st.s === 'for') scan(st.body);
      }
    })(F.body);
    if (!rename.size) return F;
    const res = id => { while (rename.has(id)) id = rename.get(id); return id; };
    for (const [id, src] of rename) { const r = res(src); if (!F.vals[r].name && F.vals[id].name && F.vals[r].kind === 'def') F.vals[r].name = F.vals[id].name; }
    const walk = stmts => stmts.filter(st => !(st.s === 'def' && st.k === 'un' && st.f === 'copy')).map(st => {
      for (const f of operandFields(st)) st[f] = res(st[f]);
      if (st.s === 'for') st.body = walk(st.body);
      return st;
    });
    F.body = walk(F.body);
    return F;
  }

  function optimize(F) { cse(F); promote(F); copyprop(F); cse(F); dce(F); return F; }

  function countStmts(stmts) {
    let n = 0;
    for (const st of stmts) { if (st.s === 'for') n += 1 + countStmts(st.body); else if (!(st.s === 'def' && st.k === 'const')) n++; }
    return n;
  }

  function compile(src, opts) {
    try { return compileInner(src, opts); }
    catch (e) {
      if (e instanceof RangeError) throw new DLError('式や入れ子が深すぎる、またはプログラムが大きすぎます', { line: 1, col: 1 });
      throw e;
    }
  }

  function compileInner(src, opts) {
    opts = opts || {};
    const ast = AC.parse(src);
    const hostDims = opts.dims || {};
    const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    const cnum = (e, dimsNow) => {
      const v = constEval(e, dimsNow);
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new DLError('定数式の値が有限の数になりません', e.pos);
      return v;
    };

    // ---- dim ----
    const dims = Object.create(null), dimInfo = [];
    for (const d of ast.dims) {
      if (has(dims, d.name) || d.name === 'pi' || d.name === 'time') throw new DLError(`dim '${d.name}' が重複しています`, d.pos);
      let v;
      if (has(hostDims, d.name)) v = hostDims[d.name];
      else if (d.expr) v = cnum(d.expr, dims);
      else throw new DLError(`dim '${d.name}' の値がホストから与えられていません`, d.pos);
      if (!Number.isInteger(v) || v < 0) throw new DLError(`dim '${d.name}' は 0 以上の整数である必要があります（値 ${v}）`, d.pos);
      if (v > 2147483647) throw new DLError(`dim '${d.name}' が大きすぎます（値 ${v}）。dim は 32 ビット整数（2147483647 以下）にしてください`, d.pos);
      v = v + 0; // -0（0 * -1 など）を +0 へ
      dims[d.name] = v;
      dimInfo.push({ name: d.name, value: v, hasDefault: !!d.expr, fromHost: has(hostDims, d.name) });
    }

    // ---- 配列宣言とメモリ配置 ----
    const arrays = Object.create(null), arrayList = [];
    const size = { S: 0, P: 0, C: 0, K: 0, W: 0, O: 1 };
    const addArray = a => { arrays[a.name] = a; arrayList.push(a); return a; };
    addArray({ name: 'time', kind: 'const', type: 'float', space: 'C', off: 0, size: 1, shape: [], builtin: true, init: null, range: null, label: null });
    size.C = 1;
    addArray({ name: 'loss', kind: 'out', type: 'float', space: 'O', off: 0, size: 1, shape: [], builtin: true, init: null, range: null, label: null });
    for (const d of ast.decls) {
      if (has(arrays, d.name) || has(dims, d.name) || d.name === 'pi') throw new DLError(`'${d.name}' は既に宣言されています`, d.pos);
      const shape = d.shape.map(e => {
        const v = cnum(e, dims);
        if (!Number.isInteger(v) || v < 0) throw new DLError(`配列 '${d.name}' の大きさは 0 以上の整数である必要があります（値 ${v}）`, e.pos);
        return v;
      });
      if (d.type === 'int' && d.kind !== 'const') throw new DLError(`int 型にできるのは const だけです（'${d.name}'）`, d.pos);
      // meter = 試行の開始時に必ず 0 へ戻る state（時間積分や最大値などの「計器」）
      const kind = d.kind === 'meter' ? 'state' : d.kind;
      const space = kind === 'state' ? 'S' : kind === 'param' ? 'P' : kind === 'temp' ? 'W' : d.type === 'int' ? 'K' : 'C';
      const n = shape.length === 0 ? 1 : shape.reduce((a, b) => a * b, 1);
      if (!(size[space] + n <= 4194304)) throw new DLError(`配列 '${d.name}' が大きすぎます（1 つの記憶域の合計は 4,194,304 要素まで）`, d.pos);
      const a = { name: d.name, kind, meter: d.kind === 'meter', type: d.type, space, off: size[space], size: n, shape, init: null, range: null, intRange: null, label: d.label, pos: d.pos };
      if (d.intRange) {
        if (d.type !== 'int') throw new DLError(`'in lo..hi' を書けるのは int の const だけです（float をスライダーにする範囲は range lo..hi）`, d.pos);
        const lo = cnum(d.intRange[0], dims), hi = cnum(d.intRange[1], dims);
        if (!Number.isInteger(lo) || !Number.isInteger(hi)) throw new DLError(`'in lo..hi' の両端は整数である必要があります`, d.pos);
        if (lo < -2147483648 || hi > 2147483648) throw new DLError(`'in ${lo}..${hi}' が 32 ビット整数の範囲を超えています（int 定数は 32 ビット。lo は -2147483648 以上、hi は 2147483648 以下にしてください）`, d.pos);
        if (n > 0 && !(lo < hi)) throw new DLError(`'in ${lo}..${hi}' は空の値域です（lo < hi が必要）`, d.pos);
        a.intRange = [lo, hi - 1];
      }
      if (d.init) {
        if (kind === 'temp' || kind === 'state') throw new DLError(`${d.kind} '${d.name}' に初期値は書けません（state の初期値はホストが与え、meter と temp は 0 から始まる）`, d.pos);
        if (d.init.mode === 'randn' && kind !== 'param') throw new DLError(`'~'（乱数初期化）は param だけに使えます`, d.pos);
        a.init = { mode: d.init.mode, value: cnum(d.init.expr, dims) };
        if (d.type === 'int') {
          if (!Number.isInteger(a.init.value) || Math.abs(a.init.value) > 2147483647) throw new DLError(`int 定数 '${d.name}' の初期値は 32 ビット整数である必要があります（値 ${a.init.value}）`, d.pos);
          if (a.intRange && (a.init.value < a.intRange[0] || a.init.value > a.intRange[1])) throw new DLError(`int 定数 '${d.name}' の初期値 ${a.init.value} が宣言した値域の外です`, d.pos);
        }
      }
      if (d.range) {
        if (kind !== 'const') throw new DLError(`range を書けるのは const だけです（${d.kind} '${d.name}'）`, d.pos);
        a.range = [cnum(d.range[0], dims), cnum(d.range[1], dims)];
        if (!(a.range[0] < a.range[1])) throw new DLError(`range の下限は上限より小さい必要があります`, d.pos);
      }
      size[space] += n;
      addArray(a);
    }

    const refCache = new Map();
    const arrRef = (a, space) => {
      const key = a.name + '|' + space;
      if (!refCache.has(key)) refCache.set(key, { space, off: a.off, size: a.size, name: space === 'SN' ? a.name + "'" : a.name });
      return refCache.get(key);
    };

    // ---- ブロックの IR 化 ----
    function lowerFunc(block, fname) {
      const F = { name: fname, vals: [], body: [] };
      const consts = new Map();
      const newVal = (type, kind, name, range) => { F.vals.push({ type, kind, name: name || null, range: range || null }); return F.vals.length - 1; };
      const top = { stmts: F.body, cur: 0, parent: null, names: new Map(), loops: [], dead: false };
      const track = new Map();
      const T = id => F.vals[id].type;
      const RG = id => F.vals[id].range || ANY();
      const fail = (msg, pos) => { throw new DLError(msg, pos); };
      let curLine = 0; // いま下ろしている ∂L の文の行（1 始まり）。発行する IR 文へ刻む（source map）
      let curPos = null; // その文の位置。式の位置が渡らなかった時のエラー位置の保険

      const emit = (blk, node, type, range, pos) => {
        if (type === 'int') {
          range = range || I32();
          if (!(Math.abs(range[0]) <= INT_MAX && Math.abs(range[1]) <= INT_MAX)) fail(`整数の値域が大きくなりすぎます（±2^53 を超え得る）。clamp(…) で範囲を絞ってから計算してください`, pos || curPos || { line: 1, col: 1 });
        }
        const id = newVal(type, 'def', null, type === 'int' ? range : null);
        node.s = 'def'; node.id = id; node.line = curLine;
        blk.stmts.push(node);
        return id;
      };
      const constant = (blk, v, type, pos) => {
        if (type === 'int' && v === 0) v = 0; // int に -0 を作らない（-0、0 * -1、-3 % 3 の畳み込み）
        const id = emit(blk, { k: 'const', v }, type, type === 'int' ? [v, v] : null, pos);
        consts.set(id, v);
        return id;
      };
      const isNum = id => T(id) === 'int' || T(id) === 'float';

      function arith(blk, op, a, b, pos) {
        if (!isNum(a) || !isNum(b)) fail(`'${op}' の両辺は数値である必要があります`, pos);
        const bothInt = T(a) === 'int' && T(b) === 'int';
        const type = bothInt && op !== '/' ? 'int' : 'float';
        if (consts.has(a) && consts.has(b)) {
          const x = consts.get(a), y = consts.get(b);
          const v = op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : op === '/' ? x / y : (type === 'int' && y === 0 ? 0 : x % y);
          if (type === 'int' && !Number.isSafeInteger(v)) fail(`整数の定数演算の結果が大きすぎます`, pos);
          return constant(blk, v, type, pos);
        }
        let range = null;
        const node = { k: 'bin', f: op, a, b, int: type === 'int' };
        if (type === 'int') {
          const ra = RG(a), rb = RG(b);
          range = op === '+' ? R.add(ra, rb) : op === '-' ? R.sub(ra, rb) : op === '*' ? R.mul(ra, rb) : R.mod(ra, rb);
          // int に -0 を作らない: 値域から -0 になり得る文にだけ z 印を付け、実行系が + 0 で +0 へ直す。
          //   a * b は「片方が 0、もう片方が負」、a % b は「a が負で割り切れる」時に -0 になる（添字の計算のような非負どうしには付かない）
          const has0 = r => r[0] <= 0 && r[1] >= 0;
          if (op === '*' ? (has0(ra) && rb[0] < 0) || (has0(rb) && ra[0] < 0) : op === '%' && ra[0] < 0) node.z = true;
        }
        return emit(blk, node, type, range, pos);
      }
      function negate(blk, a, pos) {
        if (!isNum(a)) fail(`'-' は数値にだけ使えます`, pos);
        if (consts.has(a)) return constant(blk, -consts.get(a), T(a), pos);
        if (T(a) === 'int') {
          // int の -a は a = 0 で -0 になる。0 になり得る時は z 印を付け、実行系が 0 - a で計算する
          const ra = RG(a);
          const node = { k: 'un', f: 'neg', a };
          if (ra[0] <= 0 && ra[1] >= 0) node.z = true;
          return emit(blk, node, 'int', R.neg(ra), pos);
        }
        return emit(blk, { k: 'un', f: 'neg', a }, 'float', null, pos);
      }

      const lookup = (name, blk) => { for (let b = blk; b; b = b.parent) { const e = b.names.get(name); if (e) return e; } return null; };
      function declareName(name, entry, blk, pos) {
        if (lookup(name, blk)) fail(`'${name}' は既にこのスコープで使われています（同名の再定義は禁止）`, pos);
        if (has(arrays, name) || has(dims, name) || name === 'pi') fail(`'${name}' は配列・dim・定数の名前として既に使われています`, pos);
        blk.names.set(name, entry);
      }

      const tracker = key => {
        if (!track.has(key)) track.set(key, { read: false, mode: null, lastWriteTop: -1, setCount: 0, constIdx: new Set(), written: false });
        return track.get(key);
      };
      function noteArrRead(key, pos, isTemp) {
        const tr = tracker(key);
        if (isTemp && !tr.written) fail(`temp '${key}' を、このブロックで書く前に読んでいます。temp は 1 ステップ（1 ブロック）の中だけで有効です${fname === 'loss' ? '。loss で使う値は step の中で state か meter に写してください' : ''}`, pos);
        if (tr.lastWriteTop === top.cur) fail(`配列 '${key}' を、書き込んでいるのと同じ文（ループ）の中で読んでいます。書き終えてから別の文で読んでください`, pos);
        tr.read = true;
      }
      function noteArrWrite(key, mode, comps, flat, blk, pos) {
        const tr = tracker(key);
        if (tr.read) fail(`配列 '${key}' に、読み出した後で書き込んでいます。配列は「全て書いてから読む」単相でなければ自動微分できません`, pos);
        if (tr.mode && tr.mode !== mode) fail(`配列 '${key}' への書き込みに '=' と '+=' が混在しています。どちらかに統一してください`, pos);
        tr.mode = mode; tr.lastWriteTop = top.cur; tr.written = true;
        if (mode === 'set' && !blk.dead) {
          // 単射性: 添字の各成分は「囲むループ変数（全て・重複なし）」か「定数」。
          // 同じ配列への複数の '=' 文は、どこかの定数成分が互いに違う（＝書く要素が重ならない）場合だけ許す。
          const ivs = blk.loops.map(l => l.id);
          const parts = comps.length ? comps : [flat];
          const sig = parts.map(c => (ivs.includes(c) ? 'iv' : consts.has(c) ? 'c' + consts.get(c) : null));
          const usedIv = parts.filter(c => ivs.includes(c));
          const ok = !sig.includes(null) && usedIv.length === ivs.length && new Set(usedIv).size === ivs.length;
          if (!ok) fail(`'=' で書けるのは、添字が「囲んでいる全てのループ変数（各 1 回）」と定数だけでできている場合です（例: for i in 0..N { a[i] = … } や q[i, 0] = …）。各要素への書き込みが 1 回だと保証できないときは '+=' を使ってください`, pos);
          for (const prev of tr.sigs || []) {
            const disjoint = prev.length === sig.length && prev.some((v, k) => v !== 'iv' && sig[k] !== 'iv' && v !== sig[k]);
            if (!disjoint) fail(`配列 '${key}' への '=' が、別の '=' 文と同じ要素に書き得ます。重ならないと分かる形（定数添字が違う）にするか、'+=' を使ってください`, pos);
          }
          (tr.sigs || (tr.sigs = [])).push(sig);
          tr.setCount++;
        }
      }
      function noteVarRead(e, name, pos) {
        if (e.lastWrite === e.blk.cur) fail(`var '${name}' を、累積している途中の同じ文（ループ）の中で読んでいます。累積が終わってから読んでください`, pos);
        e.read = true;
      }
      function noteVarWrite(e, name, pos) {
        if (e.read) fail(`var '${name}' は読まれた後に更新されています（読んだ後の += は自動微分の前提を壊すため禁止）`, pos);
        e.lastWrite = e.blk.cur;
      }

      function checkBound(id, limit, what, blk, pos) {
        if (T(id) !== 'int') fail(`${what}の添字は int である必要があります（float は int(...) で変換）`, pos);
        if (blk.dead) return;
        const r = RG(id);
        if (!(r[0] >= 0 && r[1] <= limit - 1)) {
          const show = v => (v === INF ? '+∞' : v === -INF ? '-∞' : String(v));
          fail(`${what}の添字が範囲外になり得ます: 値域 [${show(r[0])}, ${show(r[1])}] に対し有効範囲は [0, ${limit - 1}]。clamp(…) や max(i - 1, 0) のように添字側で範囲を保証するか、int 配列に 'in lo..hi' を宣言してください（条件式 ?: は両方の枝を評価するので、条件では守れません）`, pos);
        }
      }
      function lowerIndex(arr, idxAsts, blk, pos) {
        const nd = arr.shape.length;
        if (nd === 0) {
          if (idxAsts) fail(`'${arr.name}' はスカラなので添字は付けられません`, pos);
          return { flat: constant(blk, 0, 'int'), comps: [] };
        }
        if (!idxAsts) fail(`配列 '${arr.name}' には添字が必要です`, pos);
        if (idxAsts.length !== nd) fail(`配列 '${arr.name}' は ${nd} 次元ですが添字が ${idxAsts.length} 個あります`, pos);
        const comps = idxAsts.map(e => lowerExpr(e, blk));
        comps.forEach((c, k) => checkBound(c, arr.shape[k], `配列 '${arr.name}' `, blk, idxAsts[k].pos));
        if (nd === 1) return { flat: comps[0], comps };
        const cols = constant(blk, arr.shape[1], 'int');
        const flat = arith(blk, '+', arith(blk, '*', comps[0], cols, pos), comps[1], pos);
        return { flat, comps };
      }

      function lowerRef(e, blk) {
        const loc = lookup(e.name, blk);
        if (loc) {
          if (e.idx) fail(`'${e.name}' はスカラのローカル変数なので添字は付けられません`, e.pos);
          if (e.prime) fail(`' を付けられるのは state 配列だけです`, e.pos);
          if (loc.kind === 'var') noteVarRead(loc, e.name, e.pos);
          return loc.id;
        }
        if (e.name === 'pi' && !e.idx && !e.prime) return constant(blk, Math.PI, 'float');
        if (has(dims, e.name)) {
          if (e.idx || e.prime) fail(`dim '${e.name}' に添字や ' は付けられません`, e.pos);
          return constant(blk, dims[e.name], 'int', e.pos);
        }
        const arr = has(arrays, e.name) ? arrays[e.name] : null;
        if (!arr) fail(`'${e.name}' は宣言されていません`, e.pos);
        if (arr.kind === 'out') fail(`'loss' は書き込み専用です`, e.pos);
        let space = arr.space;
        if (e.prime) {
          if (arr.kind !== 'state') fail(`' を付けられるのは state 配列だけです（'${e.name}' は ${arr.kind}）`, e.pos);
          if (fname !== 'step') fail(`${e.name}' （次の時刻の値）は step ブロックの中でだけ使えます`, e.pos);
          space = 'SN';
        }
        const ix = lowerIndex(arr, e.idx, blk, e.pos);
        if (space === 'SN' || space === 'W') noteArrRead(space === 'SN' ? e.name + "'" : e.name, e.pos, space === 'W');
        return emit(blk, { k: 'load', arr: arrRef(arr, space), idx: ix.flat }, arr.type, arr.type === 'int' ? (arr.intRange || I32()) : null, e.pos);
      }

      function lowerCall(e, blk) {
        const argc = n => { if (e.args.length !== n) fail(`${e.name}() の引数は ${n} 個です`, e.pos); };
        const num = id => { if (!isNum(id)) fail(`${e.name}() の引数は数値である必要があります`, e.pos); return id; };
        const name = e.name;
        if (UNARY.has(name)) {
          argc(1);
          const a = num(lowerExpr(e.args[0], blk));
          if (name === 'abs' && T(a) === 'int') return emit(blk, { k: 'un', f: 'abs', a }, 'int', R.abs(RG(a)));
          return emit(blk, { k: 'un', f: name, a }, 'float');
        }
        if (BINARY.has(name)) {
          argc(2);
          const a = num(lowerExpr(e.args[0], blk)), b = num(lowerExpr(e.args[1], blk));
          if ((name === 'min' || name === 'max') && T(a) === 'int' && T(b) === 'int') {
            return emit(blk, { k: 'call2', f: name, a, b }, 'int', R[name](RG(a), RG(b)));
          }
          return emit(blk, { k: 'call2', f: name, a, b }, 'float');
        }
        switch (name) {
          case 'float': { argc(1); const a = num(lowerExpr(e.args[0], blk)); return T(a) === 'float' ? a : emit(blk, { k: 'un', f: 'tofloat', a }, 'float'); }
          case 'int': { argc(1); const a = num(lowerExpr(e.args[0], blk)); return T(a) === 'int' ? a : emit(blk, { k: 'un', f: 'toint', a }, 'int', [-1e9, 1e9]); } // 飽和つき floor（NaN は 0）
          case 'sq': { argc(1); const a = num(lowerExpr(e.args[0], blk)); return arith(blk, '*', a, a, e.pos); }
          case 'relu': { argc(1); const a = num(lowerExpr(e.args[0], blk)); return emit(blk, { k: 'call2', f: 'max', a, b: constant(blk, 0, 'float') }, 'float'); }
          case 'clamp': {
            argc(3);
            const x = num(lowerExpr(e.args[0], blk)), lo = num(lowerExpr(e.args[1], blk)), hi = num(lowerExpr(e.args[2], blk));
            const allInt = T(x) === 'int' && T(lo) === 'int' && T(hi) === 'int';
            const m = emit(blk, { k: 'call2', f: 'max', a: x, b: lo }, allInt ? 'int' : 'float', allInt ? R.max(RG(x), RG(lo)) : null);
            return emit(blk, { k: 'call2', f: 'min', a: m, b: hi }, allInt ? 'int' : 'float', allInt ? R.min(RG(m), RG(hi)) : null);
          }
          case 'select': {
            argc(3);
            return lowerSel(lowerExpr(e.args[0], blk), lowerExpr(e.args[1], blk), lowerExpr(e.args[2], blk), blk, e.pos);
          }
        }
        fail(`関数 '${name}' はありません（使える関数: sin cos tanh exp log sqrt abs sigmoid softplus floor min max pow atan2 hypot clamp sq relu select int float）`, e.pos);
      }
      function lowerSel(c, a, b, blk, pos) {
        if (T(c) !== 'bool') fail(`条件式 ?: の条件は比較（真偽値）である必要があります`, pos);
        if (!isNum(a) || !isNum(b)) fail(`条件式 ?: の両枝は数値である必要があります`, pos);
        const type = T(a) === 'int' && T(b) === 'int' ? 'int' : 'float';
        return emit(blk, { k: 'sel', c, a, b }, type, type === 'int' ? R.hull(RG(a), RG(b)) : null);
      }

      function lowerExpr(e, blk) {
        switch (e.k) {
          case 'num': return constant(blk, e.v, e.isFloat ? 'float' : 'int', e.pos);
          case 'ref': return lowerRef(e, blk);
          case 'call': return lowerCall(e, blk);
          case 'un': {
            const a = lowerExpr(e.a, blk);
            if (e.op === '-') return negate(blk, a, e.pos);
            if (T(a) !== 'bool') fail(`'!' は真偽値にだけ使えます`, e.pos);
            return emit(blk, { k: 'bool', f: 'not', a }, 'bool');
          }
          case 'tern': return lowerSel(lowerExpr(e.c, blk), lowerExpr(e.a, blk), lowerExpr(e.b, blk), blk, e.pos);
          case 'bin': {
            const a = lowerExpr(e.a, blk), b = lowerExpr(e.b, blk);
            const op = e.op;
            if (op === '&&' || op === '||') {
              if (T(a) !== 'bool' || T(b) !== 'bool') fail(`'${op}' の両辺は真偽値である必要があります`, e.pos);
              return emit(blk, { k: 'bool', f: op === '&&' ? 'and' : 'or', a, b }, 'bool');
            }
            if (op === '<' || op === '<=' || op === '>' || op === '>=' || op === '==' || op === '!=') {
              if (!isNum(a) || !isNum(b)) fail(`比較 '${op}' の両辺は数値である必要があります`, e.pos);
              return emit(blk, { k: 'cmp', f: op, a, b }, 'bool');
            }
            return arith(blk, op, a, b, e.pos);
          }
        }
        fail('式を解釈できません', e.pos);
      }

      function lowerStmt(st, blk) {
        const line = (st.pos && st.pos.line) || 0;
        curLine = line;
        curPos = st.pos && st.pos.line ? st.pos : null;
        if (st.k === 'let') {
          const id = lowerExpr(st.expr, blk);
          declareName(st.name, { kind: 'let', id }, blk, st.pos);
          if (!F.vals[id].name) F.vals[id].name = st.name;
          return;
        }
        if (st.k === 'var') {
          const init = lowerExpr(st.expr, blk);
          if (!isNum(init)) fail(`var の初期値は数値である必要があります`, st.pos);
          const id = newVal('float', 'var', st.name);
          blk.stmts.push({ s: 'var', id, init, line });
          declareName(st.name, { kind: 'var', id, blk, read: false, lastWrite: -1 }, blk, st.pos);
          return;
        }
        if (st.k === 'for') {
          const lo = lowerExpr(st.lo, blk), hi = lowerExpr(st.hi, blk);
          if (T(lo) !== 'int' || T(hi) !== 'int') fail(`for の範囲 lo..hi は int である必要があります`, st.pos);
          const rl = RG(lo), rh = RG(hi);
          const empty = rh[1] <= rl[0];
          const iv = newVal('int', 'iv', st.name, empty ? [rl[0], rl[0]] : [rl[0], rh[1] - 1]);
          const body = [];
          const child = { stmts: body, cur: 0, parent: blk, names: new Map(), loops: blk.loops.concat([{ name: st.name, id: iv }]), dead: blk.dead || empty };
          declareName(st.name, { kind: 'iv', id: iv }, child, st.pos);
          lowerStmts(st.body, child);
          curLine = line; // 本体の文が書き換えた行を for 文の行へ戻す
          blk.stmts.push({ s: 'for', iv, lo, hi, body, line });
          return;
        }
        // 代入
        const tg = st.target;
        const loc = lookup(tg.name, blk);
        if (loc) {
          if (tg.idx || tg.prime) fail(`'${tg.name}' はスカラのローカル変数です`, tg.pos);
          if (loc.kind !== 'var') fail(`'${tg.name}' は${loc.kind === 'let' ? ' let 変数' : 'ループ変数'}なので変更できません（累積には var を使います）`, tg.pos);
          if (st.op === '=') fail(`var '${tg.name}' は += / -= でのみ更新できます（再代入は自動微分の前提を壊すため禁止）`, tg.pos);
          let val = lowerExpr(st.expr, blk);
          if (!isNum(val)) fail(`累積する値は数値である必要があります`, st.pos);
          if (st.op === '-=') val = negate(blk, val, st.pos);
          noteVarWrite(loc, tg.name, tg.pos);
          blk.stmts.push({ s: 'acc', id: loc.id, val, line });
          return;
        }
        const arr = has(arrays, tg.name) ? arrays[tg.name] : null;
        if (!arr) fail(`'${tg.name}' は宣言されていません`, tg.pos);
        let space, key = tg.name;
        if (arr.kind === 'out') {
          if (tg.prime) fail(`loss に ' は付けられません`, tg.pos);
          if (fname !== 'loss') fail(`'loss' に書けるのは loss ブロックの中だけです`, tg.pos);
          space = 'O';
        } else if (arr.kind === 'state') {
          if (!tg.prime) fail(`state '${tg.name}' は読み取り専用です。次の時刻の値は ${tg.name}' に書いてください`, tg.pos);
          if (fname !== 'step') fail(`${tg.name}' に書けるのは step ブロックの中だけです`, tg.pos);
          space = 'SN'; key = tg.name + "'";
        } else if (arr.kind === 'temp') {
          if (tg.prime) fail(`' を付けられるのは state 配列だけです`, tg.pos);
          space = 'W';
        } else fail(`${arr.kind} '${tg.name}' には書き込めません`, tg.pos);
        let val = lowerExpr(st.expr, blk);
        if (!isNum(val)) fail(`配列に書く値は数値である必要があります`, st.pos);
        const ix = lowerIndex(arr, tg.idx, blk, tg.pos);
        if (st.op === '-=') val = negate(blk, val, st.pos);
        const mode = st.op === '=' ? 'set' : 'add';
        noteArrWrite(key, mode, ix.comps, ix.flat, blk, tg.pos);
        blk.stmts.push({ s: 'store', arr: arrRef(arr, space), idx: ix.flat, val, mode, line });
      }
      function lowerStmts(stmts, blk) {
        for (const st of stmts) { lowerStmt(st, blk); blk.cur++; }
      }

      lowerStmts(block.stmts, top);
      F.written = new Set([...track.entries()].filter(([, v]) => v.written).map(([k]) => k));
      return F;
    }

    if (!ast.blocks.step) throw new DLError('step { … } ブロックがありません', { line: 1, col: 1 });
    if (!ast.blocks.loss) throw new DLError('loss { … } ブロックがありません', { line: 1, col: 1 });
    const step = lowerFunc(ast.blocks.step, 'step');
    const loss = lowerFunc(ast.blocks.loss, 'loss');
    for (const a of arrayList) {
      if (a.kind === 'state' && !step.written.has(a.name + "'")) throw new DLError(`${a.meter ? 'meter' : 'state'} '${a.name}' の次の値 ${a.name}' が step の中で書かれていません`, a.pos);
    }
    if (!loss.written.has('loss')) throw new DLError(`loss ブロックの中で loss に値が代入されていません`, ast.blocks.loss.pos);
    optimize(step); optimize(loss);

    const program = {
      source: String(src), dims, dimInfo, arrays, arrayList, size,
      funcs: { step, loss },
      stats: {},
    };
    if (AC.differentiate) {
      program.funcs.step_adj = AC.differentiate(step);
      program.funcs.loss_adj = AC.differentiate(loss);
    }
    for (const k of Object.keys(program.funcs)) program.stats[k] = countStmts(program.funcs[k].body);
    return program;
  }

  AC.compile = compile;
  AC.ir = { operandFields, dce, cse, promote, copyprop, optimize, countStmts };
  if (typeof module !== 'undefined' && module.exports) module.exports = AC;
})(typeof globalThis !== 'undefined' ? globalThis : this);
