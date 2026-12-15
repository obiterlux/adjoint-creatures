/* 実験ノート（lab notebook）の判定。文言は src/ui/i18n.js の QUESTS、ここは「達成したか」だけ。
   判定は言語に依存しない: 既定の世界かどうかは i18n.isDefaultSource（日英どちらの既定ソースも既定とみなす）で見る。
   test(c, st) の c は app.js が 0.25 秒ごとに作る観測値のスナップショット、st は実験ごとの持ち越し用の箱。
   Node からも読めるので、test/i18n.test.js で英語の世界プログラムに対する判定を確かめている。 */
(function (g) {
  'use strict';
  const AC = g.AC || (g.AC = {});

  /** 既定の世界（全目的）に最初からあるスライダー定数の名前。これ以外の range 付き定数が生えたら「法則を足した」 */
  let builtin = null;
  function builtinSliders() {
    if (builtin) return builtin;
    builtin = new Set();
    for (const o of AC.worlds.objectives) {
      const re = /^\s*const\s+([A-Za-z_]\w*)\s*=[^\n]*\brange\b/gm, src = AC.worlds.build(o.id);
      let m;
      while ((m = re.exec(src))) builtin.add(m[1]);
    }
    return builtin;
  }
  /** loss ブロックの中の -gone が消えた（符号を反転した）か */
  const lossFlipped = src => { const k = src.lastIndexOf('loss {'); return k >= 0 && !/-\s*gone\b/.test(src.slice(k)); };

  const LIST = [
    { id: 'walk', test: c => c.odo >= 10 },
    { id: 'flip', test: c => c.objective === 'go' && c.speed < -0.8 && !AC.i18n.isDefaultSource(c.source, 'go') && lossFlipped(c.source) },
    { id: 'inspect', test: c => !!c.inspect && c.inspect.play < 0 && c.inspect.t < c.inspect.T * 0.3 },
    { id: 'line', test: c => !!c.hasMap && c.adjHit > 0 && !!c.adjTab && !!c.adjHitShown },
    { id: 'moon', test: c => c.objective === 'jump' && c.g <= 3 && c.height > 2.5 && !c.grab },
    { id: 'body', test: c => c.presetId === null && Math.abs(c.speed) > 1.5 && !c.grab },
    { id: 'climb', test: c => c.comY > 3 && c.height < 1.5 && !c.grab },
    { id: 'ball', test: (c, st) => {
      if (c.ballX === null || c.ballX === undefined) { st.from = null; return false; }
      if (st.from === null || st.from === undefined || c.ballDrag || c.ballX < st.from) st.from = c.ballX;
      return c.ballX - st.from >= 8;
    } },
    { id: 'adv', test: c => c.worldMode === 'adv' && c.speed > 0.5 && c.terrainDev >= 0.05 },
    { id: 'law', test: c => (c.sliderNames || []).some(n => !builtinSliders().has(n)) },
  ];

  AC.quests = { list: LIST, builtinSliders, lossFlipped };
  if (typeof module !== 'undefined' && module.exports) module.exports = AC.quests;
})(typeof globalThis !== 'undefined' ? globalThis : this);
