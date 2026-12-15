'use strict';
// ソース行の対応（source map）: IR の各文が持つ line と、AC.printLines の検査。
//   line = その文の元になった ∂L ソースの 1 始まりの行番号。対応する行の無い合成文（随伴の 0 初期化）と、文でない印字行は 0。
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const AC = require('../src/core/index.js');

const BODY = AC.creature.build(AC.creature.preset('galloper'));
const DIMS = { N: BODY.N, S: BODY.S };

/** 検査する世界: 既定・全目的・最小 */
function sources() {
  const out = [{ id: 'default', src: AC.worlds.default }];
  for (const o of AC.worlds.objectives) out.push({ id: 'objective:' + o.id, src: AC.worlds.build(o.id) });
  out.push({ id: 'minimal', src: AC.worlds.minimal });
  return out;
}
/** 関数 6 本: 前進 2・学習用の随伴 2・世界への随伴 2 */
function funcsOf(program) {
  const W = AC.worldAdjoint(program);
  return [
    { key: 'step', F: program.funcs.step, block: 'step', adj: false },
    { key: 'loss', F: program.funcs.loss, block: 'loss', adj: false },
    { key: 'step_adj', F: program.funcs.step_adj, block: 'step', adj: true },
    { key: 'loss_adj', F: program.funcs.loss_adj, block: 'loss', adj: true },
    { key: 'world.step', F: W.funcs.step, block: 'step', adj: true },
    { key: 'world.loss', F: W.funcs.loss, block: 'loss', adj: true },
  ];
}
/** 印字のうち「文の行」＝ 見出し・関数の閉じ括弧・末尾の空行を除いた行 */
const stmtLines = pl => pl.slice(1, pl.length - 2);
/** ソースの中の step { … } / loss { … } の行の範囲（1 始まり、括弧の行を含む） */
function blockRange(src, name) {
  const L = src.split('\n');
  const a = L.findIndex(l => new RegExp('^' + name + '\\s*\\{').test(l));
  assert.ok(a >= 0, name + ' ブロックの開きが見つかる');
  let b = a;
  while (b < L.length && !/^\}/.test(L[b])) b++;
  assert.ok(b < L.length, name + ' ブロックの閉じが見つかる');
  return [a + 1, b + 1];
}
function walk(stmts, f) { for (const st of stmts) { f(st); if (st.s === 'for') walk(st.body, f); } }
const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : '—');

test('全印字行の line は 0 か 1..ソース行数。step / loss は文の行の 100%、随伴は 85% 以上が非 0', t => {
  const tot = { fwd: [0, 0], adj: [0, 0], world: [0, 0] };
  let worst = 1;
  for (const { id, src } of sources()) {
    const n = src.split('\n').length;
    const program = AC.compile(src, { dims: DIMS });
    for (const { key, F, block, adj } of funcsOf(program)) {
      const pl = AC.printLines(F);
      const [lo, hi] = blockRange(src, block);
      for (const l of pl) {
        assert.ok(Number.isInteger(l.line) && l.line >= 0 && l.line <= n, `${id}/${key}: line ${l.line} が 0..${n} の外（${l.text}）`);
        // 文の行は、その関数の元になったブロックの中の行だけを指す
        if (l.line) assert.ok(l.line > lo && l.line < hi, `${id}/${key}: line ${l.line} が ${block} ブロック (${lo}..${hi}) の外（${l.text}）`);
        assert.ok(Array.isArray(l.lines) && l.lines.every((v, i) => Number.isInteger(v) && v > lo && v < hi && (i === 0 || l.lines[i - 1] < v)), `${id}/${key}: lines が昇順・ブロック内`);
        if (l.line) assert.ok(l.lines.includes(l.line), `${id}/${key}: lines は line を含む`);
      }
      // 見出し・閉じ括弧・末尾の空行は文でないので 0
      assert.strictEqual(pl[0].line, 0); assert.strictEqual(pl[pl.length - 2].line, 0); assert.strictEqual(pl[pl.length - 1].line, 0);
      const st = stmtLines(pl), nz = st.filter(l => l.line > 0).length;
      if (!adj) assert.strictEqual(nz, st.length, `${id}/${key}: 前進の文の行はすべて非 0（${nz}/${st.length}）`);
      else {
        assert.ok(nz >= 0.85 * st.length, `${id}/${key}: 随伴の文の行の非 0 が 85% 未満（${nz}/${st.length}）`);
        if (st.length) worst = Math.min(worst, nz / st.length);
      }
      const g = !adj ? 'fwd' : key.startsWith('world') ? 'world' : 'adj';
      tot[g][0] += nz; tot[g][1] += st.length;
      // 印字されない文も含め、IR の文はどれも整数の line を持つ（最適化・複製で落ちていない）
      walk(F.body, s => {
        assert.ok(Number.isInteger(s.line) && s.line >= 0 && s.line <= n, `${id}/${key}: IR の文 ${s.s} が line を持つ`);
        if (!adj) assert.ok(s.line > lo && s.line < hi, `${id}/${key}: 前進の IR の文はすべてブロック内の行を持つ`);
      });
    }
  }
  t.diagnostic(`非 0 の割合: 前進 ${tot.fwd[0]}/${tot.fwd[1]} = ${pct(...tot.fwd)}、学習用の随伴 ${tot.adj[0]}/${tot.adj[1]} = ${pct(...tot.adj)}、世界への随伴 ${tot.world[0]}/${tot.world[1]} = ${pct(...tot.world)}、随伴の関数ごとの最小 ${(100 * worst).toFixed(1)}%`);
});

