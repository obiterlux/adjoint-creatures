# ∂L 言語リファレンス

∂L（デル・エル）は「微分可能な時間発展」を書くための小さな配列言語。プログラムは宣言と `step { }`（1 時刻ぶんの更新）と `loss { }`（最後の状態から損失を 1 つ出す）からなり、コンパイラが両ブロックの随伴プログラム（逆モード自動微分）を同じ IR で生成する。実装は `src/core/` の `dl_parse.js`（構文）`dl_compile.js`（検査・IR・最適化）`dl_ad.js`（随伴）`dl_exec.js`（JIT・参照インタプリタ）`dl_print.js`（表示）`model.js`（ホスト）。

本書のコードブロックは`test/docs.test.js`（`node --test "test/*.test.js"`）が抜き出して実行している。`dl` は完結したプログラム、`dl-step` は 4 節の決まった前置きに入れる step 本体、`dl-*-errors` は「コード `//!` 期待するエラー文の一部」、`dl-grad` は「式 | p | ∂式/∂p」。

## 1. 最小の例: 振り子を目標角で止める

```dl
const dt = 0.01                      // 刻み幅。float の const dt があるとホストが time の進みに使う
const g = 9.8 range 0..25 "重力"
const target = 1.0 "目標角"
param w[3] ~ 0.1                     // トルク u = w0·sin θ + w1·ω + w2 の重み（学習される）
state th, om                         // 角度と角速度。初期値はホストが与える
meter effort                         // ∫u² dt。試行ごとに 0 から
step {
  let u = w[0] * sin(th) + w[1] * om + w[2]
  om' = om + dt * (u - g * sin(th))  // ' は「次の時刻の値」
  th' = th + dt * om'                // 書き終えた om' は後の文で読める（半陰的オイラー）
  effort' = effort + dt * u * u
}
loss { loss = sq(th - target) + 0.1 * sq(om) + 0.01 * effort }
```

```js
const AC = require('./src/core/index.js');          // ブラウザでは index.html の <script> 群が window.AC を作る
const prog = AC.compile(src);                        // src = 上の ∂L ソース（文字列）。誤りは AC.DLError
const m = new AC.Model(prog, { T: 200 });            // 200 ステップ先まで
m.set('th', 0.2);                                    // state の初期値
const loss0 = m.rollout();                           // 前進: 全軌道を残して loss を返す
const G = m.backward();                              // 後退: G = ∂loss/∂param（m.G そのもの。次の backward で上書きされる）
const gc = m.gradCheck();                            // 中心差分との突き合わせ { ad, fd, relErr, loss }
console.log('loss', loss0, ' G', Array.from(G), ' relErr', gc.relErr);
const tr = new AC.Trainer(m, { lr: 0.05 });          // Adam + 勾配クリップ
for (let i = 0; i < 300; i++) tr.step();
console.log('学習後の loss', m.rollout());
console.log(AC.print(prog.funcs.step_adj));          // 自動生成された随伴プログラム（擬似ソース）
```

## 2. 文法（EBNF）

```ebnf
program = { decl | block | ";" } ;
decl    = "dim" name [ "=" cexpr ] { "," name [ "=" cexpr ] }
        | ( "const" | "param" | "state" | "meter" | "temp" ) item { "," item } ;
item    = name [ "[" cexpr [ "," cexpr ] "]" ] [ ":" ( "int" | "float" ) [ "in" cadd ".." cadd ] ]
          [ ( "=" | "~" ) cexpr ] [ "range" cadd ".." cadd ] [ string ] ;
block   = ( "step" | "loss" ) body ;                     (* それぞれちょうど 1 回 *)
body    = "{" { stmt | ";" } "}" ;
stmt    = ( "let" | "var" ) name "=" expr
        | "for" name "in" expr ".." expr body
        | name [ "'" ] [ "[" expr { "," expr } "]" ] ( "=" | "+=" | "-=" ) expr ;
expr    = or [ "?" expr ":" expr ] ;
or      = and { "||" and } ;
and     = cmp { "&&" cmp } ;
cmp     = add [ ( "<" | "<=" | ">" | ">=" | "==" | "!=" ) add ] ;      (* 連鎖しない *)
add     = mul { ( "+" | "-" ) mul } ;
mul     = unary { ( "*" | "/" | "%" ) unary } ;
unary   = ( "-" | "!" ) unary | primary ;
primary = number | "(" expr ")" | name "(" [ expr { "," expr } ] ")"
        | name [ "'" ] [ "[" expr { "," expr } "]" ] ;
```

- `cexpr` / `cadd` は構文は `expr` / `add` と同じで、コンパイル時に評価する定数式。使えるのは数値、`pi`、先に宣言した dim、`+ - * / %`、単項 `-`、関数 `sqrt floor exp log abs sin cos tanh min max pow` だけ（`time` や const は不可）。定数式に int / float の区別は無く、大きさや dim は値が整数ならよい（`a[6 / 2]` は可。ブロック内の `/` は常に float なので添字にできない）。
- 文の区切りは空白・改行だけでよい（`;` は任意）。コメントは `// …`（行末まで）と `/* … */`。
- 改行は LF・CR 単独・CRLF・U+2028・U+2029 のどれでもよい（CRLF は 1 行と数える）。`// …` の終わりとエラーの行番号は、この改行で決まる。
- 名前は英字・`_`・数字（先頭以外）・非 ASCII 文字（日本語可）。直後に空白なしで付けた `'` が「次の時刻」の印。
- 数値: `12` は int、`1.5` `.5` `1.` `1e-3` は float。文字列 `"…"` は 1 行・エスケープなしで、ラベル専用。
- 予約語（名前に使えない）: `dim` `const` `param` `state` `meter` `temp` `step` `loss` `let` `var` `for` `in` `range` `int` `float`。

## 3. 宣言

```dl
dim N = 4, H = N * 2                  // コンパイル時の整数 (≥ 0)。ホストが { dims: { N: 6 } } で上書きでき、H も連動する
const g = 9.8 range 0..25 "重力"      // float 定数。range と "ラベル" は UI 用のメタ情報で、計算には無関係
const pick[N]: int in 0..H            // int 定数の配列。値は 0 ≤ v < H と宣言（添字の区間解析が信じる）
const mode: int = 1                   // in なしの int は 32 ビット全域（そのままでは添字にできない）
param W[H, N] ~ 0.6                   // 学習される重み。~ σ は平均 0・標準偏差 σ の正規乱数（seed で決まる）
param b[H] = 0.1                      // = v は全要素を v で埋める。省略すると 0
state x[N]                            // 状態。初期値はホストが m.set('x', …) で与える（既定 0）
meter work                            // 試行 (rollout) の開始時に必ず 0 へ戻る state
temp h[H]                             // 1 ブロックの 1 回の実行の中だけで有効な作業配列（毎回 0 から）
step {
  for i in 0..H {
    var s = b[i]
    for j in 0..N { s += W[i, j] * x[j] }
    h[i] = tanh(s) * (mode == 1 ? 1.0 : 0.5)
  }
  for j in 0..N { x'[j] = x[j] + 0.1 * h[j] + 0.01 * g * sin(time) * h[pick[j]] }
  work' = work + h[0] * h[0]
}
loss { loss = -x[0] + 0.01 * work }
```

