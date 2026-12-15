#!/usr/bin/env node
// Capture the social preview image (assets/ogp.png, 1200×630) from the real page in English.
//
//   node tools/ogp.mjs [--out assets/ogp.png] [--lang en] [--wait-speed 1.8] [--timeout 40000]
//
// The page is rendered at 1600×840 CSS px with deviceScaleFactor 0.75, so the 3-column desktop layout
// (stage + English world program on the right) fits into exactly 1200×630 device px.
// It opens ?lang=…&fast, lets the creature learn until it runs (speed ≥ --wait-speed m/s for a while, with
// prediction ghosts, yellow adjoint arrows and ground gradient arrows available), then takes the shot.

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch } from './browser.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : def; };
const out = path.resolve(ROOT, opt('--out', 'assets/ogp.png'));
const lang = opt('--lang', 'en');
const wantSpeed = +opt('--wait-speed', '1.8');
const timeout = +opt('--timeout', '40000');
const url = pathToFileURL(path.join(ROOT, 'index.html')).href + `?lang=${lang}&fast`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const browser = await launch({ size: { width: 1600, height: 840, deviceScaleFactor: 0.75 }, headless: true });
let code = 0;
try {
  const page = await browser.newPage(url, { timeout: 30000 });
  await page.waitFor('!!(window.__ac && window.__ac.lab)', { timeout: 15000 });
  await page.eval(`(() => { try { localStorage.removeItem('adjointCreatures.quests.v1'); } catch (e) {} return true; })()`);
  // run until it has been fast for ~1.5 s in a row and every overlay we want is there
  const t0 = Date.now();
  let good = 0, last = null;
  while (Date.now() - t0 < timeout) {
    last = await page.eval(`(() => { const S = window.__ac; return { speed: S.speed, iter: S.lab.trainer.iter, ghosts: S.ghosts.length, adj: !!S.adj0, ground: !!S.world.gGround, inspect: !!S.inspect }; })()`);
    good = last.speed >= wantSpeed && last.ghosts > 0 && last.adj && last.ground && !last.inspect ? good + 1 : 0;
    if (good >= 6) break;
    await sleep(250);
  }
  if (good < 6) throw new Error('the creature did not reach a steady run in time: ' + JSON.stringify(last));
  // quiet frame: no transient toast
  await page.eval(`(() => { const t = document.getElementById('toast'); t.classList.remove('show'); return true; })()`);
  await sleep(120);
  const info = await page.screenshot(out);
  if (page.errors.length) throw new Error('page errors: ' + page.errors.map(e => e.text).join(' / '));
  console.log(JSON.stringify({ out: path.relative(ROOT, out), width: info.width, height: info.height, bytes: info.bytes, nonBlackRatio: info.nonBlackRatio, distinctColors: info.distinctColors, state: last }, null, 1));
  if (info.width !== 1200 || info.height !== 630) { console.error(`expected 1200×630, got ${info.width}×${info.height}`); code = 1; }
} catch (e) {
  console.error(e.message);
  code = 1;
} finally {
  await browser.close();
}
if (code && fs.existsSync(out) && fs.statSync(out).size === 0) fs.unlinkSync(out);
process.exit(code);
