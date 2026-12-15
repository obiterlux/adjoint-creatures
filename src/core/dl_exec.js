/* ∂L 言語 — 2 つの実行系
 *   jit(F)        : IR を JavaScript ソースへ変換して new Function で関数化（高速・境界検査なし）
 *   interpret(F)  : IR を直接たどる参照インタプリタ（低速・境界/単一代入の動的検査つき）
 * 2 つは同じ IR から独立に実装されており、テストとアプリ内検証で結果を突き合わせる。
 */
(function (g) {
  'use strict';
  const AC = g.AC || (g.AC = {});

  const SPACES = ['S', 'SN', 'P', 'C', 'K', 'W', 'O', 'aS', 'aSN', 'aP', 'aW', 'aO', 'aC'];
  const ARGS = [];
  for (const s of SPACES) { ARGS.push(s, s + '0'); }

  // int(x): 飽和つきの floor。NaN は 0、±∞ は ±1e9。int 値が常に有限の整数であることを保証する
  // int に -0 は作らない（float へ出ると 1 / -0 = -∞ になるため）。-0 + 0 = +0 を使い、
  //   int(x)            → toint(x) + 0      （floor(-0.0) = -0）
  //   int の * と %     → (…) + 0           （コンパイラが z 印を付けた文だけ: 値域から -0 になり得る時）
  //   int の符号反転    → 0 - a             （同上）
  // JIT と参照インタプリタは同じ式を使い、ビット一致を保つ
  const toint = x => { x = Math.floor(x); return x !== x ? 0 : x > 1e9 ? 1e9 : x < -1e9 ? -1e9 : x; };
  const TOINT_SRC = 'const toint = x => { x = Math.floor(x); return x !== x ? 0 : x > 1e9 ? 1e9 : x < -1e9 ? -1e9 : x; };';

  function collectConsts(F) {
    const m = new Map();
    (function scan(stmts) {
      for (const st of stmts) {
        if (st.s === 'def' && st.k === 'const') m.set(st.id, st.v);
        else if (st.s === 'for') scan(st.body);
      }
    })(F.body);
    return m;
  }

  const lit = v => {
    if (typeof v === 'boolean') return String(v);
    if (Number.isNaN(v)) return 'NaN';
    if (v === Infinity) return 'Infinity';
    if (v === -Infinity) return '(-Infinity)';
    if (Object.is(v, -0)) return '(-0)';
    return v < 0 ? '(' + String(v) + ')' : String(v);
  };

  function jit(F) {
    const cv = collectConsts(F);
    const bases = new Map();
    const o = id => (cv.has(id) ? lit(cv.get(id)) : 'v' + id);
    const el = (arr, idx) => {
      const key = arr.space + '_' + arr.off;
      if (!bases.has(key)) bases.set(key, arr);
      return `${arr.space}[${key} + ${o(idx)}]`;
    };
    function expr(st) {
      const a = st.a !== undefined ? o(st.a) : '', b = st.b !== undefined ? o(st.b) : '';
      switch (st.k) {
        case 'load': return el(st.arr, st.idx);
        case 'bin':
          if (st.f === '%' && st.int) return st.z ? `${b} === 0 ? 0 : ${a} % ${b} + 0` : `${b} === 0 ? 0 : ${a} % ${b}`;
          return st.z ? `${a} ${st.f} ${b} + 0` : `${a} ${st.f} ${b}`;
        case 'cmp': return `${a} ${st.f === '==' ? '===' : st.f === '!=' ? '!==' : st.f} ${b}`;
        case 'bool': return st.f === 'not' ? `!${a}` : `${a} ${st.f === 'and' ? '&&' : '||'} ${b}`;
        case 'sel': return `${o(st.c)} ? ${a} : ${b}`;
        case 'un':
          switch (st.f) {
            case 'neg': return st.z ? `0 - ${a}` : `-${a}`;
            case 'sin': return `Math.sin(${a})`;
            case 'cos': return `Math.cos(${a})`;
            case 'tanh': return `Math.tanh(${a})`;
            case 'exp': return `Math.exp(${a})`;
            case 'log': return `Math.log(${a})`;
            case 'sqrt': return `Math.sqrt(${a})`;
            case 'abs': return `Math.abs(${a})`;
            case 'sigmoid': return `1 / (1 + Math.exp(-${a}))`;
            case 'softplus': return `(${a} > 0 ? ${a} : 0) + Math.log1p(Math.exp(-Math.abs(${a})))`;
            case 'floor': return `Math.floor(${a})`;
            case 'toint': return `toint(${a}) + 0`;
            case 'tofloat': case 'copy': return a;
          }
          break;
        case 'call2':
          switch (st.f) {
            case 'min': return `${a} <= ${b} ? ${a} : ${b}`;
            case 'max': return `${a} >= ${b} ? ${a} : ${b}`;
            case 'pow': return `Math.pow(${a}, ${b})`;
            case 'atan2': return `Math.atan2(${a}, ${b})`;
            case 'hypot': return `Math.sqrt(${a} * ${a} + ${b} * ${b})`;
          }
          break;
      }
      throw new Error('JIT: 未対応の命令 ' + st.k + '/' + st.f);
    }
    const lines = [];
    (function gen(stmts, ind) {
      for (const st of stmts) {
        switch (st.s) {
          case 'def': if (st.k !== 'const') lines.push(`${ind}const v${st.id} = ${expr(st)};`); break;
          case 'var': lines.push(`${ind}let v${st.id} = ${o(st.init)};`); break;
          case 'acc': lines.push(`${ind}v${st.id} += ${o(st.val)};`); break;
          case 'store': lines.push(`${ind}${el(st.arr, st.idx)} ${st.mode === 'set' ? '=' : '+='} ${o(st.val)};`); break;
          case 'for':
            if (st.rev) lines.push(`${ind}for (let v${st.iv} = ${o(st.hi)} - 1; v${st.iv} >= ${o(st.lo)}; v${st.iv}--) {`);
            else lines.push(`${ind}for (let v${st.iv} = ${o(st.lo)}; v${st.iv} < ${o(st.hi)}; v${st.iv}++) {`);
            gen(st.body, ind + '  ');
            lines.push(`${ind}}`);
            break;
        }
      }
    })(F.body, '');
    const head = [...bases.entries()].map(([key, arr]) => `const ${key} = ${arr.space}0 + ${arr.off};`);
    const source = '"use strict";\n' + TOINT_SRC + '\n' + head.join('\n') + '\n' + lines.join('\n') + '\n';
    return { fn: new Function(...ARGS, source), source, name: F.name };
  }

  /** env = { S:{buf,base}, SN:{...}, ... }。check=true で境界・単一代入を検査する。 */
  function interpret(F, env, opts) {
    const check = !opts || opts.check !== false;
    const Rg = new Array(F.vals.length);
    const setBits = new Map();
    const fail = msg => { throw new Error('[参照インタプリタ] ' + F.name + ': ' + msg); };
    function addr(arr, idx) {
      if (check && !(Number.isInteger(idx) && idx >= 0 && idx < arr.size)) fail(`配列 ${arr.name} の添字 ${idx} が範囲外（大きさ ${arr.size}）`);
      const e = env[arr.space];
      if (!e || !e.buf) fail(`記憶域 ${arr.space} が束縛されていません`);
      return e.base + arr.off + idx;
    }
    function evalDef(st) {
      const a = st.a !== undefined ? Rg[st.a] : 0, b = st.b !== undefined ? Rg[st.b] : 0;
      switch (st.k) {
        case 'const': return st.v;
        case 'load': return env[st.arr.space].buf[addr(st.arr, Rg[st.idx])];
        case 'bin':
          switch (st.f) {
            case '+': return a + b;
            case '-': return a - b;
            case '*': return st.z ? a * b + 0 : a * b;
            case '/': return a / b;
            case '%': return st.int ? (b === 0 ? 0 : st.z ? a % b + 0 : a % b) : a % b;
          }
          break;
        case 'cmp':
          switch (st.f) { case '<': return a < b; case '<=': return a <= b; case '>': return a > b; case '>=': return a >= b; case '==': return a === b; case '!=': return a !== b; }
          break;
        case 'bool': return st.f === 'not' ? !a : st.f === 'and' ? (a && b) : (a || b);
        case 'sel': return Rg[st.c] ? a : b;
        case 'un':
          switch (st.f) {
            case 'neg': return st.z ? 0 - a : -a;
            case 'sin': return Math.sin(a);
            case 'cos': return Math.cos(a);
            case 'tanh': return Math.tanh(a);
            case 'exp': return Math.exp(a);
            case 'log': return Math.log(a);
            case 'sqrt': return Math.sqrt(a);
            case 'abs': return Math.abs(a);
            case 'sigmoid': return 1 / (1 + Math.exp(-a));
            case 'softplus': return (a > 0 ? a : 0) + Math.log1p(Math.exp(-Math.abs(a)));
            case 'floor': return Math.floor(a);
            case 'toint': return toint(a) + 0;
            case 'tofloat': case 'copy': return a;
          }
          break;
        case 'call2':
          switch (st.f) {
            case 'min': return a <= b ? a : b;
            case 'max': return a >= b ? a : b;
            case 'pow': return Math.pow(a, b);
            case 'atan2': return Math.atan2(a, b);
            case 'hypot': return Math.sqrt(a * a + b * b);
          }
          break;
      }
      fail('未対応の命令 ' + st.k + '/' + st.f);
    }
    function run(stmts) {
      for (let q = 0; q < stmts.length; q++) {
        const st = stmts[q];
        switch (st.s) {
          case 'def': Rg[st.id] = evalDef(st); break;
          case 'var': Rg[st.id] = Rg[st.init]; break;
          case 'acc': Rg[st.id] += Rg[st.val]; break;
          case 'store': {
            const idx = Rg[st.idx];
            const at = addr(st.arr, idx);
            const buf = env[st.arr.space].buf;
            if (st.mode === 'set') {
              if (check) {
                const key = st.arr.space + '|' + st.arr.off;
                let bits = setBits.get(key);
                if (!bits) { bits = new Uint8Array(st.arr.size); setBits.set(key, bits); }
                if (bits[idx]) fail(`配列 ${st.arr.name}[${idx}] に '=' で 2 回書き込みました（単一代入違反）`);
                bits[idx] = 1;
              }
              buf[at] = Rg[st.val];
            } else buf[at] += Rg[st.val];
            break;
          }
          case 'for': {
            const lo = Rg[st.lo], hi = Rg[st.hi];
            if (st.rev) { for (let i = hi - 1; i >= lo; i--) { Rg[st.iv] = i; run(st.body); } }
            else { for (let i = lo; i < hi; i++) { Rg[st.iv] = i; run(st.body); } }
            break;
          }
        }
      }
    }
    run(F.body);
  }

  AC.jit = jit;
  AC.interpret = interpret;
  AC.SPACES = SPACES;
  if (typeof module !== 'undefined' && module.exports) module.exports = AC;
})(typeof globalThis !== 'undefined' ? globalThis : this);
