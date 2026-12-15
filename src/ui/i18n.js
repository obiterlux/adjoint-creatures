/* i18n — every user-facing string of the app, in English and Japanese, in ONE file.
 *
 * Layout of this file (top to bottom):
 *   1. STRINGS.en / STRINGS.ja   UI text keyed by id. `{name}` = placeholder filled by t(key, { name }).
 *                                Some values are HTML (keys ending in `Html`, tips, quests) — keep the tags.
 *   2. TIPS / QUESTS             rotating hints and the 10 "lab notebook" experiments (text only;
 *                                the pass/fail logic is in src/ui/quests.js and never depends on wording).
 *   3. PRESETS_EN / OBJECTIVES_EN / TERRAINS_EN
 *                                English names/notes for the body presets, objectives and terrains.
 *                                The Japanese originals live with the data (src/core/presets.js, src/core/worlds.js).
 *   4. SLIDER_LABELS             ∂L slider labels ("重力" ⇄ "Gravity"), used for the in-source labels and the slider panel.
 *   5. SOURCE_COMMENTS_EN        English for every `// comment` in the built-in world programs.
 *                                The ∂L code itself is NEVER translated: only comments and "label" strings are swapped,
 *                                line by line, so line numbers, the compiled program and its adjoint are identical.
 *   6. DL_ERRORS_EN              regex table turning compiler (DLError) messages into English for display.
 *   7. API                       detect / setLang / t / source / dlError / … (exported as AC.i18n).
 *
 * Works as a plain <script> (no build step) and from Node (require), like the files in src/core/.
 */