| 宣言 | 記憶域 | ブロックの中での扱い | 初期値 |
|---|---|---|---|
| `dim` | なし（int 定数として畳み込まれる） | 読むだけ | `= 定数式`。無ければホストの `dims` が必須 |
| `const` | float は C、`: int` は K (Int32Array) | 読むだけ。ホストが `m.set` で書き換える | `= 定数式`（省略時 0）。`~` は不可 |
| `param` | P（勾配は G） | 読むだけ。float のみ | `= v` / `~ σ` / 省略時 0 |
| `state` `meter` | S（全時刻の軌道 TR） | `x[i]` は今の値（読むだけ）、`x'[i]` は次の値（step でだけ書ける・書いた後は読める）。loss は最後の時刻の `x[i]` を読む | 書けない（state はホスト、meter は 0） |
| `temp` | W（step は時刻ごとに保存） | 同じブロック内で「書いてから読む」。step の temp は loss から見えない | 書けない（0） |

- 形はスカラ・`a[N]`・`a[N, M]`（2 次元まで、行優先）。大きさは定数式で 0 も可。1 つの記憶域の合計は 4,194,304 要素まで。
- dim の値は 0 以上 2,147,483,647 以下の整数（定数式でもホストの `dims` でも同じ）。超えると宣言の位置でエラー。
- `in lo..hi` は int 用の半開区間（lo ≤ v < hi、lo < hi が必要）。int 定数は 32 ビットなので −2,147,483,648 ≤ lo、hi ≤ 2,147,483,648 が必要で、超えると宣言の位置でエラー。実行前に `m.validate()` が実際の値を検査する。float の宣言（const / param / state / temp）に書くとエラー（`'in lo..hi' を書けるのは int の const だけです`）。
- 節の順序は固定: 形 → `: 型 in` → 初期値 → `range` → ラベル。
- 組み込み: `time`（float。step では `t0 + t·dt`、loss では `t0 + T·dt`）、`pi`、`loss`（loss ブロックでだけ書ける書き込み専用スカラ）。

## 4. 文

以下の `dl-step` とエラー例は、次の前置きの `‹本体›` に入れて検査している。

```text
dim N = 4
const k: int in 0..N
param p[N] ~ 0.5
state x[N]
temp f[N]
step {
  ‹本体›
}
loss { var s = 0  for i in 0..N { s += x[i] * (i + 1) }  loss = s }
```

```dl-step
let c = cos(time)                                 // let: 変更できない値（int / float / 真偽値）
var s = 0                                         // var: float の累積器。更新は += と -= だけ
for i in 0..N { s += p[i] * x[i] }                // for: lo ≤ i < hi。lo, hi は int の式（定数でなくてよい）
for i in 0..N { f[i] += tanh(s) * c + x[max(i - 1, 0)] }
f[k] -= 0.5                                       // += / -= は同じ要素へ何度でも（0 から積む）
for i in 0..N { x'[i] = x[i] + 0.1 * f[i] }       // = は各要素にちょうど 1 回
```

- 書き込み先は `x'[…]`（state / meter、step のみ）・temp・`loss`（loss のみ）。1 つの配列への書き込みは、ブロック内で `=` だけか `+=`/`-=` だけ。
- **書かなかった `x'` の要素は次の時刻で 0 になる**（持ち越されない）。変えない要素も `x'[i] = x[i]` と書く。
- 名前は宣言した `{ }` の終わりまで有効。兄弟のループ同士は同じ名前を使える。2 次元の例:

```dl
dim N = 3, M = 2
param W[N, M] ~ 0.5
state q[N, M]
step { for i in 0..N { q'[i, 0] = q[i, 0] + W[i, 0]  q'[i, 1] = q[i, 1] * W[i, 1] } }   // 定数添字が違えば = を並べられる
loss { var s = 0  for i in 0..N { for j in 0..M { s += q[i, j] } }  loss = s }
```

## 5. 式と組み込み関数

- 型は int / float / 真偽値。int 同士の `+ - * %` は int、`/` は常に float（整数除算は無い）、混ざると float。
- `%` の符号は被除数に従う。int の `%` は除数 0 のとき 0（ブロック内のみ。宣言の定数式では非有限としてエラー）。
- int に負の零（−0）は無い。`-0`、`0 * (0 - 1)`、`(0 - 3) % 3`、`int(-0.0)` はどれも +0 で、`1.0 / (k * (0 - 1))` は k = 0 のとき +∞（float の `-0.0` はそのまま）。
- 比較は真偽値を返す。`&&` `||` `!` は真偽値専用。`c ? a : b` は**両方の枝を必ず評価する**（`select(c, a, b)` と同じ）。
- 優先順位（低 → 高）: `?:` < `||` < `&&` < 比較 < `+ -` < `* / %` < 単項 `- !`。べき乗の演算子は無い。
- 添字は int。float は `int(…)` で変換し、`clamp` などで範囲を保証する。微分が流れるのは float だけ。

| 関数 | 型 | 微分 | 特異点・備考 |
|---|---|---|---|
| `sin(x)` `cos(x)` `tanh(x)` `exp(x)` `sigmoid(x)` `softplus(x)` | float | 通常どおり | softplus は桁あふれしない形で計算 |
| `log(x)` | float | 1/x | x = 0 で ±∞（下の 0 随伴ガードのみ） |
| `sqrt(x)` | float | 1/(2√x) | x ≤ 0 では 0 |
| `abs(x)` | int→int、他は float | 符号 | x = 0 では +1 |
| `floor(x)` | float | 0 | |
| `min(a, b)` `max(a, b)` | int×int→int、他は float | 選ばれた側へ 1 | 同値のときは第 1 引数 |
| `pow(a, b)` | float | ∂a = b·a^(b−1)、∂b = a^b·log a | a ≤ 0 では ∂b = 0。b = 0 では ∂a = 0（`pow(a, 0)` ≡ 1。a = 0 でも NaN にならない）。a = 0, 0 < b < 1 の ∂a は +∞、a = 0, b < 0 の ∂a は −∞ |
| `atan2(y, x)` | float | (x, −y)/(x²+y²) | 原点では 0 |
| `hypot(a, b)` | float | (a, b)/hypot | 原点では 0 |
| `clamp(x, lo, hi)` | 全て int なら int | `min(max(x, lo), hi)` と同じ | |
| `sq(x)` | int→int、float→float | 2x | `x * x` の略 |
| `relu(x)` | float | x ≥ 0 で 1 | `max(x, 0.0)` の略（0 でも 1） |
| `select(c, a, b)` | `?:` と同じ | 選ばれた枝へだけ | |
| `int(x)` | int | なし | 飽和つき floor: NaN → 0、±1e9 で頭打ち、−0.0 → +0 |
| `float(i)` | float | なし | |

**0 随伴ガード**: `/`・`log`・`pow`・float の `%` は、流れてくる随伴がちょうど 0 のとき（＝条件式で選ばれなかった枝）0 を配る。これで `len > 0 ? x / len : 0.0` が後退でだけ 0·∞ = NaN になるのを防ぐ。選ばれた枝の特異点はそのまま非有限になる。

```dl-grad
sqrt(p)                 | 0.0 | 0
abs(p)                  | 0.0 | 1
max(p, 0.0)             | 0.0 | 1
max(0.0, p)             | 0.0 | 0
relu(p)                 | 0.0 | 1
hypot(p, 0.0)           | 0.0 | 0
atan2(p, 0.0)           | 0.0 | 0
log(p)                  | 0.0 | inf
1.0 / p                 | 0.0 | -inf
p > 0 ? 1.0 / p : 0.0   | 0.0 | 0
pow(p, 0.5)             | 0.0 | inf
pow(p, 0.0)             | 0.0 | 0
pow(p, 0.0) + p         | 0.0 | 1
pow(p, 0)               | 2.0 | 0
pow(p, -1.0)            | 0.0 | -inf
floor(p) + int(p)       | 0.3 | 0
1.0 % p                 | 0.4 | -2
```

