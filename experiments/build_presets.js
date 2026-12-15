'use strict';
// results/*.json から presets.json を組み立てる
const fs = require('fs'), path = require('path');
const L = require('./lib.js');
const R = f => JSON.parse(fs.readFileSync(path.join(__dirname, 'results', f), 'utf8'));
const KEEP = ['galloper', 'inchworm', 'biped', 'hopper', 'wheel', 'onigiri', 'truss', 'starfish', 'dog', 'caterpillar', 'pogo', 'slug', 'scorpion', 'tower'];
const DROPPED = ['tripod', 'arch', 'hook', 'kangaroo'];
const DESIGN = {
  galloper: '既存。胴の下に 2 本脚。', inchworm: '既存。1 列 5 セルの全筋肉。', biped: '既存。頭つきの二脚。', hopper: '既存。縦長の箱。',
  wheel: '自由形。ハブ + リム 8 点、スポークが筋肉。調べた中では勾配が最も穏やか（勾配ノルム中央値 3e1、hopper は 1e3）で、転がって進む歩容が出やすい。',
  onigiri: '自由形。三角形（頂点 3 + 辺の中点 3 + 中心）。7 質点と最小・最速（約 5ms/反復）で、角を支点に 3 回転前後ころがる。',
  truss: '自由形。三角形を並べた橋げた（上下の弦が筋肉）。15 本のばねだけで進む。',
  starfish: '自由形。五角形の芯に 5 本の腕（腕が筋肉）。採用した中では最も遅い（既定設定の 150 反復で 1.8〜2.4m）。',
  dog: '格子。胴 4 セル + 前後の脚 + 前に頭。今回の最長級（400 反復で 4〜5m）。',
  caterpillar: '格子。長い胴に 3 本脚（22 質点・51 ばね）。大きい体でも発散しないことの確認用。',
  pogo: '格子。T 字（重い頭 + 1 本脚）。',
  slug: '格子。2 段 × 6 セルの全筋肉（21 質点・56 ばね、約 11ms/反復）。体全体をしならせて跳ぶ。',
  scorpion: '格子。地面に伏せた胴 5 セル + 前端に持ち上げた 2 セルのこぶ。',
  tower: '格子。縦 4 セルの塔。回転しながら進む seed が多い。',
};
const presets = KEEP.map(id => {
  const c = L.CANDIDATES.find(c => c.id === id), b = R(`eval_base_${id}.json`), r = R(`eval_rec_${id}.json`);
  const p = { id, label: c.label };
  if (c.rows) p.rows = c.rows; else p.spec = c.spec;
  p.note = DESIGN[id] + ' 歩容（seed 1,2,3）: ' + b.words.join(' / ');
  p.dist150 = b.dist150; p.dist400 = b.dist400;
  p.dist150_recommended = r.dist150; p.dist400_recommended = r.dist400;
  p.pass150 = b.dist150.filter(d => d >= 1.5).length + '/' + b.dist150.length;
  p.diverged = b.div.reduce((a, v) => a + v, 0) + r.div.reduce((a, v) => a + v, 0);
  p.existing = !!c.existing; p.nodes = b.N; p.springs = b.S; p.muscles = b.muscles; p.msPerIter = b.msPerIter;
  p.bestTrajectory = { maxNodeSpeed: Math.max(...b.gaits.map(g => g.vmax)), maxSpringStrain: Math.max(...b.gaits.map(g => g.strainMax)), airborneFrac: b.gaits.map(g => g.airFrac), turns: b.gaits.map(g => g.turns) };
  return p;
});
const dropped = DROPPED.map(id => { const b = R(`eval_base_${id}.json`), c = L.CANDIDATES.find(c => c.id === id); return { id, label: c.label, rows: c.rows, dist150: b.dist150, dist400: b.dist400, reason: '基準は満たすが、採用した体型と形・動きが重なるため外した' }; });

