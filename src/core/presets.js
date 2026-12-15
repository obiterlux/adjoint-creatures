/* 体型プリセット。experiments/presets.json（実測で学習できることを確かめた 14 体型）から生成。 */
(function (g) {
  'use strict';
  const AC = g.AC || (g.AC = {});
  AC.creature.PRESETS = {
 "galloper": {
  "label": "ギャロッパー",
  "note": "胴の下に 2 本脚。",
  "rows": [
   "#mm#",
   "m..m",
   "m..m"
  ]
 },
 "inchworm": {
  "label": "シャクトリ",
  "note": "1 列 5 セルの全筋肉。",
  "rows": [
   "mmmmm"
  ]
 },
 "biped": {
  "label": "二脚",
  "note": "頭つきの二脚。",
  "rows": [
   ".##.",
   "mmmm",
   "m..m",
   "m..m"
  ]
 },
 "hopper": {
  "label": "ホッパー",
  "note": "縦長の箱。",
  "rows": [
   "##",
   "mm",
   "mm"
  ]
 },
 "wheel": {
  "label": "車輪",
  "consts": { "wup": 0 },
  "note": "自由形。ハブ + リム 8 点、スポークが筋肉。調べた中では勾配が最も穏やか（勾配ノルム中央値 3e1、hopper は 1e3）で、転がって進む歩容が出やすい。",
  "spec": {
   "nodes": [
    {
     "x": 0,
     "y": 0
    },
    {
     "x": 0.3,
     "y": 0
    },
    {
     "x": 0.212,
     "y": 0.212
    },
    {
     "x": 0,
     "y": 0.3
    },
    {
     "x": -0.212,
     "y": 0.212
    },
    {
     "x": -0.3,
     "y": 0
    },
    {
     "x": -0.212,
     "y": -0.212
    },
    {
     "x": 0,
     "y": -0.3
    },
    {
     "x": 0.212,
     "y": -0.212
    }
   ],
   "springs": [
    {
     "a": 0,
     "b": 1,
     "muscle": true
    },
    {
     "a": 1,
     "b": 2,
     "muscle": false
    },
    {
     "a": 1,
     "b": 3,
     "muscle": false
    },
    {
     "a": 0,
     "b": 2,
     "muscle": true
    },
    {
     "a": 2,
     "b": 3,
     "muscle": false
    },
    {
     "a": 2,
     "b": 4,
     "muscle": false
    },
    {
     "a": 0,
     "b": 3,
     "muscle": true
    },
    {
     "a": 3,
     "b": 4,
     "muscle": false
    },
    {
     "a": 3,
     "b": 5,
     "muscle": false
    },
    {
     "a": 0,
     "b": 4,
     "muscle": true
    },
    {
     "a": 4,
     "b": 5,
     "muscle": false
    },
    {
     "a": 4,
     "b": 6,
     "muscle": false
    },
    {
     "a": 0,
     "b": 5,
     "muscle": true
    },
    {
     "a": 5,
     "b": 6,
     "muscle": false
    },
    {
     "a": 5,
     "b": 7,
     "muscle": false
    },
    {
     "a": 0,
     "b": 6,
     "muscle": true
    },
    {
     "a": 6,
     "b": 7,
     "muscle": false
    },
    {
     "a": 6,
     "b": 8,
     "muscle": false
    },
    {
     "a": 0,
     "b": 7,
     "muscle": true
    },
    {
     "a": 7,
     "b": 8,
     "muscle": false
    },
    {
     "a": 7,
     "b": 1,
     "muscle": false
    },
    {
     "a": 0,
     "b": 8,
     "muscle": true
    },
    {
     "a": 8,
     "b": 1,
     "muscle": false
    },
    {
     "a": 8,
     "b": 2,
     "muscle": false
    }
   ]
  }
 },
 "onigiri": {
  "label": "おむすび",
  "consts": { "wup": 0 },
  "note": "自由形。三角形（頂点 3 + 辺の中点 3 + 中心）。7 質点と最小・最速（約 5ms/反復）で、角を支点に 3 回転前後ころがる。",
  "spec": {
   "nodes": [
    {
     "x": 0,
     "y": 0
    },
    {
     "x": 0.6,
     "y": 0
    },
    {
     "x": 0.3,
     "y": 0.52
    },
    {
     "x": 0.3,
     "y": 0
    },
    {
     "x": 0.45,
     "y": 0.26
    },
    {
     "x": 0.15,
     "y": 0.26
    },
    {
     "x": 0.3,
     "y": 0.173
    }
   ],
   "springs": [
    {
     "a": 0,
     "b": 3,
     "muscle": true
    },
    {
     "a": 3,
     "b": 1,
     "muscle": true
    },
    {
     "a": 1,
     "b": 4,
     "muscle": true
    },
    {
     "a": 4,
     "b": 2,
     "muscle": true
    },
    {
     "a": 2,
     "b": 5,
     "muscle": true
    },
    {
     "a": 5,
     "b": 0,
     "muscle": true
    },
    {
     "a": 0,
     "b": 6,
     "muscle": true
    },
    {
     "a": 1,
     "b": 6,
     "muscle": true
    },
    {
     "a": 2,
     "b": 6,
     "muscle": true
    },
    {
     "a": 3,
     "b": 6,
     "muscle": true
    },
    {
     "a": 4,
     "b": 6,
     "muscle": true
    },
    {
     "a": 5,
     "b": 6,
     "muscle": true
    },
    {
     "a": 3,
     "b": 4,
     "muscle": false
    },
    {
     "a": 4,
     "b": 5,
     "muscle": false
    },
    {
     "a": 5,
     "b": 3,
     "muscle": false
    }
   ]
  }
 },
 "truss": {
  "label": "トラス",
  "note": "自由形。三角形を並べた橋げた（上下の弦が筋肉）。15 本のばねだけで進む。",
  "spec": {
   "nodes": [
    {
     "x": 0,
     "y": 0
    },
    {
     "x": 0.3,
     "y": 0
    },
    {
     "x": 0.6,
     "y": 0
    },
    {
     "x": 0.9,
     "y": 0
    },
    {
     "x": 1.2,
     "y": 0
    },
    {
     "x": 0.15,
     "y": 0.26
    },
    {
     "x": 0.45,
     "y": 0.26
    },
    {
     "x": 0.75,
     "y": 0.26
    },
    {
     "x": 1.05,
     "y": 0.26
    }
   ],
   "springs": [
    {
     "a": 0,
     "b": 1,
     "muscle": true
    },
    {
     "a": 1,
     "b": 2,
     "muscle": true
    },
    {
     "a": 2,
     "b": 3,
     "muscle": true
    },
    {
     "a": 3,
     "b": 4,
     "muscle": true
    },
    {
     "a": 5,
     "b": 6,
     "muscle": true
    },
    {
     "a": 6,
     "b": 7,
     "muscle": true
    },
    {
     "a": 7,
     "b": 8,
     "muscle": true
    },
    {
     "a": 0,
     "b": 5,
     "muscle": false
    },
    {
     "a": 1,
     "b": 5,
     "muscle": false
    },
    {
     "a": 1,
     "b": 6,
     "muscle": false
    },
    {
     "a": 2,
     "b": 6,
     "muscle": false
    },
    {
     "a": 2,
     "b": 7,
     "muscle": false
    },
    {
     "a": 3,
     "b": 7,
     "muscle": false
    },
    {
     "a": 3,
     "b": 8,
     "muscle": false
    },
    {
     "a": 4,
     "b": 8,
     "muscle": false
    }
   ]
  }
 },
 "starfish": {
  "label": "ヒトデ",
  "note": "自由形。五角形の芯に 5 本の腕（腕が筋肉）。採用した中では最も遅い（既定設定の 150 反復で 1.8〜2.4m）。",
  "spec": {
   "nodes": [
    {
     "x": 0,
     "y": 0
    },
    {
     "x": 0,
     "y": 0.2
    },
    {
     "x": -0.19,
     "y": 0.062
    },
    {
     "x": -0.118,
     "y": -0.162
    },
    {
     "x": 0.118,
     "y": -0.162
    },
    {
     "x": 0.19,
     "y": 0.062
    },
    {
     "x": -0.265,
     "y": 0.364
    },
    {
     "x": -0.428,
     "y": -0.139
    },
    {
     "x": 0,
     "y": -0.45
    },
    {
     "x": 0.428,
     "y": -0.139
    },
    {
     "x": 0.265,
     "y": 0.364
    }
   ],
   "springs": [
    {
     "a": 0,
     "b": 1,
     "muscle": false
    },
    {
     "a": 1,
     "b": 2,
     "muscle": false
    },
    {
     "a": 1,
     "b": 6,
     "muscle": true
    },
    {
     "a": 2,
     "b": 6,
     "muscle": true
    },
    {
     "a": 0,
     "b": 2,
     "muscle": false
    },
    {
     "a": 2,
     "b": 3,
     "muscle": false
    },
    {
     "a": 2,
     "b": 7,
     "muscle": true
    },
    {
     "a": 3,
     "b": 7,
     "muscle": true
    },
    {
     "a": 0,
     "b": 3,
     "muscle": false
    },
    {
     "a": 3,
     "b": 4,
     "muscle": false
    },
    {
     "a": 3,
     "b": 8,
     "muscle": true
    },
    {
     "a": 4,
     "b": 8,
     "muscle": true
    },
    {
     "a": 0,
     "b": 4,
     "muscle": false
    },
    {
     "a": 4,
     "b": 5,
     "muscle": false
    },
    {
     "a": 4,
     "b": 9,
     "muscle": true
    },
    {
     "a": 5,
     "b": 9,
     "muscle": true
    },
    {
     "a": 0,
     "b": 5,
     "muscle": false
    },
    {
     "a": 5,
     "b": 1,
     "muscle": false
    },
    {
     "a": 5,
     "b": 10,
     "muscle": true
    },
    {
     "a": 1,
     "b": 10,
     "muscle": true
    }
   ]
  }
 },
 "dog": {
  "label": "イヌ",
  "note": "格子。胴 4 セル + 前後の脚 + 前に頭。今回の最長級（400 反復で 4〜5m）。",
  "rows": [
   "...m",
   "mmmm",
   "m..m"
  ]
 },
 "caterpillar": {
  "label": "イモムシ",
  "note": "格子。長い胴に 3 本脚（22 質点・51 ばね）。大きい体でも発散しないことの確認用。",
  "rows": [
   "#mm#mm#",
   "m..m..m"
  ]
 },
 "pogo": {
  "label": "ポゴ",
  "note": "格子。T 字（重い頭 + 1 本脚）。",
  "rows": [
   "mmm",
   ".m.",
   ".m."
  ]
 },
 "slug": {
  "label": "ナメクジ",
  "note": "格子。2 段 × 6 セルの全筋肉（21 質点・56 ばね、約 11ms/反復）。体全体をしならせて跳ぶ。",
  "rows": [
   "mmmmmm",
   "mmmmmm"
  ]
 },
 "scorpion": {
  "label": "サソリ",
  "note": "格子。地面に伏せた胴 5 セル + 前端に持ち上げた 2 セルのこぶ。",
  "rows": [
   "...mm",
   "mmmmm"
  ]
 },
 "tower": {
  "label": "タワー",
  "note": "格子。縦 4 セルの塔。回転しながら進む seed が多い。",
  "rows": [
   "m",
   "m",
   "m",
   "m"
  ]
 }
};
  if (typeof module !== 'undefined' && module.exports) module.exports = AC;
})(typeof globalThis !== 'undefined' ? globalThis : this);