```dl-step
let a = p[0]
let b = p[1]
let u = sin(a) + cos(a) + tanh(a) + exp(a) + sigmoid(a) + softplus(a) + log(sq(a) + 1.0) + sqrt(sq(b) + 1.0)
let v = abs(a) + floor(a) + min(a, b) + max(a, b) + pow(sq(a) + 1.0, b) + atan2(a, b) + hypot(a, b)
let w = clamp(a, -1.0, 1.0) + relu(b) + select(a > b && !(a == 0.0), a, b) + float(k) + a % 0.7
let j = clamp(int(a * 2.0), 0, N - 1)            // float → 添字: int() のあと clamp で範囲を保証
for i in 0..N { x'[i] = x[i] + 0.01 * (u + v + w) * p[j] + p[min(i + 1, N - 1)] * abs(i - 2) }
```

## 6. 静的規律と「テープなし・再計算だけ」の逆モード AD

随伴プログラムは実行記録（テープ）を持たない。各スコープ（ブロック・ループ本体）で (1) そのスコープのスカラ値を配列への書き込み抜きで**再計算**し、(2) float 値ごとに随伴を 0 で用意し、(3) 文を逆順にたどって連鎖律で随伴を配る。配列の読み出しは随伴配列への `+=` に、書き込みは随伴配列からの読み出しに変わる。これが正しいのは「再計算した値が前進時に見た値と必ず同じ」ときだけなので、次をコンパイル時に検査する。

| 規律 | 内容 | AD にどう効くか |
|---|---|---|
| 単相配列 | 書ける配列（`x'`・temp・`loss`）は、ブロック内で全ての書き込みが全ての読み出しより前。書いているのと同じ最上位の文（ループ）の中では読めない | 再計算で読む値＝配列の最終値＝前進で読んだ値。随伴側は役割が反転し、「∂a への加算を全部終えてから ∂a を読む」順が保証される |
| 単射な `=` | 添字の各成分が「囲んでいる全てのループ変数（各 1 回）」か定数。同じ配列への別の `=` 文は、どこかの定数成分が違うこと。`=` と `+=` は混在不可 | `=` の随伴は ∂a[i] を読むだけ。同じ要素を 2 回書くと、上書きされて消えた値にも ∂a[i] が配られ勾配が黙って狂う。`+=` は線形なので何回でもよい |
| var の規律 | 更新は `+=`/`-=` だけ。累積しているのと同じ文（var を宣言したブロックで数えて）の中では読めない。読んだ後は更新できない | 内側スコープの再計算は外側の var への累積をやり直さないので、読めるのは最終値だけ。この規律で「読む値は常に最終値」になる |
| シャドーイング禁止 | 見えているローカル・配列・dim・`pi` と同じ名前は宣言できない | AD の正しさには不要（IR は番号で値を指す）。1 名前 = 1 値にして、表示される `∂名前` を読みやすくするため |
| 添字の区間解析 | int 値は全て値域 [lo, hi] を持ち、添字が [0, 大きさ−1] に入ると証明できなければエラー。`?:` は両枝の包（条件では絞らない）、`int()` は ±1e9 | JIT は境界検査を出さず、同じ記憶域の配列は 1 本の型付き配列に並ぶ。範囲外の読みは隣の配列を読み、後退では隣の随伴への `+=` になって勾配を黙って壊す |
| int の全域性 | int は常に有限で正確な整数: `%` は除数 0 で 0、`int()` は飽和、値域が ±(2^53−1) を超え得る式はエラー、int 定数と `in` の両端と dim は 32 ビット、負の零は無い（`-`・`*`・`%`・`int()` の結果は +0 へ正規化） | 添字とループ範囲は後退でも再計算される。NaN・∞ が混ざらないので、区間解析の結論がそのまま実行時の保証になる |

時間方向も同じ考え方で、`model.js` が全時刻の state（TR）と temp（WT）を残し、後退は `loss_adj` を 1 回、続いて `step_adj` を t = T−1 … 0 の順に 1 回ずつ呼ぶ（前進のやり直しはしない。記憶量は O(T·(状態数 + temp 数))）。

## 7. コンパイルの流れ

1. `AC.parse(src)`: 字句解析・構文解析 → AST。
2. 意味解析と IR 化（`AC.compile`）: dim の決定、配列の配置（S / P / C / K / W / O）、ブロックごとに構造化 SSA へ。文は `def`（純粋なスカラ定義）・`var`・`acc`（`+=`）・`store`（配列書き込み）・`for` の 5 種。6 節の規律はここで検査し、定数は畳み込む。
3. 最適化 `AC.ir.optimize`: CSE（スコープ付き値番号付け。単相なので配列の読みも純粋扱い）→ var 昇格（宣言と同じブロックだけで累積する var を SSA の和へ）→ コピー伝播 → CSE → DCE（`store` を根にした到達可能性）。
4. 随伴 `AC.differentiate(F)`: `step` → `step_adj`、`loss` → `loss_adj`。出力も同じ IR で、同じ最適化を通す（不要な再計算は DCE で消える＝逆向きスライス）。
5. 実行: `AC.jit(F)` が JavaScript へ変換して `new Function` で関数化（`{ fn, source }`。境界検査なし）。int の負の零を消すため、`int(x)` は `toint(x) + 0`、値域から −0 になり得る int の `*`・`%` は `… + 0`、int の符号反転は `0 - a` で計算する（IR の文の `z` 印。非負どうしの添字計算には付かない。参照インタプリタも同じ式）。`AC.interpret(F, env, { check })` は IR を直接たどる参照インタプリタ（添字の範囲と `=` の単一代入を動的に検査）。テストは両者を突き合わせる。`AC.print(F)` は IR を擬似ソースへ戻す。

結果は `program.funcs = { step, loss, step_adj, loss_adj }`、文の数は `program.stats`。

## 8. 代表的なエラー

エラーは `AC.DLError`（`.line` `.col` `.rawMessage`、`.message` は `行:桁: 本文`）。

```dl-step-errors
for i in 0..N { x'[0] = p[i] }                                  //! '=' で書けるのは
for i in 0..N { x'[i] = p[i] }  x'[0] = 1.0                     //! 別の '=' 文と同じ要素に書き得ます
for i in 0..N { x'[i] = p[i] }  x'[k] += 1.0                    //! '=' と '+=' が混在
for i in 0..N { f[i] = p[i]  x'[i] = f[i] }                     //! 同じ文（ループ）の中で読んでいます
for i in 0..N { x'[i] = f[i] }                                  //! このブロックで書く前に読んでいます
for i in 0..N { f[i] += p[i] }  let a = f[0]  f[1] += a  for i in 0..N { x'[i] = f[i] }   //! 読み出した後で書き込んでいます
var s = 0  for i in 0..N { s += p[i]  x'[i] = s }               //! 累積している途中
var s = 0  s = p[0]  for i in 0..N { x'[i] = s }                //! += / -= でのみ更新できます
let a = p[0]  for a in 0..N { x'[a] = p[a] }                    //! 同名の再定義は禁止
for i in 0..N { x'[i] = p[i + 1] }                              //! 添字が範囲外になり得ます
for i in 0..N { x'[i] = p[i / 2] }                              //! 添字は int である必要があります
for i in 0..N { x'[i] = p[i] * (i * 3000000000 * 3000000) }     //! 整数の値域が大きくなりすぎます
for i in 0..N { x[i] = p[i] }                                   //! 読み取り専用です
for i in 0..N { x'[i] = q[i] }                                  //! 'q' は宣言されていません
for i in 0..N { x'[i] = foo(p[i]) }                             //! 関数 'foo' はありません
for i in 0..N { x'[i] = x[i] ? 1.0 : 0.0 }                      //! 条件は比較（真偽値）
for i in 0..N { x'[i] = 0 < x[i] < 1 ? 1.0 : 0.0 }              //! 文が必要ですが '<' があります
let a = p[0]                                                    //! x' が step の中で書かれていません
```