test('行の中身が合っている: 配列への書き込みと for は、その行に実際にその名前が書いてある', () => {
  for (const { id, src } of sources()) {
    const L = src.split('\n');
    const program = AC.compile(src, { dims: DIMS });
    for (const { key, F, adj } of funcsOf(program)) {
      let checked = 0;
      walk(F.body, s => {
        if (!s.line) return;
        const text = L[s.line - 1];
        if (s.s === 'for') { assert.ok(/\bfor\b/.test(text) && text.includes(F.vals[s.iv].name), `${id}/${key}: for の行 ${s.line} に for ${F.vals[s.iv].name} がある: ${text}`); checked++; }
        if (s.s === 'store') {
          // 前進は書き込み先の名前、随伴は「∂名前」＝ その行で読んだ配列の名前
          const name = s.arr.name.replace(/^∂/, '');
          assert.ok(text.includes(name), `${id}/${key}: 行 ${s.line} に ${name} がある: ${text}`);
          checked++;
        }
        // 前進の名前つきの値（let / var）は、その名前が書いてある行を指す
        if (!adj && s.s === 'def' && F.vals[s.id].name) { assert.ok(text.includes(F.vals[s.id].name), `${id}/${key}: 行 ${s.line} に ${F.vals[s.id].name} がある: ${text}`); checked++; }
      });
      assert.ok(checked > 0, `${id}/${key}: 検査した文がある`);
    }
  }
});

