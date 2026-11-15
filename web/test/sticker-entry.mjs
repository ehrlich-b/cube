import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
const root = fileURLToPath(new URL('../../', import.meta.url));
const evidence = process.env.STICKER_EVIDENCE;
assert(evidence && path.isAbsolute(evidence));
await mkdir(evidence, {recursive:true});
const fixtures = JSON.parse(execFileSync('python3', ['web/test/sticker-fixtures.py'], {cwd:root}));
const browser = await chromium.launch({headless:true, executablePath:process.env.CHROMIUM_PATH, args:['--no-sandbox']});
try {
for (const [width,height] of [[390,844],[1440,900]]) {
 const context = await browser.newContext({viewport:{width,height}});
 await context.route('http://cube.local/**', async route => {
  const name = new URL(route.request().url()).pathname.slice(1) || 'index.html';
  if (name.includes('/') || name.includes('..')) return route.fulfill({status:404});
  const type = {html:'text/html',js:'text/javascript',css:'text/css',wasm:'application/wasm',svg:'image/svg+xml'}[name.split('.').at(-1)] || 'application/octet-stream';
  try { await route.fulfill({body:await readFile(path.join(root,'web',name)),contentType:type}); } catch { await route.fulfill({status:404}); }
 });
 const page = await context.newPage();
 await page.goto('http://cube.local/explorer.html');
 await page.waitForFunction(() => !document.querySelector('#reset').disabled, null, {timeout:120000});
 const expand = cfen => cfen.replace(/([A-Z])(\d+)/g, (_, c, n) => c.repeat(Number(n)));
 const faces='URFDLB', colors={W:'White',R:'Red',G:'Green',Y:'Yellow',O:'Orange',B:'Blue'};
 async function keyboardActivate(target) {
  for (let i=0; i<200; i++) {
   if (await target.evaluate(element => element === document.activeElement)) {
    await page.keyboard.press('Enter'); return;
   }
   await page.keyboard.press('Tab');
  }
  throw new Error('Target is not reachable by keyboard');
 }
 async function paint(cfen, keyboard=false) {
  const rows=cfen.split('|')[1].split('/');
  for (const [color,name] of Object.entries(colors)) {
   const palette=page.locator('#paint-palette button').getByText(name, {exact:true});
   if (keyboard) await keyboardActivate(palette); else await palette.click();
   for (let f=0;f<6;f++) for(let i=0;i<9;i++) if(rows[f][i]===color) {
    const sticker=page.locator(`[data-paint-sticker="${faces[f]}${i}"]`);
    if(keyboard) await keyboardActivate(sticker); else await sticker.click();
   }
  }
 }
 // The default white-top, green-front grip must import and solve.
 const defaultGrip = 'YB|' + fixtures.states[0].split('|')[1].replace(/[YWBG]/g, c => ({Y:'W',W:'Y',B:'G',G:'B'})[c]);
 await paint(defaultGrip);
 await page.locator('#paint-use').click();
 assert.match(await page.locator('#paint-error').innerText(), /Cube ready/);
 assert.equal(expand(await page.locator('#cfen').inputValue()), defaultGrip);
 await page.locator('#solve').click();
 await page.waitForFunction(() => !document.querySelector('#playback').hidden || document.querySelector('#notice').classList.contains('error'), null, {timeout:120000});
 assert.equal(await page.locator('#playback').isVisible(), true, await page.locator('#notice').innerText());
 await page.waitForFunction(() => !document.querySelector('#solve').disabled, null, {timeout:120000});
 const gripMoves = await page.locator('#sequence-moves button:not([data-more])').allTextContents();
 execFileSync('python3', ['web/test/sticker-fixtures.py', defaultGrip, gripMoves.join(' ')], {cwd:root});
 // A pending turn must finish before the painter can replace the cube.
 await page.locator('#speed').selectOption('460');
 await page.locator('[data-move="R"]').first().click();
 assert.equal(await page.locator('#paint-use').isDisabled(), true);
 await page.locator('#paint-use').dispatchEvent('click');
 await page.waitForFunction(() => !document.querySelector('#paint-use').disabled);
 await page.locator('#paint-use').click();
 assert.equal(expand(await page.locator('#cfen').inputValue()), defaultGrip);
 await page.waitForTimeout(550);
 assert.equal(expand(await page.locator('#cfen').inputValue()), defaultGrip);
 // Clear one sticker for the incomplete-entry check.
 await page.reload();
 await page.waitForFunction(() => !document.querySelector('#reset').disabled, null, {timeout:120000});
 await page.evaluate(() => localStorage.removeItem('cube-stickers-v1'));
 await page.reload();
 await page.waitForFunction(() => !document.querySelector('#reset').disabled, null, {timeout:120000});
 // Submitting an unfinished draft must leave the active cube untouched.
 const before=await page.locator('#cfen').inputValue();
 await page.locator('#paint-use').click();
 assert.match(await page.locator('#paint-error').innerText(), /empty/);
 assert.equal(await page.locator('#cfen').inputValue(),before);
 for (const [kind,cfen] of Object.entries(fixtures.illegal)) {
  await paint(cfen);
  await page.locator('#paint-use').click();
  const message=await page.locator('#paint-error').innerText();
  assert.match(message, {wrong:/nine stickers/,duplicate:/appears twice/,flip:/Edge orientations/,twist:/Corner orientations/,parity:/Piece positions/}[kind],kind);
  assert.equal(await page.locator('#cfen').inputValue(),before);
 }
 for (let n=0;n<fixtures.states.length;n++) {
  await paint(fixtures.states[n], n===0 && width===390);
  if (n===0 && width===390) await keyboardActivate(page.locator('#paint-use')); else await page.locator('#paint-use').click();
  assert.match(await page.locator('#paint-error').innerText(), /Cube ready/);
  assert.equal(expand(await page.locator('#cfen').inputValue()),fixtures.states[n]);
  if(n===0) await page.locator('.sticker-entry').screenshot({path:path.join(evidence,`sticker-${width}.png`)});
  await page.locator('#solve').click();
  await page.waitForFunction(() => !document.querySelector('#playback').hidden || document.querySelector('#notice').classList.contains('error'), null, {timeout:120000});
 assert.equal(await page.locator('#playback').isVisible(), true, await page.locator('#notice').innerText());
  await page.waitForFunction(() => !document.querySelector('#solve').disabled, null, {timeout:120000});
  const moves = await page.locator('#sequence-moves button:not([data-more])').allTextContents();
  execFileSync('python3', ['web/test/sticker-fixtures.py', fixtures.states[n], moves.join(' ')], {cwd:root});
  const end=await page.locator('#scrubber').getAttribute('max');
  await page.locator('#scrubber').fill(end);
  await page.waitForFunction(() => document.querySelector('#scrubber').value === document.querySelector('#scrubber').max);
  const result=expand(await page.locator('#cfen').inputValue()).split('|')[1].split('/');
  assert(result.every(row => [...row].every(c=>c===row[4])),`replay ${n}`);
  console.log(`${width}: solved ${n+1}`);
 }
 await context.close();
}
} finally { await browser.close(); }
