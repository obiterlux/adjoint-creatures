'use strict';
// presets.json だけから体を作り直せること・上限内であること・数反復まわることの確認
const fs = require('fs'), path = require('path'), assert = require('node:assert');
const AC = require(path.join(__dirname, '..', 'src', 'core', 'index.js'));
const J = JSON.parse(fs.readFileSync(path.join(__dirname, 'presets.json'), 'utf8'));
let n = 0;
for (const p of J.presets) {
  assert.match(p.id, /^[a-z]+$/); assert.ok(p.label && p.note);
  const spec = p.rows ? AC.creature.fromGrid(p.rows) : p.spec;
  const body = AC.creature.build(spec);
  assert.ok(body.N <= 30 && body.S <= 80, p.id + ' over limit');
  assert.equal(body.N, p.nodes); assert.equal(body.S, p.springs);
  assert.equal(p.dist150.length, 3); assert.equal(p.dist400.length, 3);
  assert.ok(p.dist150.filter(d => d >= 1.5).length >= 2, p.id + ' fails 150-iteration bar');
  assert.ok([...p.dist150, ...p.dist400].every(Number.isFinite));
  const lab = AC.createLab({ body, T: 500, seed: 1 });
  for (let i = 0; i < 3; i++) { const r = lab.trainer.step(); assert.ok(Number.isFinite(r.loss) && !r.diverged); }
  n++;
}
console.log('presets ok:', n, 'new:', J.presets.filter(p => !p.existing).length, 'existing:', J.presets.filter(p => p.existing).length, 'bytes', fs.statSync(path.join(__dirname, 'presets.json')).size);
console.log(J.presets.map(p => `${p.id}(${p.label}) N${p.nodes} S${p.springs} m${p.muscles} d150 ${JSON.stringify(p.dist150)} d400 ${JSON.stringify(p.dist400)} | ${p.note.split('歩容')[1]}`).join('\n'));