宣言の誤り（`param p0 = 1 / state x0 / step { x0' = x0 + p0 } / loss { loss = x0 }` の前に 1 行足して検査）:

```dl-decl-errors
dim M                       //! ホストから与えられていません
dim M = 2.5                 //! 0 以上の整数である必要があります
dim M = 1e16                //! dim 'M' が大きすぎます
const j: int in 0..1e17     //! 32 ビット整数の範囲を超えています
param w: int                //! int 型にできるのは const だけです
state y = 1.0               //! 初期値は書けません
state y                     //! y' が step の中で書かれていません
const c ~ 0.5               //! param だけに使えます
const j: int in 5..3        //! 空の値域です
const j: int = 2.5          //! 32 ビット整数である必要があります
const c = time              //! 'time' は dim ではありません
const c = 1 range 5..1      //! range の下限は上限より小さい必要があります
const let = 1               //! 予約語なので
param p0 = 2                //! 既に宣言されています
temp a[2, 2, 2]             //! 配列は 2 次元までです
```

## 9. 既知の制限（`test/lang_soundness.test.js` の todo 5 件 = 正しいのに拒否される書き方）

```dl-step-errors
for i in 0..N { x'[i] = i > 0 ? p[i - 1] : 0.0 }                //! 添字が範囲外になり得ます
for i in 0..N { x'[i] = p[int(i / 2)] }                         //! 添字が範囲外になり得ます
for i in 0..N { x'[N - 1 - i] = p[i] }                          //! '=' で書けるのは
f[0] += p[0]  for i in 1..N { f[i] += f[i - 1] + p[i] }  for i in 0..N { x'[i] = f[i] }   //! 読み出した後で書き込んでいます
var s = 0  s += p[0]  let a = s  s += p[1]  for i in 0..N { x'[i] = a * s }               //! 読まれた後に更新されています
```

1. 条件式で守った添字: 区間解析は条件で枝の値域を絞らない。回避は `p[max(i - 1, 0)]`。
2. `int(i / 2)` のような明らかに範囲内の添字: 整数除算が無く `int()` の値域は ±1e9。回避は `clamp(int(i / 2), 0, N - 1)`。
3. 単射だが構文形が違う `=`（`N - 1 - i`、`2 * i + j`、重ならない 2 つのループ `0..K` と `K..N`）。回避は `+=`。
4. 前の要素を読む漸化式（累積和）: 単相は配列単位。回避は var での累積だけで、途中経過を配列に残せない。
5. 読んだ後にさらに累積する var（途中経過の取り出し）: 別の var に分けて書く。

## 10. ホスト API（`model.js`）

- `AC.compile(src, { dims })` → `program`（`source` `dims` `dimInfo` `arrays` `arrayList` `size` `funcs` `stats`）。
- `new AC.Model(program, { T = 500, dt = 0.004, seed = 1, engine = 'jit' })`。`engine: 'interp'` で参照インタプリタ。float の `const dt` があれば `dt` はその値。`m.t0` は試行の開始時刻。
- 値の出し入れ: `m.set(name, 数値 | 配列)`、`m.get(name)`、`m.view(name)`（param・const・state の初期値の生ビュー）、`m.gradView(name)`、`m.stateView(t, name)`、`m.adjStateView(t, name)`、`m.tempView(t, name)`、`m.adjTempView(t, name)`。
- 実行: `m.rollout()` → loss、`m.backward()` → `m.G`、`m.gradCheck({ eps = 1e-6, seed })`、`m.setHorizon(T)`、`m.initParams(seed)`、`m.validate()`、`m.stepOn(S, s0, SN, sn0, W, w0, time)`（任意のバッファ上で 1 ステップ。SN と W は呼ぶ側が 0 にしておく）。
- 学習: `new AC.Trainer(m, { lr = 0.02, clip = 1, online })` の `step()` → `{ loss, gnorm, diverged, iter }`、`setGroupLr(name, 倍率)`。素の `new AC.Adam(n, { lr, b1, b2, eps }).step(P, G)` もある。

```js
const AC = require('./src/core/index.js');
const prog = AC.compile(src, { dims: { N: 5 } });               // src = 直前の dl ブロック（4 節の 2 次元の例）
const m = new AC.Model(prog, { T: 20, seed: 2, engine: 'interp' });
m.set('q', 0.5); m.rollout(); m.backward();
console.log(prog.dims.N, m.gradView('W').length, m.stateView(20, 'q').length, m.adjStateView(0, 'q')[0], m.dt, prog.stats);
console.log(AC.jit(prog.funcs.step_adj).source.split('\n').length > 3, Object.keys(prog.funcs).join(' '));
```

## 11. 計器 `meter`・`range`・ラベル（追補）

`meter` は「試行（`rollout()`）の頭で必ず 0 に戻る state」。時間積分・最大値・経過時間などを step で積み、loss が最後の値を読む。目的関数を「軌道全体についての量」で書くための仕組みで、随伴は普通の state と同じ経路（`aTR`）を流れる。

```dl
const dt = 0.01
const k = 4.0      range 0..20 "ばねの硬さ"     // float のスカラ const + range → ホスト（舞台）がスライダーにする
const c = 0.3      range 0..2  "減衰"
const target = 1.0 "目標"                       // ラベルだけ。range が無いのでスライダーにはならない
param w[2] ~ 0.3
state x, v
meter work, peak[2]                             // 計器は配列でもよい
step {
  let u = w[0] * (target - x) + w[1] * v
  v' = v + dt * (u - k * x - c * v)
  x' = x + dt * v'
  work' = work + dt * u * u                     // ∫u² dt
  peak'[0] = max(peak[0], x)                    // 試行のあいだの最大値（0 から始まる点に注意）
  peak'[1] = peak[1] + dt                       // 経過時間
}
loss { loss = sq(x - target) + 0.05 * work + 0.1 * sq(peak[0] - target) / (peak[1] + 1.0) }
```

