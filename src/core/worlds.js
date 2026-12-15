/* 世界プログラム（∂L 言語のソース）。file:// で fetch できないので JS の文字列として持つ。
   目的（loss）ごとに、宣言・感覚・step の末尾・loss を差し替えて 1 本のソースを組み立てる。 */
(function (g) {
  'use strict';
  const AC = g.AC || (g.AC = {});

  const LOSS_GO = `  loss = -gone + wup * tilt + wshape * crush + weff * effort`;

  /** 目的の一覧。fall: 転倒の番人の余裕（無い目的は番人を使わない。loss の大きさが目的ごとに違うため） / decl: 追加の宣言 / sense: 脳への追加入力 / rest: ばねの自然長の式 / step: step 末尾に足す文 / loss: loss の中身 / weff: 省エネの重みの既定値 */
  const OBJECTIVES = [
    {
      id: 'go', label: '右へ進む',
      fall: 1,   // 転倒の番人: loss の移動平均が最近の最良より 1 以上悪いまま約 3 秒続いたら、脳をゆるめる
      note: '予知のあいだに重心が右へ進んだ距離（計器 gone）。姿勢の崩れ・体のつぶれ・筋肉の使いすぎは減点。',
      head: '目的: 予知のあいだに右へ進んだ距離（＋ 姿勢・つぶれ・筋肉の使いすぎの減点）',
      loss: LOSS_GO,
    },
    {
      id: 'back', label: '後ろへ進む',
      fall: 1,
      note: 'loss の符号を 1 つ変えただけ。随伴プログラムが作り直され、歩き方が逆算し直されます。',
      head: '目的: 予知のあいだに左へ進んだ距離',
      loss: `  loss = gone + wup * tilt + wshape * crush + weff * effort`,
    },
    {
      id: 'flag', label: '旗を追う',
      note: '舞台をクリック／ドラッグして旗を動かすと、そこへ向かい直します。旗までの向きは脳への入力にもなっています。',
      head: '目的: 予知の終わりに旗（goal）の近くにいること',
      decl: `// 旗の位置（舞台でドラッグできる）と、旗の向きを感じる重み
const goal = 3
param Wg[H] ~ 0.5`,
      sense: ' + Wg[h] * tanh(goal - cx)',
      loss: `  var sx = 0.0
  var v2 = 0.0
  for i in 0..N { sx += x[i]; v2 += vx[i] * vx[i] + vy[i] * vy[i] }
  let miss = sx / N - goal
  let near = exp(-miss * miss)                 // 旗のそばでだけ、動き回ることを減点
  loss = sqrt(miss * miss + 0.04) + wup * tilt + wshape * crush + 0.02 * near * v2 / N + weff * effort`,
    },
    {
      id: 'jump', label: '高く跳ぶ',
      note: '予知のあいだの重心の高さの「なめらかな最大値」（鋭さ 3 の log-mean-exp。平均と最大のあいだ）を上げる。式の 3 を 12 にすると最大値寄りになります。',
      head: '目的: 予知のあいだに重心がいちばん高くなる瞬間を、できるだけ高く',
      decl: `// 高さのなめらかな最大値を作るための計器
meter lift, clock`,
      step: `  // ---- 計器: exp(3·高さ) の時間積分 ----
  lift' = lift + dt * exp(3 * cy)
  clock' = clock + dt`,
      loss: `  loss = -log(lift / clock) / 3 + 0.3 * wup * tilt + 0.25 * wshape * crush`,
    },
    {
      id: 'eco', label: '省エネで進む',
      fall: 1,
      note: '「右へ進む」と同じ式で、筋肉を使った量（計器 effort）の重みだけ 3 倍。小さな力で進む歩き方になります。',
      head: '目的: 右へ進む。ただし筋肉を使った量（effort）を強く減点',
      weff: 3,
      loss: LOSS_GO,
    },
    {
      id: 'tall', label: '背伸びする',
      note: 'その場で、できるだけ高い姿勢を保つ。動き回った量（速さの 2 乗の時間平均）は減点。',
      head: '目的: 重心の高さの時間平均を上げる（動き回ると減点）',
      decl: `meter high, clock, calm`,
      step: `  // ---- 計器: 重心の高さと、速さの 2 乗の時間積分 ----
  high' = high + dt * cy
  clock' = clock + dt
  var w2 = 0.0
  for i in 0..N { w2 += vx[i] * vx[i] + vy[i] * vy[i] }
  calm' = calm + dt * w2 / N`,
      loss: `  loss = -high / clock + 0.3 * calm / clock + wup * tilt + 0.25 * wshape * crush`,
    },
    {
      id: 'spin', label: '回る',
      note: '重心まわりの角速度を積分して、時計回りにたくさん回るほど良い。車輪やおむすびで試してください。',
      head: '目的: 予知のあいだに、できるだけ時計回りに回る',
      decl: `// 回った角度の計器
meter turn`,
      step: `  // ---- 計器: 重心まわりの角速度（角運動量 / 基準の姿勢の慣性モーメント R2）の時間積分 ----
  // 分母を「いまの慣性」にすると、体を潰して慣性を小さくするだけで角速度を稼げてしまうので、基準の姿勢の値で割る
  var am = 0.0
  for i in 0..N {
    am += (x[i] - cx) * vy[i] - (y[i] - cy) * vx[i]
  }
  turn' = turn + dt * am / (R2 + 1e-6)`,
      loss: `  // 形を保つ項が無いと、体を潰して慣性モーメントを小さくし「回った角度」を稼ぐ抜け道が勝つ
  loss = turn + wshape * crush`,
    },
    {
      id: 'morph', label: '体も学ぶ',
      fall: 1,
      note: 'ばねの自然長そのものを学習パラメータにします。歩き方と一緒に、体つきが勾配で変わっていきます。',
      head: '目的: 右へ進む（体つき grow も一緒に学ぶ）',
      decl: `// 体つき: 各ばねの自然長を ±35% まで伸び縮みさせる学習パラメータ
param grow[S] = 0`,
      rest: 'rest0[s] * (1 + 0.35 * tanh(0.08 * grow[s]))',
      loss: LOSS_GO,
    },
    {
      id: 'ball', label: 'ボールを運ぶ',
      fall: 3,   // ボールとの接触で loss が大きく揺れるので、番人の余裕を広く取る
      note: 'ボールは世界プログラムに足した約 40 行の物理。質点との接触を通して逆伝播し、押して運ぶ動きを逆算します（ボールもつかめます）。',
      head: '目的: 予知のあいだにボールが右へ進んだ距離（＋ ボールの左うしろに付くこと）',
      decl: `// ボール: 円 1 個。位置と速度を状態に持ち、進んだ距離を計器 bgone に積分する
const brad = 0.22                        // 半径
const bmass = 3      range 0.5..12     "ボールの重さ"
const kball = 5000                       // 質点がめり込んだ時に押し返す硬さ
const broll = 1.2                        // 転がり抵抗
state bx, by, bvx, bvy
meter bgone
param Wb[H, 2] ~ 0.5                     // ボールの方向を感じる重み`,
      sense: ' + Wb[h, 0] * tanh(bx - cx) + Wb[h, 1] * tanh(by - cy)',
      force: `  // ---- ボールとの接触: 半径より近い質点を、めり込みに比例して押し返す（反作用はボールへ）----
  var bfx = 0.0
  var bfy = 0.0
  for i in 0..N {
    let dx = x[i] - bx
    let dy = y[i] - by
    let d = sqrt(dx * dx + dy * dy + 1e-8)
    let push = kball * max(brad - d, 0)
    fx[i] += push * dx / d
    fy[i] += push * dy / d
    bfx += -push * dx / d
    bfy += -push * dy / d
  }`,
      step: `  // ---- ボールの運動: 質点からの反作用 + 重力、地面（同じ高さ場）との接触、転がり抵抗 ----
  let bux = bvx + dt * (bfx / bmass - drag * (bvx - wind))
  let buy = bvy + dt * (bfy / bmass - g)
  let bu = (bx - gx0) / cell
  let bgi = clamp(int(bu), 0, G - 2)
  let bslope = (ground[bgi + 1] - ground[bgi]) / cell
  let bhgt = ground[bgi] + bslope * cell * clamp(bu - bgi, 0, 1)
  let bny = 1 / sqrt(1 + bslope * bslope)
  let bnx = -bslope * bny
  let bdepth = (bhgt + brad - by) * bny
  let btouch = bdepth > 0
  let bun = bux * bnx + buy * bny
  let but = bux * bny - buy * bnx
  let bout = clamp(bdepth * 15, 0, 1.5)
  let bjn = btouch && bun < bout ? bout - bun : 0.0
  let bjt = btouch ? -broll * dt * but : 0.0
  let bwx = bux + bjn * bnx + bjt * bny
  let bwy = buy + bjn * bny - bjt * bnx
  bvx' = bwx
  bvy' = bwy
  bx' = bx + dt * bwx
  by' = by + dt * bwy
  bgone' = bgone + dt * bwx`,
      loss: `  // ボールが右へ進んだ距離。ボールに触れていない間も勾配が出るよう、「ボールの左うしろ」からの距離も減点する
  var sx = 0.0
  for i in 0..N { sx += x[i] }
  let behind = sx / N - (bx - 0.45)
  loss = -2 * bgone + 0.6 * sqrt(behind * behind + 0.02) + wup * tilt + wshape * crush + weff * effort`,
    },
  ];

  const DEFAULT_WSHAPE = 80;
  function build(id) {
    const o = OBJECTIVES.find(q => q.id === id) || OBJECTIVES[0];
    const decl = o.decl ? '\n' + o.decl + '\n' : '';
    const sense = o.sense || '';
    const rest = o.rest || 'rest0[s]';
    const stepExtra = o.step ? '\n' + o.step + '\n' : '';
    const forceExtra = o.force ? '\n' + o.force + '\n' : '';
    const weff = o.weff === undefined ? 1 : o.weff;
    const WSHAPE = o.wshape === undefined ? DEFAULT_WSHAPE : o.wshape;
    return `// ===== 世界プログラム（∂L 言語）=====
// 物理法則・脳・目的関数がすべてここに書いてあります。書き換えると、
// コンパイラが逆モード自動微分で「随伴プログラム」を作り直し、生きものはその世界で学び直します。

dim N, S                 // 質点の数・ばねの数（体の形から決まる）
dim K = 6                // 体内時計（位相のずれた正弦波）の本数
dim H = 20               // 脳の隠れ層の大きさ
dim E = 6                // 目の数（重心の前後の地面を見る）
dim G = 640              // 地形の標本数

const dt = 0.004
const g = 9.8        range 0..25       "重力"
const mu = 1.2       range 0..3        "地面の摩擦"
const wind = 0       range -12..12     "風（右が正）"       // 力 = drag × (wind − 速度)。空気抵抗が 0 だと風も効かない
const kspring = 6000 range 2000..10000 "ばねの硬さ"
const cdamp = 25     range 0..40       "ばねの減衰"
const drag = 0.2     range 0..3        "空気抵抗"
const omega = 10     range 3..25       "体内時計の速さ"
const amp = 0.2      range 0..0.5      "筋肉の伸縮幅"
const tau = 0.06     range 0.01..0.3   "筋肉の応答遅れ"
const wup = 3        range 0..12       "姿勢を保つ重み"
const wshape = ${WSHAPE}   range 0..150      "形を保つ重み"
const weff = ${weff}       range 0..12       "省エネの重み"

// 体のつながりと基準姿勢（ホストが体の形から与える）
const sa[S]: int in 0..N, sb[S]: int in 0..N
const rest0[S], muscle[S], rx[N], ry[N]

// 地形: 高さの標本列（舞台でなぞって描ける）。左端 gx0 から cell メートルおき
const ground[G]
const cell = 0.25, gx0 = -80

// マウスでつかむ力（学習中は grab = -1）
const grab: int = -1
const kgrab = 0, mx = 0, my = 0
${decl}
// 脳: 体内時計 + 体性感覚 + 傾き + 目 → 隠れ層 → 各筋肉への指令
param Wc[H, K] ~ 0.6
param Wx[H, N] ~ 0.25, Wy[H, N] ~ 0.25
param Wt[H, 2] ~ 0.5
param We[H, E] ~ 0.3
param b1[H] = 0
param W2[S, H] ~ 0.35
param b2[S] = 0

state x[N], y[N], vx[N], vy[N]
state m[S]               // 筋肉の活動（指令に遅れてついていく）
// 計器（試行の頭で 0 に戻る状態）: 進んだ距離・姿勢の崩れ・体のつぶれ・筋肉の使用量を、予知のあいだ積分する
meter gone, tilt, crush, effort
temp osc[K], eye[E], hid[H], act[S], fx[N], fy[N]

step {
  // ---- 感覚 1: 重心 ----
  var sx = 0.0
  var sy = 0.0
  for i in 0..N { sx += x[i]; sy += y[i] }
  let cx = sx / N
  let cy = sy / N

  // ---- 感覚 2: 体の傾きと、つぶれ具合（基準姿勢 rx, ry を回して重ねる 2 次元のプロクラステス）----
  var A = 0.0
  var B = 0.0
  var D2 = 0.0
  var R2 = 0.0
  for i in 0..N {
    A += rx[i] * (y[i] - cy) - ry[i] * (x[i] - cx)
    B += rx[i] * (x[i] - cx) + ry[i] * (y[i] - cy)
    D2 += (x[i] - cx) * (x[i] - cx) + (y[i] - cy) * (y[i] - cy)
    R2 += rx[i] * rx[i] + ry[i] * ry[i]
  }
  let rr = sqrt(A * A + B * B + 1e-9)
  let sinT = A / rr
  let cosT = B / rr
  tilt' = tilt + dt * (1 - cosT)
  crush' = crush + dt * (D2 + R2 - 2 * rr) / N    // いちばん合う向きに重ねても残る、形のずれの 2 乗平均

  // ---- 感覚 3: 目（重心の前後 6 点の地面の高さ。重心から見た相対値）----
  for e in 0..E {
    let u = (cx + (e - 0.5 * (E - 1)) * 0.6 - gx0) / cell
    let gi = clamp(int(u), 0, G - 2)
    let f = clamp(u - gi, 0, 1)
    eye[e] = ground[gi] + (ground[gi + 1] - ground[gi]) * f - cy
  }

  // ---- 脳 ----
  for k in 0..K { osc[k] = sin(omega * time + 2 * pi * k / K) }
  for h in 0..H {
    var a = b1[h] + Wt[h, 0] * sinT + Wt[h, 1] * cosT${sense}
    for k in 0..K { a += Wc[h, k] * osc[k] }
    for e in 0..E { a += We[h, e] * eye[e] }
    for i in 0..N { a += Wx[h, i] * (x[i] - cx) + Wy[h, i] * (y[i] - cy) }
    hid[h] = tanh(a)
  }

  // ---- 筋肉: 指令 cmd に時定数 tau で遅れてついていく（急には縮めない）----
  var ee = 0.0
  for s in 0..S {
    var a = b2[s]
    for h in 0..H { a += W2[s, h] * hid[h] }
    let cmd = tanh(a) * muscle[s]
    let mnew = m[s] + (dt / tau) * (cmd - m[s])
    m'[s] = mnew
    act[s] = mnew
    ee += mnew * mnew
  }
  effort' = effort + dt * ee / S

  // ---- ばねと筋肉 ----
  for s in 0..S {
    let i = sa[s]
    let j = sb[s]
    let dx = x[j] - x[i]
    let dy = y[j] - y[i]
    let len = sqrt(dx * dx + dy * dy + 1e-10)
    let ux = dx / len
    let uy = dy / len
    let target = ${rest} * (1 + amp * act[s])
    let closing = (vx[j] - vx[i]) * ux + (vy[j] - vy[i]) * uy
    let f = kspring * (len - target) + cdamp * closing
    fx[i] += f * ux
    fy[i] += f * uy
    fx[j] -= f * ux
    fy[j] -= f * uy
  }
${forceExtra}
  // ---- 積分と接地（地形の法線に沿った速度レベルの接触 + クーロン摩擦）----
  var swx = 0.0
  for i in 0..N {
    let hold = i == grab ? kgrab : 0.0
    let ax = fx[i] - drag * (vx[i] - wind) + hold * (mx - x[i]) - 0.03 * hold * vx[i]
    let ay = fy[i] - drag * vy[i] - g + hold * (my - y[i]) - 0.03 * hold * vy[i]
    let ux = vx[i] + dt * ax
    let uy = vy[i] + dt * ay
    // 足もとの地面: 高さ hgt と法線 (nx, ny)
    let u = (x[i] - gx0) / cell
    let gi = clamp(int(u), 0, G - 2)
    let f = clamp(u - gi, 0, 1)
    let slope = (ground[gi + 1] - ground[gi]) / cell
    let hgt = ground[gi] + slope * cell * f
    let ny = 1 / sqrt(1 + slope * slope)
    let nx = -slope * ny
    let depth = hgt - y[i]
    let touch = depth > 0
    let un = ux * nx + uy * ny                 // 法線方向の速度
    let ut = ux * ny - uy * nx                 // 接線方向の速度
    let out = clamp((depth - 0.003) * ny * 15, 0, 1.5)   // めり込みを押し戻す速さ（3 mm の遊びを残す）
    let jn = touch && un < out ? out - un : 0.0   // 地面が返す法線インパルス
    let lim = mu * jn                          // 摩擦が打ち消せる上限
    let jt = touch ? clamp(-ut, -lim, lim) : 0.0
    let wx = ux + jn * nx + jt * ny
    let wy = uy + jn * ny - jt * nx
    vx'[i] = wx
    vy'[i] = wy
    x'[i] = x[i] + dt * wx
    y'[i] = y[i] + dt * wy
    swx += wx
  }
  gone' = gone + dt * swx / N                    // 重心がこの 1 歩で右へ進んだ距離
${stepExtra}}

// ---- ${o.head} ----
loss {
${o.loss}
}
`;
  }

  // ---- 最小の世界: 脳も地形も無い、いちばん小さい「歩ける世界」。ここから行を足していける ----
  const MINIMAL = `// ===== 最小の世界（約 60 行）=====
// 脳なし・地形なし。体内時計の正弦波を筋肉へ直結しただけの、いちばん小さい「歩ける世界」です。
// 学ぶのは A（どの筋肉を、どの位相で、どれだけ動かすか）だけ。ここから行を足していけます。

dim N, S
dim K = 4
const dt = 0.004
const g = 9.8        range 0..25   "重力"
const mu = 1.2       range 0..3    "地面の摩擦"
const omega = 10     range 3..25   "体内時計の速さ"
const amp = 0.2      range 0..0.5  "筋肉の伸縮幅"
const sa[S]: int in 0..N, sb[S]: int in 0..N
const rest0[S], muscle[S]
const grab: int = -1
const kgrab = 0, mx = 0, my = 0

param A[S, K] ~ 0.5
state x[N], y[N], vx[N], vy[N]
temp act[S], fx[N], fy[N]

step {
  for s in 0..S {
    var a = 0.0
    for k in 0..K { a += A[s, k] * sin(omega * time + 2 * pi * k / K) }
    act[s] = tanh(a) * muscle[s]
  }
  for s in 0..S {
    let i = sa[s]
    let j = sb[s]
    let dx = x[j] - x[i]
    let dy = y[j] - y[i]
    let len = sqrt(dx * dx + dy * dy + 1e-10)
    let closing = ((vx[j] - vx[i]) * dx + (vy[j] - vy[i]) * dy) / len
    let f = 6000 * (len - rest0[s] * (1 + amp * act[s])) + 25 * closing
    fx[i] += f * dx / len
    fy[i] += f * dy / len
    fx[j] -= f * dx / len
    fy[j] -= f * dy / len
  }
  for i in 0..N {
    let hold = i == grab ? kgrab : 0.0
    let ux = vx[i] + dt * (fx[i] - 0.2 * vx[i] + hold * (mx - x[i]) - 0.03 * hold * vx[i])
    let uy = vy[i] + dt * (fy[i] - 0.2 * vy[i] + hold * (my - y[i]) - 0.03 * hold * vy[i] - g)
    let touch = y[i] < 0
    let jn = touch && uy < 0 ? -uy : 0.0        // 地面が返す法線インパルス
    let jt = touch ? clamp(-ux, -mu * jn, mu * jn) : 0.0   // クーロン摩擦
    vx'[i] = ux + jt
    vy'[i] = uy + jn
    x'[i] = x[i] + dt * (ux + jt)
    y'[i] = y[i] + dt * (uy + jn)
  }
}

// ---- 目的: 予知の終わりに重心がどれだけ右にいるか ----
loss {
  var sx = 0.0
  for i in 0..N { sx += x[i] }
  loss = -sx / N
}
`;

  // ---- 地形（高さの標本列）。出発点のまわり ±1.5 m は平らにして、左右対称に作る ----
  const TERRAINS = [
    { id: 'flat', label: '平地' },
    { id: 'hills', label: '丘' },
    { id: 'rough', label: 'でこぼこ' },
    { id: 'stairs', label: '階段' },
    { id: 'slope', label: '上り坂' },
    { id: 'gaps', label: '溝' },
  ];
  function terrain(kind, G, cell, gx0) {
    const a = new Float64Array(G);
    for (let i = 0; i < G; i++) {
      const d = Math.abs(gx0 + i * cell) - 1.5;
      if (d <= 0) continue;
      const r = Math.min(1, d / 2);
      if (kind === 'hills') a[i] = r * 0.3 * (1 - Math.cos(d * 1.15));
      else if (kind === 'rough') a[i] = r * (0.09 * Math.sin(d * 3.1) + 0.06 * Math.sin(d * 7.3 + 1) + 0.04 * Math.sin(d * 12.7 + 2));
      else if (kind === 'stairs') a[i] = 0.1 * Math.floor(d / 1.25 + 0.5);
      else if (kind === 'slope') a[i] = 0.2 * d;
      else if (kind === 'gaps') a[i] = (d % 2.5) > 2.0 ? -0.3 : 0;
    }
    return a;
  }
  /** ホスト側（描画・計測）で使う、∂L の式と同じ高さの補間 */
  function groundAt(T, x) {
    if (!T) return 0;
    const n = T.ground.length;
    const u = (x - T.gx0) / T.cell;
    const gi = Math.max(0, Math.min(n - 2, Math.floor(u)));
    const f = Math.max(0, Math.min(1, u - gi));
    return T.ground[gi] + (T.ground[gi + 1] - T.ground[gi]) * f;
  }

  /** 地形そのものを勾配で 1 歩動かす。mode 'help' = loss を下げる向き / 'adv' = loss を上げる向き。
   *  grad = ∂loss/∂ground（世界への随伴）。1 歩の最大変位 rate、元の地形 base から ±limit まで。動かしたら true */
  function adaptTerrain(ground, base, grad, mode, opts) {
    opts = opts || {};
    const n = ground.length, rate = opts.rate === undefined ? 0.012 : opts.rate, limit = opts.limit === undefined ? 0.6 : opts.limit;
    let mx = 0;
    for (let i = 0; i < n; i++) { const a = Math.abs(grad[i]); if (a > mx) mx = a; }
    if (!(mx > 1e-14) || !isFinite(mx)) return false;
    const dir = mode === 'help' ? -1 : 1;
    let lo = n, hi = -1;
    for (let i = 0; i < n; i++) {
      const d = dir * rate * grad[i] / mx;
      if (Math.abs(d) < 1e-5) continue;
      ground[i] = Math.max(base[i] - limit, Math.min(base[i] + limit, ground[i] + d));
      if (i < lo) lo = i;
      if (i > hi) hi = i;
    }
    if (hi < 0) return false;
    // 崖にならないよう、動かした範囲を軽くならす
    let prev = ground[Math.max(0, lo - 2)];
    for (let i = Math.max(1, lo - 1); i <= Math.min(n - 2, hi + 1); i++) {
      const cur = ground[i];
      ground[i] = 0.15 * prev + 0.7 * cur + 0.15 * ground[i + 1];
      prev = cur;
    }
    return true;
  }

  AC.worlds = { default: build('go'), minimal: MINIMAL, build, objectives: OBJECTIVES, terrains: TERRAINS, terrain, groundAt, adaptTerrain };
  if (typeof module !== 'undefined' && module.exports) module.exports = AC;
})(typeof globalThis !== 'undefined' ? globalThis : this);