test('printLines の text を改行で繋ぐと print と完全に一致し、for の開きと閉じは同じ line', () => {
  const check = (F, label) => {
    const pl = AC.printLines(F);
    assert.strictEqual(pl.map(l => l.text).join('\n'), AC.print(F), label);
    for (const l of pl) assert.ok(typeof l.text === 'string' && !l.text.includes('\n'), `${label}: text は 1 行`);
    const stack = [];
    for (const l of stmtLines(pl)) {
      if (/\{$/.test(l.text)) stack.push(l);
      else if (l.text.trim() === '}') {
        const open = stack.pop();
        assert.ok(open, `${label}: 閉じ括弧に対応する for がある`);
        assert.strictEqual(l.line, open.line, `${label}: for の閉じ括弧は開きと同じ line`);
        assert.deepStrictEqual(l.lines, open.lines);
        assert.ok(/^\s*for /.test(open.text));
      }
    }
    assert.strictEqual(stack.length, 0, `${label}: for の括弧が釣り合う`);
  };
  for (const { id, src } of sources()) {
    const program = AC.compile(src, { dims: DIMS });
    for (const { key, F } of funcsOf(program)) check(F, `${id}/${key}`);
  }
  // 文が 1 つも無い関数（随伴が空になる例）でも一致する
  const p = AC.compile('state x[1]\nstep { x\'[0] = 1.0 }\nloss { loss = 2.0 }');
  for (const { key, F } of funcsOf(p)) check(F, 'empty/' + key);
  const empty = AC.printLines(p.funcs.loss_adj);
  assert.deepStrictEqual(empty.map(l => [l.text, l.line]), [['loss_adj {', 0], ['', 0], ['}', 0], ['', 0]]);
});

test('小さな例で行が 1 つずつ合う（for の枠・本体・var の昇格・-= ・随伴の初期化）', () => {
  const src = [
    'dim N = 3',                              // 1
    'param w[N] ~ 0.5',                       // 2
    'state x[N], e',                          // 3
    'temp f[N]',                              // 4
    'step {',                                 // 5
    '  var s = 0.0',                          // 6
    '  for i in 0..N {',                      // 7
    '    f[i] -= sin(x[i])',                  // 8
    '    s += x[i] * x[i]',                   // 9
    '  }',                                    // 10
    '  for i in 0..N { x\'[i] = f[i] * w[i] + s }',   // 11
    '  e\' = e',                              // 12
    '     + s',                               // 13  （文は 12 行目から始まるので 12）
    '}',                                      // 14
    'loss {',                                 // 15
    '  var q = 0.0',                          // 16
    '  for i in 0..N { q += x[i] * w[i] }',   // 17
    '  loss = q + e',                         // 18
    '}',                                      // 19
  ].join('\n');
  const p = AC.compile(src);
  const lines = F => stmtLines(AC.printLines(F)).map(l => l.line);
  const fwd = AC.printLines(p.funcs.step);
  // 印字: 見出し / var s / for { / let t = x[i]（8 と 9 で共有される読み出しは、最初に読んだ 8 行目）/ f[i] += … / s += … / } / for { / x'[i] = … / } / e' = … / } / 空行
  assert.deepStrictEqual(fwd.map(l => l.line), [0, 6, 7, 8, 8, 9, 7, 11, 11, 11, 12, 0, 0], AC.print(p.funcs.step));
  assert.deepStrictEqual(lines(p.funcs.loss), [16, 17, 17, 17, 18], AC.print(p.funcs.loss));
  // 随伴: どの文も step の行（6..12）か合成の 0。本体の各行に随伴文がある
  const adj = stmtLines(AC.printLines(p.funcs.step_adj));
  for (const l of adj) assert.ok(l.line === 0 || (l.line >= 6 && l.line <= 12), l.text);
  const has = (ln, re) => adj.some(l => l.line === ln && re.test(l.text));
  assert.ok(has(8, /∂x\[i\] \+=/), '8 行目（sin(x[i])）から x への随伴が出る\n' + AC.print(p.funcs.step_adj));
  // 9 行目（s += x[i] * x[i]）: x[i] の読み出しは 8 行目と共有されるので、x への書き込み自体は 8 行目の文。
  // 9 行目のぶんは ∂s を掛ける文として出て、書き込みの行の lines にも 9 が入る
  assert.ok(has(9, /∂s \* /), '9 行目（x[i] * x[i]）の随伴文が出る');
  assert.deepStrictEqual(adj.find(l => /∂x\[i\] \+=/.test(l.text)).lines, [8, 9], '1 行に溶け込んだ式の行は lines に並ぶ');
  assert.ok(has(11, /∂w\[i\] \+=/), '11 行目から w への随伴が出る');
  assert.ok(has(12, /∂e \+=/), '複数行にまたがる文は始まりの行（12）');
  assert.ok(has(7, /^\s*for i in 0\.\.3 {2}\/\* 逆順 \*\/ \{$/), '逆向きの for の枠は for 文の行');
  assert.ok(adj.some(l => l.line === 0 && /^\s*var ∂\S+ = 0$/.test(l.text)), '随伴の初期化は合成文なので 0');
  for (const l of adj) if (l.line === 0) assert.ok(/^\s*var ∂\S+ = 0$/.test(l.text), '0 になるのは随伴の初期化だけ: ' + l.text);
  const ladj = stmtLines(AC.printLines(p.funcs.loss_adj));
  for (const l of ladj) assert.ok(l.line === 0 || (l.line >= 16 && l.line <= 18), l.text);
  assert.ok(ladj.some(l => l.line === 17 && /∂w\[i\] \+=/.test(l.text)));
});

test('和に畳まれて文にならなかった累積の行は、和の文の lines に残る（also）', () => {
  const src = [
    'param w = 0.5',      // 1
    'state a, b',         // 2
    'step {',             // 3
    '  let u = a * w',    // 4
    '  let v = b * w',    // 5
    "  a' = u",           // 6
    "  b' = u + v",       // 7
    '}',                  // 8
    'loss { loss = a + b }',
  ].join('\n');
  const p = AC.compile(src);
  const adj = stmtLines(AC.printLines(p.funcs.step_adj));
  // ∂u は 7 行目（b' = u + v）と 6 行目（a' = u）の 2 つの累積の和。7 行目のぶんは「∂b' の値そのもの」で文を持たない
  const du = adj.find(l => /^\s*let ∂u = /.test(l.text));
  assert.ok(du, AC.print(p.funcs.step_adj));
  assert.strictEqual(du.line, 6, du.text);
  assert.deepStrictEqual(du.lines, [6, 7], du.text);
  // どの行も、line か lines のどこかに現れる（押して何も光らない行が無い）
  for (const ln of [4, 5, 6, 7]) assert.ok(adj.some(l => l.lines.includes(ln)), `行 ${ln} が随伴のどこにも無い\n` + AC.print(p.funcs.step_adj));
});

test('具体例: loss = … の行・ばねの力の行・脳（tanh）の行から随伴文が作られている', () => {
  for (const { id, src } of sources()) {
    const L = src.split('\n');
    const program = AC.compile(src, { dims: DIMS });
    const W = AC.worldAdjoint(program);
    const [sLo, sHi] = blockRange(src, 'step'), [lLo, lHi] = blockRange(src, 'loss');
    const find = (re, lo, hi) => { const r = []; L.forEach((l, i) => { if (i + 1 > lo && i + 1 < hi && re.test(l.replace(/\/\/.*$/, ''))) r.push(i + 1); }); return r; };
    const at = (F, ln) => stmtLines(AC.printLines(F)).filter(l => l.line === ln);
    // 前進の写しではなく随伴の文（∂ を含む）であること
    const adjAt = (F, ln) => at(F, ln).filter(l => l.text.includes('∂'));

    const lossLine = find(/^\s*loss\s*=/, lLo, lHi);
    assert.strictEqual(lossLine.length, 1, `${id}: loss = の行は 1 つ`);
    assert.ok(at(program.funcs.loss, lossLine[0]).some(l => /^\s*loss = /.test(l.text)), `${id}: loss の印字に loss = の行がある`);
    // spin は loss = turn で、随伴は state への 1 行だけ（∂turn += ∂loss の形に畳まれる）
    assert.ok(adjAt(program.funcs.loss_adj, lossLine[0]).length >= 1, `${id}: loss_adj に loss = の行（${lossLine[0]}）の随伴文がある`);
    assert.ok(adjAt(W.funcs.loss, lossLine[0]).length >= 1, `${id}: 世界への随伴の loss にも loss = の行の随伴文がある`);

    const spring = find(/^\s*let f = .*\(len - /, sLo, sHi);
    assert.strictEqual(spring.length, 1, `${id}: ばねの力の行は 1 つ`);
    assert.ok(at(program.funcs.step, spring[0]).length >= 1, `${id}: step の印字にばねの力の行がある`);
    assert.ok(adjAt(program.funcs.step_adj, spring[0]).length >= 1, `${id}: step_adj にばねの力の行（${spring[0]}）の随伴文がある`);
    assert.ok(adjAt(W.funcs.step, spring[0]).length >= 1, `${id}: 世界への随伴の step にもばねの力の行の随伴文がある`);

    const brain = find(/tanh\(/, sLo, sHi);
    assert.ok(brain.length >= 1, `${id}: tanh を含む行がある`);
    for (const ln of brain) {
      assert.ok(adjAt(program.funcs.step_adj, ln).length >= 1, `${id}: step_adj に脳の行（${ln}: ${L[ln - 1].trim()}）の随伴文がある`);
      assert.ok(adjAt(W.funcs.step, ln).length >= 1, `${id}: 世界への随伴の step にも脳の行（${ln}）の随伴文がある`);
    }
  }
});

test('ソースの先頭に空行を 1 行足すと、非 0 の line がちょうど +1 される', () => {
  for (const { id, src } of sources()) {
    const a = funcsOf(AC.compile(src, { dims: DIMS })), b = funcsOf(AC.compile('\n' + src, { dims: DIMS }));
    for (let k = 0; k < a.length; k++) {
      const pa = AC.printLines(a[k].F), pb = AC.printLines(b[k].F);
      assert.strictEqual(pa.length, pb.length, `${id}/${a[k].key}: 印字の行数が同じ`);
      for (let i = 0; i < pa.length; i++) {
        assert.strictEqual(pb[i].text, pa[i].text, `${id}/${a[k].key}: 印字は変わらない`);
        assert.strictEqual(pb[i].line, pa[i].line ? pa[i].line + 1 : 0, `${id}/${a[k].key}: ${pa[i].text}`);
        assert.deepStrictEqual(pb[i].lines, pa[i].lines.map(v => v + 1));
      }
      // 印字されない文（式に溶け込んだ一時値・定数）も含めて、IR の全文で +1
      const la = [], lb = [];
      walk(a[k].F.body, s => la.push(s.line)); walk(b[k].F.body, s => lb.push(s.line));
      assert.deepStrictEqual(lb, la.map(v => (v ? v + 1 : 0)), `${id}/${a[k].key}: IR の全文`);
    }
  }
});

test('乱数で作ったプログラムでも: 全文が line を持ち、前進は 100% 非 0、印字と一致し、空行を足すと +1', t => {
  const { genProgram } = require('./helpers/fuzzgen.js');
  const { genChain } = require('./helpers/fuzzgen2.js');
  const specs = [];
  for (let seed = 1; seed <= 120; seed++) { specs.push(['prog', seed, genProgram(seed, { smooth: true })]); specs.push(['prog*', seed, genProgram(seed, {})]); }
  for (let seed = 1; seed <= 60; seed++) specs.push(['chain', seed, genChain(seed)]);
  let nAdj = 0, nzAdj = 0, nFwd = 0;
  for (const [kind, seed, spec] of specs) {
    const label = `${kind} seed ${seed}`;
    const n = spec.src.split('\n').length;
    const a = funcsOf(AC.compile(spec.src, { dims: spec.dims || {} })), b = funcsOf(AC.compile('\n' + spec.src, { dims: spec.dims || {} }));
    for (let k = 0; k < a.length; k++) {
      const F = a[k].F, pl = AC.printLines(F);
      assert.strictEqual(pl.map(l => l.text).join('\n'), AC.print(F), `${label}/${a[k].key}`);
      walk(F.body, s => {
        assert.ok(Number.isInteger(s.line) && s.line >= 0 && s.line <= n, `${label}/${a[k].key}: IR の文 ${s.s} の line = ${s.line}`);
        if (!a[k].adj) assert.ok(s.line > 0, `${label}/${a[k].key}: 前進の文は非 0`);
      });
      const st = stmtLines(pl).filter(l => l.text !== '');
      if (a[k].adj) { nAdj += st.length; nzAdj += st.filter(l => l.line > 0).length; } else nFwd += st.length;
      const pb = AC.printLines(b[k].F);
      assert.deepStrictEqual(pb.map(l => [l.text, l.line]), pl.map(l => [l.text, l.line ? l.line + 1 : 0]), `${label}/${a[k].key}: 空行を足すと +1`);
    }
  }
  assert.ok(nFwd > 0 && nAdj > 0);
  assert.ok(nzAdj >= 0.85 * nAdj, `乱数プログラムの随伴の非 0 が 85% 未満（${nzAdj}/${nAdj}）`);
  t.diagnostic(`乱数プログラム ${specs.length} 本: 前進の文の行 ${nFwd}（全て非 0）、随伴の非 0 ${nzAdj}/${nAdj} = ${pct(nzAdj, nAdj)}`);
});

// （ここには「line を付ける前の本体（凍結コピー）と、印字・文数・JIT の JS・loss・勾配がビット一致する」という
//   一回限りの比較があった。行の対応を入れた時点で一致を確かめ、役目を終えたので外した。その後のコンパイラの修正
//   （int の -0 の正規化など）で生成 JS が正しく変わるため、古いコピーとの一致はもう成り立たない。）