```js
const AC = require('./src/core/index.js');
const assert = require('node:assert');
const prog = AC.compile(src);                                  // src = 直前の dl ブロック
const m = new AC.Model(prog, { T: 100 });
const a = prog.arrays.work;                                    // 中身は state（kind 'state'、記憶域 S）に meter: true が付いただけ
assert.deepEqual([a.kind, a.meter, a.space], ['state', true, 'S']);
m.set('x', 0.2); m.set('work', 99);                            // 計器に初期値を入れても…
m.rollout();
assert.equal(m.stateView(0, 'work')[0], 0);                    // rollout() が t = 0 で 0 に戻す（set した 99 は黙って捨てられる）
assert.ok(m.stateView(100, 'work')[0] > 0);                    // loss が読むのは最後の時刻の値
assert.ok(m.gradCheck().relErr < 1e-6);
// stepOn() は計器を戻さない。舞台のように 1 歩ずつ進めるホストは、自分で 0 にする
const S = Float64Array.from(m.init), SN = new Float64Array(m.nS), W = new Float64Array(m.nW);
m.stepOn(S, 0, SN, 0, W, 0, 0);
assert.ok(SN[a.off] > 99);
// range とラベルは program.arrays に残るメタ情報。スライダーにするのはホストの判断（舞台の条件は下の filter と同じ）
const sliders = prog.arrayList.filter(q => q.kind === 'const' && q.type === 'float' && q.shape.length === 0 && !q.builtin && q.range);
assert.deepEqual(sliders.map(q => [q.name, q.range[0], q.range[1], q.label]), [['k', 0, 20, 'ばねの硬さ'], ['c', 0, 2, '減衰']]);
assert.equal(prog.arrays.target.range, null);
assert.equal(prog.arrays.target.label, '目標');
```

- `meter` に書けること・書けないことは state と同じ（step で `e' = …` を必ず書く、`=` と `+=` の規律、初期値・`: int` は不可）。違いは「`rollout()` が t = 0 の値を 0 にする」1 点だけ。`m.set('e', v)` は例外にならないが効かない。
- `range lo..hi` は両端を含む区間（`lo < hi`。端は定数式で、小数や dim も書ける）。計算には一切使われず、**既定値が範囲の外でも検査されない**（`const g = 30 range 0..25` は通る）。舞台はスライダーで触った値だけを範囲に丸める。
- 舞台がスライダーにするのは「float・スカラ・`range` つきの const」だけ。int の const や配列の const に `range` を書いても何も起きない。param / state / meter / temp に `range` を書くとエラー（`range を書けるのは const だけです`）。`dim` には書けない（構文エラー）。
- 順序は 3 節のとおり `= 値` → `range` → `"ラベル"`。ラベルを先に書くと構文エラー。

```dl-decl-errors
meter e = 1                     //! meter 'e' に初期値は書けません
meter e                         //! e' が step の中で書かれていません
meter e: int                    //! int 型にできるのは const だけです
const c = 1 range 1..1          //! range の下限は上限より小さい必要があります
const c = 1 "ラベル" range 0..1 //! 'range' があります
dim M = 3 range 0..5            //! 'range' があります
```

### 世界プログラム v3 の計器

既定の世界（`AC.worlds.default`）は 4 つの計器を毎ステップ積み、9 種の目的はその組み合わせで書いてある（`dt` 倍して積むので、単位は「量 × 秒」）。

| 計器 | step での更新 | 意味 |
|---|---|---|
| `gone` | `gone + dt * swx / N` | 重心が右へ進んだ距離（接触後の速度の平均を積分。左へ進めば負） |
| `tilt` | `tilt + dt * (1 - cosT)` | 姿勢の崩れ。基準姿勢 `rx, ry` に対する体の回転角 T の 1 − cos T（倒立で 2） |
| `crush` | `crush + dt * (D2 + R2 - 2 * rr) / N` | 体のつぶれ。いちばん合う向きに回して重ねても残る、形のずれの 2 乗平均 |
| `effort` | `effort + dt * ee / S` | 筋肉の使用量。活動 `m[s]` の 2 乗平均 |

既定の目的は `loss = -gone + wup * tilt + wshape * crush + weff * effort`。目的ごとに計器が足される: 高く跳ぶ `lift, clock`、背伸び `high, clock, calm`、回る `turn`。

## 12. 世界への随伴: 定数についての勾配（追補）

`AC.differentiate(F, { consts: true })` は、float 定数（記憶域 C）の読み出しにも随伴 `aC` を配る随伴プログラムを作る（名前は `step_adjw` / `loss_adjw`）。オプションなしの随伴（7 節）は定数を定数として扱い `∂定数` を作らない。学習は軽い方、世界の定数・地形・体の寸法への勾配が要る時だけ重い方、と使い分ける。

- `AC.worldAdjoint(program)` → `{ funcs: { step, loss }, jit: { step, loss } }`。初回に 1 度だけ作り `program._world` に持つ（2 回目以降は同じ物を返す）。
- `m.backwardWorld()` → `GC`（`Float64Array(nC)`、`m.GC` そのもの。次の呼び出しで上書き）。直前の `rollout()` の軌道を使う点は `backward()` と同じで、`m.G`（∂loss/∂param）も同じ値で埋まる。
- `m.constGradView(name)` → 直前の `backwardWorld()` の ∂loss/∂(定数 name) の生ビュー。float の const 以外（int の const、param など）と、`backwardWorld()` より前に呼ぶと例外。
- `m.gradCheckConst(name, { eps, seed = 4321, dir })` → `{ ad, fd, relErr, loss }`。`eps` の既定は 1e-6 × max(1, その定数配列の絶対値の最大)（`kspring = 6000` のような大きい定数で、差分が丸め誤差に埋もれないように値の大きさに比例させる）。定数配列 `name` の中の方向 `dir`（省略時は乱数。内部で正規化）について、AD と中心差分を比べる。前進 3 回 + 後退 1 回。定数の値は元に戻すが、軌道（TR）は最後の摂動のものが残る。

```js
const AC = require('./src/core/index.js');
const assert = require('node:assert');
const body = AC.creature.build(AC.creature.preset('galloper'));          // { N, S, sa, sb, rest0, muscle, x0, y0, rx, ry, … }
const prog = AC.compile(AC.worlds.default, { dims: { N: body.N, S: body.S } });
const m = new AC.Model(prog, { T: 40, seed: 1 });
AC.creature.applyBody(m, body);
m.rollout();
const G1 = Float64Array.from(m.backward());
const GC = m.backwardWorld();
assert.ok(GC === m.GC && GC.length === m.nC);
assert.deepEqual(Array.from(m.G), Array.from(G1));                       // param への勾配は backward() と同じ
const dg = m.constGradView('g')[0];                                      // ∂loss/∂重力（スライダー横の ◀▶ の元）
const dGround = m.constGradView('ground');                               // ∂loss/∂地形の高さ（G 個。体の届かない所は 0）
const dRest = m.constGradView('rest0');                                  // ∂loss/∂ばねの自然長（S 個）＝体の設計勾配
assert.ok(Number.isFinite(dg) && dRest.length === body.S);
assert.ok(Array.from(dGround).filter(v => v !== 0).length < 40);
for (const name of ['g', 'mu', 'tau', 'amp', 'ground', 'rest0', 'rx']) {
  const r = m.gradCheckConst(name, { eps: 1e-6, seed: 11 });
  assert.ok(r.relErr < 1e-5, name + ' ' + r.relErr);
}
assert.throws(() => m.constGradView('sa'), /float の定数ではありません/);    // int 定数に勾配は無い
// 中身は「定数への += が増えた、もう 1 本の随伴プログラム」
const W = AC.worldAdjoint(prog);
assert.ok(W === AC.worldAdjoint(prog) && W === prog._world);
assert.equal(W.funcs.step.name, 'step_adjw');
assert.ok(AC.print(W.funcs.step).includes('∂ground[') && !AC.print(prog.funcs.step_adj).includes('∂ground['));
assert.ok(AC.ir.countStmts(W.funcs.step.body) > prog.stats.step_adj);    // 既定の世界 + ギャロッパーで 836 文 > 547 文
// 落とし穴: ホストが言語の外で使う定数は、有限差分と合わない
assert.ok(m.gradCheckConst('time').relErr > 0.5);                        // time は毎ステップ ホストが上書きする
assert.ok(m.gradCheckConst('dt', { eps: 1e-7 }).relErr < 1e-6);          // dt は time の進みにも使われる。その寄与もホストが足す
```