// ---- 設定比較表 ----
const files = fs.readdirSync(path.join(__dirname, 'results')).filter(f => f.startsWith('cfg_'));
const cfgs = files.map(R);
const agg = runs => { const m = k => +(runs.reduce((a, r) => a + r[k], 0) / runs.length).toFixed(2), mn = k => +Math.min(...runs.map(r => r[k])).toFixed(2); return { n: runs.length, mean100: m('d100'), mean300: m('d300'), min100: mn('d100'), min300: mn('d300'), tailMean: m('tail'), below15at100: runs.filter(r => !(r.d100 >= 1.5)).length, div: runs.reduce((a, r) => a + r.div, 0) }; };
const row = (c, runs, seeds) => Object.assign({ name: c.name, cfg: c.cfg, seeds }, agg(runs));
const table = { seeds123: [], seeds12: [], seeds456: [], pooled6seeds: [] };
const p1 = cfgs.filter(c => c.tag === 'p1'), p2 = cfgs.filter(c => c.tag === 'p2');
for (const c of p1) { if (c.seeds.length === 3) table.seeds123.push(row(c, c.runs, '1,2,3')); table.seeds12.push(row(c, c.runs.filter(r => r.seed <= 2), '1,2')); }
for (const c of p2) { table.seeds456.push(row(c, c.runs, '4,5,6')); const a = p1.find(x => x.name === c.name); if (a && a.seeds.length === 3) table.pooled6seeds.push(row(c, a.runs.concat(c.runs), '1-6')); }
for (const k of Object.keys(table)) table[k].sort((a, b) => b.mean300 - a.mean300);
const totalRuns = cfgs.reduce((a, c) => a + c.n, 0), totalDiv = cfgs.reduce((a, c) => a + c.div, 0);
const meanOf = k => +(presets.reduce((a, p) => a + p[k].reduce((x, y) => x + y, 0), 0) / (presets.length * 3)).toFixed(2);
const minOf = k => Math.min(...presets.map(p => Math.min(...p[k])));
const evalSummary = { base: { mean150: meanOf('dist150'), mean400: meanOf('dist400'), min150: minOf('dist150'), min400: minOf('dist400') }, recommended: { mean150: meanOf('dist150_recommended'), mean400: meanOf('dist400_recommended'), min150: minOf('dist150_recommended'), min400: minOf('dist400_recommended') } };
const g = n => table.pooled6seeds.find(r => r.name === n);
const fmt = r => r ? `${r.name}: 平均 ${r.mean100}/${r.mean300}m, 最小 ${r.min100}/${r.min300}m, 末尾20反復の平均 ${r.tailMean}m, 100反復で1.5m未満 ${r.below15at100}/${r.n}` : '';
const evidence = [
  `条件: 14 体型（既存 4 + 新 10）× seed、T=500、各 300 反復。数値は「100 反復 / 300 反復時点の最良距離」。発散（loss か勾配が非有限）は全 ${totalRuns} 学習で ${totalDiv} 回。`,
  `6 seed 通算（14 体型 × 6 seed = 84 学習）: ` + ['base', 'pat40', 'clip10', 'clip03', 'currA', 'clip10_pat40', 'clip10_pat40_currA', 'omega15', 'amp04'].map(n => fmt(g(n))).filter(Boolean).join(' ｜ '),
  `seed 4,5,6 のみ（42 学習、勝ち残りの再確認）: ` + table.seeds456.map(r => `${r.name} ${r.mean100}/${r.mean300} (最小 ${r.min100}/${r.min300}, 末尾 ${r.tailMean})`).join(', '),
  `seed 1,2,3 のみ（42 学習）: ` + table.seeds123.map(r => `${r.name} ${r.mean100}/${r.mean300} (最小 ${r.min100}/${r.min300})`).join(', '),
  `世界定数（seed 1,2 の 28 学習。base は同じ seed で ${JSON.stringify((({ mean100, mean300, min100, min300 }) => ({ mean100, mean300, min100, min300 }))(table.seeds12.find(r => r.name === 'base')))}）: ` + ['omega7', 'omega15', 'amp02', 'amp04', 'k4000', 'k9000', 'cdamp50', 'mu25', 'K8', 'H32', 'sigS', 'sigL'].map(n => { const r = table.seeds12.find(r => r.name === n); return `${n} ${r.mean100}/${r.mean300} (最小 ${r.min100}/${r.min300})`; }).join(', '),
  `体型の本評価（seed 1,2,3、150/400 反復）: 既定設定 平均 ${evalSummary.base.mean150}/${evalSummary.base.mean400}m・最小 ${evalSummary.base.min150}/${evalSummary.base.min400}m、勧告設定（停滞 40 反復で最良点へ戻して学習率半減）平均 ${evalSummary.recommended.mean150}/${evalSummary.recommended.mean400}m・最小 ${evalSummary.recommended.min150}/${evalSummary.recommended.min400}m。`,
  `注意: 勾配は正しい（gradCheck 相対誤差 1e-7〜1e-10）が、勾配ノルムは中央値 1e3・最大 1e7 級（hopper, dog）で、1 反復ごとの距離は -1〜+2.5m を行き来する。最良距離は「たまたま良かった反復」の値で、現在の重みの距離（末尾 20 反復の平均）は既定設定で 0.3m 前後しかない。seed 間の差（±0.2m 程度）より小さい設定差は誤差とみるべき。`,
].join('\n');
const recommended = {
  lr: 0.02, clip: 1, beta1: 0.9, beta2: 0.999,
  plateau: { patience: 40, factor: 0.5, restoreBest: true, resetAdam: true, note: '現在の地平線での最良を 40 反復更新できなければ、最良点の重みへ戻し、Adam の m,v を消し、学習率を半分にする' },
  horizonCurriculum: null,
  world: { omega: 10, amp: 0.3, kspring: 6000, cdamp: 25, mu: 1.2, K: 6, H: 20, sigma: { Wc: 0.6, Wx: 0.25, Wy: 0.25, W2: 0.35 }, note: '既定値のまま' },
  display: '画面に見せる個体は現在の重みではなく最良点（trainer.best.P）にする',
  reasons: [
    'lr 0.02 / clip 1 / β=(0.9, 0.999) は据え置き: lr 0.005・0.01・0.05、クリップなし、clip 0.3、β1 0.8、β2 0.99、学習率の指数減衰はどれも平均か最小で既定に並ぶか劣る。clip 10 は seed 1-3 で +0.3m だったが seed 4-6 では -0.1m で、再現しなかった。',
    '停滞時の巻き戻し（patience 40, 半減）を足す: 300 反復の平均が seed 1-3 で 3.34→3.62m、seed 4-6 で 3.46→3.67m と両方で +0.2〜0.3m。現在の重みの距離（末尾 20 反復の平均）は 0.3→1.7m 前後に上がる。最小は 1.8→1.6m / 2.28→1.87m とやや下がるので、底上げではなく平均と見た目の安定のための採用。patience 20 は平均の伸びが消え、patience 5 は学習率が潰れて 2.36m に落ちる。',
    '地平線カリキュラムは不採用: 300 反復の平均は +0.3m だが、100 反復時点で 1.5m に届かない学習が 84 中 9（既定は 1）に増え、最小も 0.17m まで落ちる。clip 10 + 巻き戻しと重ねた版（seed 4-6）は最小 0.07/0.57m でさらに悪い。',
    '世界定数は既定のまま: amp 0.4 と omega 15 は seed 1,2 では平均 +0.2〜0.5m だったが、seed 4-6 では amp 0.4 が +0.10m、omega 15 が -0.05m（3.56 / 3.41 対 3.46）で差がほぼ消えた。kspring 4000 と amp 0.2 は明確に遅い。K 8・H 32・初期化 σ の 0.5 倍 / 2 倍は差が誤差内で、H 32 は計算が重くなるだけ。',
  ],
};
const gaitCaveat = '歩容の語は最良点の軌道から機械的に付けた: 「跳ねる」= どの質点も地面から 2mm 以内にいない時間が 35% 超、「転がる」= 質点 0 が重心まわりに 0.75 回転以上。全体型・全 seed が跳ねる/転がる系で、這う・歩くに分類された最良解は無い。最良解では質点の最高速度が 7〜23 m/s、ばねの最大ひずみが 0.45〜1.1（自然長の約 2 倍まで伸びる）と荒く、「体を投げ出す」解が勝っている。';
const out = { generated: new Date().toISOString(), conditions: { T: 500, dt: 0.004, seeds: [1, 2, 3], world: 'AC.worlds.default', cell: 0.25, distance: '-best.loss（終わりの時刻の重心 x）[m]', dist150_dist400: '既定設定（lr 0.02, clip 1）', dist_recommended: '勧告設定（plateau patience 40）' }, presets, dropped, gaitCaveat, recommended, evidence, evalSummary, comparison: table };
fs.writeFileSync(path.join(__dirname, 'presets.json'), JSON.stringify(out, null, 1));
console.log(evidence); console.log(JSON.stringify(evalSummary)); console.log(presets.map(p => `${p.id} ${p.pass150} base400 ${p.dist400} rec400 ${p.dist400_recommended}`).join('\n'));
