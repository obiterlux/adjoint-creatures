/* ∂L 言語 — IR を人が読める擬似ソースへ戻す（自動生成された随伴プログラムを見せるため）
 *
 * printLines(F) → [{ text, line, lines }]（印字 1 行ごと）。text を改行で繋ぐと print(F) と完全に一致する。
 *   line  : その行の文が生まれた ∂L ソースの行（1 始まり）。見出し・閉じ括弧・末尾の空行など文でない行と、合成文は 0。
 *           for は開きの行と閉じの '}' の両方に for 文の行が付く。
 *   lines : その行に溶け込んで印字された式（1 回しか使われない一時値）の行と、和に畳まれて文にならなかった累積の行（文の also）
 *           も合わせた、昇順・重複なしの行番号の配列（0 は含まない）。
 *           契約は text と line。lines は「1 行に複数のソース行が混ざる」随伴の式を光らせたいとき用のおまけ。
 */
(function (g) {
  'use strict';
  const AC = g.AC || (g.AC = {});

  const PREC = { sel: 1, or: 2, and: 3, cmp: 4, add: 5, mul: 6, un: 7, atom: 9 };

  function printLines(F, opts) {
    opts = opts || {};
    const fields = AC.ir.operandFields;
    const defs = new Map(), useCount = new Map(), useBlock = new Map(), defBlock = new Map();
    (function walk(stmts) {
      for (const st of stmts) {
        if (st.s === 'def' || st.s === 'var') { defs.set(st.id, st); defBlock.set(st.id, stmts); }
        for (const f of fields(st)) {
          const id = st[f];
          useCount.set(id, (useCount.get(id) || 0) + 1);
          useBlock.set(id, stmts);
        }
        if (st.s === 'for') walk(st.body);
      }
    })(F.body);

    // 名前付け: 同名が複数あれば id を添える
    const nameCount = new Map();
    for (const [id] of defs) { const n = F.vals[id].name; if (n) nameCount.set(n, (nameCount.get(n) || 0) + 1); }
    F.vals.forEach((v, id) => { if (v.kind === 'iv' && v.name) nameCount.set(v.name, (nameCount.get(v.name) || 0) + 1); });
    const nm = id => {
      const v = F.vals[id];
      if (v.name) return nameCount.get(v.name) > 1 && v.kind !== 'iv' ? `${v.name}·${id}` : v.name;
      return (v.kind === 'var' ? 'a' : 't') + id;
    };
    const inlinable = id => {
      const st = defs.get(id);
      if (!st || st.s !== 'def') return false;
      if (st.k === 'const') return true;
      if (st.k === 'load' && st.arr.size === 1 && (st.arr.space === 'C' || st.arr.space === 'K')) return true;
      if (F.vals[id].name) return false;
      return useCount.get(id) === 1 && useBlock.get(id) === defBlock.get(id);
    };
    const num = v => {
      if (typeof v === 'boolean') return String(v);
      if (Number.isInteger(v)) return String(v);
      const s = String(+v.toPrecision(10));
      return s;
    };
    const wrap = (s, p, need) => (p < need ? '(' + s + ')' : s);

    // いま印字している 1 行に溶け込んだ文の行番号。定数と、どこからでも共有されるスカラ定数の読み出しは
    // 「最初に現れた行」が付いているだけなので数えない（1 回しか使われない一時値だけが、その行の由来として正確）
    let touched = null;
    function ex(id, need) {
      if (!inlinable(id)) return nm(id);
      const st = defs.get(id);
      if (touched && st.k !== 'const' && !(st.k === 'load' && st.arr.size === 1 && (st.arr.space === 'C' || st.arr.space === 'K'))) {
        if (st.line) touched.add(st.line);
        if (st.also) for (const v of st.also) touched.add(v);
      }
      const r = exDef(st);
      return wrap(r.s, r.p, need);
    }
    function exDef(st) {
      switch (st.k) {
        case 'const': return st.v < 0 ? { s: num(st.v), p: PREC.un } : { s: num(st.v), p: PREC.atom };
        case 'load': {
          const inner = st.arr.size === 1 && defs.get(st.idx) && defs.get(st.idx).k === 'const' ? '' : '[' + ex(st.idx, 0) + ']';
          return { s: st.arr.name + inner, p: PREC.atom };
        }
        case 'bin': {
          const p = st.f === '+' || st.f === '-' ? PREC.add : PREC.mul;
          return { s: `${ex(st.a, p)} ${st.f} ${ex(st.b, p + 1)}`, p };
        }
        case 'cmp': return { s: `${ex(st.a, PREC.add)} ${st.f} ${ex(st.b, PREC.add)}`, p: PREC.cmp };
        case 'bool':
          if (st.f === 'not') return { s: '!' + ex(st.a, PREC.un), p: PREC.un };
          return st.f === 'and' ? { s: `${ex(st.a, PREC.and)} && ${ex(st.b, PREC.and + 1)}`, p: PREC.and } : { s: `${ex(st.a, PREC.or)} || ${ex(st.b, PREC.or + 1)}`, p: PREC.or };
        case 'sel': return { s: `${ex(st.c, PREC.or)} ? ${ex(st.a, PREC.or)} : ${ex(st.b, PREC.sel)}`, p: PREC.sel };
        case 'un':
          if (st.f === 'neg') return { s: '-' + ex(st.a, PREC.un), p: PREC.un };
          if (st.f === 'tofloat') return { s: `float(${ex(st.a, 0)})`, p: PREC.atom };
          if (st.f === 'copy') return { s: ex(st.a, PREC.atom), p: PREC.atom };
          if (st.f === 'toint') return { s: `int(${ex(st.a, 0)})`, p: PREC.atom };
          return { s: `${st.f}(${ex(st.a, 0)})`, p: PREC.atom };
        case 'call2': return { s: `${st.f}(${ex(st.a, 0)}, ${ex(st.b, 0)})`, p: PREC.atom };
      }
      return { s: '?', p: PREC.atom };
    }

    const out = [];
    const plain = text => { out.push({ text, line: 0, lines: [] }); };
    /** 文 st を 1 行として出す。make() が本文を作る間に、溶け込んだ文の行が touched に集まる */
    const put = (st, make) => {
      touched = new Set();
      const line = st.line || 0;
      if (line) touched.add(line);
      if (st.also) for (const v of st.also) touched.add(v);
      const text = make();
      const lines = Array.from(touched).sort((a, b) => a - b);
      touched = null;
      out.push({ text, line, lines });
      return lines;
    };
    plain(`${F.name} {`);
    const first = out.length;
    (function gen(stmts, ind) {
      for (const st of stmts) {
        switch (st.s) {
          case 'def':
            if (!inlinable(st.id)) put(st, () => `${ind}let ${nm(st.id)} = ${exDef(st).s}`);
            break;
          case 'var': put(st, () => `${ind}var ${nm(st.id)} = ${ex(st.init, 0)}`); break;
          case 'acc': put(st, () => `${ind}${nm(st.id)} += ${ex(st.val, 0)}`); break;
          case 'store': {
            const single = st.arr.size === 1 && defs.get(st.idx) && defs.get(st.idx).k === 'const';
            put(st, () => `${ind}${st.arr.name}${single ? '' : '[' + ex(st.idx, 0) + ']'} ${st.mode === 'set' ? '=' : '+='} ${ex(st.val, 0)}`);
            break;
          }
          case 'for': {
            const lines = put(st, () => `${ind}for ${nm(st.iv)} in ${ex(st.lo, PREC.add)}..${ex(st.hi, PREC.add)}${st.rev ? '  /* 逆順 */' : ''} {`);
            gen(st.body, ind + '  ');
            out.push({ text: `${ind}}`, line: st.line || 0, lines: lines.slice() });
            break;
          }
        }
      }
    })(F.body, '  ');
    if (out.length === first) plain(''); // 文が 1 つも無い関数では、print() は空行を 1 行出す
    plain('}');
    plain('');                           // print() の末尾の改行のぶん
    return out;
  }

  /** 印字。printLines の text を改行で繋いだもの（出力は従来と 1 文字も変わらない） */
  function print(F, opts) {
    const ls = printLines(F, opts);
    let s = ls[0].text;
    for (let i = 1; i < ls.length; i++) s += '\n' + ls[i].text;
    return s;
  }

  AC.print = print;
  AC.printLines = printLines;
  if (typeof module !== 'undefined' && module.exports) module.exports = AC;
})(typeof globalThis !== 'undefined' ? globalThis : this);