- `∂loss/∂dt` には 2 つの寄与がある。プログラムの中で `dt` を読むぶん（随伴プログラムが出す）と、ホストが言語の外で `time = t0 + t·dt` を作っているぶん（Σ t·∂loss/∂time_t）。後者は `backwardWorld()` が足している（既定の世界・40 ステップで有限差分との相対誤差 2e-10）。
- `constGradView('time')` は「各時刻の ∂loss/∂time の和」（＝ `t0` をずらした時の感度）。`gradCheckConst('time')` は差分側が常に 0 になるので意味を持たない。
- int の const（`sa` `sb` `grab` など、記憶域 K）には勾配が無い。
- 接触の入り切り・`clamp`・`int()` の切り替わり目をまたぐと、勾配は片側のものになる（有限差分と合うのは「組み合わせが変わらない範囲」だけ）。

## 13. 実行と学習の細目（追補。10 節の補足）

| 呼び出し | すること | しないこと・注意 |
|---|---|---|
| `m.rollout()` | `validate()` → `init` を t = 0 へ写す → 計器を 0 に → T 回 step → loss。全軌道 TR・WT を残す | 開始時刻は `m.t0`（既定 0）。`time` はホストが毎回上書きする |
| `m.backward()` | 直前の rollout の軌道で `loss_adj` を 1 回、`step_adj` を t = T−1 … 0。`m.G` を返す | **`validate()` を呼ばない**。rollout の後に int 定数や float 定数を書き換えてから呼ぶと、古い軌道と新しい定数が混ざる |
| `m.backwardWorld()` | 同上 + `m.GC`（12 節） | 同上 |
| `m.stepOn(S, s0, SN, sn0, W, w0, time)` | `validate()` → 任意のバッファで 1 ステップ（舞台の実時間用） | 計器を 0 にしない。SN と W は呼ぶ側が 0 にしておく（`+=` で積む配列があるため） |
| `m.validate()` | 値域つき int 定数（`in lo..hi`）を全部検査。外なら `Error`（DLError ではない） | float の `in`、`range` は検査しない |

`rollout()` と `stepOn()` は**毎回** `validate()` を呼ぶので、`view()` で得た配列を後から書き換えても次の前進で必ず見つかる。素通りするのは「rollout の後・backward の前」に書き換えた時だけ（そのときは勾配が黙って壊れる）。

```js
const AC = require('./src/core/index.js');
const assert = require('node:assert');
const body = AC.creature.build(AC.creature.preset('galloper'));
const lab = AC.createLab({ body, T: 50, seed: 1 });        // { program, model, trainer, body }。source 省略時は AC.worlds.default
const m = lab.model;
m.t0 = 1.5; m.rollout();
// stepOn を 50 回 = rollout(T = 50)。条件: 計器を 0 に、SN と W を毎回 0 に、time = t0 + t·dt
let S = Float64Array.from(m.init), SN = new Float64Array(m.nS);
const W = new Float64Array(m.nW);
for (const a of lab.program.arrayList) if (a.meter) S.fill(0, a.off, a.off + a.size);
for (let t = 0; t < 50; t++) { SN.fill(0); W.fill(0); m.stepOn(S, 0, SN, 0, W, 0, m.t0 + t * m.dt); const q = S; S = SN; SN = q; }
assert.deepEqual(Array.from(S), Array.from(m.TR.subarray(50 * m.nS, 51 * m.nS)));
// 値域の検査
const sa = m.view('sa'), keep = sa[0];
sa[0] = 99;                                                // view を持ち回って後から書いても…
assert.throws(() => m.rollout(), /int 定数 sa\[0\] = 99 が宣言した値域 \[0, 17\] の外です/);
assert.throws(() => m.stepOn(S, 0, SN, 0, W, 0, 0), /値域/);
sa[0] = keep; m.rollout();
sa[0] = 99;
assert.throws(() => m.backward(), /値域/);                 // backward() / backwardWorld() も毎回検査する
assert.throws(() => m.backwardWorld(), /値域/);
sa[0] = keep;
```

### Trainer

`new AC.Trainer(m, { lr = 0.02, clip = 1, online = false, watchdog = true, watchdogEps = 3e-3, watchdogIters = 200, lossMargin = 1, lossIters = 375 })`。`step()` は 前進 → 後退 → 勾配ノルムを `clip` に切り詰め → Adam で、戻り値は `{ loss, gnorm, diverged, iter }`（番人が働いた回だけ `rescued: true`、転倒の番人なら加えて `fallen: true` が付く）。

| | `online: false`（既定） | `online: true`（舞台・`tools/gait.js`） |
|---|---|---|
| 想定 | 同じ初期状態から何度も試す | 毎回ちがう「いまの状態」から先を予知する（loss 同士を比べられない） |
| 巻き戻し先 | loss が最良だった時の重み | 25 反復ごとの写し |
| 発散（loss か勾配が非有限）の時 | 巻き戻し + Adam をリセット + 学習率 ×0.5。**下限なし・元に戻らない** | 同じだが学習率の下限は `lr0 / 16`。以後は成功 1 回ごとに ×1.01 で `lr0` まで戻る |
| 番人（watchdog） | 働かない | 勾配ノルム < `watchdogEps` が `watchdogIters` 反復続いたら、全 param を 0.6 倍にして Adam をリセット（tanh の飽和で勾配が消えた状態をほどく）。次の発動まで 3 × `watchdogIters` 反復あける。回数は `tr.rescued` |
| 転倒の番人 | 働かない | 転んで動けない体は勾配が消えない（ノルム 0.1〜0.4）ので、上の番人では見つからない。そこで loss の移動平均（係数 0.98）が「最近の最良」より `lossMargin` 以上悪いまま `lossIters` 反復続いたら、同じ 0.6 倍 + Adam リセットをする。「最近の最良」は、下がれば即更新し、上がる向きには 1 反復あたり差の 0.0005 倍ずつ寄せる（世界が変わって二度と届かない時は数回で諦める）。最初の 300 反復は見ない。次の発動まで 2 × `lossIters` 反復あける。`lossMargin = 0` で無効。回数は `tr.lossRescued`（`tr.rescued` にも数える） |

発散の回数は `tr.diverged`、いまの学習率は `tr.opt.lr`、元の学習率は `tr.lr0`。`tr.rescue(scale = 0.6, noise = 0)` は番人と同じ処置（全 param を `scale` 倍 + 一様乱数 ±`noise` + Adam リセット）を外から行う。`tr.resetLossWatch()` は転倒の番人の記憶（移動平均と最良）を消す（定数・地形・目的を替えた時に呼ぶ）。`tr.healthy`（既定 `false`）を呼び出し側が `true` にしている間、転倒の番人は悪い反復を数えず、発動もしない（数えた分は消さない）。舞台と `tools/gait.js` は「速さが 1.5 m/s を超え、体が基準姿勢に対して立っている（向きの cos が 0.6 超）」間これを立てる。loss は接地のたびに大きく揺れるので、走っている体を loss だけで転倒と見なさないための旗である。`lossMargin` を 0 にしている間は、数えた分を消す。loss の大きさは目的ごとに違うので、舞台と `tools/gait.js` は `objectives` の `fall` を持つ目的（進む系）だけ `lossMargin = fall` にし、他は 0 にしている。`AC.createLab` が返す trainer は `online: false` なので、オンライン学習に使う時は `lab.trainer.online = true` にする（`tools/gait.js` がそうしている）か、自分で作り直す。

