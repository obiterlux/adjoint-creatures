/* ∂L (デル・エル) 言語 — 字句解析と構文解析
 * 微分可能な時間発展プログラムを書くための小さな配列言語。
 * このファイルは AST を作るだけ。意味解析・IR 化は dl_compile.js。
 */
(function (g) {
  'use strict';
  const AC = g.AC || (g.AC = {});

  class DLError extends Error {
    constructor(message, pos) {
      super(pos && pos.line ? `${pos.line}:${pos.col}: ${message}` : message);
      this.name = 'DLError';
      this.rawMessage = message;
      this.line = pos && pos.line ? pos.line : 0;
      this.col = pos && pos.col ? pos.col : 0;
    }
  }

  const KEYWORDS = new Set(['dim', 'const', 'param', 'state', 'meter', 'temp', 'step', 'loss', 'let', 'var', 'for', 'in', 'range', 'int', 'float']);
  const TWO = new Set(['+=', '-=', '<=', '>=', '==', '!=', '&&', '||', '..']);
  const ONE = '{}()[],;:=+-*/%<>?!~';

  // 空白扱い: 半角空白・タブ・改行・全角空白・BOM・NBSP・ゼロ幅空白・行/段落区切り
  const WS = new Set([32, 9, 13, 10, 0x3000, 0xFEFF, 0xA0, 0x200B, 0x2028, 0x2029].map(n => String.fromCharCode(n)));
  const isNewline = c => c === '\n' || c === '\r' || c === ' ' || c === ' ';
  const isDigit = c => c >= '0' && c <= '9';
  // 全角の記号・数字（日本語入力のまま打ちがち）。名前の文字としては読まず、半角で書くよう案内する
  const FULLWIDTH = new Map([['＋', '+'], ['－', '-'], ['＊', '*'], ['／', '/'], ['＝', '='], ['＜', '<'], ['＞', '>'], ['（', '('], ['）', ')'], ['［', '['], ['］', ']'], ['｛', '{'], ['｝', '}'], ['，', ','], ['；', ';'], ['：', ':'], ['？', '?'], ['！', '!'], ['％', '%'], ['．', '.'], ['’', "'"], ['＇', "'"], ['＂', '"'], ['“', '"'], ['”', '"'], ['、', ','], ['×', '*'], ['÷', '/']]);
  for (let d = 0; d < 10; d++) FULLWIDTH.set(String.fromCharCode(0xFF10 + d), String(d));
  const isIdStart = c => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || (c !== undefined && c.charCodeAt(0) > 127 && !WS.has(c) && !FULLWIDTH.has(c));
  const isIdPart = c => isIdStart(c) || isDigit(c);

  function lex(src) {
    const toks = [];
    const n = src.length;
    let i = 0, line = 1, col = 1;
    // 改行: LF、CR 単独、CRLF（1 行と数える）、U+2028、U+2029。行番号と // コメントの終端はこの 4 種で決まる
    const adv = k => {
      for (let j = 0; j < k; j++) {
        const ch = src[i];
        if (ch === '\n' || ch === ' ' || ch === ' ' || (ch === '\r' && src[i + 1] !== '\n')) { line++; col = 1; } else col++;
        i++;
      }
    };
    while (i < n) {
      const c = src[i];
      if (WS.has(c)) { adv(1); continue; }
      if (c === '/' && src[i + 1] === '/') { while (i < n && !isNewline(src[i])) adv(1); continue; }
      if (c === '/' && src[i + 1] === '*') {
        const p0 = { line, col };
        adv(2);
        while (i < n && !(src[i] === '*' && src[i + 1] === '/')) adv(1);
        if (i >= n) throw new DLError('コメント /* が閉じていません', p0);
        adv(2); continue;
      }
      const pos = { line, col };
      if (isDigit(c) || (c === '.' && isDigit(src[i + 1]))) {
        let j = i, isFloat = false;
        while (j < n && isDigit(src[j])) j++;
        if (src[j] === '.' && src[j + 1] !== '.') { isFloat = true; j++; while (j < n && isDigit(src[j])) j++; }
        if (src[j] === 'e' || src[j] === 'E') {
          let k = j + 1;
          if (src[k] === '+' || src[k] === '-') k++;
          if (isDigit(src[k])) { isFloat = true; j = k; while (j < n && isDigit(src[j])) j++; }
        }
        if (isIdStart(src[j])) throw new DLError(`数値の直後に識別子は書けません`, pos);
        const nv = Number(src.slice(i, j));
        if (!Number.isFinite(nv)) throw new DLError('数値が大きすぎます', pos);
        if (!isFloat && !Number.isSafeInteger(nv)) throw new DLError('整数リテラルが大きすぎます（小数点を付けて float にしてください）', pos);
        toks.push({ t: 'num', v: nv, isFloat, pos });
        adv(j - i); continue;
      }
      if (isIdStart(c)) {
        let j = i + 1;
        while (j < n && isIdPart(src[j])) j++;
        const name = src.slice(i, j);
        let prime = false;
        if (src[j] === "'") { prime = true; j++; }
        toks.push({ t: 'id', v: name, prime, pos });
        adv(j - i); continue;
      }
      if (c === '"') {
        let j = i + 1;
        while (j < n && src[j] !== '"' && !isNewline(src[j])) j++;
        if (src[j] !== '"') throw new DLError('文字列が閉じていません', pos);
        toks.push({ t: 'str', v: src.slice(i + 1, j), pos });
        adv(j + 1 - i); continue;
      }
      const two = src.substr(i, 2);
      if (TWO.has(two)) { toks.push({ t: 'p', v: two, pos }); adv(2); continue; }
      if (ONE.includes(c)) { toks.push({ t: 'p', v: c, pos }); adv(1); continue; }
      if (FULLWIDTH.has(c)) throw new DLError(`全角の '${c}' は使えません。半角の '${FULLWIDTH.get(c)}' を使ってください`, pos);
      throw new DLError(`解釈できない文字 '${c}'`, pos);
    }
    toks.push({ t: 'eof', v: '<終端>', pos: { line, col } });
    return toks;
  }

  function parse(src) {
    const toks = lex(String(src));
    let p = 0;
    const tk = () => toks[p];
    const isP = v => toks[p].t === 'p' && toks[p].v === v;
    const isKw = v => toks[p].t === 'id' && toks[p].v === v && !toks[p].prime;
    const describe = t => (t.t === 'eof' ? 'プログラムの終端' : `'${t.v}${t.prime ? "'" : ''}'`);
    const fail = (msg, t) => { throw new DLError(msg, (t || tk()).pos); };
    const eatP = v => { if (!isP(v)) fail(`'${v}' が必要ですが ${describe(tk())} があります`); return toks[p++]; };
    const tryP = v => { if (isP(v)) { p++; return true; } return false; };
    const eatKw = v => { if (!isKw(v)) fail(`'${v}' が必要ですが ${describe(tk())} があります`); return toks[p++]; };
    const eatName = what => {
      const t = tk();
      if (t.t !== 'id') fail(`${what}の名前が必要ですが ${describe(t)} があります`);
      if (t.prime) fail(`${what}の名前に ' は付けられません`);
      if (KEYWORDS.has(t.v)) fail(`'${t.v}' は予約語なので${what}の名前に使えません`);
      p++;
      return t;
    };

    // ---- 式 ----
    let depth = 0, nodes = 0;
    const enter = () => { if (++depth > 600) fail('式や入れ子が深すぎます（上限 600 段）'); if (++nodes > 200000) fail('プログラムが大きすぎます'); };
    function parseExpr() { enter(); const e = parseTernary(); depth--; return e; }
    function parseTernary() {
      const c = parseOr();
      if (isP('?')) {
        const t = toks[p++];
        const a = parseExpr();
        eatP(':');
        const b = parseExpr();
        return { k: 'tern', c, a, b, pos: t.pos };
      }
      return c;
    }
    function parseOr() {
      let a = parseAnd();
      while (isP('||')) { const t = toks[p++]; const b = parseAnd(); a = { k: 'bin', op: '||', a, b, pos: t.pos }; }
      return a;
    }
    function parseAnd() {
      let a = parseCmp();
      while (isP('&&')) { const t = toks[p++]; const b = parseCmp(); a = { k: 'bin', op: '&&', a, b, pos: t.pos }; }
      return a;
    }
    function parseCmp() {
      const a = parseAdd();
      for (const op of ['<=', '>=', '==', '!=', '<', '>']) {
        if (isP(op)) { const t = toks[p++]; const b = parseAdd(); return { k: 'bin', op, a, b, pos: t.pos }; }
      }
      return a;
    }
    function parseAdd() {
      let a = parseMul();
      while (isP('+') || isP('-')) { const t = toks[p++]; const b = parseMul(); a = { k: 'bin', op: t.v, a, b, pos: t.pos }; }
      return a;
    }
    function parseMul() {
      let a = parseUnary();
      while (isP('*') || isP('/') || isP('%')) { const t = toks[p++]; const b = parseUnary(); a = { k: 'bin', op: t.v, a, b, pos: t.pos }; }
      return a;
    }
    function parseUnary() {
      if (isP('-') || isP('!')) { const t = toks[p++]; enter(); const a = parseUnary(); depth--; return { k: 'un', op: t.v, a, pos: t.pos }; }
      return parsePrimary();
    }
    function parseIndexList() {
      const idx = [parseExpr()];
      while (tryP(',')) idx.push(parseExpr());
      return idx;
    }
    function parsePrimary() {
      const t = tk();
      if (t.t === 'num') { p++; return { k: 'num', v: t.v, isFloat: t.isFloat, pos: t.pos }; }
      if (isP('(')) { p++; const e = parseExpr(); eatP(')'); return e; }
      if (t.t === 'id') {
        if (KEYWORDS.has(t.v) && !(t.v === 'int' || t.v === 'float')) fail(`式の中に予約語 '${t.v}' は書けません`);
        p++;
        if (isP('(')) {
          if (t.prime) fail(`関数名に ' は付けられません`, t);
          p++;
          const args = [];
          if (!isP(')')) { args.push(parseExpr()); while (tryP(',')) args.push(parseExpr()); }
          eatP(')');
          return { k: 'call', name: t.v, args, pos: t.pos };
        }
        let idx = null;
        if (isP('[')) { p++; idx = parseIndexList(); eatP(']'); }
        return { k: 'ref', name: t.v, prime: !!t.prime, idx, pos: t.pos };
      }
      fail(`式が必要ですが ${describe(t)} があります`);
    }

    // ---- 文 ----
    function parseBlockBody() {
      eatP('{');
      enter();
      const stmts = [];
      while (!isP('}')) {
        if (tk().t === 'eof') fail("'}' が足りません");
        if (tryP(';')) continue;
        stmts.push(parseStmt());
      }
      eatP('}');
      depth--;
      return stmts;
    }
    function parseStmt() {
      const t = tk();
      if (isKw('let') || isKw('var')) {
        p++;
        const nm = eatName(t.v === 'let' ? 'let 変数' : 'var 変数');
        eatP('=');
        const expr = parseExpr();
        return { k: t.v, name: nm.v, expr, pos: nm.pos };
      }
      if (isKw('for')) {
        p++;
        const nm = eatName('ループ変数');
        eatKw('in');
        const lo = parseExpr();
        eatP('..');
        const hi = parseExpr();
        const body = parseBlockBody();
        return { k: 'for', name: nm.v, lo, hi, body, pos: t.pos };
      }
      if (t.t === 'id') {
        if (KEYWORDS.has(t.v) && t.v !== 'loss') fail(`ここに '${t.v}' は書けません（宣言はブロックの外に書きます）`);
        p++;
        let idx = null;
        if (isP('[')) { p++; idx = parseIndexList(); eatP(']'); }
        const target = { name: t.v, prime: !!t.prime, idx, pos: t.pos };
        const o = tk();
        if (!(isP('=') || isP('+=') || isP('-='))) fail(`代入演算子 (= += -=) が必要ですが ${describe(o)} があります`);
        p++;
        const expr = parseExpr();
        return { k: 'assign', target, op: o.v, expr, pos: t.pos };
      }
      fail(`文が必要ですが ${describe(t)} があります`);
    }

    // ---- 宣言 ----
    const ast = { dims: [], decls: [], blocks: {} };
    function parseDim() {
      p++;
      do {
        const nm = eatName('dim');
        let expr = null;
        if (tryP('=')) expr = parseExpr();
        ast.dims.push({ name: nm.v, expr, pos: nm.pos });
      } while (tryP(','));
    }
    function parseDecl() {
      const kind = toks[p++].v;
      do {
        const nm = eatName(kind);
        const d = { kind, name: nm.v, shape: [], type: 'float', intRange: null, init: null, range: null, label: null, pos: nm.pos };
        if (tryP('[')) {
          d.shape.push(parseExpr());
          if (tryP(',')) d.shape.push(parseExpr());
          if (isP(',')) fail('配列は 2 次元までです');
          eatP(']');
        }
        if (tryP(':')) {
          if (isKw('int')) { p++; d.type = 'int'; } else if (isKw('float')) { p++; d.type = 'float'; } else fail("型は int か float です");
          if (isKw('in')) {
            p++;
            const lo = parseAdd(); eatP('..'); const hi = parseAdd();
            d.intRange = [lo, hi];
          }
        }
        if (isP('=')) { p++; d.init = { mode: 'fill', expr: parseExpr() }; }
        else if (isP('~')) { p++; d.init = { mode: 'randn', expr: parseExpr() }; }
        if (isKw('range')) {
          p++;
          const lo = parseAdd(); eatP('..'); const hi = parseAdd();
          d.range = [lo, hi];
        }
        if (tk().t === 'str') { d.label = toks[p++].v; }
        ast.decls.push(d);
      } while (tryP(','));
    }

    while (tk().t !== 'eof') {
      if (tryP(';')) continue;
      if (isKw('dim')) parseDim();
      else if (isKw('const') || isKw('param') || isKw('state') || isKw('meter') || isKw('temp')) parseDecl();
      else if (isKw('step') || isKw('loss')) {
        const t = toks[p++];
        if (ast.blocks[t.v]) fail(`${t.v} ブロックが 2 回書かれています`, t);
        ast.blocks[t.v] = { stmts: parseBlockBody(), pos: t.pos };
      } else fail(`宣言 (dim/const/param/state/meter/temp) か step/loss ブロックが必要ですが ${describe(tk())} があります`);
    }
    return ast;
  }

  AC.DLError = DLError;
  AC.lex = lex;
  AC.parse = parse;
  AC.KEYWORDS = KEYWORDS;
  if (typeof module !== 'undefined' && module.exports) module.exports = AC;
})(typeof globalThis !== 'undefined' ? globalThis : this);