(function (g) {
  'use strict';
  const AC = g.AC || (g.AC = {});

  // ───────────────────────── 1. UI strings ─────────────────────────
  const STRINGS = {
    en: {
      // document / header
      'doc.title': 'Adjoint Creatures — Differentiable Physics & Reverse-Mode AD in the Browser',
      'brand.taglineHtml': 'Differentiating physics backward in time to <em>solve</em> how soft bodies walk',
      'lang.title': 'Language / 言語',
      'learn.stop': '⏸ Pause learning',
      'learn.resume': '▶ Resume learning',
      'learn.title': 'Pause / resume learning (weight updates)',
      'inspect.enter': '🔍 Freeze & inspect',
      'inspect.exit': '▶ Resume time',
      'inspect.title': 'Freeze time and step through the current prediction (forward) and its backward pass (the adjoint flowing from future to past)',
      'pose.btn': 'Reset pose',
      'pose.title': 'Put the creature back in its initial pose (the brain is kept)',
      'brain.btn': 'New brain',
      'brain.title': 'Re-initialize the brain (weights) with new random numbers',
      'horizon.label': 'Horizon',
      'horizon.title': 'How many seconds ahead to predict and backpropagate through',
      'horizon.unit': ' s',
      // left panel
      'h.body': 'Body',
      'brush.muscle': 'Muscle',
      'brush.bone': 'Bone',
      'brush.erase': 'Erase',
      'painter.hint': 'Paint cells to draw a body; the creature is reborn with it.',
      'painter.free': 'Free-form body (paint the grid to replace it)',
      'h.consts': 'World constants',
      'h.verify': 'Verification',
      'verify.btn': 'Re-check gradients',
      // mode bar
      'mode.objective': 'Goal',
      'mode.terrain': 'Terrain',
      'sculpt.btn': '✏ Sculpt',
      'sculpt.title': 'Drag on the stage to draw the ground height (press again to go back to grabbing)',
      'terrainLearn.label': 'Learn terrain',
      'terrainLearn.title': 'Deform the terrain itself along ∂loss/∂terrain (the adjoint w.r.t. the world)',
      'tmode.none': 'Off', 'tmode.none.tip': 'Terrain stays fixed',
      'tmode.help': 'Ally', 'tmode.help.tip': 'The terrain slowly deforms to LOWER the creature\'s loss (opposite of ∂loss/∂terrain)',
      'tmode.adv': 'Adversary', 'tmode.adv.tip': 'The terrain slowly deforms to RAISE the creature\'s loss — two gradients in a tug-of-war',
      // view options
      'view.adjoint': 'Adjoint arrows',
      'view.adjoint.title': 'Yellow arrows: −∂loss/∂position (the direction each mass point should have been to score better)',
      'view.ghost': 'Prediction ghosts',
      'view.ghost.title': 'Cyan outlines: where the current brain predicts the body will be 0.2 / 0.4 / 0.6 / 0.8 s ahead',
      'view.twin': 'Untrained self',
      'view.twin.title': 'Purple outline: what the newborn (untrained) brain would do from the same pose. Re-synced every 4 s',
      'view.world': 'World adjoint',
      'view.world.title': 'Send the same backward pass to the world constants and the terrain heights too (◀▶ next to sliders, arrows on the ground)',
      'view.design': 'Body design gradient',
      'view.design.title': 'Adjoint w.r.t. body dimensions: −∂loss/∂rest length per spring. + = longer is better / − = shorter is better',
      'quest.barTitle': 'Click to open/close the list of experiments. Completion is detected automatically from what is on screen',
      // inspect bar
      'ins.back': '◀ Rewind',
      'ins.back.title': 'Future → past: the direction the adjoint flows in backpropagation',
      'ins.fwd': 'Play ▶',
      'ins.fwd.title': 'Past → future: the direction of the forward prediction',
      'ins.close': 'Done',
      // analysis panels
      'an.act': 'Muscle commands (predicted)',
      'an.act.sub': 'muscle × t',
      'an.adj': 'Responsibility ∂loss/∂command',
      'an.adj.sub': 'backprop',
      'an.speed': 'Speed [m/s]',
      'an.speed.sub': 'moving average',
      'an.grad': 'Gradient size (log₁₀)',
      'an.grad.sub': '|∂loss/∂weights|',
      'an.stats': 'Status',
      // right panel
      'tab.src': 'World program',
      'tab.adj': 'Adjoint program',
      'tab.wadj': 'World adjoint',
      'tab.js': 'Generated JS',
      'revert.btn': 'Restore default world',
      'revert.title': 'Go back to the default world program for the current goal',
      'minimal.btn': 'Minimal world (~60 lines)',
      'minimal.title': 'Replace with the ~60-line minimal world (no brain, no terrain) to build up from',
      // mobile banner
      'mobile.text': 'Desktop browser recommended for the full editor & adjoint inspector.',
      'mobile.close': 'Close',
      // compile status / errors
      'status.ok': '✓ Compiled ({ms} ms)  step {step} stmts → adjoint {stepAdj} (with world adjoint {world}) / loss {loss} → adjoint {lossAdj}\n  {nP} weights · {nS} state dims{kept}',
      'status.kept': ' (brain kept)',
      'status.prevWorld': '(still running the last world that compiled)',
      'status.prevBody': '(the stage keeps running the previous body)',
      'status.bodyChanged': '(body replaced; the world keeps running the last program that compiled)',
      'status.internal': 'Internal error: ',
      'err.stateDecl': 'The stage draws and grabs the body through state {n}[N]; please declare it',
      'err.emptyBody': 'The body is empty. Paint at least one cell',
      'err.dt': 'Cannot run with dt = {dt}. dt must be > 0 and ≤ 0.02 (≤ 0 stops time; too coarse makes integration blow up)',
      'err.nP': '{n} weights is too many and would freeze the page. Keep it ≤ 60,000 (shrink dim H)',
      // viewers
      'adj.head1': '// ↓ Reverse-mode adjoint program generated by the compiler from the world program (zero hand-written lines).',
      'adj.head2': '// The L numbers on the left = the world-program line each statement came from (click to jump). Statements built from the line under the cursor light up in yellow.',
      'wadj.head': '// ↓ A second adjoint program (auto-generated): the same world program differentiated w.r.t. its CONSTANTS too.\n// Note the extra += into ∂g, ∂mu, ∂ground[…], ∂rest0[…]. The ◀▶ next to the sliders, the ground arrows,\n// "Learn terrain" and "Body design gradient" all run on this output.\n\n',
      'wadj.fail': '(could not build the world adjoint: {e})',
      'js.head1': '// ↓ JavaScript JIT-generated from the adjoint program (step_adj)\n',
      'js.head2': '\n// ↓ forward (step)\n',
      'gutter.has': '{n} statements of the adjoint program come from this line',
      // sliders
      'slider.oob': 'Outside range {lo}..{hi}. Running with the value written in the editor (moving the slider brings it back in range)',
      'sens.up': '▶ Increasing it would improve the current prediction (lower loss). Darker = stronger effect',
      'sens.down': '◀ Decreasing it would improve the current prediction (lower loss). Darker = stronger effect',
      'sens.note': '(Gradient over a 0.8 s prediction, averaged over the last ~3 s. It flips as the gait changes.)',
      // toasts
      'toast.reborn': 'Reborn with the new body',
      'toast.rollerWup': 'Rolling body: set "Upright weight" to 0',
      'toast.inspectDiverged': 'The prediction diverges, so it cannot be inspected (check the world program or constants)',
      'toast.edge': 'Reached the edge of the world; moved back to the start',
      'toast.ballReset': 'The ball went too far; placed it in front of the body again',
      'toast.blowup': 'Numbers diverged, so the pose was reset (a world constant may be too extreme)',
      'toast.sky': 'Flew off into the sky, so the pose was reset (is gravity reversed?)',
      'toast.rescueFall': 'Loss stalled after a fall; scaling weights by 0.6× to relearn (#{n})',
      'toast.rescueSat': 'Muscle commands saturated (vanishing gradient); scaling weights by 0.6× (#{n})',
      'toast.flip': 'A cell stayed flipped for 5 s; the body was placed again',
      'toast.stallShake': 'Stuck for 4 s; loosened the weights to shake things up',
      'toast.stallReset': 'Still stuck; reset the pose',
      'toast.minimal': 'Switched to the minimal world (no terrain, eyes or brain)',
      'toast.noTerrainArrays': 'This world program has no terrain (const ground[G], cell, gx0)',
      'toast.noTerrain': 'This world program has no terrain',
      'toast.help': 'The terrain is now an ally (dashed line = original terrain)',
      'toast.adv': 'The terrain is now an adversary (dashed line = original terrain)',
      'toast.sculpt': 'Drag on the stage to raise the ground to that height (drag low to dig)',
      'toast.pose': 'Pose reset',
      'toast.brain': 'Brain re-initialized (seed {seed})',
      'toast.quest': '🧪 Lab notebook: "{title}" done',
      'toast.lang': 'Language: English',
      // notes
      'note.minimal': 'Minimal world: no brain, terrain or meters. Clock sine waves drive the muscles directly; loss = −(center-of-mass x). Add lines from here.',
      // inspect
      'ins.axis': 'Adjoint size (max = 1)  yellow |∂pos| max {p}   cyan |∂vel| max {v}   left = now, right = end of prediction',
      'ins.label': 't = +{t} s  |∂pos| {np}',
      'ins.hud': 'Inspecting (time is frozen)   prediction {h} s · loss {loss}\n◀ Rewind: the adjoint of the loss flowing from the end of the prediction (future) back to now (past)\nYellow arrows = the direction this mass point should have been at this moment to score better\nCyan arrows = the same for velocity',
      // verify
      'verify.ad': 'Autodiff vs finite differences (40 steps)\n   AD {ad}\n   FD {fd}\n   rel. error {rel}',
      'verify.jit': 'JIT vs reference interpreter (bounds-checked)\n   max gradient diff {dg}',
      'verify.worldPart': '   ∂/∂{n}  rel. error {rel}',
      'verify.world': 'World adjoint vs finite differences\n{parts}',
      'verify.exc': '✗ Exception during verification: ',
      'verify.diverged': '— (diverged)',
      // line adjoint panel
      'la.hits': '<span class="h">line {ln} → {n} statements of the reverse program</span> (adjoint {rev} · copies {fw}{more}) <span class="go" data-go="adj">▸ show in tab</span>',
      'la.first16': ' · first 16',
      'la.constWait': '<span class="h">line {ln}: world constant {name}</span>\nComputing ∂loss/∂{name}… (the world adjoint is refreshed every 0.14 s{stopped})',
      'la.stopped': '; currently off',
      'la.const': '<span class="h">line {ln}: world constant {name}</span>\n∂loss/∂{name} = <mark>{g}</mark>   (current {h} s prediction · ~3 s moving average)\n',
      'la.constUp': '{name}: increasing it lowers the predicted loss. This is the same backward pass extended to constants — the same as the ◀▶ next to the slider. <span class="go" data-go="wadj">▸ show in World adjoint tab</span>',
      'la.constDown': '{name}: decreasing it lowers the predicted loss. This is the same backward pass extended to constants — the same as the ◀▶ next to the slider. <span class="go" data-go="wadj">▸ show in World adjoint tab</span>',
      'la.hintMap': '<p class="hint">Put the cursor on an expression line inside <b>step</b> / <b>loss</b> to see the reverse-program statements (adjoints) the compiler generated from it. Bright line numbers have adjoints.</p>',
      'la.hintNoMap': '<p class="hint">Put the cursor on a <b>let</b> / <b>var</b> / array-assignment line to see where its adjoint (∂name) accumulates and flows in the generated reverse program.</p>',
      'la.none': '<span class="h">{name} on line {ln}</span>  — its adjoint {token} does not appear in the reverse program (it does not affect the loss, or was optimized away)',
      'la.tok': '<span class="h">adjoint {token} of {name} on line {ln}</span>  — {n} statements of the reverse program{more}',
      'la.first14': ' (first 14)',
      // twin / stage labels
      'twin.inset': 'Untrained self (same start, {t} s)',
      'twin.diff': 'untrained {a} m  /  now {b} m',
      'twin.tag': 'Untrained self',
      'mark.flag': 'flag',
      'mark.flagDrag': 'flag (drag to move)',
      // HUD
      'hud.main': 'Speed {v} m/s    Distance {d} m\n',
      'hud.predNan': 'Prediction {h} s ahead → — (diverging)',
      'hud.pred': 'Prediction {h} s ahead → {sign}{pred} m expected   loss {loss}',
      'hud.paused': 'Learning paused (running the current brain as is)',
      'hud.grow': '\nBody change  spring length {mn}% to +{mx}%',
      'hud.meters': '\nMeters (end of prediction)  {m}',
      'hud.meterIndent': '28',
      'hud.slow': '\nShowing early learning slowly  iteration {it} / {max} (full speed afterwards)',
      'hud.nan': '\n⚠ The prediction diverges (loss is NaN). Check the world program or constants',
      'hud.blow': '\n⚠ The stage keeps diverging and being reset. Check the world program or constants',
      'hud.heavy': '\nLarge brain: learning is thinned out ({ms} ms per iteration)',
      'hud.terrain': '\nTerrain is learning too ({mode})  max deformation {cm} cm',
      'hud.terrainHelp': 'ally: lowering the loss',
      'hud.terrainAdv': 'adversary: raising the loss',
      'hud.terrainGain': '\n    one terrain step changes the predicted loss by {sign}{g} (accepted {pct}%)',
      // stats panel
      'stats.iter': 'Iterations  {v}\n',
      'stats.rate': 'Rate        {v} /s\n',
      'stats.ms': 'Per iter    {v} ms\n',
      'stats.steps': '  = {f} fwd + {b} bwd steps\n',
      'stats.grad': 'Gradient    {v}\n',
      'stats.lr': 'Learn rate  {v}{down}\n',
      'stats.lrDown': ' (lowered after divergence)',
      'stats.ns': 'Mass/spring {n} / {s}\n',
      'stats.muscles': 'Muscles     {n}\n',
      'stats.weights': 'Weights     {n}\n',
      'stats.recover': 'Recoveries  {n}',
      // tips & quests chrome
      'tips.prefix': 'Tip  ',
      'quest.bar': '<b>🧪 Lab notebook {n}/{total}</b>  ',
      'quest.next': 'Next: {title}',
      'quest.all': 'All done. Now rewrite the world program however you like',
      'quest.open': '▾ close',
      'quest.closed': '▸ how-to & list',
      'quest.reset': 'Clear record',
      'quest.reset.title': 'Erase the completion record and start over',
    },
    ja: {
      'doc.title': 'Adjoint Creatures — 物理を逆伝播して歩き方を逆算する生きもの工房',
      'brand.taglineHtml': '物理シミュレーションを時間逆向きに微分して、歩き方を<em>逆算</em>する生きもの',
      'lang.title': 'Language / 言語',
      'learn.stop': '⏸ 学習を止める',
      'learn.resume': '▶ 学習を再開',
      'learn.title': '学習（重みの更新）を止める／再開する',
      'inspect.enter': '🔍 時間を止めて解剖',
      'inspect.exit': '▶ 時間を動かす',
      'inspect.title': '時間を止めて、いまの予知（前進）と、その逆伝播（随伴が未来から過去へ流れる様子）をコマ送りで見る',
      'pose.btn': '姿勢を戻す',
      'pose.title': '生きものを最初の姿勢に戻す（脳はそのまま）',
      'brain.btn': '脳を初期化',
      'brain.title': '脳（重み）を乱数で初期化し直す',
      'horizon.label': '予知',
      'horizon.title': '先を何秒ぶん予測して逆伝播するか',
      'horizon.unit': ' 秒',
      'h.body': '体',
      'brush.muscle': '筋肉',
      'brush.bone': '骨格',
      'brush.erase': '消す',
      'painter.hint': 'マスをなぞって体を描くと、その体で生まれ直します。',
      'painter.free': '自由形の体（なぞると格子の体に描き直せます）',
      'h.consts': '世界の定数',
      'h.verify': '検証',
      'verify.btn': '勾配を検証し直す',
      'mode.objective': '目的',
      'mode.terrain': '地形',
      'sculpt.btn': '✏ なぞって描く',
      'sculpt.title': '舞台をなぞって地面の高さを描く（もう一度押すと、つかむ操作に戻る）',
      'terrainLearn.label': '地形も学ぶ',
      'terrainLearn.title': '∂loss/∂地形（世界への随伴）を使って、地形そのものを勾配で変形させる',
      'tmode.none': 'しない', 'tmode.none.tip': '地形は動かさない',
      'tmode.help': '味方', 'tmode.help.tip': '地形が、生きものの loss を下げる向きに少しずつ変形する（∂loss/∂地形 の逆向き）',
      'tmode.adv': '敵', 'tmode.adv.tip': '地形が、生きものの loss を上げる向きに少しずつ変形する。生きものと地形の勾配どうしの綱引き',
      'view.adjoint': '随伴の矢印',
      'view.adjoint.title': '黄色の矢印: −∂loss/∂位置（その質点がそちらへずれていたら成績が上がった向き）',
      'view.ghost': '予知の残像',
      'view.ghost.title': '水色の輪郭: いまの脳が予知している 0.2 / 0.4 / 0.6 / 0.8 秒先の姿',
      'view.twin': '学習前の自分',
      'view.twin.title': '紫の輪郭: 学習前（生まれたて）の脳が、同じ体勢から動いたらどうなるか。4 秒ごとに本体と同じ体勢へ戻す',
      'view.world': '世界への随伴',
      'view.world.title': '同じ逆伝播を、脳の重みだけでなく世界の定数・地形の高さにまで配る（スライダー横の ◀▶ と、地面の矢印）',
      'view.design': '体の設計勾配',
      'view.design.title': '体の寸法への随伴: ばねごとの −∂loss/∂自然長。＋ = 長いほど成績が上がる / − = 短いほど上がる',
      'quest.barTitle': 'クリックで実験の一覧とやり方を開く／閉じる。達成は画面の状態から自動で判定します',
      'ins.back': '◀ 逆再生',
      'ins.back.title': '未来 → 過去へ。逆伝播で随伴が流れる向き',
      'ins.fwd': '再生 ▶',
      'ins.fwd.title': '過去 → 未来へ。予知（前進計算）の向き',
      'ins.close': '解剖を終える',
      'an.act': '筋肉への指令（予知）',
      'an.act.sub': '筋肉 × 時間',
      'an.adj': 'その責任 ∂loss/∂指令',
      'an.adj.sub': '逆伝播',
      'an.speed': '速さ [m/s]',
      'an.speed.sub': '直近の移動平均',
      'an.grad': '勾配の大きさ (log₁₀)',
      'an.grad.sub': '|∂loss/∂重み|',
      'an.stats': '状態',
      'tab.src': '世界プログラム',
      'tab.adj': '随伴プログラム',
      'tab.wadj': '世界への随伴',
      'tab.js': '生成 JS',
      'revert.btn': '既定の世界に戻す',
      'revert.title': 'いま選んでいる目的の、既定の世界プログラムに戻す',
      'minimal.btn': '最小の世界（約 60 行）',
      'minimal.title': '脳も地形も無い、約 60 行の最小の世界プログラムに差し替える（ここから書き足していける）',
      'mobile.text': 'エディタと随伴の解剖をすべて使うには、PC のブラウザがおすすめです。',
      'mobile.close': '閉じる',
      'status.ok': '✓ コンパイル成功（{ms} ms）  step {step} 文 → 随伴 {stepAdj} 文（世界への随伴つき {world} 文）／ loss {loss} 文 → 随伴 {lossAdj} 文\n  重み {nP} 個・状態 {nS} 次元{kept}',
      'status.kept': '（脳は引き継ぎ）',
      'status.prevWorld': '（直前の世界のまま動かし続けています）',
      'status.prevBody': '（舞台は前の体のまま動いています）',
      'status.bodyChanged': '（体は替えました。世界は直前に通った文のまま動いています）',
      'status.internal': '内部エラー: ',
      'err.stateDecl': '舞台が描画と操作に使うため、state {n}[N] の宣言が必要です',
      'err.emptyBody': '体が空です。マスを 1 つ以上描いてください',
      'err.dt': 'dt = {dt} では動かせません。dt は 0 より大きく 0.02 以下にしてください（0 以下では時間が進まず、粗すぎると積分が発散します）',
      'err.nP': '重みが {n} 個あります。画面が止まるので 60,000 個以下にしてください（dim H を小さく）',
      'adj.head1': '// ↓ コンパイラが世界プログラムから自動生成した随伴（逆向き）プログラム。人は 1 行も書いていません。',
      'adj.head2': '// 左の L 番号 = その文の元になった世界プログラムの行（押すとその行へ飛びます）。世界プログラム側でカーソルを置いた行から作られた文は黄色く光ります。',
      'wadj.head': '// ↓ 同じ世界プログラムを「定数についても」微分した、もう 1 本の随伴プログラム（自動生成）。\n// ∂g・∂mu・∂ground[…]・∂rest0[…] などへの += が増えています。スライダー横の ◀▶、地面の矢印、\n// 「地形も学ぶ」「体の設計勾配」はこの出力で動いています。\n\n',
      'wadj.fail': '（世界への随伴を作れませんでした: {e}）',
      'js.head1': '// ↓ 随伴プログラムから JIT 生成された JavaScript（step_adj）\n',
      'js.head2': '\n// ↓ 前進（step）\n',
      'gutter.has': 'この行から随伴プログラムの {n} 文が作られています',
      'slider.oob': 'range {lo}..{hi} の外の値です。エディタに書いた値のまま動いています（つまみを動かすと範囲内に戻ります）',
      'sens.up': '▶ 大きくすると、いまの予知の成績（loss）が良くなる向き。濃いほど効きが大きい',
      'sens.down': '◀ 小さくすると、いまの予知の成績（loss）が良くなる向き。濃いほど効きが大きい',
      'sens.note': '（直近 約 3 秒の、0.8 秒先までの予知に限った勾配です。歩調が変われば向きも変わります）',
      'toast.reborn': '新しい体で生まれ直しました',
      'toast.rollerWup': '転がる体なので「姿勢を保つ重み」を 0 にしました',
      'toast.inspectDiverged': '予知が発散しているので解剖できません（世界プログラムか定数を見直してください）',
      'toast.edge': '世界の端まで来たので、出発点へ戻しました',
      'toast.ballReset': 'ボールが遠くへ行ったので、体の前に置き直しました',
      'toast.blowup': '数値が発散したので姿勢を戻しました（世界の定数が極端すぎるかもしれません）',
      'toast.sky': '空のかなたへ飛んでいったので、姿勢を戻しました（重力が逆向きになっていませんか）',
      'toast.rescueFall': '転倒や失速から loss が戻らないので、重みを 0.6 倍にゆるめて学び直します（{n} 回目）',
      'toast.rescueSat': '筋肉の指令が飽和して勾配が消えたので、重みを 0.6 倍にゆるめました（固まり対策 {n} 回目）',
      'toast.flip': 'セルが裏返ったまま 5 秒たったので、体を置き直しました',
      'toast.stallShake': '4 秒動けなかったので、重みをゆるめて揺さぶりました',
      'toast.stallReset': '行き詰まったままなので、姿勢を戻しました',
      'toast.minimal': '最小の世界に差し替えました（地形・目・脳なし）',
      'toast.noTerrainArrays': 'この世界プログラムには地形（const ground[G], cell, gx0）がありません',
      'toast.noTerrain': 'この世界プログラムには地形がありません',
      'toast.help': '地形が味方になりました（破線が元の地形）',
      'toast.adv': '地形が敵になりました（破線が元の地形）',
      'toast.sculpt': '舞台をなぞると、その高さに地面が盛り上がります（低い所をなぞれば掘れます）',
      'toast.pose': '姿勢を戻しました',
      'toast.brain': '脳を初期化しました（乱数の種 {seed}）',
      'toast.quest': '🧪 実験ノート: 「{title}」を達成',
      'toast.lang': '表示言語: 日本語',
      'note.minimal': '最小の世界: 脳・地形・計器なし。体内時計の正弦波を筋肉へ直結し、loss は −(重心の x 座標)。ここから行を足していけます。',
      'ins.axis': '随伴の大きさ（最大=1）  黄 |∂位置| 最大 {p}   水色 |∂速度| 最大 {v}   左=いま 右=予知の終わり',
      'ins.label': 't = +{t} 秒  |∂位置| {np}',
      'ins.hud': '解剖中（時間は止まっています）   予知 {h} 秒ぶん・loss {loss}\n◀ 逆再生: loss の随伴が、予知の終わり（未来）から、いま（過去）へ流れてくる様子\n黄の矢印 = この瞬間、その質点がそちらへずれていたら成績が上がった向き\n水色の矢印 = 速度についての同じもの',
      'verify.ad': '自動微分 vs 有限差分（40 ステップ）\n   AD {ad}\n   FD {fd}\n   相対誤差 {rel}',
      'verify.jit': 'JIT vs 参照インタプリタ（境界検査つき）\n   勾配の最大差 {dg}',
      'verify.worldPart': '   ∂/∂{n}  相対誤差 {rel}',
      'verify.world': '世界への随伴 vs 有限差分\n{parts}',
      'verify.exc': '✗ 検証で例外: ',
      'verify.diverged': '—（発散）',
      'la.hits': '<span class="h">{ln} 行目 → 逆向きプログラムの {n} 文</span>（随伴 {rev}・写し {fw}{more}） <span class="go" data-go="adj">▸ タブで見る</span>',
      'la.first16': '・先頭 16 文',
      'la.constWait': '<span class="h">{ln} 行目: 世界の定数 {name}</span>\n∂loss/∂{name} を計算中…（世界への随伴は 0.14 秒ごとに取り直します{stopped}）',
      'la.stopped': '。いまは止まっています',
      'la.const': '<span class="h">{ln} 行目: 世界の定数 {name}</span>\n∂loss/∂{name} = <mark>{g}</mark>   （いまの予知 {h} 秒ぶん・直近 約 3 秒の移動平均）\n',
      'la.constUp': '{name} を大きくすると、いまの予知の loss が下がる向き。同じ逆伝播を定数まで配った値で、スライダー横の ◀▶ と同じ物です。 <span class="go" data-go="wadj">▸ 世界への随伴のタブで見る</span>',
      'la.constDown': '{name} を小さくすると、いまの予知の loss が下がる向き。同じ逆伝播を定数まで配った値で、スライダー横の ◀▶ と同じ物です。 <span class="go" data-go="wadj">▸ 世界への随伴のタブで見る</span>',
      'la.hintMap': '<p class="hint">カーソルを <b>step</b> / <b>loss</b> の中の式の行に置くと、その行からコンパイラが自動生成した逆向きプログラムの文（随伴）をここに表示します。行番号が明るい行が、随伴を持つ行です。</p>',
      'la.hintNoMap': '<p class="hint">カーソルを <b>let</b> / <b>var</b> / 配列への代入の行に置くと、その値の随伴（∂名前）が、自動生成された逆向きプログラムのどこで積み上がり、どこへ配られるかをここに表示します。</p>',
      'la.none': '<span class="h">{ln} 行目の {name}</span>  — 随伴 {token} は逆向きプログラムに現れません（loss に効かない値か、最適化で消えた値です）',
      'la.tok': '<span class="h">{ln} 行目の {name} の随伴 {token}</span>  — 逆向きプログラムの {n} 文{more}',
      'la.first14': '（先頭 14 文）',
      'twin.inset': '学習前の自分（同じ体勢から {t} 秒）',
      'twin.diff': '学習前 {a} m　／　いま {b} m',
      'twin.tag': '学習前の自分',
      'mark.flag': '旗',
      'mark.flagDrag': '旗（ドラッグで動かせます）',
      'hud.main': '速さ {v} m/s    進んだ距離 {d} m\n',
      'hud.predNan': '予知 {h} 秒先 → —（発散中）',
      'hud.pred': '予知 {h} 秒先 → {sign}{pred} m の見込み   loss {loss}',
      'hud.paused': '学習は停止中（いまの脳のまま動いています）',
      'hud.grow': '\n体つきの変化  ばねの長さ {mn}% 〜 +{mx}%',
      'hud.meters': '\n計器（予知の終わり）  {m}',
      'hud.meterIndent': '22',
      'hud.slow': '\n学習の立ち上がりをゆっくり再生中  反復 {it} / {max}（このあと全速）',
      'hud.nan': '\n⚠ 予知が発散しています（loss が NaN）。世界プログラムか定数を見直してください',
      'hud.blow': '\n⚠ 舞台の状態が発散して、置き直しをくり返しています。世界プログラムか定数を見直してください',
      'hud.heavy': '\n脳が大きいので学習を間引いています（1 反復 {ms} ms）',
      'hud.terrain': '\n地形も学習中（{mode}）  変形 最大 {cm} cm',
      'hud.terrainHelp': '味方: loss を下げる向き',
      'hud.terrainAdv': '敵: loss を上げる向き',
      'hud.terrainGain': '\n    地形の一歩で予知の loss {sign}{g}（採用 {pct}%）',
      'stats.iter': '反復      {v}\n',
      'stats.rate': '学習速度  {v} 回/秒\n',
      'stats.ms': '1 反復    {v} ms\n',
      'stats.steps': '  = 前進 {f} + 後退 {b} 歩\n',
      'stats.grad': '勾配      {v}\n',
      'stats.lr': '学習率    {v}{down}\n',
      'stats.lrDown': '（発散のため下げ中）',
      'stats.ns': '質点/ばね {n} / {s}\n',
      'stats.muscles': '筋肉      {n} 本\n',
      'stats.weights': '重み      {n} 個\n',
      'stats.recover': '発散回復  {n} 回',
      'tips.prefix': 'ヒント  ',
      'quest.bar': '<b>🧪 実験ノート {n}/{total}</b>　',
      'quest.next': '次の実験: {title}',
      'quest.all': 'すべて達成。あとは世界プログラムを好きに書き換えてください',
      'quest.open': '▾ 閉じる',
      'quest.closed': '▸ やり方と一覧',
      'quest.reset': '記録を消す',
      'quest.reset.title': '達成の記録を消して最初からやり直す',
    },
  };

  // ───────────────────────── 2. tips & lab-notebook text ─────────────────────────
  const TIPS = {
    en: [
      '<b>Grab</b>  Drag the creature to pull or lift it. Let go and it relearns from that pose',
      '<b>Yellow arrows</b>  −∂loss/∂position: backprop\'s answer to "which way should this point have been?"',
      '<b>Draw a body</b>  Paint the grid on the left and the creature is reborn with it (red = muscle, blue = bone)',
      '<b>Goal</b>  Switching the goal swaps a few lines of the loss and the whole adjoint program is rebuilt',
      '<b>Ground arrows</b>  Adjoint w.r.t. terrain. Green ↑ = higher here would help, red ↓ = lower would help',
      '<b>Learn terrain → Adversary</b>  The ground follows the gradient to trip up the creature',
      '<b>Freeze & inspect</b>  Freeze the 0.8 s prediction and rewind the adjoint flowing from future to past',
      '<b>Rewrite the world</b>  The program on the right is editable. Try changing -gone to gone in loss, or tau to 0.2',
      '<b>◀▶ next to sliders</b>  ∂loss/∂constant: which way to move that constant to score better',
    ],
    ja: [
      '<b>つかむ</b>  生きものをドラッグすると、引っ張ったり持ち上げたりできます。離すと、その体勢から学び直します',
      '<b>黄色の矢印</b>  −∂loss/∂位置。その質点がそちらへずれていたら成績が上がった、という逆伝播の答え',
      '<b>体を描く</b>  左のマス絵をなぞると、その体で生まれ直します（赤 = 筋肉、青 = 骨格）',
      '<b>目的</b>  上の「目的」を変えると loss の数行が差し替わり、随伴プログラムごと作り直されます',
      '<b>地面の矢印</b>  地形への随伴。緑 ↑ はそこが高いほど、赤 ↓ は低いほど、いまの予知の成績が上がる',
      '<b>地形も学ぶ → 敵</b>  地形が勾配に従って、生きものの邪魔をする形へ少しずつ変形します',
      '<b>時間を止めて解剖</b>  予知の 0.8 秒を止めて、随伴が未来から過去へ流れる様子を逆再生できます',
      '<b>世界を書き換える</b>  右のプログラムは編集できます。例: loss の -gone を gone にする、tau を 0.2 にする',
      '<b>スライダー横の ◀▶</b>  ∂loss/∂定数。その定数をどちらへ動かすと成績が上がるか',
    ],
  };

  /** Lab notebook: title + how (HTML). Ids must match src/ui/quests.js. */
  const QUESTS = {
    en: {
      walk: { title: 'Watch a random brain learn to walk',
        how: 'Leave it alone until it travels 10 m from a random brain. The purple outline is its untrained self.' },
      flip: { title: 'Invert the goal with one character',
        how: 'With the goal "Move right", change <code>-gone</code> to <code>gone</code> on the loss line at the end of the world program. Within seconds it walks backward.' },
      inspect: { title: 'Watch gradients flow from future to past',
        how: 'Press "🔍 Freeze & inspect" at the top and watch "◀ Rewind" to the end. Yellow arrows show the adjoint (∂loss/∂position).' },
      line: { title: 'Inspect one line of generated autodiff',
        how: 'Put the cursor on an expression line inside step (bright line number) and press "▸ show in tab" below. The highlighted statements were generated by the compiler from that single line.' },
      moon: { title: 'Jump on the Moon',
        how: 'Set the goal to "Jump high" and gravity to 3 or less. Done when the center of mass is more than 2.5 m above the ground.' },
      body: { title: 'Make your own creature walk',
        how: 'Repaint the body on the left grid (red = muscle, blue = bone) and reach 1.5 m/s with it.' },
      climb: { title: 'Climb the ground it can see',
        how: 'Set the terrain to "Uphill" or "Stairs" and climb to a height of 3 m. The brain sees the ground ahead and behind through 6 eyes.' },
      ball: { title: 'Make it push a ball',
        how: 'Set the goal to "Push the ball". The ball is ~40 lines of physics added to the world program; gradients flow through the contacts. Done when the ball has moved 8 m (drag the ball to reposition it).' },
      adv: { title: 'Make the terrain fight back',
        how: 'Set "Learn terrain" to "Adversary". Done if it keeps moving at 0.5 m/s or more while the ground warps by 5 cm or more to raise its loss.' },
      law: { title: 'Add a law of physics in one line',
        how: 'Add <code>const buoy = 0 range 0..15 "Buoyancy"</code> next to the constants and append <code>+ buoy</code> to the <code>let ay = …</code> expression. A new slider appears, complete with its ∂loss/∂buoy ◀▶.' },
    },
    ja: {
      walk: { title: '歩き方を逆算させる',
        how: '何もしなくてよい。乱数の脳から始めて 10 m 進むまで見守る。紫の影は「学習前の自分」。' },
      flip: { title: '目的を 1 文字で反転する',
        how: '目的「右へ進む」のまま、世界プログラムの最後にある loss の行の <code>-gone</code> を <code>gone</code> に書き換える。数秒で後ろ向きに歩き出す。' },
      inspect: { title: '勾配が未来から過去へ流れるのを見る',
        how: '上の「🔍 時間を止めて解剖」を押し、「◀ 逆再生」を最後まで見る。黄色い矢印が随伴（∂loss/∂位置）。' },
      line: { title: 'コンパイラの仕事を 1 行だけ覗く',
        how: '世界プログラムの step の中の式の行（行番号が明るい行）にカーソルを置き、下に出る「▸ タブで見る」を押す。光った文が、その 1 行からコンパイラが作った逆向きの文。' },
      moon: { title: '月面で跳ぶ',
        how: '目的を「高く跳ぶ」にして、重力のスライダーを 3 以下へ。重心が地面から 2.5 m を超えたら達成。' },
      body: { title: '自分で描いた生きものを歩かせる',
        how: '左のマス絵をなぞって体を描き替え（赤 = 筋肉、青 = 骨格）、その体で 1.5 m/s を出す。' },
      climb: { title: '見えている地面を登る',
        how: '地形を「上り坂」か「階段」にして、3 m の高さまで登らせる。脳は 6 個の目で前後の地面の高さを見ている。' },
      ball: { title: 'ボールを運ばせる',
        how: '目的を「ボールを運ぶ」に。ボールは世界プログラムに足した 40 行の物理で、接触を通して逆伝播する。ボールが 8 m 運ばれたら達成（ボールはドラッグで置き直せる）。' },
      adv: { title: '世界を敵に回す',
        how: '「地形も学ぶ」を「敵」に。地面が loss を上げる向きへ 5 cm 以上うねっても、0.5 m/s 以上で進み続けたら達成。' },
      law: { title: '物理法則を 1 行足す',
        how: '世界プログラムの定数の所に <code>const buoy = 0 range 0..15 "浮力"</code> を足し、<code>let ay = …</code> の式の末尾に <code>+ buoy</code> と書く。新しいスライダーが生え、∂loss/∂buoy の ◀▶ も付く。' },
    },
  };

  // ───────────────────────── 3. presets / objectives / terrains (English) ─────────────────────────
  // Japanese originals: src/core/presets.js (label, note) and src/core/worlds.js (label, note, head).
  const PRESETS_EN = {
    galloper: { label: 'Galloper', note: 'Two legs under a torso.' },
    inchworm: { label: 'Inchworm', note: 'A row of 5 all-muscle cells.' },
    biped: { label: 'Biped', note: 'Two legs with a head.' },
    hopper: { label: 'Hopper', note: 'A tall box.' },
    wheel: { label: 'Wheel', note: 'Free-form. Hub + 8 rim points, spokes are muscles. The gentlest gradients we measured (median gradient norm 3e1 vs 1e3 for hopper); rolling gaits emerge easily.' },
    onigiri: { label: 'Onigiri', note: 'Free-form triangle (3 corners + 3 edge midpoints + center). Smallest and fastest (7 masses, ~5 ms/iteration); rolls about 3 turns pivoting on its corners.' },
    truss: { label: 'Truss', note: 'Free-form girder of triangles (top and bottom chords are muscles). Moves with only 15 springs.' },
    starfish: { label: 'Starfish', note: 'Free-form. Pentagon core with 5 arms (the arms are muscles). Slowest of the set (1.8–2.4 m in 150 iterations with default settings).' },
    dog: { label: 'Dog', note: 'Grid. 4-cell torso + front and back legs + a head in front. Among the farthest (4–5 m in 400 iterations).' },
    caterpillar: { label: 'Caterpillar', note: 'Grid. Long torso on 3 legs (22 masses, 51 springs). Checks that large bodies do not diverge.' },
    pogo: { label: 'Pogo', note: 'Grid. T-shape (heavy head + one leg).' },
    slug: { label: 'Slug', note: 'Grid. 2 × 6 all-muscle cells (21 masses, 56 springs, ~11 ms/iteration). Flexes its whole body to leap.' },
    scorpion: { label: 'Scorpion', note: 'Grid. 5-cell torso flat on the ground + a raised 2-cell hump at the front.' },
    tower: { label: 'Tower', note: 'Grid. A 4-cell-tall tower. Many seeds move forward while tumbling.' },
  };
  const OBJECTIVES_EN = {
    go: { label: 'Move right', note: 'Distance the center of mass moves right during the prediction (meter gone), minus penalties for tilting, crushing and muscle overuse.',
      head: 'Goal: distance moved right during the prediction (+ penalties for tilt, crush and muscle effort)' },
    back: { label: 'Move left', note: 'Flip one sign in the loss. The adjoint program is rebuilt and the gait is worked out again in reverse.',
      head: 'Goal: distance moved left during the prediction' },
    flag: { label: 'Chase the flag', note: 'Click or drag on the stage to move the flag; it heads for it again. The direction to the flag is also a brain input.',
      head: 'Goal: be close to the flag (goal) at the end of the prediction' },
    jump: { label: 'Jump high', note: 'Raise a "soft maximum" of the center-of-mass height (log-mean-exp with sharpness 3, between mean and max). Change the 3 to 12 to make it closer to the max.',
      head: 'Goal: make the highest moment of the center of mass during the prediction as high as possible' },
    eco: { label: 'Move efficiently', note: 'Same formula as "Move right" but the weight on muscle usage (meter effort) is tripled. Expect gaits that use small forces.',
      head: 'Goal: move right, with a strong penalty on muscle usage (effort)' },
    tall: { label: 'Stand tall', note: 'Hold the highest possible posture in place. Moving around (time-averaged squared speed) is penalized.',
      head: 'Goal: raise the time-averaged height of the center of mass (moving around is penalized)' },
    spin: { label: 'Spin', note: 'Integrates angular velocity about the center of mass; more clockwise turning is better. Try the wheel or onigiri.',
      head: 'Goal: spin clockwise as much as possible during the prediction' },
    morph: { label: 'Evolve body', note: 'The springs\' rest lengths become learnable parameters. The body shape changes along the gradient together with the gait.',
      head: 'Goal: move right (also learning the body shape, grow)' },
    ball: { label: 'Push the ball', note: 'The ball is ~40 lines of physics added to the world program. Backprop through its contacts with the mass points works out how to push it (you can grab the ball too).',
      head: 'Goal: distance the ball moves right during the prediction (+ staying behind the ball, to its left)' },
  };
  const TERRAINS_EN = { flat: 'Flat', hills: 'Hills', rough: 'Rough', stairs: 'Stairs', slope: 'Uphill', gaps: 'Gaps' };

  // ───────────────────────── 4. ∂L slider labels ─────────────────────────
  const SLIDER_LABELS = [
    ['重力', 'Gravity'],
    ['地面の摩擦', 'Ground friction'],
    ['風（右が正）', 'Wind (+right)'],
    ['ばねの硬さ', 'Spring stiffness'],
    ['ばねの減衰', 'Damping'],
    ['空気抵抗', 'Air drag'],
    ['体内時計の速さ', 'Clock speed'],
    ['筋肉の伸縮幅', 'Muscle stroke'],
    ['筋肉の応答遅れ', 'Muscle lag'],
    ['姿勢を保つ重み', 'Upright weight'],
    ['形を保つ重み', 'Shape weight'],
    ['省エネの重み', 'Effort weight'],
    ['ボールの重さ', 'Ball mass'],
    ['浮力', 'Buoyancy'],
  ];

  // ───────────────────────── 5. comments of the built-in world programs ─────────────────────────
  // Key = Japanese comment text after `//` (trimmed). Objective section heads ("---- 目的: … ----")
  // are generated from OBJECTIVES_EN[id].head below. Keep each English comment on ONE line, and never put
  // the substring "-gone" or "loss {" inside a comment (the lab notebook looks at the loss block text).
  const SOURCE_COMMENTS_EN = {
    // minimal world
    '===== 最小の世界（約 60 行）=====': '===== Minimal world (~60 lines) =====',
    '脳なし・地形なし。体内時計の正弦波を筋肉へ直結しただけの、いちばん小さい「歩ける世界」です。': 'No brain, no terrain: clock sine waves wired straight to the muscles. The smallest world that can walk.',
    '学ぶのは A（どの筋肉を、どの位相で、どれだけ動かすか）だけ。ここから行を足していけます。': 'Only A is learned (which muscle moves at which phase, by how much). Add lines from here.',
    '地面が返す法線インパルス': 'normal impulse from the ground',
    'クーロン摩擦': 'Coulomb friction',
    '---- 目的: 予知の終わりに重心がどれだけ右にいるか ----': '---- Goal: how far right the center of mass is at the end of the prediction ----',
    // default world
    '===== 世界プログラム（∂L 言語）=====': '===== World program (∂L language) =====',
    '物理法則・脳・目的関数がすべてここに書いてあります。書き換えると、': 'Physics, brain and objective are all written here. Edit it and',
    'コンパイラが逆モード自動微分で「随伴プログラム」を作り直し、生きものはその世界で学び直します。': 'the compiler rebuilds the adjoint program by reverse-mode AD; the creature relearns in the new world.',
    '質点の数・ばねの数（体の形から決まる）': 'number of mass points / springs (set by the body shape)',
    '体内時計（位相のずれた正弦波）の本数': 'number of internal clocks (phase-shifted sine waves)',
    '脳の隠れ層の大きさ': 'hidden layer size of the brain',
    '目の数（重心の前後の地面を見る）': 'number of eyes (looking at the ground around the center of mass)',
    '地形の標本数': 'number of terrain samples',
    '力 = drag × (wind − 速度)。空気抵抗が 0 だと風も効かない': 'force = drag × (wind − velocity); no drag means no wind',
    '体のつながりと基準姿勢（ホストが体の形から与える）': 'body connectivity and reference pose (given by the host from the body shape)',
    '地形: 高さの標本列（舞台でなぞって描ける）。左端 gx0 から cell メートルおき': 'terrain: height samples (sculpt them on the stage), every cell meters from gx0',
    'マウスでつかむ力（学習中は grab = -1）': 'mouse grab force (grab = -1 while learning)',
    '脳: 体内時計 + 体性感覚 + 傾き + 目 → 隠れ層 → 各筋肉への指令': 'brain: clocks + body sense + tilt + eyes → hidden layer → command per muscle',
    '筋肉の活動（指令に遅れてついていく）': 'muscle activation (follows the command with a lag)',
    '計器（試行の頭で 0 に戻る状態）: 進んだ距離・姿勢の崩れ・体のつぶれ・筋肉の使用量を、予知のあいだ積分する': 'meters (state reset to 0 each rollout): distance, tilt, crush and muscle effort integrated over the prediction',
    '---- 感覚 1: 重心 ----': '---- sense 1: center of mass ----',
    '---- 感覚 2: 体の傾きと、つぶれ具合（基準姿勢 rx, ry を回して重ねる 2 次元のプロクラステス）----': '---- sense 2: tilt and crush (2-D Procrustes fit of the reference pose rx, ry) ----',
    'いちばん合う向きに重ねても残る、形のずれの 2 乗平均': 'mean squared shape error left after the best rotation',
    '---- 感覚 3: 目（重心の前後 6 点の地面の高さ。重心から見た相対値）----': '---- sense 3: eyes (ground height at 6 points around the center of mass, relative to it) ----',
    '---- 脳 ----': '---- brain ----',
    '---- 筋肉: 指令 cmd に時定数 tau で遅れてついていく（急には縮めない）----': '---- muscles: follow the command cmd with time constant tau (no instant contraction) ----',
    '---- ばねと筋肉 ----': '---- springs and muscles ----',
    '---- 積分と接地（地形の法線に沿った速度レベルの接触 + クーロン摩擦）----': '---- integration and contact (velocity-level contact along the terrain normal + Coulomb friction) ----',
    '足もとの地面: 高さ hgt と法線 (nx, ny)': 'ground underfoot: height hgt and normal (nx, ny)',
    '法線方向の速度': 'normal velocity',
    '接線方向の速度': 'tangential velocity',
    'めり込みを押し戻す速さ（3 mm の遊びを残す）': 'push-out speed for penetration (leaves 3 mm of slack)',
    '摩擦が打ち消せる上限': 'max velocity friction can cancel',
    '重心がこの 1 歩で右へ進んだ距離': 'distance the center of mass moved right this step',
    // objective-specific
    '旗の位置（舞台でドラッグできる）と、旗の向きを感じる重み': 'flag position (drag it on the stage) and weights that sense its direction',
    '旗のそばでだけ、動き回ることを減点': 'penalize moving around only near the flag',
    '高さのなめらかな最大値を作るための計器': 'meters for a soft maximum of the height',
    '---- 計器: exp(3·高さ) の時間積分 ----': '---- meters: time integral of exp(3·height) ----',
    '---- 計器: 重心の高さと、速さの 2 乗の時間積分 ----': '---- meters: time integrals of height and squared speed ----',
    '回った角度の計器': 'meter for the angle turned',
    '---- 計器: 重心まわりの角速度（角運動量 / 基準の姿勢の慣性モーメント R2）の時間積分 ----': '---- meter: time integral of angular velocity about the center of mass (angular momentum / reference inertia R2) ----',
    '分母を「いまの慣性」にすると、体を潰して慣性を小さくするだけで角速度を稼げてしまうので、基準の姿勢の値で割る': 'divide by the reference inertia: dividing by the current one lets the body cheat by curling up',
    '形を保つ項が無いと、体を潰して慣性モーメントを小さくし「回った角度」を稼ぐ抜け道が勝つ': 'without the shape term, curling up to shrink inertia and inflate the turn angle wins',
    '体つき: 各ばねの自然長を ±35% まで伸び縮みさせる学習パラメータ': 'body shape: learnable stretch of each spring rest length, up to ±35%',
    'ボール: 円 1 個。位置と速度を状態に持ち、進んだ距離を計器 bgone に積分する': 'ball: one circle with position and velocity as state; distance integrated into meter bgone',
    '半径': 'radius',
    '質点がめり込んだ時に押し返す硬さ': 'stiffness pushing back penetrating mass points',
    '転がり抵抗': 'rolling resistance',
    'ボールの方向を感じる重み': 'weights that sense the ball direction',
    '---- ボールとの接触: 半径より近い質点を、めり込みに比例して押し返す（反作用はボールへ）----': '---- ball contact: push mass points inside the radius out, proportional to depth (reaction goes to the ball) ----',
    '---- ボールの運動: 質点からの反作用 + 重力、地面（同じ高さ場）との接触、転がり抵抗 ----': '---- ball motion: reactions from mass points + gravity, contact with the same ground, rolling resistance ----',
    'ボールが右へ進んだ距離。ボールに触れていない間も勾配が出るよう、「ボールの左うしろ」からの距離も減点する': 'ball travel to the right; distance from "behind the ball" is also penalized so there is a gradient before contact',
  };

  // ───────────────────────── 6. compiler messages → English ─────────────────────────
  // Order matters: more specific patterns first. Unmatched messages are shown as is.
  const WHAT_EN = { 'ループ変数': 'loop variable', 'let 変数': 'let variable', 'var 変数': 'var variable' };
  const what = s => { const m = /^配列 '(.+)' ?$/.exec(s.trim()); return m ? `array '${m[1]}'` : (WHAT_EN[s] || s); };
  const desc = s => (s === 'プログラムの終端' ? 'end of program' : s);
  const art = s => (/^[aeiou]/i.test(s) ? 'an ' : 'a ') + s;
  const DL_ERRORS_EN = [
    // lexer / parser
    [/^コメント \/\* が閉じていません$/, () => 'Unclosed comment /*'],
    [/^数値の直後に識別子は書けません$/, () => 'An identifier cannot directly follow a number'],
    [/^数値が大きすぎます$/, () => 'Number is too large'],
    [/^整数リテラルが大きすぎます（小数点を付けて float にしてください）$/, () => 'Integer literal is too large (add a decimal point to make it a float)'],
    [/^文字列が閉じていません$/, () => 'Unclosed string'],
    [/^全角の '(.+)' は使えません。半角の '(.+)' を使ってください$/, (a, b) => `Full-width '${a}' is not allowed; use ASCII '${b}'`],
    [/^解釈できない文字 '(.+)'$/, a => `Unexpected character '${a}'`],
    [/^(.+?)の名前が必要ですが (.+) があります$/, (w, d) => `Expected ${art(what(w))} name but found ${desc(d)}`],
    [/^(.+?)の名前に ' は付けられません$/, w => `${art(what(w)).replace(/^a/, 'A')} name cannot have '`],
    [/^'(.+?)' は予約語なので(.+?)の名前に使えません$/, (a, w) => `'${a}' is a reserved word and cannot be used as ${art(what(w))} name`],
    [/^'(.+?)' が必要ですが (.+) があります$/, (a, d) => `Expected '${a}' but found ${desc(d)}`],
    [/^式や入れ子が深すぎます（上限 600 段）$/, () => 'Expression or nesting is too deep (limit: 600 levels)'],
    [/^プログラムが大きすぎます$/, () => 'Program is too large'],
    [/^式の中に予約語 '(.+?)' は書けません$/, a => `Reserved word '${a}' cannot appear in an expression`],
    [/^関数名に ' は付けられません$/, () => "A function name cannot have '"],
    [/^式が必要ですが (.+) があります$/, d => `Expected an expression but found ${desc(d)}`],
    [/^'}' が足りません$/, () => "Missing '}'"],
    [/^ここに '(.+?)' は書けません（宣言はブロックの外に書きます）$/, a => `'${a}' is not allowed here (declarations go outside blocks)`],
    [/^代入演算子 \(= \+= -=\) が必要ですが (.+) があります$/, d => `Expected an assignment operator (= += -=) but found ${desc(d)}`],
    [/^文が必要ですが (.+) があります$/, d => `Expected a statement but found ${desc(d)}`],
    [/^配列は 2 次元までです$/, () => 'Arrays have at most 2 dimensions'],
    [/^型は int か float です$/, () => 'Type must be int or float'],
    [/^(.+?) ブロックが 2 回書かれています$/, a => `The ${a} block appears twice`],
    [/^宣言 \(dim\/const\/param\/state\/meter\/temp\) か step\/loss ブロックが必要ですが (.+) があります$/, d => `Expected a declaration (dim/const/param/state/meter/temp) or a step/loss block but found ${desc(d)}`],
    // constant expressions / declarations
    [/^定数式に配列は使えません$/, () => 'Arrays cannot be used in a constant expression'],
    [/^定数式の中の '(.+?)' は dim ではありません$/, a => `'${a}' in a constant expression is not a dim`],
    [/^定数式に ! は使えません$/, () => "'!' cannot be used in a constant expression"],
    [/^定数式に '(.+?)' は使えません$/, a => `'${a}' cannot be used in a constant expression`],
    [/^定数式で関数 '(.+?)' は使えません$/, a => `Function '${a}' cannot be used in a constant expression`],
    [/^(.+?)\(\) の引数は (\d+) 個です$/, (f, n) => `${f}() takes ${n} argument${n === '1' ? '' : 's'}`],
    [/^(.+?)\(\) の引数は数値である必要があります$/, f => `${f}() arguments must be numbers`],
    [/^定数式として評価できません$/, () => 'Cannot evaluate as a constant expression'],
    [/^式や入れ子が深すぎる、またはプログラムが大きすぎます$/, () => 'Expression or nesting is too deep, or the program is too large'],
    [/^定数式の値が有限の数になりません$/, () => 'Constant expression does not evaluate to a finite number'],
    [/^dim '(.+?)' が重複しています$/, a => `Duplicate dim '${a}'`],
    [/^dim '(.+?)' の値がホストから与えられていません$/, a => `No value for dim '${a}' was given by the host`],
    [/^dim '(.+?)' は 0 以上の整数である必要があります（値 (.+)）$/, (a, v) => `dim '${a}' must be a non-negative integer (got ${v})`],
    [/^dim '(.+?)' が大きすぎます（値 (.+?)）。.*$/, (a, v) => `dim '${a}' is too large (got ${v}); dims must be 32-bit integers (≤ 2147483647)`],
    [/^dim '(.+?)' に添字や ' は付けられません$/, a => `dim '${a}' cannot take an index or '`],
    [/^'(.+?)' は既に宣言されています$/, a => `'${a}' is already declared`],
    [/^配列 '(.+?)' の大きさは 0 以上の整数である必要があります（値 (.+)）$/, (a, v) => `Size of array '${a}' must be a non-negative integer (got ${v})`],
    [/^int 型にできるのは const だけです（'(.+?)'）$/, a => `Only const can have type int ('${a}')`],
    [/^配列 '(.+?)' が大きすぎます（.*$/, a => `Array '${a}' is too large (each storage space holds at most 4,194,304 elements)`],
    [/^'in lo\.\.hi' を書けるのは int の const だけです.*$/, () => "'in lo..hi' is only allowed on int consts (use range lo..hi for float sliders)"],
    [/^'in lo\.\.hi' の両端は整数である必要があります$/, () => "Both ends of 'in lo..hi' must be integers"],
    [/^'in (.+?)\.\.(.+?)' が 32 ビット整数の範囲を超えています.*$/, (a, b) => `'in ${a}..${b}' exceeds the 32-bit integer range (lo ≥ -2147483648, hi ≤ 2147483648)`],
    [/^'in (.+?)\.\.(.+?)' は空の値域です（lo < hi が必要）$/, (a, b) => `'in ${a}..${b}' is an empty range (lo < hi required)`],
    [/^(\w+) '(.+?)' に初期値は書けません.*$/, (k, a) => `${k} '${a}' cannot have an initial value (state comes from the host; meter and temp start at 0)`],
    [/^'~'（乱数初期化）は param だけに使えます$/, () => "'~' (random init) is only allowed on param"],
    [/^int 定数 '(.+?)' の初期値は 32 ビット整数である必要があります（値 (.+)）$/, (a, v) => `Initial value of int const '${a}' must be a 32-bit integer (got ${v})`],
    [/^int 定数 '(.+?)' の初期値 (.+?) が宣言した値域の外です$/, (a, v) => `Initial value ${v} of int const '${a}' is outside its declared range`],
    [/^int 定数 (.+?) = (.+?) が宣言した値域 (.+?) の外です$/, (a, v, r) => `int const ${a} = ${v} is outside its declared range ${r}`],
    [/^range を書けるのは const だけです（(.+?) '(.+?)'）$/, (k, a) => `range is only allowed on const (${k} '${a}')`],
    [/^range の下限は上限より小さい必要があります$/, () => 'The lower end of range must be less than the upper end'],
    // types / scopes / single-assignment discipline
    [/^整数の値域が大きくなりすぎます.*$/, () => 'Integer value range grows too large (may exceed ±2^53). Narrow it with clamp(…) first'],
    [/^比較 '(.+?)' の両辺は数値である必要があります$/, a => `Both sides of comparison '${a}' must be numbers`],
    [/^'(.+?)' の両辺は数値である必要があります$/, a => `Both sides of '${a}' must be numbers`],
    [/^'(.+?)' の両辺は真偽値である必要があります$/, a => `Both sides of '${a}' must be booleans`],
    [/^整数の定数演算の結果が大きすぎます$/, () => 'Result of integer constant arithmetic is too large'],
    [/^'-' は数値にだけ使えます$/, () => "'-' applies only to numbers"],
    [/^'!' は真偽値にだけ使えます$/, () => "'!' applies only to booleans"],
    [/^'(.+?)' は既にこのスコープで使われています.*$/, a => `'${a}' is already used in this scope (redefinition is not allowed)`],
    [/^'(.+?)' は配列・dim・定数の名前として既に使われています$/, a => `'${a}' is already used as an array, dim or constant name`],
    [/^temp '(.+?)' を、このブロックで書く前に読んでいます。temp は 1 ステップ（1 ブロック）の中だけで有効です(。.*)?$/, (a, more) => `temp '${a}' is read before it is written in this block. A temp lives only within one step (one block)` + (more ? '. Copy values needed in loss into a state or meter inside step' : '')],
    [/^配列 '(.+?)' を、書き込んでいるのと同じ文（ループ）の中で読んでいます。.*$/, a => `Array '${a}' is read inside the same statement (loop) that writes it. Read it in a separate statement afterwards`],
    [/^配列 '(.+?)' に、読み出した後で書き込んでいます。.*$/, a => `Array '${a}' is written after being read. To be differentiable, an array must be fully written before it is read`],
    [/^配列 '(.+?)' への書き込みに '=' と '\+=' が混在しています。.*$/, a => `Writes to array '${a}' mix '=' and '+='. Use only one of them`],
    [/^'=' で書けるのは、添字が.*$/, () => "'=' requires indices made only of every enclosing loop variable (each once) and constants (e.g. for i in 0..N { a[i] = … } or q[i, 0] = …). Use '+=' when one write per element cannot be guaranteed"],
    [/^配列 '(.+?)' への '=' が、別の '=' 文と同じ要素に書き得ます。.*$/, a => `'=' to array '${a}' may hit the same element as another '=' statement. Use distinct constant indices, or '+='`],
    [/^var '(.+?)' を、累積している途中の同じ文（ループ）の中で読んでいます。.*$/, a => `var '${a}' is read inside the same statement (loop) that accumulates it. Read it after the accumulation`],
    [/^var '(.+?)' は読まれた後に更新されています.*$/, a => `var '${a}' is updated after being read (+= after a read breaks the AD assumptions)`],
    [/^var '(.+?)' は \+= \/ -= でのみ更新できます.*$/, a => `var '${a}' can only be updated with += / -= (reassignment breaks the AD assumptions)`],
    [/^(.*?)の添字は int である必要があります.*$/, w => `Index of ${what(w)} must be int (convert floats with int(...))`],
    [/^(.*?)の添字が範囲外になり得ます: 値域 \[(.+?), (.+?)\] に対し有効範囲は \[0, (.+?)\]。.*$/, (w, lo, hi, mx) => `Index of ${what(w)} may be out of range: value range [${lo}, ${hi}] vs valid [0, ${mx}]. Guarantee the range in the index with clamp(…) or max(i - 1, 0), or declare 'in lo..hi' on the int array (?: evaluates both branches, so a condition cannot guard it)`],
    [/^'(.+?)' はスカラなので添字は付けられません$/, a => `'${a}' is a scalar and cannot be indexed`],
    [/^配列 '(.+?)' には添字が必要です$/, a => `Array '${a}' needs an index`],
    [/^配列 '(.+?)' は (\d+) 次元ですが添字が (\d+) 個あります$/, (a, d, n) => `Array '${a}' has ${d} dimension(s) but ${n} index(es) were given`],
    [/^'(.+?)' はスカラのローカル変数なので添字は付けられません$/, a => `'${a}' is a scalar local and cannot be indexed`],
    [/^'(.+?)' はスカラのローカル変数です$/, a => `'${a}' is a scalar local variable`],
    [/^' を付けられるのは state 配列だけです（'(.+?)' は (.+?)）$/, (a, k) => `Only state arrays can take ' ('${a}' is ${k})`],
    [/^' を付けられるのは state 配列だけです$/, () => "Only state arrays can take '"],
    [/^'(.+?)' は宣言されていません$/, a => `'${a}' is not declared`],
    [/^'loss' は書き込み専用です$/, () => "'loss' is write-only"],
    [/^(.+?)' （次の時刻の値）は step ブロックの中でだけ使えます$/, a => `${a}' (next-step value) can only be used inside the step block`],
    [/^関数 '(.+?)' はありません（使える関数: (.+)）$/, (a, l) => `No function '${a}' (available: ${l})`],
    [/^条件式 \?: の条件は比較（真偽値）である必要があります$/, () => 'The condition of ?: must be a comparison (boolean)'],
    [/^条件式 \?: の両枝は数値である必要があります$/, () => 'Both branches of ?: must be numbers'],
    [/^式を解釈できません$/, () => 'Cannot interpret the expression'],
    [/^var の初期値は数値である必要があります$/, () => 'A var initial value must be a number'],
    [/^for の範囲 lo\.\.hi は int である必要があります$/, () => 'A for range lo..hi must be int'],
    [/^'(.+?)' は( let 変数|ループ変数)なので変更できません.*$/, (a, k) => `'${a}' is a ${k.trim() === 'let 変数' ? 'let variable' : 'loop variable'} and cannot be modified (use var to accumulate)`],
    [/^累積する値は数値である必要があります$/, () => 'An accumulated value must be a number'],
    [/^loss に ' は付けられません$/, () => "loss cannot take '"],
    [/^'loss' に書けるのは loss ブロックの中だけです$/, () => "'loss' can only be assigned inside the loss block"],
    [/^state '(.+?)' は読み取り専用です。次の時刻の値は (.+?)' に書いてください$/, (a, b) => `state '${a}' is read-only; write the next-step value to ${b}'`],
    [/^(.+?)' に書けるのは step ブロックの中だけです$/, a => `${a}' can only be written inside the step block`],
    [/^配列に書く値は数値である必要があります$/, () => 'A value written to an array must be a number'],
    [/^step \{ … \} ブロックがありません$/, () => 'Missing step { … } block'],
    [/^loss \{ … \} ブロックがありません$/, () => 'Missing loss { … } block'],
    [/^(meter|state) '(.+?)' の次の値 (.+?)' が step の中で書かれていません$/, (k, a, b) => `${k} '${a}': its next value ${b}' is never written in step`],
    [/^loss ブロックの中で loss に値が代入されていません$/, () => 'loss is never assigned in the loss block'],
    [/^(\w+) '(.+?)' には書き込めません$/, (k, a) => `Cannot write to ${k} '${a}'`],
    // host-side (creature / model)
    [/^体には質点 2 個以上・ばね 1 本以上が必要です$/, () => 'A body needs at least 2 mass points and 1 spring'],
    [/^ばね (\d+) の端点が不正です$/, s => `Spring ${s} has invalid endpoints`],
    [/^配列 '(.+?)' はプログラムに宣言されていません$/, a => `Array '${a}' is not declared in the program`],
    [/^'(.+?)' \((.+?)\) は直接は参照できません$/, (a, k) => `'${a}' (${k}) cannot be accessed directly`],
    [/^'(.+?)' の長さが違います（必要 (\d+), 与えられた (\d+)）$/, (a, n, m) => `Length mismatch for '${a}' (expected ${n}, got ${m})`],
    [/^int 定数 (.+?)\[(\d+)\] = (.+?) が宣言した値域 (.+?) の外です$/, (a, i, v, r) => `int const ${a}[${i}] = ${v} is outside its declared range ${r}`],
    [/^'(.+?)' は float の定数ではありません$/, a => `'${a}' is not a float const`],
    [/^先に backwardWorld\(\) を呼んでください$/, () => 'Call backwardWorld() first'],
  ];

  // ───────────────────────── 7. API ─────────────────────────
  const LANGS = ['en', 'ja'];
  const STORE_KEY = 'adjointCreatures.lang';
  const JP_RE = /[぀-ヿ㐀-鿿！-｠]/;

  /** Language decision: ?lang= in the URL > saved choice > navigator.language (ja* → ja, otherwise en). Pure. */
  function detect(o) {
    o = o || {};
    const m = /[?&]lang=(en|ja)(?![A-Za-z0-9_-])/i.exec(String(o.search || ''));
    if (m) return m[1].toLowerCase();
    if (LANGS.indexOf(o.stored) >= 0) return o.stored;
    return /^ja\b/i.test(String(o.navLang || '')) ? 'ja' : 'en';
  }

  const I = { lang: 'en', LANGS, STORE_KEY, STRINGS, TIPS, QUESTS, PRESETS_EN, OBJECTIVES_EN, TERRAINS_EN, SLIDER_LABELS, SOURCE_COMMENTS_EN, DL_ERRORS_EN, JP_RE };
  const fill = (s, vars) => (vars ? String(s).replace(/\{(\w+)\}/g, (all, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : all)) : String(s));

  /** UI string for the current language (falls back to Japanese, then to the key). */
  I.t = (key, vars) => {
    const tab = STRINGS[I.lang] || STRINGS.ja;
    const s = Object.prototype.hasOwnProperty.call(tab, key) ? tab[key] : (Object.prototype.hasOwnProperty.call(STRINGS.ja, key) ? STRINGS.ja[key] : key);
    return fill(s, vars);
  };
  I.tips = () => TIPS[I.lang] || TIPS.ja;
  I.quest = id => (QUESTS[I.lang] || QUESTS.ja)[id] || QUESTS.ja[id] || { title: id, how: '' };

  I.preset = (id, p) => {
    p = p || (AC.creature && AC.creature.PRESETS && AC.creature.PRESETS[id]) || {};
    const en = I.lang === 'en' ? PRESETS_EN[id] : null;
    return { label: en ? en.label : (p.label || id), note: en ? en.note : (p.note || '') };
  };
  I.objective = id => {
    const o = (AC.worlds && AC.worlds.objectives.find(q => q.id === id)) || {};
    const en = I.lang === 'en' ? OBJECTIVES_EN[id] : null;
    return { label: en ? en.label : (o.label || id), note: en ? en.note : (o.note || ''), head: en ? en.head : (o.head || '') };
  };
  I.terrain = id => {
    const t = (AC.worlds && AC.worlds.terrains.find(q => q.id === id)) || {};
    return I.lang === 'en' && TERRAINS_EN[id] ? TERRAINS_EN[id] : (t.label || id);
  };
  /** Slider label in the current language (known ∂L labels are swapped both ways; unknown ones are shown as written). */
  I.sliderLabel = label => {
    if (!label) return label;
    for (const [ja, en] of SLIDER_LABELS) {
      if (label === ja || label === en) return I.lang === 'en' ? en : ja;
    }
    return label;
  };

  // ---- world program sources ----
  let commentMap = null;
  function comments() {
    if (commentMap) return commentMap;
    commentMap = Object.assign({}, SOURCE_COMMENTS_EN);
    if (AC.worlds) for (const o of AC.worlds.objectives) {
      if (o.head && OBJECTIVES_EN[o.id]) commentMap[`---- ${o.head} ----`] = `---- ${OBJECTIVES_EN[o.id].head} ----`;
    }
    return commentMap;
  }
  const labelEn = s => { for (const [ja, en] of SLIDER_LABELS) if (s === ja) return en; return s; };
  /** Swap comments and "label" strings on one line. Code characters are copied verbatim. */
  function localizeLine(line, map) {
    let out = '';
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        const j = line.indexOf('"', i + 1);
        if (j < 0) return out + line.slice(i);
        out += '"' + labelEn(line.slice(i + 1, j)) + '"';
        i = j;
        continue;
      }
      if (c === '/' && line[i + 1] === '/') {
        const body = line.slice(i + 2), lead = /^\s*/.exec(body)[0], key = body.trim();
        return out + '//' + (Object.prototype.hasOwnProperty.call(map, key) ? lead + map[key] : body);
      }
      out += c;
    }
    return out;
  }
  /** A world-program source (written in Japanese) for the given language. Only comments and labels change. */
  I.localizeSource = (src, lang) => {
    if ((lang || I.lang) !== 'en') return src;
    const map = comments();
    return String(src).split('\n').map(l => localizeLine(l, map)).join('\n');
  };
  /** Built-in world program for objective `id` in the current language (or `lang`). */
  I.build = (id, lang) => I.localizeSource(AC.worlds.build(id), lang);
  I.minimal = lang => I.localizeSource(AC.worlds.minimal, lang);
  /** Is `src` the untouched built-in source of objective `id` (in any language)? */
  I.isDefaultSource = (src, id) => LANGS.some(l => src === I.build(id, l));
  /** Which built-in source is `src` (any language)? → { kind: 'objective', id } | { kind: 'minimal' } | null */
  I.whichDefault = (src, prefer) => {
    if (prefer && I.isDefaultSource(src, prefer)) return { kind: 'objective', id: prefer };
    if (LANGS.some(l => src === I.minimal(l))) return { kind: 'minimal' };
    for (const o of AC.worlds.objectives) if (I.isDefaultSource(src, o.id)) return { kind: 'objective', id: o.id };
    return null;
  };

  /** Compiler/host error message for display in the current language. */
  I.dlError = raw => {
    const s = String(raw);
    if (I.lang !== 'en') return s;
    for (const [re, fn] of DL_ERRORS_EN) {
      const m = re.exec(s);
      if (m) return fn.apply(null, m.slice(1));
    }
    return s;
  };

  /** Printed IR (adjoint program viewers): the printer marks reversed loops with a Japanese comment. */
  I.irText = text => (I.lang === 'en' ? String(text).split('/* 逆順 */').join('/* reversed */') : String(text));

  I.setLang = (lang, opts) => {
    if (LANGS.indexOf(lang) < 0) return I.lang;
    I.lang = lang;
    if (opts && opts.save) { try { g.localStorage.setItem(STORE_KEY, lang); } catch (e) { /* file:// without storage: just not remembered */ } }
    if (g.document && g.document.documentElement) g.document.documentElement.lang = lang;
    return lang;
  };

  // Browser: decide the language once at load time (before app.js builds the UI).
  if (g.document && g.location) {
    let stored = null;
    try { stored = g.localStorage.getItem(STORE_KEY); } catch (e) { stored = null; }
    I.setLang(detect({ search: g.location.search, stored, navLang: g.navigator && g.navigator.language }));
  }
  I.detect = detect;

  AC.i18n = I;
  if (typeof module !== 'undefined' && module.exports) module.exports = I;
})(typeof globalThis !== 'undefined' ? globalThis : this);