```js
const AC = require('./src/core/index.js');
const assert = require('node:assert');
// 番人: tanh が飽和して勾配が ~1e-15 のまま動かない
const stuck = AC.compile("param w = 30\nstate x\nstep { x' = tanh(w) }\nloss { loss = -x }");
const m1 = new AC.Model(stuck, { T: 3 });
const t1 = new AC.Trainer(m1, { online: true, watchdogIters: 5 });
let r;
for (let i = 0; i < 5; i++) r = t1.step();
assert.ok(r.rescued === true && t1.rescued === 1 && Math.abs(m1.P[0] - 18) < 1e-9);    // 30 × 0.6
const t0 = new AC.Trainer(new AC.Model(stuck, { T: 3 }), { watchdogIters: 5 });        // online でなければ働かない
for (let i = 0; i < 12; i++) t0.step();
assert.equal(t0.rescued, 0);
// 発散時の学習率
const frag = AC.compile("const c = 1\nparam w = 0.5\nstate x\nstep { x' = x + w * c }\nloss { loss = sq(x - 1.0) }");
const lrAfter = online => {
  const m = new AC.Model(frag, { T: 4 }), tr = new AC.Trainer(m, { lr: 0.02, online });
  for (let i = 0; i < 30; i++) tr.step();
  m.set('c', NaN);                                           // 世界が壊れた
  let last;
  for (let i = 0; i < 7; i++) last = tr.step();
  assert.ok(last.diverged === true && Number.isNaN(last.loss) && tr.diverged === 7);
  const low = tr.opt.lr;
  m.set('c', 1);                                             // 直った
  for (let i = 0; i < 300; i++) tr.step();
  return [low, tr.opt.lr];
};
assert.deepEqual(lrAfter(true), [0.02 / 16, 0.02]);          // 下限で止まり、300 反復で元へ戻る
assert.deepEqual(lrAfter(false), [0.02 / 128, 0.02 / 128]);  // 7 回半減したまま戻らない
```

転倒の番人の例（loss が急に悪くなり、戻らない）:

```js
const AC = require('./src/core/index.js');
const assert = require('node:assert');
const fall = AC.compile(`param p = 1
const bad = 0
state x
step { x' = x + p }
loss { loss = bad + p * p }`);
const mf = new AC.Model(fall, { T: 2 });
const tf = new AC.Trainer(mf, { online: true, lossIters: 20, lr: 0.001 });
for (let i = 0; i < 320; i++) tf.step();            // 最初の 300 反復は「最良」を覚えるだけ
assert.equal(tf.lossRescued, 0);
mf.set('bad', 5);                                     // 世界が急に悪くなった（転んだ）ことにする
const pBefore = mf.P[0];
let fired = 0;
for (let i = 0; i < 40; i++) if (tf.step().fallen) fired++;
assert.equal(fired, 1);                               // 約 12 反復で移動平均が +1 を超え、そこから 20 反復で発動
assert.ok(tf.lossRescued === 1 && tf.rescued === 1 && mf.P[0] < 0.7 * pBefore);   // 重みは 0.6 倍
const tOff = new AC.Trainer(new AC.Model(fall, { T: 2 }), { online: true, lossIters: 20, lr: 0.001, lossMargin: 0 });
for (let i = 0; i < 320; i++) tOff.step();
tOff.model.set('bad', 5);
for (let i = 0; i < 80; i++) tOff.step();
assert.equal(tOff.lossRescued, 0);                    // lossMargin = 0 なら働かない
```

## 14. `AC.worlds` と、ホストが体から流し込む配列（追補）

`AC.worlds`（`src/core/worlds.js`）は ∂L のソース文字列と、地形の道具を持つ。

| 名前 | 中身 |
|---|---|
| `default` | 既定の世界のソース（`build('go')` と同じ文字列） |
| `minimal` | 最小の世界: 脳・地形・計器なし。体内時計の正弦波を筋肉へ直結（59 行。空行とコメント行を除くと 51 行） |
| `build(id)` | 目的 `id` の世界のソース。**知らない id は黙って `'go'` になる** |
| `objectives` | 9 個の `{ id, label, note, head, loss, decl?, sense?, force?, step?, rest?, weff?, fall? }`。`fall` は転倒の番人の余裕（`Trainer` の `lossMargin`。進む系だけが持ち、`go back eco morph` は 1、接触で loss が大きく揺れる `ball` は 3）。id は `go back flag jump eco tall spin morph ball`。`force` はばねの力の後・積分の前に、`step` は step の末尾に差し込む文 |
| `terrains` | 6 個の `{ id, label }`。id は `flat hills rough stairs slope gaps` |
| `terrain(kind, G, cell, gx0)` | 高さの標本列 `Float64Array(G)`。標本 i の位置は `gx0 + i·cell`。\|x\| ≤ 1.5 m は平ら、左右対称。知らない kind は平地 |
| `groundAt(T, x)` | `T = { ground, gx0, cell }` の高さを ∂L の式と同じ線形補間で返す（端の外は端の値。`T` が null なら 0） |
| `adaptTerrain(ground, base, grad, mode, { rate = 0.012, limit = 0.6 })` | 地形を勾配で 1 歩動かす。`'help'` は loss を下げる向き、**それ以外の文字列はすべて上げる向き**（`'adv'`）。`ground` を書き換え、動いたら true |

`adaptTerrain` は勾配の最大絶対値で正規化し、いちばん効く標本を `rate` メートルだけ動かして `base ± limit` に切り詰めてから、動かした範囲を 3 点平均（0.15 / 0.7 / 0.15）でならす（ならした後の 1 歩の変位は `rate` 以下）。接触を含む loss は地形を 1 mm 動かすだけで線形近似から外れることがあるので、舞台（`src/ui/app.js`）は `rate` を 0.03 から半分ずつ 5 段まで試し、同じ状態・同じ重みで `rollout()` し直した loss が狙った向き（味方 = 下がる / 敵 = 上がる）へ動いた歩幅だけを採用する（どれも駄目なら地形を戻す）。

既定の世界がホストに求める名前（ホストは「宣言されていれば入れる」。無ければ飛ばす）:

| 名前 | 宣言 | 誰が・何を入れるか |
|---|---|---|
| `N` `S` | `dim N, S` | `AC.compile(src, { dims: { N: body.N, S: body.S } })`。質点とばねの数 |
| `sa` `sb` | `const sa[S]: int in 0..N` | `applyBody`: ばね s の両端の質点番号（順序は不定。`sa ≠ sb`） |
| `rest0` `muscle` | `const rest0[S], muscle[S]` | `applyBody`: 自然長（初期姿勢での長さ）、筋肉なら 1・骨格なら 0 |
| `rx` `ry` | `const rx[N], ry[N]` | `applyBody`: 基準姿勢（重心から見た各質点の位置）。傾きとつぶれの計器が使う |
| `x` `y` | `state x[N], y[N]` | `applyBody`: 初期位置（重心 x = 0、最下点が高さ 0.01） |
| `vx` `vy` | `state vx[N], vy[N]` | `applyBody`: 0 |
| `ground` `cell` `gx0` | `const ground[G]`、`const cell = 0.25, gx0 = -80` | 舞台と `tools/gait.js`: `terrain(kind, G, cell, gx0)` を `m.set('ground', …)` |
| `goal` | `const goal`（目的 flag のみ） | 舞台: 旗の x 座標 |
| `bx` `by` `bvx` `bvy` `brad` | `state bx, by, bvx, bvy`、`const brad`（目的 ball のみ） | `applyBody`: ボールを体の右端 + 0.7 m の地面に置く（接地の折れ目を避けて 2 mm 沈める）、速度は 0。舞台: ボールを描き、ドラッグで動かす |
| `grab` `kgrab` `mx` `my` | `const grab: int = -1`、`const kgrab = 0, mx = 0, my = 0` | 舞台: つかんでいる質点番号・ばね定数 5000・マウスの位置。学習と検証では `grab = -1, kgrab = 0` |
| `act` | `temp act[S]` | 舞台が読む（筋肉の色・解剖ビュー）。無ければ表示を省く |
| `dt` | `const dt` | `Model` が `time` の進みに使う（無ければ 0.004） |

- `AC.creature.applyBody(model, body)` は上の表の `sa` から `vy` までを `model.has(name)` で確かめながら `set` し、最後に `validate()` を呼ぶ。長さが合わなければ `set` が例外を出す。
- 舞台（`src/ui/app.js` の `hostContract`）が**必須**とするのは `state x[N], y[N], vx[N], vy[N]` の 4 つだけ。欠けるか大きさが N でないと「舞台が描画と操作に使うため、state x[N] の宣言が必要です」というコンパイルエラーにして、直前の世界のまま動かし続ける。ほかは全部任意（最小の世界は `rx` `ry` `ground` を持たない）。
- 地形は「`ground` が float の 1 次元 const（2 個以上）で、`cell` と `gx0` が float のスカラ const、`cell > 0`」の時だけ有効になる。

```js
const AC = require('./src/core/index.js');
const assert = require('node:assert');
const Wd = AC.worlds;
assert.equal(Wd.default, Wd.build('go'));
assert.equal(Wd.build('そんな目的は無い'), Wd.default);
assert.deepEqual(Wd.objectives.map(o => o.id), ['go', 'back', 'flag', 'jump', 'eco', 'tall', 'spin', 'morph', 'ball']);
assert.deepEqual(Wd.terrains.map(t => t.id), ['flat', 'hills', 'rough', 'stairs', 'slope', 'gaps']);
const body = AC.creature.build(AC.creature.preset('galloper'));
for (const o of Wd.objectives) {                                                   // 9 種とも同じ体でコンパイルでき、4 つの計器を持つ
  const p = AC.compile(Wd.build(o.id), { dims: { N: body.N, S: body.S } });
  for (const n of ['gone', 'tilt', 'crush', 'effort']) assert.ok(p.arrays[n].meter, o.id + ' ' + n);
}
const prog = AC.compile(Wd.default, { dims: { N: body.N, S: body.S } });
const m = new AC.Model(prog, { T: 200, seed: 1 });
AC.creature.applyBody(m, body);
const G = prog.dims.G, cell = m.get('cell'), gx0 = m.get('gx0');
const base = Wd.terrain('hills', G, cell, gx0);
assert.ok(base instanceof Float64Array && base.length === G && base[G / 2] === 0);   // 出発点のまわりは平ら
assert.ok(Wd.terrain('そんな地形は無い', G, cell, gx0).every(v => v === 0));
const T = { ground: base, gx0, cell };
assert.equal(Wd.groundAt(null, 3), 0);
assert.equal(Wd.groundAt(T, -1e6), base[0]);
assert.ok(Math.abs(Wd.groundAt(T, 5.1) - 0.4609317598) < 1e-9);
// 目（temp eye）は groundAt と同じ補間: eye[e] = 地面の高さ − 重心の高さ
m.set('ground', base); m.rollout();
const X = m.stateView(0, 'x'), Y = m.stateView(0, 'y');
let cx = 0, cy = 0;
for (let i = 0; i < body.N; i++) { cx += X[i] / body.N; cy += Y[i] / body.N; }
for (let e = 0; e < prog.dims.E; e++) assert.ok(Math.abs(m.tempView(0, 'eye')[e] + cy - Wd.groundAt(T, cx + (e - 2.5) * 0.6)) < 1e-12);
// 敵対地形の 1 歩: ∂loss/∂ground の向きへ動かすと loss が上がり、逆へ動かすと下がる
const l0 = m.lastLoss;
m.backwardWorld();
const grad = Float64Array.from(m.constGradView('ground'));
const adv = Float64Array.from(base), help = Float64Array.from(base);
assert.equal(Wd.adaptTerrain(adv, base, grad, 'adv'), true);
assert.equal(Wd.adaptTerrain(help, base, grad, 'help'), true);
assert.equal(Wd.adaptTerrain(Float64Array.from(base), base, new Float64Array(G), 'adv'), false);   // 勾配が 0 なら動かさない
let moved = 0;
for (let i = 0; i < G; i++) moved = Math.max(moved, Math.abs(adv[i] - base[i]));
assert.ok(moved > 0 && moved <= 0.012);
m.set('ground', adv); const lAdv = m.rollout();
m.set('ground', help); const lHelp = m.rollout();
assert.ok(lAdv > l0 && lHelp < l0);
```

## 15. 行の対応（source map）

コンパイラは IR の各文に「元になったソースの行番号」`line` を刻み、自動微分はそれを引き継ぐ（前進の写しも、逆掃引の随伴の文も、微分元の文の行になる）。舞台の「カーソル行の随伴」と、随伴プログラムのタブの L 番号はこれで動いている。

- `AC.printLines(func)` → `[{ text, line, lines }]`（印字 1 行ごと）。`text` を改行で繋ぐと `AC.print(func)` と完全に同じ。
- `line` は 1 始まり。対応する元の文が無い行（関数の見出し、閉じ括弧、随伴の 0 初期化 `var ∂x = 0`）は 0。for は開きと閉じの両方が for 文の行。
- `lines` は、その印字行に溶け込んだ文の行もすべて含む昇順の配列（最適化で 1 つの式に畳まれた累積 `s += …` など）。「この行から作られた文」を探す時は `lines.includes(n)` を使う。
- 行は文単位。複数行にまたがる文は始まりの行だけ、複数の行で共有された式（共通部分式）は最初に現れた行になる。

```js
const AC = require('./src/core/index.js');
const assert = require('node:assert');
const world15 = [
  'param w = 0.5',                 // 1
  'state x',                       // 2
  'step {',                        // 3
  "  let a = sin(w * x)",          // 4
  "  x' = x + 0.1 * a",            // 5
  '}',                             // 6
  'loss {',                        // 7
  '  loss = x * x',                // 8
  '}',                             // 9
].join('\n');
const prog = AC.compile(world15);
const L = AC.printLines(prog.funcs.step_adj);
assert.equal(L.map(l => l.text).join('\n'), AC.print(prog.funcs.step_adj));
// 4 行目（let a = sin(w * x)）から作られた随伴の文がある。∂w への積み上げもその行のもの
const from4 = L.filter(l => l.lines.includes(4)).map(l => l.text.trim());
assert.ok(from4.some(t => t.includes('∂w')), from4.join(' | '));
// すべての行番号は step ブロックの中（3〜6 行）か 0
assert.ok(L.every(l => l.line === 0 || (l.line >= 3 && l.line <= 6)));
// loss の随伴は 8 行目から
assert.ok(AC.printLines(prog.funcs.loss_adj).some(l => l.line === 8 && l.text.includes('∂x')));
```
